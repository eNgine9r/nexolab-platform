"""#2388: the MQTT store of the Raspberry Pi, captured and restored with real Docker.

Runs only with NEXOLAB_DOCKER_MQTT_TEST=1 (the backup-lite-mqtt-restore workflow); skipped elsewhere.

The source broker is the Pi's central broker: `eclipse-mosquitto:2.0.22` with the repository's
`infrastructure/compose/mosquitto.central.conf`, which is anonymous, persistence-only and has no dynamic-security
plugin. The test publishes a retained message and stops the broker, so Mosquitto writes `mosquitto.db`. It then
archives the volume with `nexolab-volume-archive.py`, as the capture does. The restore check's own steps follow:
- the helper extracts the archive into a new volume and inspects it;
- the broker starts on the restored data with the generated restore config.
The restored broker must serve the retained message. A corrupt persistence file must never pass.
"""
from __future__ import annotations

import importlib.util
import json
import os
import secrets
import shutil
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
MOSQUITTO = "eclipse-mosquitto:2.0.22"  # the image of nexolab-central-mqtt-1 on the Pi
PYTHON = "python:3.13-slim"  # stands in for the telemetry image that runs the restore helper
TOPIC, PAYLOAD = "nexolab/ci/retained-2388", "restored-2388"


def _load(name: str, filename: str):
    spec = importlib.util.spec_from_file_location(name, ROOT / "scripts" / filename)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    sys.modules[name] = module
    spec.loader.exec_module(module)
    return module


ir = _load("nexolab_dr_isolated_restore_2388_docker", "nexolab-dr-isolated-restore.py")


def docker(*args: str, check: bool = True, timeout: int = 300) -> subprocess.CompletedProcess:
    return subprocess.run(["docker", *args], capture_output=True, text=True, check=check, timeout=timeout)


@unittest.skipUnless(os.environ.get("NEXOLAB_DOCKER_MQTT_TEST") == "1" and shutil.which("docker"),
                     "real-Docker MQTT restore test (set NEXOLAB_DOCKER_MQTT_TEST=1)")
