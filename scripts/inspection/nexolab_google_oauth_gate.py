#!/usr/bin/env python3
"""Offline safety checks for NEXOLAB's unstarted Google OAuth2 Proxy example.

This verifies static configuration only; it CANNOT prove that Google enforced MFA.
No OAuth, Tailscale, production API, operator secrets or network operations occur.
"""
from __future__ import annotations

import argparse
import pathlib
import re
import tomllib
from urllib.parse import urlparse

class GoogleOAuthGateError(ValueError):
    pass

EXPECTED_KEYS = {
    "provider", "http_address", "redirect_url", "upstreams", "reverse_proxy",
    "trusted_proxy_ips", "real_client_ip_header", "force_https",
    "authenticated_emails_file", "scope", "skip_provider_button",
    "cookie_name", "cookie_path", "cookie_secure", "cookie_httponly",
    "cookie_samesite", "cookie_expire", "cookie_refresh",
    "ssl_insecure_skip_verify", "skip_auth_preflight",
    "pass_access_token", "pass_authorization_header", "pass_user_headers",
    "set_xauthrequest", "api_routes", "request_logging", "auth_logging",
}

# #2505: an approved, explicit window for remembered browsers. The proxy session may then stay idle
# for one to thirty days, never longer than the trust period of ADR 0015. Renewal stays at 15 minutes,
# so Google still confirms the account on every use. Nothing else in the profile may change with it.
REMEMBERED_BROWSER_HOURS = range(24, 30 * 24 + 1)


def session_lifetime(remembered_browser_hours: int | None) -> str:
    if remembered_browser_hours is None:
        return "2h"
    if (
        isinstance(remembered_browser_hours, bool)
        or not isinstance(remembered_browser_hours, int)
        or remembered_browser_hours not in REMEMBERED_BROWSER_HOURS
    ):
        raise GoogleOAuthGateError("remembered-browser window must be a whole number of hours from 24 to 720")
    return f"{remembered_browser_hours}h"


def verify(
    config: dict[str, object], *, expected_origin: str, remembered_browser_hours: int | None = None
) -> None:
    """Fail closed when any risky or unreviewed OAuth option is introduced."""
    lifetime = session_lifetime(remembered_browser_hours)
    keys = set(config)
    if keys != EXPECTED_KEYS:
        raise GoogleOAuthGateError(
            f"unexpected or missing Google OAuth options: extra={sorted(keys-EXPECTED_KEYS)} missing={sorted(EXPECTED_KEYS-keys)}"
        )

    parsed = urlparse(expected_origin)
    if parsed.scheme != "https" or parsed.netloc == "" or parsed.path not in ("", "/"):
        raise GoogleOAuthGateError("expected origin must be HTTPS with no path")
    if config["provider"] != "google":
        raise GoogleOAuthGateError("Google is the only allowed provider")
    if config["redirect_url"] != expected_origin.rstrip("/") + "/oauth2/callback":
        raise GoogleOAuthGateError("Google redirect URL must exactly match the dedicated HTTPS origin")
    if config["http_address"] != "127.0.0.1:4180":
        raise GoogleOAuthGateError("OAuth2 Proxy must listen on loopback only")
    if config["upstreams"] != ["static://202"]:
        raise GoogleOAuthGateError("Google proxy must not forward untrusted upstreams")
    if config["reverse_proxy"] is not True or config["trusted_proxy_ips"] != ["127.0.0.1/32"]:
        raise GoogleOAuthGateError("proxy must trust only loopback reverse-proxy metadata")
    if config["real_client_ip_header"] != "X-Real-IP":
        raise GoogleOAuthGateError("proxy client-IP attribution must use NGINX-overwritten X-Real-IP")
    if config["authenticated_emails_file"] != "/etc/nexolab-external/allowed-emails.txt":
        raise GoogleOAuthGateError("exact operator identity allowlist file is mandatory")
    if config["scope"] != "openid email profile":
        raise GoogleOAuthGateError("Google identity requires OIDC/email scopes")
    if config["cookie_name"] != "__Host-nexolab_gateway" or config["cookie_path"] != "/":
        raise GoogleOAuthGateError("host-only secure cookie naming and path are mandatory")
    for key in ("cookie_secure", "cookie_httponly"):
        if config[key] is not True:
            raise GoogleOAuthGateError(f"{key} must be true")
    for key in (
        "force_https", "ssl_insecure_skip_verify", "skip_auth_preflight", "pass_access_token",
        "pass_authorization_header", "pass_user_headers", "set_xauthrequest",
        "request_logging", "auth_logging",
    ):
        if config[key] is not False:
            raise GoogleOAuthGateError(f"{key} must be false")
    if config["cookie_samesite"] != "lax" or config["cookie_expire"] != lifetime or config["cookie_refresh"] != "15m":
        raise GoogleOAuthGateError("cookie lifetime/SameSite policy changed")
    if config["api_routes"] != ["^/api/"] or config["skip_provider_button"] is not True:
        raise GoogleOAuthGateError("API and browser routing policy changed")


