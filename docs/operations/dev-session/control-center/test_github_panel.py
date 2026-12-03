import threading
import http.client
import json
import tempfile
from pathlib import Path
import unittest
from datetime import datetime, timedelta, timezone
from github_panel import GithubPoller, panel, project, REPO
from control_center import Collector, Handler, Server

NOW = datetime(2026, 12, 3, 10, tzinfo=timezone.utc)


def snapshot():
    return {"repository": REPO, "state": "observed", "observed_at": NOW.isoformat(),
            "pull_requests": [{"number": 17, "head": "a" * 40, "draft": False, "gate": "success", "title": "PRIVATE"}]}


class Tests(unittest.TestCase):
    def test_fresh_and_stale(self):
        fresh = project(snapshot(), NOW)
        self.assertEqual(fresh["state"], "fresh")
        self.assertIn("PASS", panel(fresh))
        self.assertNotIn("PRIVATE", str(fresh))
        stale = project(snapshot(), NOW + timedelta(seconds=181))
        self.assertEqual(stale["state"], "stale")
        self.assertEqual(stale["pull_requests"][0]["gate"], "unknown")
        self.assertNotIn("PASS", panel(stale))

    def test_disabled_and_invalid(self):
        self.assertEqual(GithubPoller().view()["state"], "disabled")
        self.assertEqual(project(snapshot(), NOW - timedelta(seconds=1))["state"], "unavailable")
        raw = snapshot()
        raw["pull_requests"][0]["head"] = "<script>"
        self.assertEqual(project(raw, NOW)["state"], "unavailable")
        raw = snapshot()
        raw["pull_requests"].append(raw["pull_requests"][0])
        self.assertEqual(project(raw, NOW)["state"], "unavailable")

    def test_empty_and_nonblocking_worker(self):
        raw = snapshot()
        raw["pull_requests"] = []
        self.assertEqual(project(raw, NOW)["state"], "fresh")
        entered, release = threading.Event(), threading.Event()
        calls = []
        def fetch():
            calls.append(1)
            entered.set()
            release.wait(3)
            return snapshot()
        poller = GithubPoller(fetch)
        try:
            poller.start()
            self.assertTrue(entered.wait(2))
            poller.start()
            self.assertEqual(poller.view(NOW)["state"], "unavailable")
            self.assertEqual(len(calls), 1)
        finally:
            release.set()
            poller.close()
        self.assertEqual(poller.view(NOW)["state"], "fresh")
        self.assertEqual(len(calls), 1)


    def test_dashboard_routes_during_poll(self):
        entered, release = threading.Event(), threading.Event()
        raw = snapshot()
        raw["observed_at"] = datetime.now(timezone.utc).isoformat()
        def fetch():
            entered.set()
            release.wait(5)
            return raw
        poller = GithubPoller(fetch)
        with tempfile.TemporaryDirectory() as directory, Server(("127.0.0.1", 0), Handler) as server:
            server.collector = Collector(Path(directory), poller)
            worker = threading.Thread(target=server.serve_forever, daemon=True)
            worker.start()
            def request(path, method="GET", headers=None):
                conn = http.client.HTTPConnection("127.0.0.1", server.server_port, timeout=2)
                try:
                    conn.request(method, path, headers=headers or {})
                    response = conn.getresponse()
                    return response.status, response.read().decode()
                finally:
                    conn.close()
            try:
                poller.start()
                self.assertTrue(entered.wait(2))
                self.assertEqual(json.loads(request("/api/status")[1])["github"]["state"], "unavailable")
                self.assertIn("Недоступно", request("/")[1])
                release.set()
                poller.close()
                for path in ("/", "/tasks"):
                    code, body = request(path)
                    self.assertEqual(code, 200)
                    self.assertIn("PR #17", body)
                    self.assertIn("PASS", body)
                    self.assertNotIn("PRIVATE", body)
                data = json.loads(request("/api/status")[1])
                self.assertEqual(data["github"]["state"], "fresh")
                self.assertEqual(data["github"]["pull_requests"][0]["gate"], "success")
                self.assertEqual(request("/api/status", "POST")[0], 405)
                self.assertEqual(request("/", headers={"Host": "untrusted.example"})[0], 403)
            finally:
                release.set()
                poller.close()
                server.shutdown()
                worker.join(3)


if __name__ == "__main__":
    unittest.main()
