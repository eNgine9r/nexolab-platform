from __future__ import annotations

import hashlib
import importlib.util
import json
from datetime import date, timedelta
from pathlib import Path

import pytest

# #1447, PR #2244: Product Owner decision of 2026-12-11 on the fresh scan of 2026-12-10: through 2026-12-24
# inclusive (14 days), CI and merge only, no automatic renewal. Replaces the term that ended on 2026-12-08.
CURRENT_REVIEW_DATE = date(2026, 12, 10)
CURRENT_EXPIRY = "2026-12-24"
OPENSSL_QUIC_CVE = "CVE-2026-124709"
# Product Owner approved 2026-11-25 (#1743), exact entries pinned by a dedicated test below.
OPENSSL_QUIC_RETIRE_CVE = "CVE-2026-107494"
OPENSSL_QUIC_CVES = {OPENSSL_QUIC_CVE, OPENSSL_QUIC_RETIRE_CVE}
# #1978: libudev1 left the telemetry image with apt; its reviewed tuple was removed
RETAINED_TELEMETRY_EXCEPTIONS = 14

ROOT = Path(__file__).resolve().parents[1]
MODULE_PATH = ROOT / "scripts" / "validate-container-supply-chain.py"
SPEC = importlib.util.spec_from_file_location("container_supply_chain", MODULE_PATH)
assert SPEC and SPEC.loader
MODULE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(MODULE)
ValidationFailure = MODULE.ValidationFailure


def write_json(path: Path, payload: object) -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(payload), encoding="utf-8")
    return path


def valid_inventory(root: Path) -> dict[str, object]:
    context = root / "image"
    context.mkdir()
    (context / "Dockerfile").write_text("FROM scratch\n", encoding="utf-8")
    return {
        "schema_version": 1,
        "images": [
            {
                "id": "example-image",
                "image": "ghcr.io/engine9r/example-image",
                "context": "image",
                "dockerfile": "image/Dockerfile",
                "platforms": ["linux/amd64", "linux/arm64"],
            }
        ],
    }


def valid_exception() -> dict[str, str]:
    return {
        "image_id": "example-image",
        "package": "openssl",
        "vulnerability": "CVE-2026-12345",
        "reason": "No fixed package exists; exposure is blocked by the runtime profile.",
        "owner": "security-team",
        "expires_on": "2026-08-31",
    }


def test_inventory_accepts_existing_context_and_dockerfile(tmp_path: Path) -> None:
    path = write_json(tmp_path / "inventory.json", valid_inventory(tmp_path))
    MODULE.validate_inventory(path, tmp_path)


def test_inventory_rejects_missing_dockerfile(tmp_path: Path) -> None:
    payload = valid_inventory(tmp_path)
    payload["images"][0]["dockerfile"] = "image/missing.Dockerfile"
    path = write_json(tmp_path / "inventory.json", payload)
    with pytest.raises(ValidationFailure, match="does not exist"):
        MODULE.validate_inventory(path, tmp_path)


@pytest.mark.parametrize(
    ("field", "value"),
    [
        ("image_id", "telemetry-*"),
        ("package", "libcjson*"),
        ("vulnerability", "CVE-2026-*"),
    ],
)
def test_exceptions_reject_broad_match_patterns(
    tmp_path: Path,
    field: str,
    value: str,
) -> None:
    entry = valid_exception()
    entry[field] = value
    path = write_json(
        tmp_path / "exceptions.json",
        {"schema_version": 1, "exceptions": [entry]},
    )
    with pytest.raises(ValidationFailure, match="wildcard"):
        MODULE.validate_exceptions(path, date(2026, 8, 6))


def test_exceptions_reject_expired_entries(tmp_path: Path) -> None:
    entry = valid_exception()
    entry["expires_on"] = "2026-08-05"
    path = write_json(
        tmp_path / "exceptions.json",
        {"schema_version": 1, "exceptions": [entry]},
    )
    with pytest.raises(ValidationFailure, match="expired"):
        MODULE.validate_exceptions(path, date(2026, 8, 6))


def test_exceptions_reject_long_lived_entries(tmp_path: Path) -> None:
    entry = valid_exception()
    entry["expires_on"] = "2026-09-21"
    path = write_json(
        tmp_path / "exceptions.json",
        {"schema_version": 1, "exceptions": [entry]},
    )
    with pytest.raises(ValidationFailure, match="within 45 days"):
        MODULE.validate_exceptions(path, date(2026, 8, 6))


