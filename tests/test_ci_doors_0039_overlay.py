"""#2481. Rebuild from both historical commits offline in the full-history CI checkout."""

from __future__ import annotations

import ast
import hashlib
import os
from pathlib import Path
import runpy
import subprocess
import sys
import tempfile
import unittest


ROOT = Path(__file__).resolve().parents[1]
TOOL = ROOT / "docs/operations/doors-0039/build_overlay.py"
BASE = "75ceb4654afbc0e7ae8b59ee5cbbb76917eb1045"
DOORS = "d2f8a457b8da5e98efbc0a3586a0a8bec3645f1c"
EXPECTED = {
    "api.py": "6f9c03c5dfce5ec9ea23516d46e9be4765e89ad327e81201f3f422cd1de3abe3",
    "repository.py": "98c3fa99e85837054ba8d6305ef3ae7ff8587149285b540d67a50dd67eab85a6",
    "schemas.py": "e0810e94e9f87e92936f44cfc93304e2300a77450c78090a2e5a3c1b7c9d40d8",
}
build_overlay = runpy.run_path(str(TOOL))["build"]


class OverlayTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.inputs = {}
        for revision in (BASE, DOORS):
            for name in EXPECTED:
                cls.inputs[revision, name] = subprocess.check_output(
                    ["git", "show", f"{revision}:services/telemetry-service/app/sessions/{name}"],
                    cwd=ROOT,
                    env={**os.environ, "GIT_NO_LAZY_FETCH": "1"},
                )

    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        root = Path(temp.name)
        self.base, self.doors, self.out = root / BASE, root / DOORS, root / "output"
        for (revision, name), data in self.inputs.items():
            path = root / revision / "app" / "sessions" / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(data)

    def test_cli_produces_exactly_three_pinned_files(self):
        # New and pre-created empty output directories are equivalent.
        second = self.out.with_name("second")
        second.mkdir()
        for directory in (self.out, second):
            subprocess.run(
                [sys.executable, "-I", "-B", str(TOOL), "--base-service", str(self.base),
                 "--door-service", str(self.doors), "--output", str(directory)],
                check=True,
            )
            actual = {p.name: hashlib.sha256(p.read_bytes()).hexdigest() for p in directory.iterdir()}
            self.assertEqual(actual, EXPECTED)
        for (revision, name), data in self.inputs.items():
            self.assertEqual((self.out.parent / revision / "app" / "sessions" / name).read_bytes(), data)

    def test_every_input_is_checked_before_writing(self):
        for (revision, name), data in self.inputs.items():
            with self.subTest(revision=revision, name=name):
                path = self.out.parent / revision / "app" / "sessions" / name
                path.write_bytes(data + b"\n")
                with self.assertRaisesRegex(ValueError, "SHA-256"):
                    build_overlay(self.base, self.doors, self.out)
                self.assertFalse(self.out.exists())
                path.write_bytes(data)

    def test_existing_output_is_never_replaced(self):
        self.out.mkdir()
        sentinel = self.out / "keep"
        sentinel.write_bytes(b"original")
        with self.assertRaisesRegex(ValueError, "empty directory"):
            build_overlay(self.base, self.doors, self.out)
        self.assertEqual(list(self.out.iterdir()), [sentinel])
        self.assertEqual(sentinel.read_bytes(), b"original")

    def test_only_door_patches_receive_new_audit_and_noop_rules(self):
        build_overlay(self.base, self.doors, self.out)
        repository = (self.out / "repository.py").read_text(encoding="utf-8")
        original = self.inputs[BASE, "repository.py"].decode()
        patch = next(node for node in ast.walk(ast.parse(original))
                     if isinstance(node, ast.FunctionDef) and node.name == "patch")
        # The deployed patch ends its transaction with the assignment loop,
        # revision increment and timestamp. Keep those same three statements.
        transaction = next(node for node in ast.walk(patch)
                           if isinstance(node, ast.With) and isinstance(node.body[-1], ast.Assign))
        condition = ast.parse('"door_program" in payload.model_fields_set', mode="eval").body
        guarded = next(node for node in ast.walk(ast.parse(repository))
                       if isinstance(node, ast.If) and ast.dump(node.test) == ast.dump(condition))
        self.assertEqual([ast.dump(node) for node in guarded.orelse],
                         [ast.dump(node) for node in transaction.body[-3:]])
        self.assertIn("session_metadata_updated", ast.unparse(guarded.body))
        self.assertEqual(repository.split("    def transition(", 1)[1], original.split("    def transition(", 1)[1])
        self.assertNotIn("with_server_time", (self.out / "api.py").read_text(encoding="utf-8"))
        self.assertNotIn("client_occurred_at", (self.out / "schemas.py").read_text(encoding="utf-8"))


if __name__ == "__main__":
    unittest.main()
