"""#2360 Backup Lite runner: pipeline, retention matrix, metrics, units and the owner package.

Every step is a fake command and every directory is temporary, so these tests prove the
orchestration, the failure behaviour and the retention rules without Docker, a key or a host.
unittest style so the Core CI ``unittest discover -p 'test_ci_*.py'`` runs it too.
"""
from __future__ import annotations

import base64
import configparser
import contextlib
import hashlib
import importlib.util
import json
import os
import re
import shutil
import sys
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
SERVICE = ROOT / "infrastructure/systemd/nexolab-backup-lite.service"
TIMER = ROOT / "infrastructure/systemd/nexolab-backup-lite.timer"
EXAMPLE = ROOT / "infrastructure/systemd/nexolab-backup-lite.example.json"
DR_SERVICE = ROOT / "infrastructure/systemd/nexolab-dr-backup.service"
DR_TIMER = ROOT / "infrastructure/systemd/nexolab-dr-backup.timer"
RUNBOOK = ROOT / "docs/operations/backup-lite.md"
PACKAGE = ROOT / "docs/operations/backup-lite/package-files.txt"
DROP_IN = ROOT / "docs/operations/backup-lite/20-offdevice-copy.conf"


def _load(name: str, filename: str):
    spec = importlib.util.spec_from_file_location(name, ROOT / "scripts" / filename)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    sys.modules[name] = module
    spec.loader.exec_module(module)
    return module


bl = _load("nexolab_backup_lite", "nexolab-backup-lite.py")
ir = _load("nexolab_dr_isolated_restore_bl_tests", "nexolab-dr-isolated-restore.py")

KEY = bytes(range(101, 133))
FINGERPRINT = "f" * 32
COMMIT = "c" * 40


def key_forms() -> list[bytes]:
    return [KEY, KEY.hex().encode(), base64.b64encode(KEY), base64.urlsafe_b64encode(KEY)]


def stem_at(moment: datetime, suffix: str = "a1b2c3") -> str:
    return f"nexolab-dr-{moment.strftime('%Y%m%dT%H%M%SZ')}-{suffix}"


def write_set(directory: Path, stem: str, *, owned: bool = True, verified: bool = True,
              content: bytes | None = None) -> dict[str, Path]:
    """A synthetic bundle set as the pipeline leaves it on disk."""
    content = content if content is not None else hashlib.sha256(stem.encode()).digest() * 64
    bundle = directory / f"{stem}.nxs"
    bundle.write_bytes(content)
    digest = hashlib.sha256(content).hexdigest()
    files = {".nxs": bundle}
    receipt = directory / f"{stem}.receipt.json"
    receipt.write_text(json.dumps({"kind": "nexolab-dr-backup-receipt", "bundle": {
        "file": bundle.name, "size": len(content), "sha256": digest}}), encoding="utf-8")
    files[".receipt.json"] = receipt
    if owned:
        record = directory / f"{stem}.backup-lite.json"
        record.write_text(json.dumps({"kind": bl.RUN_KIND}), encoding="utf-8")
        files[".backup-lite.json"] = record
    if verified:
        restore = directory / f"{stem}.local-restore.json"
        restore.write_text(json.dumps({"status": bl.LOCAL_STATUS, "stem": stem}), encoding="utf-8")
        files[".local-restore.json"] = restore
        marker = directory / f"{stem}.verified.json"
        marker.write_text(json.dumps({
            "kind": bl.VERIFIED_KIND, "status": bl.LOCAL_STATUS, "verified_at": "2026-12-01T03:30:00Z",
            "bundle": {"file": bundle.name, "size": len(content), "sha256": digest},
            "restore_receipt": {"sha256": hashlib.sha256(restore.read_bytes()).hexdigest()},
            "backup_receipt": {"file": receipt.name, "sha256": hashlib.sha256(receipt.read_bytes()).hexdigest()}}),
            encoding="utf-8")
        files[".verified.json"] = marker
    return files


def local_receipt(bundle_sha256: str, *, status: str | None = None) -> dict:
    checks = ir.Checks()
    for name in ir.LOCAL_REQUIRED_CHECKS:
        if name in ir.LOCAL_NOT_APPLICABLE:
            checks.not_applicable(name, ir.SAME_HOST)
        else:
            checks.add(name, True)
    return {"schema_version": 1, "kind": ir.RECEIPT_KIND, "issue": 1632, "evidence_class": ir.LOCAL_EVIDENCE_CLASS,
            "statement": ir.LOCAL_STATEMENT, "status": status or ir.evaluate_status(checks, mode="local"),
            "checks": checks.items, "inputs": {"bundle_sha256": bundle_sha256}, "completed_at": "2026-12-12T03:40:00Z"}


