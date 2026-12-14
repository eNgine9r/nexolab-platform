"""#2362 AI-03b: the pinned model candidates and the measured server memory.
#2458 AI-03c: the benchmark's systemd scope carries the AI runtime unit's limits, and the harness checks them."""
from __future__ import annotations

import configparser
import contextlib
import importlib.util
import io
import json
import re
import sys
import tempfile
import threading
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
CANDIDATES = ROOT / "docs" / "benchmarks" / "ai-lite" / "candidates.json"
WORKFLOW = ROOT / ".github" / "workflows" / "ai-lite-benchmark.yml"
UNIT = ROOT / "docs" / "operations" / "ai-runtime" / "nexolab-ai-runtime.service"
RUNTIME = ROOT / "docs" / "operations" / "ai-runtime" / "nexolab-ai-runtime.py"


def load(name: str, path: Path):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    assert spec.loader is not None
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    return module


bench = load("ai_lite_benchmark", ROOT / "scripts" / "ai-lite-benchmark.py")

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



UNKNOWN_SERVER = {"server_peak_rss_mib": None, "server_rss_mib": None, "server_rss_anon_mib": None,
                  "server_rss_file_mib": None}


class ServerMemoryTests(unittest.TestCase):
    def test_peak_and_resident_memory_are_read_in_mib(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            status = Path(directory) / "42"
            status.mkdir()
            (status / "status").write_text(
                "Name:\tllama-server\nVmHWM:\t  1048576 kB\nVmRSS:\t   524288 kB\nRssAnon:\t  409600 kB\n"
                "RssFile:\t  114688 kB\n", encoding="utf-8")
            self.assertEqual(bench.server_memory_mib(42, Path(directory)),
                             {"server_peak_rss_mib": 1024.0, "server_rss_mib": 512.0, "server_rss_anon_mib": 400.0,
                              "server_rss_file_mib": 112.0})

    def test_an_unknown_server_is_none_not_zero(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            self.assertEqual(bench.server_memory_mib(7, Path(directory)), UNKNOWN_SERVER)
        self.assertEqual(bench.server_memory_mib(0), UNKNOWN_SERVER)


def unit_value(text: str, key: str) -> str:
    parser = configparser.ConfigParser(strict=False, interpolation=None)
    parser.optionxform = str  # keep the case of systemd keys
    parser.read_string(text)
    return parser["Service"][key]


def systemd_bytes(value: str) -> int:
    """systemd sizes are base 1024: 900M is 900 MiB."""
    units = {"K": 1024, "M": MiB, "G": 1024 * MiB}
    return int(value[:-1]) * units[value[-1]] if value[-1] in units else int(value)


def write_cgroup(directory: Path, *, limits: dict, peak: int, events: dict, stat: dict) -> None:
    for name, value in limits.items():
        (directory / name).write_text(value + "\n", encoding="utf-8")
    (directory / "memory.peak").write_text(f"{peak}\n", encoding="utf-8")
    (directory / "memory.current").write_text(f"{peak // 2}\n", encoding="utf-8")
    (directory / "memory.events").write_text("".join(f"{k} {v}\n" for k, v in events.items()), encoding="utf-8")
    (directory / "memory.stat").write_text("".join(f"{k} {v}\n" for k, v in stat.items()), encoding="utf-8")
    (directory / "cpu.stat").write_text("usage_usec 9000000\nnr_throttled 12\nthrottled_usec 2500000\n",
                                        encoding="utf-8")


PI_FILES = {"memory.max": "1073741824", "memory.high": "943718400", "memory.swap.max": "0", "cpu.max": "100000 100000"}
EVENTS = {"low": 0, "high": 3, "max": 1, "oom": 0, "oom_kill": 0, "oom_group_kill": 0}
STAT = {"anon": 600 * MiB, "file": 300 * MiB, "file_mapped": 290 * MiB, "shmem": 0, "kernel": 8 * MiB,
        "unevictable": 0, "workingset_refault_file": 1234, "pgmajfault": 56}


class RuntimeLimitTests(unittest.TestCase):
    """#2458: the scope's limits are the runtime unit's, never looser, and the run proves they were in force."""

    def test_the_pi_runtime_limits_are_the_runtime_units(self) -> None:
        text = UNIT.read_text(encoding="utf-8")
        quota = unit_value(text, "CPUQuota")
        self.assertEqual(quota, "100%")
        expected = {
            "memory.max": str(systemd_bytes(unit_value(text, "MemoryMax"))),
            "memory.high": str(systemd_bytes(unit_value(text, "MemoryHigh"))),
            "memory.swap.max": str(systemd_bytes(unit_value(text, "MemorySwapMax"))),
            "cpu.max": f"{int(quota[:-1]) * 1000} 100000",
        }
        self.assertEqual(bench.CGROUP_LIMITS["pi-runtime"], expected)
        workflow = WORKFLOW.read_text(encoding="utf-8")
        self.assertIn(
            f"-p CPUQuota={quota} -p MemoryHigh={unit_value(text, 'MemoryHigh')} "
            f"-p MemoryMax={unit_value(text, 'MemoryMax')} -p MemorySwapMax={unit_value(text, 'MemorySwapMax')}",
            workflow)
        self.assertIn('--limits "$LIMITS"', workflow)
        self.assertIn("default: pi-runtime", workflow)

    def test_the_time_limits_are_the_runtimes(self) -> None:
        runtime = load("nexolab_ai_runtime_for_benchmark", RUNTIME)
        self.assertEqual(bench.GENERATION_TIMEOUT_S, runtime.GENERATION_TIMEOUT_S)
        self.assertEqual(bench.START_TIMEOUT_S, runtime.START_TIMEOUT_S)

    def test_the_server_stays_on_loopback_without_tools(self) -> None:
        workflow = WORKFLOW.read_text(encoding="utf-8")
        self.assertIn("--host 127.0.0.1 --port 8095", workflow)
        self.assertNotIn("0.0.0.0", workflow)
        self.assertIn("http://127.0.0.1:8095", workflow)
        # the model gets no tool to execute: no request carries a tools or functions field
        source = (ROOT / "scripts" / "ai-lite-benchmark.py").read_text(encoding="utf-8")
        self.assertNotIn('"tools"', source)
        self.assertNotIn('"functions"', source)
        with self.assertRaises(SystemExit):
            bench.loopback_only("http://192.0.2.10:8095")

    def test_cgroup_evidence_is_read_and_the_limits_verified(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            cgroup = Path(directory)
            write_cgroup(cgroup, limits=PI_FILES, peak=1000 * MiB, events=EVENTS, stat=STAT)
            sampler = bench.CgroupSampler(cgroup)
            sampler.sample()
            report = bench.cgroup_report(cgroup, "pi-runtime", sampler)
        self.assertTrue(report["limits_verified"])
        self.assertEqual(report["memory_peak_mib"], 1000.0)
        self.assertEqual(report["memory_events"], EVENTS)
        self.assertEqual(report["memory_stat_end_mib"]["anon"], 600.0)
        self.assertEqual(report["memory_stat_end_mib"]["file"], 300.0)
        self.assertEqual(report["workingset_refault_file"], 1234)
        self.assertEqual(report["pgmajfault"], 56)
        self.assertEqual(report["cpu_nr_throttled"], 12)
        self.assertEqual(report["cpu_throttled_s"], 2.5)
        self.assertEqual(report["sampled_peak_mib"], {"current": 500.0, "anon": 600.0, "file": 300.0})

    def test_claimed_limits_that_were_not_in_force_are_not_verified(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            cgroup = Path(directory)
            looser = {**PI_FILES, "memory.max": str(2048 * MiB)}
            write_cgroup(cgroup, limits=looser, peak=1500 * MiB, events=EVENTS, stat=STAT)
            self.assertFalse(bench.cgroup_report(cgroup, "pi-runtime")["limits_verified"])
            self.assertFalse(bench.cgroup_report(cgroup, "unlimited")["limits_verified"])
            # unreadable files never verify anything
            self.assertFalse(bench.cgroup_report(cgroup / "missing", "pi-runtime")["limits_verified"])

    def test_the_server_log_gives_llama_cpp_buffers(self) -> None:
        log = (
            "0.00.1 I load_tensors:   CPU_Mapped model buffer size =   896.04 MiB\n"
            "0.00.2 I load_tensors:   CPU_REPACK model buffer size =   243.10 MiB\n"
            "0.00.3 I llama_kv_cache:        CPU KV buffer size =   119.00 MiB\n"
            "0.00.4 I llama_context:        CPU compute buffer size =    38.52 MiB\n"
            "0.00.5 I slot print_timing: id  0 | task 0 | prompt eval time =   1.0 ms\n"
        )
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "server.log"
            path.write_text(log, encoding="utf-8")
            parsed = bench.server_log_memory(path)
        self.assertEqual([(b["buffer"], b["kind"], b["mib"]) for b in parsed["buffers"]], [
            ("CPU_Mapped", "model", 896.04), ("CPU_REPACK", "model", 243.1), ("CPU", "KV", 119.0),
            ("CPU", "compute", 38.52)])
        self.assertEqual(len(parsed["load_lines"]), 4)
        self.assertEqual(bench.server_log_memory(Path("/nonexistent/server.log")), {"buffers": None, "load_lines": []})

    def test_the_runtime_time_limits_are_judged(self) -> None:
        results = [{"seconds": 12.0, "error": None}, {"seconds": 45.5, "error": "TimeoutError"}]
        summary = bench.runtime_limits_summary(results, [12.0], 61.0)
        self.assertEqual(summary, {"latency_max_s": 12.0, "requests_over_generation_timeout": 1,
                                   "ready_seconds": 61.0, "start_within_timeout": False})
        self.assertTrue(bench.runtime_limits_summary([], [], 59.9)["start_within_timeout"])
        self.assertIsNone(bench.runtime_limits_summary([], [], None)["start_within_timeout"])


class FakeModelServer(BaseHTTPRequestHandler):
    answer = "Мінімальна температура 115-2 становила -0.6 °C."

    def do_POST(self) -> None:  # noqa: N802
        self.rfile.read(int(self.headers["Content-Length"]))
        body = json.dumps({"choices": [{"message": {"content": self.answer}}],
                           "timings": {"prompt_per_second": 40.0, "predicted_per_second": 8.0}}).encode()
        self.send_response(200)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *_args) -> None:
        pass


class HarnessExitTests(unittest.TestCase):
    """#2458: a run under limits that were not in force, or with a server that never became ready, fails."""

    def run_main(self, directory: Path, *extra: str, server: str = "http://127.0.0.1:9") -> tuple[int, dict]:
        model = directory / "model.gguf"
        model.write_bytes(b"GGUF")
        output = directory / "report.json"
        argv = ["ai-lite-benchmark.py", "--server", server, "--model-file", str(model), "--engine", "test",
                "--output", str(output), "--mode", "explain", "--limit", "2", *extra]
        with mock.patch.object(sys, "argv", argv), contextlib.redirect_stdout(io.StringIO()):
            code = bench.main()
        return code, json.loads(output.read_text(encoding="utf-8"))

    def test_a_server_that_never_became_ready_keeps_the_evidence_and_fails(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            cgroup = Path(directory) / "scope"
            cgroup.mkdir()
            write_cgroup(cgroup, limits=PI_FILES, peak=1024 * MiB, events={**EVENTS, "oom_kill": 1}, stat=STAT)
            (Path(directory) / "server.exit").write_text("137\n", encoding="utf-8")
            code, report = self.run_main(Path(directory), "--cgroup", str(cgroup), "--limits", "pi-runtime",
                                         "--ready-seconds", "-1", "--server-exit-file",
                                         str(Path(directory) / "server.exit"))
        self.assertEqual(code, 1)
        self.assertFalse(report["summary"]["server_ready"])
        self.assertEqual(report["summary"]["server_exit_code"], 137)
        self.assertEqual(report["cgroup"]["memory_events"]["oom_kill"], 1)
        self.assertEqual(report["results"], [])

    def test_limits_that_were_not_in_force_fail_a_complete_run(self) -> None:
        httpd = ThreadingHTTPServer(("127.0.0.1", 0), FakeModelServer)
        threading.Thread(target=httpd.serve_forever, daemon=True).start()
        server = f"http://127.0.0.1:{httpd.server_address[1]}"
        try:
            with tempfile.TemporaryDirectory() as directory:
                cgroup = Path(directory) / "scope"
                cgroup.mkdir()
                write_cgroup(cgroup, limits=CGROUP_UNLIMITED, peak=1500 * MiB, events=EVENTS, stat=STAT)
                code, report = self.run_main(Path(directory), "--cgroup", str(cgroup), "--limits", "pi-runtime",
                                             "--ready-seconds", "3.5", server=server)
                self.assertEqual(code, 3)
                self.assertFalse(report["cgroup"]["limits_verified"])
                self.assertEqual(report["summary"]["errors"], 0)
                self.assertEqual(report["summary"]["generation_tokens_per_s_p50"], 8.0)

                write_cgroup(cgroup, limits=PI_FILES, peak=900 * MiB, events=EVENTS, stat=STAT)
                code, report = self.run_main(Path(directory), "--cgroup", str(cgroup), "--limits", "pi-runtime",
                                             "--ready-seconds", "3.5", server=server)
                self.assertTrue(report["cgroup"]["limits_verified"])
                self.assertTrue(report["summary"]["start_within_timeout"])
                self.assertGreater(report["cgroup"]["samples"], 0)
                self.assertIn(code, (0, 2))  # the scoring decides; the limits no longer fail it
        finally:
            httpd.shutdown()
            httpd.server_close()


CGROUP_UNLIMITED = {"memory.max": "max", "memory.high": "max", "memory.swap.max": "max", "cpu.max": "max 100000"}


if __name__ == "__main__":
    unittest.main()
