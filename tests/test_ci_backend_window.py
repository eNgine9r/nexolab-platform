"""#2413: the backend-only release window tool (Telemetry Service image switch, migration, verified rollback)."""
from __future__ import annotations

import copy
import importlib.util
import json
import sys
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
TOOL = ROOT / "docs/operations/backend-window/nexolab-backend-window.py"


def _load():
    spec = importlib.util.spec_from_file_location("nexolab_backend_window", TOOL)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    return module


bw = _load()
s3 = bw.s3
OLD_ID, NEW_ID = "sha256:" + "a" * 64, "sha256:" + "b" * 64
NEW_COMMIT = "c" * 40
HEALTH = {"Test": ["CMD", "python", "-c", "probe"], "Interval": 30_000_000_000, "Retries": 5}


def old_image() -> dict:
    return {"Id": OLD_ID, "Config": {
        "Env": ["PATH=/usr/local/bin:/usr/bin", "PYTHON_VERSION=3.13.1", "PYTHONUNBUFFERED=1"],
        "Cmd": ["uvicorn", "app.main:app"], "Entrypoint": None, "User": "10001", "WorkingDir": "/app",
        "Labels": {"org.opencontainers.image.revision": "7" * 40}, "ExposedPorts": {"8082/tcp": {}},
        "Healthcheck": None, "Volumes": None}}


def new_image(**config) -> dict:
    image = {"Id": NEW_ID, "Config": {
        "Env": ["PATH=/usr/local/bin:/usr/bin", "PYTHON_VERSION=3.13.9", "PYTHONUNBUFFERED=1"],
        "Cmd": ["uvicorn", "app.main:app"], "Entrypoint": None, "User": "10001", "WorkingDir": "/app",
        "Labels": {"org.opencontainers.image.revision": NEW_COMMIT}, "ExposedPorts": {"8082/tcp": {}},
        "Healthcheck": None, "Volumes": None}}
    image["Config"].update(config)
    return image


def container() -> dict:
    image = old_image()
    return {
        "Id": "f" * 64, "Name": "/nexolab-central-telemetry-service-1", "Image": OLD_ID,
        "State": {"Running": True, "Health": {"Status": "healthy"}},
        "Config": {
            "Image": "nexolab/telemetry-service:recovery-75ceb4654afb-tooling-75ceb4654afb-protected-arm64",
            "Env": image["Config"]["Env"] + ["DATABASE_URL=postgresql+psycopg://u:secret@postgres:5432/n",
                                             "TELEMETRY_RETENTION_DAYS=365", "RETENTION_BATCH_SIZE=1000",
                                             "RETENTION_ENABLED=true"],
            "Cmd": image["Config"]["Cmd"], "Entrypoint": None, "User": "10001", "WorkingDir": "/app",
            "Labels": {**image["Config"]["Labels"], "com.docker.compose.project": "nexolab-central",
                       "com.docker.compose.service": "telemetry-service", "nexolab.role": "backend"},
            "Healthcheck": HEALTH, "ExposedPorts": {"8082/tcp": {}}, "StopTimeout": None},
        "HostConfig": {"NetworkMode": "nexolab-central_central", "RestartPolicy": {"Name": "unless-stopped"},
                       "PortBindings": {"8082/tcp": [{"HostIp": "172.18.48.66", "HostPort": "8082"}]},
                       "LogConfig": {"Type": "json-file", "Config": {"max-size": "10m"}}, "ShmSize": 64 * 1024 * 1024},
        "NetworkSettings": {"Networks": {"nexolab-central_central": {"Aliases": ["telemetry-service", "fffffff"]}}},
        "Mounts": [{"Type": "volume", "Name": "nexolab-central_telemetry-spool", "Destination": "/app/data",
                    "Driver": "local", "RW": True}],
    }


def args(**overrides) -> SimpleNamespace:
    values = {"candidate_image": "nexolab/telemetry-service:recovery-cand-arm64", "candidate_image_id": NEW_ID,
              "candidate_revision": NEW_COMMIT, "expected_revision": "20261116_0039", "pin": [],
              "backup_verified": None, "max_backup_age_hours": 26.0, "wait_seconds": 5, "continuity_seconds": 5,
              "migrate_timeout": 60, "run": None, "measure_backlog": False}
    values.update(overrides)
    return SimpleNamespace(**values)