class FakeSteps:
    """Stands in for the four tools. Records every argv; ``fail`` maps a step to (exit, reason)."""

    def __init__(self, test: "Fixture") -> None:
        self.test = test
        self.calls: list[list[str]] = []
        self.fail: dict[str, tuple[int, str]] = {}
        self.timeout: set[str] = set()
        self.restore_configs: list[dict] = []
        self.leave_staging = False
        self.receipt_status: str | None = None
        self.counter = 0

    def __call__(self, argv: list[str], timeout: int):
        self.calls.append(list(argv))
        tool = Path(argv[3]).name
        step = {"nexolab-dr-scheduled-backup.py": "capture", "nexolab-dr-stream.py": "authenticate",
                "nexolab-dr-isolated-restore.py": "restore", "nexolab-dr-offdevice-copy.py": "offdevice_copy"}[tool]
        if step == "restore" and argv[4] == "teardown":
            return bl.CommandResult(0, json.dumps({"containers": [], "volumes": [], "networks": []}), "")
        if step in self.timeout:
            return bl.CommandResult(-15, "", "", timed_out=True)
        if step in self.fail:
            code, reason = self.fail[step]
            if step == "restore":
                self.write_restore(argv, status="FAIL")
            return bl.CommandResult(code, "", json.dumps({"status": "FAILED", "reason": reason}))
        return getattr(self, step)(argv)

    def capture(self, argv):
        config = json.loads(Path(argv[argv.index("--config") + 1]).read_text(encoding="utf-8"))
        self.test.assertEqual(config["lock_file"], str(self.test.runtime / "dr-capture.lock"))
        self.test.assertEqual({k: v for k, v in config.items() if k != "lock_file"},
                              {k: v for k, v in self.test.dr.items() if k != "lock_file"})
        self.counter += 1
        moment = self.test.clock.now - timedelta(seconds=1)
        stem = stem_at(moment, f"{self.counter:06x}")
        content = os.urandom(4096)
        bundle = self.test.backups / f"{stem}.nxs"
        bundle.write_bytes(content)
        recorded = {"file": bundle.name, "size": len(content), "sha256": hashlib.sha256(content).hexdigest()}
        (self.test.backups / f"{stem}.receipt.json").write_text(json.dumps({
            "schema_version": 1, "kind": "nexolab-dr-backup-receipt", "status": "CAPTURED_RESTORE_UNVERIFIED",
            "created_at": bl.iso(moment), "key_fingerprint": FINGERPRINT, "bundle": recorded}), encoding="utf-8")
        return bl.CommandResult(0, json.dumps({"status": "CAPTURED_RESTORE_UNVERIFIED", "bundle": recorded}), "")

    def authenticate(self, argv):
        stream = Path(argv[argv.index("--stream") + 1])
        receipt = json.loads((stream.parent / (stream.name[:-4] + ".receipt.json")).read_text(encoding="utf-8"))
        return bl.CommandResult(0, json.dumps({"status": "VERIFIED", "key_fingerprint": FINGERPRINT,
                                               "created_at": receipt["created_at"], "entries": [{}] * 8}), "")

    def write_restore(self, argv, status=None):
        config_path = Path(argv[argv.index("--config") + 1])
        config = json.loads(config_path.read_text(encoding="utf-8"))
        self.restore_configs.append(config)
        work, evidence = Path(config["work_dir"]), Path(config["evidence_dir"])
        work.mkdir(mode=0o700)  # the restore tool creates its fresh staging directory itself
        if self.leave_staging:
            (work / "plaintext").mkdir()
            (work / "plaintext" / "left.dump").write_bytes(b"x")
        bundle = Path(config["media"]["bundle"])
        receipt = local_receipt(hashlib.sha256(bundle.read_bytes()).hexdigest(), status=status or self.receipt_status)
        ir.write_receipt(receipt, evidence)
        return receipt

    def restore(self, argv):
        receipt = self.write_restore(argv)
        return bl.CommandResult(0, json.dumps({"status": receipt["status"], "evidence_class": ir.LOCAL_EVIDENCE_CLASS}), "")

    def offdevice_copy(self, argv):
        bundle = Path(argv[argv.index("--bundle") + 1])
        receipts = Path(argv[argv.index("--receipts-dir") + 1])
        receipt = {"destination_kind": "dedicated_media", "destination_identity_sha256": "d" * 64,
                   "copied_at": "2026-12-12T03:50:00Z", "bundle_name": bundle.name}
        (receipts / (bundle.name[:-4] + ".custody-receipt.json")).write_text(json.dumps(receipt), encoding="utf-8")
        return bl.CommandResult(0, json.dumps({"status": "COPIED_READBACK_VERIFIED", "receipt": receipt}), "")

    def steps(self) -> list[str]:
        names = {"nexolab-dr-scheduled-backup.py": "capture", "nexolab-dr-stream.py": "authenticate",
                 "nexolab-dr-isolated-restore.py": "restore", "nexolab-dr-offdevice-copy.py": "offdevice_copy"}
        return [names[Path(c[3]).name] for c in self.calls]


class Clock:
    def __init__(self) -> None:
        self.now = datetime(2026, 12, 12, 3, 15, tzinfo=timezone.utc)

    def __call__(self) -> datetime:
        self.now += timedelta(seconds=2)
        return self.now


