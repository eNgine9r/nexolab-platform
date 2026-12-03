import threading
import unittest
from datetime import datetime, timedelta, timezone
from github_panel import GithubPoller, panel, project, REPO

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


if __name__ == "__main__":
    unittest.main()
