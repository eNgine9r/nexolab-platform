#!/usr/bin/env python3
"""Offline structural audit of one Claude settings file; never executes hooks."""

import argparse
import json
import os
from pathlib import Path
import stat
import tempfile
import unittest

LIMIT = 256 * 1024
TARGETS = (
    ("permission", "Notification", "permission_prompt"),
    ("elicitation", "Notification", "elicitation_dialog"),
    ("turn_end", "Stop", ""),
    ("rate_limit", "StopFailure", "rate_limit"),
    ("other_api_error", "StopFailure", "server_error"),
)


def load(path):
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    with os.fdopen(fd, "rb") as stream:
        if not stat.S_ISREG(os.fstat(stream.fileno()).st_mode):
            raise ValueError("not a regular file")
        raw = stream.read(LIMIT + 1)
    if len(raw) > LIMIT:
        raise ValueError("too large")
    return json.loads(raw)


def audit(settings):
    if not isinstance(settings, dict) or not isinstance(settings.get("hooks"), dict):
        raise ValueError("invalid settings")
    hooks = settings["hooks"]
    counts = {}
    unknown = 0
    for label, event, sample in TARGETS:
        groups = hooks.get(event, [])
        if not isinstance(groups, list):
            raise ValueError("invalid groups")
        count = 0
        for group in groups:
            if not isinstance(group, dict) or not isinstance(group.get("hooks"), list):
                raise ValueError("invalid group")
            matcher = group.get("matcher", "")
            if not isinstance(matcher, str):
                raise ValueError("invalid matcher")
            # Recognize only a bounded, known subset; never evaluate arbitrary regex.
            matches = event == "Stop" or matcher in ("", "*", ".*") or matcher == sample
            if event == "StopFailure" and matcher == "^(?!rate_limit$).*":
                matches = sample != "rate_limit"
            elif not matches and matcher not in {x[2] for x in TARGETS}:
                unknown += 1
            if matches:
                count += sum(
                    isinstance(h, dict) and h.get("type") == "command"
                    and isinstance(h.get("command"), str) and bool(h["command"].strip())
                    for h in group["hooks"]
                )
        counts[label] = count
    return {"sample_command_counts": counts, "unclassified_matcher_checks": unknown,
            "one_handler_per_sample": all(n == 1 for n in counts.values()),
            "delivery_verified": False, "release_ready": False}


def inspect(path):
    try:
        return audit(load(path))
    except (OSError, ValueError, UnicodeError, RecursionError):
        return {"error": "settings_unreadable_or_invalid", "delivery_verified": False,
                "release_ready": False}


class Tests(unittest.TestCase):
    def fixture(self):
        command = {"type": "command", "command": "SYNTHETIC_PRIVATE_TEXT"}
        def group(matcher):
            return {"matcher": matcher, "hooks": [command]}
        return {"hooks": {"Notification": [group("permission_prompt"), group("elicitation_dialog")],
                          "Stop": [group("")], "StopFailure": [group("rate_limit"), group("^(?!rate_limit$).*")]}}

    def test_coverage_and_redaction(self):
        result = audit(self.fixture())
        self.assertTrue(result["one_handler_per_sample"])
        self.assertFalse(result["delivery_verified"])
        self.assertFalse(result["release_ready"])
        self.assertNotIn("SYNTHETIC_PRIVATE_TEXT", json.dumps(result))

    def test_missing_and_duplicate(self):
        settings = self.fixture()
        groups = settings["hooks"]["Notification"]
        groups.pop(0)
        self.assertFalse(audit(settings)["one_handler_per_sample"])
        groups.extend([groups[0]])
        self.assertEqual(audit(settings)["sample_command_counts"]["elicitation"], 2)

    def test_bad_files(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "settings.json"
            self.assertIn("error", inspect(path))
            for content in (b"invalid SYNTHETIC_PRIVATE_TEXT", b" " * (LIMIT + 1)):
                path.write_bytes(content)
                result = inspect(path)
                self.assertIn("error", result)
                self.assertNotIn("SYNTHETIC_PRIVATE_TEXT", json.dumps(result))
            path.write_text(json.dumps(self.fixture()), encoding="utf-8")
            self.assertTrue(inspect(path)["one_handler_per_sample"])


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--settings", type=Path, default=Path.home() / ".claude/settings.json")
    parser.add_argument("--self-test", action="store_true")
    args = parser.parse_args()
    if args.self_test:
        suite = unittest.defaultTestLoader.loadTestsFromTestCase(Tests)
        return 0 if unittest.TextTestRunner(verbosity=2).run(suite).wasSuccessful() else 1
    result = inspect(args.settings)
    print(json.dumps(result, indent=2))
    return 0 if result.get("one_handler_per_sample") and not result.get("unclassified_matcher_checks") else 1


if __name__ == "__main__":
    raise SystemExit(main())
