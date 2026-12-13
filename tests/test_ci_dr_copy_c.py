"""The off-device copy C in two commands (prepare once, copy each time) around the #1631 tool."""
from __future__ import annotations

import importlib.util
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]


def _load():
    spec = importlib.util.spec_from_file_location("nexolab_dr_copy_c", ROOT / "docs/operations/backup-lite/nexolab-dr-copy-c.py")
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    return module


cc = _load()


class FakeHost:
    """lsblk/findmnt/mount/mkfs and the #1631 tool, recorded; /dev/sda holds /, the backups and the key."""

    def __init__(self, serial: str = "USB123", fail: str | None = None, root_source: str = "/dev/sda2") -> None:
        self.root_source = root_source
        self.calls: list[list[str]] = []
        self.serial = serial
        self.fail = fail
        self.mounted = False
        self.partition_mounted = False

    def __call__(self, argv, timeout=600, check=True):
        self.calls.append(list(argv))
        out, code = "", 0
        if argv[:3] == ["lsblk", "-no", "PKNAME"]:
            out = {"/dev/sdb1": "sdb", "/dev/sda2": "sda", "/dev/sda3": "sda"}.get(argv[3], "")
        elif argv[:3] == ["lsblk", "-nslo", "NAME,TYPE"]:
            name = argv[3].rsplit("/", 1)[-1]
            out = {"sda2": "sda2 part\nsda disk", "sda3": "sda3 part\nsda disk", "sdb1": "sdb1 part\nsdb disk",
                   "root": "root crypt\nsda2 part\nsda disk"}.get(name, "")
        elif argv[:3] == ["findmnt", "-n", "-o"]:
            assert "--nofsroot" in argv
            out = self.root_source
        elif argv[:3] == ["lsblk", "-dno", "SERIAL"]:
            out = self.serial
        elif argv[:3] == ["lsblk", "-no", "MOUNTPOINTS"]:
            out = "/media/x" if self.partition_mounted else ""
        elif argv[:2] == ["findmnt", "-n"]:
            out = str(cc.MOUNTPOINT) if self.mounted else ""
        elif argv[0] == "mount":
            self.mounted = True
        elif argv[0] == "umount":
            self.mounted = False
        elif len(argv) > 4 and argv[3] == str(cc.COPY_TOOL):
            command = argv[4]
            if self.fail == command:
                code, out = 1, ""
            else:
                out = json.dumps({"command": command, "status": "OK"})
        result = subprocess.CompletedProcess(argv, code, out + "\n", "boom" if code else "")
        if check and code:
            raise cc.StepFailed(f"{argv[0]} exited {code}")
        return result

    def tool_commands(self) -> list[str]:
        return [c[4] for c in self.calls if len(c) > 4 and c[3] == str(cc.COPY_TOOL)]


