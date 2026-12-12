"""#1428 external capture: the DR bundle on a dedicated USB SSD, never silently on the root SSD."""

from __future__ import annotations

import configparser
import importlib.util
import json
import re
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DROP_IN = ROOT / "docs/operations/dr-external-capture/20-external-capture.conf"
RUNBOOK = ROOT / "docs/operations/dr-1428-external-capture.md"
CHECKLIST = ROOT / "docs/operations/dr-1428-owner-checklist.md"
UNIT = ROOT / "infrastructure/systemd/nexolab-dr-backup.service"
CONFIG = ROOT / "infrastructure/systemd/nexolab-dr-backup.example.json"
BROKER = ROOT / "docs/operations/operator-broker/nexolab-operator-broker.py"


def load_broker():
    spec = importlib.util.spec_from_file_location("nexolab_operator_broker_dr", BROKER)
    module = importlib.util.module_from_spec(spec)
    assert spec.loader is not None
    sys.modules[spec.name] = module  # dataclasses resolve their module
    spec.loader.exec_module(module)
    return module


class ExternalCaptureContractTests(unittest.TestCase):
    def test_drop_in_requires_and_asserts_the_backup_mount(self) -> None:
        parser = configparser.ConfigParser(strict=True, interpolation=None)
        parser.optionxform = str  # keep systemd key case
        parser.read_string(DROP_IN.read_text(encoding="utf-8"))
        self.assertEqual(parser.sections(), ["Unit"])
        self.assertEqual(dict(parser["Unit"]), {
            "RequiresMountsFor": "/var/backups/nexolab/dr",
            "AssertPathIsMountPoint": "/var/backups/nexolab/dr",
        })

    def test_the_mount_is_the_directory_the_tool_writes_and_the_broker_reads(self) -> None:
        output_dir = json.loads(CONFIG.read_text(encoding="utf-8"))["output_dir"]
        self.assertEqual(output_dir, "/var/backups/nexolab/dr")
        unit = UNIT.read_text(encoding="utf-8")
        self.assertRegex(unit, r"(?m)^ReadWritePaths=.*/var/backups/nexolab/dr(\s|$)")
        broker = load_broker()
        self.assertEqual(str(broker.DR_DIR), output_dir)
        self.assertEqual(broker.DR_BUNDLE_CAP, json.loads(CONFIG.read_text(encoding="utf-8"))["max_backup_bytes"])
        self.assertEqual(broker.DR_RESERVE, 20 * 1024**3)

    def test_runbook_keeps_the_pi_bootable_and_the_root_ssd_out_of_reach(self) -> None:
        text = RUNBOOK.read_text(encoding="utf-8")
        fstab = re.search(r"/var/backups/nexolab/dr ext4 (\S+) 0 2", text)
        self.assertIsNotNone(fstab)
        options = set(fstab.group(1).split(","))
        self.assertLessEqual({"nodev", "nosuid", "noexec", "nofail"}, options)
        self.assertTrue(any(option.startswith("x-systemd.device-timeout=") for option in options))
        self.assertIn("the new disk is NOT sda", text)
        self.assertIn("20-external-capture.conf", text)
        self.assertIn("--plan", text)
        self.assertIn("--op backup.start", text)
        # the restore gate and the custody rules are not relaxed
        self.assertIn("#1428 passes only after D", text)
        self.assertIn("different physical disk", text)
        self.assertIn("The key never goes on E or A", text)

    def test_runbook_never_deletes_backups_or_lowers_the_reserve(self) -> None:
        text = RUNBOOK.read_text(encoding="utf-8")
        commands = "\n".join(re.findall(r"```bash\n(.*?)```", text, re.S))
        self.assertNotRegex(commands, r"\brm\b(?!\s+-f\s+/etc/systemd/system/nexolab-dr-backup\.service\.d/)")
        self.assertNotIn("reserve_free_bytes", commands)
        self.assertNotIn("docker", commands)
        self.assertNotIn("mkfs.ext4 -L nexolab-dr-capture /dev/sda", commands)

    def test_owner_checklist_links_the_external_capture(self) -> None:
        self.assertIn("dr-1428-external-capture.md", CHECKLIST.read_text(encoding="utf-8"))


if __name__ == "__main__":
    unittest.main()