def verify_handoff(
    config: dict[str, object], *, expected_origin: str, remembered_browser_hours: int | None = None
) -> None:
    """Check only the dedicated loopback Google ID-token consumer for #2365."""
    base = dict(config)
    if base.pop("set_authorization_header", None) is not True:
        raise GoogleOAuthGateError("ID token response on private auth_request is required")
    if base.pop("prompt", None) != "select_account":
        raise GoogleOAuthGateError("explicit Google account selection is required")
    verify(base, expected_origin=expected_origin, remembered_browser_hours=remembered_browser_hours)


def verify_allowlist(content: str, *, expected_email: str) -> None:
    """Require exact equality with the independently approved identity list."""
    def parse(value: str) -> set[str]:
        if not isinstance(value, str) or len(value.encode("utf-8")) > 25500:
            raise GoogleOAuthGateError("identity list is missing or malformed")
        lines = value.splitlines()
        if (
            not 1 <= len(lines) <= 100
            or len(set(lines)) != len(lines)
            or any(len(line) > 254 or not re.fullmatch(r"[a-z0-9_.+%-]+@[a-z0-9.-]+\.[a-z]{2,}", line) for line in lines)
        ):
            raise GoogleOAuthGateError("identity list must contain unique named Google users")
        return set(lines)
    if parse(content) != parse(expected_email):
        raise GoogleOAuthGateError("allowlist does not match approved identities")


def main() -> int:
    p = argparse.ArgumentParser()
    p.add_argument("--config", required=True, type=pathlib.Path)
    p.add_argument("--expected-origin", required=True)
    p.add_argument("--google-handoff", action="store_true", help="check the dedicated SSO gateway profile")
    p.add_argument(
        "--remembered-browser-hours", type=int,
        help="approved idle window of the proxy session for remembered browsers (24-720); default is 2h",
    )
    p.add_argument("--allowlist", type=pathlib.Path)
    p.add_argument("--expected-email-file", type=pathlib.Path)
    args = p.parse_args()
    try:
        data = tomllib.loads(args.config.read_text(encoding="utf-8"))
        check = verify_handoff if args.google_handoff else verify
        check(
            data,
            expected_origin=args.expected_origin,
            remembered_browser_hours=args.remembered_browser_hours,
        )
        if bool(args.allowlist) != bool(args.expected_email_file):
            raise GoogleOAuthGateError("both allowlist and expected-identity file are required together")
        if args.allowlist:
            verify_allowlist(
                args.allowlist.read_text(encoding="utf-8"),
                expected_email=args.expected_email_file.read_text(encoding="utf-8"),
            )
    except (OSError, ValueError) as error:
        print(f"FAIL: {error}")
        return 1
    print("PASS: static Google OAuth configuration is restrictive and has no embedded credentials")
    if args.remembered_browser_hours is not None:
        print(
            f"REMEMBERED_BROWSER_WINDOW={args.remembered_browser_hours}h: owner approval of ADR 0015 "
            "and the gateway's own two-hour idle rule are still required"
        )
    print("PUBLICATION=BLOCKED: real Google OAuth client, protected allowlist, MFA enforcement evidence, IT approval, browser E2E and CVE gate still required")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