def test_exceptions_require_exact_cve(tmp_path: Path) -> None:
    entry = valid_exception()
    entry["vulnerability"] = "GHSA-example"
    path = write_json(
        tmp_path / "exceptions.json",
        {"schema_version": 1, "exceptions": [entry]},
    )
    with pytest.raises(ValidationFailure, match="exact CVE"):
        MODULE.validate_exceptions(path, date(2026, 8, 6))


def test_empty_exception_registry_is_valid(tmp_path: Path) -> None:
    path = write_json(
        tmp_path / "exceptions.json",
        {"schema_version": 1, "exceptions": []},
    )
    MODULE.validate_exceptions(path, date(2026, 8, 6))


def test_current_cjson_exception_is_exact_and_short_lived() -> None:
    root = Path(__file__).resolve().parents[1]
    payload = json.loads(
        (root / "security/vulnerability-exceptions.json").read_text(encoding="utf-8")
    )
    matches = [
        entry
        for entry in payload["exceptions"]
        if entry["image_id"] == "telemetry-service"
        and entry["package"] == "libcjson1"
        and entry["vulnerability"] == "CVE-2026-67216"
    ]

    assert len(matches) == 1
    decision = matches[0]
    assert decision["owner"] == "platform-security"
    assert decision["expires_on"] == CURRENT_EXPIRY
    assert "mosquitto_ctrl" in decision["reason"]
    assert "Reviewed 2026-08-17" in decision["reason"]
    MODULE.validate_exceptions(
        root / "security/vulnerability-exceptions.json",
        CURRENT_REVIEW_DATE,
    )


def test_2026_09_22_fresh_review_is_exact_owner_bound_and_seven_day_bounded() -> None:
    root = Path(__file__).resolve().parents[1]
    payload = json.loads(
        (root / "security/vulnerability-exceptions.json").read_text(encoding="utf-8")
    )
    exceptions = payload["exceptions"]
    reviewed = [
        entry for entry in exceptions if "run 38475307833" in entry["reason"]
    ]
    keys = {
        (entry["image_id"], entry["package"], entry["vulnerability"])
        for entry in reviewed
    }

    assert len(reviewed) == RETAINED_TELEMETRY_EXCEPTIONS
    assert len(keys) == RETAINED_TELEMETRY_EXCEPTIONS
    assert {entry["image_id"] for entry in reviewed} == {
        "telemetry-service",
    }
    assert all(entry["owner"] == "platform-security" for entry in reviewed)
    assert all(entry["expires_on"] == CURRENT_EXPIRY for entry in reviewed)
    assert all("35704565417" in entry["reason"] for entry in reviewed)
    assert all(
        "2524f9c0c15218cc56a0416ecc76cb46040fab79" in entry["reason"]
        for entry in reviewed
    )
    assert all("90 HIGH / 0 CRITICAL" in entry["reason"] for entry in reviewed)
    assert all("supersedes the prior expiry wording" in entry["reason"] for entry in reviewed)
    MODULE.validate_exceptions(
        root / "security/vulnerability-exceptions.json",
        CURRENT_REVIEW_DATE,
    )


def test_2026_09_23_expat_93990_findings_are_now_retired() -> None:
    """Both repaired Python images must no longer need Expat HIGH waivers."""
    root = Path(__file__).resolve().parents[1]
    payload = json.loads(
        (root / "security/vulnerability-exceptions.json").read_text(encoding="utf-8")
    )
    matches = [
        entry
        for entry in payload["exceptions"]
        if entry["package"] == "libexpat1"
        and entry["vulnerability"] == "CVE-2026-93990"
    ]
    assert matches == []


def test_openssl_quic_exception_is_fully_retired_after_fresh_scan() -> None:
    root = Path(__file__).resolve().parents[1]
    payload = json.loads(
        (root / "security/vulnerability-exceptions.json").read_text(encoding="utf-8")
    )
    matches = [
        entry
        for entry in payload["exceptions"]
        if entry["vulnerability"] == "CVE-2026-14456"
    ]

    assert matches == []
    MODULE.validate_exceptions(
        root / "security/vulnerability-exceptions.json",
        CURRENT_REVIEW_DATE,
    )


def test_2026_09_17_expat_66046_findings_are_now_retired() -> None:
    """Both repaired Python images must no longer need Expat HIGH waivers."""
    root = Path(__file__).resolve().parents[1]
    payload = json.loads(
        (root / "security/vulnerability-exceptions.json").read_text(encoding="utf-8")
    )
    matches = [
        entry
        for entry in payload["exceptions"]
        if entry["package"] == "libexpat1"
        and entry["vulnerability"] == "CVE-2026-66046"
    ]
    assert matches == []


