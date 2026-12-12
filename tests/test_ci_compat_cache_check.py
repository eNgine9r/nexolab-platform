"""#1710 / #1876: the compat-1019 cache check is read-only and keeps anything in use, named or tracked."""

from __future__ import annotations

import importlib.util
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SCRIPT = ROOT / "docs/operations/storage/nexolab-compat-cache-check.py"


def load():
    spec = importlib.util.spec_from_file_location("compat_cache_check", SCRIPT)
    module = importlib.util.module_from_spec(spec)
    assert spec.loader is not None
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    return module


check = load()


class CompatCacheCheckTests(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = Path(tempfile.mkdtemp(prefix="compat-cache-"))
        self.root = self.tmp / "nexolab-compat-1019"
        self.root.mkdir()
        git = ["git", "-C", str(self.root), "-c", "user.email=t@example.invalid", "-c", "user.name=t"]
        subprocess.run(["git", "init", "-q", str(self.root)], check=True)
        (self.root / ".gitignore").write_text("node_modules/\n.next/\n")
        (self.root / "package.json").write_text("{}\n")
        subprocess.run([*git, "add", "."], check=True)
        subprocess.run([*git, "commit", "-qm", "init"], check=True)
        for target in check.TARGETS:
            (self.root / target / "pkg").mkdir(parents=True)
            (self.root / target / "pkg" / "index.js").write_text("x" * 5000)
        self.units = self.tmp / "units"
        self.units.mkdir()
        self.cron = self.tmp / "cron"
        self.cron.mkdir()
        self.saved = {name: getattr(check, name)
                      for name in ("ROOT", "UNIT_DIRS", "CRON_PATHS", "run", "RUN_USER", "PROC")}
        check.ROOT = self.root
        check.UNIT_DIRS = (self.units,)
        check.CRON_PATHS = (self.cron,)
        check.RUN_USER = self.tmp / "no-run-user"
        # a fake /proc: real process links of other users are not readable without root
        self.proc = self.tmp / "proc"
        self.proc.mkdir()
        check.PROC = self.proc
        real_run = self.saved["run"]
        self.containers: list[str] = []

        def fake_run(argv):
            if argv[:1] == ["docker"]:
                if argv[1] == "ps":
                    return 0, "c1\n"
                return 0, '[{"Source": "%s"}]' % (self.containers[0] if self.containers else "/var/lib/x")
            return real_run(argv)

        check.run = fake_run

    def tearDown(self) -> None:
        for name, value in self.saved.items():
            setattr(check, name, value)
        shutil.rmtree(self.tmp, ignore_errors=True)

    def verdicts(self) -> dict:
        return {Path(row["path"]).name: row for row in (check.check(t) for t in check.TARGETS)}

    def test_ignored_unused_unnamed_caches_are_candidates_and_nothing_changes(self) -> None:
        # stale stat information makes a plain `git status` rewrite the index; the check must not (#2341 review)
        tracked = self.root / "package.json"
        tracked.write_text("{}\n")
        os.utime(tracked, (1_700_000_000, 1_700_000_000))
        index = self.root / ".git" / "index"
        index_before = (index.read_bytes(), index.stat().st_mtime_ns, index.stat().st_uid)
        before = sorted(str(p) for p in self.root.rglob("*"))
        rows = self.verdicts()
        self.assertEqual({name: row["verdict"] for name, row in rows.items()},
                         {"node_modules": "CANDIDATE", ".next": "CANDIDATE"})
        self.assertGreater(rows["node_modules"]["usage"]["bytes"], 0)
        self.assertTrue(rows[".next"]["git"]["ignored"])
        self.assertEqual(sorted(str(p) for p in self.root.rglob("*")), before)
        self.assertEqual((index.read_bytes(), index.stat().st_mtime_ns, index.stat().st_uid), index_before)

    def test_a_unit_or_process_using_the_checkout_keeps_both_caches(self) -> None:
        """#2341 review: relative paths under WorkingDirectory=<checkout> name neither cache."""
        (self.units / "frontend.service").write_text(
            f"[Service]\nWorkingDirectory={self.root}\nExecStart=/usr/bin/node node_modules/next/dist/bin/next start\n")
        rows = self.verdicts()
        self.assertEqual({name: row["verdict"] for name, row in rows.items()},
                         {"node_modules": "KEEP", ".next": "KEEP"})
        (self.units / "frontend.service").unlink()
        self.fake_process(300, cwd=self.root)
        rows = self.verdicts()
        self.assertEqual({name: row["verdict"] for name, row in rows.items()},
                         {"node_modules": "KEEP", ".next": "KEEP"})

    def test_a_configured_fsmonitor_hook_never_runs(self) -> None:
        """#2341 review: the check runs git as root; a hook configured in the checkout must not execute."""
        marker = self.tmp / "hook-ran"
        hook = self.tmp / "fsmonitor.sh"
        hook.write_text(f"#!/bin/sh\ntouch {marker}\nexit 1\n")
        hook.chmod(0o755)
        subprocess.run(["git", "-C", str(self.root), "config", "core.fsmonitor", str(hook)], check=True)
        subprocess.run(["git", "-C", str(self.root), "config", "core.untrackedCache", "true"], check=True)
        self.verdicts()
        self.assertFalse(marker.exists())

    def test_runtime_and_user_unit_locations_are_scanned(self) -> None:
        """#2341 review: a runtime unit names the checkout while its service is stopped or timer-started."""
        for location in ("/run/systemd/system", "/run/systemd/user", "/etc/systemd/user"):
            self.assertIn(Path(location), self.saved["UNIT_DIRS"])
        self.assertEqual(self.saved["RUN_USER"], Path("/run/user"))
        runtime = self.tmp / "run-systemd-system"
        (runtime / "frontend.service.d").mkdir(parents=True)
        (runtime / "frontend.service.d" / "50-cwd.conf").write_text(f"[Service]\nWorkingDirectory={self.root}\n")
        check.UNIT_DIRS = (self.units, runtime)
        self.assertEqual({row["verdict"] for row in self.verdicts().values()}, {"KEEP"})

    def test_a_configured_clean_filter_never_runs(self) -> None:
        """#2341 review: a clean filter on a tracked file with stale stat data must not execute as root."""
        marker = self.tmp / "filter-ran"
        git = ["git", "-C", str(self.root)]
        subprocess.run([*git, "config", "filter.custom.clean", f"touch {marker}; cat"], check=True)
        (self.root / ".gitattributes").write_text("package.json filter=custom\n")
        tracked = self.root / "package.json"
        tracked.write_text("{}\n")
        os.utime(tracked, (1_600_000_000, 1_600_000_000))
        self.verdicts()
        self.assertFalse(marker.exists())
        source = SCRIPT.read_text(encoding="utf-8")
        self.assertNotIn('"status"', source)

    def test_a_truncated_reference_scan_keeps_the_caches(self) -> None:
        """#2341 review: references beyond the scan limit are unknown, never «none»."""
        crowded = self.tmp / "crowded"
        crowded.mkdir()
        saved_limit = check.SCAN_LIMIT_FILES
        check.SCAN_LIMIT_FILES = 50
        try:
            for n in range(60):
                (crowded / f"f{n:03d}").write_text("x")
            check.UNIT_DIRS = (crowded,)
            rows = self.verdicts()
        finally:
            check.SCAN_LIMIT_FILES = saved_limit
        self.assertEqual({row["verdict"] for row in rows.values()}, {"KEEP"})
        self.assertTrue(any(hit.startswith("UNKNOWN") for hit in rows["node_modules"]["units"]))

    def test_transient_user_units_under_run_user_are_scanned(self) -> None:
        run_user = self.tmp / "run-user"
        (run_user / "1000" / "systemd" / "transient").mkdir(parents=True)
        (run_user / "1000" / "systemd" / "transient" / "x.service").write_text(f"WorkingDirectory={self.root}\n")
        (run_user / "1000" / "other.sock").write_text("not a unit")
        saved = check.RUN_USER
        check.RUN_USER = run_user
        try:
            rows = self.verdicts()
        finally:
            check.RUN_USER = saved
        self.assertEqual({row["verdict"] for row in rows.values()}, {"KEEP"})

    def test_a_failed_container_inspection_keeps_the_cache(self) -> None:
        real = check.run

        def failing_inspect(argv):
            if argv[:2] == ["docker", "inspect"]:
                return 1, ""
            return real(argv)

        check.run = failing_inspect
        row = check.check("node_modules")
        self.assertEqual(row["verdict"], "KEEP")
        self.assertTrue(any(hit.startswith("UNKNOWN") for hit in row["containers"]))

    def test_tracked_named_or_mounted_caches_are_kept(self) -> None:
        tracked = self.root / ".next" / "pkg" / "index.js"
        subprocess.run(["git", "-C", str(self.root), "add", "-f", str(tracked)], check=True)
        (self.units / "x.service").write_text(f"[Service]\nWorkingDirectory={self.root / 'node_modules'}\n")
        self.containers.append(str(self.root))
        rows = self.verdicts()
        self.assertEqual(rows[".next"]["verdict"], "KEEP")
        self.assertIn("not ignored by git or holds tracked files", rows[".next"]["reasons"])
        self.assertEqual(rows["node_modules"]["verdict"], "KEEP")
        self.assertIn("named or used by units", rows["node_modules"]["reasons"])
        self.assertIn("named or used by containers", rows["node_modules"]["reasons"])

    def fake_process(self, pid: int, cwd: Path | None = None, denied: bool = False) -> Path:
        entry = self.proc / str(pid)
        (entry / "fd").mkdir(parents=True)
        (entry / "cwd").symlink_to(cwd or self.tmp)
        (entry / "exe").symlink_to("/usr/bin/sleep")
        (entry / "root").symlink_to("/")
        if denied:
            entry.chmod(0o000)
            self.addCleanup(lambda: entry.exists() and entry.chmod(0o755))
        return entry

    def test_a_process_working_in_the_cache_keeps_it(self) -> None:
        self.fake_process(100, cwd=self.root / "node_modules")
        self.assertIn("named or used by processes", self.verdicts()["node_modules"]["reasons"])

    def test_an_uninspectable_process_keeps_the_caches(self) -> None:
        """#2341 review: access denied to a live process's links is unknown evidence, never «not using it»."""
        if os.geteuid() == 0:
            self.skipTest("root reads every process")
        self.fake_process(200, denied=True)
        rows = self.verdicts()
        self.assertEqual({row["verdict"] for row in rows.values()}, {"KEEP"})
        self.assertIn("UNKNOWN: access denied", rows["node_modules"]["processes"][0]["via"])
        # a process that ended is not evidence of anything
        self.proc.joinpath("200").chmod(0o755)
        shutil.rmtree(self.proc / "200")
        self.assertEqual({row["verdict"] for row in self.verdicts().values()}, {"CANDIDATE"})

    def test_without_root_the_check_keeps_everything(self) -> None:
        if os.geteuid() == 0:
            self.skipTest("running as root")
        import contextlib
        import io
        output = io.StringIO()
        with contextlib.redirect_stdout(output):
            self.assertEqual(check.main(), 0)
        self.assertIn('"verdict": "KEEP"', output.getvalue())

    def test_the_script_deletes_and_writes_nothing(self) -> None:
        source = SCRIPT.read_text(encoding="utf-8")
        for forbidden in ("rmtree", "unlink", "remove(", "rmdir", "write_text", "open(", '"rm"', "shell=True"):
            self.assertNotIn(forbidden, source, forbidden)
        self.assertEqual(check.TARGETS, ("node_modules", ".next"))
        self.assertEqual(self.saved["ROOT"], Path("/home/nexolab/nexolab-compat-1019"))


if __name__ == "__main__":
    unittest.main()
