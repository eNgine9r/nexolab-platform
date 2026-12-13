"""#2330: the unified-frontend probe is read-only, stays on the host's LAN and never reports identifiers."""

from __future__ import annotations

import importlib.util
import json
import sys
import threading
import unittest
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PROBE = ROOT / "docs/operations/unified-frontend/frontend-runtime-probe.py"
ADR = ROOT / "docs/adr/0013-unified-frontend-runtime.md"


def load():
    spec = importlib.util.spec_from_file_location("frontend_runtime_probe", PROBE)
    module = importlib.util.module_from_spec(spec)
    assert spec.loader is not None
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    return module


probe = load()


class Handler(BaseHTTPRequestHandler):
    methods: list[str] = []

    def do_GET(self) -> None:  # noqa: N802
        Handler.methods.append("GET")
        if self.path == "/redirect":
            self.send_response(302)
            self.send_header("Location", "http://8.8.8.8/api/runtime-identity")
            self.send_header("Content-Length", "0")
            self.end_headers()
            return
        body = json.dumps({"source_commit": "ce27c7ff4069132436ae76c952e7df9ab10f0d0d"}).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *_args) -> None:
        pass


class FrontendRuntimeProbeTests(unittest.TestCase):
    def test_only_http_to_loopback_or_private_addresses(self) -> None:
        for url in ("http://127.0.0.1:3105/api/runtime-identity", "http://172.18.48.66:3000/x",
                    "http://192.168.1.10/x", "http://[::1]:3105/x"):
            self.assertTrue(probe.allowed_url(url), url)
        for url in ("https://127.0.0.1/x", "http://nexolab-edge-01.tail7f9b04.ts.net/", "http://8.8.8.8/x",
                    "http://user:pw@127.0.0.1/x", "http://100.113.204.81/x", "ftp://127.0.0.1/x"):
            self.assertFalse(probe.allowed_url(url), url)
        with self.assertRaises(ValueError):
            probe.timed_get("http://8.8.8.8/")
        self.assertEqual(probe.main(["--target", "https://example.org/"]), 64)

    def test_latency_and_commit_with_get_only(self) -> None:
        server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            url = f"http://127.0.0.1:{server.server_address[1]}/api/runtime-identity"
            result = probe.probe_target(url, 3)
        finally:
            server.shutdown()
            server.server_close()
        self.assertTrue(result["reachable"])
        self.assertEqual(result["status"], 200)
        self.assertEqual(result["source_commit"], "ce27c7ff4069")
        self.assertIsNotNone(result["latency_ms_median"])
        self.assertEqual(set(Handler.methods), {"GET"})
        # #2331 review: a redirect off the host's LAN is reported, never followed
        server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            elapsed, status, body = probe.timed_get(f"http://127.0.0.1:{server.server_address[1]}/redirect", 2.0)
        finally:
            server.shutdown()
            server.server_close()
        self.assertEqual((status, body), (302, b""))
        self.assertIsNotNone(elapsed)
        # an unreachable runtime is reported, not raised
        self.assertFalse(probe.probe_target("http://127.0.0.1:9/x", 1)["reachable"])

    def test_telemetry_freshness_keeps_no_identifiers(self) -> None:
        health = {"status": "ok", "node_id": "edge-01", "mqtt_connected": True, "queue_depth": 0,
                  "last_sample_at": "2026-12-12T12:59:58Z", "last_publish_at": "2026-12-12T12:59:59Z",
                  "acquisition_registry": {"targets": [{"port": "/dev/serial/by-id/usb-X"}]},
                  "latest_values": [{"channel_id": "rs485:1-S01"}]}
        result = probe.telemetry_freshness(health, datetime(2026, 12, 12, 13, 0, tzinfo=timezone.utc))
        self.assertEqual(result, {"status": "ok", "mqtt_connected": True, "queue_depth": 0,
                                  "last_sample_age_s": 2.0, "last_publish_age_s": 1.0})
        self.assertNotIn("edge-01", json.dumps(result))
        self.assertNotIn("serial", json.dumps(result))

    def test_process_and_memory_parsing(self) -> None:
        stat = "3576 (next-server (v1) 6.3) S 1 3576 3576 0 -1 4194560 1 0 0 0 4000 452 0 0 20 0 11 0 1 1 1"
        status = "Name:\tnext-server\nVmRSS:\t   70000 kB\n"
        self.assertEqual(probe.process_row(stat, status, 100), {"rss_bytes": 70000 * 1024, "cpu_seconds": 44.52})
        memory = probe.meminfo("MemTotal: 4000 kB\nMemAvailable: 1000 kB\nSwapTotal: 2000 kB\nSwapFree: 500 kB\n")
        self.assertEqual(memory, {"mem_total_bytes": 4000 * 1024, "mem_used_bytes": 3000 * 1024,
                                  "swap_used_bytes": 1500 * 1024})

    def test_probe_writes_nothing_and_sends_no_body(self) -> None:
        source = PROBE.read_text(encoding="utf-8")
        self.assertNotRegex(source, r"(?<![\w.])open\(")  # urllib's urlopen only
        for forbidden in ("write_text", "write_bytes", "subprocess", "method=\"POST\"", "data="):
            self.assertNotIn(forbidden, source)

    def test_adr_keeps_the_offline_fallback_and_the_approval_gates(self) -> None:
        text = ADR.read_text(encoding="utf-8")
        self.assertIn("- Status: Proposed", text)
        self.assertIn("never `tailscale0`", text)
        self.assertIn("works with the WAN down", text)
        self.assertIn("owner (irreversible deletion)", text)
        self.assertIn("No route bypasses authentication", text)


if __name__ == "__main__":
    unittest.main()