def test_util_linux_78409_disagreement_is_explicit_and_short_lived() -> None:
    root = Path(__file__).resolve().parents[1]
    payload = json.loads(
        (root / "security/vulnerability-exceptions.json").read_text(encoding="utf-8")
    )
    matches = [
        entry
        for entry in payload["exceptions"]
        if entry["vulnerability"] == "CVE-2026-78409"
    ]

    assert {entry["package"] for entry in matches} == {"libuuid1"}
    assert len(matches) == 1
    assert {entry["image_id"] for entry in matches} == {
        "telemetry-service",
    }
    assert all(entry["owner"] == "platform-security" for entry in matches)
    assert all(entry["expires_on"] == CURRENT_EXPIRY for entry in matches)
    assert all("34826380930" in entry["reason"] for entry in matches)
    assert all("02f42ff68c6189bc4c0cf2fcfa4be0503b0667bf" in entry["reason"] for entry in matches)
    assert all("2.41.5-0+deb13u1" in entry["reason"] for entry in matches)
    assert all("Red Hat CNA" in entry["reason"] for entry in matches)
    assert all("GHSA-8f2p-47x3-43mv" in entry["reason"] for entry in matches)
    assert all("Debian Security Tracker" in entry["reason"] for entry in matches)
    assert all("authoritative source data currently disagrees" in entry["reason"] for entry in matches)
    assert all("severity becomes Critical" in entry["reason"] for entry in matches)
    MODULE.validate_exceptions(
        root / "security/vulnerability-exceptions.json",
        CURRENT_REVIEW_DATE,
    )


def test_2026_09_14_expat_findings_are_now_retired() -> None:
    """Both repaired Python images must no longer need Expat HIGH waivers."""
    root = Path(__file__).resolve().parents[1]
    payload = json.loads(
        (root / "security/vulnerability-exceptions.json").read_text(encoding="utf-8")
    )
    matches = [
        entry
        for entry in payload["exceptions"]
        if entry["package"] == "libexpat1"
        and entry["vulnerability"] in {"CVE-2026-76956", "CVE-2026-76957"}
    ]
    assert matches == []


def test_2026_09_17_fresh_scan_keeps_stale_python_and_sqlite_retired_and_bounds_new_python_findings() -> None:
    root = Path(__file__).resolve().parents[1]
    payload = json.loads(
        (root / "security/vulnerability-exceptions.json").read_text(encoding="utf-8")
    )
    exceptions = [e for e in payload["exceptions"] if e["vulnerability"] not in OPENSSL_QUIC_CVES]
    stale = {
        (image_id, package, vulnerability)
        for image_id in {"device-agent", "telegram-gateway"}
        for package, vulnerability in {
            ("libpython3.13-minimal", "CVE-2026-11940"),
            ("libpython3.13-stdlib", "CVE-2026-11940"),
            ("python3.13-minimal", "CVE-2026-11940"),
            ("python3.13-venv", "CVE-2026-11940"),
            ("libsqlite3-0", "CVE-2026-11822"),
            ("libsqlite3-0", "CVE-2026-11824"),
        }
    }
    keys = {
        (entry["image_id"], entry["package"], entry["vulnerability"])
        for entry in exceptions
    }
    current_python = [
        entry for entry in exceptions if entry["vulnerability"] == "CVE-2026-82049"
    ]
    prior_review = [
        entry
        for entry in exceptions
        if "run 38475307833" in entry["reason"]
    ]

    assert len(keys) == len(exceptions)
    assert keys.isdisjoint(stale)
    assert len(prior_review) == RETAINED_TELEMETRY_EXCEPTIONS
    assert all("34826380930" in entry["reason"] for entry in prior_review)
    assert all("02f42ff68c6189bc4c0cf2fcfa4be0503b0667bf" in entry["reason"] for entry in prior_review)
    assert len(current_python) == 0
    assert current_python == []
    assert all(entry["image_id"] == "telemetry-service" for entry in exceptions)
    assert all(entry["owner"] == "platform-security" for entry in exceptions)
    assert all(entry["expires_on"] == CURRENT_EXPIRY for entry in exceptions)
    assert all("35156866062" in entry["reason"] for entry in current_python)
    assert all("no tarfile/archive extraction path" in entry["reason"] for entry in current_python)
    assert all("severity becomes Critical" in entry["reason"] for entry in current_python)
    MODULE.validate_exceptions(
        root / "security/vulnerability-exceptions.json",
        CURRENT_REVIEW_DATE,
    )