class Fixture(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.tmp = Path(self._tmp.name)
        self.backups = self.tmp / "backups" / "dr"
        self.backups.mkdir(parents=True)
        (self.backups / "protected").mkdir()
        self.runtime = self.tmp / "run"
        self.work = self.tmp / "state" / "work"
        self.metrics = self.tmp / "textfile" / "backup-lite.prom"
        keys = self.tmp / "keys"
        keys.mkdir()
        self.key = keys / "dr-backup.key"
        self.key.write_bytes(KEY)
        self.key.chmod(0o600)
        self.dr = {"schema_version": 1, "kind": "nexolab-dr-scheduled-backup", "repository": "eNgine9r/nexolab-platform",
                   "source_commit": COMMIT, "output_dir": str(self.backups), "key_file": str(self.key),
                   "lock_file": "/run/nexolab-dr-backup/backup.lock", "metrics_file": str(self.tmp / "dr-backup.prom"),
                   "reserve_free_bytes": 20 * bl.GiB, "max_backup_bytes": 8 * bl.GiB, "stores": []}
        self.dr_path = self.tmp / "dr-backup.json"
        self.dr_path.write_text(json.dumps(self.dr), encoding="utf-8")
        self.clock = Clock()
        self.steps = FakeSteps(self)
        self.events: list[dict] = []
        self.free = 60 * bl.GiB
        self._patch = mock.patch.object(bl, "VOLATILE_ROOTS", ())  # temporary directories live under /tmp
        self._patch.start()

    def tearDown(self) -> None:
        self._patch.stop()
        self._tmp.cleanup()

    def config(self, **overrides) -> Path:
        raw = json.loads(EXAMPLE.read_text(encoding="utf-8"))
        raw.update({"dr_config": str(self.dr_path), "backup_dir": str(self.backups),
                    "lock_file": str(self.runtime / "backup-lite.lock"), "runtime_dir": str(self.runtime),
                    "work_root": str(self.work), "metrics_file": str(self.metrics)})
        restore = raw["restore"]
        restore["images"] = {"telemetry": "nexolab-telemetry-service:test", "postgres": "postgres:16-alpine",
                             "object_storage": "nexolab/object-storage:test", "mqtt": "eclipse-mosquitto:2.0.22"}
        restore["approved_image_ids"] = ["sha256:" + "1" * 64]
        restore["production_hosts"] = ["192.0.2.10"]
        restore["objectives_file"] = str(ROOT / "security" / "disaster-recovery-assets.json")
        restore["mqtt"] = {"broker": "persistence", "persistence_file": "mosquitto.db"}  # #2388: the Pi's broker
        for key, value in overrides.items():
            if value is None:
                raw.pop(key, None)
            else:
                raw[key] = value
        path = self.tmp / "backup-lite.json"
        path.write_text(json.dumps(raw), encoding="utf-8")
        return path

    def deps(self) -> "bl.Deps":
        return bl.Deps(command=self.steps, free=lambda _p: self.free, now=self.clock, euid=lambda: 0,
                       log=self.events.append, token=lambda: "abc123", restore_module=lambda: ir)

    def run_once(self, **overrides) -> int:
        return bl.execute(self.config(**overrides), deps=self.deps())

    def snapshot(self) -> dict[str, bytes]:
        return {str(p.relative_to(self.backups)): p.read_bytes() for p in sorted(self.backups.rglob("*")) if p.is_file()}

    def metric_lines(self) -> dict[str, str]:
        lines = [line for line in self.metrics.read_text(encoding="ascii").splitlines() if not line.startswith("#")]
        return dict(line.rsplit(" ", 1) for line in lines)


class PipelineTests(Fixture):
    def test_verified_run_marks_the_set_and_keeps_the_key_out(self) -> None:
        self.assertEqual(self.run_once(), bl.EXIT_OK)
        self.assertEqual(self.steps.steps(), ["capture", "authenticate", "restore"])
        markers = sorted(self.backups.glob("*.verified.json"))
        self.assertEqual(len(markers), 1)
        marker = json.loads(markers[0].read_text(encoding="utf-8"))
        stem = markers[0].name[: -len(".verified.json")]
        bundle = self.backups / f"{stem}.nxs"
        self.assertEqual(marker["status"], "LOCAL_RESTORE_VERIFIED")
        self.assertIn("same-host check; not off-device DR evidence (#1632)", marker["statement"])
        self.assertEqual(marker["bundle"], {"file": bundle.name, "size": bundle.stat().st_size,
                                            "sha256": hashlib.sha256(bundle.read_bytes()).hexdigest()})
        self.assertFalse(marker["isolated_restore_verified"])
        self.assertFalse(marker["off_device_copy_verified"])
        for field in ("captured_at", "authenticated_at", "verified_at"):
            self.assertRegex(marker[field], r"^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$")
        restore_copy = self.backups / f"{stem}.local-restore.json"
        self.assertEqual(marker["restore_receipt"]["sha256"], hashlib.sha256(restore_copy.read_bytes()).hexdigest())
        record = json.loads((self.backups / f"{stem}.backup-lite.json").read_text(encoding="utf-8"))
        self.assertEqual(record["status"], "VERIFIED")
        self.assertEqual([s["step"] for s in record["steps"]],
                         ["preflight", "capture", "authenticate", "restore", "mark_verified", "retention"])
        self.assertEqual(oct(markers[0].stat().st_mode & 0o777), "0o600")
        # the run directory, the restore config and the derived capture config are gone
        self.assertEqual(list(self.work.iterdir()), [])
        self.assertEqual(sorted(p.name for p in self.runtime.iterdir()), ["backup-lite.lock"])
        self.assertTrue(any(e.get("event") == "offdevice_copy_skipped" for e in self.events))
        self.assertEqual(self.events[-1]["status"], "VERIFIED")

    def test_restore_runs_in_local_mode_with_a_fresh_prefixed_work_dir(self) -> None:
        self.assertEqual(self.run_once(), bl.EXIT_OK)
        restore_call = next(c for c in self.steps.calls if Path(c[3]).name == "nexolab-dr-isolated-restore.py")
        self.assertEqual(restore_call[4], "restore")
        self.assertIn("--teardown-after", restore_call)
        config = self.steps.restore_configs[0]
        self.assertEqual(config["mode"], "local")
        self.assertNotIn("custody_receipt", config["media"])
        self.assertTrue(config["media"]["backup_receipt"].endswith(".receipt.json"))
        self.assertRegex(config["resource_prefix"], r"^nx-dr-lite-\d{8}t\d{6}z-abc123$")
        self.assertTrue(ir.PREFIX.fullmatch(config["resource_prefix"]))
        self.assertTrue(Path(config["work_dir"]).is_relative_to(self.work))
        self.assertEqual(config["key_file"], str(self.key))
        # the generated config is accepted by the restore tool itself
        probe = self.tmp / "restore-probe.json"
        probe.write_text(json.dumps(config), encoding="utf-8")
        loaded = ir.load_config(probe)
        self.assertTrue(loaded.local)
        self.assertIsNone(loaded.custody_receipt)

    def test_the_key_never_appears_in_any_output(self) -> None:
        self.assertEqual(self.run_once(offdevice_copy={"destination": str(self.tmp / "custody")}), bl.EXIT_OK)
        self.steps.fail["restore"] = (1, "synthetic failure")
        self.assertEqual(self.run_once(), bl.EXIT_FAILED)
        outputs = [json.dumps(self.events).encode(), json.dumps(self.steps.calls).encode(),
                   json.dumps(self.steps.restore_configs).encode(), self.metrics.read_bytes()]
        outputs += [p.read_bytes() for p in self.backups.rglob("*") if p.is_file() and p.suffix != ".nxs"]
        for blob in outputs:
            for form in key_forms():
                self.assertNotIn(form, blob)
        for argv in self.steps.calls:
            if "--key-file" in argv:
                self.assertEqual(argv[argv.index("--key-file") + 1], str(self.key))

    def test_three_nights_keep_the_two_newest_verified_sets(self) -> None:
        for _ in range(3):
            self.clock.now += timedelta(days=1)
            self.assertEqual(self.run_once(), bl.EXIT_OK)
        stems = sorted({p.name.split(".", 1)[0] for p in self.backups.glob("nexolab-dr-*")})
        self.assertEqual(len(stems), 2)
        self.assertEqual(len(list(self.backups.glob("*.verified.json"))), 2)
        deleted = [e for e in self.events if e.get("event") == "retention_deleted_file"]
        self.assertEqual(sorted(e["file"].split(".", 1)[1] for e in deleted),
                         sorted(["nxs", "receipt.json", "backup-lite.json", "local-restore.json", "verified.json"]))
        self.assertEqual(deleted[-1]["file"].split(".", 1)[1], "backup-lite.json")  # ownership record last
        self.assertEqual(self.metric_lines()["nexolab_backup_lite_verified_sets"], "2")
        self.assertEqual(self.metric_lines()["nexolab_backup_lite_retention_deleted_sets"], "1")

    def test_any_step_failure_keeps_every_existing_set(self) -> None:
        base = datetime(2026, 11, 1, 3, 15, tzinfo=timezone.utc)
        for day in range(4):  # four verified, owned, rotatable sets
            write_set(self.backups, stem_at(base + timedelta(days=day)))
        write_set(self.backups / "protected", stem_at(base - timedelta(days=30)))
        cases = {
            "capture": ("FAILED_CAPTURE", bl.EXIT_FAILED),
            "authenticate": ("FAILED_AUTHENTICATE", bl.EXIT_FAILED),
            "restore": ("FAILED_RESTORE", bl.EXIT_FAILED),
            "offdevice_copy": ("FAILED_OFFDEVICE_COPY", bl.EXIT_FAILED),
        }
        for step, (status, code) in cases.items():
            with self.subTest(step=step):
                before = self.snapshot()
                self.steps.fail = {step: (1, f"synthetic {step} failure")}
                result = self.run_once(offdevice_copy={"destination": str(self.tmp / "custody")})
                self.assertEqual(result, code)
                after = self.snapshot()
                self.assertTrue(set(before) <= set(after), f"{step} removed a file")
                self.assertTrue(all(after[name] == data for name, data in before.items()))
                self.assertFalse(any(e.get("event") == "retention_deleted_file" for e in self.events))
                self.assertEqual(self.metric_lines()["nexolab_backup_lite_last_run_ok"], "0")
                self.assertIn(f'nexolab_backup_lite_last_run_status{{status="{status}"}}', self.metric_lines())
                self.assertEqual(self.events[-1]["note"], "all existing sets kept")
        self.assertEqual(len(list(self.work.iterdir())), 0)

    def test_a_failed_restore_leaves_an_owned_unverified_set_with_its_receipt(self) -> None:
        self.steps.fail = {"restore": (1, "pg_restore failed")}
        self.assertEqual(self.run_once(), bl.EXIT_FAILED)
        record = json.loads(next(self.backups.glob("*.backup-lite.json")).read_text(encoding="utf-8"))
        self.assertEqual(record["status"], "FAILED_RESTORE")
        self.assertEqual(list(self.backups.glob("*.verified.json")), [])
        receipt = json.loads(next(self.backups.glob("*.local-restore.json")).read_text(encoding="utf-8"))
        self.assertEqual(receipt["status"], "FAIL")

    def test_an_inconsistent_restore_receipt_is_not_verified(self) -> None:
        self.steps.receipt_status = "PASS"  # a site status from a local run is never accepted
        self.assertEqual(self.run_once(), bl.EXIT_FAILED)
        self.assertEqual(list(self.backups.glob("*.verified.json")), [])

    def test_capacity_shortfall_reports_and_stops_before_capture(self) -> None:
        base = datetime(2026, 11, 1, 3, 15, tzinfo=timezone.utc)
        for day in range(4):
            write_set(self.backups, stem_at(base + timedelta(days=day)))
        before = self.snapshot()
        self.free = 27 * bl.GiB  # 27 GiB - 8 GiB bundle cap < 20 GiB reserve
        self.assertEqual(self.run_once(), bl.EXIT_BLOCKED)
        self.assertEqual(self.steps.calls, [])
        self.assertEqual(self.snapshot(), before)
        self.assertIn('nexolab_backup_lite_last_run_status{status="BLOCKED_CAPACITY"}', self.metric_lines())

    def test_restore_guard_refusal_is_blocked_and_keeps_the_set(self) -> None:
        self.steps.fail = {"restore": (78, "resource guard: MemAvailable 900 MiB < container limits")}
        self.assertEqual(self.run_once(), bl.EXIT_BLOCKED)
        self.assertEqual(len(list(self.backups.glob("*.nxs"))), 1)
        self.assertIn('nexolab_backup_lite_last_run_status{status="BLOCKED_RESTORE"}', self.metric_lines())

    def test_restore_timeout_tears_down_only_its_own_prefix(self) -> None:
        self.steps.timeout = {"restore"}
        self.assertEqual(self.run_once(), bl.EXIT_FAILED)
        teardown = [c for c in self.steps.calls if c[4:5] == ["teardown"]]
        self.assertEqual(len(teardown), 1)
        prefix = teardown[0][teardown[0].index("--prefix") + 1]
        self.assertRegex(prefix, r"^nx-dr-lite-")

    def test_left_staging_is_reported_and_never_deleted_recursively(self) -> None:
        self.steps.leave_staging = True
        with mock.patch.object(shutil, "rmtree", side_effect=AssertionError("recursive deletion")):
            self.assertEqual(self.run_once(), bl.EXIT_FAILED)
        left = list(self.work.rglob("left.dump"))
        self.assertEqual(len(left), 1)
        self.assertEqual(self.metric_lines()["nexolab_backup_lite_restore_staging_left"], "1")
        self.assertEqual(list(self.backups.glob("*.verified.json")), [])

    def test_restore_config_problems_block_before_capture(self) -> None:
        raw = json.loads(EXAMPLE.read_text(encoding="utf-8"))["restore"]
        bad = dict(raw, local_resources={"container_memory_mib": {"postgres": 8}})
        path = self.config()
        data = json.loads(path.read_text(encoding="utf-8"))
        data["restore"]["local_resources"] = bad["local_resources"]
        path.write_text(json.dumps(data), encoding="utf-8")
        self.assertEqual(bl.execute(path, deps=self.deps()), bl.EXIT_BLOCKED)
        self.assertEqual(self.steps.calls, [])

    def test_overlapping_run_is_skipped_without_metrics(self) -> None:
        config = bl.load_config(self.config())
        with bl.single_run_lock(config.lock_file):
            self.assertEqual(bl.execute(self.config(), deps=self.deps()), bl.EXIT_OVERLAP)
        self.assertEqual(self.steps.calls, [])
        self.assertFalse(self.metrics.exists())

    def test_runs_only_as_root(self) -> None:
        deps = self.deps()
        deps.euid = lambda: 1000
        self.assertEqual(bl.execute(self.config(), deps=deps), bl.EXIT_BLOCKED)
        self.assertEqual(self.steps.calls, [])

    def test_plan_reads_and_previews_only(self) -> None:
        base = datetime(2026, 11, 1, 3, 15, tzinfo=timezone.utc)
        for day in range(3):
            write_set(self.backups, stem_at(base + timedelta(days=day)))
        before = self.snapshot()
        self.assertEqual(bl.execute(self.config(), plan_only=True, deps=self.deps()), bl.EXIT_OK)
        self.assertEqual(self.steps.calls, [])
        self.assertEqual(self.snapshot(), before)
        plan = next(e for e in self.events if e.get("event") == "plan")
        self.assertEqual(plan["status"], "PLAN_OK")
        self.assertEqual([d["decision"] for d in plan["retention_preview"]], ["keep", "keep", "delete"])


class OffDeviceCopyTests(Fixture):
    def test_no_copy_without_a_configured_destination(self) -> None:
        self.assertEqual(self.run_once(), bl.EXIT_OK)
        self.assertNotIn("offdevice_copy", self.steps.steps())
        self.assertEqual(self.metric_lines()["nexolab_backup_lite_offdevice_copy_configured"], "0")

    def test_copy_runs_after_verification_with_the_existing_tool(self) -> None:
        destination = self.tmp / "custody"
        self.assertEqual(self.run_once(offdevice_copy={"destination": str(destination)}), bl.EXIT_OK)
        self.assertEqual(self.steps.steps(), ["capture", "authenticate", "restore", "offdevice_copy"])
        argv = self.steps.calls[-1]
        self.assertEqual(argv[4], "copy")
        self.assertEqual(argv[argv.index("--destination") + 1], str(destination))
        self.assertEqual(argv[argv.index("--receipts-dir") + 1], str(self.backups))
        self.assertTrue(argv[argv.index("--source-receipt") + 1].endswith(".receipt.json"))
        self.assertEqual(len(list(self.backups.glob("*.custody-receipt.json"))), 1)
        self.assertEqual(self.metric_lines()["nexolab_backup_lite_offdevice_copy_ok"], "1")

    def test_copy_destination_must_be_a_separate_medium(self) -> None:
        for destination in (self.backups / "copy", self.work / "copy"):
            with self.subTest(destination=destination), self.assertRaisesRegex(bl.Blocked, "separate medium"):
                bl.load_config(self.config(offdevice_copy={"destination": str(destination)}))
        with self.assertRaisesRegex(bl.Blocked, "offdevice_copy"):
            bl.load_config(self.config(offdevice_copy={"destination": str(self.tmp / "c"), "kind": "x"}))


class ConfigTests(Fixture):
    def test_keep_verified_below_two_is_rejected(self) -> None:
        for value in (1, 0, -3, "2", True, 2.0):
            with self.subTest(value=value), self.assertRaisesRegex(bl.Blocked, "keep_verified"):
                bl.load_config(self.config(keep_verified=value))
        self.assertEqual(bl.load_config(self.config(keep_verified=3)).keep_verified, 3)
        with self.assertRaises(bl.Blocked):
            bl.plan_retention([], 1)

    def test_backup_dir_must_be_the_dr_output_dir(self) -> None:
        with self.assertRaisesRegex(bl.Blocked, "output_dir"):
            bl.load_config(self.config(backup_dir=str(self.tmp / "elsewhere")))

    def test_placeholders_unknown_keys_and_runner_owned_restore_keys_are_refused(self) -> None:
        with self.assertRaisesRegex(bl.Blocked, "CONFIRM-"):
            bl.load_config(self.config(restore=json.loads(EXAMPLE.read_text(encoding="utf-8"))["restore"]))
        with self.assertRaisesRegex(bl.Blocked, "unknown"):
            bl.load_config(self.config(retention_days=30))
        for key in ("mode", "media", "key_file", "work_dir", "resource_prefix", "rehearsal_waivers"):
            data = json.loads(self.config().read_text(encoding="utf-8"))
            data["restore"][key] = "x"
            path = self.tmp / "bad.json"
            path.write_text(json.dumps(data), encoding="utf-8")
            with self.subTest(key=key), self.assertRaisesRegex(bl.Blocked, "not accepted"):
                bl.load_config(path)

    def test_volatile_work_root_and_reserve_are_refused(self) -> None:
        self._patch.stop()
        try:
            with self.assertRaisesRegex(bl.Blocked, "persistent disk"):
                bl.load_config(self.config(work_root="/tmp/nexolab-backup-lite"))
            with self.assertRaisesRegex(bl.Blocked, "persistent disk"):
                bl.load_config(self.config(work_root="/run/nexolab-backup-lite/work"))
        finally:
            self._patch.start()
        with self.assertRaisesRegex(bl.Blocked, "reserve"):
            bl.load_config(self.config(reserve_free_bytes=19 * bl.GiB))
        with self.assertRaisesRegex(bl.Blocked, "protected"):
            self.dr["output_dir"] = str(self.backups / "protected")
            self.dr_path.write_text(json.dumps(self.dr), encoding="utf-8")
            bl.load_config(self.config(backup_dir=str(self.backups / "protected")))

    def test_example_config_is_complete_once_confirmed(self) -> None:
        raw = json.loads(EXAMPLE.read_text(encoding="utf-8"))
        self.assertEqual(raw["keep_verified"], 2)
        self.assertNotIn("offdevice_copy", raw)  # absent by default
        self.assertEqual(raw["backup_dir"], json.loads(
            (ROOT / "infrastructure/systemd/nexolab-dr-backup.example.json").read_text(encoding="utf-8"))["output_dir"])
        self.assertEqual(raw["restore"]["local_resources"]["container_memory_mib"],
                         ir.LOCAL_RESOURCE_DEFAULTS["container_memory_mib"])
        self.assertTrue(raw["work_root"].startswith("/var/lib/nexolab-backup-lite/"))
        self.assertTrue(raw["lock_file"].startswith(raw["runtime_dir"] + "/"))
        self.assertTrue(raw["metrics_file"].startswith("/home/nexolab/nexolab-platform/runtime/observability/"))
        self.assertIsInstance(bl.load_config(self.config()), bl.Config)

    def test_the_restore_check_needs_no_password(self) -> None:
        """#2376: no restore-check account or password file; the #2360 fields are refused with a clear message."""
        self.assertNotIn("local_auth", json.loads(EXAMPLE.read_text(encoding="utf-8"))["restore"])
        self.assertNotIn("local_auth", bl.load_config(self.config()).restore)
        for stale in ({"username": "restore-check"}, {"password_file": "/etc/nexolab/backup-lite-restore-check.password"},
                      {"organization_id": "00000000-0000-0000-0000-000000002360"}):
            data = json.loads(self.config().read_text(encoding="utf-8"))
            data["restore"]["local_auth"] = stale
            path = self.tmp / "stale.json"
            path.write_text(json.dumps(data), encoding="utf-8")
            with self.subTest(stale=stale), self.assertRaisesRegex(bl.Blocked, "needs no password"):
                bl.load_config(path)
            self.assertEqual(bl.execute(path, deps=self.deps()), bl.EXIT_BLOCKED)
        self.assertEqual(self.steps.calls, [])
        data = json.loads(self.config().read_text(encoding="utf-8"))
        data["restore"]["local_auth"] = {"issuer": "urn:nexolab:local", "audience": "nexolab-api"}
        path = self.tmp / "issuer.json"
        path.write_text(json.dumps(data), encoding="utf-8")
        bl.Runner(bl.load_config(path), self.deps()).validate_restore_config()  # the restore tool accepts it
        self.assertEqual(self.run_once(), bl.EXIT_OK)
        restore_config = self.steps.restore_configs[-1]
        self.assertEqual(restore_config["mode"], "local")
        self.assertNotIn("local_auth", restore_config)


class RetentionTests(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.dir = Path(self._tmp.name) / "dr"
        self.dir.mkdir()
        self.base = datetime(2026, 11, 1, 3, 15, tzinfo=timezone.utc)
        self.events: list[dict] = []

    def tearDown(self) -> None:
        self._tmp.cleanup()

    def day(self, n: int) -> str:
        return stem_at(self.base + timedelta(days=n))

    def apply(self, keep: int = 2) -> dict:
        return bl.apply_retention(self.dir, keep, self.events.append)

    def present(self) -> set[str]:
        return {p.name.split(".", 1)[0] for p in self.dir.iterdir() if p.is_file()}

    def test_a_verified_set_without_its_backup_receipt_justifies_no_deletion(self) -> None:
        """#2373 review: a lost or corrupted .receipt.json makes the set unusable for the local restore flow."""
        for n in range(3):
            write_set(self.dir, self.day(n))
        (self.dir / f"{self.day(2)}.receipt.json").write_text("{}", encoding="utf-8")  # corrupted
        result = self.apply()
        self.assertEqual(result["deleted"], [])
        self.assertIn(self.day(0), self.present())
        (self.dir / f"{self.day(1)}.receipt.json").unlink()  # lost
        result = self.apply()
        self.assertEqual(result["deleted"], [])
        self.assertIn(self.day(0), self.present())

    def test_verified_sets_beyond_keep_are_deleted_oldest_first(self) -> None:
        for n in range(4):
            write_set(self.dir, self.day(n))
        result = self.apply()
        self.assertEqual(sorted(result["deleted"]), [self.day(0), self.day(1)])
        self.assertEqual(self.present(), {self.day(2), self.day(3)})
        self.assertEqual(result["confirmed_verified"], [self.day(3), self.day(2)])

    def test_keep_three_keeps_three(self) -> None:
        for n in range(5):
            write_set(self.dir, self.day(n))
        self.apply(keep=3)
        self.assertEqual(self.present(), {self.day(2), self.day(3), self.day(4)})

    def test_unverified_set_newer_than_the_newest_verified_is_kept(self) -> None:
        write_set(self.dir, self.day(0), verified=False)
        write_set(self.dir, self.day(1))
        write_set(self.dir, self.day(2))
        write_set(self.dir, self.day(3), verified=False)
        result = self.apply()
        self.assertEqual(result["deleted"], [self.day(0)])
        self.assertIn(self.day(3), self.present())
        reason = next(e for e in self.events if e.get("set") == self.day(3))["reason"]
        self.assertIn("newer than the newest verified", reason)

    def test_older_set_is_deleted_only_with_keep_newer_verified_sets(self) -> None:
        write_set(self.dir, self.day(0), verified=False)
        write_set(self.dir, self.day(1))
        write_set(self.dir, self.day(2), verified=False)
        write_set(self.dir, self.day(3))
        result = self.apply()
        self.assertEqual(result["deleted"], [self.day(0)])  # day 0 has two newer verified sets (1 and 3)
        self.assertIn(self.day(2), self.present())          # day 2 has only one (3)
        self.assertIn(self.day(1), self.present())

    def test_fewer_than_keep_verified_sets_delete_nothing(self) -> None:
        for n in range(3):
            write_set(self.dir, self.day(n), verified=False)
        write_set(self.dir, self.day(3))
        before = sorted(p.name for p in self.dir.iterdir())
        self.assertEqual(self.apply()["deleted"], [])
        self.assertEqual(sorted(p.name for p in self.dir.iterdir()), before)
        self.assertEqual(self.apply()["deleted"], [])
        empty = Path(self._tmp.name) / "empty"
        empty.mkdir()
        self.assertEqual(bl.apply_retention(empty, 2, self.events.append)["deleted"], [])

    def test_a_tampered_newer_verified_bundle_protects_older_sets(self) -> None:
        write_set(self.dir, self.day(0))
        write_set(self.dir, self.day(1))
        files = write_set(self.dir, self.day(2))
        data = bytearray(files[".nxs"].read_bytes())
        data[0] ^= 1  # same size, different bytes: only the re-hash notices
        files[".nxs"].write_bytes(bytes(data))
        result = self.apply()
        self.assertEqual(result["deleted"], [])
        self.assertEqual(self.present(), {self.day(0), self.day(1), self.day(2)})
        note = next(e for e in self.events if e.get("set") == self.day(2))["note"]
        self.assertIn("re-hash", note)

    def test_protected_directory_and_unowned_sets_are_never_touched(self) -> None:
        protected = self.dir / "protected"
        protected.mkdir()
        old = write_set(protected, self.day(-30))
        write_set(self.dir, self.day(-10), owned=False, verified=False)  # e.g. a backup.start bundle
        write_set(self.dir, self.day(-9), owned=False)
        for n in range(3):
            write_set(self.dir, self.day(n))
        result = self.apply()
        self.assertEqual(result["deleted"], [self.day(0)])
        self.assertTrue(all(path.exists() for path in old.values()))
        self.assertIn(self.day(-10), self.present())
        self.assertIn(self.day(-9), self.present())
        skipped = [e for e in self.events if e.get("path") == "protected/"]
        self.assertEqual(skipped[0]["decision"], "skip")
        self.assertIn("protected release backups", skipped[0]["reason"])

    def test_unrelated_files_and_irregular_sets_are_left_alone(self) -> None:
        for n in range(4):
            write_set(self.dir, self.day(n))
        unrelated = ["dr-backup-state.json", f".{self.day(0)}.nxs.partial", f"{self.day(0)}.nxs.bak",
                     "nexolab-dr-2026.nxs", "notes.txt", f"{self.day(0)}.verified.json.tmp"]
        for name in unrelated:
            (self.dir / name).write_text("keep", encoding="utf-8")
        target = self.dir / "elsewhere.bin"
        target.write_bytes(b"x")
        files = write_set(self.dir, self.day(-1))
        files[".receipt.json"].unlink()
        (self.dir / f"{self.day(-1)}.receipt.json").symlink_to(target)
        result = self.apply()
        self.assertEqual(sorted(result["deleted"]), [self.day(0), self.day(1)])
        for name in unrelated:
            self.assertTrue((self.dir / name).exists(), name)
        self.assertIn(self.day(-1), self.present() | {p.name.split(".", 1)[0] for p in self.dir.iterdir()})
        self.assertTrue(target.exists())

    def test_every_decision_is_logged_and_deletion_is_file_by_file(self) -> None:
        for n in range(3):
            write_set(self.dir, self.day(n))
        with mock.patch.object(shutil, "rmtree", side_effect=AssertionError("recursive deletion")), \
                mock.patch.object(os, "rmdir", side_effect=AssertionError("directory deletion")):
            self.apply()
        decisions = [e for e in self.events if e.get("event") == "retention_decision" and "set" in e]
        self.assertEqual(sorted(d["set"] for d in decisions), [self.day(0), self.day(1), self.day(2)])
        self.assertTrue(all(d["reason"] for d in decisions))
        files = [e["file"] for e in self.events if e.get("event") == "retention_deleted_file"]
        self.assertEqual([f.split(".", 1)[1] for f in files],
                         ["verified.json", "local-restore.json", "nxs", "receipt.json", "backup-lite.json"])

    def test_invariant_check_stops_deletion(self) -> None:
        for n in range(3):
            write_set(self.dir, self.day(n))
        sets = bl.scan_sets(self.dir, lambda _e: None)
        decisions, confirmed = bl.plan_retention(sets, 2)
        self.assertEqual([d["decision"] for d in decisions], ["keep", "keep", "delete"])
        with mock.patch.object(bl, "plan_retention", return_value=(
                [dict(d, decision="delete") for d in decisions], confirmed)):
            with self.assertRaisesRegex(bl.StepFailed, "invariant"):
                self.apply()
        self.assertEqual(self.present(), {self.day(0), self.day(1), self.day(2)})


class MetricsTests(Fixture):
    def test_textfile_content(self) -> None:
        self.assertEqual(self.run_once(), bl.EXIT_OK)
        text = self.metrics.read_text(encoding="ascii")
        self.assertEqual(oct(self.metrics.stat().st_mode & 0o777), "0o644")
        lines = self.metric_lines()
        self.assertEqual(lines["nexolab_backup_lite_last_run_ok"], "1")
        self.assertEqual(lines["nexolab_backup_lite_last_exit_code"], "0")
        self.assertEqual(lines['nexolab_backup_lite_last_run_status{status="VERIFIED"}'], "1")
        self.assertEqual(lines["nexolab_backup_lite_verified_sets"], "1")
        bundle = next(self.backups.glob("*.nxs"))
        self.assertEqual(lines["nexolab_backup_lite_last_bundle_bytes"], str(bundle.stat().st_size))
        marker = json.loads(next(self.backups.glob("*.verified.json")).read_text(encoding="utf-8"))
        self.assertEqual(float(lines["nexolab_backup_lite_last_verified_timestamp_seconds"]),
                         bl.parse_iso(marker["verified_at"]))
        self.assertEqual(lines["nexolab_backup_lite_free_bytes"], str(60 * bl.GiB))
        self.assertGreater(float(lines["nexolab_backup_lite_last_run_timestamp_seconds"]), 1.7e9)
        for name in lines:
            self.assertRegex(name, r'^nexolab_backup_lite_[a-z_]+(\{status="[A-Z_]+"\})?$')
        self.assertTrue(all(f"# TYPE {n.split('{')[0]} gauge" in text for n in lines))

    def test_last_verified_timestamp_survives_a_failed_run(self) -> None:
        self.assertEqual(self.run_once(), bl.EXIT_OK)
        verified_at = self.metric_lines()["nexolab_backup_lite_last_verified_timestamp_seconds"]
        self.steps.fail = {"authenticate": (1, "bad tag")}
        self.assertEqual(self.run_once(), bl.EXIT_FAILED)
        lines = self.metric_lines()
        self.assertEqual(lines["nexolab_backup_lite_last_verified_timestamp_seconds"], verified_at)
        self.assertEqual(lines["nexolab_backup_lite_verified_sets"], "1")


def parse_unit(path: Path) -> configparser.ConfigParser:
    parser = configparser.ConfigParser(strict=True, interpolation=None)
    parser.optionxform = str
    parser.read_string(path.read_text(encoding="utf-8"))
    return parser


class UnitTests(unittest.TestCase):
    HARDENING = ("NoNewPrivileges", "ProtectSystem", "ProtectHome", "PrivateTmp", "PrivateDevices",
                 "ProtectKernelTunables", "ProtectKernelModules", "ProtectKernelLogs", "ProtectControlGroups",
                 "ProtectClock", "ProtectHostname", "RestrictSUIDSGID", "RestrictRealtime", "LockPersonality",
                 "MemoryDenyWriteExecute", "RestrictNamespaces", "SystemCallArchitectures",
                 "RestrictAddressFamilies", "IPAddressDeny", "CapabilityBoundingSet", "AmbientCapabilities", "UMask")

    def test_units_are_templates_that_say_do_not_install(self) -> None:
        for path in (SERVICE, TIMER):
            self.assertIn("DO NOT install until the owner approves", path.read_text(encoding="utf-8"))

    def test_service_priority_limits_and_sandbox(self) -> None:
        service = parse_unit(SERVICE)["Service"]
        self.assertEqual(service["Type"], "oneshot")
        self.assertEqual(service["Nice"], "19")
        self.assertEqual(service["IOSchedulingClass"], "idle")
        self.assertLessEqual(int(service["CPUWeight"]), 20)
        self.assertLessEqual(int(service["IOWeight"]), 20)
        self.assertRegex(service["MemoryMax"], r"^\d+M$")
        self.assertEqual(service["SuccessExitStatus"], "75")
        self.assertIn("nexolab-backup-lite.py --config /etc/nexolab/backup-lite.json", service["ExecStart"])
        self.assertTrue(service["ExecStart"].startswith("/usr/bin/python3 -I -B "))
        dr = parse_unit(DR_SERVICE)["Service"]
        for key in self.HARDENING:
            self.assertEqual(service[key], dr[key], key)  # as strict as the existing DR unit
        writable = service["ReadWritePaths"].split()
        self.assertEqual(writable, ["/var/backups/nexolab/dr", "-/home/nexolab/nexolab-platform/runtime/observability"])
        example = json.loads(EXAMPLE.read_text(encoding="utf-8"))
        self.assertEqual(example["runtime_dir"], "/run/" + service["RuntimeDirectory"])
        self.assertTrue(example["work_root"].startswith("/var/lib/" + service["StateDirectory"] + "/"))
        self.assertEqual(Path(example["metrics_file"]).parent, Path(writable[1].lstrip("-")))
        unit = parse_unit(SERVICE)["Unit"]
        self.assertEqual(unit["Requires"], "docker.service")
        self.assertEqual(unit["ConditionPathExists"], "/etc/nexolab/backup-lite.json")

    def test_timer_is_nightly_and_persistent(self) -> None:
        timer = parse_unit(TIMER)
        self.assertEqual(timer["Timer"]["Persistent"], "true")
        self.assertEqual(timer["Timer"]["Unit"], "nexolab-backup-lite.service")
        self.assertRegex(timer["Timer"]["OnCalendar"], r"^\*-\*-\* \d\d:\d\d:\d\d$")
        self.assertEqual(timer["Install"]["WantedBy"], "timers.target")

    def test_the_broker_dr_unit_is_left_as_it_was(self) -> None:
        service = DR_SERVICE.read_text(encoding="utf-8")
        timer = DR_TIMER.read_text(encoding="utf-8")
        self.assertIn("nexolab-dr-scheduled-backup.py --config /etc/nexolab/dr-backup.json", service)
        self.assertEqual(parse_unit(DR_TIMER)["Timer"]["Unit"], "nexolab-dr-backup.service")
        self.assertNotIn("backup-lite", service + timer)

    def test_offdevice_drop_in_adds_the_destination_and_uuid_visibility_only(self) -> None:
        """#2373 review: the copy needs /dev/disk/by-uuid; device nodes stay closed to open()."""
        drop_in = parse_unit(DROP_IN)
        self.assertEqual(drop_in.sections(), ["Service"])
        self.assertEqual(dict(drop_in["Service"]), {"ReadWritePaths": "-CONFIRM-destination",
                                                    "PrivateDevices": "no", "DevicePolicy": "closed"})


class OwnerPackageTests(unittest.TestCase):
    def package(self) -> list[str]:
        return [line for line in PACKAGE.read_text(encoding="utf-8").splitlines() if line and not line.startswith("#")]

    def test_package_lists_every_runtime_file_and_nothing_missing(self) -> None:
        files = self.package()
        self.assertEqual(len(files), len(set(files)))
        self.assertEqual(len({Path(f).name for f in files}), len(files))  # staged flat by name
        for path in files:
            self.assertTrue((ROOT / path).is_file(), path)
        needed = {f"scripts/{name}" for name in (*bl.TOOLS.values(), *bl.RESTORE_SUPPORT_FILES)}
        needed |= {"scripts/nexolab-backup-lite.py", "security/disaster-recovery-assets.json",
                   "docs/operations/backup-lite/install-backup-lite.py",
                   "infrastructure/systemd/nexolab-backup-lite.service",
                   "infrastructure/systemd/nexolab-backup-lite.timer",
                   "infrastructure/systemd/nexolab-backup-lite.example.json"}
        self.assertLessEqual(needed, set(files))
        example = json.loads(EXAMPLE.read_text(encoding="utf-8"))
        self.assertEqual(Path(example["restore"]["objectives_file"]).name, "disaster-recovery-assets.json")
        exec_start = parse_unit(SERVICE)["Service"]["ExecStart"]
        self.assertIn(str(Path(example["restore"]["objectives_file"]).parent), exec_start)

    def test_runbook_covers_install_check_first_run_rollback_and_evidence(self) -> None:
        text = RUNBOOK.read_text(encoding="utf-8")
        for phrase in ("DO NOT install until the owner approves", "systemd-analyze verify", "--plan",
                       "sha256sum -c SHA256SUMS", "sudo systemctl start nexolab-backup-lite.service",
                       "sudo systemctl disable --now nexolab-backup-lite.timer",
                       "same-host check; not off-device DR evidence (#1632)", "isolated_restore_verified",
                       "protected/", "Not applicable: same host", "backup-lite/package-files.txt"):
            self.assertIn(phrase, text)
        commands = "\n".join(re.findall(r"```bash\n(.*?)```", text, re.S))
        self.assertNotRegex(commands, r"rm\s+-[a-zA-Z]*r")
        self.assertNotIn("down -v", commands)
        self.assertNotIn("nexolab-dr-backup.service", commands)
        removals = re.findall(r"\brm -f ([^\n]+)", commands)
        self.assertTrue(removals)
        for line in removals:
            for target in line.split():
                self.assertTrue(target.startswith("/etc/systemd/system/nexolab-backup-lite."), target)
        rollback = text.split("## Rollback", 1)[1]
        self.assertIn("deletes no bundle", rollback)


if __name__ == "__main__":
    unittest.main()
