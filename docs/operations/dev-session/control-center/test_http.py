"""Repeatable standard-library loopback acceptance for DCC-01."""
import http.client
import json
from pathlib import Path
import tempfile
import threading
import unittest

from datetime import datetime, timezone

from control_center import Collector, Handler, Server, checkpoint_state


class HTTPTests(unittest.TestCase):
    def test_loopback_routes_and_restrictions(self):
        with tempfile.TemporaryDirectory() as directory, Server(("127.0.0.1", 0), Handler) as server:
            server.collector = Collector(Path(directory))
            worker = threading.Thread(target=server.serve_forever, daemon=True)
            worker.start()
            try:
                def request(method, path, headers=None):
                    connection = http.client.HTTPConnection("127.0.0.1", server.server_port, timeout=3)
                    try:
                        connection.request(method, path, headers=headers or {})
                        response = connection.getresponse()
                        return response.status, dict(response.getheaders()), response.read()
                    finally:
                        connection.close()

                for path in ("/", "/tasks", "/events", "/api/status"):
                    status, headers, body = request("GET", path)
                    self.assertEqual(status, 200)
                    self.assertEqual(headers["Cache-Control"], "no-store")
                    self.assertEqual(headers["X-Content-Type-Options"], "nosniff")
                    self.assertIn("default-src 'none'", headers["Content-Security-Policy"])
                    if path == "/api/status":
                        self.assertEqual(json.loads(body)["ci"], "unknown")
                    else:
                        self.assertIn(b"Development Control Center", body)
                self.assertEqual(request("POST", "/api/status")[0], 405)
                self.assertEqual(request("GET", "/../.project/LAST_CHECKPOINT.json")[0], 404)
                self.assertEqual(request("GET", "/api/status?debug=1")[0], 404)
                self.assertEqual(request("GET", "/", {"Host": "untrusted.example"})[0], 403)
                # DCC-04B: no Serve host configured -> proxied requests are refused even with a login.
                self.assertEqual(request("GET", "/", {"Host": "edge.example.ts.net:9443", "Tailscale-User-Login": "o@example.com"})[0], 403)
                server.serve_host, server.owner_login = "edge.example.ts.net:9443", "o@example.com"
                served = {"Host": "edge.example.ts.net:9443", "X-Forwarded-For": "100.64.0.2"}
                self.assertEqual(request("GET", "/api/status", dict(served, **{"Tailscale-User-Login": "o@example.com"}))[0], 200)
                self.assertEqual(request("GET", "/", dict(served, **{"Tailscale-User-Login": "x@example.com"}))[0], 403)
                self.assertEqual(request("GET", "/", served)[0], 403)
                self.assertEqual(request("GET", "/", {"X-Forwarded-For": "100.64.0.3"})[0], 403)
            finally:
                server.shutdown()
                worker.join(3)



class TaskSelectionTests(unittest.TestCase):
    def test_checkpoint_and_in_progress_come_before_the_limit(self):
        """#2048 review: with more than 30 open entries, active work is never truncated away."""
        entries = [{"issue": 100 + index, "lifecycle": "needs_validation"} for index in range(40)]
        entries += [{"issue": 1950, "lifecycle": "needs_validation"}, {"issue": 1962, "lifecycle": "in_progress"},
                    {"issue": 1734, "lifecycle": "in_progress"}, {"issue": 7, "lifecycle": "completed"}]
        now = datetime(2026, 12, 3, tzinfo=timezone.utc)
        state = checkpoint_state({"active_work": {"issue": 1950}, "timestamp": "2026-12-03T00:00:00Z"},
                                 {"work_packages": entries}, now)
        issues = [task["issue"] for task in state["tasks"]]
        self.assertEqual(issues[:3], [1950, 1962, 1734])
        self.assertEqual(len(issues), 30)
        self.assertEqual(state["tasks_total"], 43)
        self.assertNotIn(7, issues)

    def test_the_committed_sprint_shows_the_work_in_progress(self):
        sprint = json.loads((Path(__file__).resolve().parents[4] / ".project" / "ACTIVE_SPRINT.json").read_text())
        checkpoint = json.loads((Path(__file__).resolve().parents[4] / ".project" / "LAST_CHECKPOINT.json").read_text())
        state = checkpoint_state(checkpoint, sprint, datetime.now(timezone.utc))
        shown = {task["issue"] for task in state["tasks"]}
        in_progress = {entry["issue"] for entry in sprint["work_packages"] if entry.get("lifecycle") == "in_progress"}
        self.assertTrue(in_progress <= shown, in_progress - shown)


if __name__ == "__main__":
    unittest.main()
