"""#2405: the release rehearsal on the Backup Lite restored copy.

After the restore check passed, the same disposable copy is upgraded with the candidate Telemetry Service image,
served by it, downgraded to the rollback revision and served again by the previous (production) image. The stage has
its own checks and status: the backup's verification is decided before it and never changed by it.
"""
from __future__ import annotations

import importlib.util
import json
import sys
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]


def _load(name: str, path: Path):
    spec = importlib.util.spec_from_file_location(name, path)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    sys.modules[name] = module
    spec.loader.exec_module(module)
    return module


restore_tests = _load("test_ci_dr_isolated_restore_2405", ROOT / "tests" / "test_ci_dr_isolated_restore.py")
lite_tests = _load("test_ci_backup_lite_2405", ROOT / "tests" / "test_ci_backup_lite.py")
ir = restore_tests.ir

PRODUCTION_ID = "sha256:" + "1" * 64
CANDIDATE_ID = "sha256:" + "2" * 64
ROLLBACK_TO = "20261116_0039"
HEAD = "20261211_0046"
SPEC = {"candidate_image": "telemetry:candidate", "candidate_image_id": CANDIDATE_ID, "rollback_to": ROLLBACK_TO}


class CandidateDocker(restore_tests.LocalFakeDocker):
    """The production host with the candidate image loaded next to the production images."""

    def __init__(self, candidate_id: str = CANDIDATE_ID, candidate_arch: str = "arm64", **kwargs) -> None:
        super().__init__(**kwargs)
        self.candidate_id = candidate_id
        self.candidate_arch = candidate_arch

    def __call__(self, *args, **kwargs):
        if args[:2] == ("image", "inspect") and args[-1] == SPEC["candidate_image"]:
            self.calls.append(list(args))
            out = json.dumps([{"Id": self.candidate_id, "Architecture": self.candidate_arch, "RepoDigests": []}])
            return restore_tests.subprocess.CompletedProcess(list(args), 0, out.encode(), b"")
        return super().__call__(*args, **kwargs)


class RehearsingRestore(restore_tests.StubbedLocalRestore):
    """The stubbed local restore, with the database steps of the rehearsal simulated and recorded in order."""

    downgrade_counts: dict[str, int] | None = None
    upgrade_fails = False
    main_check_fails = False

    def __init__(self, *args, **kwargs) -> None:
        super().__init__(*args, **kwargs)
        self.revision = ROLLBACK_TO
        self.counts = {"public.telemetry_samples": 2}
        self.events: list[tuple] = []

    def egress_blocked(self):
        self.checks.add("isolation.container_egress_blocked", not self.main_check_fails)
        return {"reachable": []}

    def _revision(self):
        return self.revision

    def _heads(self, image):
        self.events.append(("heads", image))
        return [HEAD]

    def _timed_alembic(self, image, *args):
        self.events.append(("alembic", image, *args))
        if args[0] == "upgrade":
            if self.upgrade_fails:
                raise ir.RestoreFailed("docker run exited 1: migration error")
            self.revision = HEAD
        else:
            self.revision = args[1]
            if self.downgrade_counts is not None:
                self.counts = dict(self.downgrade_counts)
        return 1.25

    def restored_state(self, tables):
        return {"table_counts": dict(self.counts), "latest_captured_at": {"c": "2026-11-22T09:59:00.000000Z"}}

    def start_telemetry(self, image=None):
        image = image or self.config.images["telemetry"]
        self.events.append(("start", image))
        self._run_service("telemetry", image, [], [])

    def _stop_telemetry(self):
        self.events.append(("stop",))
        super()._stop_telemetry()

    def probe_application(self, dashboards):
        self.events.append(("probe",))
        self.checks.add(ir.LOCAL_TOKEN_CHECK, True, {"token_signature": {"verified": True}})
        return {"dashboards": []}