def test_2026_09_12_consolidated_review_keeps_telemetry_stale_findings_retired() -> None:
    root = Path(__file__).resolve().parents[1]
    payload = json.loads(
        (root / "security/vulnerability-exceptions.json").read_text(encoding="utf-8")
    )
    exceptions = payload["exceptions"]
    stale = {
        ("telemetry-service", "gzip", "CVE-2026-41992"),
        ("telemetry-service", "libsqlite3-0", "CVE-2026-11822"),
        ("telemetry-service", "libsqlite3-0", "CVE-2026-11824"),
        ("telemetry-service", "libwebsockets19t64", "CVE-2026-78161"),
    }
    keys = {
        (entry["image_id"], entry["package"], entry["vulnerability"])
        for entry in exceptions
    }

    assert keys.isdisjoint(stale)
    assert all(entry["owner"] == "platform-security" for entry in exceptions)
    MODULE.validate_exceptions(
        root / "security/vulnerability-exceptions.json",
        CURRENT_REVIEW_DATE,
    )

def test_telemetry_systemd_homed_cve_exceptions_are_exact_and_short_lived() -> None:
    root = Path(__file__).resolve().parents[1]
    payload = json.loads(
        (root / "security/vulnerability-exceptions.json").read_text(encoding="utf-8")
    )
    matches = [
        entry
        for entry in payload["exceptions"]
        if entry["image_id"] == "telemetry-service"
        and entry["vulnerability"] == "CVE-2026-16742"
    ]

    # #1978: libudev1 was purged with apt; libsystemd0 stays (coreutils and PAM depend on it)
    assert {(entry["package"], entry["vulnerability"]) for entry in matches} == {
        ("libsystemd0", "CVE-2026-16742"),
    }
    assert all(entry["owner"] == "platform-security" for entry in matches)
    assert all(entry["expires_on"] == CURRENT_EXPIRY for entry in matches)
    assert all("33683425564" in entry["reason"] for entry in matches)
    assert all("0f9327f40e9a2f4b8527be78f94c925246ab1c8d" in entry["reason"] for entry in matches)
    assert all("systemd-homed" in entry["reason"] for entry in matches)
    assert all("D-Bus and polkit are absent" in entry["reason"] for entry in matches)
    assert all("purge simulation is not dependency-safe" in entry["reason"] for entry in matches)
    assert all("severity becomes Critical" in entry["reason"] for entry in matches)
    MODULE.validate_exceptions(
        root / "security/vulnerability-exceptions.json",
        CURRENT_REVIEW_DATE,
    )


def test_telemetry_cjson_mergepatch_exception_is_exact_and_unreachable() -> None:
    root = Path(__file__).resolve().parents[1]
    payload = json.loads(
        (root / "security/vulnerability-exceptions.json").read_text(encoding="utf-8")
    )
    matches = [
        entry
        for entry in payload["exceptions"]
        if entry["image_id"] == "telemetry-service"
        and entry["package"] == "libcjson1"
        and entry["vulnerability"] == "CVE-2026-87933"
    ]

    assert len(matches) == 1
    decision = matches[0]
    assert decision["owner"] == "platform-security"
    assert decision["expires_on"] == CURRENT_EXPIRY
    assert "34826380930" in decision["reason"]
    assert "34702355254" in decision["reason"]
    assert "1e1576b9edc5eac5f3be017753c382fc39c19278" in decision["reason"]
    assert "libcjson_utils.so.1.7.18" in decision["reason"]
    assert "DT_NEEDED" in decision["reason"]
    assert "mosquitto_ctrl" in decision["reason"]
    assert "Merge Patch" in decision["reason"]
    assert "severity becomes Critical" in decision["reason"]



def test_telemetry_image_installs_only_required_dynsec_client() -> None:
    dockerfile = (
        Path(__file__).resolve().parents[1]
        / "services/telemetry-service/Dockerfile"
    ).read_text(encoding="utf-8")

    assert "mosquitto-clients" not in dockerfile
    assert "command -v mosquitto_ctrl >/dev/null" in dockerfile
    assert "! command -v mosquitto_pub >/dev/null" in dockerfile