class DerivationTests(unittest.TestCase):
    def derive(self, pins=()):
        live, image = container(), old_image()
        rollback = s3.service_model(live, image, bw.NO_COMPAT_IP)
        return rollback, *bw.candidate_service(rollback, live, image, args().candidate_image, bw.parse_pins(list(pins)))

    def test_only_the_image_inherited_env_and_pins_change(self) -> None:
        rollback, candidate, changes = self.derive()
        rb, cd = rollback["services"]["telemetry-service"], candidate["services"]["telemetry-service"]
        self.assertEqual(cd["image"], args().candidate_image)
        env = s3.env_map(cd["environment"])
        # the old image's defaults are left to the new image (its own Python and PATH)
        self.assertNotIn("PYTHON_VERSION", env)
        self.assertNotIn("PATH", env)
        self.assertEqual(changes["env_left_to_new_image"], ["PATH", "PYTHONUNBUFFERED", "PYTHON_VERSION"])
        # the site's own settings are mirrored: the 365-day retention and its secrets stay as they run (review M3)
        self.assertEqual(env["TELEMETRY_RETENTION_DAYS"], "365")
        self.assertEqual(env["RETENTION_BATCH_SIZE"], "1000")
        self.assertIn("secret", env["DATABASE_URL"])
        # review M2: the deployed redaction cadence (one batch per hour), deletion stays off
        self.assertEqual((env["RETENTION_MAX_BATCHES_PER_CYCLE"], env["RETENTION_BACKLOG_INTERVAL_SECONDS"],
                          env["RETENTION_TELEMETRY_DELETE_ENABLED"]), ("1", "3600", "false"))
        self.assertEqual(changes["env_pinned"]["RETENTION_MAX_BATCHES_PER_CYCLE"], {"from": None, "to": "1"})
        # the compose-defined healthcheck stays; everything else is identical
        self.assertFalse(changes["healthcheck_left_to_new_image"])
        for key in set(rb) | set(cd):
            if key not in ("image", "environment"):
                self.assertEqual(rb.get(key), cd.get(key), key)

    def test_pins_are_allow_listed_and_bounded(self) -> None:
        self.assertEqual(bw.parse_pins(["RETENTION_BATCH_SIZE=500"])["RETENTION_BATCH_SIZE"], "500")
        for bad in ("DATABASE_URL=x", "RETENTION_TELEMETRY_DELETE_ENABLED=true", "RETENTION_BATCH_SIZE=0",
                    "RETENTION_MAX_BATCHES_PER_CYCLE=1e3", "TELEMETRY_RETENTION_DAYS", "AUTH_MODE=disabled"):
            with self.subTest(bad=bad), self.assertRaises(bw.Stop):
                bw.parse_pins([bad])

    def test_a_healthcheck_of_the_old_image_is_left_to_the_new_one(self) -> None:
        live, image = container(), old_image()
        image["Config"]["Healthcheck"] = HEALTH
        rollback = s3.service_model(live, image, bw.NO_COMPAT_IP)
        candidate, changes = bw.candidate_service(rollback, live, image, "x:1", bw.parse_pins([]))
        self.assertTrue(changes["healthcheck_left_to_new_image"])
        self.assertNotIn("healthcheck", candidate["services"]["telemetry-service"])

    def test_the_candidate_image_is_pinned(self) -> None:
        mounts = {"/app/data"}
        bw.check_candidate_image(new_image(), args(), mounts)
        with self.assertRaisesRegex(bw.Stop, "CANDIDATE_IMAGE_ID_MISMATCH"):
            bw.check_candidate_image({**new_image(), "Id": "sha256:" + "d" * 64}, args(), mounts)
        with self.assertRaisesRegex(bw.Stop, "CANDIDATE_REVISION_MISMATCH"):
            bw.check_candidate_image(new_image(Labels={"org.opencontainers.image.revision": "e" * 40}), args(), mounts)
        with self.assertRaisesRegex(bw.Stop, "CANDIDATE_IMAGE_VOLUME_NOT_MOUNTED"):
            bw.check_candidate_image(new_image(Volumes={"/var/cache": {}}), args(), mounts)

    def test_the_recreated_candidate_must_show_the_new_image_settings(self) -> None:
        _, candidate, _ = self.derive()
        baseline = s3.effective(container())
        expected = bw.expected_candidate_effective(baseline, candidate, new_image(), args().candidate_image)
        self.assertEqual((expected["image_id"], expected["config_image"]), (NEW_ID, args().candidate_image))
        self.assertEqual(expected["env"]["PYTHON_VERSION"], s3.digest("3.13.9"))
        self.assertEqual(expected["env"]["TELEMETRY_RETENTION_DAYS"], s3.digest("365"))
        self.assertEqual(expected["labels"]["org.opencontainers.image.revision"], NEW_COMMIT)
        self.assertEqual(expected["labels"]["nexolab.role"], "backend")
        for key in ("networks", "mounts", "host_config", "healthcheck"):
            self.assertEqual(expected[key], baseline[key], key)

    def test_the_rendered_candidate_may_differ_only_by_the_intended_changes(self) -> None:
        _, candidate, changes = self.derive()
        svc = candidate["services"]["telemetry-service"]
        rb_cfg = {"name": "nexolab-central", "networks": {"n": {"external": True}}, "services": {"telemetry-service": {
            "image": "old", "environment": {"A": "1"}, "ports": [{"target": 8082}], "restart": "unless-stopped"}}}
        cd_cfg = copy.deepcopy(rb_cfg)
        cd_cfg["services"]["telemetry-service"].update(image=svc["image"], environment=s3.env_map(svc["environment"]))
        self.assertEqual(bw.candidate_config_diffs(rb_cfg, cd_cfg, candidate, changes), [])
        cd_cfg["services"]["telemetry-service"]["restart"] = "always"
        cd_cfg["services"]["telemetry-service"]["environment"]["EXTRA"] = "1"
        self.assertEqual(bw.candidate_config_diffs(rb_cfg, cd_cfg, candidate, changes), ["environment", "restart"])


