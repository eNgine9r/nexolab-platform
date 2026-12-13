"""#1632 isolated restore tests: synthetic bundles in temporary directories, no Docker.

Docker is replaced by a recording fake, so these tests prove refusals, custody binding,
plaintext cleanup, receipt hashing, RPO/RTO arithmetic and verification diff detection
without touching any container, network or host. unittest style so the Core CI
``unittest discover -p 'test_ci_*.py'`` runs it too.
"""
from __future__ import annotations

import base64
import contextlib
import hashlib
import importlib.util
import io
import json
import re
import subprocess
import sys
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]


def _load(name: str, filename: str):
    spec = importlib.util.spec_from_file_location(name, ROOT / "scripts" / filename)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    sys.modules[name] = module
    spec.loader.exec_module(module)
    return module


ir = _load("nexolab_dr_isolated_restore", "nexolab-dr-isolated-restore.py")
v2 = _load("nexolab_dr_v2_validator_1632", "validate-site-dr-inventory-v2.py")
drs = ir.drs
oc = ir.offdevice

KEY = bytes(range(7, 39))
COMMIT = "c" * 40
CREATED = "2026-11-22T10:00:00Z"
ORG = "00000000-0000-0000-0000-000000001632"
ENTRIES = {
    "postgresql": ("postgresql/nexolab.dump", "pg_custom", b"PGDMP-synthetic" * 50),
    "object-storage": ("object-storage/objects.tar", "volume_tar", b"tar-objects" * 20),
    "mqtt-dynamic-security": ("mqtt/mosquitto-data.tar", "volume_tar", b"tar-mqtt" * 20),
    "edge-mqtt-persistence": ("edge-mqtt/mosquitto-data.tar", "volume_tar", b"tar-edge" * 20),
    "edge-sqlite-outbox": ("edge/outbox.sqlite", "sqlite", b"SQLite format 3\x00" * 8),
    "central-ingestion-spool": ("central/ingestion-spool.sqlite", "sqlite", b"SQLite format 3\x00" * 4),
    "local-auth-private-key": ("local-auth/private.pem", "pem", b"-----PRIVATE KEY MATERIAL-----"),
    "local-auth-public-key": ("local-auth/public.pem", "pem", b"-----BEGIN PUBLIC KEY-----"),
}


def build_bundle(directory: Path, *, key: bytes = KEY, unsafe_path: str | None = None) -> tuple[Path, dict]:
    name = "nexolab-dr-20261122T100000Z-abc123.nxs"
    path = directory / name
    header = drs.build_header(repository="eNgine9r/nexolab-platform", commit=COMMIT, created_at=CREATED, key=key,
                              chunk_size=4096, nonce_prefix=drs.new_nonce_prefix())
    stores = []
    with path.open("wb") as output:
        writer = drs.EncryptedWriter(output, key, header)
        builder = drs.StreamBuilder(writer)
        for store_id, (entry_path, fmt, data) in ENTRIES.items():
            target = unsafe_path if (unsafe_path and store_id == "postgresql") else entry_path
            if unsafe_path and store_id == "postgresql":
                with mock.patch.object(drs, "safe_entry_path", lambda value: value):
                    sink = builder.begin_entry(path=target, store=store_id, content_format=fmt, max_bytes=10**9)
            else:
                sink = builder.begin_entry(path=target, store=store_id, content_format=fmt, max_bytes=10**9)
            sink.write(data)
            entry = sink.close()
            stores.append({"id": store_id, "disposition": "capture", "method": "x", "consistency": "x",
                           "entry_path": entry.path, "format": fmt, "size": entry.size, "sha256": entry.sha256})
        manifest = {"schema_version": 1, "kind": "nexolab-dr-stream-manifest", "issue": 1630,
                    "created_at": CREATED, "commit": COMMIT, "stores": stores}
        builder.finish(manifest)
        writer.close()
    full_manifest = dict(manifest)
    full_manifest["entries"] = [{"path": s["entry_path"], "store": s["id"], "format": s["format"], "size": s["size"],
                                 "sha256": s["sha256"]} for s in stores]
    return path, full_manifest


def custody_for(bundle: Path, manifest: dict, *, key: bytes = KEY, **overrides) -> dict:
    digest = hashlib.sha256(bundle.read_bytes()).hexdigest()
    receipt = {
        "schema_version": 1, "kind": "nexolab-dr-custody-receipt", "bundle_name": bundle.name,
        "bundle_sha256": digest, "bundle_bytes": bundle.stat().st_size,
        "source_manifest_sha256": hashlib.sha256(drs.canonical_json(manifest)).hexdigest(),
        "destination_kind": "dedicated_media", "destination_identity_sha256": "d" * 64,
        "source_disk_independent": True, "readback_sha256": digest, "readback_bytes": bundle.stat().st_size,
        "key_fingerprint_sha256": hashlib.sha256(key).hexdigest(), "copied_at": "2026-11-22T10:05:00Z",
        "copier": oc.COPIER, "free_after_bytes": 10**10,
    }
    receipt.update(overrides)
    return receipt


def base_config(tmp: Path, bundle: Path, custody_path: Path, key_path: Path, **overrides) -> Path:
    password = tmp / "password"
    password.write_text("pw", encoding="utf-8")
    config = {
        "schema_version": 1, "kind": "nexolab-dr-isolated-restore", "mode": "rehearsal",
        "media": {"bundle": str(bundle), "custody_receipt": str(custody_path)},
        "key_file": str(key_path), "work_dir": str(tmp / "work"), "evidence_dir": str(tmp / "evidence"),
        "resource_prefix": "nx-dr-unit-test",
        "images": {"telemetry": "t:1", "postgres": "p:1", "object_storage": "o:1", "mqtt": "m:1"},
        "production_hosts": ["192.0.2.10"],
        "local_auth": {"username": "admin", "password_file": str(password), "organization_id": ORG},
    }
    config.update(overrides)
    path = tmp / "config.json"
    path.write_text(json.dumps(config), encoding="utf-8")
    return path


class FakeDocker:
    """Records every docker invocation; fails on the first verb in ``fail_on``."""

    def __init__(self, fail_on: tuple[str, ...] = ()) -> None:
        self.calls: list[list[str]] = []
        self.binary = "docker"
        self.fail_on = fail_on

    def __call__(self, *args, input_bytes=None, stdin=None, check=True, timeout=600):
        self.calls.append(list(args))
        verb = " ".join(args[:2])
        if any(verb.startswith(prefix) for prefix in self.fail_on):
            raise ir.RestoreFailed(f"fake failure on {verb}")
        if args[0] == "info":
            out = json.dumps({"ID": "engine", "Architecture": "x86_64", "KernelVersion": "6"})
        elif args[:2] == ("network", "inspect"):
            out = json.dumps([{"Internal": True}])
        elif args[0] == "inspect":
            out = json.dumps([{"HostConfig": {"PortBindings": {}}, "State": {"Running": True}}])
        elif args[:2] == ("image", "inspect"):
            out = json.dumps([{"Id": "sha256:" + "1" * 64, "Architecture": "amd64", "RepoDigests": []}])
        else:
            out = ""
        return subprocess.CompletedProcess(list(args), 0, out.encode(), b"")

    def json(self, *args):
        return json.loads(self(*args).stdout.decode())

    def mutating_calls(self) -> list[list[str]]:
        read_only = {("info",), ("ps",), ("volume", "ls"), ("network", "ls"), ("image", "inspect")}
        return [c for c in self.calls if (c[0],) not in read_only and tuple(c[:2]) not in read_only]


def isolated(*_args, **_kwargs):
    return False