def test_telemetry_image_hardens_python_supply_chain() -> None:
    root = Path(__file__).resolve().parents[1]
    requirements = (
        root / "services/telemetry-service/requirements.txt"
    ).read_text(encoding="utf-8")
    dockerfile = (
        root / "services/telemetry-service/Dockerfile"
    ).read_text(encoding="utf-8")
    exceptions = json.loads(
        (root / "security/vulnerability-exceptions.json").read_text(encoding="utf-8")
    )

    assert "msgpack==1.2.3" in requirements.splitlines()
    assert "Pillow==13.0.0" in requirements.splitlines()
    assert "python -m pip uninstall --yes setuptools" in dockerfile
    assert "! python -m pip show setuptools >/dev/null 2>&1" in dockerfile
    assert 'msgpack; print(msgpack.__version__)' in dockerfile
    assert '"1.2.3"' in dockerfile
    assert "python -m pip check" in dockerfile

    telemetry_exceptions = [
        entry
        for entry in exceptions["exceptions"]
        if entry["image_id"] == "telemetry-service"
    ]
    assert not any(
        entry["vulnerability"] == "CVE-2025-47273"
        for entry in telemetry_exceptions
    )
    assert not any(
        entry["package"] in {"msgpack", "setuptools"}
        for entry in telemetry_exceptions
    )


def test_workflow_refreshes_base_and_versions_device_agent_cache() -> None:
    workflow = (
        Path(__file__).resolve().parents[1]
        / ".github/workflows/container-supply-chain.yml"
    ).read_text(encoding="utf-8")

    assert workflow.count("pull: true") == 2
    assert '"supply-chain-v2-device-agent"' in workflow
    assert 'if image["id"] == "device-agent"' in workflow
    assert (
        workflow.count("cache-from: type=gha,scope=${{ matrix.cache_scope }}")
        == 2
    )
    assert (
        workflow.count(
            "cache-to: type=gha,mode=max,scope=${{ matrix.cache_scope }}"
        )
        == 2
    )
    assert (
        "cache-from: type=gha,scope=supply-chain-${{ matrix.id }}"
        not in workflow
    )


def test_workflow_binds_pull_request_evidence_to_head_sha() -> None:
    workflow = (
        Path(__file__).resolve().parents[1]
        / ".github/workflows/container-supply-chain.yml"
    ).read_text(encoding="utf-8")

    assert "SOURCE_SHA: ${{ github.event.pull_request.head.sha || github.sha }}" in workflow
    assert workflow.count("ref: ${{ env.SOURCE_SHA }}") == 5
    assert (
        "LOCAL_IMAGE: local/nexolab-${{ matrix.id }}:${{ github.event.pull_request.head.sha || github.sha }}"
        in workflow
    )
    assert (
        workflow.count(
            "org.opencontainers.image.revision=${{ env.SOURCE_SHA }}"
        )
        == 2
    )
    assert 'test "$revision" = "$SOURCE_SHA"' in workflow
    assert '--commit "$SOURCE_SHA"' in workflow
    assert '"commit": os.environ["SOURCE_SHA"],' in workflow
    assert workflow.count("github.sha") == 2

# Issue #1106: post-expiry evidence-before-policy workflow contract.
WORKFLOW = (ROOT / ".github/workflows/container-supply-chain.yml").read_text(encoding="utf-8")


def test_workflow_collects_fresh_scan_evidence_before_expiry_policy_gate() -> None:
    assert "  inventory:" in WORKFLOW
    assert "  evidence:" in WORKFLOW
    assert "    needs: inventory" in WORKFLOW
    assert "  policy:" in WORKFLOW
    assert "    needs: [inventory, evidence]" in WORKFLOW
    assert "Upload raw image evidence for policy review" in WORKFLOW
    assert "Download fresh image evidence" in WORKFLOW
    assert "Enforce vulnerability policy against fresh reports" in WORKFLOW
    assert "    needs: [policy, evidence]" in WORKFLOW
    assert "    needs: [inventory, policy]" in WORKFLOW

    evidence_section = WORKFLOW.split("  evidence:", 1)[1].split("  policy:", 1)[0]
    policy_section = WORKFLOW.split("  policy:", 1)[1].split("  aggregate:", 1)[0]
    assert "Generate vulnerability report" in evidence_section
    assert "Upload raw image evidence for policy review" in evidence_section
    assert "Validate supply-chain policy" not in evidence_section
    assert "evaluate-container-vulnerabilities.py" not in evidence_section
    assert "Validate supply-chain policy" in policy_section
    assert "evaluate-container-vulnerabilities.py" in policy_section


def test_container_publish_stays_downstream_of_acceptance_policy() -> None:
    publish_section = WORKFLOW.split("  publish:", 1)[1]
    assert "if: github.event_name == 'push'" in publish_section
    assert "needs: [inventory, policy]" in publish_section
    assert "fromJSON(needs.inventory.outputs.matrix)" in publish_section