@unittest.skipUnless(__import__("shutil").which("docker"), "docker compose config (daemon-free) is not installed")
class ComposeProofTests(unittest.TestCase):
    def test_the_real_compose_config_proves_rollback_and_candidate(self) -> None:
        live, image = container(), old_image()
        rollback = s3.service_model(live, image, bw.NO_COMPAT_IP)
        candidate, changes = bw.candidate_service(rollback, live, image, args().candidate_image, bw.parse_pins([]))
        state = {"container": live, "old_image": image, "candidate_image": new_image(), "rollback": rollback,
                 "candidate": candidate, "changes": changes}
        with tempfile.TemporaryDirectory() as directory, mock.patch("builtins.print"):
            proof = bw.prove(state, Path(directory))
        self.assertEqual(proof["candidate_effective"]["image_id"], NEW_ID)
        self.assertEqual(proof["baseline_effective"]["image_id"], OLD_ID)


class BackupGateTests(unittest.TestCase):
    def marker(self, **fields) -> str:
        data = {"status": "LOCAL_RESTORE_VERIFIED", "bundle": {"file": "nexolab-dr-x.nxs"},
                "verified_at": (datetime.now(timezone.utc) - timedelta(hours=2)).strftime("%Y-%m-%dT%H:%M:%SZ")}
        data.update(fields)
        path = Path(self.tmp.name) / "set.verified.json"
        path.write_text(json.dumps(data), encoding="utf-8")
        return str(path)

    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()

    def tearDown(self) -> None:
        self.tmp.cleanup()

    def test_a_fresh_verified_set_is_required(self) -> None:
        self.assertEqual(bw.verify_backup_marker(args(backup_verified=self.marker()))["bundle"], "nexolab-dr-x.nxs")
        with self.assertRaisesRegex(bw.Stop, "BACKUP_SET_STALE"):
            old = (datetime.now(timezone.utc) - timedelta(hours=30)).strftime("%Y-%m-%dT%H:%M:%SZ")
            bw.verify_backup_marker(args(backup_verified=self.marker(verified_at=old)))
        with self.assertRaisesRegex(bw.Stop, "BACKUP_SET_NOT_VERIFIED"):
            bw.verify_backup_marker(args(backup_verified=self.marker(status="FAILED_RESTORE")))
        with self.assertRaisesRegex(bw.Stop, "BACKUP_VERIFIED_MARKER_REQUIRED"):
            bw.verify_backup_marker(args())


