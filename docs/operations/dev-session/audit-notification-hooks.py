#!/usr/bin/env python3
"""Offline structural audit of one Claude settings file; never executes hooks."""

import argparse
import json
import os
from pathlib import Path
import re
import stat
import tempfile
import unittest

LIMIT = 256 * 1024
NOTIFICATION_LITERAL_LIST = re.compile(r" *[A-Za-z0-9_-]+ *(?:[|,] *[A-Za-z0-9_-]+ *)*")
TARGETS = {
    "Notification": ("permission_prompt", "elicitation_dialog"),
    "Stop": ("turn_end",),
    "StopFailure": (
        "rate_limit",
        "authentication_failed",
        "oauth_org_not_allowed",
        "account_on_hold",
        "billing_error",
        "invalid_request",
        "model_not_found",
        "server_error",
        "max_output_tokens",
        "cloud_credential_error",
        "unknown",
    ),
}


def load(path):
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    with os.fdopen(fd, "rb") as stream:
        if not stat.S_ISREG(os.fstat(stream.fileno()).st_mode):
            raise ValueError("not a regular file")
        raw = stream.read(LIMIT + 1)
    if len(raw) > LIMIT:
        raise ValueError("too large")
    return json.loads(raw)


def matched_samples(event, samples, matcher):
    # Interpret a fixed subset of Claude's syntax without running user regex.
    if event == "Stop" or matcher in ("", "*", ".*"):
        return samples
    if matcher in samples:
        return (matcher,)
    if event == "Notification" and NOTIFICATION_LITERAL_LIST.fullmatch(matcher):
        alternatives = {value.strip(" ") for value in matcher.replace(",", "|").split("|")}
        return tuple(sample for sample in samples if sample in alternatives)
    if event == "StopFailure" and matcher == "^(?!rate_limit$).*":
        return tuple(sample for sample in samples if sample != "rate_limit")
    return None


def audit(settings):
    if not isinstance(settings, dict) or not isinstance(settings.get("hooks"), dict):
        raise ValueError("invalid settings")
    hooks = settings["hooks"]
    counts = {}
    unknown = 0
    for event, samples in TARGETS.items():
        groups = hooks.get(event, [])
        if not isinstance(groups, list):
            raise ValueError("invalid groups")
        counts.update(dict.fromkeys(samples, 0))
        for group in groups:
            if not isinstance(group, dict) or not isinstance(group.get("hooks"), list):
                raise ValueError("invalid group")
            matcher = group.get("matcher", "")
            if not isinstance(matcher, str):
                raise ValueError("invalid matcher")
            matches = matched_samples(event, samples, matcher)
            if matches is None:
                unknown += 1
                continue
            command_count = sum(
                isinstance(hook, dict) and hook.get("type") == "command"
                and isinstance(hook.get("command"), str) and bool(hook["command"].strip())
                for hook in group["hooks"]
            )
            for sample in matches:
                counts[sample] += command_count
    return {"sample_command_counts": counts, "unclassified_matchers": unknown,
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

        return {"hooks": {
            "Notification": [group("permission_prompt"), group("elicitation_dialog")],
            "Stop": [group("")],
            "StopFailure": [group("rate_limit"), group("^(?!rate_limit$).*")],
        }}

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
        self.assertEqual(audit(settings)["sample_command_counts"]["elicitation_dialog"], 2)

    def test_notification_matcher_with_literal_alternatives(self):
        for separator in ("|", " , "):
            with self.subTest(separator=separator):
                settings = self.fixture()
                settings["hooks"]["Notification"][1]["matcher"] = (
                    f"elicitation_dialog{separator}elicitation_url_dialog"
                )
                result = audit(settings)
                self.assertEqual(result["sample_command_counts"]["elicitation_dialog"], 1)
                self.assertEqual(result["unclassified_matchers"], 0)
                self.assertTrue(result["one_handler_per_sample"])

    def test_single_error_matcher_is_not_full_coverage(self):
        settings = self.fixture()
        settings["hooks"]["StopFailure"][1]["matcher"] = "server_error"
        result = audit(settings)
        self.assertEqual(result["sample_command_counts"]["server_error"], 1)
        self.assertEqual(result["sample_command_counts"]["authentication_failed"], 0)
        self.assertFalse(result["one_handler_per_sample"])

    def test_unclassified_matcher_is_counted_once_and_redacted(self):
        settings = self.fixture()
        settings["hooks"]["StopFailure"].append({"matcher": "SYNTHETIC_PRIVATE_REGEX.*", "hooks": []})
        result = audit(settings)
        self.assertEqual(result["unclassified_matchers"], 1)
        self.assertTrue(result["one_handler_per_sample"])
        self.assertNotIn("SYNTHETIC_PRIVATE_REGEX", json.dumps(result))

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
    return 0 if result.get("one_handler_per_sample") and not result.get("unclassified_matchers") else 1


if __name__ == "__main__":
    raise SystemExit(main())
