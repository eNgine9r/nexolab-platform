"""Offline tests discovered by the existing quality policy job. No external tools downloaded."""
import hashlib
import importlib.util
import json
import re
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
TOOL = ROOT / ".github" / "archify"
spec = importlib.util.spec_from_file_location("nexolab_review", TOOL / "review.py")
review = importlib.util.module_from_spec(spec)
spec.loader.exec_module(review)


class ArchifyTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name).resolve() / "checkout"
        self.root.mkdir()

    def git(self, *args):
        return subprocess.check_output(
            ["git", "-C", str(self.root), *args], env=review.local_env()
        ).decode().strip()

    def commit(self):
        self.git("add", "-A")
        self.git("-c", "user.name=Fixture", "-c", "user.email=test@example.invalid",
                 "-c", "commit.gpgsign=false", "commit", "-qm", "test")
        return self.git("rev-parse", "HEAD")

    def baseline(self):
        self.git("init", "-q")
        for name, value in {**review.CONTRACT, "src/app/page.tsx": "home"}.items():
            path = self.root / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(value, encoding="utf-8")
        return self.commit()

    def test_pinned_comparison_ignores_dirty_and_untracked_files(self):
        base = self.baseline()
        (self.root / "src/app/doors/page.tsx").unlink()
        (self.root / "src/app/route.ts").write_text("not committed")
        report = review.compare(self.root, base, base)
        self.assertFalse(report["review_required"])
        self.assertEqual(report["routes"], 3)  # home, doors, and the direct link endpoint.
        self.assertFalse(report["added"])

    def test_removed_route_survives_even_if_total_count_is_unchanged(self):
        base = self.baseline()
        (self.root / "src/app/doors/page.tsx").rename(self.root / "src/app/route.ts")
        report = review.compare(self.root, base, self.commit())
        self.assertTrue(report["review_required"])
        self.assertEqual(report["removed"], ["src/app/doors/page.tsx"])
        self.assertEqual(report["added"], ["src/app/route.ts"])

    def test_missing_handoff_with_page_still_present(self):
        base = self.baseline()
        file = "tools/iso23953/door-kiosk.js"
        (self.root / file).write_text("no handoff")
        report = review.compare(self.root, base, self.commit())
        self.assertEqual(report["removed"], [])
        self.assertEqual(report["door_signals_missing"], [file])
        self.assertTrue(report["review_required"])

    def test_reject_symbolic_refs_options_and_unknown_objects(self):
        base = self.baseline()
        for bad in ("HEAD", "--help", base[:8], "f" * 40, self.git("rev-parse", "HEAD^{tree}")):
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                review.compare(self.root, base, bad)

    def test_archive_mismatch_never_downloads_or_executes(self):
        path = self.root.parent / "tool.zip"
        path.write_bytes(b"corrupt")
        with mock.patch.object(review.urllib.request, "urlopen") as download:
            with self.assertRaisesRegex(ValueError, "checksum"):
                review.setup(path)
            download.assert_not_called()
        self.assertEqual(path.read_bytes(), b"corrupt")

    def test_setup_persists_only_verified_bytes(self):
        path = self.root.parent / "tool.zip"
        with mock.patch.object(review.urllib.request, "urlopen") as fetch:
            fetch.return_value.__enter__.return_value.read.return_value = b"sample"
            with self.assertRaises(ValueError):
                review.setup(path)
            self.assertFalse(path.exists())
            with mock.patch.object(review, "DIGEST", hashlib.sha256(b"sample").hexdigest()):
                review.setup(path)
            self.assertEqual(path.read_bytes(), b"sample")

    def test_output_must_be_external_including_physical_aliases(self):
        for path in [self.root, self.root / "report", self.root / "dir" / ".." / "file"]:
            with self.assertRaises(ValueError):
                review.external(path, self.root)
        alias = self.root.parent / "alias"
        try:
            alias.symlink_to(self.root, target_is_directory=True)
        except OSError:
            self.skipTest("No local symlink support")
        with self.assertRaises(ValueError):
            review.external(alias / "report", self.root)

    def test_no_implicit_credentials_or_update_checks(self):
        with mock.patch.dict("os.environ", {"GITHUB_TOKEN": "test", "NODE_OPTIONS": "test", "GIT_DIR": "test"}):
            env = review.local_env()
        self.assertFalse({"GITHUB_TOKEN", "NODE_OPTIONS", "GIT_DIR"} & env.keys())
        self.assertEqual(env["ARCHIFY_UPDATE_CHECK_DISABLED"], "1")
        self.assertEqual(env["GIT_NO_LAZY_FETCH"], "1")
        self.assertEqual(env["GIT_ALLOW_PROTOCOL"], "")

    def test_diagrams_have_bounded_evidence(self):
        for name, kind in review.MAPS.items():
            ir = json.loads((TOOL / f"{name}.json").read_bytes())
            self.assertEqual(ir["diagram_type"], kind)
            self.assertEqual(ir["meta"]["output"], f"{name}.html")
            self.assertFalse(ir["meta"]["feedback_links"])
            self.assertRegex(ir["meta"]["repository"]["revision"], "^[a-f0-9]{40}$")
            parts = ir.get("components") or ir["participants"]
            self.assertGreater(len(parts), 2)
            for part in parts:
                self.assertTrue(part["sources"])
                for citation in part["sources"]:
                    self.assertTrue(citation["path"].startswith(("src/", "services/", "tools/", "docs/")))
                    self.assertNotIn("..", citation["path"])
                    self.assertLessEqual(1, citation["line"])
                    self.assertLessEqual(citation["line"], citation["end_line"])

    def test_incomparable_analysis_requires_review_in_all_outputs(self):
        base = self.baseline()
        result = review.compare(self.root, base, base)
        result["analysis"] = [{"scope": "src", "language": "ts", "comparable": False,
                               "counts": {"warning": 0, "error": 0}, "files": 1, "new": None}]
        out = self.root.parent
        self.assertEqual(review.write_review(out, result), 1)
        self.assertTrue(json.loads((out / "summary.json").read_bytes())["review_required"])
        self.assertIn("Потрібна перевірка змін", (out / "index.html").read_text(encoding="utf-8"))

    def test_report_text_escapes_filenames(self):
        base = self.baseline()
        report = review.compare(self.root, base, base)
        report.update(analysis=[], review_required=True, removed=["src/app/<img>/page.tsx"])
        self.assertEqual(review.write_review(self.root.parent, report), 1)
        page = (self.root.parent / "index.html").read_text(encoding="utf-8")
        self.assertIn("&lt;img&gt;", page)
        self.assertNotIn("<img>", page)

    def test_current_tree_keeps_door_contract(self):
        for file, marker in review.CONTRACT.items():
            with self.subTest(file=file):
                self.assertIn(marker, (ROOT / file).read_text(encoding="utf-8"))

    def test_diagnostics_never_execute_on_monitoring_pi(self):
        with mock.patch("sys.argv", ["review.py", "setup"]), \
                mock.patch.object(review.socket, "gethostname", return_value="nexolab-edge-01.local"), \
                mock.patch.object(review, "setup") as setup:
            with self.assertRaisesRegex(ValueError, "Developer"):
                review.main()
            setup.assert_not_called()

    def mapped(self):
        base = self.baseline()
        folder = self.root / ".github/archify"
        folder.mkdir(parents=True)
        spec = {"meta": {"repository": {"revision": base}},
                "components": [{"sources": [{"path": "src/app/page.tsx"}]}]}
        for name in review.MAPS:
            (folder / f"{name}.json").write_text(json.dumps(spec))
        return self.commit()

    def planned(self, base, head, release=False):
        import contextlib
        import io
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            status = review.plan(self.root, review.compare(self.root, base, head), release)
        return status, out.getvalue()

    def test_light_only_for_known_documents(self):
        self.assertFalse(review.full_scan(["docs/guide.md", ".project/ACTIVE_SPRINT.json"]))
        for path in ["src/a.md", "services/app.py", "tools/kiosk.js", "docs/install.sh",
                     ".github/workflows/archify.yml", "package.json", "unknown"]:
            self.assertTrue(review.full_scan(["README.md", path]))

    def test_documentation_and_forced_release(self):
        base = self.mapped()
        (self.root / "README.md").write_text("private note")
        head = self.commit()
        self.assertIn("Documentation only", self.planned(base, head)[1])
        self.assertIn("Analysis required", self.planned(base, head, True)[1])

    def test_source_drift_uses_committed_files_and_pinned_revision(self):
        base = self.mapped()
        (self.root / "src/app/page.tsx").write_text("sensitive")
        self.assertEqual(review.source_status(self.root, base, "doors"), (1, 0, 0))
        head = self.commit()
        (self.root / "README.md").write_text("unrelated")
        status, report = self.planned(head, self.commit())
        self.assertEqual(status, 0)
        self.assertIn("Review doors citations", report)
        self.assertNotIn("sensitive", report)

    def test_missing_cited_file_and_renamed_route_fail_without_disclosing_paths(self):
        base = self.mapped()
        (self.root / "src/app/page.tsx").rename(self.root / "private-name")
        status, report = self.planned(base, self.commit())
        self.assertEqual(status, 1)
        self.assertIn("missing 1", report)
        self.assertNotIn("private-name", report)

    def test_invalid_map_reference_is_not_a_pass(self):
        base = self.mapped()
        path = self.root / ".github/archify/doors.json"
        path.write_text(path.read_text().replace("src/app/page.tsx", "src/missing.ts"))
        with self.assertRaisesRegex(ValueError, "missing source"):
            self.planned(base, self.commit())

    def test_removing_only_a_door_marker_requires_review(self):
        base = self.mapped()
        (self.root / "tools/iso23953/door-kiosk.js").write_text("unrelated")
        status, report = self.planned(base, self.commit())
        self.assertEqual(status, 1)
        self.assertIn("missing door signals 1", report)

    def test_platform_inventory_and_relationships(self):
        self.assertEqual(set(review.MAPS), {
            "platform", "operations", "access", "laboratory", "continuity", "doors", "telemetry"
        })
        for name in ("platform", "operations", "access", "laboratory", "continuity"):
            ir = json.loads((TOOL / f"{name}.json").read_bytes())
            parts = ir["components"]
            ids = {part["id"] for part in parts}
            self.assertEqual(len(ids), len(parts))
            self.assertEqual(len({(p["row"], p["col"]) for p in parts}), len(parts))
            self.assertEqual({edge[k] for edge in ir["connections"] for k in ("from", "to")}, ids)
            for view in ir["meta"]["views"]:
                self.assertTrue(set(view["focus"]) <= ids)
                self.assertTrue(view["focus"])

    def test_archify_baseline_register(self):
        path = ROOT / "docs/audits/archify-69fb40e9.md"
        register = path.read_text(encoding="utf-8")
        rows = re.findall(r"^- `((?:COMP|COUP)-[0-9a-f]{12})` .+$", register, re.M)
        self.assertEqual(len(rows), 156)
        self.assertEqual(len(set(rows)), 156)
        self.assertEqual(sum(key.startswith("COMP-") for key in rows), 148)
        # SHA-256 of the sorted warning identifiers from both pinned findings files.
        digest = hashlib.sha256("\n".join(sorted(rows)).encode()).hexdigest()
        self.assertEqual(digest, "b8a50446bd22bee8bfc7ba0769b30468793607462674862cd567261f6ed27584")
        self.assertEqual(register.count("/blob/69fb40e948374bbb0dede6006256fed283a08750/"), 156)
        sections = re.split(r"^## P[123] · ", register, flags=re.M)[1:]
        self.assertEqual([s.count("- `COMP-") + s.count("- `COUP-") for s in sections], [29, 101, 26])