class PiMqttStoreRestoreTests(unittest.TestCase):
    def setUp(self) -> None:
        self.prefix = f"nx-dr-ci-mqtt-{secrets.token_hex(4)}"
        self.containers: list[str] = []
        self.volumes: list[str] = []
        self._tmp = tempfile.TemporaryDirectory()
        self.work = Path(self._tmp.name)
        os.chmod(self.work, 0o755)
        docker("pull", "--quiet", MOSQUITTO)
        docker("pull", "--quiet", PYTHON)

    def tearDown(self) -> None:
        for name in self.containers:
            docker("rm", "-f", name, check=False)
        for name in self.volumes:
            docker("volume", "rm", "-f", name, check=False)
        # files written by root in the containers
        docker("run", "--rm", "-v", f"{self.work}:/w", PYTHON, "sh", "-c", "rm -rf /w/*", check=False)
        self._tmp.cleanup()

    def volume(self, suffix: str) -> str:
        name = f"{self.prefix}-{suffix}"
        docker("volume", "create", name)
        self.volumes.append(name)
        return name

    def broker(self, suffix: str, volume: str, config: Path) -> str:
        name = f"{self.prefix}-{suffix}"
        self.containers.append(name)
        docker("run", "-d", "--name", name, "--network", "none", "--security-opt", "no-new-privileges:true",
               "-v", f"{volume}:/mosquitto/data", "-v", f"{config}:/mosquitto/config/mosquitto.conf:ro", MOSQUITTO)
        return name

    def wait_running(self, name: str, timeout: float = 60) -> bool:
        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline:
            state = json.loads(docker("inspect", name).stdout)[0]["State"]
            logs = docker("logs", name, check=False)
            if state.get("Running") and " running" in logs.stdout + logs.stderr:
                return True
            if not state.get("Running") and state.get("Status") == "exited":
                return False
            time.sleep(1)
        return False

    def helper(self, volume: str, op: dict) -> dict:
        """The restore tool's HELPER, as Restore.helper() runs it: /target, /restore and the archive script."""
        done = docker("run", "--rm", "--network", "none", "-v", f"{volume}:/target", "-v", f"{self.work}:/restore:ro",
                      "-v", f"{ROOT / 'scripts'}:/opt/nexolab/scripts:ro", "--entrypoint", "python", PYTHON,
                      "-c", ir.HELPER, json.dumps(op))
        return json.loads(done.stdout.strip().splitlines()[-1])

    def capture(self) -> Path:
        """The Pi's broker with a retained message, stopped (persistence saved), archived like the capture."""
        source = self.volume("source")
        broker = self.broker("source", source, ROOT / "infrastructure" / "compose" / "mosquitto.central.conf")
        self.assertTrue(self.wait_running(broker), docker("logs", broker, check=False).stdout)
        docker("exec", broker, "mosquitto_pub", "-h", "127.0.0.1", "-t", TOPIC, "-m", PAYLOAD, "-r", "-q", "1")
        docker("stop", "-t", "20", broker)
        archive = self.work / "mosquitto-data.tar"
        docker("run", "--rm", "--network", "none", "-v", f"{source}:/source:ro", "-v", f"{self.work}:/out",
               "-v", f"{ROOT / 'scripts'}:/scripts:ro", "--entrypoint", "sh", PYTHON, "-c",
               "python /scripts/nexolab-volume-archive.py create --source /source --output /out/mosquitto-data.tar"
               " && chmod 0644 /out/mosquitto-data.tar")
        self.assertTrue(archive.is_file())
        return archive

    def restore_config(self) -> Path:
        path = self.work / "restore-mosquitto.conf"
        path.write_text(ir.mqtt_restore_config("mosquitto.db"), encoding="utf-8")
        path.chmod(0o644)
        return path

    def test_the_pi_store_restores_and_serves_its_retained_message(self) -> None:
        archive = self.capture()
        expected = ir.tar_listing(archive)
        self.assertIn("mosquitto.db", expected)
        self.assertNotIn("dynamic-security.json", expected)
        restored = self.volume("restored")
        self.helper(restored, {"op": "extract_tar", "src": archive.name})
        tree = self.helper(restored, {"op": "tree"})
        self.assertEqual({path: (size, digest) for path, size, digest in tree["files"]}, expected)
        state = self.helper(restored, {"op": "mqtt_persistence", "file": "mosquitto.db"})
        self.assertEqual((state["persistence_file_present"], state["persistence_header_valid"],
                          state["dynamic_security_present"]), (True, True, False), state)
        # the restore check's broker: the restored data, the generated config, no network
        broker = self.broker("restored", restored, self.restore_config())
        self.assertTrue(self.wait_running(broker), docker("logs", broker, check=False).stdout)
        received = docker("exec", broker, "mosquitto_sub", "-h", "127.0.0.1", "-t", TOPIC, "-C", "1", "-W", "10")
        self.assertEqual(received.stdout.strip(), PAYLOAD)
        # the dynamic-security helper reports the absent file instead of crashing (the first Pi run's failure)
        self.assertEqual(self.helper(restored, {"op": "dynsec"})["present"], False)

    def test_a_corrupt_persistence_file_never_passes(self) -> None:
        archive = self.capture()
        corrupt = self.volume("corrupt")
        self.helper(corrupt, {"op": "extract_tar", "src": archive.name})
        docker("run", "--rm", "--network", "none", "-v", f"{corrupt}:/target", "--entrypoint", "python", PYTHON, "-c",
               "f = open('/target/mosquitto.db', 'r+b'); f.write(b'corrupted-by-ci'); f.close()")
        state = self.helper(corrupt, {"op": "mqtt_persistence", "file": "mosquitto.db"})
        self.assertFalse(state["persistence_header_valid"], state)
        broker = self.broker("corrupt", corrupt, self.restore_config())
        running = self.wait_running(broker, timeout=20)
        logs = docker("logs", broker, check=False)
        print(f"corrupt persistence file: broker running={running}; log tail: "
              f"{(logs.stdout + logs.stderr).strip().splitlines()[-3:]}")
        # mqtt.persistence_restored fails on the header whatever the broker does
        self.assertFalse(running and state["persistence_header_valid"])


if __name__ == "__main__":
    unittest.main()