class FlowTests(unittest.TestCase):
    """execute and rollback with every Docker/PostgreSQL step replaced by a recorder."""

    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.ws = Path(self.tmp.name)
        self.calls: list[str] = []
        self.schema = "20261116_0039"
        self.data = {name: 0 for name, _, _ in bw.OPERATOR_DATA}
        self.failing: set[str] = set()
        self.migrate_commits = True
        state = {"container": container(), "old_image": old_image(), "candidate_image": new_image(),
                 "rollback": {}, "candidate": {}, "revision": self.schema, "operator_data": dict(self.data),
                 "changes": {"image": {"from": "old", "to": args().candidate_image}}}
        proof = {"rollback_file": "rollback.compose.yaml", "candidate_file": "candidate.compose.yaml",
                 "compose_sha256": {}, "baseline_effective": {"b": 1}, "candidate_effective": {"c": 1}}

        def compose_run(path, *command, timeout, purpose):
            self.calls.append(f"run {Path(path).name} {' '.join(command).splitlines()[0][:40].strip()}")
            if "upgrade" in " ".join(command):
                if "migrate" in self.failing:
                    if self.migrate_commits:
                        self.schema = "20261211_0046"
                    raise bw.Stop("ONE_SHOT_FAILED migrate")
                self.schema = "20261211_0046"
            if "downgrade" in command:
                self.schema = command[-1]
            return 1.5, ""

        def bring_up(run_dir, name, expected, a):
            self.calls.append(f"up {name}")
            if name == "candidate.compose.yaml" and "candidate" in self.failing:
                raise bw.Stop("SERVICE_NOT_HEALTHY candidate")

        patches = [
            mock.patch.object(bw, "gather", lambda a: copy.deepcopy(state)),
            mock.patch.object(bw, "prove", lambda st, run_dir: dict(proof)),
            mock.patch.object(bw, "verify_backup_marker", lambda a: {"bundle": "x"}),
            mock.patch.object(bw, "stop_service", lambda: self.calls.append("stop")),
            mock.patch.object(bw, "compose_run", compose_run),
            mock.patch.object(bw, "heads", lambda path: ["20261211_0046"]),
            mock.patch.object(bw, "stop_one_shots", lambda: self.calls.append("one-shots stopped")),
            mock.patch.object(bw, "revision", lambda: self.schema),
            mock.patch.object(bw, "operator_data", lambda: dict(self.data)),
            mock.patch.object(bw, "bring_up", bring_up),
            mock.patch.object(s3, "readiness", lambda: {"last_persisted_at": "2026-12-13T10:00:00Z"}),
            mock.patch.object(s3, "continuity", lambda a, floor: "2026-12-13T10:01:00Z"),
            mock.patch.object(s3, "run", lambda argv, timeout=120, check=True: self.calls.append("docker stop")
                              or SimpleNamespace(returncode=0)),
            mock.patch.object(s3, "inspect", lambda name: {"Image": NEW_ID, "State": {"Running": True,
                                                                                       "Health": {"Status": "healthy"}}}),
        ]
        for patch in patches:
            patch.start()
            self.addCleanup(patch.stop)
        self.addCleanup(self.tmp.cleanup)

    def test_green_execute_order(self) -> None:
        self.assertEqual(bw.mode_execute(args(), self.ws), 0)
        self.assertEqual(self.calls, ["stop", "run candidate.compose.yaml /bin/sh -ec alembic upgrade head",
                                      "up candidate.compose.yaml"])
        report = json.loads(next((self.ws / "runs").glob("*/execute-report-*.json")).read_text(encoding="utf-8"))
        self.assertEqual((report["outcome"], report["revision_after"]), ("GREEN", "20261211_0046"))
        self.assertEqual(report["migrate_seconds"], 1.5)

    def test_a_migration_that_changed_nothing_brings_the_old_container_back(self) -> None:
        self.failing, self.migrate_commits = {"migrate"}, False
        self.assertEqual(bw.mode_execute(args(), self.ws), 3)
        self.assertEqual(self.calls[-2:], ["one-shots stopped", "up rollback.compose.yaml"])
        self.assertFalse(any("downgrade" in call for call in self.calls))

    def test_a_failure_after_the_migration_downgrades_then_brings_the_old_container_back(self) -> None:
        self.failing = {"candidate"}
        self.assertEqual(bw.mode_execute(args(), self.ws), 3)
        self.assertEqual(self.calls[-3:], ["stop", "run candidate.compose.yaml alembic downgrade 20261116_0039",
                                           "up rollback.compose.yaml"])
        self.assertEqual(self.schema, "20261116_0039")

    def test_a_downgrade_never_runs_over_operator_data(self) -> None:
        self.failing = {"candidate"}
        original = bw.operator_data
        with mock.patch.object(bw, "operator_data", lambda: {**original(), "channel_names": 2}):
            self.assertEqual(bw.mode_execute(args(), self.ws), 4)
        self.assertFalse(any("downgrade" in call for call in self.calls))

    def test_no_downgrade_while_the_candidate_cannot_be_stopped(self) -> None:
        """#2413 review: the schema is never changed under a running backend."""
        self.failing = {"candidate"}
        stops = []

        def stop():
            stops.append(1)
            self.calls.append("stop")
            if len(stops) > 1:
                raise bw.Stop("SERVICE_NOT_STOPPED")
        with mock.patch.object(bw, "stop_service", stop):
            self.assertEqual(bw.mode_execute(args(), self.ws), 4)
        self.assertFalse(any("downgrade" in call for call in self.calls))

    def test_an_unready_candidate_is_still_rolled_back(self) -> None:
        """#2413 review: readiness failing before the rollback only removes the continuity floor."""
        self.assertEqual(bw.mode_execute(args(), self.ws), 0)
        self.calls.clear()

        def unready():
            raise bw.Stop("API_NOT_READY 503")
        with mock.patch.object(s3, "sha256_file", lambda path: ""), mock.patch.object(s3, "readiness", unready), \
                mock.patch.object(s3, "last_persisted", lambda: None):
            self.assertEqual(bw.mode_rollback(args(), self.ws), 0)
        self.assertEqual(self.calls[-1], "up rollback.compose.yaml")

    def test_a_migration_still_running_blocks_every_recovery_step(self) -> None:
        """#2413 review: a timed-out migration container must be confirmed gone before the revision is read."""
        self.failing, self.migrate_commits = {"migrate"}, False

        def still_running():
            raise bw.Stop("ONE_SHOT_STILL_RUNNING ['nexolab-backend-window-x-migrate']")
        with mock.patch.object(bw, "stop_one_shots", still_running):
            self.assertEqual(bw.mode_execute(args(), self.ws), 4)
        self.assertNotIn("up rollback.compose.yaml", self.calls)

    def test_operator_data_before_the_upgrade_stops_everything(self) -> None:
        state_data = {**self.data, "meter_links": 1}
        with mock.patch.object(bw, "gather", lambda a: {"operator_data": state_data}):
            with self.assertRaisesRegex(bw.Stop, "OPERATOR_DATA_PRESENT_BEFORE_UPGRADE"):
                bw.mode_execute(args(), self.ws)
        self.assertEqual(self.calls, [])

    def test_explicit_rollback(self) -> None:
        self.assertEqual(bw.mode_execute(args(), self.ws), 0)
        self.calls.clear()
        with mock.patch.object(s3, "sha256_file", lambda path: ""):
            self.assertEqual(bw.mode_rollback(args(), self.ws), 0)
        self.assertEqual(self.calls, ["stop", "run candidate.compose.yaml alembic downgrade 20261116_0039",
                                      "up rollback.compose.yaml"])
        self.calls.clear()
        self.schema = "20261211_0046"
        original = bw.operator_data
        with mock.patch.object(s3, "sha256_file", lambda path: ""), \
                mock.patch.object(bw, "operator_data", lambda: {**original(), "dashboard_views": 1}):
            with self.assertRaisesRegex(bw.Stop, "ROLLBACK_REFUSED_OPERATOR_DATA"):
                bw.mode_rollback(args(), self.ws)
        self.assertEqual(self.calls, [])


