#!/usr/bin/env python3
"""Check that one entry address can carry the remembered-browser cookie (#2505, ADR 0015).

The check sends one request that any visitor of that address could send: a restore attempt with a
made-up device cookie. It needs no account, password or token, creates nothing and changes no data.
The answer of Telemetry Service tells whether the address is fit for remembered browsers:

  401 and the cookie is cleared   the cookie reached the service and its reply reached this client
  401 and nothing is cleared      a gateway on the way drops the cookie in one of the directions
  403 device_origin_rejected      not HTTPS for the service, or Host/Origin are rewritten on the way
  404                             the installed service does not have remembered browsers yet
  a redirect                      the entry asks for its own sign-in first: check from a signed-in browser

Run it with `python3 -I`. It prints one line and exits 0 only when the address is fit.
"""
from __future__ import annotations

import argparse
import http.client
import json
import ssl
import sys
from urllib.parse import urlsplit

DEVICE_COOKIE = "__Host-nexolab_device"
# Well-formed and never issued: the device identifier is the nil-like test value, the secret is filler.
PROBE_COOKIE = f"{DEVICE_COOKIE}=v1.00000000-0000-4000-8000-000000002505." + "x" * 43
RESTORE = "/api/v1/auth/device/restore"

FIT = "FIT"
VERDICTS = {
    FIT: "the cookie travels both ways and the address is accepted",
    "COOKIE_DROPPED": "a gateway on the way drops the cookie or the reply that clears it",
    "ORIGIN_REJECTED": "the service does not see this address as the HTTPS address it serves",
    "NOT_INSTALLED": "the installed service has no remembered browsers yet",
    "GATE_FIRST": "the entry asks for its own sign-in first; check from a signed-in browser",
    "PLAIN_HTTP": "plain HTTP: remembered browsers are not offered here by design",
    "UNREACHABLE": "no answer from the entry",
    "UNEXPECTED": "an answer this check does not know",
}


def classify(status: int, code: str | None, set_cookies: list[str]) -> str:
    cleared = any(
        line.split(";", 1)[0].strip() == f"{DEVICE_COOKIE}=" and "max-age=0" in line.lower()
        for line in set_cookies
    )
    if status in (301, 302, 303, 307, 308):
        return "GATE_FIRST"
    if status == 404:
        return "NOT_INSTALLED"
    if status == 403 and code == "device_origin_rejected":
        return "ORIGIN_REJECTED"
    if status == 401 and code == "device_trust_invalid":
        return FIT if cleared else "COOKIE_DROPPED"
    return "UNEXPECTED"


def probe(entry: str, *, connect: str | None, verify_certificate: bool, timeout: float) -> str:
    parts = urlsplit(entry)
    if parts.scheme not in ("http", "https") or not parts.hostname or parts.path not in ("", "/"):
        raise ValueError("entry must be an origin such as https://monitor.example:8443")
    if parts.query or parts.fragment or parts.username or parts.password:
        raise ValueError("entry must be an origin without path, query or credentials")
    if parts.scheme == "http":
        return "PLAIN_HTTP"
    host = parts.hostname
    port = parts.port or 443
    target_host, _, target_port = (connect or f"{host}:{port}").rpartition(":")
    context = ssl.create_default_context()
    if not verify_certificate:
        context.check_hostname = False
        context.verify_mode = ssl.CERT_NONE
    connection = http.client.HTTPSConnection(target_host, int(target_port), timeout=timeout, context=context)
    origin = f"https://{parts.netloc}"
    try:
        connection.request(
            "POST",
            RESTORE,
            body=b"{}",
            headers={
                "Host": parts.netloc,
                "Origin": origin,
                "Sec-Fetch-Site": "same-origin",
                "Content-Type": "application/json",
                "Accept": "application/json",
                "Cookie": PROBE_COOKIE,
                "User-Agent": "nexolab-trusted-browser-entry-check",
            },
        )
        response = connection.getresponse()
        text = response.read(65536).decode("utf-8", "replace")
        set_cookies = response.headers.get_all("Set-Cookie") or []
    except (OSError, http.client.HTTPException):
        return "UNREACHABLE"
    finally:
        connection.close()
    code: str | None = None
    try:
        detail = json.loads(text).get("detail")
        if isinstance(detail, dict) and isinstance(detail.get("code"), str):
            code = detail["code"]
    except (ValueError, AttributeError):
        code = None
    return classify(response.status, code, set_cookies)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n", 1)[0])
    parser.add_argument("--entry", required=True, help="the address operators open, e.g. https://host:8443")
    parser.add_argument("--connect", help="host:port to connect to when it differs from the entry address")
    parser.add_argument(
        "--private-certificate",
        action="store_true",
        help="accept a certificate this machine cannot verify (a private or self-signed one)",
    )
    parser.add_argument("--timeout", type=float, default=10.0)
    args = parser.parse_args(argv)
    try:
        verdict = probe(
            args.entry,
            connect=args.connect,
            verify_certificate=not args.private_certificate,
            timeout=args.timeout,
        )
    except ValueError as error:
        print(f"FAIL: {error}")
        return 2
    print(f"{verdict}: {VERDICTS[verdict]}")
    return 0 if verdict == FIT else 1


if __name__ == "__main__":
    sys.exit(main())
