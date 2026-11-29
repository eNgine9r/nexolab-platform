"""#1877 read-only SSD capacity monitor: metrics, forecast, preflight and unit hardening."""
from __future__ import annotations

import importlib.util
import json
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / "infrastructure" / "observability" / "nexolab-disk-monitor.py"
SERVICE = ROOT / "infrastructure" / "systemd" / "nexolab-disk-monitor.service"
TIMER = ROOT / "infrastructure" / "systemd" / "nexolab-disk-monitor.timer"
RULES = ROOT / "infrastructure" / "observability" / "prometheus" / "optional-rules" / "disk-space-alerts.yml"
EXPORTER = ROOT / "scripts" / "serve-prometheus-textfile.py"
GIB = 1024**3


def load(name: str, path: Path):
    spec = importlib.util.spec_from_file_location(name, path)
    assert spec and spec.loader
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


monitor = load("nexolab_disk_monitor_1877", SOURCE)
exporter = load("nexolab_textfile_exporter_1877", EXPORTER)

DOCKER_DF = "\n".join(json.dumps(row) for row in (
    {"Type": "Images", "TotalCount": "129", "Active": "9", "Size": "28.75GB", "Reclaimable": "15.97GB (55%)"},
    {"Type": "Containers", "TotalCount": "9", "Active": "9", "Size": "1.2MB", "Reclaimable": "0B (0%)"},
    {"Type": "Local Volumes", "TotalCount": "12", "Active": "8", "Size": "4.1GB", "Reclaimable": "10kB (0%)"},
    {"Type": "Build Cache", "TotalCount": "40", "Active": "0", "Size": "2.113GB", "Reclaimable": "2.113GB"},
))


