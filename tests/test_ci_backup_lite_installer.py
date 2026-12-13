"""#2376 Backup Lite owner installer: package checksums, DR-A identity, derived config, idempotency.

The host's ``/`` is a temporary directory and Docker, systemd and the interface list are fakes, so these tests
install nothing, enable nothing and touch no container. unittest style so the Core CI
``unittest discover -p 'test_ci_*.py'`` runs it too.
"""
from __future__ import annotations

import ast
import hashlib
import importlib.util
import json
import os
import shutil
import stat
import sys
import tempfile
import unittest
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
INSTALLER = ROOT / "docs/operations/backup-lite/install-backup-lite.py"
PACKAGE_FILES = ROOT / "docs/operations/backup-lite/package-files.txt"
DR_TEMPLATE = ROOT / "infrastructure/systemd/nexolab-dr-backup.example.json"
COMMIT = "d" * 40


def _load(name: str, path: Path):
    spec = importlib.util.spec_from_file_location(name, path)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    sys.modules[name] = module
    spec.loader.exec_module(module)
    return module


inst = _load("nexolab_backup_lite_installer", INSTALLER)
bl = _load("nexolab_backup_lite_installer_runner", ROOT / "scripts/nexolab-backup-lite.py")
ir = _load("nexolab_dr_isolated_restore_installer", ROOT / "scripts/nexolab-dr-isolated-restore.py")

# compose service -> (image reference, image id, container name) of the running production stack
RUNNING = {
    "telemetry-service": ("nexolab-telemetry-service:2026.12.1", "sha256:" + "1" * 64,
                          "nexolab-central-telemetry-service-1"),
    "postgres": ("postgres:16-alpine", "sha256:" + "2" * 64, "nexolab-central-postgres-1"),
    "minio": ("nexolab/object-storage:versitygw-v1.8.0", "sha256:" + "3" * 64, "nexolab-central-minio-1"),
    "mqtt": ("eclipse-mosquitto:2.0.22", "sha256:" + "4" * 64, "nexolab-central-mqtt-1"),
}
NOW = datetime(2026, 12, 13, 9, 0, tzinfo=timezone.utc)


def package_paths() -> list[str]:
    return [line for line in PACKAGE_FILES.read_text(encoding="utf-8").splitlines() if line and not line.startswith("#")]


def stage_package(directory: Path, commit: str = COMMIT) -> str:
    """What the agent stages for the owner (docs/operations/backup-lite.md, Package). Returns the SHA256SUMS hash."""
    directory.mkdir()
    for path in package_paths():
        shutil.copyfile(ROOT / path, directory / Path(path).name)
    (directory / "SOURCE_COMMIT").write_text(commit + "\n", encoding="ascii")
    lines = [f"{hashlib.sha256((directory / name).read_bytes()).hexdigest()}  {name}"
             for name in sorted(os.listdir(directory))]
    sums = ("\n".join(lines) + "\n").encode("ascii")
    (directory / "SHA256SUMS").write_bytes(sums)
    return hashlib.sha256(sums).hexdigest()


MQTT_CONFIG_SOURCE = "/var/lib/nexolab/version-management/catalog/recovery-test/deploy/compose/mosquitto.central.conf"