class WithProbeSessions(RehearsingRestore):
    """As the real restored-key probe: one session row added (and revoked, never deleted) per probe."""

    def __init__(self, *args, **kwargs) -> None:
        super().__init__(*args, **kwargs)
        self.counts = {"public.telemetry_samples": 2, ir.PROBE_SESSION_TABLE: 5}

    def probe_application(self, dashboards):
        self._probe_sessions.append(str(ir.uuid.uuid4()))
        self.counts[ir.PROBE_SESSION_TABLE] += 1
        return super().probe_application(dashboards)


class Fixture(restore_tests.LocalFixture):
    def rehearsal(self, docker=None, cls=RehearsingRestore, spec=SPEC, **overrides):
        config = ir.load_config(restore_tests.local_config(self.tmp, self.bundle, self.receipt_path, self.key,
                                                           release_rehearsal=spec, **overrides))
        return cls(config, docker=docker or CandidateDocker(), environ={}, resolve=lambda _h: [],
                   connect=restore_tests._never_probe, meminfo=lambda: 3 * restore_tests.GiB, loadavg=lambda: 0.2,
                   cpu_count=lambda: 4, disk_free=lambda _p: 50 * restore_tests.GiB)


class ConfigTests(Fixture):
    def test_the_rehearsal_is_local_only_exact_and_pinned(self) -> None:
        config = ir.load_config(restore_tests.local_config(self.tmp, self.bundle, self.receipt_path, self.key,
                                                           release_rehearsal=SPEC))
        self.assertEqual(config.release_rehearsal, SPEC)
        self.assertIsNone(ir.load_config(restore_tests.local_config(
            self.tmp, self.bundle, self.receipt_path, self.key)).release_rehearsal)
        bad = (
            {k: v for k, v in SPEC.items() if k != "rollback_to"},
            {**SPEC, "previous_image": "x"},
            {**SPEC, "candidate_image_id": "sha256:" + "2" * 63},
            {**SPEC, "candidate_image_id": "2" * 64},
            {**SPEC, "candidate_image": "-v /:/host"},
            {**SPEC, "candidate_image": "a b"},
            {**SPEC, "rollback_to": "0039; DROP"},
            {**SPEC, "rollback_to": ""},
            ["telemetry:candidate"],
        )
        for value in bad:
            with self.subTest(value=value), self.assertRaises(ir.Refused):
                ir.load_config(restore_tests.local_config(self.tmp, self.bundle, self.receipt_path, self.key,
                                                          release_rehearsal=value))
        with self.assertRaisesRegex(ir.Refused, "only in local mode"):
            ir.load_config(restore_tests.base_config(self.tmp, self.bundle, self.custody_path, self.key,
                                                     release_rehearsal=SPEC))

    def test_the_candidate_must_be_the_approved_image_id(self) -> None:
        restore = self.rehearsal(CandidateDocker(candidate_id="sha256:" + "3" * 64))
        with self.assertRaisesRegex(ir.Refused, "not the approved candidate_image_id"):
            restore.inspect_images("aarch64")
        images = self.rehearsal().inspect_images("aarch64")
        self.assertEqual(images["telemetry_candidate"]["id"], CANDIDATE_ID)
        with self.assertRaisesRegex(ir.Refused, "architecture"):
            self.rehearsal(CandidateDocker(candidate_arch="amd64")).inspect_images("aarch64")


