"""#2511. Offline checks for the opt-in remembered-browser activation window."""
from __future__ import annotations

import copy
import hashlib
import importlib.util
import io
import json
import shutil
import sys
import tempfile
import unittest
from contextlib import redirect_stderr
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
TOOL = ROOT / "docs/operations/trusted-browser/nexolab-trusted-browser-window.py"
SERVICE = "telemetry-service"
KEY = "AUTH_LOCAL_TRUSTED_DEVICE_SECONDS"
NOW = datetime(2026, 12, 16, 12, tzinfo=timezone.utc)


def _load():
    spec = importlib.util.spec_from_file_location("nexolab_trusted_browser_window", TOOL)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    return module


window = _load()


def digest(value: str) -> str:
    return hashlib.sha256(value.encode("utf-8")).hexdigest()


def stamp(instant: datetime) -> str:
    return instant.isoformat(timespec="seconds").replace("+00:00", "Z")


def evidence() -> tuple[dict, dict]:
    bundle = {"file": "nexolab-dr-20261215T090000Z-abc123.nxs", "size": 4096, "sha256": digest("bundle")}
    marker = {
        "status": "LOCAL_RESTORE_VERIFIED", "verified_at": stamp(NOW - timedelta(hours=1)), "bundle": bundle,
    }
    receipt = {
        "schema_version": 1, "kind": "nexolab-dr-custody-receipt", "bundle_name": bundle["file"],
        "bundle_sha256": bundle["sha256"], "bundle_bytes": bundle["size"], "source_manifest_sha256": digest("manifest"),
        "destination_kind": "dedicated_media", "destination_identity_sha256": digest("destination"),
        "source_disk_independent": True, "readback_sha256": bundle["sha256"], "readback_bytes": bundle["size"],
        "key_fingerprint_sha256": digest("fixture"), "copied_at": stamp(NOW - timedelta(minutes=15)),
        "copier": "nexolab-dr-offdevice-copy.py/1.0.0", "free_after_bytes": 4096,
    }
    return marker, receipt


class EnvironmentTests(unittest.TestCase):
    def test_changes_only_the_lifetime_without_mutating_or_sharing_the_rollback(self):
        saved = ["AUTH_MODE=jwt", "AUTH_LOCAL_TRUSTED_DEVICE_NOT_BEFORE=2026-12-10T03:00:00Z", "LABEL=a=b"]
        for previous in ([], [f"{KEY}=0"]):
            with self.subTest(previous=previous):
                rollback = {"services": {SERVICE: {"image": "fixed", "environment": [*previous, *saved],
                                                    "volumes": ["spool:/app/data"]}}, "networks": {"central": {}}}
                original = copy.deepcopy(rollback)
                result = window.candidate(rollback, SERVICE)
                env = result["services"][SERVICE].pop("environment")
                self.assertCountEqual(env, [*saved, f"{KEY}=2592000"])
                result["services"][SERVICE]["environment"] = [*previous, *saved]
                self.assertEqual(result, original)
                result["services"][SERVICE]["volumes"].clear()
                self.assertEqual(rollback, original)

    def test_rejects_ambiguous_malformed_or_already_active_environment(self):
        for env in ([f"{KEY}=0", f"{KEY}=0"], ["OTHER=a", "OTHER=b"], ["KEY"], ["BAD KEY=x"],
                    [f"{KEY}="], [f"{KEY}=2592000"], [f"{KEY}=1"]):
            rollback = {"services": {SERVICE: {"environment": env}}}
            original = copy.deepcopy(rollback)
            with self.subTest(env=env):
                with self.assertRaises(ValueError):
                    window.candidate(rollback, SERVICE)
                self.assertEqual(rollback, original)

    def test_effective_configuration_proves_the_single_digest_change(self):
        before = {"image_id": "fixed", "env": {"AUTH_MODE": digest("jwt")}, "mounts": ["spool"]}
        after = copy.deepcopy(before)
        after["env"][KEY] = digest("2592000")
        window.verify_delta(before, after)
        before["env"][KEY] = digest("0")
        window.verify_delta(before, after)
        for field, value in (("image_id", "other"), ("mounts", []), ("env", before["env"]),
                             ("env", {**after["env"], "AUTH_MODE": digest("other")}),
                             ("env", {**after["env"], KEY: digest("86400")}), ("env", {KEY: digest("2592000")})):
            with self.subTest(field=field, value=value), self.assertRaises(ValueError):
                window.verify_delta(before, {**after, field: value})
        before["env"][KEY] = digest("86400")
        with self.assertRaises(ValueError):
            window.verify_delta(before, after)


