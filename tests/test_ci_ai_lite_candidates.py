"""#2362 AI-03b: the pinned model candidates and the measured server memory."""
from __future__ import annotations

import importlib.util
import json
import re
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
CANDIDATES = ROOT / "docs" / "benchmarks" / "ai-lite" / "candidates.json"
WORKFLOW = ROOT / ".github" / "workflows" / "ai-lite-benchmark.yml"
SPEC = importlib.util.spec_from_file_location("ai_lite_benchmark", ROOT / "scripts" / "ai-lite-benchmark.py")
bench = importlib.util.module_from_spec(SPEC)
assert SPEC.loader is not None
sys.modules[SPEC.name] = bench
SPEC.loader.exec_module(bench)

MiB = 1024 * 1024


class CandidateTests(unittest.TestCase):
    def setUp(self) -> None:
        self.spec = json.loads(CANDIDATES.read_text(encoding="utf-8"))
        self.models = self.spec["models"]

    def test_every_candidate_is_pinned(self) -> None:
        ids = [model["id"] for model in self.models]
        self.assertEqual(len(ids), len(set(ids)))
        for model in self.models:
            with self.subTest(model=model["id"]):
                self.assertRegex(model["sha256"], r"^[0-9a-f]{64}$")
                self.assertGreater(model["bytes"], 0)
                repository = model["source"].split(" ")[0]
                self.assertEqual(model["url"], f"https://huggingface.co/{repository}/resolve/main/{model['file']}")
                self.assertTrue(model["file"].endswith(".gguf"))
                self.assertIn(model["licence"], {"apache-2.0", "gemma", "llama3.2"})

    def test_the_budget_flag_follows_the_estimate(self) -> None:
        """size x 1.3 + 150 MiB within MemoryMax=1024M; the measured peak (server_peak_rss_mib) decides later."""
        for model in self.models:
            with self.subTest(model=model["id"]):
                self.assertEqual(model["fits_pi_budget"], model["bytes"] / MiB * 1.3 + 150 <= 1024)

    def test_the_workflow_offers_exactly_the_candidates(self) -> None:
        text = WORKFLOW.read_text(encoding="utf-8")
        block = text.split("options:", 1)[1].split("mode:", 1)[0]
        offered = re.findall(r"^\s+- ([a-z0-9._-]+)$", block, flags=re.MULTILINE)
        self.assertEqual(offered, [model["id"] for model in self.models])
        self.assertIn('--server-pid "$server_pid"', text)


class ServerMemoryTests(unittest.TestCase):
    def test_peak_and_resident_memory_are_read_in_mib(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            status = Path(directory) / "42"
            status.mkdir()
            (status / "status").write_text("Name:\tllama-server\nVmHWM:\t  1048576 kB\nVmRSS:\t   524288 kB\n",
                                           encoding="utf-8")
            self.assertEqual(bench.server_memory_mib(42, Path(directory)),
                             {"server_peak_rss_mib": 1024.0, "server_rss_mib": 512.0})

    def test_an_unknown_server_is_none_not_zero(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            self.assertEqual(bench.server_memory_mib(7, Path(directory)),
                             {"server_peak_rss_mib": None, "server_rss_mib": None})
        self.assertEqual(bench.server_memory_mib(0), {"server_peak_rss_mib": None, "server_rss_mib": None})


if __name__ == "__main__":
    unittest.main()