class StageTests(Fixture):
    def test_a_passing_rehearsal_upgrades_serves_downgrades_and_serves_with_the_previous_image(self) -> None:
        restore = self.rehearsal()
        receipt = restore.run()
        self.assertEqual(receipt["status"], "LOCAL_RESTORE_VERIFIED", receipt.get("failed_checks"))
        block = receipt["release_rehearsal"]
        self.assertEqual(block["status"], "PASS", block["failed_checks"])
        production = restore.config.images["telemetry"]
        self.assertEqual(restore.events, [
            ("start", production), ("probe",),  # the backup's own check
            ("stop",), ("alembic", SPEC["candidate_image"], "upgrade", "head"), ("heads", SPEC["candidate_image"]),
            ("start", SPEC["candidate_image"]), ("probe",),
            ("stop",), ("alembic", SPEC["candidate_image"], "downgrade", ROLLBACK_TO),
            ("start", production), ("probe",),
        ])
        self.assertEqual(block["upgrade"]["revision_before"], ROLLBACK_TO)
        self.assertEqual(block["upgrade"]["revision_after"], HEAD)
        self.assertEqual(block["upgrade"]["seconds"], 1.25)
        self.assertEqual(block["downgrade"], {"seconds": 1.25, "revision_after": ROLLBACK_TO,
                                              "probe_session_rows_expected": 0})
        names = [item["name"] for item in block["checks"]]
        self.assertIn("release.candidate." + ir.LOCAL_TOKEN_CHECK, names)
        self.assertIn("release.previous." + ir.LOCAL_TOKEN_CHECK, names)
        for name in ("release.baseline_at_rollback_revision", "release.upgrade_at_candidate_head",
                     "release.candidate_ready", "release.downgrade_at_rollback_revision",
                     "release.downgrade_restores_row_counts", "release.downgrade_keeps_latest_readings",
                     "release.previous_image_ready"):
            self.assertIn(name, names)
        # the rehearsal's checks never enter the backup's own checks or status
        self.assertFalse(any(item["name"].startswith("release.") for item in receipt["checks"]))
        self.assertEqual(receipt["images"]["telemetry_candidate"]["id"], CANDIDATE_ID)
        self.assertIsNone(restore._signing_key)
        self.assertFalse(restore._keep_signing_key)
        path, _ = ir.write_outputs(receipt, restore.config)
        self.assertTrue(ir.verify_receipt_file(path)["status_consistent"])

    def test_a_downgrade_that_loses_rows_fails_the_rehearsal_only(self) -> None:
        cls = type("LosingRows", (RehearsingRestore,), {"downgrade_counts": {"public.telemetry_samples": 1}})
        receipt = self.rehearsal(cls=cls).run()
        self.assertEqual(receipt["status"], "LOCAL_RESTORE_VERIFIED")
        block = receipt["release_rehearsal"]
        self.assertEqual(block["status"], "FAIL")
        self.assertEqual(block["failed_checks"], ["release.downgrade_restores_row_counts"])

    def test_the_probe_session_rows_are_expected(self) -> None:
        """#2405 review: each restored-key probe adds one (revoked) session row; that row is not a migration change."""
        block = self.rehearsal(cls=WithProbeSessions).run()["release_rehearsal"]
        self.assertEqual(block["status"], "PASS", block["failed_checks"])
        self.assertEqual(block["downgrade"]["probe_session_rows_expected"], 1)

    def test_a_downgrade_that_loses_session_rows_still_fails(self) -> None:
        cls = type("LosingSessions", (WithProbeSessions,),
                   {"downgrade_counts": {"public.telemetry_samples": 2, ir.PROBE_SESSION_TABLE: 5}})
        block = self.rehearsal(cls=cls).run()["release_rehearsal"]
        self.assertEqual(block["failed_checks"], ["release.downgrade_restores_row_counts"])

    def test_dashboards_are_served_again_like_the_verified_restore(self) -> None:
        """#2405 review: a dashboard read or CSV export failing on the candidate or the previous image fails the
        rehearsal; the previous image must return the identical CSV."""
        def board(get=200, csv=200, rows=3, sha="a" * 64):
            return {"id": "d1", "from": "f", "to": "t", "get_status": get, "csv_status": csv, "csv_rows": rows,
                    "csv_sha256": sha, "view_settings_sha256": "v"}

        def with_answers(*answers):
            class Boards(RehearsingRestore):
                def _compare_dashboards(self, restored, observation):  # the source comparison is not under test
                    return {"compared": []}

                def probe_application(self, dashboards):
                    super().probe_application(dashboards)
                    index = sum(1 for event in self.events if event == ("probe",)) - 1
                    return {"dashboards": [answers[index]]}
            return Boards

        good = self.rehearsal(cls=with_answers(board(), board(sha="b" * 64), board())).run()["release_rehearsal"]
        self.assertEqual(good["status"], "PASS", good["failed_checks"])  # the candidate's CSV format may differ
        self.assertTrue(good["candidate_application"]["dashboards"][0]["passed"])

    def test_a_failing_candidate_dashboard_fails_the_rehearsal(self) -> None:
        def board(get=200, csv=200, rows=3, sha="a" * 64):
            return {"id": "d1", "from": "f", "to": "t", "get_status": get, "csv_status": csv, "csv_rows": rows,
                    "csv_sha256": sha, "view_settings_sha256": "v"}

        class Boards(RehearsingRestore):
            answers = (board(), board(csv=500), board(sha="c" * 64))

            def _compare_dashboards(self, restored, observation):
                return {"compared": []}

            def probe_application(self, dashboards):
                super().probe_application(dashboards)
                index = sum(1 for event in self.events if event == ("probe",)) - 1
                return {"dashboards": [self.answers[index]]}

        block = self.rehearsal(cls=Boards).run()["release_rehearsal"]
        self.assertEqual(sorted(block["failed_checks"]), ["release.candidate.dashboards_served_like_baseline",
                                                          "release.previous.dashboards_identical_to_baseline"])

    def test_a_memory_trip_during_the_rehearsal_never_unverifies_the_backup(self) -> None:
        """#2405 review: the watch trips while the candidate migrates; the restore it verified stays verified."""
        class Tripping(RehearsingRestore):
            def _timed_alembic(self, image, *args):
                self.watch.tripped = "MemAvailable 100 MiB below the reserve"
                raise ir.ResourceAbort("resource watch stopped the restore")

        receipt = self.rehearsal(cls=Tripping).run()
        self.assertEqual(receipt["status"], "LOCAL_RESTORE_VERIFIED", receipt["failed_checks"])
        watch = next(item for item in receipt["checks"] if item["name"] == "resources.memory_watch")
        self.assertTrue(watch["passed"])
        self.assertIsNone(watch["detail"]["tripped"])
        self.assertIn("below the reserve", watch["detail"]["tripped_during_release_rehearsal"])
        block = receipt["release_rehearsal"]
        self.assertEqual(sorted(block["failed_checks"]), ["release.completed", "release.resources.memory_watch"])

    def test_a_failing_upgrade_is_contained_and_reported(self) -> None:
        cls = type("FailingUpgrade", (RehearsingRestore,), {"upgrade_fails": True})
        restore = self.rehearsal(cls=cls)
        receipt = restore.run()
        self.assertEqual(receipt["status"], "LOCAL_RESTORE_VERIFIED")
        block = receipt["release_rehearsal"]
        self.assertEqual(block["status"], "FAIL")
        self.assertEqual(block["failed_checks"], ["release.completed"])
        self.assertIn("migration error", json.dumps(block["checks"]))
        self.assertNotIn(("start", SPEC["candidate_image"]), restore.events)
        self.assertIsNone(restore._signing_key)

    def test_an_unverified_restore_is_never_rehearsed(self) -> None:
        cls = type("Unverified", (RehearsingRestore,), {"main_check_fails": True})
        restore = self.rehearsal(cls=cls)
        receipt = restore.run()
        self.assertNotEqual(receipt["status"], "LOCAL_RESTORE_VERIFIED")
        self.assertEqual(receipt["release_rehearsal"]["status"], "NOT_RUN")
        self.assertFalse(any(event[0] == "alembic" for event in restore.events))

    def test_the_real_service_start_runs_again_for_the_candidate_and_the_previous_image(self) -> None:
        """#2405 review: a second start replaces the env file instead of colliding with the first one."""
        class RealStart(RehearsingRestore):
            def start_telemetry(self, image=None):
                self.events.append(("start", image or self.config.images["telemetry"]))
                self.os_access, self.os_secret = getattr(self, "os_access", "a"), getattr(self, "os_secret", "s")
                self.pg_password = getattr(self, "pg_password", "p")
                ir.Restore.start_telemetry(self, image)

        restore = self.rehearsal(cls=RealStart)
        receipt = restore.run()
        self.assertEqual(receipt["status"], "LOCAL_RESTORE_VERIFIED", receipt.get("failed_checks"))
        self.assertEqual(receipt["release_rehearsal"]["status"], "PASS", receipt["release_rehearsal"]["failed_checks"])
        runs = [call for call in restore.raw_docker.calls if call[:2] == ["run", "-d"] and "--env-file" in call
                and any(part.endswith(".env") and "telemetry" in part for part in call)]
        env_files = [call[call.index("--env-file") + 1] for call in runs]
        self.assertEqual([Path(f).name for f in env_files], ["telemetry.env"] * 3)
        self.assertEqual([call[-1] for call in runs],
                         [restore.config.images["telemetry"], SPEC["candidate_image"], restore.config.images["telemetry"]])

    def test_the_verified_image_allowance_carries_over_to_the_rehearsal_starts(self) -> None:
        """#2405 review: a photo above the default limit; the allowance needs the restore's verified checks."""
        granted = []

        class LargePhoto(RehearsingRestore):
            def start_telemetry(self, image=None):
                self.events.append(("start", image or self.config.images["telemetry"]))
                self.os_access, self.os_secret = getattr(self, "os_access", "a"), getattr(self, "os_secret", "s")
                self.pg_password = getattr(self, "pg_password", "p")
                ir.Restore.start_telemetry(self, image)

            def _local_image_env(self):
                names = {item["name"] for item in self.checks.items if item["passed"]}
                if not {"object_storage.tree_equals_archive", "object_storage.reference_integrity"} <= names:
                    raise ir.RestoreFailed("local image limit requires verified archive and object references")
                granted.append(1)
                return {"EQUIPMENT_IMAGE_MAX_BYTES": "1600000"}

        receipt = self.rehearsal(cls=LargePhoto).run()
        self.assertEqual(receipt["release_rehearsal"]["status"], "PASS", receipt["release_rehearsal"]["failed_checks"])
        self.assertEqual(granted, [1])  # granted once, by the verified restore

    def test_an_os_error_in_the_rehearsal_is_contained(self) -> None:
        class Broken(RehearsingRestore):
            def _timed_alembic(self, image, *args):
                raise FileExistsError("env file")

        receipt = self.rehearsal(cls=Broken).run()
        self.assertEqual(receipt["status"], "LOCAL_RESTORE_VERIFIED")
        self.assertEqual(receipt["release_rehearsal"]["failed_checks"], ["release.completed"])

    def test_a_restore_without_the_option_has_no_rehearsal(self) -> None:
        config = ir.load_config(restore_tests.local_config(self.tmp, self.bundle, self.receipt_path, self.key))
        restore = RehearsingRestore(config, docker=CandidateDocker(), environ={}, resolve=lambda _h: [],
                                    connect=restore_tests._never_probe, meminfo=lambda: 3 * restore_tests.GiB,
                                    loadavg=lambda: 0.2, cpu_count=lambda: 4,
                                    disk_free=lambda _p: 50 * restore_tests.GiB)
        receipt = restore.run()
        self.assertNotIn("release_rehearsal", receipt)
        self.assertNotIn("telemetry_candidate", receipt["images"])
        self.assertFalse(any(event[0] == "alembic" for event in restore.events))