class BackupTests(unittest.TestCase):
    def test_accepts_matching_verified_off_device_evidence(self):
        marker, receipt = evidence()
        for kind in ("dedicated_media", "independent_host"):
            with self.subTest(kind=kind):
                window.validate_copy(marker, {**receipt, "destination_kind": kind}, NOW)

    def test_binds_verified_source_to_independent_destination_and_readback(self):
        marker, receipt = evidence()
        with self.assertRaises(ValueError):
            window.validate_copy({**marker, "status": "PENDING"}, receipt, NOW)
        for change in (
            {"kind": "other"}, {"schema_version": 2}, {"destination_kind": "local"},
            {"source_disk_independent": False}, {"source_disk_independent": 1},
            {"bundle_name": "nexolab-dr-20261216T100000Z-abc124.nxs"},
            {"bundle_sha256": digest("other"), "readback_sha256": digest("other")},
            {"bundle_bytes": 4097, "readback_bytes": 4097},
            {"readback_bytes": 4095}, {"readback_sha256": digest("truncated")},
        ):
            with self.subTest(change=change), self.assertRaises(ValueError):
                window.validate_copy(marker, {**receipt, **change}, NOW)

    def test_freshness_boundary_and_time_order(self):
        marker, receipt = evidence()
        limit = NOW - timedelta(hours=26)
        window.validate_copy({**marker, "verified_at": stamp(limit)}, {**receipt, "copied_at": stamp(limit)}, NOW)
        for verified, copied in (
            (limit - timedelta(seconds=1), NOW),
            (NOW - timedelta(minutes=15), NOW - timedelta(minutes=20, seconds=1)),
            (NOW, NOW + timedelta(minutes=5, seconds=1)),
            (NOW + timedelta(minutes=5, seconds=1), NOW + timedelta(minutes=5)),
        ):
            with self.subTest(verified=verified, copied=copied), self.assertRaises(ValueError):
                window.validate_copy({**marker, "verified_at": stamp(verified)},
                                     {**receipt, "copied_at": stamp(copied)}, NOW)


