"""#2505: the credential-free check of an entry address for remembered browsers."""
from __future__ import annotations

import contextlib
import importlib.util
import io
import pathlib
import unittest

ROOT = pathlib.Path(__file__).resolve().parents[1]
TOOL = ROOT / "docs" / "operations" / "trusted-browser" / "nexolab-trusted-browser-entry-check.py"
SPEC = importlib.util.spec_from_file_location("trusted_browser_entry_check", TOOL)
assert SPEC and SPEC.loader
CHECK = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(CHECK)

CLEARED = "__Host-nexolab_device=; HttpOnly; Max-Age=0; Path=/; SameSite=Strict; Secure"


class EntryCheckTests(unittest.TestCase):
    def test_only_a_cleared_cookie_on_the_expected_refusal_is_fit(self) -> None:
        cases = [
            ((401, "device_trust_invalid", [CLEARED]), "FIT"),
            ((401, "device_trust_invalid", ["other=1; Path=/", CLEARED]), "FIT"),
            ((401, "device_trust_invalid", []), "COOKIE_DROPPED"),
            ((401, "device_trust_invalid", ["__Host-nexolab_device=v1.x; Max-Age=60"]), "COOKIE_DROPPED"),
            ((401, "device_trust_invalid", ["__Host-nexolab_device_x=; Max-Age=0"]), "COOKIE_DROPPED"),
            ((403, "device_origin_rejected", []), "ORIGIN_REJECTED"),
            ((404, None, []), "NOT_INSTALLED"),
            ((302, None, []), "GATE_FIRST"),
            ((401, "google_expired", []), "UNEXPECTED"),
            ((403, "local_account_inactive", [CLEARED]), "UNEXPECTED"),
            ((200, None, [CLEARED]), "UNEXPECTED"),
            ((502, None, []), "UNEXPECTED"),
        ]
        for arguments, expected in cases:
            self.assertEqual(CHECK.classify(*arguments), expected, arguments)

    def test_the_probe_is_one_made_up_cookie_and_no_credential(self) -> None:
        source = TOOL.read_text(encoding="utf-8")
        self.assertRegex(CHECK.PROBE_COOKIE, r"^__Host-nexolab_device=v1\.[0-9a-f-]{36}\.x{43}$")
        self.assertEqual(source.count("connection.request("), 1)
        for forbidden in ("Authorization", "refresh_token", "/auth/local/login", "getpass", "input("):
            self.assertNotIn(forbidden, source.split('"""', 2)[2])

    def test_plain_http_and_malformed_addresses_never_send_anything(self) -> None:
        self.assertEqual(
            CHECK.probe("http://192.0.2.10:8080", connect=None, verify_certificate=True, timeout=0.1),
            "PLAIN_HTTP",
        )
        for entry in ("https://host/path", "https://user@host", "ftp://host", "https://host?x=1", "host"):
            log = io.StringIO()
            with contextlib.redirect_stdout(log):
                self.assertEqual(CHECK.main(["--entry", entry]), 2, entry)
            self.assertTrue(log.getvalue().startswith("FAIL: "))

    def test_an_unreachable_entry_is_reported_and_not_fit(self) -> None:
        log = io.StringIO()
        with contextlib.redirect_stdout(log):
            code = CHECK.main(["--entry", "https://127.0.0.1:9", "--timeout", "0.5", "--private-certificate"])
        self.assertEqual(code, 1)
        self.assertTrue(log.getvalue().startswith("UNREACHABLE: "))


if __name__ == "__main__":
    unittest.main()