class FakeSystem:
    """Docker, systemd and ip as the running production host answers them. Unknown commands fail the test."""

    def __init__(self) -> None:
        self.calls: list[list[str]] = []
        self.containers = [
            {"id": f"{index:064x}", "name": "/" + name, "image_ref": ref, "image_id": image_id, "running": True,
             "project": "nexolab-central", "service": service}
            for index, (service, (ref, image_id, name)) in enumerate(RUNNING.items(), 1)
        ]
        # not one of the four services: ignored
        self.containers.append({"id": "f" * 64, "name": "/nexolab-central-dashboard-1", "image_ref": "dash:1",
                                "image_id": "sha256:" + "9" * 64, "running": True, "project": "nexolab-central",
                                "service": "dashboard"})
        self.tags = {ref: image_id for ref, image_id, _ in RUNNING.values()}
        self.missing_ids: set[str] = set()
        self.bucket_env = ["OBJECT_STORAGE_BUCKET=nexolab-equipment-images"]
        self.interfaces: list[dict] = [
            {"ifname": "lo", "addr_info": [{"family": "inet", "local": "127.0.0.1", "scope": "host"}]},
            {"ifname": "eth0", "addr_info": [
                {"family": "inet", "local": "192.168.10.20", "scope": "global", "dynamic": True},
                {"family": "inet6", "local": "2001:db8::20", "scope": "global"},
                {"family": "inet6", "local": "2001:db8::abcd", "scope": "global", "temporary": True},
                {"family": "inet6", "local": "fe80::1", "scope": "link"}]},
            {"ifname": "wlan0", "addr_info": [{"family": "inet", "local": "192.168.10.21", "scope": "global"}]},
            {"ifname": "docker0", "addr_info": [{"family": "inet", "local": "172.17.0.1", "scope": "global"}]},
            {"ifname": "br-0123456789ab", "addr_info": [{"family": "inet", "local": "172.18.0.1", "scope": "global"}]},
        ]
        self.ps_returncode = 0
        self.active = "inactive"
        self.verify_returncode = 0
        self.plan = {"event": "plan", "status": "PLAN_OK", "free_bytes": 64 * 1024**3, "keep_verified": 2}
        self.plan_returncode = 0
        # #2388: the central broker's config bind mount, as on the Pi (catalog release directory)
        self.mqtt_sources = [MQTT_CONFIG_SOURCE]
        # #2391: a production image size limit above the 1.5 MiB application default
        self.telemetry_env = ["EQUIPMENT_IMAGE_MAX_BYTES=8388608"]
        self.mqtt_image = {"entrypoint": ["docker-entrypoint.sh"], "cmd": ["/usr/sbin/mosquitto", "-c",
                                                                           "/mosquitto/config/mosquitto.conf"]}

    def __call__(self, argv: list[str], timeout: int):
        self.calls.append(list(argv))
        result = inst.Result
        if argv[:2] == ["docker", "ps"]:
            ids = [c["id"] for c in self.containers if c["running"] and c["project"] == "nexolab-central"]
            return result(self.ps_returncode, "\n".join(ids) + "\n", "" if not self.ps_returncode else "daemon down")
        if argv[:2] == ["docker", "inspect"]:
            template = argv[argv.index("--format") + 1]
            targets = argv[argv.index("--") + 1:]
            if template == inst.INSPECT_FORMAT:
                rows = [{k: c[k] for k in ("name", "image_ref", "image_id", "running", "project", "service")}
                        for c in self.containers if c["id"] in targets]
                return result(0, "".join(json.dumps(row) + "\n" for row in rows), "")
            if template == inst.BUCKET_FORMAT:
                return result(0, "".join(entry + "\n" for entry in self.bucket_env), "")
            for key in inst.TELEMETRY_SETTINGS:
                if template == inst.SETTING_FORMAT % key and targets == ["nexolab-central-telemetry-service-1"]:
                    return result(0, "".join(e + "\n" for e in self.telemetry_env if e.startswith(key + "=")), "")
            if template == inst.MQTT_CONFIG_FORMAT and targets == ["nexolab-central-mqtt-1"]:
                return result(0, "".join(json.dumps(source) + "\n" for source in self.mqtt_sources), "")
            if template == inst.MQTT_IMAGE_FORMAT and targets == ["nexolab-central-mqtt-1"]:
                return result(0, json.dumps(self.mqtt_image) + "\n", "")
        if argv[:3] == ["docker", "image", "inspect"]:
            reference = argv[-1]
            if reference in self.tags:
                return result(0, self.tags[reference] + "\n", "")
            # an image id names itself while the image is in the local store
            known = {image_id for _, image_id, _ in RUNNING.values()} - self.missing_ids
            if reference in known:
                return result(0, reference + "\n", "")
            return result(1, "", "No such image")
        if argv[:2] == ["ip", "-j"]:
            return result(0, json.dumps(self.interfaces), "")
        if argv[:2] == ["systemctl", "is-active"]:
            return result(0 if self.active == "active" else 3, self.active + "\n", "")
        if argv == ["systemctl", "daemon-reload"]:
            return result(0, "", "")
        if argv[:2] == ["systemd-analyze", "verify"]:
            return result(self.verify_returncode, "", "nexolab-backup-lite.service: bad setting" if
                          self.verify_returncode else "")
        if argv[0] == inst.PYTHON and argv[-1] == "--plan":
            return result(self.plan_returncode, json.dumps(self.plan) + "\n", "")
        raise AssertionError(f"unexpected host command: {argv}")