class InstallationTests(unittest.TestCase):
    def setUp(self):
        self.marker = {
            "kind": "nexolab-backup-lite-verified", "schema_version": 1, "status": "LOCAL_RESTORE_VERIFIED",
            "verified_at": stamp(NOW - timedelta(hours=74)), "off_device_copy_verified": False,
            "bundle": {"file": "nexolab-dr-20261213T100000Z-abc123.nxs", "sha256": digest("test"), "size": 4},
        }
        self.approval = {"scope": "2513-local-only-30-days", "readback_sha256": digest("test"),
                         "container_id": digest("container"), "marker_sha256": digest("marker"),
                         "report_sha256": digest("report"), "checked": stamp(NOW - timedelta(minutes=1))}
        self.report = {
            "mode": "execute", "work_package": "2413-backend-window", "outcome": "GREEN",
            "finished_at_utc": stamp(NOW - timedelta(minutes=20)), "revision_after": window.SCHEMA,
            "backup": {"sha256": digest("marker"), "verified_at": self.marker["verified_at"],
                       "bundle": self.marker["bundle"]["file"]},
            "plan": {"candidate_image": window.IMAGE, "candidate_image_id": window.IMAGE_ID,
                     "candidate_revision": window.REV, "schema_revision": "20261116_0039"},
        }

    def verify(self):
        window.validate_installation(self.marker, digest("marker"), self.approval, self.report, digest("report"),
                                     digest("container"), NOW)

    def test_binds_original_marker_report_and_container_without_claiming_independent_storage(self):
        self.verify()
        self.assertFalse(self.marker["off_device_copy_verified"])
        for obj, keys in ((self.approval, ["scope", "readback_sha256", "container_id", "marker_sha256", "report_sha256"]),
                          (self.marker, ["status", "kind", "schema_version"]),
                          (self.report, ["outcome", "mode", "revision_after", "work_package"]),
                          (self.report["backup"], ["sha256", "bundle", "verified_at"]),
                          (self.report["plan"], list(self.report["plan"]))):
            for key in keys:
                with self.subTest(key=key), mock.patch.dict(obj, {key: "drift"}), self.assertRaises(ValueError):
                    self.verify()

    def test_expiry_limits_and_event_order(self):
        for age in (timedelta(seconds=-1), timedelta(minutes=10, seconds=1)):
            with mock.patch.dict(self.approval, checked=stamp(NOW - age)), self.assertRaises(ValueError):
                self.verify()
        for age in (timedelta(seconds=10), timedelta(hours=1, seconds=1)):
            with mock.patch.dict(self.report, finished_at_utc=stamp(NOW - age)), self.assertRaises(ValueError):
                self.verify()
        self.marker["verified_at"] = stamp(NOW - timedelta(hours=75))
        window.check_local_marker(self.marker, NOW)
        with self.assertRaises(ValueError):
            window.check_local_marker(self.marker, NOW + timedelta(seconds=1))
        for wrong_day in (NOW - timedelta(days=1), NOW + timedelta(days=1)):
            self.marker["verified_at"] = stamp(wrong_day)
            with self.assertRaises(ValueError):
                window.check_local_marker(self.marker, wrong_day)

    def test_archive_must_be_the_right_file_size_and_digest(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp).resolve() / "archive"
            bundle = self.marker["bundle"]
            path.write_bytes(b"test")
            self.assertEqual(window.read_back(path, bundle), digest("test"))
            link = path.with_name("link")
            link.symlink_to(path)
            with self.assertRaises(ValueError):
                window.read_back(link, bundle)
            for value in (b"edit", b"cut", b"extra"):
                path.write_bytes(value)
                with self.assertRaises(ValueError):
                    window.read_back(path, bundle)

    def test_latest_matching_backend_report_required_for_local_mode(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp).resolve()
            run = "20261216T114000123456Z"
            folder = root / "runs" / run
            folder.mkdir(parents=True)
            (root / "LATEST").write_text(run + "\n")
            marker = root / "marker.json"
            marker.write_text(json.dumps(self.marker))
            self.report["run"] = run
            self.report["backup"]["sha256"] = window.checked_file(marker)[1]
            report = folder / "execute-report-ok.json"
            report.write_text(json.dumps(self.report))
            self.approval["marker_sha256"] = self.report["backup"]["sha256"]
            self.approval["report_sha256"] = window.checked_file(report)[1]
            approval = root / "approval"
            approval.write_text(json.dumps(self.approval))
            args = mock.Mock(backup_verified=marker, custody=None, same_installation_2513=True)
            operator = window.Window(args, mock.Mock(DEFAULT_WORKSPACE=str(root)), None)
            operator.inspect = mock.Mock(return_value={"Id": digest("container")})
            real = window.checked_file
            with mock.patch.object(window, "checked_file", side_effect=lambda p, **kw: real(p)) as reader, \
                    mock.patch.object(window, "LOCAL_APPROVAL", approval), \
                    mock.patch.object(window, "datetime", wraps=datetime) as clock:
                clock.now.return_value = NOW
                operator.backup()
                reader.assert_any_call(approval, root=True)
                reader.assert_any_call(marker, root=True)
                report.write_text(json.dumps(self.report) + " ")
                with self.assertRaisesRegex(ValueError, "LOCAL_BINDING_CHANGED"):
                    operator.backup()
                (root / "LATEST").write_text("../")
                with self.assertRaisesRegex(ValueError, "INVALID_RUN"):
                    operator.backup()

    def test_authorization_requires_consent_and_cannot_replace_existing_file(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp).resolve()
            approval = root / "approval"
            bundle = root / self.marker["bundle"]["file"]
            bundle.write_bytes(b"test")
            path = bundle.with_suffix(".verified.json")
            path.write_text(json.dumps(self.marker))
            sha = hashlib.sha256(path.read_bytes()).hexdigest()
            argv = ["--marker-name", path.name, "--marker-sha256", sha, "--report-sha256", digest("report"),
                    "--container-id", digest("container")]
            with redirect_stderr(io.StringIO()), self.assertRaises(SystemExit):
                window.authorize_local(argv)
            argv.append("--accept-local-only-30-days")
            real = window.checked_file
            with mock.patch.object(window, "ARCHIVES", root), mock.patch.object(window, "LOCAL_APPROVAL", approval), \
                    mock.patch.object(window, "checked_file", side_effect=lambda p, **kw: real(p)), \
                    mock.patch.object(window.os, "uname", return_value=mock.Mock(nodename="nexolab-edge-01")), \
                    mock.patch.object(window.os, "geteuid", return_value=0), mock.patch.object(window.os, "fchown"), \
                    mock.patch.object(window.pwd, "getpwnam", return_value=mock.Mock(pw_gid=42)), \
                    mock.patch.object(window, "datetime", wraps=datetime) as clock:
                clock.now.return_value = NOW
                with self.assertRaises(ValueError):
                    window.authorize_local(["--marker-name", "../bad", *argv[2:]])
                self.assertFalse(approval.exists())
                self.assertEqual(window.authorize_local(argv), 0)
                self.assertEqual(json.loads(approval.read_text())["readback_sha256"], digest("test"))
                with self.assertRaises(FileExistsError):
                    window.authorize_local(argv)


