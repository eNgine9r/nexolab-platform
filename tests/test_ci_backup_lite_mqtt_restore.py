"""#2388: the isolated restore of the site's MQTT store, as the Raspberry Pi runs it.

The Pi's central broker (`nexolab-central-mqtt-1`) is `eclipse-mosquitto:2.0.22` with
`infrastructure/compose/mosquitto.central.conf`: anonymous, `persistence true`, no dynamic-security plugin. Its data
volume therefore holds `mosquitto.db` and no `dynamic-security.json`. The first real Backup Lite run crashed on
`FileNotFoundError: dynamic-security.json`. These tests run the real helper script against such a store.
"""
from __future__ import annotations

import importlib.util
import io
import json
import subprocess
import sys
import tarfile
import tempfile
import types
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def _load(name: str, filename: str):
    spec = importlib.util.spec_from_file_location(name, ROOT / "scripts" / filename)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    sys.modules[name] = module
    spec.loader.exec_module(module)
    return module


ir = _load("nexolab_dr_isolated_restore_2388", "nexolab-dr-isolated-restore.py")
MAGIC = bytes([0x00, 0xB5, 0x00]) + b"mosquitto db"
PI_DB = MAGIC + bytes(range(256)) * 4  # header + body, as Mosquitto 2.0 writes it
DYNSEC = json.dumps({"clients": [{"username": "edge", "roles": [{"rolename": "r"}]}],
                     "roles": [{"rolename": "r", "acls": []}], "groups": [], "defaultACLAccess": {}}).encode()


def run_helper(target: Path, op: dict) -> dict:
    """The real HELPER script, with its fixed /target replaced by a temporary directory."""
    code = ir.HELPER.replace('target = "/target"', f"target = {str(target)!r}")
    assert code != ir.HELPER
    done = subprocess.run([sys.executable, "-I", "-c", code, json.dumps(op)], capture_output=True, check=True,
                          timeout=60)
    return json.loads(done.stdout.decode("utf-8").strip().splitlines()[-1])


def store_tar(path: Path, files: dict[str, bytes]) -> None:
    with tarfile.open(path, "w") as archive:
        for name, data in files.items():
            info = tarfile.TarInfo(name)
            info.size = len(data)
            info.uid = info.gid = 1883
            archive.addfile(info, io.BytesIO(data))


class FakeDocker:
    def __init__(self, running: bool = True) -> None:
        self.running = running

    def json(self, *_args):
        return [{"State": {"Running": self.running, "ExitCode": 0 if self.running else 1}}]

    def __call__(self, *_args, check=True):
        text = b"mosquitto version 2.0.22 running\n" if self.running else b"Error: Unable to restore persistence\n"
        return types.SimpleNamespace(stdout=text, stderr=b"")


def fake_restore(tmp: Path, mqtt: dict, *, broker_running: bool = True):
    """Just enough of ``Restore`` for restore_mqtt(): extraction and the helper run on a real directory."""
    target = tmp / "volume"
    target.mkdir()
    fake = types.SimpleNamespace(
        config=types.SimpleNamespace(mqtt=mqtt, images={"mqtt": "eclipse-mosquitto:2.0.22"}, rehearsal=False),
        volumes={"mqtt-dynamic-security": "nx-dr-t-mqtt-data"}, containers={"mqtt": "nx-dr-t-mqtt"},
        checks=ir.Checks(), secrets_dir=tmp / "runtime-secrets", docker=FakeDocker(broker_running), runs=[])

    def extract_tar(_volume, src, plaintext):
        with tarfile.open(plaintext / src) as archive:
            archive.extractall(target, filter="data")
        return {"scheme": "none"}

    def wait(_description, probe, _timeout):
        if not probe():
            raise ir.RestoreFailed("timed out waiting for MQTT broker")
        return 0.1

    fake.extract_tar = extract_tar
    fake.helper = lambda _volume, op, *_rest: run_helper(target, op)
    fake._wait = wait
    fake._run_service = lambda name, image, args, command: fake.runs.append((name, image, list(args), list(command)))
    fake._config_file = types.MethodType(ir.Restore._config_file, fake)
    fake.restore_mqtt = types.MethodType(ir.Restore.restore_mqtt, fake)
    return fake