class Fixture(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        tmp = Path(self._tmp.name)
        self.backups = tmp / "dr"
        self.backups.mkdir()
        self.labels = tmp / "by-label"
        self.labels.mkdir()
        patches = [mock.patch.object(cc, "BACKUP_DIR", self.backups), mock.patch.object(cc, "LABEL_DIR", self.labels),
                   mock.patch.object(cc, "MOUNTPOINT", tmp / "mnt"), mock.patch.object(cc, "RECEIPTS_DIR", tmp / "rc"),
                   mock.patch.object(cc, "COPY_TOOL", tmp / "nexolab-dr-offdevice-copy.py")]
        for patch in patches:
            patch.start()
            self.addCleanup(patch.stop)
        (tmp / "nexolab-dr-offdevice-copy.py").write_text("", encoding="utf-8")
        self.addCleanup(self._tmp.cleanup)

    def set_(self, stem: str, verified_at: str, status: str = "LOCAL_RESTORE_VERIFIED", bundle: bool = True) -> None:
        if bundle:
            (self.backups / f"{stem}.nxs").write_bytes(b"x")
        (self.backups / f"{stem}.receipt.json").write_text("{}", encoding="utf-8")
        (self.backups / f"{stem}.verified.json").write_text(json.dumps(
            {"status": status, "verified_at": verified_at, "bundle": {"file": f"{stem}.nxs"}}), encoding="utf-8")


class ChildCleanupTests(unittest.TestCase):
    def test_an_interrupted_child_gets_sigterm_and_cleans_up_before_any_kill(self) -> None:
        """#2419 review: the #1631 copy must remove its .partial file, so it gets a catchable SIGTERM first."""
        import os
        import threading
        import time

        with tempfile.TemporaryDirectory() as directory:
            marker = Path(directory) / "cleaned"
            ready = Path(directory) / "ready"
            child = ("import pathlib, signal, sys, time\n"
                     f"def done(*_):\n pathlib.Path({str(marker)!r}).write_text('ok'); sys.exit(0)\n"
                     "signal.signal(signal.SIGTERM, done)\n"
                     f"pathlib.Path({str(ready)!r}).write_text('1')\n"
                     "time.sleep(30)\n")
            previous = cc.signal.signal(cc.signal.SIGTERM, cc._terminate)
            self.addCleanup(cc.signal.signal, cc.signal.SIGTERM, previous)
            self.addCleanup(setattr, cc, "_INTERRUPTED", False)

            def send() -> None:
                deadline = time.monotonic() + 10
                while not ready.exists() and time.monotonic() < deadline:
                    time.sleep(0.05)
                os.kill(os.getpid(), cc.signal.SIGTERM)
            threading.Thread(target=send, daemon=True).start()
            with self.assertRaises(cc.Interrupted):
                cc.run([sys.executable, "-c", child], timeout=20)
            self.assertEqual(marker.read_text(encoding="utf-8"), "ok")


class SelectionTests(Fixture):
    def test_the_newest_verified_set_with_its_files_is_chosen(self) -> None:
        self.set_("nexolab-dr-20261212T070408Z-a", "2026-12-12T07:20:00Z")
        self.set_("nexolab-dr-20261213T165441Z-b", "2026-12-13T17:10:00Z")
        self.set_("nexolab-dr-20261213T180000Z-c", "2026-12-13T18:30:00Z", status="FAILED_RESTORE")
        self.set_("nexolab-dr-20261213T190000Z-d", "2026-12-13T19:30:00Z", bundle=False)
        bundle, receipt, _ = cc.newest_verified_set(self.backups)
        self.assertEqual(bundle.name, "nexolab-dr-20261213T165441Z-b.nxs")
        self.assertEqual(receipt.name, "nexolab-dr-20261213T165441Z-b.receipt.json")

    def test_no_verified_set_refuses(self) -> None:
        with self.assertRaises(cc.Refused):
            cc.newest_verified_set(self.backups)


class PrepareTests(Fixture):
    def test_the_system_disk_and_a_wrong_serial_are_refused_before_formatting(self) -> None:
        host = FakeHost()
        with mock.patch.object(cc, "run", host):
            with self.assertRaisesRegex(cc.Refused, "holds the root file system"):
                cc.prepare("/dev/sda2", "USB123")
            with self.assertRaisesRegex(cc.Refused, "nothing was formatted"):
                cc.prepare("/dev/sdb1", "OTHER")
            host.partition_mounted = True
            with self.assertRaisesRegex(cc.Refused, "is mounted"):
                cc.prepare("/dev/sdb1", "USB123")
        self.assertFalse(any(c[0] == "mkfs.ext4" for c in host.calls))

    def test_a_sibling_partition_of_the_system_disk_is_refused_whatever_the_mount_layout(self) -> None:
        """#2419 review: a btrfs subvolume, a bind mount or an encrypted root still resolves to the physical disk."""
        for source in ("/dev/sda2", "/dev/mapper/root"):
            with self.subTest(source=source):
                host = FakeHost(root_source=source)
                with mock.patch.object(cc, "run", host):
                    with self.assertRaisesRegex(cc.Refused, "holds the root file system"):
                        cc.prepare("/dev/sda3", "USB123")
                self.assertFalse(any(c[0] == "mkfs.ext4" for c in host.calls))
        host = FakeHost(root_source="overlay")
        with mock.patch.object(cc, "run", host):
            with self.assertRaisesRegex(cc.Refused, "not a block device"):
                cc.prepare("/dev/sdb1", "USB123")
        self.assertFalse(any(c[0] == "mkfs.ext4" for c in host.calls))

    def test_prepare_formats_enrols_and_unmounts(self) -> None:
        host = FakeHost()
        with mock.patch.object(cc, "run", host):
            result = cc.prepare("/dev/sdb1", "USB123")
        self.assertEqual(result["status"], "C_MEDIUM_READY")
        self.assertIn(["mkfs.ext4", "-F", "-q", "-L", "nexolab-dr-c", "/dev/sdb1"], host.calls)
        self.assertEqual(host.tool_commands(), ["enroll"])
        enroll = next(c for c in host.calls if len(c) > 4 and c[4] == "enroll")
        self.assertEqual(enroll[enroll.index("--kind") + 1], "dedicated_media")
        self.assertFalse(host.mounted)


class CopyTests(Fixture):
    def test_copy_authenticates_reads_back_reports_retention_and_unmounts(self) -> None:
        self.set_("nexolab-dr-20261213T165441Z-b", "2026-12-13T17:10:00Z")
        (self.labels / "nexolab-dr-c").write_text("", encoding="utf-8")
        host = FakeHost()
        with mock.patch.object(cc, "run", host):
            result = cc.copy()
        self.assertEqual(result["status"], "C_COPY_OK")
        self.assertEqual(host.tool_commands(), ["copy", "verify-destination", "retention"])
        copy = next(c for c in host.calls if len(c) > 4 and c[4] == "copy")
        self.assertTrue(copy[copy.index("--source-receipt") + 1].endswith("165441Z-b.receipt.json"))
        retention = next(c for c in host.calls if len(c) > 4 and c[4] == "retention")
        self.assertNotIn("--apply", retention)  # nothing is deleted on the medium
        mount = next(c for c in host.calls if c[0] == "mount")
        self.assertEqual(mount[1:3], ["-o", "nodev,nosuid,noexec"])
        self.assertFalse(host.mounted)

    def test_a_failed_copy_still_unmounts_and_reports(self) -> None:
        self.set_("nexolab-dr-20261213T165441Z-b", "2026-12-13T17:10:00Z")
        (self.labels / "nexolab-dr-c").write_text("", encoding="utf-8")
        host = FakeHost(fail="copy")
        with mock.patch.object(cc, "run", host), mock.patch.object(cc.os, "geteuid", return_value=0), \
                mock.patch("builtins.print") as printed:
            self.assertEqual(cc.main(["copy"]), 1)
        self.assertIn("C_FAILED", printed.call_args.args[0])
        self.assertFalse(host.mounted)
        self.assertEqual(host.tool_commands(), ["copy"])

    def test_a_termination_signal_still_unmounts(self) -> None:
        """#2419 review: SIGTERM during the copy unwinds through the unmount instead of leaving the medium mounted."""
        self.set_("nexolab-dr-20261213T165441Z-b", "2026-12-13T17:10:00Z")
        (self.labels / "nexolab-dr-c").write_text("", encoding="utf-8")
        host = FakeHost()

        def signalled(argv, timeout=600, check=True):
            if len(argv) > 4 and argv[3] == str(cc.COPY_TOOL) and argv[4] == "copy":
                host.calls.append(list(argv))
                cc._terminate(cc.signal.SIGTERM, None)  # what the installed handler does when the signal arrives
            return host(argv, timeout=timeout, check=check)
        handlers = {sig: cc.signal.getsignal(sig) for sig in (cc.signal.SIGTERM, cc.signal.SIGHUP, cc.signal.SIGINT)}
        self.addCleanup(lambda: [cc.signal.signal(sig, handler) for sig, handler in handlers.items()])
        self.addCleanup(setattr, cc, "_INTERRUPTED", False)
        with mock.patch.object(cc, "run", signalled), mock.patch.object(cc.os, "geteuid", return_value=0), \
                mock.patch("builtins.print") as printed:
            self.assertEqual(cc.main(["copy"]), 1)
        self.assertIn("stopped by signal", printed.call_args.args[0])
        self.assertFalse(host.mounted)
        self.assertIs(cc.signal.getsignal(cc.signal.SIGTERM), cc._terminate)

    def test_without_the_medium_or_as_non_root_nothing_happens(self) -> None:
        host = FakeHost()
        with mock.patch.object(cc, "run", host), mock.patch.object(cc.os, "geteuid", return_value=0), \
                mock.patch("builtins.print") as printed:
            self.assertEqual(cc.main(["copy"]), 2)
        self.assertIn("no medium labelled", printed.call_args.args[0])
        with mock.patch.object(cc, "run", host), mock.patch.object(cc.os, "geteuid", return_value=1000), \
                mock.patch("builtins.print") as printed:
            self.assertEqual(cc.main(["copy"]), 2)
        self.assertIn("run as root", printed.call_args.args[0])
        self.assertEqual(host.calls, [])


if __name__ == "__main__":
    unittest.main()