class Fixture(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.tmp = Path(self._tmp.name)
        self.media = self.tmp / "media"
        self.media.mkdir()
        self.bundle, self.manifest = build_bundle(self.media)
        self.key = self.tmp / "key"
        self.key.write_bytes(KEY)
        self.key.chmod(0o600)
        self.custody = custody_for(self.bundle, self.manifest)
        self.custody_path = self.media / oc.receipt_name(self.bundle.name)
        self.custody_path.write_bytes(drs.canonical_json(self.custody))

    def tearDown(self) -> None:
        self._tmp.cleanup()

    def restore(self, docker: FakeDocker | None = None, connect=isolated, resolve=lambda _h: [], **overrides):
        config = ir.load_config(base_config(self.tmp, self.bundle, self.custody_path, self.key, **overrides))
        return ir.Restore(config, docker=docker or FakeDocker(), environ={}, resolve=resolve, connect=connect)


class CustodyTests(Fixture):
    def test_valid_custody_binds_bundle_key_and_manifest(self) -> None:
        inputs = ir.verify_custody(bundle_path=self.bundle, custody=self.custody, key=KEY)
        self.assertEqual(inputs["bundle_sha256"], self.custody["bundle_sha256"])
        verified = drs.verify_file(self.bundle, KEY)
        self.assertEqual(ir.bind_source_manifest(self.custody, verified.manifest),
                         "in_stream_manifest_canonical_sha256")
        entries = ir.compare_stream_with_manifest(verified.entries, verified.manifest)
        self.assertEqual(set(entries), set(ENTRIES))

    def test_missing_receipt_field_is_refused(self) -> None:
        broken = dict(self.custody)
        del broken["readback_sha256"]
        with self.assertRaises(ir.Refused):
            ir.verify_custody(bundle_path=self.bundle, custody=broken, key=KEY)

    def test_unexpected_receipt_field_is_refused(self) -> None:
        with self.assertRaises(ir.Refused):
            ir.verify_custody(bundle_path=self.bundle, custody={**self.custody, "extra": 1}, key=KEY)

    def test_bundle_hash_mismatch_is_refused(self) -> None:
        tampered = bytearray(self.bundle.read_bytes())
        tampered[-1] ^= 1
        self.bundle.write_bytes(bytes(tampered))
        with self.assertRaisesRegex(ir.Refused, "does not match the custody receipt"):
            ir.verify_custody(bundle_path=self.bundle, custody=self.custody, key=KEY)

    def test_receipt_with_other_hash_is_refused(self) -> None:
        other = custody_for(self.bundle, self.manifest, bundle_sha256="0" * 64, readback_sha256="0" * 64)
        with self.assertRaisesRegex(ir.Refused, "hash/size"):
            ir.verify_custody(bundle_path=self.bundle, custody=other, key=KEY)

    def test_wrong_key_is_refused_before_decryption(self) -> None:
        with self.assertRaisesRegex(ir.Refused, "key file does not match"):
            ir.verify_custody(bundle_path=self.bundle, custody=self.custody, key=bytes(32))

    def test_wrong_key_fails_stream_authentication(self) -> None:
        with self.assertRaises(drs.StreamFailure):
            drs.verify_file(self.bundle, bytes(32))

    def test_bundle_name_mismatch_is_refused(self) -> None:
        renamed = self.media / "nexolab-dr-20261122T100000Z-ffffff.nxs"
        self.bundle.rename(renamed)
        with self.assertRaisesRegex(ir.Refused, "name"):
            ir.verify_custody(bundle_path=renamed, custody=self.custody, key=KEY)

    def test_manifest_binding_mismatch_is_refused(self) -> None:
        verified = drs.verify_file(self.bundle, KEY)
        with self.assertRaisesRegex(ir.Refused, "source_manifest_sha256"):
            ir.bind_source_manifest({**self.custody, "source_manifest_sha256": "e" * 64}, verified.manifest)

    def test_stream_entry_not_matching_manifest_is_refused(self) -> None:
        verified = drs.verify_file(self.bundle, KEY)
        manifest = json.loads(json.dumps(verified.manifest))
        manifest["stores"][0]["sha256"] = "f" * 64
        with self.assertRaises(ir.Refused):
            ir.compare_stream_with_manifest(verified.entries, manifest)

    def test_incomplete_store_list_is_refused(self) -> None:
        verified = drs.verify_file(self.bundle, KEY)
        manifest = json.loads(json.dumps(verified.manifest))
        manifest["stores"] = manifest["stores"][:-1]
        with self.assertRaisesRegex(ir.Refused, "eight stores"):
            ir.compare_stream_with_manifest(verified.entries, manifest)

    def test_optional_leaf_a_receipt_must_agree(self) -> None:
        verified = drs.verify_file(self.bundle, KEY)
        backup = {"schema_version": 1, "kind": "nexolab-dr-backup-receipt", "format": drs.FORMAT,
                  "created_at": CREATED, "key_fingerprint": drs.key_fingerprint(KEY),
                  "bundle": {"file": self.bundle.name, "size": self.custody["bundle_bytes"],
                             "sha256": self.custody["bundle_sha256"]},
                  "stores": [dict(s, duration_seconds=1.0) for s in verified.manifest["stores"]]}
        kwargs = {"bundle_name": self.bundle.name, "bundle_sha256": self.custody["bundle_sha256"],
                  "bundle_bytes": self.custody["bundle_bytes"], "key": KEY, "manifest": verified.manifest}
        ir.cross_check_backup_receipt(backup, **kwargs)
        backup["bundle"]["sha256"] = "0" * 64
        with self.assertRaises(ir.Refused):
            ir.cross_check_backup_receipt(backup, **kwargs)


class ExtractTests(Fixture):
    def test_path_traversal_in_bundle_fails_and_leaves_no_plaintext(self) -> None:
        evil, _ = build_bundle(self.tmp, unsafe_path="../escape.dump")
        staging = self.tmp / "work" / "plaintext"
        with self.assertRaises(ir.RestoreFailed):
            with ir.plaintext_session(evil, KEY, staging):
                self.fail("must not yield")
        self.assertFalse(staging.exists())
        self.assertFalse((self.tmp / "work" / "escape.dump").exists())

    def test_plaintext_removed_after_success_and_after_failure(self) -> None:
        staging = self.tmp / "plain-ok"
        with ir.plaintext_session(self.bundle, KEY, staging) as (directory, _):
            self.assertTrue((directory / "local-auth" / "private.pem").exists())
        self.assertFalse(staging.exists())
        staging = self.tmp / "plain-fail"
        with self.assertRaises(RuntimeError):
            with ir.plaintext_session(self.bundle, KEY, staging):
                raise RuntimeError("restore step failed")
        self.assertFalse(staging.exists())

    def test_existing_staging_directory_is_refused(self) -> None:
        staging = self.tmp / "exists"
        staging.mkdir()
        with self.assertRaises(ir.Refused):
            with ir.plaintext_session(self.bundle, KEY, staging):
                pass


class IsolationTests(Fixture):
    def test_production_endpoint_environment_is_detected(self) -> None:
        found = ir.check_environment({"NEXOLAB_API_URL": "x", "DATABASE_URL": "y", "PGHOST": "z", "HOME": "/root"})
        self.assertEqual(found, ["DATABASE_URL", "NEXOLAB_API_URL", "PGHOST"])

    def test_resolvable_or_reachable_production_is_not_isolated(self) -> None:
        resolved = ir.check_production_isolation(["nexolab-edge-01"], [22], resolve=lambda h: ["100.64.0.1"],
                                                 connect=isolated)
        self.assertFalse(resolved["isolated"])
        reachable = ir.check_production_isolation(["192.0.2.10"], [5432], resolve=lambda h: [],
                                                  connect=lambda a, p, t: p == 5432)
        self.assertFalse(reachable["isolated"])
        self.assertIn("5432", reachable["findings"][0])
        clean = ir.check_production_isolation(["nexolab-edge-01", "192.0.2.10"], [22], resolve=lambda h: [],
                                              connect=isolated)
        self.assertTrue(clean["isolated"])

    def test_reachable_production_refuses_before_any_docker_mutation(self) -> None:
        docker = FakeDocker()
        restore = self.restore(docker, connect=lambda a, p, t: True)
        with self.assertRaisesRegex(ir.Refused, "reachable"):
            restore.run()
        self.assertEqual(docker.mutating_calls(), [])
        self.assertEqual(restore.receipt["status"], "FAIL")
        self.assertFalse((self.tmp / "work").exists())

    def test_environment_endpoint_refuses_run(self) -> None:
        config = ir.load_config(base_config(self.tmp, self.bundle, self.custody_path, self.key))
        restore = ir.Restore(config, docker=FakeDocker(), environ={"NEXOLAB_MQTT_HOST": "edge"},
                             resolve=lambda h: [], connect=isolated)
        with self.assertRaisesRegex(ir.Refused, "NEXOLAB_MQTT_HOST"):
            restore.run()

    def test_custody_mismatch_refuses_before_any_docker_mutation(self) -> None:
        self.custody_path.write_bytes(drs.canonical_json(
            custody_for(self.bundle, self.manifest, bundle_sha256="0" * 64, readback_sha256="0" * 64)))
        docker = FakeDocker()
        with self.assertRaisesRegex(ir.Refused, "custody receipt"):
            self.restore(docker).run()
        self.assertEqual(docker.mutating_calls(), [])

    def test_missing_custody_receipt_refuses(self) -> None:
        self.custody_path.unlink()
        docker = FakeDocker()
        with self.assertRaisesRegex(ir.Refused, "custody receipt"):
            self.restore(docker).run()
        self.assertEqual(docker.mutating_calls(), [])

    def test_missing_key_refuses(self) -> None:
        self.key.unlink()
        with self.assertRaises(drs.StreamFailure):
            self.restore().run()

    def test_plaintext_is_removed_when_a_restore_step_fails(self) -> None:
        docker = FakeDocker(fail_on=("run -d",))
        restore = self.restore(docker)
        with self.assertRaises(ir.RestoreFailed):
            restore.run()
        self.assertFalse((self.tmp / "work" / "plaintext").exists())
        self.assertTrue(restore.receipt["plaintext_removed_after_failure"])
        self.assertFalse((self.tmp / "work" / "runtime-secrets").exists())
        created = [c for c in docker.calls if c[:2] == ["network", "create"]]
        self.assertEqual(created[0][1:3], ["create", "--internal"])

    def test_no_container_ever_publishes_ports_or_pulls(self) -> None:
        docker = FakeDocker(fail_on=("exec",))
        with self.assertRaises(ir.RestoreFailed):
            self.restore(docker).run()
        runs = [c for c in docker.calls if c[0] == "run"]
        self.assertTrue(runs)
        for call in runs:
            self.assertNotIn("-p", call)
            self.assertNotIn("--publish", call)
            self.assertIn("never", call)

    def test_configuration_rejects_connection_strings_and_production_names(self) -> None:
        with self.assertRaisesRegex(ir.Refused, "not accepted"):
            ir.load_config(base_config(self.tmp, self.bundle, self.custody_path, self.key,
                                       database_url="postgresql://edge-01/nexolab"))
        with self.assertRaisesRegex(ir.Refused, "not accepted"):
            ir.load_config(base_config(self.tmp, self.bundle, self.custody_path, self.key,
                                       production_hosts=["mqtt://edge-01:1883"]))
        with self.assertRaisesRegex(ir.Refused, "resource_prefix"):
            ir.load_config(base_config(self.tmp, self.bundle, self.custody_path, self.key,
                                       resource_prefix="nexolab-central"))

    def test_site_mode_requirements_and_no_waivers(self) -> None:
        with self.assertRaisesRegex(ir.Refused, "production_hosts"):
            ir.load_config(base_config(self.tmp, self.bundle, self.custody_path, self.key, mode="site",
                                       production_hosts=[]))
        with self.assertRaisesRegex(ir.Refused, "require_internet_disconnected"):
            ir.load_config(base_config(self.tmp, self.bundle, self.custody_path, self.key, mode="site",
                                       require_internet_disconnected=False))
        with self.assertRaisesRegex(ir.Refused, "waivers"):
            ir.load_config(base_config(self.tmp, self.bundle, self.custody_path, self.key, mode="site",
                                       rehearsal_waivers=["isolation.production_unreachable"],
                                       verification={"source_observation": str(self.tmp / "obs.json"),
                                                     "dashboards": [{"id": ORG, "from": CREATED, "to": CREATED}]}))
        with self.assertRaisesRegex(ir.Refused, "source observation"):
            ir.load_config(base_config(self.tmp, self.bundle, self.custody_path, self.key, mode="site"))

    def test_teardown_only_removes_labelled_prefixed_resources(self) -> None:
        class Lister(FakeDocker):
            def __call__(self, *args, **kwargs):
                self.calls.append(list(args))
                listing = args[0] in ("ps",) or args[:2] in (("volume", "ls"), ("network", "ls"))
                names = "nx-dr-unit-test-postgres\nnexolab-central-postgres-1\n" if listing else ""
                return subprocess.CompletedProcess(list(args), 0, names.encode(), b"")
        docker = Lister()
        removed = ir.teardown(docker, "nx-dr-unit-test")
        self.assertEqual(removed["containers"], ["nx-dr-unit-test-postgres"])
        self.assertFalse(any("nexolab-central-postgres-1" in c for c in docker.calls if "rm" in c))
        self.assertTrue(all(f"label={ir.LABEL}=nx-dr-unit-test" in c for c in docker.calls
                            if c[0] in ("ps",) or c[1:2] == ["ls"]))
        with self.assertRaises(ir.Refused):
            ir.teardown(docker, "nexolab-central")


class VerificationTests(unittest.TestCase):
    ARCHIVE = (
        "SET statement_timeout = 0;\n"
        "COPY public.telemetry_samples (id, event_id, node_id, captured_at, metric, equipment_id, channel_id) FROM stdin;\n"
        "1\te1\tedge-01\t2026-11-20 06:00:00+00\ttemperature\tSIM-1\tair\n"
        "2\te2\tedge-01\t2026-11-20 07:00:00.5+02\ttemperature\tSIM-1\tair\n"
        "3\te3\tedge-02\t2026-11-20 05:00:00+00\thumidity\tSIM-2\trh\n"
        "\\.\n"
        "COPY public.\"Odd Table\" (id) FROM stdin;\n"
        "\\.\n"
        "COPY public.live_dashboards (id, view_settings) FROM stdin;\n"
        "d1\t{\"range_kind\": \"custom\"}\n"
        "\\.\n"
    )

    def test_archive_row_counts_and_latest_per_channel(self) -> None:
        parsed = ir.parse_archive_data(io.StringIO(self.ARCHIVE))
        self.assertEqual(parsed["table_counts"], {"public.telemetry_samples": 3, "public.Odd Table": 0,
                                                  "public.live_dashboards": 1})
        self.assertEqual(parsed["latest_captured_at"]["edge-01|SIM-1|air|temperature"],
                         "2026-11-20T06:00:00.000000Z")
        self.assertEqual(parsed["latest_captured_at"]["edge-02|SIM-2|rh|humidity"], "2026-11-20T05:00:00.000000Z")

    def test_truncated_archive_fails(self) -> None:
        with self.assertRaises(ir.RestoreFailed):
            ir.parse_archive_data(io.StringIO("COPY public.t (id) FROM stdin;\n1\n"))

    def test_altered_row_count_is_detected_and_fails_status(self) -> None:
        archive = {"public.telemetry_samples": 5760, "public.live_dashboards": 1}
        restored = {"public.telemetry_samples": 5759, "public.live_dashboards": 1}
        diffs = ir.compare_counts(archive, restored)
        self.assertEqual(diffs, [{"table": "public.telemetry_samples", "archive": 5760, "restored": 5759}])
        self.assertEqual(ir.compare_counts(archive, {"public.telemetry_samples": 5760})[0]["restored"], None)
        checks = passing_checks()
        checks.items[[i["name"] for i in checks.items].index("postgresql.row_counts_equal_archive")]["passed"] = False
        self.assertEqual(ir.evaluate_status(checks, rehearsal=False), "FAIL")

    def test_latest_difference_is_detected(self) -> None:
        self.assertTrue(ir.compare_latest({"a": "2026-01-01T00:00:00.000000Z"}, {"a": "2025-12-31T00:00:00.000000Z"}))

    def test_status_requires_every_mandatory_check(self) -> None:
        self.assertEqual(ir.evaluate_status(passing_checks(), rehearsal=False), "PASS")
        self.assertEqual(ir.evaluate_status(passing_checks(), rehearsal=True), "REHEARSAL_PASS")
        partial = ir.Checks([i for i in passing_checks().items if i["name"] != "local_auth.login_with_restored_keys"])
        self.assertEqual(ir.evaluate_status(partial, rehearsal=False), "FAIL")
        listing_only = ir.Checks([{"name": "postgresql.restored", "passed": True, "detail": "pg_restore --list"}])
        self.assertEqual(ir.evaluate_status(listing_only, rehearsal=False), "FAIL")

    def test_waived_check_is_visible_and_never_site_pass(self) -> None:
        checks = ir.Checks(waivers=frozenset({"isolation.production_unreachable"}))
        for item in passing_checks().items:
            checks.add(item["name"], item["name"] != "isolation.production_unreachable")
        self.assertEqual(checks.waived(), ["isolation.production_unreachable"])
        self.assertEqual(ir.evaluate_status(checks, rehearsal=True), "REHEARSAL_PASS_WITH_WAIVERS")
        self.assertEqual(ir.evaluate_status(checks, rehearsal=False), "FAIL")

    def test_rpo_rto_and_objective_gaps(self) -> None:
        created = datetime(2026, 11, 21, 2, 0, tzinfo=timezone.utc)
        started = datetime(2026, 11, 22, 9, 0, tzinfo=timezone.utc)
        ready = started + timedelta(seconds=754.5)
        result = ir.compute_rpo_rto(backup_created_at=created, restore_started_at=started, ready_at=ready,
                                    newest_data_at=created - timedelta(seconds=30),
                                    objectives={"software_rpo_seconds": 0, "software_restore_target_seconds": 600})
        self.assertEqual(result["rto_seconds"], 754.5)
        self.assertEqual(result["rpo_seconds"], (ready - created).total_seconds())
        self.assertEqual(result["gaps"]["rto_gap_seconds"], 154.5)
        self.assertFalse(result["gaps"]["rto_objective_met"])
        self.assertFalse(result["gaps"]["rpo_objective_met"])
        self.assertEqual(result["newest_restored_sample_age_seconds"], (ready - created).total_seconds() + 30)
        not_ready = ir.compute_rpo_rto(backup_created_at=created, restore_started_at=started, ready_at=None,
                                       newest_data_at=None, objectives={})
        self.assertIsNone(not_ready["rto_seconds"])

    def test_source_observation_growth_is_explained_but_excess_fails(self) -> None:
        backup = datetime(2026, 11, 22, 10, 0, tzinfo=timezone.utc)
        observation = {"table_counts": {"public.telemetry_samples": 110, "public.security_audit_events": 4},
                       "latest_captured_at": {"c1": "2026-11-22T10:30:00.000000Z", "c2": "2026-11-22T09:00:00Z"}}
        ok = ir.compare_with_observation(observation, {"public.telemetry_samples": 100,
                                                       "public.security_audit_events": 4},
                                         {"c1": "2026-11-22T09:59:00.000000Z", "c2": "2026-11-22T09:00:00.000000Z"},
                                         backup)
        self.assertTrue(ok["passed"])
        self.assertEqual(len(ok["explained_by_consistency_boundary"]), 2)
        bad = ir.compare_with_observation(observation, {"public.telemetry_samples": 111,
                                                        "public.security_audit_events": 4},
                                          {"c2": "2026-11-22T08:00:00.000000Z"}, backup)
        self.assertFalse(bad["passed"])
        self.assertEqual(len(bad["failures"]), 2)

    def test_domain_mapping_reuses_existing_sql(self) -> None:
        mapping = ir.parse_domain_tables((ROOT / "scripts" / "disaster-recovery-domain-counts.sql").read_text())
        self.assertEqual(mapping["equipment_images"], "public.equipment_images")
        self.assertEqual(mapping["nodes"], "public.central_nodes")

    def test_timestamp_normalisation(self) -> None:
        for value in ("2026-11-20 08:00:00+02", "2026-11-20T06:00:00+00:00", "2026-11-20T06:00:00Z",
                      "2026-11-20 06:00:00.000000+00"):
            self.assertEqual(ir.normalize_timestamp(value), "2026-11-20T06:00:00.000000Z")


def passing_checks() -> "ir.Checks":
    checks = ir.Checks()
    for name in ir.REQUIRED_CHECKS:
        checks.add(name, True)
    return checks


def receipt_payload(evidence_class: str, status: str) -> dict:
    stores = {s: ir.store_verification_block(s, {"ok": True}, True) for s in ir.V2_STORES}
    pair = ir.store_verification_block("local-auth-keypair", {"pair": True}, True)
    stores["local-auth-private-key"] = stores["local-auth-public-key"] = pair
    return {"kind": ir.RECEIPT_KIND, "evidence_class": evidence_class, "status": status,
            "checks": passing_checks().items, "stores": stores,
            "target": {"identity_sha256": "a" * 64}, "inputs": {"destination_identity_sha256": "d" * 64}}


class ReceiptTests(unittest.TestCase):
    def test_receipt_hash_sidecar_and_tamper_detection(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            path, digest = ir.write_receipt(receipt_payload("LOCAL_REHEARSAL_NOT_SITE_EVIDENCE", "REHEARSAL_PASS"),
                                            Path(tmp))
            self.assertEqual(hashlib.sha256(path.read_bytes()).hexdigest(), digest)
            result = ir.verify_receipt_file(path)
            self.assertTrue(result["sidecar_matches"] and result["status_consistent"])
            data = json.loads(path.read_text())
            data["status"] = "PASS"
            path.write_text(json.dumps(data))
            result = ir.verify_receipt_file(path)
            self.assertFalse(result["sidecar_matches"])
            self.assertFalse(result["status_consistent"])

    def test_rehearsal_never_sets_isolated_restore_verified(self) -> None:
        fields = ir.v2_fields(receipt_payload("LOCAL_REHEARSAL_NOT_SITE_EVIDENCE", "REHEARSAL_PASS"), "b" * 64)
        self.assertFalse(fields["storage"]["isolated_restore_verified"])
        self.assertTrue(all(a["status"] == "unverified" for a in fields["assets_restore"].values()))
        self.assertIn("not site evidence", fields["note"])

    def test_site_pass_fields_match_the_v2_inventory_contract(self) -> None:
        fields = ir.v2_fields(receipt_payload("SITE_ISOLATED_RESTORE", "PASS"), "b" * 64)
        storage = fields["storage"]
        self.assertTrue(storage["isolated_restore_verified"])
        self.assertEqual(storage["restore_target_kind"], "isolated_host")
        self.assertNotEqual(storage["restore_target_identity_sha256"], storage["destination_identity_sha256"])
        self.assertTrue({"isolated_restore_verified", "restore_target_kind", "restore_target_identity_sha256",
                         "restore_receipt_sha256"} <= v2.STORAGE_FIELDS)
        for store, block in fields["assets_restore"].items():
            self.assertEqual(set(block), v2.RESTORE_FIELDS, store)
            self.assertEqual(block["status"], "verified")
        self.assertEqual(fields["assets_restore"]["local-auth-private-key"]["verification_sha256"],
                         fields["assets_restore"]["local-auth-public-key"]["verification_sha256"])

    def test_rehearsal_statement_is_explicit(self) -> None:
        self.assertIn("NOT site evidence", ir.REHEARSAL_STATEMENT)


# ----------------------------------------------------------------- #2360 mode=local (Backup Lite)

MiB = 1024**2
GiB = 1024**3
LOCAL_PREFIX = "nx-dr-lite-unit-test"
ACCOUNT_ID = "5d0c3a52-6f5e-4c1b-9a43-0d1c2b3a4f50"


def backup_receipt_for(bundle: Path, *, key: bytes = KEY) -> dict:
    """The leaf-A (#1630) receipt the capture writes next to the bundle."""
    verified = drs.verify_file(bundle, key)
    return {"schema_version": 1, "kind": "nexolab-dr-backup-receipt", "format": drs.FORMAT, "created_at": CREATED,
            "key_fingerprint": drs.key_fingerprint(key),
            "bundle": {"file": bundle.name, "size": bundle.stat().st_size,
                       "sha256": hashlib.sha256(bundle.read_bytes()).hexdigest()},
            "stores": [dict(s, duration_seconds=0.5) for s in verified.manifest["stores"]]}


def local_config(tmp: Path, bundle: Path, receipt: Path, key_path: Path, **overrides) -> Path:
    """#2376: no local_auth (no restore-check password) in local mode."""
    config = {
        "schema_version": 1, "kind": "nexolab-dr-isolated-restore", "mode": "local",
        "media": {"bundle": str(bundle), "backup_receipt": str(receipt)},
        "key_file": str(key_path), "work_dir": str(tmp / "work"), "evidence_dir": str(tmp / "evidence"),
        "resource_prefix": LOCAL_PREFIX,
        "images": {"telemetry": "t:1", "postgres": "p:1", "object_storage": "o:1", "mqtt": "m:1"},
        "approved_image_ids": ["sha256:" + "1" * 64],
        "production_hosts": ["192.0.2.10"],
        "local_resources": {"watch_interval_seconds": 60},
    }
    for key, value in overrides.items():
        if value is None:
            config.pop(key, None)
        else:
            config[key] = value
    path = tmp / "local-config.json"
    path.write_text(json.dumps(config), encoding="utf-8")
    return path


class LocalFakeDocker(FakeDocker):
    """The production host: production resources exist, Docker enforces limits and reports them back."""

    def __init__(self, *, apply_limits: bool = True, info: dict | None = None, on_call=None) -> None:
        super().__init__()
        self.apply_limits = apply_limits
        self.info = {"ID": "engine", "Architecture": "aarch64", "KernelVersion": "6", "MemoryLimit": True,
                     "SwapLimit": True, "CpuCfsQuota": True, "PidsLimit": True, "DockerRootDir": "/var/lib/docker",
                     **(info or {})}
        self.on_call = on_call
        self.started: dict[str, dict] = {}
        self.volumes: list[str] = []
        self.networks: list[str] = []
        self.removed: list[str] = []
        self.egress = {"reachable": [], "resolved": []}

    @staticmethod
    def host_limits(args) -> dict:
        def value(flag):
            return args[args.index(flag) + 1] if flag in args else None
        if value("--memory") is None:
            return {}
        return {"Memory": int(value("--memory")[:-1]) * MiB, "MemorySwap": int(value("--memory-swap")[:-1]) * MiB,
                "NanoCpus": int(round(float(value("--cpus")) * 1e9)), "PidsLimit": int(value("--pids-limit"))}

    def __call__(self, *args, input_bytes=None, stdin=None, check=True, timeout=600):
        self.calls.append(list(args))
        out = b""
        labelled = "--filter" in args
        if args[0] == "info":
            out = json.dumps(self.info).encode()
        elif args[0] == "ps":
            out = "\n".join([*self.started, "nexolab-central-postgres-1"] if labelled
                            else ["nexolab-central-postgres-1", "nexolab-edge-mqtt-1"]).encode()
        elif args[:2] == ("volume", "ls"):
            out = "\n".join([*self.volumes, "nexolab-central-postgres-data"] if labelled
                            else ["nexolab-central-postgres-data"]).encode()
        elif args[:2] == ("network", "ls"):
            out = "\n".join([*self.networks, "nexolab-central_default"] if labelled else ["bridge"]).encode()
        elif args[:2] == ("image", "inspect"):
            out = json.dumps([{"Id": "sha256:" + "1" * 64, "Architecture": "arm64", "RepoDigests": []}]).encode()
        elif args[:2] == ("network", "create"):
            self.networks.append(args[-1])
        elif args[:2] == ("volume", "create"):
            self.volumes.append(args[-1])
        elif args[:2] == ("network", "inspect"):
            out = json.dumps([{"Internal": True,
                               "IPAM": {"Config": [{"Subnet": "172.30.9.0/24", "Gateway": "172.30.9.1"}]}}]).encode()
        elif args[:2] == ("run", "-d"):
            self.started[args[args.index("--name") + 1]] = self.host_limits(args)
        elif args[0] == "inspect":
            limits = self.started.get(args[1], {}) if self.apply_limits else {}
            out = json.dumps([{"HostConfig": {"PortBindings": {}, **limits}, "State": {"Running": True}}]).encode()
        elif args[0] == "run":
            if "-c" in args and args[args.index("-c") + 1] == ir.HELPER:
                op = json.loads(args[-1])
                out = json.dumps({"files": [], "non_regular": 0} if op["op"] == "tree" else {"ok": True}).encode()
            elif "heads" in args:
                out = b"0045 (head)\n"
            elif "assert-private" in args:
                out = b"private\n"
        elif args[0] == "exec" and "psql" in args:
            sql = (input_bytes or b"").decode()
            out = b"0045" if "string_agg" in sql else b"f" if "to_regclass" in sql else b"{}"
        elif args[0] == "exec" and ir.EGRESS_PROBE in args:
            out = json.dumps(self.egress).encode()
        elif args[0] in ("rm", "volume", "network") and "rm" in args[:2]:
            self.removed.append(args[-1])
            self.started.pop(args[-1], None)
            for pool in (self.volumes, self.networks):
                if args[-1] in pool:
                    pool.remove(args[-1])
        if self.on_call is not None:
            self.on_call(list(args))
        return subprocess.CompletedProcess(list(args), 0, out, b"")


class StubbedLocalRestore(ir.Restore):
    """mode=local with the per-store work replaced by passing checks. Preflight, the resource guard, the
    memory watch, the Docker resources, the plaintext session, the limits and the teardown stay real."""

    def restore_postgresql(self, plaintext, entry):
        self._run_service("postgres", self.config.images["postgres"], [], [])
        for name in ("postgresql.restored", "postgresql.row_counts_equal_archive",
                     "postgresql.latest_captured_at_equal_archive"):
            self.checks.add(name, True)
        self.archive = {"table_counts": {"public.telemetry_samples": 2}, "latest_captured_at": {}}
        self.restored_pg = {"table_counts": {"public.telemetry_samples": 2},
                            "latest_captured_at": {"c": "2026-11-22T09:59:00.000000Z"}}
        return {"tables": 1}

    def restore_objects(self, plaintext, entry):
        self.helper(self.volumes["object-storage"], {"op": "tree"})
        self.checks.add("object_storage.tree_equals_archive", True)
        self.checks.add("object_storage.reference_integrity", True)
        return {"files": 0}

    def restore_mqtt(self, plaintext, entry):
        self._run_service("mqtt", self.config.images["mqtt"], [], [])
        self.checks.add("mqtt.dynamic_security_present", True)
        self.checks.add("mqtt.broker_started", True)
        return {"files": 0}

    def restore_tree_store(self, store, plaintext, entry):
        self.checks.add(f"{store}.tree_equals_archive", True)
        return {"files": 0}

    def restore_sqlite(self, store, plaintext, entry, name, uid):
        self.checks.add(f"{store}.sqlite_restored", True)
        return {"file": name}

    def restore_local_auth(self, plaintext, entries):
        self.public_pem = b""
        self.checks.add("local_auth.keypair_matches", True)
        return {"matches": True}

    def migrate(self):
        self.checks.add("postgresql.migrations_at_head", True)
        return {"upgrade_was_noop": True}

    def start_object_storage(self):
        self._run_service("object-storage", self.config.images["object_storage"], [], [])

    def check_s3(self):
        self.checks.add("object_storage.bucket_private", True)
        return {"bucket_private": True}

    def start_telemetry(self):
        self._run_service("telemetry", self.config.images["telemetry"], [], [])

    def wait_ready(self):
        return self.clock(), {"status": "ready", "database": "ready"}

    def egress_blocked(self):
        self.checks.add("isolation.container_egress_blocked", True)
        return {"reachable": []}

    def select_check_account(self):
        return {"account_id": ACCOUNT_ID, "subject": ACCOUNT_ID, "organization_id": ORG}

    def probe_application(self, dashboards):
        self.checks.add(ir.LOCAL_TOKEN_CHECK, True, {"token_signature": {"verified": True}})
        return {"dashboards": []}

    def _domains(self):
        return {}


def _never_probe(*_args):
    raise AssertionError("the production host must not be probed from itself")


class LocalFixture(Fixture):
    def setUp(self) -> None:
        super().setUp()
        self.receipt_path = self.media / (self.bundle.name[:-4] + ".receipt.json")
        self.receipt_path.write_text(json.dumps(backup_receipt_for(self.bundle)), encoding="utf-8")

    def local_restore(self, docker=None, *, stubbed=False, resolve=lambda _h: [], meminfo=lambda: 3 * GiB,
                      loadavg=lambda: 0.2, cpu_count=lambda: 4, disk_free=lambda _p: 50 * GiB, **overrides):
        config = ir.load_config(local_config(self.tmp, self.bundle, self.receipt_path, self.key, **overrides))
        cls = StubbedLocalRestore if stubbed else ir.Restore
        return cls(config, docker=docker or LocalFakeDocker(), environ={}, resolve=resolve, connect=_never_probe,
                   meminfo=meminfo, loadavg=loadavg, cpu_count=cpu_count, disk_free=disk_free)


class LocalModeConfigTests(LocalFixture):
    def test_local_mode_takes_the_leaf_a_receipt_never_a_custody_receipt(self) -> None:
        config = ir.load_config(local_config(self.tmp, self.bundle, self.receipt_path, self.key))
        self.assertTrue(config.local)
        self.assertIsNone(config.custody_receipt)
        self.assertEqual(config.backup_receipt, self.receipt_path)
        with self.assertRaisesRegex(ir.Refused, "never a custody receipt"):
            ir.load_config(local_config(self.tmp, self.bundle, self.receipt_path, self.key, media={
                "bundle": str(self.bundle), "backup_receipt": str(self.receipt_path),
                "custody_receipt": str(self.custody_path)}))
        with self.assertRaisesRegex(ir.Refused, "backup_receipt"):
            ir.load_config(local_config(self.tmp, self.bundle, self.receipt_path, self.key,
                                        media={"bundle": str(self.bundle)}))

    def test_offline_proof_and_waivers_cannot_be_configured(self) -> None:
        for value in (True, False):
            with self.subTest(value=value), self.assertRaisesRegex(ir.Refused, "not applicable"):
                ir.load_config(local_config(self.tmp, self.bundle, self.receipt_path, self.key,
                                            require_internet_disconnected=value))
        with self.assertRaisesRegex(ir.Refused, "waivers are forbidden in local mode"):
            ir.load_config(local_config(self.tmp, self.bundle, self.receipt_path, self.key,
                                        rehearsal_waivers=["isolation.production_unreachable"]))
        with self.assertRaisesRegex(ir.Refused, "not accepted"):
            ir.load_config(local_config(self.tmp, self.bundle, self.receipt_path, self.key,
                                        database_url="postgresql://127.0.0.1/nexolab"))

    def test_resource_limits_have_safe_defaults_and_bounds(self) -> None:
        config = ir.load_config(local_config(self.tmp, self.bundle, self.receipt_path, self.key, local_resources=None))
        self.assertEqual(config.local_resources["container_memory_mib"],
                         {"postgres": 256, "telemetry": 320, "object_storage": 96, "mqtt": 48, "helper": 192})
        self.assertEqual((config.local_resources["cpus"], config.local_resources["pids_limit"],
                          config.local_resources["memory_reserve_mib"]), (1.0, 256, 512))
        self.assertEqual(ir.resource_limit_flags(config.local_resources, "object-storage"),
                         ["--memory", "96m", "--memory-swap", "96m", "--cpus", "1", "--pids-limit", "256"])
        for bad in ({"container_memory_mib": {"postgres": 16}}, {"container_memory_mib": {"redis": 64}},
                    {"cpus": 0}, {"cpus": True}, {"pids_limit": 8}, {"memory_reserve_mib": 256},
                    {"restore_size_factor": 1}, {"swap_mib": 64}):
            with self.subTest(bad=bad), self.assertRaises(ir.Refused):
                ir.load_config(local_config(self.tmp, self.bundle, self.receipt_path, self.key, local_resources=bad))
        with self.assertRaisesRegex(ir.Refused, "only in local mode"):
            ir.load_config(base_config(self.tmp, self.bundle, self.custody_path, self.key,
                                       local_resources={"cpus": 1}))

    def test_site_and_rehearsal_runs_are_unchanged(self) -> None:
        restore = self.restore(FakeDocker())
        self.assertIs(restore.docker, restore.raw_docker)
        self.assertIsNone(restore.watch)
        self.assertEqual(restore._limits("postgres"), [])
        self.assertEqual(restore.config.local_resources, {})


class LocalModeGuardTests(LocalFixture):
    def test_same_host_proofs_are_not_applicable_never_waived(self) -> None:
        docker = LocalFakeDocker()
        restore = self.local_restore(docker, resolve=lambda _h: ["127.0.1.1", "192.0.2.77"],
                                     production_hosts=["192.0.2.10", "nexolab-edge-01"])
        with mock.patch.object(ir.socket, "gethostname", return_value="nexolab-edge-01"):
            target = restore.preflight()
        items = {i["name"]: i for i in restore.checks.items}
        for name in ("isolation.production_unreachable", "isolation.internet_disconnected"):
            self.assertTrue(items[name]["not_applicable"])
            self.assertIsNone(items[name]["passed"])
            self.assertEqual(items[name]["detail"], "not applicable: same host")
            self.assertNotIn("waived", items[name])
        self.assertEqual(restore.checks.waived(), [])
        self.assertEqual(restore.checks.failed(), [])
        self.assertEqual(target["isolation"]["not_applicable"], "not applicable: same host")
        self.assertEqual(restore.production_addresses, ["192.0.2.10", "192.0.2.77"])  # loopback excluded
        self.assertTrue(any("never touched" in w for w in restore.warnings))
        self.assertTrue(target["resource_guard"]["passed"])
        self.assertEqual(docker.mutating_calls(), [])

    def test_preflight_stays_strict_on_the_same_host(self) -> None:
        restore = ir.Restore(ir.load_config(local_config(self.tmp, self.bundle, self.receipt_path, self.key)),
                             docker=LocalFakeDocker(), environ={"DATABASE_URL": "x"}, connect=_never_probe)
        with self.assertRaisesRegex(ir.Refused, "DATABASE_URL"):
            restore.preflight()
        (self.tmp / "work").mkdir()
        with self.assertRaisesRegex(ir.Refused, "fresh"):
            self.local_restore().preflight()
        (self.tmp / "work").rmdir()

        class Existing(LocalFakeDocker):
            def __call__(self, *args, **kwargs):
                if args[:2] == ("volume", "ls") and "--filter" not in args:
                    self.calls.append(list(args))
                    return subprocess.CompletedProcess(list(args), 0, f"{LOCAL_PREFIX}-postgres-data".encode(), b"")
                return super().__call__(*args, **kwargs)
        with self.assertRaisesRegex(ir.Refused, "already exist"):
            self.local_restore(Existing()).preflight()

    def test_resource_guard_refuses_before_any_docker_mutation(self) -> None:
        cases = {
            "MemAvailable": {"meminfo": lambda: 1423 * MiB},      # < 912 MiB limits + 512 MiB reserve
            "load": {"loadavg": lambda: 3.01},                     # > 0.75 x 4 CPUs
            "free space": {"disk_free": lambda _p: 20 * GiB},      # < 20 GiB + estimated restore size
        }
        for needle, overrides in cases.items():
            with self.subTest(needle=needle):
                docker = LocalFakeDocker()
                restore = self.local_restore(docker, **overrides)
                with self.assertRaisesRegex(ir.Refused, needle):
                    restore.run()
                self.assertEqual(docker.mutating_calls(), [])
                self.assertFalse((self.tmp / "work").exists())
                guard = next(i for i in restore.checks.items if i["name"] == "resources.preflight")
                self.assertFalse(guard["passed"])
                self.assertEqual(restore.receipt["status"], "FAIL")
        docker = LocalFakeDocker(info={"MemoryLimit": False})
        with self.assertRaisesRegex(ir.Refused, "MemoryLimit"):
            self.local_restore(docker).run()
        self.assertEqual(docker.mutating_calls(), [])

    def test_guard_arithmetic(self) -> None:
        resources = ir.parse_local_resources(None, "local")
        bundle = 19 * MiB
        estimate = 512 * MiB + 8 * bundle
        ok = ir.local_resource_preflight(resources, mem_available=1424 * MiB, load1=3.0, cpus=4,
                                         free={"/w": 20 * GiB + estimate}, bundle_bytes=bundle)
        self.assertTrue(ok["passed"], ok["findings"])
        self.assertEqual(ok["memory_required_bytes"], 1424 * MiB)
        self.assertEqual(ok["estimated_restore_bytes"], estimate)
        for changes in ({"mem_available": 1424 * MiB - 1}, {"load1": 3.001}, {"free": {"/w": 20 * GiB + estimate - 1}}):
            arguments = {"mem_available": 1424 * MiB, "load1": 3.0, "cpus": 4, "free": {"/w": 20 * GiB + estimate},
                         "bundle_bytes": bundle, **changes}
            with self.subTest(changes=changes):
                self.assertFalse(ir.local_resource_preflight(resources, **arguments)["passed"])

    def test_every_docker_run_carries_isolation_flags_and_limits(self) -> None:
        docker = LocalFakeDocker()
        restore = self.local_restore(docker)
        restore.preflight()
        restore.create_resources()
        restore.helper(restore.volumes["mqtt-dynamic-security"], {"op": "tree"})
        restore._run_service("postgres", "p:1", [], [])
        dump = self.tmp / "nexolab.dump"
        dump.write_bytes(b"PGDMP")
        popen_argv: list[list[str]] = []

        class RecordingPopen:
            def __init__(self, argv, **_kwargs):
                popen_argv.append(list(argv))
                self.stdout = io.BytesIO(b"COPY public.t (id) FROM stdin;\n1\n\\.\n")
                self.stderr = io.BytesIO(b"")

            def wait(self):
                return 0
        with mock.patch.object(ir.subprocess, "Popen", RecordingPopen):
            self.assertEqual(restore.archive_data(dump)["table_counts"], {"public.t": 1})
        restore.pg_password = "x"
        restore.archive = {"table_counts": {}, "latest_captured_at": {}}
        restore.restored_pg = {"table_counts": {}, "latest_captured_at": {}}
        restore.migrate()
        restore.start_object_storage()
        restore.check_s3()
        restore._run_service("mqtt", "m:1", [], [])
        restore.start_telemetry()
        runs = [c for c in docker.calls if c[0] == "run"] + [argv[1:] for argv in popen_argv]
        self.assertGreaterEqual(len(runs), 10)
        for call in runs:
            with self.subTest(call=" ".join(call[:6])):
                self.assertEqual(call[call.index("--pull") + 1], "never")
                self.assertIn(f"{ir.LABEL}={LOCAL_PREFIX}", call)
                self.assertTrue({"-p", "--publish", "-P", "--publish-all", "--privileged"}.isdisjoint(call))
                self.assertIn(call[call.index("--network") + 1], ("none", restore.network))
                memory = call[call.index("--memory") + 1]
                self.assertRegex(memory, r"^\d+m$")
                self.assertEqual(call[call.index("--memory-swap") + 1], memory)
                self.assertEqual(call[call.index("--cpus") + 1], "1")
                self.assertEqual(call[call.index("--pids-limit") + 1], "256")
        self.assertEqual(set(restore.applied_limits), {"postgres", "object-storage", "mqtt", "telemetry"})
        created = [c for c in docker.calls if c[:2] == ["network", "create"]]
        self.assertEqual(created[0][2], "--internal")

    def test_missing_container_limits_fail_the_run(self) -> None:
        restore = self.local_restore(LocalFakeDocker(apply_limits=False))
        restore.preflight()
        restore.create_resources()
        with self.assertRaisesRegex(ir.RestoreFailed, "resource limits"):
            restore._run_service("postgres", "p:1", [], [])
        failed = [i for i in restore.checks.items if i["name"] == "resources.container_limits"]
        self.assertFalse(failed[0]["passed"])

    def test_host_gateway_reachability_is_reported_and_production_still_fails(self) -> None:
        docker = LocalFakeDocker()
        restore = self.local_restore(docker)
        restore.preflight()
        restore.create_resources()
        docker.egress = {"reachable": ["172.30.9.1:22"], "resolved": []}
        data = restore.egress_blocked()
        probe = next(c for c in docker.calls if ir.EGRESS_PROBE in c)
        self.assertIn(["172.30.9.1", 22], json.loads(probe[-1])["connect"])
        self.assertEqual(data["host_gateway_reachable"], ["172.30.9.1:22"])
        self.assertTrue(restore.checks.items[-1]["passed"])
        self.assertTrue(any("internal network gateway" in w for w in restore.warnings))
        docker.egress = {"reachable": ["192.0.2.10:5432"], "resolved": []}
        restore.egress_blocked()
        self.assertFalse(restore.checks.items[-1]["passed"])

    def test_local_inputs_bind_the_leaf_a_receipt_before_any_mutation(self) -> None:
        receipt = backup_receipt_for(self.bundle)
        receipt["bundle"]["sha256"] = "0" * 64
        self.receipt_path.write_text(json.dumps(receipt), encoding="utf-8")
        docker = LocalFakeDocker()
        with self.assertRaisesRegex(ir.Refused, "leaf-A backup receipt"):
            self.local_restore(docker, stubbed=True).run()
        self.assertEqual(docker.mutating_calls(), [])
        self.receipt_path.write_text(json.dumps(backup_receipt_for(self.bundle)), encoding="utf-8")
        self.key.write_bytes(bytes(32))
        docker = LocalFakeDocker()
        with self.assertRaisesRegex(ir.Refused, "key file does not match"):
            self.local_restore(docker, stubbed=True).run()
        self.assertEqual(docker.mutating_calls(), [])


class LocalModeRunTests(LocalFixture):
    def test_local_run_is_local_restore_verified_and_not_dr_evidence(self) -> None:
        docker = LocalFakeDocker()
        restore = self.local_restore(docker, stubbed=True)
        receipt = restore.run()
        self.assertEqual(receipt["status"], "LOCAL_RESTORE_VERIFIED", receipt.get("failed_checks"))
        self.assertEqual(receipt["evidence_class"], "LOCAL_SAME_HOST_CHECK_NOT_DR_EVIDENCE")
        self.assertTrue(receipt["statement"].startswith("same-host check; not off-device DR evidence (#1632)"))
        self.assertIn("must not be used to set isolated_restore_verified", receipt["statement"])
        self.assertEqual(receipt["failed_checks"], [])
        self.assertEqual(receipt["waived_checks"], [])
        self.assertEqual(sorted(i["name"] for i in receipt["checks"] if i.get("not_applicable")),
                         sorted(ir.LOCAL_NOT_APPLICABLE))
        self.assertEqual(receipt["inputs"]["destination_kind"], "same_host_local")
        self.assertIsNone(receipt["inputs"]["destination_identity_sha256"])
        names = {i["name"] for i in receipt["checks"]}
        self.assertTrue({"local.backup_receipt_verified", "stream.matches_backup_receipt", "resources.preflight",
                         "resources.container_limits", "resources.memory_watch", ir.LOCAL_TOKEN_CHECK} <= names)
        self.assertTrue(names.isdisjoint({"custody.verified", "stream.matches_custody_manifest",
                                          "local_auth.login_with_restored_keys"}))
        self.assertIn("token", receipt["stores"]["local-auth-private-key"]["verification"])
        self.assertFalse((self.tmp / "work" / "plaintext").exists())
        self.assertFalse((self.tmp / "work" / "runtime-secrets").exists())
        for call in (c for c in docker.calls if c[0] == "run"):
            self.assertIn("--memory", call)
        path, digest = ir.write_outputs(receipt, restore.config)
        self.assertFalse((self.tmp / "evidence" / "inventory-v2-restore-fields.json").exists())
        check = ir.verify_receipt_file(path)
        self.assertTrue(check["sidecar_matches"] and check["status_consistent"])
        self.assertFalse(ir.v2_fields(receipt, digest)["storage"]["isolated_restore_verified"])
        removed = restore.teardown()
        self.assertTrue(all(name.startswith(LOCAL_PREFIX + "-") for kind in removed.values() for name in kind))
        self.assertEqual(len(removed["containers"]), 4)
        self.assertFalse(any(name.startswith("nexolab-") for name in docker.removed))

    def test_memory_watch_aborts_and_removes_only_its_own_resources(self) -> None:
        memory = {"available": 3 * GiB}

        def on_call(args):
            if args[:2] == ["run", "-d"] and f"{LOCAL_PREFIX}-postgres" in args:
                memory["available"] = 300 * MiB
        docker = LocalFakeDocker(on_call=on_call)
        restore = self.local_restore(docker, stubbed=True, meminfo=lambda: memory["available"])
        with self.assertRaisesRegex(ir.ResourceAbort, "fell below the reserve"):
            restore.run()
        self.assertEqual(restore.receipt["status"], "FAIL")
        self.assertTrue(restore.receipt["plaintext_removed_after_failure"])
        self.assertFalse((self.tmp / "work" / "plaintext").exists())
        self.assertFalse((self.tmp / "work" / "runtime-secrets").exists())
        watch = next(i for i in restore.checks.items if i["name"] == "resources.memory_watch")
        self.assertFalse(watch["passed"])
        self.assertEqual(watch["detail"]["lowest_mem_available_bytes"], 300 * MiB)
        self.assertEqual(docker.removed, [f"{LOCAL_PREFIX}-postgres"])  # removed at once by the watch
        self.assertFalse(any(c[:2] == ["run", "-d"] and f"{LOCAL_PREFIX}-mqtt" in c for c in docker.calls))
        removed = restore.teardown()  # what main() does after any failure
        self.assertTrue(all(name.startswith(LOCAL_PREFIX + "-") for kind in removed.values() for name in kind))
        self.assertFalse(any(name.startswith("nexolab-") for name in docker.removed))

    def test_transient_helpers_get_run_prefixed_names_the_watch_can_stop(self) -> None:
        """#2373 review: an unnamed `run --rm` helper escaped the teardown's `<prefix>-` name filter."""
        self.assertEqual(ir.name_transient_run(["run", "--rm", "-i", "img"], "p-tmp-1"),
                         ["run", "--name", "p-tmp-1", "--rm", "-i", "img"])
        for unchanged in (["run", "-d", "--name", "p-postgres", "img"], ["run", "--rm", "--name", "x", "img"],
                          ["ps", "-a"], []):
            self.assertEqual(ir.name_transient_run(unchanged, "p-tmp-9"), unchanged)
        inner = LocalFakeDocker()
        guarded = ir.GuardedDocker(inner, lambda: None, LOCAL_PREFIX)
        guarded("run", "--rm", "--network", "none", "img", "true")
        guarded("run", "--rm", "--network", "none", "img", "true")
        guarded("run", "-d", "--name", f"{LOCAL_PREFIX}-postgres", "img")
        names = [call[call.index("--name") + 1] for call in inner.calls if call[0] == "run"]
        self.assertEqual(names, [f"{LOCAL_PREFIX}-tmp-1", f"{LOCAL_PREFIX}-tmp-2", f"{LOCAL_PREFIX}-postgres"])
        self.assertEqual(guarded.transient_name(), f"{LOCAL_PREFIX}-tmp-3")

        class Listed(LocalFakeDocker):
            def __call__(self, *args, **kwargs):
                if args[0] == "ps" and "--filter" in args:
                    self.calls.append(list(args))
                    return subprocess.CompletedProcess(args, 0, f"{LOCAL_PREFIX}-tmp-1\nnexolab-central-postgres-1".encode(), b"")
                return super().__call__(*args, **kwargs)
        listed = Listed()
        removed = ir.teardown(listed, LOCAL_PREFIX, kinds=("containers",))
        self.assertEqual(removed["containers"], [f"{LOCAL_PREFIX}-tmp-1"])

    def test_local_status_rules(self) -> None:
        def local_checks(drop=(), fail=(), extra_na=(), waivers=()):
            checks = ir.Checks(waivers=frozenset(waivers))
            for name in ir.LOCAL_REQUIRED_CHECKS:
                if name in drop:
                    continue
                if name in ir.LOCAL_NOT_APPLICABLE:
                    checks.not_applicable(name, ir.SAME_HOST)
                else:
                    checks.add(name, name not in fail)
            for name in extra_na:
                checks.not_applicable(name, ir.SAME_HOST)
            return checks
        self.assertEqual(ir.evaluate_status(local_checks(), mode="local"), "LOCAL_RESTORE_VERIFIED")
        self.assertEqual(ir.evaluate_status(local_checks(), mode="site"), "FAIL")
        self.assertEqual(ir.evaluate_status(local_checks(), mode="rehearsal"), "FAIL")
        self.assertEqual(ir.evaluate_status(local_checks(drop=("resources.memory_watch",)), mode="local"), "FAIL")
        self.assertEqual(ir.evaluate_status(local_checks(fail=("resources.preflight",)), mode="local"), "FAIL")
        self.assertEqual(ir.evaluate_status(local_checks(drop=("isolation.internet_disconnected",)), mode="local"),
                         "FAIL")
        self.assertEqual(ir.evaluate_status(local_checks(extra_na=("isolation.container_egress_blocked",)),
                                            mode="local"), "FAIL")
        waived = local_checks(fail=("isolation.no_published_ports",), waivers=("isolation.no_published_ports",))
        self.assertEqual(ir.evaluate_status(waived, mode="local"), "FAIL")
        site = passing_checks()
        site.not_applicable("isolation.internet_disconnected", ir.SAME_HOST)
        self.assertEqual(ir.evaluate_status(site, rehearsal=False), "FAIL")
        self.assertEqual(ir.evaluate_status(site, rehearsal=True), "FAIL")
        self.assertIn("same-host check; not off-device DR evidence (#1632)", ir.LOCAL_STATEMENT)


# ----------------------------------------------------------------- #2376 mode=local: no restore-check password


def rsa_pair() -> tuple[bytes, bytes]:
    from cryptography.hazmat.primitives import serialization
    from cryptography.hazmat.primitives.asymmetric import rsa

    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    private = key.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8,
                                serialization.NoEncryption())
    public = key.public_key().public_bytes(serialization.Encoding.PEM, serialization.PublicFormat.SubjectPublicKeyInfo)
    return private, public


def jwt_parts(token: str) -> tuple[dict, dict]:
    def decode(part: str) -> dict:
        return json.loads(base64.urlsafe_b64decode(part + "=" * (-len(part) % 4)))
    header, payload, _signature = token.split(".")
    return decode(header), decode(payload)


def _load_service_authentication():
    """The Telemetry Service's own JWT verifier (imports only PyJWT and the standard library)."""
    path = ROOT / "services/telemetry-service/app/security/authentication.py"
    spec = importlib.util.spec_from_file_location("nexolab_telemetry_authentication_2376", path)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    return module


class TokenFakeDocker(LocalFakeDocker):
    """The restored stack. psql answers the account query and keeps the session rows; the probe accepts a token the
    way the Telemetry Service does (signature with the restored public key, typ, an unrevoked session of the subject)."""

    def __init__(self, public_pem: bytes, *, account: dict | None, forged_status: int = 401, **kwargs) -> None:
        super().__init__(**kwargs)
        self.public_pem = public_pem
        self.account = account
        self.forged_status = forged_status
        self.sql: list[str] = []
        self.sessions: dict[str, dict] = {}
        self.tokens: list[str] = []
        self.probe_images: list[list[dict]] = []
        self.image_results: list[dict] = []

    def __call__(self, *args, input_bytes=None, stdin=None, check=True, timeout=600):
        if args[0] == "exec" and "psql" in args:
            self.calls.append(list(args))
            sql = (input_bytes or b"").decode()
            self.sql.append(sql)
            out = b""
            if sql == ir.CHECK_ACCOUNT_SQL:
                out = json.dumps(self.account).encode() if self.account else b""
            elif sql.startswith("INSERT INTO security_local_sessions"):
                match = re.search(r"VALUES \('([0-9a-f-]{36})', '([^']+)', '([0-9a-f]{64})'", sql)
                self.sessions[match.group(1)] = {"account_id": match.group(2), "revoked": False}
                out = match.group(1).encode()
            elif sql.startswith("UPDATE security_local_sessions SET revoked_at = now()"):
                self.sessions[re.search(r"id = '([0-9a-f-]{36})'", sql).group(1)]["revoked"] = True
            return subprocess.CompletedProcess(list(args), 0, out, b"")
        if args[0] == "exec" and ir.TOKEN_PROBE in args:
            self.calls.append(list(args))
            cfg = json.loads(input_bytes)
            self.tokens.append(cfg["token"])
            self.probe_images.append(cfg.get("images", []))
            _header, claims = jwt_parts(cfg["token"])
            session = self.sessions.get(claims["sid"])
            accepted = (ir.verify_rs256(cfg["token"], self.public_pem)["verified"] and claims["typ"] == "access"
                        and session is not None and not session["revoked"]
                        and session["account_id"] == self.account["account_id"]
                        and claims["sub"] == self.account["subject"])
            forged = ir.verify_rs256(cfg["forged_token"], self.public_pem)["verified"]
            out = {"ready": {"status_code": 200, "body": {"status": "ready"}},
                   "forged_status": 200 if forged else self.forged_status,
                   "session_status": 200 if accepted else 401,
                   "session_provider": "nexolab-local" if accepted else None,
                   "session_subject_matches": accepted and cfg["subject"] == self.account["subject"],
                   "session_member_of_organization": accepted and cfg["organization_id"] == self.account["organization_id"],
                   "authorized_status": 200 if accepted else 401, "dashboards": [], "image_content": self.image_results}
            return subprocess.CompletedProcess(list(args), 0, json.dumps(out).encode(), b"")
        return super().__call__(*args, input_bytes=input_bytes, stdin=stdin, check=check, timeout=timeout)


class LocalTokenAuthTests(LocalFixture):
    ACCOUNT = {"account_id": ACCOUNT_ID, "subject": ACCOUNT_ID, "organization_id": ORG}

    def setUp(self) -> None:
        super().setUp()
        self.private_pem, self.public_pem = rsa_pair()
        self.plaintext = self.tmp / "plaintext-fixture"
        (self.plaintext / "local-auth").mkdir(parents=True)
        (self.plaintext / "local-auth" / "private.pem").write_bytes(self.private_pem)
        (self.plaintext / "local-auth" / "public.pem").write_bytes(self.public_pem)
        self.entries = {"local-auth-private-key": {"path": "local-auth/private.pem"},
                        "local-auth-public-key": {"path": "local-auth/public.pem"}}

    def token_restore(self, account=ACCOUNT, **kwargs):
        docker = TokenFakeDocker(self.public_pem, account=account, **kwargs)
        return self.local_restore(docker), docker

    def probe(self, restore):
        restore.restore_local_auth(self.plaintext, self.entries)
        restore.check_account = restore.select_check_account()
        printed = io.StringIO()
        with contextlib.redirect_stdout(printed), contextlib.redirect_stderr(printed):
            data = restore.probe_application([])
        return data, printed.getvalue()

    def token_check(self, restore) -> dict:
        return next(i for i in restore.checks.items if i["name"] == ir.LOCAL_TOKEN_CHECK)

    def test_local_mode_takes_no_password_and_site_and_rehearsal_keep_it(self) -> None:
        config = ir.load_config(local_config(self.tmp, self.bundle, self.receipt_path, self.key))
        self.assertEqual(config.local_auth, {"issuer": "urn:nexolab:local", "audience": "nexolab-api"})
        for stale in ({"username": "admin"}, {"password_file": str(self.tmp / "pw")}, {"organization_id": ORG}):
            with self.subTest(stale=stale), self.assertRaisesRegex(ir.Refused, "uses no restore-check password"):
                ir.load_config(local_config(self.tmp, self.bundle, self.receipt_path, self.key, local_auth=stale))
        with self.assertRaisesRegex(ir.Refused, "only local_auth.issuer and local_auth.audience"):
            ir.load_config(local_config(self.tmp, self.bundle, self.receipt_path, self.key,
                                        local_auth={"provider": "x"}))
        with self.assertRaisesRegex(ir.Refused, "printable"):
            ir.load_config(local_config(self.tmp, self.bundle, self.receipt_path, self.key,
                                        local_auth={"issuer": "urn:site\nAUTH_MODE=disabled"}))
        custom = ir.load_config(local_config(self.tmp, self.bundle, self.receipt_path, self.key,
                                             local_auth={"issuer": "urn:site", "audience": "site-api"}))
        self.assertEqual(custom.local_auth, {"issuer": "urn:site", "audience": "site-api"})
        with self.assertRaisesRegex(ir.Refused, r"local_auth \(username, password_file, organization_id\) is required"):
            ir.load_config(base_config(self.tmp, self.bundle, self.custody_path, self.key, local_auth=None))
        for mode in ("site", "rehearsal"):
            with self.subTest(mode=mode), self.assertRaisesRegex(ir.Refused, "local_auth.username is required"):
                ir.load_config(base_config(self.tmp, self.bundle, self.custody_path, self.key, mode=mode,
                                           local_auth={"password_file": str(self.tmp / "pw"), "organization_id": ORG}))
        self.assertIn("local_auth.login_with_restored_keys", ir.REQUIRED_CHECKS)
        self.assertNotIn(ir.LOCAL_TOKEN_CHECK, ir.REQUIRED_CHECKS)
        self.assertIn(ir.LOCAL_TOKEN_CHECK, ir.LOCAL_REQUIRED_CHECKS)
        self.assertNotIn("local_auth.login_with_restored_keys", ir.LOCAL_REQUIRED_CHECKS)

    def image_restore(self, size=1_600_000):
        restore, docker = self.token_restore()
        restore.check_account = self.ACCOUNT
        restore.pg_password, restore.os_access, restore.os_secret = "x", "y", "z"
        restore.image_rows = [{"id": "img-a", "equipment_id": "eq-a", "sha256": "1" * 64,
                               "organization_id": ORG, "size": size}]
        return restore, docker

    def test_larger_limit_only_in_disposable_telemetry_and_only_as_needed(self) -> None:
        restore, _ = self.image_restore()
        restore.image_rows += [dict(restore.image_rows[0], id="other", organization_id="other", size=3 * ir.MiB)]
        restore.checks.add("object_storage.tree_equals_archive", True)
        restore.checks.add("object_storage.reference_integrity", True)
        restore.start_telemetry()
        env = (restore.secrets_dir / "telemetry.env").read_text(encoding="utf-8")
        self.assertIn("EQUIPMENT_IMAGE_MAX_BYTES=1600000\n", env)
        self.assertEqual(restore.receipt["local_image_read_limit"], {
            "scope": "disposable telemetry only", "baseline_bytes": 1_572_864, "limit_bytes": 1_600_000,
            "ceiling_bytes": 2 * ir.MiB, "over_default": 1})
        self.assertTrue(any("isolated telemetry image limit" in w for w in restore.warnings))
        for mode in ("site", "rehearsal"):
            other = self.restore(mode=mode, verification={
                "source_observation": str(self.tmp / "obs.json"),
                "dashboards": [{"id": ORG, "from": CREATED, "to": CREATED}]})
            other.image_rows = restore.image_rows
            other.check_account = self.ACCOUNT
            self.assertEqual(other._local_image_env(), {})

    def test_local_image_allowance_preserves_and_overrides_only_as_needed(self) -> None:
        restore, _ = self.image_restore()
        key = "EQUIPMENT_IMAGE_MAX_BYTES"
        restore.config.telemetry_settings[key] = "1800000"
        self.assertEqual(restore._local_image_env(), {})
        restore.config.telemetry_settings[key] = "1572864"
        restore.checks.add("object_storage.tree_equals_archive", True)
        restore.checks.add("object_storage.reference_integrity", True)
        restore.start_telemetry()
        env = (restore.secrets_dir / "telemetry.env").read_text(encoding="utf-8")
        self.assertEqual([line for line in env.splitlines() if line.startswith(key)], [key + "=1600000"])
        self.assertEqual(restore.config.telemetry_settings[key], "1572864")
        self.assertEqual(restore.receipt["local_image_read_limit"]["baseline_bytes"], 1_572_864)
        restore._check_local_images(restore.image_rows, [
            {"id": "img-a", "status": 503, "error_message": "private detail"}])
        detail = ir.failed_detail({"failed_checks": restore.checks.failed(), "checks": restore.checks.items})
        self.assertIn("503", detail[ir.IMAGE_API_CHECK])
        self.assertNotIn("private detail", str(detail))
        self.assertNotIn("img-a", str(detail))

    def test_local_images_respect_default_account_and_sample_bound(self) -> None:
        restore, _ = self.image_restore(1_572_864)
        restore.image_rows = [dict(restore.image_rows[0], id=str(i)) for i in range(17)]
        restore.image_rows[-1]["size"] = 3 * ir.MiB
        self.assertEqual(len(restore._local_image_sample()), 16)
        self.assertEqual(restore._local_image_env(), {})
        restore.check_account = None
        self.assertEqual(restore._local_image_sample(), [])
        self.assertEqual(restore._local_image_env(), {})
        self.assertNotIn("local_image_read_limit", restore.receipt)

    def test_local_images_refuse_invalid_and_unverified_expansion(self) -> None:
        restore, _ = self.image_restore(2 * ir.MiB)
        for name in ("object_storage.tree_equals_archive", "object_storage.reference_integrity"):
            with self.assertRaisesRegex(ir.RestoreFailed, "verified archive"):
                restore._local_image_env()
            restore.checks.add(name, True)
        self.assertEqual(restore._local_image_env(), {"EQUIPMENT_IMAGE_MAX_BYTES": "2097152"})
        for size in (0, -1, None, True, 1.2, "1600000", (2 * ir.MiB) + 1):
            restore.image_rows[0]["size"] = size
            with self.subTest(size=size), self.assertRaisesRegex(ir.RestoreFailed, "image size"):
                restore._local_image_env()
        self.assertIn("object_storage.image_size_policy", restore.checks.failed())
        restore, _ = self.image_restore(ir.DEFAULT_IMAGE_LIMIT + 1)
        restore.checks.add("object_storage.tree_equals_archive", True)
        restore.checks.add("object_storage.reference_integrity", False)
        with self.assertRaisesRegex(ir.RestoreFailed, "verified archive"):
            restore._local_image_env()

    def test_local_images_require_exact_coverage_status_and_digest(self) -> None:
        restore, _ = self.image_restore()
        sample = restore.image_rows + [dict(restore.image_rows[0], id="img-b", sha256="2" * 64)]
        a = {"id": "img-a", "status": 200, "sha256": "1" * 64}
        b = {"id": "img-b", "status": 200, "sha256": "2" * 64}
        for results in (None, {}, [], [a], [a, a], [a, b, b], [a, dict(b, id="other")],
                        [a, dict(b, sha256="0" * 64)], [a, {}], [a, None], [a, dict(b, status=200.0)],
                        [a, dict(b, status=403)], [a, dict(b, status=404)], [a, dict(b, status=503)]):
            with self.subTest(results=results):
                restore._check_local_images(sample, results)
                self.assertFalse(restore.checks.items[-1]["passed"])
        self.assertEqual(restore.checks.items[-1]["detail"],
                         {"requested": 2, "received": 2, "verified": 1, "http": {"200": 1, "503": 1}})
        restore._check_local_images(sample, [b, a])
        self.assertTrue(restore.checks.items[-1]["passed"])
        restore._check_local_images([], [b])
        self.assertFalse(restore.checks.items[-1]["passed"])
        restore._check_local_images([], [])
        self.assertTrue(restore.checks.items[-1]["passed"])

    def test_local_image_probe_cannot_silently_skip_a_missing_response(self) -> None:
        restore, _ = self.image_restore()
        self.probe(restore)
        self.assertIn(ir.IMAGE_API_CHECK, restore.checks.failed())
        self.assertFalse(restore._passed("object_storage."))

    def test_only_the_chosen_organizations_images_are_fetched(self) -> None:
        """#2384 review: the image API is scoped to the caller's organization; other organizations' images would 404."""
        restore, docker = self.token_restore()
        other = "00000000-0000-4000-8000-0000000000bb"
        restore.image_rows = [
            {"id": "img-a1", "equipment_id": "eq-a", "sha256": "1" * 64, "organization_id": ORG},
            {"id": "img-b1", "equipment_id": "eq-b", "sha256": "2" * 64, "organization_id": other},
            {"id": "img-a2", "equipment_id": "eq-a", "sha256": "3" * 64, "organization_id": ORG},
        ]
        docker.image_results = [{"id": "img-a1", "status": 200, "sha256": "1" * 64},
                                {"id": "img-a2", "status": 200, "sha256": "3" * 64}]
        self.probe(restore)
        self.assertTrue(restore._passed("object_storage."))
        self.assertEqual([i["id"] for i in docker.probe_images[0]], ["img-a1", "img-a2"])
        self.assertTrue(any("1 equipment image(s) belong to another organization" in w for w in restore.warnings))

    def test_the_token_is_signed_with_the_restored_key_and_never_written(self) -> None:
        restore, docker = self.token_restore()
        data, printed = self.probe(restore)
        check = self.token_check(restore)
        self.assertTrue(check["passed"], check)
        self.assertEqual(len(docker.tokens), 1)
        token = docker.tokens[0]
        header, claims = jwt_parts(token)
        self.assertEqual(header, {"alg": "RS256", "typ": "JWT"})
        self.assertEqual(tuple(claims), ir.LOCAL_TOKEN_CLAIMS)  # exactly the claims the service issues and checks
        self.assertEqual((claims["iss"], claims["aud"], claims["sub"], claims["typ"]),
                         ("urn:nexolab:local", "nexolab-api", ACCOUNT_ID, "access"))
        self.assertEqual(claims["nbf"], claims["iat"])
        self.assertEqual(claims["exp"] - claims["iat"], ir.LOCAL_TOKEN_SECONDS)
        self.assertLessEqual(abs(claims["iat"] - ir.utc_now().timestamp()), 60)
        self.assertRegex(claims["jti"], ir.UUID)
        self.assertTrue(ir.verify_rs256(token, self.public_pem)["verified"])  # the restored key signed it
        # the session it names was added to the restored database for the chosen account, and revoked afterwards
        self.assertEqual(list(docker.sessions), [claims["sid"]])
        self.assertEqual(docker.sessions[claims["sid"]], {"account_id": ACCOUNT_ID, "revoked": True})
        self.assertTrue(all(call[call.index("psql") - 1] == f"{LOCAL_PREFIX}-postgres"
                            for call in docker.calls if "psql" in call))
        insert = next(sql for sql in docker.sql if sql.startswith("INSERT"))
        self.assertIn(f"interval '{ir.LOCAL_SESSION_SECONDS} seconds'", insert)
        self.assertIn(ir.LOCAL_SESSION_USER_AGENT, insert)
        self.assertIsNone(restore._signing_key)  # the key object is dropped after signing
        # the token reaches the restored API on stdin only: never argv, SQL, the receipt, stdout or a file
        self.assertEqual(sum(ir.TOKEN_PROBE in call for call in docker.calls), 1)
        self.assertFalse(any(token in part for call in docker.calls for part in call))
        self.assertFalse(any(token in sql for sql in docker.sql))
        self.assertNotIn(token, printed)
        recorded = json.dumps({"checks": restore.checks.items, "application": data, "warnings": restore.warnings})
        self.assertNotIn(token, recorded)
        self.assertNotIn(claims["sid"], recorded)
        private_line = self.private_pem.decode().splitlines()[1]
        for path in self.tmp.rglob("*"):
            if path.is_file() and self.plaintext not in path.parents:
                content = path.read_bytes()
                self.assertNotIn(token.encode(), content, path)
                self.assertNotIn(private_line.encode(), content, path)
        # the receipt records that it passed and the claim names; no account, organization or claim value
        detail = check["detail"]
        self.assertEqual(detail["claims_checked"], list(ir.LOCAL_TOKEN_CLAIMS))
        self.assertEqual(detail["token_signature"], {"verified": True})
        self.assertEqual((detail["forged_token_status"], detail["session_status"], detail["authorized_request_status"]),
                         (401, 200, 200))
        for value in (ACCOUNT_ID, ORG, "urn:nexolab:local", "nexolab-api"):
            self.assertNotIn(value, json.dumps(detail))
        self.assertEqual(data["token_signature"], {"verified": True})

    @unittest.skipUnless(importlib.util.find_spec("jwt"), "PyJWT is not installed (the Telemetry Service venv has it)")
    def test_the_telemetry_service_verifier_accepts_the_token_and_rejects_another_key(self) -> None:
        authentication = _load_service_authentication()
        restore, docker = self.token_restore()
        self.probe(restore)
        token = docker.tokens[0]
        verifier = authentication.JwtAuthenticator(public_key=self.public_pem.decode(), algorithm="RS256",
                                                   issuer="urn:nexolab:local", audience="nexolab-api",
                                                   provider="nexolab-local")
        claims = verifier.verify("Bearer " + token)
        self.assertEqual((claims.subject, claims.token_type, claims.provider), (ACCOUNT_ID, "access", "nexolab-local"))
        self.assertEqual(claims.session_id, next(iter(docker.sessions)))
        _other_private, other_public = rsa_pair()
        other = authentication.JwtAuthenticator(public_key=other_public.decode(), algorithm="RS256",
                                                issuer="urn:nexolab:local", audience="nexolab-api",
                                                provider="nexolab-local")
        with self.assertRaises(authentication.InvalidBearerTokenError):
            other.verify("Bearer " + token)

    def test_no_eligible_account_fails_the_check_without_a_session_or_token(self) -> None:
        restore, docker = self.token_restore(account=None)
        data, _printed = self.probe(restore)
        check = self.token_check(restore)
        self.assertFalse(check["passed"])
        self.assertIn("no active local account", check["detail"]["reason"])
        self.assertEqual(data["dashboards"], [])
        self.assertFalse(any(sql.startswith(("INSERT", "UPDATE")) for sql in docker.sql))
        self.assertFalse(any(ir.TOKEN_PROBE in call for call in docker.calls))
        self.assertIsNone(restore._signing_key)

    def test_a_forged_signature_accepted_by_the_api_fails_the_check(self) -> None:
        restore, _docker = self.token_restore(forged_status=200)
        self.probe(restore)
        check = self.token_check(restore)
        self.assertFalse(check["passed"])
        self.assertEqual(check["detail"]["forged_token_status"], 200)

    def test_the_account_and_organization_are_read_from_the_restored_database(self) -> None:
        restore, docker = self.token_restore()
        self.assertEqual(restore.select_check_account(), self.ACCOUNT)
        select = docker.sql[-1]
        self.assertEqual(select, ir.CHECK_ACCOUNT_SQL)
        self.assertTrue(select.startswith("SELECT"))
        for verb in ("INSERT", "UPDATE", "DELETE"):
            self.assertNotIn(verb, select)
        for rule in ("a.is_active", "i.is_active", "i.provider = 'nexolab-local'", "m.is_active", "o.is_active",
                     "'administrator'", "'telemetry.read'", "'dashboard.read'"):
            self.assertIn(rule, select)
        self.assertEqual(docker.calls[-1][:3], ["exec", "-i", "-e"])
        self.assertIn(f"{LOCAL_PREFIX}-postgres", docker.calls[-1])  # the restored container, never production
        restore.pg_password, restore.os_access, restore.os_secret = "x", "y", "z"
        for account, organization in ((self.ACCOUNT, ORG), (None, ir.DEFAULT_ORGANIZATION_ID)):
            restore.check_account = account
            restore.start_telemetry()
            env = (restore.secrets_dir / "telemetry.env").read_text(encoding="utf-8")
            (restore.secrets_dir / "telemetry.env").unlink()
            self.assertIn(f"AUTH_DEFAULT_ORGANIZATION_ID={organization}\n", env)
            self.assertNotIn("password", env.lower())
        docker.account = {"account_id": "x'; DROP TABLE security_local_accounts; --", "subject": "s",
                          "organization_id": ORG}
        with self.assertRaisesRegex(ir.RestoreFailed, "unexpected restore-check account row"):
            restore.select_check_account()
        with self.assertRaisesRegex(ir.RestoreFailed, "not safe identifiers"):
            ir.session_insert_sql(str(ir.uuid.uuid4()), "x'; --", "0" * 64)

    def test_site_and_rehearsal_still_log_in_with_the_password(self) -> None:
        signing = ir.load_signing_key(self.private_pem)
        token = ir.sign_rs256({"iss": "urn:nexolab:local", "aud": "nexolab-api", "sub": "s", "iat": 1, "exp": 2},
                              signing)

        class LoginDocker(FakeDocker):
            inputs: list[dict] = []

            def __call__(self, *args, input_bytes=None, **kwargs):
                if args[0] == "exec" and ir.PROBE in args:
                    self.calls.append(list(args))
                    self.inputs.append(json.loads(input_bytes))
                    return subprocess.CompletedProcess(list(args), 0, json.dumps({
                        "ready": {}, "login_status": 200, "access_token": token, "session_status": 200,
                        "dashboards": [], "image_content": []}).encode(), b"")
                if args[0] == "run":
                    self.calls.append(list(args))
                    return subprocess.CompletedProcess(list(args), 0, b'{"ok": true}', b"")
                return super().__call__(*args, input_bytes=input_bytes, **kwargs)

        docker = LoginDocker()
        restore = self.restore(docker)  # rehearsal
        restore.restore_local_auth(self.plaintext, self.entries)
        self.assertIsNone(restore._signing_key)  # the key is never kept outside mode=local
        restore.probe_application([])
        login = next(i for i in restore.checks.items if i["name"] == "local_auth.login_with_restored_keys")
        self.assertTrue(login["passed"], login)
        self.assertEqual((docker.inputs[0]["username"], docker.inputs[0]["password"]), ("admin", "pw"))
        self.assertFalse(any(ir.TOKEN_PROBE in call for call in docker.calls))
        self.assertFalse(any("psql" in call for call in docker.calls))
        self.assertFalse(any(i["name"] == ir.LOCAL_TOKEN_CHECK for i in restore.checks.items))
        self.assertIn('"/api/v1/auth/local/login"', ir.PROBE)


if __name__ == "__main__":
    unittest.main()