def rehearsal_block(status: str) -> dict:
    return {"issue": 2405, "status": status, "candidate_image_id": CANDIDATE_ID, "rollback_to": ROLLBACK_TO,
            "failed_checks": [] if status == "PASS" else ["release.downgrade_restores_row_counts"],
            "upgrade": {"seconds": 12.5, "revision_after": HEAD}, "downgrade": {"seconds": 3.0}}


class RunnerTests(lite_tests.Fixture):
    bl = lite_tests.bl

    def rehearsal_file(self, content) -> Path:
        path = self.tmp / "release-rehearsal.json"
        path.write_text(json.dumps(content), encoding="utf-8")
        return path

    def run_with(self, block: dict | None, content=SPEC) -> int:
        original = lite_tests.local_receipt

        def receipt(bundle_sha256, *, status=None):
            data = original(bundle_sha256, status=status)
            if block is not None:
                data["release_rehearsal"] = block
            return data
        with mock.patch.object(lite_tests, "local_receipt", receipt):
            return self.bl.execute(self.config(), deps=self.deps(), release_rehearsal=self.rehearsal_file(content))

    def test_a_passing_rehearsal_run_is_verified_and_exits_zero(self) -> None:
        self.assertEqual(self.run_with(rehearsal_block("PASS")), self.bl.EXIT_OK)
        self.assertEqual(self.steps.restore_configs[0]["release_rehearsal"], SPEC)
        event = next(e for e in self.events if e.get("event") == "release_rehearsal")
        self.assertEqual((event["status"], event["upgrade_seconds"], event["downgrade_seconds"]), ("PASS", 12.5, 3.0))
        self.assertEqual((self.events[-1]["status"], self.events[-1]["release_rehearsal"]), ("VERIFIED", "PASS"))
        self.assertEqual(len(list(self.backups.glob("*.verified.json"))), 1)

    def test_a_failed_rehearsal_keeps_the_set_verified_and_exits_three(self) -> None:
        self.assertEqual(self.run_with(rehearsal_block("FAIL")), self.bl.EXIT_REHEARSAL_FAILED)
        self.assertEqual(len(list(self.backups.glob("*.verified.json"))), 1)
        end = self.events[-1]
        self.assertEqual((end["status"], end["release_rehearsal"], end["exit_code"]), ("VERIFIED", "FAIL", 3))
        restore_copy = next(self.backups.glob("*.local-restore.json"))
        self.assertEqual(json.loads(restore_copy.read_text(encoding="utf-8"))["release_rehearsal"]["status"], "FAIL")

    def test_a_receipt_without_the_block_is_not_a_pass(self) -> None:
        self.assertEqual(self.run_with(None), self.bl.EXIT_REHEARSAL_FAILED)
        event = next(e for e in self.events if e.get("event") == "release_rehearsal")
        self.assertEqual(event["status"], "MISSING")

    def test_an_invalid_rehearsal_file_blocks_before_anything_is_captured(self) -> None:
        for content in ({**SPEC, "candidate_image_id": "latest"}, ["x"]):
            with self.subTest(content=content):
                self.steps.calls.clear()
                self.assertEqual(self.run_with(rehearsal_block("PASS"), content), self.bl.EXIT_BLOCKED)
                self.assertEqual(self.steps.calls, [])

    def test_a_rehearsal_run_leaves_the_off_device_copy_to_the_nightly_unit(self) -> None:
        """#2405 review: the rehearsal unit has no access to the enrolled medium."""
        original = lite_tests.local_receipt

        def receipt(bundle_sha256, *, status=None):
            return {**original(bundle_sha256, status=status), "release_rehearsal": rehearsal_block("PASS")}
        with mock.patch.object(lite_tests, "local_receipt", receipt):
            code = self.bl.execute(self.config(offdevice_copy={"destination": str(self.tmp / "custody")}),
                                   deps=self.deps(), release_rehearsal=self.rehearsal_file(SPEC))
        self.assertEqual(code, self.bl.EXIT_OK)
        self.assertNotIn("offdevice_copy", self.steps.steps())
        skipped = next(e for e in self.events if e.get("event") == "offdevice_copy_skipped")
        self.assertIn("release rehearsal", skipped["reason"])

    def test_a_normal_run_passes_no_rehearsal(self) -> None:
        self.assertEqual(self.run_once(), self.bl.EXIT_OK)
        self.assertNotIn("release_rehearsal", self.steps.restore_configs[0])
        self.assertFalse(any(e.get("event") == "release_rehearsal" for e in self.events))
        self.assertNotIn("release_rehearsal", self.events[-1])

    def test_the_flag_is_passed_through(self) -> None:
        with mock.patch.object(self.bl, "execute", return_value=0) as execute:
            self.bl.main(["--config", "/etc/x.json", "--release-rehearsal", "/root/r.json"])
        self.assertEqual(execute.call_args.kwargs["release_rehearsal"], Path("/root/r.json"))


if __name__ == "__main__":
    unittest.main()