class DiskMonitorTests(unittest.TestCase):
    def test_docker_sizes_are_parsed_as_decimal_units(self) -> None:
        self.assertEqual(monitor.parse_size("28.75GB"), 28_750_000_000)
        self.assertEqual(monitor.parse_size("15.97GB (55%)"), 15_970_000_000)
        self.assertEqual(monitor.parse_size("0B"), 0)
        self.assertEqual(monitor.parse_size("10kB (0%)"), 10_000)
        self.assertIsNone(monitor.parse_size("n/a"))

    def test_docker_usage_is_read_only_and_optional(self) -> None:
        calls = []

        def runner(argv, **_kw):
            calls.append(argv)
            return subprocess.CompletedProcess(argv, 0, DOCKER_DF, "")

        usage = monitor.docker_usage(runner)
        self.assertEqual(calls, [["docker", "system", "df", "--format", "{{json .}}"]])
        self.assertEqual(usage["image_count"], 129)
        self.assertEqual(usage["build_cache_reclaimable_bytes"], 2_113_000_000)
        denied = monitor.docker_usage(lambda argv, **_kw: subprocess.CompletedProcess(argv, 1, "", "permission denied"))
        self.assertIsNone(denied)

        def missing(argv, **_kw):
            raise FileNotFoundError("docker")

        self.assertIsNone(monitor.docker_usage(missing))

    def test_forecast_needs_six_hours_and_reports_days_to_reserve(self) -> None:
        now = 1_800_000_000.0
        short = [[now - 3600 * h, 30 * GIB] for h in (2, 1, 0)]
        self.assertIsNone(monitor.forecast_days(short, now, 30 * GIB, 20 * GIB))
        # losing 1 GiB per day with 10 GiB headroom -> about 10 days
        falling = [[now - 3600 * h, (30 + h / 24) * GIB] for h in range(24, -1, -1)]
        self.assertAlmostEqual(monitor.forecast_days(falling, now, 30 * GIB, 20 * GIB), 10.0, places=3)
        rising = [[now - 3600 * h, (30 - h / 24) * GIB] for h in range(24, -1, -1)]
        self.assertEqual(monitor.forecast_days(rising, now, 30 * GIB, 20 * GIB), monitor.FORECAST_CAP_DAYS)
        self.assertEqual(monitor.forecast_days(falling, now, 19 * GIB, 20 * GIB), 0.0)

    def test_history_is_bounded_and_drops_old_or_future_points(self) -> None:
        now = 1_800_000_000.0
        points = [[now - 8 * 86400, 1.0], [now + 60, 2.0]] + [[now - i, 3.0] for i in range(1, 3000)]
        kept = monitor.update_history(points, now, 5)
        self.assertLessEqual(len(kept), monitor.HISTORY_MAX_POINTS)
        self.assertEqual(kept[-1], [now, 5.0])
        self.assertTrue(all(now - monitor.HISTORY_KEEP_SECONDS <= p[0] <= now for p in kept))

    def test_monitor_writes_fixed_textfile_the_exporter_accepts(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp) / "obs"
            out.mkdir()
            (out / "disaster-recovery.prom").write_text("nexolab_dr_backup_last_run_ok 1\n")
            with mock.patch.object(monitor, "docker_usage", return_value=None):
                rc = monitor.main(["monitor", "--output", str(out / "disk-space.prom"), "--history",
                                   str(Path(tmp) / "history.json"), "--root", tmp, "--journal-dir",
                                   str(Path(tmp) / "nojournal")])
            self.assertEqual(rc, 0)
            text = (out / "disk-space.prom").read_text()
            for name in ("nexolab_disk_free_bytes", "nexolab_disk_headroom_bytes", "nexolab_disk_reserve_bytes",
                         "nexolab_disk_monitor_last_run_timestamp_seconds"):
                self.assertRegex(text, rf"(?m)^{name} -?\d+$")
            self.assertIn("nexolab_disk_docker_ok 0", text)
            self.assertIn("nexolab_disk_journal_ok 0", text)
            self.assertIn("nexolab_disk_forecast_ok 0", text)
            self.assertIn(b"nexolab_disk_free_bytes", exporter.read_metrics(out))
            self.assertEqual(json.loads((Path(tmp) / "history.json").read_text())["schema"], 1)
            self.assertEqual(monitor.main(["monitor", "--output", str(out / "other.prom"), "--history",
                                           str(Path(tmp) / "h.json"), "--root", tmp]), 2)

    def test_reserve_can_never_be_lowered(self) -> None:
        self.assertEqual(monitor.main(["preflight", "--need-bytes", "1", "--reserve-bytes", str(10 * GIB)]), 2)

    def test_negative_need_is_rejected(self) -> None:
        # #1877 review: a negative estimate must never turn a short capacity check into approval
        self.assertEqual(monitor.main(["preflight", "--need-bytes", str(-2 * GIB)]), 2)
        with self.assertRaises(ValueError):
            monitor.preflight(19 * GIB, -2 * GIB, 20 * GIB)

    def test_preflight_reports_margin_and_short_bytes(self) -> None:
        self.assertEqual(monitor.preflight(24 * GIB, 3 * GIB, 20 * GIB), (True, 1 * GIB))
        ok, margin = monitor.preflight(21 * GIB, 3 * GIB, 20 * GIB)
        self.assertFalse(ok)
        self.assertEqual(margin, -2 * GIB)

    def test_monitor_source_never_deletes_or_uses_the_network(self) -> None:
        source = SOURCE.read_text()
        for forbidden in ("unlink(path", "rmtree", "prune", "\"rm\"", "import socket", "urllib", "http.client",
                          "requests", "psql", "docker\", \"image\", \"rm", "Modbus"):
            self.assertNotIn(forbidden, source)

    def test_unit_is_unprivileged_sandboxed_and_timer_is_bounded(self) -> None:
        unit = SERVICE.read_text()
        for line in ("User=nexolab", "NoNewPrivileges=yes", "ProtectSystem=strict", "ProtectHome=read-only",
                     "PrivateNetwork=yes", "CapabilityBoundingSet=\n", "RestrictAddressFamilies=AF_UNIX",
                     "ReadWritePaths=/home/nexolab/nexolab-platform/runtime/observability", "MemoryMax=96M"):
            self.assertIn(line, unit)
        self.assertNotRegex(unit, r"(?m)^SupplementaryGroups=.*\bdocker\b")
        self.assertIn("--output /home/nexolab/nexolab-platform/runtime/observability/disk-space.prom", unit)
        timer = TIMER.read_text()
        self.assertIn("OnUnitActiveSec=10min", timer)
        self.assertIn("Persistent=false", timer)

    def test_alert_thresholds_match_the_issue(self) -> None:
        rules = RULES.read_text()
        self.assertIn("nexolab_disk_free_bytes < 26843545600", rules)      # 25 GiB warning
        self.assertIn("nexolab_disk_free_bytes < 22548578304", rules)      # 21 GiB critical
        self.assertIn("nexolab_disk_forecast_days_to_reserve < 7", rules)
        self.assertIn("OPT-IN only", rules)
        self.assertEqual(26843545600, 25 * GIB)
        self.assertEqual(22548578304, 21 * GIB)


if __name__ == "__main__":
    unittest.main()