class Fixture(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        base = Path(self._tmp.name)
        self.base = base
        self.root = base / "root"
        lib = self.root / "usr/local/lib/nexolab-dr"
        lib.mkdir(parents=True)
        for name in inst.DR_A_TOOLS:  # DR-A (#1786) as installed from the same commit
            shutil.copyfile(ROOT / "scripts" / name, lib / name)
        self.units = self.root / "etc/systemd/system"
        self.units.mkdir(parents=True)
        shutil.copyfile(ROOT / "infrastructure/systemd/nexolab-dr-backup.service", self.units / inst.DR_UNIT)
        dropin = self.units / f"{inst.DR_UNIT}.d"
        dropin.mkdir()
        self.site_dropin = dropin / "10-site.conf"
        self.write_dropin("/etc/nexolab/dr-backup.json")
        self.etc = self.root / "etc/nexolab"
        self.etc.mkdir(parents=True)
        self.dr = json.loads(DR_TEMPLATE.read_text(encoding="utf-8"))
        self.write_dr(self.etc / "dr-backup.json")
        (self.etc / "dr-backup.key").write_bytes(b"k" * 32)
        self.mqtt_conf = self.root / MQTT_CONFIG_SOURCE.lstrip("/")
        self.mqtt_conf.parent.mkdir(parents=True)
        shutil.copyfile(ROOT / "infrastructure/compose/mosquitto.central.conf", self.mqtt_conf)  # the Pi's broker
        self.package = base / "package"
        self.sums = stage_package(self.package)
        self.system = FakeSystem()
        self.lines: list[str] = []
        self.chowns: list[tuple[int, int]] = []
        self.host = inst.Host(root=self.root, run=self.system, euid=lambda: 0,
                              chown=lambda _fd, uid, gid: self.chowns.append((uid, gid)),
                              hostname=lambda: "nexolab-edge-01", now=lambda: NOW, out=self.lines.append,
                              uid=os.getuid(), gid=os.getgid())

    def tearDown(self) -> None:
        self._tmp.cleanup()

    def write_dropin(self, config: str) -> None:
        self.site_dropin.write_text(
            "[Service]\nExecStart=\nExecStart=/usr/bin/python3 -I -B /usr/local/lib/nexolab-dr/"
            f"nexolab-dr-scheduled-backup.py --config {config}\n", encoding="utf-8")

    def write_dr(self, path: Path, **changes) -> None:
        path.write_text(json.dumps({**self.dr, **changes}), encoding="utf-8")

    def install(self, sums: str | None = None) -> int:
        self.lines.clear()
        return inst.install(self.package, sums or self.sums, self.host)

    def verdict(self) -> str:
        verdicts = [line for line in self.lines if line.startswith("BACKUP_LITE_")]
        self.assertEqual(len(verdicts), 1, self.lines)
        return verdicts[0]

    def snapshot(self) -> dict[str, tuple[bytes, int]]:
        return {str(p.relative_to(self.root)): (p.read_bytes(), stat.S_IMODE(p.lstat().st_mode))
                for p in sorted(self.root.rglob("*")) if p.is_file()}

    def config(self) -> dict:
        return json.loads((self.etc / "backup-lite.json").read_text(encoding="utf-8"))

    def assert_refused(self, code: str, before: dict) -> None:
        self.assertTrue(self.verdict().startswith(f"BACKUP_LITE_INSTALL_REFUSED {code}"), self.lines)
        self.assertEqual(self.snapshot(), before)
        self.assertIn("Nothing was enabled or started. No file was changed.", self.lines)
        self.assert_nothing_enabled_or_started()

    def assert_nothing_enabled_or_started(self) -> None:
        for argv in self.system.calls:
            with self.subTest(argv=argv[:4]):
                self.assertTrue(set(argv).isdisjoint({"enable", "start", "restart", "stop", "kill", "rm", "exec",
                                                      "run", "pull", "--now", "create", "unmask", "mask"}))
                self.assertFalse(any("timer" in part for part in argv if argv[0] == "systemctl"))
                if argv[0] == "systemctl":
                    self.assertIn(argv[1:], (["is-active", inst.SERVICE], ["daemon-reload"]))
                if argv[0] == "docker":
                    self.assertIn(argv[1], ("ps", "inspect", "image"))
                    if argv[1] == "image":
                        self.assertEqual(argv[2], "inspect")


class TelemetrySettingsTests(Fixture):
    """#2391: the restored API gets the production settings that change its answers."""

    def test_the_production_image_limit_is_derived(self) -> None:
        self.assertEqual(self.install(), inst.EXIT_OK, self.lines)
        self.assertIn("TELEMETRY_SETTINGS EQUIPMENT_IMAGE_MAX_BYTES=8388608", self.lines)
        self.assertEqual(self.config()["restore"]["telemetry_settings"], {"EQUIPMENT_IMAGE_MAX_BYTES": 8388608})

    def test_an_unset_limit_keeps_the_application_default(self) -> None:
        self.system.telemetry_env = []
        self.assertEqual(self.install(), inst.EXIT_OK, self.lines)
        self.assertIn("TELEMETRY_SETTINGS application defaults", self.lines)
        self.assertEqual(self.config()["restore"]["telemetry_settings"], {})

    def test_an_invalid_limit_refuses_and_changes_nothing(self) -> None:
        for env in (["EQUIPMENT_IMAGE_MAX_BYTES=big"], ["EQUIPMENT_IMAGE_MAX_BYTES=10"],
                    ["EQUIPMENT_IMAGE_MAX_BYTES=1024", "EQUIPMENT_IMAGE_MAX_BYTES=2048"]):
            with self.subTest(env=env):
                self.system.telemetry_env = env
                before = self.snapshot()
                self.assertEqual(self.install(), inst.EXIT_REFUSED, self.lines)
                self.assert_refused("TELEMETRY_SETTING_INVALID", before)

    def test_only_the_named_entry_is_read(self) -> None:
        for key in inst.TELEMETRY_SETTINGS:
            template = inst.SETTING_FORMAT % key
            self.assertEqual(template.count('"'), 4)  # the key literal and the split separator only
            self.assertIn(f'"{key}"', template)


class MqttBrokerTests(Fixture):
    """#2388: the broker mode comes from the running central broker's mounted config."""

    def test_the_pi_broker_is_persistence_only(self) -> None:
        self.assertEqual(self.install(), inst.EXIT_OK, self.lines)
        self.assertIn("MQTT_BROKER broker=persistence persistence_file=mosquitto.db", self.lines)
        self.assertEqual(self.config()["restore"]["mqtt"], {"broker": "persistence", "persistence_file": "mosquitto.db"})
        self.assertNotIn("CONFIRM-", json.dumps(self.config()))

    def test_the_dynamic_security_reference_broker_is_recognised(self) -> None:
        text = (ROOT / "infrastructure/mqtt/dynamic-security/mosquitto.conf").read_text(encoding="utf-8")
        self.assertEqual(inst.parse_mosquitto_config(text), {"broker": "dynamic-security"})

    def test_a_topology_the_restore_check_does_not_cover_refuses(self) -> None:
        pi = (ROOT / "infrastructure/compose/mosquitto.central.conf").read_text(encoding="utf-8")
        cases = {
            "persistence is off": pi.replace("persistence true", "persistence false"),
            "persistence_location": pi.replace("/mosquitto/data/", "/var/lib/mosquitto/"),
            "include_dir": pi + "include_dir /mosquitto/config/conf.d\n",
            "acl_file": pi + "acl_file /mosquitto/config/acl\n",
            "a plugin other than dynamic security": pi + "plugin /usr/lib/other_auth.so\n",
        }
        for reason, text in cases.items():
            with self.subTest(reason=reason):
                with self.assertRaisesRegex(inst.Refused, reason):
                    inst.parse_mosquitto_config(text)

    def test_the_image_baked_dynamic_security_broker_is_recognised(self) -> None:
        """compose.central-mqtt-security.yaml mounts no config: the NEXOLAB image bakes it in (#2388 review)."""
        dockerfile = (ROOT / "infrastructure/mqtt/dynamic-security/Dockerfile").read_text(encoding="utf-8")
        self.assertIn(f"ENTRYPOINT {json.dumps(inst.DYNSEC_IMAGE_ENTRYPOINT)}", dockerfile)
        self.assertIn(f"CMD {json.dumps(inst.DYNSEC_IMAGE_CMD)}", dockerfile)
        self.assertIn("COPY mosquitto.conf /mosquitto/config/mosquitto.conf", dockerfile)
        self.system.mqtt_sources = []
        self.system.mqtt_image = {"entrypoint": inst.DYNSEC_IMAGE_ENTRYPOINT, "cmd": inst.DYNSEC_IMAGE_CMD}
        self.assertEqual(self.install(), inst.EXIT_OK, self.lines)
        self.assertEqual(self.config()["restore"]["mqtt"], {"broker": "dynamic-security"})

    def test_no_single_config_mount_refuses_and_changes_nothing(self) -> None:
        for sources in ([], [MQTT_CONFIG_SOURCE, MQTT_CONFIG_SOURCE]):
            with self.subTest(sources=len(sources)):
                self.system.mqtt_sources = sources
                before = self.snapshot()
                self.assertEqual(self.install(), inst.EXIT_REFUSED, self.lines)
                self.assert_refused("MQTT_CONFIG_UNKNOWN", before)


class InstallTests(Fixture):
    def test_fresh_install_derives_the_config_and_enables_nothing(self) -> None:
        self.assertEqual(self.install(), inst.EXIT_OK, self.lines)
        verdict = self.verdict()
        self.assertTrue(verdict.startswith(f"BACKUP_LITE_INSTALLED_OK source_commit={COMMIT} "), verdict)
        self.assertIn("service=not-started timer=not-enabled", verdict)
        after = self.lines[self.lines.index(verdict):]
        self.assertIn(inst.NEXT_FIRST_RUN, after[1])
        self.assertIn("sudo systemctl start nexolab-backup-lite.service", after[1])
        self.assertIn("sudo systemctl enable --now nexolab-backup-lite.timer", after[-1])
        self.assertIn("separate owner decision", after[-1])
        for name, directory, mode in inst.INSTALL:
            target = self.root / directory.lstrip("/") / name
            with self.subTest(target=target.name):
                self.assertEqual(target.read_bytes(), (self.package / name).read_bytes())
                self.assertEqual(stat.S_IMODE(target.stat().st_mode), mode)
        self.assertFalse((self.units / "nexolab-backup-lite.service.d").exists())  # the drop-in stays an owner step
        self.assertFalse((self.root / "usr/local/lib/nexolab-dr/SOURCE_COMMIT").exists())  # DR-A's record untouched
        path = self.etc / "backup-lite.json"
        self.assertEqual(stat.S_IMODE(path.stat().st_mode), 0o600)
        self.assertNotIn("CONFIRM-", path.read_text(encoding="utf-8"))
        config = self.config()
        restore = config["restore"]
        # the running images by their immutable ids, never by tags that a bundle load can re-point
        self.assertEqual(restore["images"], {"telemetry": "sha256:" + "1" * 64, "postgres": "sha256:" + "2" * 64,
                                             "object_storage": "sha256:" + "3" * 64, "mqtt": "sha256:" + "4" * 64})
        self.assertEqual(restore["approved_image_ids"], ["sha256:" + c * 64 for c in "1234"])
        # this host's name and global addresses; container plumbing, loopback, link-local and privacy addresses left out
        self.assertEqual(restore["production_hosts"], ["nexolab-edge-01", "192.168.10.20", "192.168.10.21",
                                                       "2001:db8::20"])
        self.assertEqual(config["dr_config"], "/etc/nexolab/dr-backup.json")
        self.assertEqual(restore["postgres"], {"user": "nexolab", "database": "nexolab"})
        self.assertEqual(restore["object_storage"], {"bucket": "nexolab-equipment-images"})
        self.assertNotIn("local_auth", restore)  # no restore-check password
        self.assertNotIn("offdevice_copy", config)
        self.assertIn(COMMIT, config["_comment"])
        template = json.loads((self.package / inst.TEMPLATE).read_text(encoding="utf-8"))
        for key in ("backup_dir", "lock_file", "runtime_dir", "work_root", "metrics_file", "keep_verified",
                    "reserve_free_bytes", "step_timeouts_seconds"):
            self.assertEqual(config[key], template[key], key)
        self.assertEqual(self.chowns, [(self.host.uid, self.host.gid)] * (len(inst.INSTALL) + 1))
        self.assertIn(["systemctl", "daemon-reload"], self.system.calls)
        self.assertIn(["systemd-analyze", "verify", str(self.units / inst.SERVICE), str(self.units / inst.TIMER),
                       str(self.units / inst.REHEARSAL_SERVICE)],
                      self.system.calls)
        plan = [c for c in self.system.calls if c[-1] == "--plan"]
        self.assertEqual(plan, [[inst.PYTHON, "-I", "-B", str(self.root / "usr/local/lib/nexolab-dr" / inst.ORCHESTRATOR),
                                 "--config", str(self.etc / "backup-lite.json"), "--plan"]])
        self.assert_nothing_enabled_or_started()

    def test_rerun_with_identical_files_changes_nothing(self) -> None:
        self.assertEqual(self.install(), inst.EXIT_OK, self.lines)
        before = self.snapshot()
        self.system.calls.clear()
        self.chowns.clear()
        self.assertEqual(self.install(), inst.EXIT_OK, self.lines)
        self.assertEqual(self.snapshot(), before)
        self.assertIn("files_changed=0", self.verdict())
        self.assertEqual(sum(line.startswith("FILE_UNCHANGED ") for line in self.lines), len(inst.INSTALL))
        self.assertIn("CONFIG unchanged /etc/nexolab/backup-lite.json 0600 root:root", self.lines)
        self.assertNotIn(["systemctl", "daemon-reload"], self.system.calls)
        self.assertEqual(self.chowns, [])
        self.assertEqual(list(self.etc.glob("backup-lite.json.*.bak")), [])
        self.assert_nothing_enabled_or_started()

    def test_a_differing_config_is_backed_up_then_replaced_and_keeps_offdevice_copy(self) -> None:
        self.assertEqual(self.install(), inst.EXIT_OK, self.lines)
        path = self.etc / "backup-lite.json"
        edited = self.config()
        edited.update(keep_verified=5, offdevice_copy={"destination": "/media/nexolab-dr"})
        old = (json.dumps(edited, indent=2) + "\n").encode()
        path.write_bytes(old)
        self.assertEqual(self.install(), inst.EXIT_OK, self.lines)
        backup = self.etc / "backup-lite.json.20261213T090000Z.bak"
        self.assertEqual(backup.read_bytes(), old)
        self.assertEqual(stat.S_IMODE(backup.stat().st_mode), 0o600)
        config = self.config()
        self.assertEqual(config["keep_verified"], 2)  # derived/template values win
        self.assertEqual(config["offdevice_copy"], {"destination": "/media/nexolab-dr"})  # owner decision kept
        self.assertIn("KEPT offdevice_copy from the existing config", self.lines)
        self.assertIn("CONFIG replaced (previous config kept as /etc/nexolab/backup-lite.json.20261213T090000Z.bak) "
                      "/etc/nexolab/backup-lite.json 0600 root:root", self.lines)
        self.assertIn("files_changed=1", self.verdict())
        # a second differing edit in the same second gets its own backup, nothing is overwritten
        path.write_bytes(old)
        self.assertEqual(self.install(), inst.EXIT_OK, self.lines)
        self.assertEqual((self.etc / "backup-lite.json.20261213T090000Z-1.bak").read_bytes(), old)
        self.assertEqual(backup.read_bytes(), old)

    def test_an_updated_package_replaces_only_the_changed_files(self) -> None:
        self.assertEqual(self.install(), inst.EXIT_OK, self.lines)
        timer = self.package / inst.TIMER
        shutil.rmtree(self.package)
        self.sums = stage_package(self.package, "e" * 40)
        timer.chmod(0o644)
        timer.write_text(timer.read_text(encoding="utf-8") + "# changed\n", encoding="utf-8")
        lines = [f"{hashlib.sha256((self.package / n).read_bytes()).hexdigest()}  {n}"
                 for n in sorted(os.listdir(self.package)) if n != "SHA256SUMS"]
        sums = ("\n".join(lines) + "\n").encode()
        (self.package / "SHA256SUMS").write_bytes(sums)
        self.system.calls.clear()
        self.assertEqual(self.install(hashlib.sha256(sums).hexdigest()), inst.EXIT_OK, self.lines)
        self.assertIn(f"FILE_REPLACED {inst.UNIT_DIR}/{inst.TIMER} 0644 root:root", self.lines)
        self.assertEqual(sum(line.startswith("FILE_UNCHANGED ") for line in self.lines), len(inst.INSTALL) - 1)
        self.assertIn(["systemctl", "daemon-reload"], self.system.calls)
        self.assertIn("e" * 40, self.config()["_comment"])
        self.assert_nothing_enabled_or_started()


class RefusalTests(Fixture):
    def restage(self, mutate) -> str:
        shutil.rmtree(self.package)
        sums = stage_package(self.package)
        mutate(self.package)
        return sums

    def test_checksum_problems_refuse_before_any_change(self) -> None:
        before = self.snapshot()

        def tamper(directory: Path) -> None:
            (directory / "nexolab-dr-isolated-restore.py").write_bytes(b"print('tampered')\n")

        def extra(directory: Path) -> None:
            (directory / "extra.py").write_text("x = 1\n", encoding="utf-8")

        def missing(directory: Path) -> None:
            (directory / "nexolab-backup-lite.timer").unlink()

        def symlink(directory: Path) -> None:
            target = directory / "nexolab-backup-lite.service"
            copy = self.base / "elsewhere.service"
            shutil.copyfile(target, copy)
            target.unlink()
            target.symlink_to(copy)

        cases = {"CHECKSUM_MISMATCH nexolab-dr-isolated-restore.py": tamper, "PACKAGE_UNLISTED_FILE": extra,
                 "PACKAGE_FILE_MISSING nexolab-backup-lite.timer": missing, "PACKAGE_FILE_INVALID": symlink}
        for code, mutate in cases.items():
            with self.subTest(code=code):
                self.system.calls.clear()
                sums = self.restage(mutate)
                self.assertEqual(self.install(sums), inst.EXIT_REFUSED)
                self.assert_refused(code, before)
                self.assertEqual(self.system.calls, [])  # not even Docker is asked
        self.restage(lambda _d: None)
        for sums, code in (("0" * 64, "SUMS_MISMATCH"), ("not-a-hash", "SUMS_HASH_INVALID")):
            with self.subTest(code=code):
                self.assertEqual(self.install(sums), inst.EXIT_REFUSED)
                self.assert_refused(code, before)

    def test_a_dr_a_tool_difference_refuses_before_any_change(self) -> None:
        stream = self.root / "usr/local/lib/nexolab-dr/nexolab-dr-stream.py"
        stream.write_bytes(stream.read_bytes() + b"\n# edited on the host\n")
        before = self.snapshot()
        self.assertEqual(self.install(), inst.EXIT_REFUSED)
        self.assert_refused("DR_A_TOOL_DIFFERS /usr/local/lib/nexolab-dr/nexolab-dr-stream.py", before)
        self.assertEqual(self.system.calls, [])
        (self.root / "usr/local/lib/nexolab-dr/nexolab-volume-archive.py").unlink()
        stream.write_bytes((ROOT / "scripts/nexolab-dr-stream.py").read_bytes())
        before = self.snapshot()
        self.assertEqual(self.install(), inst.EXIT_REFUSED)
        self.assert_refused("DR_A_NOT_INSTALLED /usr/local/lib/nexolab-dr/nexolab-volume-archive.py", before)

    def test_missing_or_ambiguous_containers_and_values_refuse_before_any_change(self) -> None:
        before = self.snapshot()

        def drop_telemetry(system):
            system.containers = [c for c in system.containers if c["service"] != "telemetry-service"]

        def stop_mqtt(system):
            next(c for c in system.containers if c["service"] == "mqtt")["running"] = False

        def second_postgres(system):
            system.containers.append(dict(system.containers[1], id="e" * 64, name="/nexolab-central-postgres-2"))

        def no_address(system):
            system.interfaces = [i for i in system.interfaces if i["ifname"] in ("lo", "docker0")]

        def bad_bucket(system):
            system.bucket_env = ["OBJECT_STORAGE_BUCKET=Not A Bucket"]

        def running(system):
            system.active = "activating"

        def docker_down(system):
            system.ps_returncode = 1

        cases = {"CONTAINER_MISSING no running nexolab-central 'telemetry-service'": drop_telemetry,
                 "CONTAINER_MISSING no running nexolab-central 'mqtt'": stop_mqtt,
                 "CONTAINER_AMBIGUOUS 2 running 'postgres' containers": second_postgres,
                 "HOST_ADDRESS_MISSING": no_address,
                 "BUCKET_AMBIGUOUS": bad_bucket, "BACKUP_LITE_RUNNING": running, "DOCKER_UNAVAILABLE": docker_down}
        for code, mutate in cases.items():
            with self.subTest(code=code):
                self.system = FakeSystem()
                mutate(self.system)
                self.host.run = self.system
                self.assertEqual(self.install(), inst.EXIT_REFUSED)
                self.assert_refused(code, before)
                self.assertNotIn(["systemctl", "daemon-reload"], self.system.calls)

    def test_a_tag_moved_by_a_bundle_load_changes_nothing(self) -> None:
        """2026-12-13: `docker load` of the release bundle re-pointed postgres:16-alpine and eclipse-mosquitto:2.0.22;
        the install refused IMAGE_REFERENCE_MOVED. The running images are now named by their immutable ids."""
        self.system.tags["postgres:16-alpine"] = "sha256:" + "8" * 64
        self.system.tags["eclipse-mosquitto:2.0.22"] = "sha256:" + "9" * 64
        self.assertEqual(self.install(), inst.EXIT_OK)
        restore = self.config()["restore"]
        self.assertEqual((restore["images"]["postgres"], restore["images"]["mqtt"]),
                         ("sha256:" + "2" * 64, "sha256:" + "4" * 64))
        self.assertEqual(restore["approved_image_ids"], ["sha256:" + c * 64 for c in "1234"])

    def test_a_running_image_missing_from_the_store_refuses(self) -> None:
        before = self.snapshot()
        self.system.missing_ids = {"sha256:" + "2" * 64}
        self.assertEqual(self.install(), inst.EXIT_REFUSED)
        self.assert_refused("IMAGE_ID_UNAVAILABLE", before)

    def test_dr_config_problems_refuse_before_any_change(self) -> None:
        cases = {
            "DR_OUTPUT_DIR_MISMATCH": lambda: self.write_dr(self.etc / "dr-backup.json", output_dir="/srv/dr"),
            "DR_KEY_MISSING": lambda: (self.etc / "dr-backup.key").unlink(),
            "DR_CONFIG_MISSING /etc/nexolab/other.json": lambda: self.write_dropin("/etc/nexolab/other.json"),
            "DR_CONFIG_INVALID": lambda: self.write_dr(self.etc / "dr-backup.json", kind="something-else"),
            "POSTGRES_IDENT_MISSING": lambda: self.write_dr(self.etc / "dr-backup.json", stores=[]),
        }
        for code, mutate in cases.items():
            with self.subTest(code=code):
                self.write_dropin("/etc/nexolab/dr-backup.json")
                self.write_dr(self.etc / "dr-backup.json")
                (self.etc / "dr-backup.key").write_bytes(b"k" * 32)
                mutate()
                before = self.snapshot()
                self.assertEqual(self.install(), inst.EXIT_REFUSED)
                self.assert_refused(code, before)

    def test_runs_only_as_root(self) -> None:
        before = self.snapshot()
        self.host.euid = lambda: 1000
        self.assertEqual(self.install(), inst.EXIT_REFUSED)
        self.assert_refused("RUN_AS_ROOT", before)
        self.assertEqual(self.system.calls, [])

    def test_a_failed_verification_is_reported_and_nothing_is_enabled(self) -> None:
        self.system.verify_returncode = 1
        self.assertEqual(self.install(), inst.EXIT_REFUSED)
        self.assertTrue(self.verdict().startswith("BACKUP_LITE_INSTALL_REFUSED SYSTEMD_VERIFY_FAILED "
                                                  "nexolab-backup-lite.service: bad setting"), self.lines)
        self.assertTrue(self.lines[-1].startswith("Nothing was enabled or started. Changed before the refusal: "))
        self.assertFalse(any(c[-1] == "--plan" for c in self.system.calls))
        self.assert_nothing_enabled_or_started()
        self.system = FakeSystem()
        self.system.plan_returncode = 78
        self.system.plan = {"event": "plan", "status": "BLOCKED_CAPACITY", "reason": "capacity: free 1 < reserve"}
        self.host.run = self.system
        self.assertEqual(self.install(), inst.EXIT_REFUSED)
        self.assertEqual(self.verdict(), "BACKUP_LITE_INSTALL_REFUSED PLAN_BLOCKED capacity: free 1 < reserve")
        self.assert_nothing_enabled_or_started()


class DerivationTests(Fixture):
    def test_the_dr_config_path_comes_from_the_installed_dr_unit(self) -> None:
        self.write_dr(self.etc / "dr-site.json")
        self.write_dropin("/etc/nexolab/dr-site.json")
        self.assertEqual(self.install(), inst.EXIT_OK, self.lines)
        self.assertEqual(self.config()["dr_config"], "/etc/nexolab/dr-site.json")
        self.site_dropin.unlink()  # the source unit names /etc/nexolab/dr-backup.json
        self.assertEqual(inst.dr_config_path(self.host), "/etc/nexolab/dr-backup.json")
        (self.units / inst.DR_UNIT).unlink()  # DR-A unit not installed: the documented default
        self.assertEqual(inst.dr_config_path(self.host), inst.DEFAULT_DR_CONFIG)
        self.site_dropin.write_text("[Service]\nExecStart=\nExecStart=/usr/bin/python3 x.py --config a --config b\n",
                                    encoding="utf-8")
        with self.assertRaisesRegex(inst.Refused, "DR_CONFIG_AMBIGUOUS"):
            inst.dr_config_path(self.host)

    def test_the_derived_config_is_accepted_by_the_runner_and_the_restore_tool(self) -> None:
        self.assertEqual(self.install(), inst.EXIT_OK, self.lines)
        config = self.config()
        config["dr_config"] = str(self.etc / "dr-backup.json")  # the test's stand-in for /etc/nexolab
        path = self.base / "derived.json"
        path.write_text(json.dumps(config), encoding="utf-8")
        loaded = bl.load_config(path)
        self.assertNotIn("local_auth", loaded.restore)
        runner = bl.Runner(loaded, bl.Deps(token=lambda: "abc123"))
        restore = runner.restore_config("nexolab-dr-20261213T031500Z-abc123.nxs")
        restore_path = self.base / "restore.json"
        restore_path.write_text(json.dumps(restore), encoding="utf-8")
        parsed = ir.load_config(restore_path)
        self.assertTrue(parsed.local)
        self.assertEqual(parsed.local_auth, {"issuer": "urn:nexolab:local", "audience": "nexolab-api"})
        self.assertEqual(set(parsed.approved_image_ids), {"sha256:" + c * 64 for c in "1234"})
        self.assertIn("192.168.10.20", parsed.production_hosts)

    def test_the_bucket_is_read_from_the_one_environment_entry_or_defaults(self) -> None:
        self.system.bucket_env = ["OBJECT_STORAGE_BUCKET=site-images"]
        self.assertEqual(self.install(), inst.EXIT_OK, self.lines)
        self.assertEqual(self.config()["restore"]["object_storage"], {"bucket": "site-images"})
        self.system.bucket_env = []
        self.assertEqual(self.install(), inst.EXIT_OK, self.lines)
        self.assertEqual(self.config()["restore"]["object_storage"], {"bucket": "nexolab-equipment-images"})
        bucket_calls = [c for c in self.system.calls if inst.BUCKET_FORMAT in c]
        self.assertTrue(bucket_calls)
        self.assertTrue(all(c[-1] == "nexolab-central-telemetry-service-1" for c in bucket_calls))


class ContractTests(unittest.TestCase):
    def test_the_package_list_matches_what_the_installer_needs(self) -> None:
        names = {Path(path).name for path in package_paths()}
        self.assertEqual(names | {inst.SOURCE_COMMIT}, set(inst.REQUIRED))
        self.assertIn("docs/operations/backup-lite/install-backup-lite.py", package_paths())
        for name, directory, mode in inst.INSTALL:
            self.assertEqual(mode, 0o755 if name.endswith(".py") else 0o644, name)
            self.assertIn(directory, (inst.LIB_DIR, inst.UNIT_DIR))
        self.assertEqual({name for name, d, _ in inst.INSTALL if d == inst.UNIT_DIR},
                         {inst.SERVICE, inst.TIMER, inst.REHEARSAL_SERVICE})
        self.assertEqual(set(inst.DR_A_TOOLS) & {name for name, _, _ in inst.INSTALL}, set())
        restore_needs = {*bl.TOOLS.values(), *bl.RESTORE_SUPPORT_FILES} - set(inst.DR_A_TOOLS)
        self.assertLessEqual(restore_needs, {name for name, directory, _ in inst.INSTALL if directory == inst.LIB_DIR})

    def test_the_installer_uses_the_standard_library_only_and_reads_no_secret(self) -> None:
        tree = ast.parse(INSTALLER.read_text(encoding="utf-8"))
        modules = {alias.name.split(".")[0] for node in ast.walk(tree) if isinstance(node, ast.Import)
                   for alias in node.names}
        modules |= {node.module.split(".")[0] for node in ast.walk(tree)
                    if isinstance(node, ast.ImportFrom) and node.module and node.level == 0}
        self.assertLessEqual(modules - {"__future__"}, set(sys.stdlib_module_names))
        self.assertNotIn("Env", inst.INSPECT_FORMAT)
        self.assertEqual(inst.BUCKET_FORMAT.count('"'), 4)  # one key literal and the split separator only
        self.assertIn('"OBJECT_STORAGE_BUCKET"', inst.BUCKET_FORMAT)
        source = INSTALLER.read_text(encoding="utf-8")
        for forbidden in ("enable", "systemctl start", "docker exec", "docker run", "docker rm", "password_file"):
            self.assertNotIn(f'"{forbidden}"', source)

    def test_the_default_host_writes_root_owned_files_on_the_real_root(self) -> None:
        host = inst.Host()
        self.assertEqual((host.root, host.uid, host.gid), (Path("/"), 0, 0))
        self.assertIs(host.chown, os.fchown)
        self.assertEqual(host.path("/etc/nexolab/backup-lite.json"), Path("/etc/nexolab/backup-lite.json"))

    def test_the_sums_hash_is_a_required_argument(self) -> None:
        with self.assertRaises(SystemExit) as raised, open(os.devnull, "w") as sink:
            stderr, sys.stderr = sys.stderr, sink
            try:
                inst.main([])
            finally:
                sys.stderr = stderr
        self.assertEqual(raised.exception.code, 2)


if __name__ == "__main__":
    unittest.main()