def test_2026_09_25_fresh_review_is_exact_and_seven_day_bounded() -> None:
    root = Path(__file__).resolve().parents[1]
    payload = json.loads(
        (root / "security/vulnerability-exceptions.json").read_text(encoding="utf-8")
    )
    exceptions = [entry for entry in payload["exceptions"] if "run 38475307833" in entry["reason"]]
    keys = {
        (entry["image_id"], entry["package"], entry["vulnerability"])
        for entry in exceptions
    }

    assert len(exceptions) == RETAINED_TELEMETRY_EXCEPTIONS
    assert len(keys) == RETAINED_TELEMETRY_EXCEPTIONS
    assert all(entry["owner"] == "platform-security" for entry in exceptions)
    assert all(entry["expires_on"] == CURRENT_EXPIRY for entry in exceptions)
    assert all("36123964257" in entry["reason"] for entry in exceptions)
    assert all("a231169f0269a441fac4fc1f05da39097e4adfa3" in entry["reason"] for entry in exceptions)
    assert all("92 HIGH / 0 CRITICAL" in entry["reason"] for entry in exceptions)
    assert all("6f38696e08354c9ad505964ec4df82d61bca23b12f4af9e934158bc9be1d394e" in entry["reason"] for entry in exceptions)
    assert all("stale registry tuples=0" in entry["reason"] for entry in exceptions)
    assert all("unmatched fresh tuples=0" in entry["reason"] for entry in exceptions)
    assert all("empty Trivy FixedVersion" in entry["reason"] for entry in exceptions)
    MODULE.validate_exceptions(
        root / "security/vulnerability-exceptions.json",
        CURRENT_REVIEW_DATE,
    )


def test_2026_10_05_fresh_review_is_exact_and_seven_day_bounded() -> None:
    root = Path(__file__).resolve().parents[1]
    payload = json.loads(
        (root / "security/vulnerability-exceptions.json").read_text(encoding="utf-8")
    )
    exceptions = [entry for entry in payload["exceptions"] if "run 38475307833" in entry["reason"]]
    keys = {
        (entry["image_id"], entry["package"], entry["vulnerability"])
        for entry in exceptions
    }

    assert len(exceptions) == RETAINED_TELEMETRY_EXCEPTIONS
    assert len(keys) == RETAINED_TELEMETRY_EXCEPTIONS
    assert all(entry["owner"] == "platform-security" for entry in exceptions)
    assert all(entry["expires_on"] == CURRENT_EXPIRY for entry in exceptions)
    assert all("37294551286" in entry["reason"] for entry in exceptions)
    assert all("56b4d41250dc6390506052356e498eedfe90faba" in entry["reason"] for entry in exceptions)
    assert all("100 HIGH / 0 CRITICAL" in entry["reason"] for entry in exceptions)
    canonical_tuples = sorted([list(key) for key in keys])
    canonical_bytes = json.dumps(
        canonical_tuples,
        ensure_ascii=False,
        separators=(",", ":"),
    ).encode("utf-8")
    tuple_set_sha256 = hashlib.sha256(canonical_bytes).hexdigest()
    # The previous 100-entry hash remains *historical provenance* only.
    assert tuple_set_sha256 != "a6a26eaf112c502e76da852ea0508364cb76d0659bd66fe41c369785b8bde403"
    assert all("a6a26eaf112c502e76da852ea0508364cb76d0659bd66fe41c369785b8bde403" in entry["reason"] for entry in exceptions)
    assert all("stale registry tuples=0" in entry["reason"] for entry in exceptions)
    assert all("unmatched fresh tuples=0" in entry["reason"] for entry in exceptions)
    assert all("empty Trivy FixedVersion" in entry["reason"] for entry in exceptions)
    MODULE.validate_exceptions(
        root / "security/vulnerability-exceptions.json",
        CURRENT_REVIEW_DATE,
    )


def test_2026_10_01_python_tls_decision_is_exact_and_does_not_extend_review() -> None:
    root = Path(__file__).resolve().parents[1]
    payload = json.loads((root / "security/vulnerability-exceptions.json").read_text(encoding="utf-8"))
    new = [entry for entry in payload["exceptions"] if entry["vulnerability"] == "CVE-2026-19553"]
    expected = set()
    keys = {(entry["image_id"], entry["package"], entry["vulnerability"]) for entry in new}
    assert keys == expected
    assert len(new) == 0
    assert all(entry["owner"] == "platform-security" for entry in new)
    assert all(
        entry["expires_on"] == CURRENT_EXPIRY
        for entry in payload["exceptions"]
        if entry["vulnerability"] not in OPENSSL_QUIC_CVES
    )
    assert all("36921474135" in entry["reason"] and "#1236" in entry["reason"] for entry in new)
    assert all("server_hostname" in entry["reason"] and "wrap_socket" in entry["reason"] for entry in new)
    MODULE.validate_exceptions(root / "security/vulnerability-exceptions.json", CURRENT_REVIEW_DATE)

