"""#2481. Simulated release tests. Never start Docker or touch a site database."""
from __future__ import annotations

import copy
import importlib.util
import io
import json
import os
import tempfile
import unittest
from contextlib import redirect_stdout
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock, patch

OPS = Path(__file__).resolve().parents[1] / "docs/operations"
SPEC = importlib.util.spec_from_file_location("door_release", OPS / "doors-0039/release_doors.py")
release = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(release)
REV = "c" * 40
TAG = f"nexolab/telemetry-service:doors-0039-{REV[:12]}-arm64"
IMAGE = "sha256:" + "b" * 64
SERVICE = "telemetry-service"
CONTAINER = "nexolab-central-telemetry-service-1"


def images():
    base = {"Id": release.BASE_ID, "Config": {
        "Cmd": ["uvicorn", "app.application:app"], "User": "nexolab", "WorkingDir": "/app",
        "Labels": {release.REVISION: release.BASE_REV}, "ExposedPorts": {"8082/tcp": {}},
    }}
    candidate = copy.deepcopy(base)
    candidate["Id"] = IMAGE
    candidate["Config"]["Labels"][release.REVISION] = REV
    return {release.BASE_TAG: base, TAG: candidate}


def runtime():
    config = copy.deepcopy(images()[release.BASE_TAG]["Config"])
    config["Labels"].update({"com.docker.compose.project": "nexolab-central", "com.docker.compose.service": SERVICE})
    config.update(Image=release.BASE_TAG, Env=["AUTH_MODE=jwt", "AUTH_LOCAL_ENABLED=true", "TEST_DATA=fake-private"],
                  Healthcheck={"Test": ["CMD", "probe"]})
    return {
        "Id": "d" * 64, "Image": release.BASE_ID, "Name": "/" + CONTAINER,
        "State": {"Running": True, "Health": {"Status": "healthy"}}, "Config": config,
        "HostConfig": {"NetworkMode": "local", "RestartPolicy": {"Name": "unless-stopped"},
                       "PortBindings": {"8082/tcp": [{"HostIp": "127.0.0.1", "HostPort": "8082"}]}},
        "NetworkSettings": {"Networks": {"local": {"Aliases": [SERVICE]}}},
        "Mounts": [{"Type": "volume", "Name": "spool", "Destination": "/app/data", "RW": True}],
    }


class ReleaseTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        for source in (OPS / "backend-window/nexolab-backend-window.py", OPS / "network/wp2c-stage3-backend.py"):
            (self.root / source.name).write_bytes(source.read_bytes())
        self.bw = release.load_tools(self.root)
        self.s3 = self.bw.s3
        self.live, self.images = runtime(), images()
        self.actions = []
        self.failing = set()
        self.verify_overlay = Mock()
        self.args = release.parse_args(["plan", "--tools", str(self.root), "--candidate-revision", REV,
                                        "--candidate-image", TAG, "--candidate-image-id", IMAGE])
        self.args.workspace = str(self.root / "workspace")
        self.s3.DEFAULT_LOCK = str(self.root / "lock")
        self.s3.identity_checks = Mock()
        self.s3.disk_check = Mock()
        self.s3.inspect = self.inspect
        self.s3.http_get = self.route
        self.s3.image_inspect = self.images.__getitem__
        self.s3.compose_config = self.config
        self.s3.readiness = Mock(return_value={"status": "ready", "last_persisted_at": "2026-12-15T12:00:00Z"})
        self.s3.continuity = Mock(side_effect=self.continuity)
        self.s3.verify_service = self.verify
        self.s3.run = self.command
        self.bw.one_shots = Mock(return_value=[])
        self.bw.revision = Mock(return_value=release.SCHEMA)
        self.bw.psql = Mock(return_value="0|0")
        self.bw.mode_execute = Mock(side_effect=AssertionError("must not invoke general release"))
        self.bw.mode_rollback = Mock(side_effect=AssertionError("must not invoke schema rollback"))
        self.bw.compose_run = Mock(side_effect=AssertionError("no one-shots"))
        self.stdout = io.StringIO()
        for ctx in (patch.object(release.pwd, "getpwuid", return_value=SimpleNamespace(pw_name="nexolab")),
                    patch.dict(os.environ, {"DOCKER_HOST": ""}), redirect_stdout(self.stdout)):
            ctx.__enter__()
            self.addCleanup(ctx.__exit__, None, None, None)

    def tearDown(self):
        self.bw.mode_execute.assert_not_called()
        self.bw.mode_rollback.assert_not_called()
        self.bw.compose_run.assert_not_called()
        self.assertNotIn("fake-private", self.stdout.getvalue())

    def inspect(self, name):
        if name == CONTAINER:
            return self.live
        self.assertIn(name, self.s3.DEFAULT_UNTOUCHED)
        return {"Id": name, "Image": "other", "State": {"Running": True}}

    def route(self, request):
        self.assertEqual(request.get_header("X-organization-id"), "00000000-0000-0000-0000-000000000001")
        url = request.full_url
        self.assertEqual(url, "http://127.0.0.1:8082/api/v1/sessions/00000000-0000-4000-8000-000000000000/door-program")
        if self.live["Image"] == IMAGE:
            return (200 if "anonymous" in self.failing else 401), b""
        return 404, b""

    def config(self, path, spec):
        self.assertEqual(path.stat().st_mode & 0o777, 0o600)
        self.assertEqual(spec, self.bw.SPEC)
        image = TAG if path.name == "candidate.compose.yaml" else release.BASE_TAG
        self.assertIn(image, path.read_text())
        return {"services": {SERVICE: {
            "image": image, "environment": self.s3.env_map(self.live["Config"]["Env"]),
            "ports": [{"target": 8082, "host_ip": "127.0.0.1", "published": 8082}],
            "volumes": [{"type": "volume", "source": "spool", "target": "/app/data"}],
            "networks": {"local": {}}, "restart": "unless-stopped",
            "healthcheck": {"test": self.live["Config"]["Healthcheck"]["Test"]},
        }}, "networks": {"local": {"external": True}}, "volumes": {"spool": {"external": True}}}

    def continuity(self, args, floor):
        from datetime import timedelta
        if self.live["Image"] == IMAGE and "continuity" in self.failing:
            raise self.s3.Stop("STALE")
        return (floor + timedelta(seconds=10)).isoformat()

    def command(self, argv, **kwargs):
        if argv[:3] == ["docker", "context", "inspect"]:
            return SimpleNamespace(stdout=b"unix:///var/run/docker.sock")
        if argv == ["docker", "ps", "--format", "{{.Names}}"]:
            return SimpleNamespace(stdout="\n".join(self.s3.DEFAULT_UNTOUCHED).encode())
        self.assertEqual(argv[:3], ["docker", "compose", "--file"])
        self.assertEqual(argv[4:], ["--project-name", "nexolab-central", "up", "--no-deps", "--no-build",
                                    "--pull", "never", "--force-recreate", "--detach", SERVICE])
        name = Path(argv[3]).name
        self.assertIn(name, ("candidate.compose.yaml", "rollback.compose.yaml"))
        tag = TAG if name == "candidate.compose.yaml" else release.BASE_TAG
        self.actions.append(tag)
        self.live["Image"] = self.images[tag]["Id"]
        self.live["Config"]["Image"] = tag
        self.live["Config"]["Labels"][release.REVISION] = self.images[tag]["Config"]["Labels"][release.REVISION]
        if tag in self.failing:
            raise self.s3.Stop("UNHEALTHY fake-private")

    def verify(self, spec, expected, args, ctx, *, candidate):
        self.assertEqual(self.s3.effective(self.live), expected)
        return self.live

    def invoke(self, mode):
        self.args.mode = mode
        return release.Release(self.args, self.bw, self.verify_overlay).run()

    def test_plan_proves_exact_delta_without_switch(self):
        self.assertEqual(self.invoke("plan"), 0)
        self.verify_overlay.assert_called_once_with(self.images[release.BASE_TAG], self.images[TAG], REV)
        self.assertEqual(self.actions, [])
        self.assertFalse(Path(self.args.workspace).exists())

    def test_execute_and_explicit_rollback_check_fidelity_and_fresh_ingestion(self):
        initial = copy.deepcopy(self.live)
        self.assertEqual(self.invoke("execute"), 0)
        self.assertEqual(self.live["Image"], IMAGE)
        self.assertEqual(self.s3.continuity.call_count, 3)
        self.assertEqual(self.invoke("rollback"), 0)
        self.assertEqual(self.actions, [TAG, release.BASE_TAG])
        self.assertEqual(self.live, initial)
        self.assertEqual(self.s3.continuity.call_count, 5)
        with self.assertRaisesRegex(ValueError, "WRONG_LIVE_IMAGE"):
            self.invoke("rollback")

    def test_wrong_image_or_service_or_schema_or_user_or_lock_stops_before_change(self):
        with patch.dict(self.live, Image=IMAGE), self.assertRaisesRegex(ValueError, "WRONG_LIVE_IMAGE"):
            self.invoke("execute")
        with patch.dict(self.live, Name="/wrong"), self.assertRaisesRegex(ValueError, "WRONG_SERVICE"):
            self.invoke("execute")
        for tag in (TAG, release.BASE_TAG):
            with patch.dict(self.images[tag], Id="changed"), self.assertRaisesRegex(ValueError, "IMAGE_ID_MISMATCH"):
                self.invoke("execute")
        with patch.dict(self.live["Config"], Cmd=["other"]), self.assertRaisesRegex(ValueError, "STARTUP_OVERRIDE"):
            self.invoke("execute")
        with patch.dict(self.live["Config"], Env=[]), self.assertRaisesRegex(ValueError, "LOCAL_AUTH_REQUIRED"):
            self.invoke("execute")
        with patch.object(self.bw, "revision", return_value="0046"), self.assertRaisesRegex(ValueError, "SCHEMA_CHANGED"):
            self.invoke("execute")
        with patch.dict(os.environ, DOCKER_HOST="other"), self.assertRaisesRegex(ValueError, "DOCKER_OVERRIDE"):
            self.invoke("execute")
        with patch.object(release.pwd, "getpwuid", return_value=SimpleNamespace(pw_name="other")), \
                self.assertRaisesRegex(ValueError, "WRONG_OPERATOR"):
            self.invoke("execute")
        lock = self.s3.hold_lock(Path(self.s3.DEFAULT_LOCK))
        try:
            with self.assertRaisesRegex(self.s3.Stop, "ACTIVE_DEPLOYMENT_LOCK"):
                self.invoke("execute")
        finally:
            os.close(lock)
        self.assertEqual(self.actions, [])

    def test_running_paused_or_colliding_session_before_switch(self):
        for response in ("0|1", "1|0", ""):
            self.bw.psql.side_effect = ["0|0", response]
            with self.assertRaisesRegex(ValueError, "RUNNING_TEST_OR_RESERVED_METADATA"):
                self.invoke("execute")
        self.assertEqual(self.actions, [])
        for call in self.bw.psql.call_args_list:
            sql = call.args[0]
            self.assertTrue(sql.strip().startswith("SELECT count(*) FILTER (WHERE state IN ('running', 'paused') AND"))
            self.assertIn("metadata_payload::jsonb ? 'iso23953_door_program'", sql)
            self.assertIn("session_events e", sql)
            self.assertIn("telemetry_session_contexts c", sql)
            self.assertIn("session_channel_bindings b JOIN telemetry_samples t", sql)
            self.assertEqual(sql.count(";"), 1)

    def test_rejects_changed_tools_overlay_and_extra_runtime_settings(self):
        path = self.root / "wp2c-stage3-backend.py"
        path.write_text("raise AssertionError()")
        with self.assertRaisesRegex(ValueError, "TOOL_CHECKSUM"):
            release.load_tools(self.root)
        self.verify_overlay.side_effect = ValueError("BAD_LAYER")
        with self.assertRaisesRegex(ValueError, "BAD_LAYER"):
            self.invoke("execute")
        self.verify_overlay.side_effect = None
        self.images[TAG]["Config"]["Env"] = ["UNEXPECTED_FIELD=1"]
        with self.assertRaisesRegex(ValueError, "UNEXPECTED_RUNTIME_DELTA"):
            self.invoke("execute")
        self.assertEqual(self.actions, [])

    def test_bad_candidate_and_stalled_ingestion_trigger_verified_rollback(self):
        for failure in (TAG, "continuity", "anonymous"):
            self.failing = {failure}
            self.actions.clear()
            self.assertEqual(self.invoke("execute"), 3)
            self.assertEqual(self.actions, [TAG, release.BASE_TAG])
            self.assertEqual(self.live["Image"], release.BASE_ID)

    def test_failure_of_both_images_is_a_hard_blocker(self):
        self.failing = {TAG, release.BASE_TAG}
        self.assertEqual(self.invoke("execute"), 4)
        self.assertIn("HARD_BLOCKER_ROLLBACK_UNVERIFIED", self.stdout.getvalue())

    def test_drift_and_tampered_rollback_are_refused(self):
        self.assertEqual(self.invoke("execute"), 0)
        with patch.dict(self.live["Config"], Env=["CHANGED=true"]), self.assertRaisesRegex(ValueError, "CANDIDATE_DRIFT"):
            self.invoke("rollback")
        ws = Path(self.args.workspace)
        directory = ws / json.loads((ws / "latest.json").read_text())["name"]
        (directory / "rollback.compose.yaml").write_text("changed")
        self.assertEqual(self.invoke("rollback"), 4)
        self.assertEqual(self.actions, [TAG])