class MqttRestoreTests(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.tmp = Path(self._tmp.name)
        self.plaintext = self.tmp / "plaintext"
        (self.plaintext / "mqtt").mkdir(parents=True)
        self.entry = {"path": "mqtt/mosquitto-data.tar"}

    def tearDown(self) -> None:
        self._tmp.cleanup()

    def restore(self, files: dict[str, bytes], mqtt: dict, **kwargs):
        store_tar(self.plaintext / self.entry["path"], files)
        fake = fake_restore(self.tmp, mqtt, **kwargs)
        return fake, fake.restore_mqtt(self.plaintext, self.entry)

    def check(self, fake, name: str) -> dict:
        return next(item for item in fake.checks.items if item["name"] == name)

    def test_the_pi_store_restores_in_persistence_mode(self) -> None:
        fake, result = self.restore({"mosquitto.db": PI_DB}, {"broker": "persistence", "persistence_file": "mosquitto.db"})
        persisted = self.check(fake, "mqtt.persistence_restored")
        self.assertTrue(persisted["passed"], persisted)
        self.assertTrue(self.check(fake, "mqtt.broker_started")["passed"])
        self.assertNotIn("mqtt.dynamic_security_present", [item["name"] for item in fake.checks.items])
        self.assertEqual(result["broker"], "persistence")
        self.assertTrue(result["tree_equals_archive"])
        self.assertEqual(result["persistence"]["persistence_file_size"], len(PI_DB))
        # the broker starts on the restored data with the site's persistence settings, mounted read-only
        name, image, args, command = fake.runs[0]
        self.assertEqual((name, image, command), ("mqtt", "eclipse-mosquitto:2.0.22", []))
        conf = Path(args[args.index("-v", 2) + 1].split(":")[0])
        self.assertIn("nx-dr-t-mqtt-data:/mosquitto/data", args)
        self.assertIn(f"{conf}:/mosquitto/config/mosquitto.conf:ro", args)
        text = conf.read_text(encoding="utf-8")
        self.assertIn("persistence true\n", text)
        self.assertIn("persistence_location /mosquitto/data/\n", text)
        self.assertIn("persistence_file mosquitto.db\n", text)
        # no network listener and no authentication change: Mosquitto runs local-only inside its container
        keys = {line.split()[0] for line in text.splitlines() if line and not line.startswith("#")}
        self.assertTrue({"listener", "allow_anonymous", "password_file", "plugin"}.isdisjoint(keys), keys)
        self.assertEqual(conf.stat().st_mode & 0o777, 0o644)

    def test_a_store_that_does_not_match_the_persistence_broker_fails(self) -> None:
        cases = {
            "dynamic-security.json": {"mosquitto.db": PI_DB, "dynamic-security.json": DYNSEC},
            "persistence file is not in the archive": {"other.txt": b"x"},
            "no Mosquitto persistence header": {"mosquitto.db": b"not a mosquitto database"},
        }
        for reason, files in cases.items():
            with self.subTest(reason=reason):
                self.tearDown()
                self.setUp()
                fake, _ = self.restore(files, {"broker": "persistence", "persistence_file": "mosquitto.db"})
                persisted = self.check(fake, "mqtt.persistence_restored")
                self.assertFalse(persisted["passed"])
                self.assertTrue(any(reason in text for text in persisted["detail"]["reasons"]), persisted)
                # nothing is created to make the check pass
                self.assertFalse((self.tmp / "volume" / "dynamic-security.json").exists()
                                 and "dynamic-security.json" not in files)

    def test_a_broker_that_cannot_load_the_restored_file_fails(self) -> None:
        fake, _ = self.restore({"mosquitto.db": PI_DB}, {"broker": "persistence", "persistence_file": "mosquitto.db"},
                               broker_running=False)
        self.assertFalse(self.check(fake, "mqtt.broker_started")["passed"])

    def test_dynamic_security_mode_reports_a_missing_file_instead_of_crashing(self) -> None:
        fake, result = self.restore({"mosquitto.db": PI_DB}, {"broker": "dynamic-security"})
        present = self.check(fake, "mqtt.dynamic_security_present")
        self.assertFalse(present["passed"])
        self.assertEqual(present["detail"]["reason"], "dynamic-security.json is not in the archive")
        self.assertEqual(result["broker"], "dynamic-security")

    def test_dynamic_security_mode_still_verifies_a_dynamic_security_store(self) -> None:
        fake, _ = self.restore({"dynamic-security.json": DYNSEC, "mosquitto.db": PI_DB}, {"broker": "dynamic-security"})
        self.assertTrue(self.check(fake, "mqtt.dynamic_security_present")["passed"])
        name, _image, args, _command = fake.runs[0]
        self.assertEqual(args, ["-v", "nx-dr-t-mqtt-data:/mosquitto/data"])  # unchanged: the image's own config


class MqttConfigTests(unittest.TestCase):
    def test_the_broker_mode_is_explicit_and_validated(self) -> None:
        self.assertEqual(ir.parse_mqtt(None), {"broker": "dynamic-security"})
        self.assertEqual(ir.parse_mqtt({"broker": "persistence"}),
                         {"broker": "persistence", "persistence_file": "mosquitto.db"})
        self.assertEqual(ir.parse_mqtt({"broker": "persistence", "persistence_file": "broker.db"})["persistence_file"],
                         "broker.db")
        for raw in ({"broker": "anonymous"}, {"broker": "persistence", "extra": 1}, "persistence",
                    {"broker": "dynamic-security", "persistence_file": "mosquitto.db"},
                    {"broker": "persistence", "persistence_file": "../mosquitto.db"},
                    {"broker": "persistence", "persistence_file": "dynamic-security.json"}):
            with self.subTest(raw=raw):
                with self.assertRaises(ir.Refused):
                    ir.parse_mqtt(raw)

    def test_the_restore_config_names_no_listener(self) -> None:
        text = ir.mqtt_restore_config("mosquitto.db")
        directives = [line.split()[0] for line in text.splitlines() if line and not line.startswith("#")]
        self.assertEqual(directives, ["persistence", "persistence_location", "persistence_file", "log_dest"])

    def test_the_required_checks_follow_the_broker_mode(self) -> None:
        def checks_for(names):
            checks = ir.Checks()
            for name in names:
                if name in ir.LOCAL_NOT_APPLICABLE:
                    checks.not_applicable(name, "same host")
                else:
                    checks.add(name, True)
            return checks
        dynsec = list(ir.LOCAL_REQUIRED_CHECKS)
        persistence = ["mqtt.persistence_restored" if n == "mqtt.dynamic_security_present" else n for n in dynsec]
        self.assertEqual(ir.evaluate_status(checks_for(dynsec), mode="local"), ir.LOCAL_STATUS)
        self.assertEqual(ir.evaluate_status(checks_for(persistence), mode="local", mqtt_broker="persistence"),
                         ir.LOCAL_STATUS)
        # each mode requires its own MQTT check: the other one never substitutes for it
        self.assertEqual(ir.evaluate_status(checks_for(persistence), mode="local"), "FAIL")
        self.assertEqual(ir.evaluate_status(checks_for(dynsec), mode="local", mqtt_broker="persistence"), "FAIL")

    def test_a_receipt_is_re_evaluated_with_its_broker_mode(self) -> None:
        names = ["mqtt.persistence_restored" if n == "mqtt.dynamic_security_present" else n
                 for n in ir.LOCAL_REQUIRED_CHECKS]
        checks = ir.Checks()
        for name in names:
            if name in ir.LOCAL_NOT_APPLICABLE:
                checks.not_applicable(name, "same host")
            else:
                checks.add(name, True)
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "receipt.json"
            for broker, consistent in (("persistence", True), (None, False)):
                with self.subTest(broker=broker):
                    receipt = {"kind": ir.RECEIPT_KIND, "evidence_class": ir.LOCAL_EVIDENCE_CLASS,
                               "status": ir.LOCAL_STATUS, "checks": checks.items}
                    if broker:
                        receipt["mqtt_broker"] = broker
                    path.write_text(json.dumps(receipt), encoding="utf-8")
                    self.assertEqual(ir.verify_receipt_file(path)["status_consistent"], consistent)


class PiConfigurationTests(unittest.TestCase):
    def test_the_repository_central_broker_is_persistence_only(self) -> None:
        """The deployed central broker config is what makes the store persistence-only (#2388)."""
        text = (ROOT / "infrastructure" / "compose" / "mosquitto.central.conf").read_text(encoding="utf-8")
        directives = {line.split()[0]: line.split(None, 1)[1].strip() for line in text.splitlines()
                      if line.strip() and not line.lstrip().startswith("#")}
        self.assertEqual(directives.get("persistence"), "true")
        self.assertEqual(directives.get("persistence_location"), "/mosquitto/data/")
        self.assertNotIn("plugin", directives)
        self.assertNotIn("plugin_opt_config_file", directives)


if __name__ == "__main__":
    unittest.main()