class PolicyTests(unittest.TestCase):
    def test_requires_the_exact_policy_before_and_after_activation(self):
        for enabled, days in ((False, 0), (True, 30)):
            expected = {"enabled": enabled, "trust_days": days}
            body = json.dumps(expected).encode()
            window.validate_policy(200, body, enabled)
            for status in (302, 401, 503):
                with self.subTest(status=status), self.assertRaises(ValueError):
                    window.validate_policy(status, body, enabled)
            for invalid in ({"enabled": not enabled}, {"enabled": int(enabled)}, {"trust_days": False},
                            {"trust_days": float(days)}, {"trust_days": days + 1}, {"extra": "ignored"}):
                with self.subTest(invalid=invalid), self.assertRaises(ValueError):
                    window.validate_policy(200, json.dumps({**expected, **invalid}).encode(), enabled)
            with self.assertRaises(ValueError):
                window.validate_policy(200, b"<html>Sign in</html>", enabled)

    def test_cli_does_not_allow_generic_image_or_environment_overrides(self):
        for action in ("plan", "rollback"):
            argv = [action, "--tools", "tools"]
            self.assertEqual(window.parse_args(argv).mode, action)
            for flag, value in (("--pin", "AUTH_MODE=other"), ("--candidate-image", "other"), ("--seconds", "86400")):
                with self.subTest(action=action, flag=flag), redirect_stderr(io.StringIO()):
                    with self.assertRaises(SystemExit):
                        window.parse_args([*argv, flag, value])


class WindowTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.work = Path(temp.name)
        self.tools = self.work / "tools"
        self.tools.mkdir()
        for filename in window.HASHES:
            matches = list((ROOT / "docs/operations").glob("*/" + filename))
            self.assertEqual(len(matches), 1)
            (self.tools / filename).write_bytes(matches[0].read_bytes())
        self.bw, self.entry = window.load_tools(self.tools)
        self.args = window.parse_args(["plan", "--tools", str(self.tools)])
        self.op = window.Window(self.args, self.bw, self.entry)
        self.s3 = self.bw.s3

    @unittest.skipUnless(shutil.which("docker"), "requires the daemon-free Docker Compose config command")
    def test_same_image_compose_proof_allows_only_the_lifetime(self):
        fixture_path = ROOT / "tests/test_ci_backend_window.py"
        spec = importlib.util.spec_from_file_location("backend_window_fixture", fixture_path)
        fixture = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(fixture)
        for previous in ([], [f"{KEY}=0"]):
            live, image = fixture.container(), fixture.old_image()
            live["Config"]["Env"].extend(["AUTH_MODE=jwt", "AUTH_LOCAL_ENABLED=true", *previous])
            rb = self.s3.service_model(live, image, self.bw.NO_COMPAT_IP)
            tag = live["Config"]["Image"]
            with tempfile.TemporaryDirectory() as tmp:
                proof = self.bw.prove({
                    "container": live, "old_image": image, "candidate_image": image, "rollback": rb,
                    "candidate": window.candidate(rb, SERVICE),
                    "changes": {"image": {"from": tag, "to": tag}, "healthcheck_left_to_new_image": False},
                }, Path(tmp))
            window.verify_delta(proof["baseline_effective"], proof["candidate_effective"])

    def test_only_pinned_helpers_can_be_loaded(self):
        (self.tools / window.ENTRY).write_text("raise AssertionError")
        with self.assertRaisesRegex(ValueError, "TOOL_CHANGED"):
            window.load_tools(self.tools)

    def test_activation_cannot_be_requested_by_plan_or_without_evidence(self):
        flags = ["--tools", str(self.tools), "--entry", "https://example.invalid",
                 "--backup-verified", "marker", "--custody", "receipt"]
        with redirect_stderr(io.StringIO()):
            for argv in (["execute", *flags], ["plan", *flags, "--approve-30-days"],
                         ["execute", "--tools", str(self.tools), "--approve-30-days"]):
                with self.assertRaises(SystemExit):
                    window.parse_args(argv)
        self.assertTrue(window.parse_args(["execute", *flags, "--approve-30-days"]).approve_30_days)

    def test_plain_http_redirect_only_or_dropped_cookie_is_insufficient(self):
        self.args.entry = ["https://example.invalid"]
        with mock.patch.object(self.entry, "probe") as probe:
            for verdict in ("PLAIN_HTTP", "GATE_FIRST", "COOKIE_DROPPED", "ORIGIN_REJECTED"):
                probe.return_value = verdict
                with self.assertRaises(ValueError):
                    self.op.entries()
            probe.return_value = "FIT"
            self.op.entries()
            probe.assert_called_with(self.args.entry[0], connect=None, verify_certificate=True, timeout=10)

    def test_local_mode_is_exclusive_and_a_used_approval_cannot_replace_rollback_state(self):
        flags = ["--tools", str(self.tools), "--entry", "https://example.invalid", "--backup-verified", "marker",
                 "--same-installation-2513", "--approve-30-days"]
        with redirect_stderr(io.StringIO()):
            for argv in (["execute", *flags[:-1]], ["execute", *flags, "--custody", "receipt"],
                         ["rollback", *flags], ["plan", *flags]):
                with self.assertRaises(SystemExit):
                    window.parse_args(argv)
        self.op.args = window.parse_args(["execute", *flags])
        (self.work / "used-2513.json").write_text("{}")
        with mock.patch.object(self.s3, "run") as command, self.assertRaisesRegex(ValueError, "ALREADY_CONSUMED"):
            self.op.execute(self.work)
        command.assert_not_called()

    def test_local_evidence_is_checked_again_immediately_before_switch(self):
        self.args.same_installation_2513 = True
        self.args.workspace = str(self.work)
        proof = {"container_id": "id", "candidate_effective": {}, "baseline_effective": {}}
        with mock.patch.object(self.op, "pinned"), mock.patch.object(self.op, "eligible"), \
                mock.patch.object(self.op, "inspect", return_value={"Id": "id"}), \
                mock.patch.object(self.op, "peers", return_value={}), mock.patch.object(self.op, "checked"), \
                mock.patch.object(self.s3, "effective", return_value={}), mock.patch.object(self.s3, "run") as run, \
                mock.patch.object(self.s3, "last_persisted", return_value=NOW), \
                mock.patch.object(self.s3, "continuity", return_value=stamp(NOW)), \
                mock.patch.object(self.op, "backup", side_effect=ValueError("expired")):
            with self.assertRaisesRegex(ValueError, "expired"):
                self.op.switch(self.work, proof, {}, enable=True)
            run.assert_not_called()
            self.assertFalse((self.work / "used-2513.json").exists())

    def test_both_builds_and_no_prior_grants_required(self):
        page = json.dumps({"source_commit": window.FRONTEND, "build_id": window.BUILD}).encode()
        with mock.patch.object(self.s3, "http_get", return_value=(200, page)) as api, \
                mock.patch.object(self.bw, "psql", return_value="f") as sql:
            self.op.eligible()
            self.assertEqual(api.call_count, 2)
            sql.return_value = "t"
            with self.assertRaises(ValueError):
                self.op.eligible()
            sql.return_value = "f"
            api.side_effect = [(200, page), (200, b"{}")]
            with self.assertRaises(ValueError):
                self.op.eligible()

    def test_no_compose_on_failed_preflight(self):
        with mock.patch.object(self.op, "backup", side_effect=ValueError), \
                mock.patch.object(self.s3, "run") as command:
            with self.assertRaises(ValueError):
                self.op.execute(self.work)
            command.assert_not_called()

    def test_real_switch_path_and_recovery_outcomes_without_docker(self):
        # Use the pinned Compose argv, private file helpers, proof verification and orchestration.
        before = {"env": {"AUTH_MODE": digest("jwt")}, "image_id": window.IMAGE_ID}
        after = {"env": {**before["env"], KEY: digest("2592000")}, "image_id": window.IMAGE_ID}

        def prepare(directory):
            hashes = {}
            for filename in ("candidate.compose.yaml", "rollback.compose.yaml"):
                self.s3.write_private(directory / filename, "test fixture\n")
                hashes[filename] = self.s3.sha256_file(directory / filename)
            return {"container_id": "baseline", "baseline_effective": before,
                    "candidate_effective": after, "compose_sha256": hashes}

        for method, value in (("prepare", prepare), ("peers", lambda: {"peer": 1}),
                              ("inspect", lambda **kwargs: {"Id": "baseline"})):
            patcher = mock.patch.object(self.op, method, side_effect=value)
            self.addCleanup(patcher.stop)
            patcher.start()
        for method in ("backup", "entries", "pinned", "eligible", "frontend"):
            patcher = mock.patch.object(self.op, method)
            self.addCleanup(patcher.stop)
            patcher.start()
        with mock.patch.object(self.s3, "run") as command, \
                mock.patch.object(self.s3, "last_persisted", return_value=NOW), \
                mock.patch.object(self.s3, "continuity", return_value=stamp(NOW + timedelta(seconds=1))), \
                mock.patch.object(self.s3, "effective", return_value=before) as effective, \
                mock.patch.object(self.s3, "verify_service"), mock.patch.object(self.op, "policy") as policy:
            self.assertEqual(self.op.execute(self.work), 0)
            self.assertEqual(command.call_count, 1)
            argv = command.call_args.args[0]
            self.assertEqual(argv[-1], "telemetry-service")
            self.assertIn("--no-deps", argv)
            self.assertIn("--no-build", argv)
            self.assertEqual(argv[argv.index("--pull") + 1], "never")
            with self.assertRaisesRegex(ValueError, "CANDIDATE_DRIFT"):
                self.op.rollback(self.work)
            effective.return_value = after
            self.assertEqual(self.op.rollback(self.work), 0)
            self.assertIn("rollback.compose.yaml", str(command.call_args))
            self.op.inspect.assert_any_call(require_healthy=False)
            effective.return_value = before
            self.op.entries.side_effect = [("FIT", "FIT"), ("FIT", "GATE_FIRST")]
            self.assertEqual(self.op.execute(self.work), 3)
            self.op.entries.side_effect = None
            for failures, outcome in (([ValueError(), None], 3), ([ValueError(), ValueError()], 4)):
                command.reset_mock()
                policy.side_effect = failures
                self.assertEqual(self.op.execute(self.work), outcome)
                self.assertEqual(command.call_count, 2)
                self.assertIn("rollback.compose.yaml", str(command.call_args))
            latest = json.loads((self.work / "latest.json").read_text())
            (self.work / latest["name"] / "proof.json").write_text("{}")
            with self.assertRaisesRegex(ValueError, "PROOF_CHANGED"):
                self.op.rollback(self.work)
