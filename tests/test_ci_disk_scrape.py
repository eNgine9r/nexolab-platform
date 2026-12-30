"""Offline acceptance of the directory scrape, using the production renderer and exporter."""
import os
from pathlib import Path
import runpy
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
PREFLIGHT = runpy.run_path(str(ROOT / "docs/operations/storage/check-disk-scrape.py"))
RENDER = runpy.run_path(str(ROOT / "infrastructure/observability/nexolab-disk-monitor.py"))["render"]
GIB = 1024**3


class DirectoryScrape(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.legacy = self.root / "disaster-recovery.prom"
        self.legacy.write_text("".join(f"{name} 0\n" for name in sorted(PREFLIGHT["LEGACY"])))
        self.disk = self.root / "disk-space.prom"
        self.disk.write_bytes(RENDER(10000, 21 * GIB, 120 * GIB, 20 * GIB, 100, None, 2.5))
        (self.root / "backup-lite.prom").write_text('nexolab_backup_lite_last_run_status{status="VERIFIED"} 1\n')
        self.extra = self.root / "dr-backup.prom"
        self.extra.write_text("nexolab_dr_backup_last_run_ok 1\n")

    def check(self, now=10100):
        return PREFLIGHT["check"](self.root, now)

    def test_keeps_dr_and_multiple_sources(self):
        result = self.check()
        self.assertEqual(result["legacy_preserved"], 4)
        self.assertEqual(result["files"], 4)
        self.assertEqual(result["age_seconds"], 100)
        self.assertEqual(result["free_bytes"], 21 * GIB)

    def test_unavailable_forecast_and_negative_headroom_still_visible(self):
        self.disk.write_bytes(RENDER(10000, 19 * GIB, 120 * GIB, 20 * GIB, None, None, None))
        self.assertEqual(self.check()["free_bytes"], 19 * GIB)

    def test_reject_missing_legacy_and_disk(self):
        for file in (self.legacy, self.disk):
            with self.subTest(file=file):
                original = file.read_bytes()
                file.write_bytes(b"")
                with self.assertRaises(ValueError):
                    self.check()
                file.write_bytes(original)

    def test_stale_or_future_monitor(self):
        for now in (9999, 13601):
            with self.subTest(now=now), self.assertRaises(ValueError):
                self.check(now)

    def test_reject_duplicate_bad_or_non_finite_sample(self):
        for value in ("nexolab_disk_free_bytes 1", "invalid", "foo NaN", "foo 3e500"):
            self.extra.write_text(value)
            with self.subTest(value=value), self.assertRaises(ValueError):
                self.check()

    def test_reject_missing_trend_and_wrong_reserve(self):
        self.disk.write_bytes(RENDER(10000, 21 * GIB, 120 * GIB, 19 * GIB, None, None, 2.5))
        with self.assertRaises(ValueError):
            self.check()
        self.disk.write_bytes(RENDER(10000, 21 * GIB, 120 * GIB, 20 * GIB, None, None, 2.5))
        self.disk.write_bytes(self.disk.read_bytes().rsplit(b"\n", 2)[0])
        with self.assertRaises(ValueError):
            self.check()

    def test_availability_flags_require_complete_groups(self):
        usage = {"image_count": 3, "images_bytes": 100, "images_reclaimable_bytes": 1,
                 "build_cache_bytes": 10, "build_cache_reclaimable_bytes": 2}
        data = RENDER(10000, 21 * GIB, 120 * GIB, 20 * GIB, 100, usage, 2)
        self.disk.write_bytes(data)
        self.assertEqual(self.check()["files"], 4)
        for row in data.splitlines(keepends=True):
            if row.startswith((b"nexolab_disk_journal_", b"nexolab_disk_docker_")):
                self.disk.write_bytes(data.replace(row, b""))
                with self.subTest(row=row), self.assertRaises(ValueError):
                    self.check()
        for flag in (b"journal_ok", b"docker_ok", b"forecast_ok"):
            for value in (b"0", b"2"):
                self.disk.write_bytes(data.replace(flag + b" 1", flag + b" " + value))
                with self.subTest(flag=flag, value=value), self.assertRaises(ValueError):
                    self.check()

    def test_refuse_symlink_fifo_and_unsafe_name(self):
        self.extra.unlink()
        self.extra.symlink_to(self.disk)
        with self.assertRaises(ValueError):
            self.check()
        self.extra.unlink()
        os.mkfifo(self.extra)
        with self.assertRaises(ValueError):
            self.check()
        self.extra.unlink()
        (self.root / "bad name.prom").write_text("value 1\n")
        with self.assertRaises(ValueError):
            self.check()