class GuardTests(unittest.TestCase):
    def test_heads_are_read_only_from_alembic_head_records(self) -> None:
        """#2413 review: Compose progress («Container … Creating/Created») is never taken for a revision."""
        noisy = " Container nexolab-central-telemetry-service-run-1  Creating\n Container x  Created\n20261211_0046 (head)\n"
        with mock.patch.object(bw, "compose_run", lambda *a, **k: (0.1, noisy)):
            self.assertEqual(bw.heads(Path("/w/runs/R/c.yaml")), ["20261211_0046"])
        with mock.patch.object(bw, "compose_run", lambda *a, **k: (0.1, "Created\n")):
            with self.assertRaisesRegex(bw.Stop, "ALEMBIC_HEADS_NOT_FOUND"):
                bw.heads(Path("/w/runs/R/c.yaml"))

    def test_one_shot_output_excludes_compose_diagnostics(self) -> None:
        result = SimpleNamespace(returncode=0, stdout=b"20261211_0046 (head)\n", stderr=b" Container x  Created\n")
        with mock.patch.object(s3, "run", lambda *a, **k: result):
            _, output = bw.compose_run(Path("/w/runs/R/c.yaml"), "alembic", "heads", timeout=5, purpose="heads")
        self.assertEqual(output, "20261211_0046 (head)\n")

    def test_a_timed_out_one_shot_is_named_stopped_and_reported(self) -> None:
        argvs = []

        def run(argv, timeout=120, check=True):
            argvs.append(argv)
            if argv[:3] == ["docker", "compose", "--file"]:
                raise bw.subprocess.TimeoutExpired(argv, timeout)
            if argv[:2] == ["docker", "ps"]:
                names = b"" if any(a[:2] == ["docker", "stop"] for a in argvs) else b"nexolab-backend-window-r-migrate\n"
                return SimpleNamespace(returncode=0, stdout=names)
            return SimpleNamespace(returncode=0, stdout=b"")
        with mock.patch.object(s3, "run", run):
            with self.assertRaisesRegex(bw.Stop, "ONE_SHOT_TIMEOUT migrate"):
                bw.compose_run(Path("/w/runs/R/candidate.compose.yaml"), "alembic", "upgrade", "head", timeout=5,
                               purpose="migrate")
        compose = argvs[0]
        self.assertEqual(compose[compose.index("--name") + 1], "nexolab-backend-window-r-migrate")
        self.assertIn(["docker", "stop", "--time", "30", "nexolab-backend-window-r-migrate"], argvs)

    def test_stop_is_confirmed_by_inspect(self) -> None:
        running = {"State": {"Running": True}}
        with mock.patch.object(s3, "run", lambda *a, **k: SimpleNamespace(returncode=1)), \
                mock.patch.object(s3, "inspect", lambda name: running):
            with self.assertRaisesRegex(bw.Stop, "SERVICE_NOT_STOPPED"):
                bw.stop_service()
        with mock.patch.object(s3, "run", lambda *a, **k: SimpleNamespace(returncode=0)), \
                mock.patch.object(s3, "inspect", lambda name: {"State": {"Running": False}}):
            bw.stop_service()

    def test_never_as_root_and_only_on_the_site_node(self) -> None:
        with mock.patch.object(bw.os, "geteuid", return_value=0), mock.patch("builtins.print") as printed:
            self.assertEqual(bw.main(["plan", "--candidate-image", "x:1", "--candidate-image-id", NEW_ID,
                                      "--candidate-revision", NEW_COMMIT]), 2)
        self.assertIn("RUN_AS_OPERATOR_NONROOT", printed.call_args.args[0])

    def test_inputs_are_validated_before_any_docker_call(self) -> None:
        with mock.patch.object(s3, "identity_checks", lambda a: None), mock.patch("builtins.print") as printed, \
                mock.patch.object(s3, "run", side_effect=AssertionError("docker called")):
            self.assertEqual(bw.main(["plan", "--candidate-image", "x:1", "--candidate-image-id", "latest",
                                      "--candidate-revision", NEW_COMMIT]), 2)
        self.assertIn("CANDIDATE_IMAGE_ID_REQUIRED", printed.call_args.args[0])

    def test_the_tool_never_removes_volumes_or_other_services(self) -> None:
        source = TOOL.read_text(encoding="utf-8").split('"""', 2)[2]  # the code, not the module docstring
        # psql's own "-v ON_ERROR_STOP=1" is not a Docker volume flag; Docker volume removal never appears
        for forbidden in ('"down"', '"--volumes"', "prune", "--remove-orphans", '"volume", "rm"', '"rm", "-v"',
                          "device-agent"):
            self.assertFalse(forbidden in source, forbidden)
        self.assertIn('"--no-deps"', source)


if __name__ == "__main__":
    unittest.main()
