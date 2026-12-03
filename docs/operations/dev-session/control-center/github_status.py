#!/usr/bin/env python3
"""Optional, read-only GitHub evidence snapshot; never claims release readiness."""
import argparse
from datetime import datetime, timezone
import json
import os
import re
import subprocess
import unittest

REPO = "eNgine9r/nexolab-platform"
MAX_PRS = 5
MAX_AGE = 180
GATE = "NEXOLAB Merge Gate"
SHA = re.compile(r"[0-9a-f]{40}")


def valid_sha(value):
    return isinstance(value, str) and SHA.fullmatch(value) is not None


def valid_number(value):
    return type(value) is int and 0 < value < 10**9


def gate_status(payload, head):
    if not isinstance(payload, dict) or not valid_sha(head):
        return "unknown"
    runs = payload.get("check_runs")
    if payload.get("total_count") != 1 or not isinstance(runs, list) or len(runs) != 1:
        return "unknown"
    run = runs[0]
    if not isinstance(run, dict) or run.get("head_sha") != head or run.get("name") != GATE or run.get("app_slug") != "github-actions":
        return "unknown"
    status = run.get("status")
    if status in ("queued", "in_progress", "waiting", "requested", "pending"):
        return "pending"
    if status == "completed":
        if run.get("conclusion") == "success":
            return "success"
        if run.get("conclusion") in ("failure", "cancelled", "timed_out", "action_required", "startup_failure", "stale"):
            return "failure"
    return "unknown"


def gh_json(args):
    env = dict(os.environ)
    env.update(GH_HOST="github.com", GH_PROMPT_DISABLED="1", GH_NO_UPDATE_NOTIFIER="1", GH_NO_EXTENSION_UPDATE_NOTIFIER="1", GH_DEBUG="", NO_COLOR="1")
    try:
        result = subprocess.run(["gh", *args], stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                                stderr=subprocess.DEVNULL, timeout=8, check=True, env=env)
        if len(result.stdout) > 65536:
            return None
        return json.loads(result.stdout)
    except (OSError, subprocess.SubprocessError, ValueError, RecursionError):
        return None


def collect(reader=gh_json, now=None):
    stamp = (now or datetime.now(timezone.utc)).isoformat(timespec="seconds")
    result = {"repository": REPO, "observed_at": stamp, "state": "unavailable", "pull_requests": [], "release_ready": False}
    prs = reader(["pr", "list", "--repo", "github.com/" + REPO, "--state", "open", "--limit", str(MAX_PRS), "--json", "number,headRefOid,isDraft"])
    if not isinstance(prs, list) or len(prs) > MAX_PRS:
        return result
    seen = set()
    for pr in prs:
        if not isinstance(pr, dict) or not valid_number(pr.get("number")) or not valid_sha(pr.get("headRefOid")) or type(pr.get("isDraft")) is not bool or pr["number"] in seen:
            return result
        seen.add(pr["number"])
    result["state"] = "observed"
    for pr in prs:
        head = pr["headRefOid"]
        path = f"repos/{REPO}/commits/{head}/check-runs?check_name=NEXOLAB%20Merge%20Gate&filter=latest&per_page=100"
        payload = reader(["api", "--hostname", "github.com", "--method", "GET", path, "--jq", "{total_count,check_runs:[.check_runs[]|{name,head_sha,status,conclusion,app_slug:.app.slug}]}"])
        result["pull_requests"].append({"number": pr["number"], "head": head, "draft": pr["isDraft"], "gate": gate_status(payload, head)})
    return result


def freshness(snapshot, now):
    if not isinstance(snapshot, dict) or snapshot.get("repository") != REPO or snapshot.get("state") != "observed":
        return "unknown"
    try:
        stamp = datetime.fromisoformat(snapshot.get("observed_at", ""))
        age = (now - stamp).total_seconds()
    except (TypeError, ValueError, OverflowError):
        return "unknown"
    return "fresh" if 0 <= age <= MAX_AGE else "stale" if age > MAX_AGE else "unknown"


class Tests(unittest.TestCase):
    head = "a" * 40
    now = datetime(2026, 12, 3, 10, tzinfo=timezone.utc)

    def run_payload(self, **changes):
        run = {"name": GATE, "head_sha": self.head, "status": "completed", "conclusion": "success", "app_slug": "github-actions"}
        run.update(changes)
        return {"total_count": 1, "check_runs": [run]}

    def test_exact_head(self):
        self.assertEqual(gate_status(self.run_payload(), self.head), "success")
        for changes in ({"head_sha": "b" * 40}, {"app_slug": "untrusted"}, {"name": "other"}, {"conclusion": "skipped"}):
            self.assertEqual(gate_status(self.run_payload(**changes), self.head), "unknown")

    def test_pending_failure_missing_ambiguous(self):
        self.assertEqual(gate_status(self.run_payload(status="in_progress", conclusion=None), self.head), "pending")
        self.assertEqual(gate_status(self.run_payload(conclusion="failure"), self.head), "failure")
        self.assertEqual(gate_status(None, self.head), "unknown")
        self.assertEqual(gate_status({"total_count": 2, "check_runs": [self.run_payload()["check_runs"][0]]}, self.head), "unknown")

    def test_snapshot_redaction(self):
        responses = iter([[{"number": 1, "headRefOid": self.head, "isDraft": False, "title": "PRIVATE"}], self.run_payload()])
        result = collect(lambda _: next(responses), self.now)
        self.assertEqual(result["pull_requests"][0]["gate"], "success")
        self.assertNotIn("PRIVATE", json.dumps(result))
        self.assertFalse(result["release_ready"])
        self.assertEqual(freshness(result, self.now), "fresh")
        self.assertEqual(freshness(result, datetime(2026, 12, 3, 10, 4, tzinfo=timezone.utc)), "stale")
        self.assertEqual(freshness(result, datetime(2026, 12, 3, 9, 59, tzinfo=timezone.utc)), "unknown")

    def test_empty_vs_unavailable(self):
        self.assertEqual(collect(lambda _: [], self.now)["state"], "observed")
        for value in (None, {}, [{"number": 1, "headRefOid": "bad", "isDraft": False}]):
            self.assertEqual(collect(lambda _: value, self.now)["state"], "unavailable")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--collect", action="store_true", help="Use existing authorized gh access")
    parser.add_argument("--self-test", action="store_true")
    args = parser.parse_args()
    if args.self_test:
        return 0 if unittest.TextTestRunner(verbosity=2).run(unittest.defaultTestLoader.loadTestsFromTestCase(Tests)).wasSuccessful() else 1
    result = collect() if args.collect else collect(lambda _: None)
    print(json.dumps(result, indent=2))
    return 0 if result["state"] == "observed" else 1


if __name__ == "__main__":
    raise SystemExit(main())