def test_device_agent_patched_python_runtime_has_no_high_exceptions() -> None:
    """The 2026-10-08 fixed-Python candidate has no inherited HIGH waivers."""
    root = Path(__file__).resolve().parents[1]
    dockerfiles = [(root / f"services/{image}/Dockerfile").read_text(encoding="utf-8") for image in ("device-agent", "telegram-gateway")]
    registry = json.loads(
        (root / "security/vulnerability-exceptions.json").read_text(encoding="utf-8")
    )
    import re

    for dockerfile in dockerfiles:
        match = re.search(r"^FROM python:3\.13\.(\d+)-slim-trixie AS builder$", dockerfile, re.M)
        assert match is not None and int(match.group(1)) >= 16
        assert "FROM gcr.io/distroless/base-debian13:nonroot" in dockerfile
        assert "FROM gcr.io/distroless/python3-debian13:nonroot" not in dockerfile
        assert "COPY --from=builder --chown=nonroot:nonroot /usr/local /usr/local" in dockerfile
        assert "USER nonroot" in dockerfile
    assert 'CMD ["/usr/local/bin/python3", "/app/adaptive_main.py"]' in dockerfiles[0]
    assert 'CMD ["/usr/local/bin/python3", "-m", "uvicorn"' in dockerfiles[1]
    assert all(
        entry["image_id"] == "telemetry-service"
        for entry in registry["exceptions"]
        if entry["vulnerability"] not in OPENSSL_QUIC_CVES
    )



DPKG_CVE = "CVE-2026-91094"


def test_2508_adds_one_exact_dpkg_decision_without_changing_the_previous_decisions() -> None:
    path = ROOT / "security/vulnerability-exceptions.json"
    entries = json.loads(path.read_text())["exceptions"]
    assert len(entries) == 18
    previous = [item for item in entries if item["vulnerability"] != DPKG_CVE]
    assert len(previous) == 17
    # Pin the complete earlier records, including all review dates and original rationales.
    encoded = json.dumps(previous, separators=(",", ":"), ensure_ascii=True, sort_keys=True).encode()
    assert hashlib.sha256(encoded).hexdigest() == "2397e1af3df8d5b9c393fac598a42d983c7de84fbebf22ee3087104624c1301e"
    (item,) = [entry for entry in entries if entry["vulnerability"] == DPKG_CVE]
    assert {key: value for key, value in item.items() if key != "reason"} == {
        "image_id": "telemetry-service",
        "package": "dpkg",
        "vulnerability": DPKG_CVE,
        "installed_version": "1.22.22",
        "owner": "platform-security",
        "expires_on": "2026-12-24",
    }
    for evidence in (
        "#2508", "2026-12-16", "No automatic renewal", "run 49659227217", "18 HIGH, 0 CRITICAL",
        "5249af1d040783c8ae748f5a4a4287135b1fbd966ab1646940ab1df985bd4b72",
        "1baf41bcb7ec9b72b969b2f0864ad80fd4723e276f364e09fd0b6d73cd71cabc",
        "dpkg-dev", "/usr/bin/dpkg-source", "Remove on a compatible fix", "No deployment permission",
    ):
        assert evidence in item["reason"]
    MODULE.validate_exceptions(path, date(2026, 12, 24))
    with pytest.raises(ValidationFailure, match="expired"):
        MODULE.validate_exceptions(path, date(2026, 12, 25))


