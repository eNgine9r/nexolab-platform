"""#2505: the approved idle window of the Google gate for remembered browsers. Static policy only."""
from __future__ import annotations

import contextlib
import importlib.util
import io
import pathlib
import tempfile
import tomllib
import unittest
from unittest.mock import patch

ROOT = pathlib.Path(__file__).resolve().parents[1]
MODULE_PATH = ROOT / "scripts" / "inspection" / "nexolab_google_oauth_gate.py"
CFG = ROOT / "infrastructure" / "external-access" / "oauth2-proxy-google.example.cfg"
ORIGIN = "https://nexolab-edge-01.tail7f9b04.ts.net"
SPEC = importlib.util.spec_from_file_location("google_oauth_gate_window", MODULE_PATH)
assert SPEC and SPEC.loader
GATE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(GATE)


class RememberedBrowserWindowTests(unittest.TestCase):
    def setUp(self) -> None:
        self.cfg = tomllib.loads(CFG.read_text(encoding="utf-8"))

    def test_shipped_example_keeps_the_two_hour_session(self) -> None:
        self.assertEqual(self.cfg["cookie_expire"], "2h")
        self.assertEqual(self.cfg["cookie_refresh"], "15m")
        GATE.verify(self.cfg, expected_origin=ORIGIN)

    def test_remembered_browser_window_is_explicit_bounded_and_changes_nothing_else(self) -> None:
        month = dict(self.cfg, cookie_expire="720h")
        # Without the explicit approval flag the longer session is still a policy change.
        with self.assertRaises(GATE.GoogleOAuthGateError):
            GATE.verify(month, expected_origin=ORIGIN)
        GATE.verify(month, expected_origin=ORIGIN, remembered_browser_hours=720)
        GATE.verify(dict(self.cfg, cookie_expire="24h"), expected_origin=ORIGIN, remembered_browser_hours=24)
        GATE.verify_handoff(
            dict(month, set_authorization_header=True, prompt="select_account"),
            expected_origin=ORIGIN,
            remembered_browser_hours=720,
        )
        # The flag names one exact lifetime: the default no longer passes with it, nor any other.
        for settings, hours in (
            (self.cfg, 720), (month, 168), (dict(self.cfg, cookie_expire="30d"), 720),
            (dict(self.cfg, cookie_expire="721h"), 721), (dict(self.cfg, cookie_expire="23h"), 23),
            (dict(self.cfg, cookie_expire="0h"), 0), (month, True), (month, 720.0),
            (dict(month, cookie_refresh="1h"), 720), (dict(month, cookie_refresh="0"), 720),
            (dict(month, cookie_samesite="none"), 720), (dict(month, skip_provider_button=False), 720),
            (dict(month, prompt="none"), 720),
        ):
            with self.assertRaises(GATE.GoogleOAuthGateError):
                GATE.verify(settings, expected_origin=ORIGIN, remembered_browser_hours=hours)

    def test_cli_names_the_remembered_browser_window_it_accepted(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            staged = pathlib.Path(directory) / "oauth2-proxy.cfg"
            staged.write_text(
                CFG.read_text(encoding="utf-8").replace('cookie_expire = "2h"', 'cookie_expire = "720h"'),
                encoding="utf-8",
            )
            base = ["gate", "--config", str(staged), "--expected-origin", ORIGIN]
            for extra, expected in [([], 1), (["--remembered-browser-hours", "720"], 0),
                                    (["--remembered-browser-hours", "336"], 1)]:
                log = io.StringIO()
                with patch("sys.argv", base + extra), contextlib.redirect_stdout(log):
                    self.assertEqual(GATE.main(), expected)
                self.assertEqual("REMEMBERED_BROWSER_WINDOW=720h" in log.getvalue(), expected == 0)


if __name__ == "__main__":
    unittest.main()