def test_2026_12_11_approval_is_bound_to_retained_telemetry_versions() -> None:
    path = ROOT / "security/vulnerability-exceptions.json"
    entries = [
        item
        for item in json.loads(path.read_text())["exceptions"]
        if item["vulnerability"] not in OPENSSL_QUIC_CVES and item["vulnerability"] != DPKG_CVE
    ]
    keys = sorted(
        (item["image_id"], item["package"], item["vulnerability"], item["installed_version"])
        for item in entries
    )
    # #1978: libudev1 left the image with apt, so its tuple was removed (17 of the 18 approved remain)
    assert len(keys) == len(set(keys)) == 17
    assert {item["image_id"] for item in entries} == {"telemetry-service"}
    assert {item["owner"] for item in entries} == {"platform-security"}
    assert {item["package"] for item in entries} == {
        "libacl1", "libcjson1", "libncursesw6", "libsqlite3-0", "libsystemd0",
        "libtinfo6", "libuuid1", "ncurses-base",
    }
    assert {item["vulnerability"] for item in entries if item["package"] == "libsqlite3-0"} == {
        "CVE-2026-119373", "CVE-2026-119374", "CVE-2026-119379",
    }
    # Product Owner decision 2026-12-01 (#1447, PR #1998): 7 days, CI and merge only, same 18 exact tuples.
    # Product Owner decision 2026-12-11 (#1447, PR #2244): 14 days on the same 17 remaining tuples, CI and merge only.
    assert date.fromisoformat(CURRENT_EXPIRY) - CURRENT_REVIEW_DATE == timedelta(days=14)
    assert hashlib.sha256(json.dumps(keys, separators=(",", ":")).encode()).hexdigest() == "2c8689931b1405f2ffd681a9a32f0d945b97a70fe82a5184d27103ca4a4b70fc"
    assert all("run 43859841072" in item["reason"] for item in entries)
    assert all("163584bb22e1b51cf92f8cbd0a3acba806e6a905cb543578c051eaa349f9d297" in item["reason"] for item in entries)
    assert all("run 46652884510" in item["reason"] for item in entries)
    assert all("41a523daecaad1ec603407d2ad12d71757a6043a260f00b666e2bc7b4f235293" in item["reason"] for item in entries)
    assert all("for source CI and merge only" in item["reason"] for item in entries)
    assert all(item["expires_on"] == CURRENT_EXPIRY for item in entries)
    MODULE.validate_exceptions(path, CURRENT_REVIEW_DATE)
    MODULE.validate_exceptions(path, date(2026, 12, 8))
    with pytest.raises(ValidationFailure, match="expired"):
        MODULE.validate_exceptions(path, date.fromisoformat(CURRENT_EXPIRY) + timedelta(days=1))


def test_openssl_quic_exceptions_are_retired_after_the_debian_fix() -> None:
    """#1692/#1743: Debian fixed CVE-2026-124709 and CVE-2026-107494 in libssl3t64 3.5.10-1~deb13u1
    (DSA-6682-1). The images now carry that build (telemetry-service by apt upgrade, the distroless images by
    the libssl overlay), so the approved 3.5.9 exceptions are removed as the approval required — none may
    remain or be re-pinned."""
    path = ROOT / "security/vulnerability-exceptions.json"
    entries = [
        item
        for item in json.loads(path.read_text())["exceptions"]
        if item["vulnerability"] in {OPENSSL_QUIC_CVE, OPENSSL_QUIC_RETIRE_CVE} or item["package"] == "libssl3t64"
    ]
    assert entries == []


def test_2026_12_11_decision_keeps_every_per_finding_rationale_and_is_enforced() -> None:
    """#1447, PR #2244: the decision of 2026-12-11 per tuple, the earlier per-finding rationale kept in full."""
    path = ROOT / "security/vulnerability-exceptions.json"
    entries = [item for item in json.loads(path.read_text())["exceptions"] if item["vulnerability"] != DPKG_CVE]
    assert len(entries) == 17
    for item in entries:
        reason = item["reason"]
        assert "Product Owner approved on 2026-12-11 in issue #1447 (PR #2244)" in reason
        assert "PROPOSED" not in reason
        assert "through 2026-12-24 inclusive, for source CI and merge only" in reason
        assert "no deployment authorization" in reason and "DR #1428" in reason
        assert "run 48648124418" in reason
        # fresh scan of the proposal head: exactly these 17 HIGH, 0 CRITICAL
        assert "run 48782519634" in reason
        assert "d630e71958668b459df404cc8488ed86435fb3879303d2f65e0f2f4157b54164" in reason
        assert "17 HIGH, 0 CRITICAL" in reason
        # the tuple-specific basis and the whole earlier decision chain stay in each entry
        assert "Basis 2026-12-11:" in reason
        assert "Previous decision and provenance: Product Owner approved on 2026-12-01" in reason
        assert "run 46652884510" in reason and "run 43859841072" in reason
    cjson = [item for item in entries if item["package"] == "libcjson1"]
    assert {item["vulnerability"] for item in cjson} == {
        "CVE-2026-16554", "CVE-2026-29036", "CVE-2026-67215", "CVE-2026-67216", "CVE-2026-87933",
    }
    for item in cjson:
        assert "DT_NEEDED lists libcjson.so.1 and not libcjson_utils.so.1" in item["reason"]
        assert "no cJSONUtils_*, cJSON_Compare or cJSON_PrintBuffered symbol" in item["reason"]
    # the term is enforced: valid through the last day, refused the day after
    MODULE.validate_exceptions(path, date(2026, 12, 24))
    with pytest.raises(ValidationFailure, match="expired"):
        MODULE.validate_exceptions(path, date(2026, 12, 25))
