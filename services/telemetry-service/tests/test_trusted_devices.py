"""Remembered browsers for local sign-in (#2505, ADR 0015).

Elapsed time is simulated by moving every stored timestamp back, which is what
a wall clock moving forward looks like to the service. The database is SQLite;
`test_trusted_devices_postgres.py` repeats the rotation race on PostgreSQL.
"""

from __future__ import annotations

from collections.abc import Iterator
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from functools import lru_cache
from pathlib import Path

import pytest
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import rsa
from fastapi import FastAPI
from fastapi.testclient import TestClient
from httpx import Response
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.db import Database
from app.model_registry import register_models
from app.security.api import create_security_router
from app.security.authentication import JwtAuthenticator
from app.security.authorization import Role
from app.security.dependencies import SecurityDependencies
from app.security.local_api import create_local_auth_router
from app.security.local_models import (
    SecurityLocalAccount,
    SecurityLocalSession,
    SecurityTrustedDevice,
)
from app.security.local_repository import LOCAL_AUTH_PROVIDER, LocalAuthRepository
from app.security.local_service import LocalAuthService, hash_refresh_token
from app.security.models import SecurityAuditEvent, SecurityOrganizationMembership
from app.security.passwords import hash_password
from app.security.repository import SecurityRepository
from app.security.trusted_devices import (
    DEVICE_COOKIE,
    AttemptLimiter,
    TrustedDeviceGrant,
    TrustedDevicePolicy,
    clear_device_cookie,
    device_label,
    encode_device_cookie,
    read_device_cookie,
    secure_origin,
    set_device_cookie,
)

ORGANIZATION_ID = "11111111-1111-1111-1111-111111111111"
ISSUER = "urn:nexolab:test-local"
AUDIENCE = "nexolab-test-api"
PASSWORD = "Correct-Horse-Battery-47"
ORIGIN = "https://testserver"
DAY = 86_400
THIRTY_DAYS = 30 * DAY
EIGHT_HOURS = 28_800
DESKTOP = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36"
PHONE = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36"

LOGIN = "/api/v1/auth/local/login"
REFRESH = "/api/v1/auth/local/refresh"
LOGOUT = "/api/v1/auth/local/logout"
SESSION = "/api/v1/auth/session"
POLICY = "/api/v1/auth/device/policy"
RESTORE = "/api/v1/auth/device/restore"
REMEMBER = "/api/v1/auth/device/remember"
CONFIRM = "/api/v1/auth/device/confirm"
FORGET = "/api/v1/auth/device/forget"
ENTRIES = "/api/v1/auth/device/entries"
REVOKE = "/api/v1/auth/device/entries/revoke"
REVOKE_OTHERS = "/api/v1/auth/device/entries/revoke-others"


@lru_cache(maxsize=1)
def _keys() -> tuple[str, str]:
    private_key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    return (
        private_key.private_bytes(
            serialization.Encoding.PEM,
            serialization.PrivateFormat.PKCS8,
            serialization.NoEncryption(),
        ).decode(),
        private_key.public_key()
        .public_bytes(
            serialization.Encoding.PEM,
            serialization.PublicFormat.SubjectPublicKeyInfo,
        )
        .decode(),
    )


@dataclass
class Stand:
    database: Database
    security: SecurityRepository
    accounts: LocalAuthRepository
    policy: TrustedDevicePolicy

    def client(self, policy: TrustedDevicePolicy | None = None) -> TestClient:
        """A new service process over the same database and signing key."""

        private_pem, public_pem = _keys()
        service = LocalAuthService(
            self.accounts,
            self.security,
            private_key=private_pem,
            algorithm="RS256",
            issuer=ISSUER,
            audience=AUDIENCE,
            access_token_seconds=300,
            refresh_token_seconds=EIGHT_HOURS,
            max_failed_attempts=5,
            lockout_seconds=300,
            trusted_device_policy=policy or self.policy,
        )
        dependencies = SecurityDependencies(
            self.security,
            mode="local",
            authenticator=JwtAuthenticator(
                public_key=public_pem,
                algorithm="RS256",
                issuer=ISSUER,
                audience=AUDIENCE,
                provider=LOCAL_AUTH_PROVIDER,
            ),
            default_organization_id=ORGANIZATION_ID,
            local_session_validator=service.validate_access_claims,
        )
        app = FastAPI()
        app.include_router(create_local_auth_router(service))
        app.include_router(create_security_router(self.security, dependencies))
        return TestClient(app)

    def age(self, seconds: float) -> None:
        """Let `seconds` pass for every session and remembered browser."""

        shift = timedelta(seconds=seconds)
        with Session(self.database.engine) as session, session.begin():
            for row in session.scalars(select(SecurityLocalSession)):
                row.created_at -= shift
                row.last_refreshed_at -= shift
                row.expires_at -= shift
            for row in session.scalars(select(SecurityTrustedDevice)):
                row.created_at -= shift
                row.expires_at -= shift
                row.rotated_at -= shift
                row.last_used_at -= shift

    def devices(self) -> list[SecurityTrustedDevice]:
        with Session(self.database.engine) as session:
            return list(session.scalars(select(SecurityTrustedDevice)))

    def sessions(self) -> list[SecurityLocalSession]:
        with Session(self.database.engine) as session:
            return list(session.scalars(select(SecurityLocalSession)))

    def audit_actions(self) -> list[str]:
        with Session(self.database.engine) as session:
            rows = session.scalars(
                select(SecurityAuditEvent).order_by(SecurityAuditEvent.occurred_at)
            )
            return [row.action for row in rows]


@pytest.fixture
def stand(tmp_path: Path) -> Iterator[Stand]:
    register_models()
    database = Database(f"sqlite:///{tmp_path / 'trusted-devices.db'}")
    database.create_schema()
    security = SecurityRepository(database)
    accounts = LocalAuthRepository(database)
    password_hash = hash_password(PASSWORD)
    for username, role in (("operator", Role.OPERATOR), ("viewer", Role.VIEWER)):
        accounts.bootstrap_account(
            username=username,
            password_hash=password_hash,
            email=f"{username}@nexolab.local",
            display_name=username.title(),
            organization_id=ORGANIZATION_ID,
            organization_slug="nexolab-lab",
            organization_name="NEXOLAB Laboratory",
            roles={role},
        )
    yield Stand(database, security, accounts, TrustedDevicePolicy(trust_seconds=THIRTY_DAYS))
    database.dispose()


def call(
    client: TestClient,
    method: str,
    path: str,
    *,
    json: dict | None = None,
    token: str | None = None,
    cookie: str | None = None,
    origin: str | None = ORIGIN,
    user_agent: str = DESKTOP,
    headers: dict[str, str] | None = None,
) -> Response:
    """One browser request. The cookie is passed explicitly, never from a jar.

    Like a browser, it sends `Origin` only with a request that can change state:
    a same-origin GET carries none.
    """

    client.cookies.clear()
    sent = {"User-Agent": user_agent}
    if origin is not None and method != "GET":
        sent["Origin"] = origin
    if token is not None:
        sent["Authorization"] = f"Bearer {token}"
    if cookie is not None:
        sent["Cookie"] = f"{DEVICE_COOKIE}={cookie}"
    sent.update(headers or {})
    return client.request(method, path, json=json, headers=sent)


def device_cookie(response: Response) -> str | None:
    """Value of the device cookie a response sets; '' when it clears it."""

    for header in response.headers.get_list("set-cookie"):
        name, _, rest = header.partition("=")
        if name == DEVICE_COOKIE:
            return rest.split(";", 1)[0]
    return None


def sign_in(
    client: TestClient,
    username: str = "operator",
    *,
    remember: bool = True,
    user_agent: str = DESKTOP,
    origin: str | None = ORIGIN,
    cookie: str | None = None,
) -> tuple[dict, str | None]:
    response = call(
        client,
        "POST",
        LOGIN,
        json={"username": username, "password": PASSWORD, "remember_device": remember},
        user_agent=user_agent,
        origin=origin,
        cookie=cookie,
    )
    assert response.status_code == 200, response.text
    return response.json(), device_cookie(response)


def allowed(client: TestClient, access_token: str) -> bool:
    return call(client, "GET", SESSION, token=access_token).status_code == 200


def restore(client: TestClient, cookie: str | None, **options: object) -> Response:
    return call(client, "POST", RESTORE, cookie=cookie, **options)  # type: ignore[arg-type]


# --- Helpers ---------------------------------------------------------------


@pytest.mark.parametrize(
    ("origin", "host", "accepted"),
    [
        ("https://lab.example", "lab.example", True),
        ("https://lab.example", "lab.example:443", True),
        ("https://lab.example:8443", "lab.example:8443", True),
        ("https://[fd7a:115c::1]:8443", "[fd7a:115c::1]:8443", True),
        ("http://lab.example", "lab.example", False),
        ("http://127.0.0.1:3000", "127.0.0.1:3000", False),
        ("https://lab.example:8443", "lab.example", False),
        ("https://other.example", "lab.example", False),
        ("https://lab.example/", "lab.example", False),
        ("https://user@lab.example", "lab.example", False),
        ("https://LAB.example", "lab.example", False),
        ("https://lab.example:443", "lab.example", False),
        ("null", "lab.example", False),
        ("", "lab.example", False),
    ],
)
def test_secret_is_offered_only_to_the_https_address_that_was_served(
    origin: str, host: str, accepted: bool
) -> None:
    assert (secure_origin([origin], host) == origin) is accepted
    assert secure_origin([origin, origin], host) is None
    assert secure_origin([origin], None) is None


def test_cookie_is_host_only_http_only_strict_and_bounded() -> None:
    now = datetime.now(UTC)
    grant = TrustedDeviceGrant("d", "v1.d.s", now + timedelta(seconds=90))
    issued = set_device_cookie(grant, now)
    assert issued.startswith(f"{DEVICE_COOKIE}=v1.d.s; Max-Age=90; ")
    for header in (issued, clear_device_cookie()):
        attributes = [item.strip() for item in header.split(";")[1:]]
        assert {"Path=/", "Secure", "HttpOnly", "SameSite=Strict"} <= set(attributes)
        assert not any(item.lower().startswith(("domain", "expires")) for item in attributes)
    assert "Max-Age=0" in clear_device_cookie()
    assert DEVICE_COOKIE.startswith("__Host-")


def test_cookie_value_is_parsed_strictly() -> None:
    device_id = "0f8fad5b-d9cb-469f-a165-70867728950e"
    secret = "s" * 64
    value = encode_device_cookie(device_id, secret)
    assert read_device_cookie([f"a=1; {DEVICE_COOKIE}={value}; b=2"]) == (device_id, secret)
    for bad in (
        f"{DEVICE_COOKIE}=v2.{device_id}.{secret}",
        f"{DEVICE_COOKIE}=v1.{device_id.upper()}.{secret}",
        f"{DEVICE_COOKIE}=v1.{device_id}.short",
        f"{DEVICE_COOKIE}=v1.{device_id}.{secret}; {DEVICE_COOKIE}=v1.{device_id}.{secret}",
        f"nexolab_device=v1.{device_id}.{secret}",
        "",
    ):
        assert read_device_cookie([bad]) is None


def test_failed_attempts_are_limited_within_a_window_and_memory_is_bounded() -> None:
    clock = [0.0]
    limiter = AttemptLimiter(limit=2, window_seconds=10, max_keys=2, clock=lambda: clock[0])
    assert limiter.retry_after("a") == 0
    limiter.record_failure("a")
    limiter.record_failure("a")
    assert limiter.retry_after("a") == 11
    clock[0] = 10.5
    assert limiter.retry_after("a") == 0
    for key in ("b", "c", "d"):
        limiter.record_failure(key)
    assert len(limiter._failures) == 2  # noqa: SLF001


def test_policy_refuses_unsafe_lifetimes_and_labels_are_display_only() -> None:
    assert not TrustedDevicePolicy().enabled
    assert TrustedDevicePolicy(trust_seconds=THIRTY_DAYS).trust_days == 30
    for seconds in (-1, 3_600, THIRTY_DAYS + 1):
        with pytest.raises(ValueError):
            TrustedDevicePolicy(trust_seconds=seconds)
    with pytest.raises(ValueError):
        TrustedDevicePolicy(trust_seconds=DAY, not_before=datetime(2026, 1, 1))
    assert device_label(DESKTOP) == ("Chrome", "Windows")
    assert device_label(PHONE) == ("Chrome", "Android")
    assert device_label(
        "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 "
        "Version/18.1 Mobile/15E148 Safari/604.1"
    ) == ("Safari", "iOS")
    assert device_label(None) == (None, None)
    assert device_label("curl/8") == (None, None)


# --- Issue ------------------------------------------------------------------


def test_sign_in_without_the_choice_keeps_the_ordinary_session(stand: Stand) -> None:
    client = stand.client()
    assert call(client, "GET", POLICY, origin=None).json() == {"enabled": True, "trust_days": 30}
    body, cookie = sign_in(client, remember=False)
    assert cookie is None
    assert "device_trust" not in body
    assert stand.devices() == []
    assert restore(client, None).status_code == 401
    assert "security.trusted_device.issued" not in stand.audit_actions()


def test_remembering_stores_a_hash_and_binds_account_address_and_sign_in(stand: Stand) -> None:
    client = stand.client()
    before = datetime.now(UTC)
    response = call(
        client,
        "POST",
        LOGIN,
        json={"username": "operator", "password": PASSWORD, "remember_device": True},
    )
    cookie = device_cookie(response)
    assert cookie is not None and response.headers["cache-control"] == "no-store"
    header = next(h for h in response.headers.get_list("set-cookie") if h.startswith(DEVICE_COOKIE))
    assert "; Secure" in header and "; HttpOnly" in header and "; SameSite=Strict" in header
    assert "; Path=/" in header and "domain" not in header.lower()
    max_age = int(header.split("Max-Age=")[1].split(";")[0])
    assert THIRTY_DAYS - 5 <= max_age <= THIRTY_DAYS

    body = response.json()
    assert body["device_trust"]["status"] == "active"
    expires_at = datetime.fromisoformat(body["device_trust"]["expires_at"])
    assert abs((expires_at - before).total_seconds() - THIRTY_DAYS) < 5
    device_id, secret = read_device_cookie([f"{DEVICE_COOKIE}={cookie}"])  # type: ignore[misc]
    assert secret not in response.text and device_id not in response.text

    (device,) = stand.devices()
    assert device.id == device_id
    assert device.secret_hash == hash_refresh_token(secret) and secret not in device.secret_hash
    assert (device.origin, device.sign_in_method) == (ORIGIN, "password")
    assert (device.browser, device.platform) == ("Chrome", "Windows")
    (session,) = stand.sessions()
    assert session.trusted_device_id == device_id and session.sign_in_method == "password"
    assert stand.audit_actions().count("security.trusted_device.issued") == 1
    with Session(stand.database.engine) as db:
        for event in db.scalars(select(SecurityAuditEvent)):
            assert secret not in str(event.after_snapshot)
            if event.entity_type == "trusted_device":
                # Whoever reads the audit log learns neither the secret nor the cookie's device id.
                assert event.entity_id.startswith("td-") and device_id not in event.entity_id
                assert device_id not in str(event.after_snapshot)


@pytest.mark.parametrize(
    ("origin", "headers"),
    [
        ("http://testserver", {}),
        ("https://elsewhere.example", {}),
        (None, {}),
        (ORIGIN, {"Sec-Fetch-Site": "same-site"}),
        (ORIGIN, {"Sec-Fetch-Site": "cross-site"}),
    ],
)
def test_plain_http_or_another_site_gets_a_session_but_no_secret(
    stand: Stand, origin: str | None, headers: dict[str, str]
) -> None:
    client = stand.client()
    response = call(
        client,
        "POST",
        LOGIN,
        json={"username": "operator", "password": PASSWORD, "remember_device": True},
        origin=origin,
        headers=headers,
    )
    assert response.status_code == 200
    assert device_cookie(response) is None
    assert response.json()["device_trust"] == {"status": "unavailable", "reason": "insecure_origin"}
    assert allowed(client, response.json()["access_token"])
    assert stand.devices() == []


def test_feature_is_inert_until_the_policy_enables_it(stand: Stand) -> None:
    on = stand.client()
    _, cookie = sign_in(on)
    off = stand.client(TrustedDevicePolicy())
    assert call(off, "GET", POLICY).json() == {"enabled": False, "trust_days": 0}
    body, issued = sign_in(off)
    assert issued is None
    assert body["device_trust"] == {"status": "unavailable", "reason": "disabled"}
    # Turning the policy off is the rollback: an old cookie is refused and cleared.
    refused = restore(off, cookie)
    assert refused.status_code == 401 and device_cookie(refused) == ""
    entries = call(off, "GET", ENTRIES, token=body["access_token"]).json()
    assert entries["current"]["remember_unavailable_reason"] == "disabled"


# --- Restore and rotation ---------------------------------------------------


def test_restore_rotates_once_and_a_lost_response_gets_the_same_answer(stand: Stand) -> None:
    client = stand.client()
    signed_in, first = sign_in(client)
    restored = restore(client, first)
    assert restored.status_code == 200 and restored.headers["cache-control"] == "no-store"
    second = device_cookie(restored)
    assert second and second != first
    body = restored.json()
    assert body["session_id"] != signed_in["session_id"]
    assert body["subject"] == signed_in["subject"]
    assert body["device_trust"]["status"] == "active"
    assert allowed(client, body["access_token"]) and allowed(client, signed_in["access_token"])

    # The response was lost: the browser still holds the previous secret.
    again = restore(client, first)
    assert again.status_code == 200
    assert device_cookie(again) == second
    assert again.json()["session_id"] == body["session_id"]
    assert again.json()["refresh_token"] == body["refresh_token"]
    assert len(stand.devices()) == 1 and len(stand.sessions()) == 2
    assert stand.audit_actions().count("security.trusted_device.restored") == 1

    # The restored session refreshes like any other and stays on the same row.
    refreshed = call(client, "POST", REFRESH, json={"refresh_token": body["refresh_token"]})
    assert refreshed.status_code == 200 and refreshed.json()["session_id"] == body["session_id"]
    assert device_cookie(refreshed) is None


def test_a_service_restart_keeps_remembered_browsers_and_the_lost_response_window(stand: Stand) -> None:
    """Nothing about a remembered browser lives in the process: a restart loses no trust."""

    before = stand.client()
    signed_in, first = sign_in(before)
    before.close()

    # The service was replaced while the browser was closed. The secret it holds still opens the graph.
    after = stand.client()
    restored = restore(after, first)
    assert restored.status_code == 200
    second = device_cookie(restored)
    body = restored.json()
    assert second and second != first and body["subject"] == signed_in["subject"]
    assert allowed(after, body["access_token"])
    after.close()

    # The answer to that restore was lost, and the service restarted once more before the retry.
    again = stand.client()
    repeated = restore(again, first)
    assert repeated.status_code == 200
    assert device_cookie(repeated) == second
    assert repeated.json()["refresh_token"] == body["refresh_token"]
    assert len(stand.devices()) == 1
    assert stand.audit_actions().count("security.trusted_device.restored") == 1

    # A revocation made before a restart is not forgotten by it either.
    signed_out = call(again, "POST", LOGOUT, json={"refresh_token": body["refresh_token"]}, cookie=second)
    assert signed_out.status_code == 204
    again.close()
    assert restore(stand.client(), second).status_code == 401


def test_replaced_secret_outside_the_window_revokes_trust_and_its_sessions(stand: Stand) -> None:
    client = stand.client()
    signed_in, first = sign_in(client)
    restored = restore(client, first)
    second = device_cookie(restored)
    stand.age(31)

    replay = restore(client, first)
    assert replay.status_code == 401
    assert replay.json()["detail"]["code"] == "device_trust_invalid"
    assert device_cookie(replay) == ""
    (device,) = stand.devices()
    assert device.revoked_at is not None and device.revoked_reason == "reuse_detected"
    assert not allowed(client, restored.json()["access_token"])
    assert not allowed(client, signed_in["access_token"])
    assert restore(client, second).status_code == 401
    assert "security.trusted_device.revoked" in stand.audit_actions()


def test_two_tabs_presenting_the_same_cookie_share_one_rotation(stand: Stand) -> None:
    _, first = sign_in(stand.client())
    clients = [stand.client(), stand.client()]

    def attempt(client: TestClient) -> Response:
        return restore(client, first)

    with ThreadPoolExecutor(max_workers=2) as pool:
        left, right = list(pool.map(attempt, clients))
    assert (left.status_code, right.status_code) == (200, 200)
    assert device_cookie(left) == device_cookie(right)
    assert left.json()["session_id"] == right.json()["session_id"]
    (device,) = stand.devices()
    assert device.revoked_at is None
    assert len(stand.sessions()) == 2


@pytest.mark.parametrize(
    "idle_seconds",
    [300, 900, 7_200, EIGHT_HOURS, DAY, 3 * DAY, THIRTY_DAYS - 60],
    ids=["5min", "15min", "2h", "8h", "1day", "72h", "just-before-30-days"],
)
def test_graph_reopens_without_sign_in_after_any_idle_time_inside_the_limit(
    stand: Stand, idle_seconds: int
) -> None:
    client = stand.client()
    signed_in, cookie = sign_in(client)
    stand.age(idle_seconds)

    # What happens today: the ordinary session survives only eight idle hours.
    refresh = call(client, "POST", REFRESH, json={"refresh_token": signed_in["refresh_token"]})
    assert refresh.status_code == (200 if idle_seconds < EIGHT_HOURS else 401)

    restarted = stand.client()  # the service restarted meanwhile
    restored = restore(restarted, cookie)
    assert restored.status_code == 200
    assert restored.json()["subject"] == signed_in["subject"]
    assert allowed(restarted, restored.json()["access_token"])
    header = next(
        h for h in restored.headers.get_list("set-cookie") if h.startswith(DEVICE_COOKIE)
    )
    remaining = int(header.split("Max-Age=")[1].split(";")[0])
    assert THIRTY_DAYS - idle_seconds - 5 <= remaining <= THIRTY_DAYS - idle_seconds


def test_the_limit_is_absolute_and_use_does_not_extend_it(stand: Stand) -> None:
    client = stand.client()
    _, cookie = sign_in(client)
    (issued,) = stand.devices()

    stand.age(THIRTY_DAYS - 120)
    for _ in range(3):
        restored = restore(client, cookie)
        assert restored.status_code == 200
        cookie = device_cookie(restored)
        tokens = restored.json()
        assert call(
            client, "POST", REFRESH, json={"refresh_token": tokens["refresh_token"]}
        ).status_code == 200
    (device,) = stand.devices()
    assert device.expires_at + timedelta(seconds=THIRTY_DAYS - 120) == issued.expires_at
    assert device.created_at + timedelta(seconds=THIRTY_DAYS - 120) == issued.created_at

    stand.age(121)
    expired = restore(client, cookie)
    assert expired.status_code == 401 and device_cookie(expired) == ""
    # The old permission never comes back; a new explicit choice is required.
    again, fresh = sign_in(client)
    assert fresh and again["device_trust"]["status"] == "active"


def test_other_profile_cleared_cookies_and_guesses_need_a_sign_in(stand: Stand) -> None:
    client = stand.client()
    _, cookie = sign_in(client)
    assert restore(client, None).status_code == 401
    unknown = encode_device_cookie("0f8fad5b-d9cb-469f-a165-70867728950e", "x" * 64)
    assert restore(client, unknown).status_code == 401
    assert restore(client, "not-a-device-cookie").status_code == 401
    # A foreign or cross-site request is refused without touching the device.
    for options in (
        {"origin": "https://elsewhere.example"},
        {"origin": None},
        {"headers": {"Sec-Fetch-Site": "cross-site"}},
    ):
        refused = restore(client, cookie, **options)
        assert refused.status_code == 403
        assert refused.json()["detail"]["code"] == "device_origin_rejected"
        assert device_cookie(refused) is None
    assert restore(client, cookie).status_code == 200


def test_trust_does_not_move_to_another_entry_address(stand: Stand) -> None:
    client = stand.client()
    _, cookie = sign_in(client)
    # A copied cookie presented on another HTTPS address that is served consistently
    # (its own Origin and Host) is still refused: the device belongs to one address.
    elsewhere = restore(
        client, cookie, origin="https://other.example:8443", headers={"Host": "other.example:8443"}
    )
    assert elsewhere.status_code == 401
    assert elsewhere.json()["detail"]["code"] == "device_trust_invalid"
    (device,) = stand.devices()
    assert device.revoked_at is None and device.origin == ORIGIN
    assert restore(client, cookie).status_code == 200


def test_repeated_failures_for_one_device_are_throttled(stand: Stand) -> None:
    client = stand.client()
    _, cookie = sign_in(client)
    device_id = cookie.split(".")[1]  # type: ignore[union-attr]
    for _ in range(5):
        assert restore(client, encode_device_cookie(device_id, "w" * 64)).status_code == 401
    limited = restore(client, cookie)
    assert limited.status_code == 429
    assert int(limited.headers["retry-after"]) >= 1
    assert device_cookie(limited) is None


# --- Access changes -----------------------------------------------------------


def test_lost_rights_are_denied_without_burning_the_cookie(stand: Stand) -> None:
    client = stand.client()
    _, cookie = sign_in(client)
    with Session(stand.database.engine) as db, db.begin():
        for membership in db.scalars(select(SecurityOrganizationMembership)):
            membership.is_active = False
    denied = restore(client, cookie)
    assert denied.status_code == 403
    assert denied.json()["detail"]["code"] == "local_account_access_denied"
    assert device_cookie(denied) is None
    assert len(stand.sessions()) == 1
    with Session(stand.database.engine) as db, db.begin():
        for membership in db.scalars(select(SecurityOrganizationMembership)):
            membership.is_active = True
    assert restore(client, cookie).status_code == 200


def test_disabled_account_password_reset_and_sign_out_everywhere_end_trust(stand: Stand) -> None:
    client = stand.client()

    _, cookie = sign_in(client)
    with Session(stand.database.engine) as db, db.begin():
        db.scalar(
            select(SecurityLocalAccount).where(SecurityLocalAccount.username == "operator")
        ).is_active = False
    assert restore(client, cookie).status_code == 401
    with Session(stand.database.engine) as db, db.begin():
        db.scalar(
            select(SecurityLocalAccount).where(SecurityLocalAccount.username == "operator")
        ).is_active = True

    _, cookie = sign_in(client)
    stand.accounts.reset_password(
        username="operator", password_hash=hash_password(PASSWORD), now=datetime.now(UTC)
    )
    assert restore(client, cookie).status_code == 401
    assert {row.revoked_reason for row in stand.devices() if row.revoked_at} >= {"password_reset"}

    _, cookie = sign_in(client)
    stand.accounts.revoke_all_sessions(username="operator", now=datetime.now(UTC))
    assert restore(client, cookie).status_code == 401
    assert all(row.revoked_at is not None for row in stand.devices())


def test_trust_floor_refuses_permissions_that_an_old_backup_brings_back(stand: Stand) -> None:
    client = stand.client()
    body, cookie = sign_in(client)
    floor = datetime.now(UTC) + timedelta(seconds=1)
    after_restore = stand.client(
        TrustedDevicePolicy(trust_seconds=THIRTY_DAYS, not_before=floor)
    )
    refused = restore(after_restore, cookie)
    assert refused.status_code == 401 and device_cookie(refused) == ""
    listed = call(after_restore, "GET", ENTRIES, token=body["access_token"]).json()
    assert [item["kind"] for item in listed["items"]] == ["session"]


# --- Sign-out and the device list ---------------------------------------------


def test_sign_out_removes_trust_even_when_the_cookie_does_not_travel(stand: Stand) -> None:
    client = stand.client()
    tokens, cookie = sign_in(client)
    signed_out = call(
        client, "POST", LOGOUT, json={"refresh_token": tokens["refresh_token"]}, cookie=cookie
    )
    assert signed_out.status_code == 204 and device_cookie(signed_out) == ""
    assert restore(client, cookie).status_code == 401
    assert not allowed(client, tokens["access_token"])
    assert [row.revoked_reason for row in stand.devices()] == ["logout"]

    # A proxy that strips the cookie: the session link still revokes the device.
    tokens, cookie = sign_in(client)
    assert call(
        client, "POST", LOGOUT, json={"refresh_token": tokens["refresh_token"]}
    ).status_code == 204
    assert restore(client, cookie).status_code == 401

    # The short session ended long ago: the cookie alone still ends the trust.
    tokens, cookie = sign_in(client)
    stand.age(DAY)
    assert call(
        client, "POST", LOGOUT, json={"refresh_token": tokens["refresh_token"]}, cookie=cookie
    ).status_code == 204
    assert restore(client, cookie).status_code == 401


def test_forget_needs_the_same_origin_and_then_revokes(stand: Stand) -> None:
    client = stand.client()
    _, cookie = sign_in(client)
    for origin in ("https://elsewhere.example", None):
        assert call(client, "POST", FORGET, cookie=cookie, origin=origin).status_code == 403
    assert stand.devices()[0].revoked_at is None
    forgotten = call(client, "POST", FORGET, cookie=cookie)
    assert forgotten.status_code == 204 and device_cookie(forgotten) == ""
    assert stand.devices()[0].revoked_reason == "forgotten"
    assert restore(client, cookie).status_code == 401
    assert call(client, "POST", FORGET).status_code == 204


def test_list_shows_one_row_per_browser_and_marks_this_device(stand: Stand) -> None:
    client = stand.client()
    desk, desk_cookie = sign_in(client, user_agent=DESKTOP)
    phone, phone_cookie = sign_in(client, user_agent=PHONE)
    plain, _ = sign_in(client, remember=False, user_agent=PHONE)
    # Opening a tab and refreshing must not add rows for the desk browser.
    reopened = restore(client, desk_cookie, user_agent=DESKTOP)
    call(client, "POST", REFRESH, json={"refresh_token": reopened.json()["refresh_token"]})

    listing = call(client, "GET", ENTRIES, token=reopened.json()["access_token"]).json()
    assert listing["policy"] == {"enabled": True, "trust_days": 30}
    assert listing["current"]["device_id"] == desk_cookie.split(".")[1]  # type: ignore[union-attr]
    assert listing["current"]["remember_unavailable_reason"] == "already_remembered"
    rows = {(item["kind"], item["platform"], item["current"]) for item in listing["items"]}
    assert rows == {
        ("device", "Windows", True),
        ("device", "Android", False),
        ("session", "Android", False),
    }
    for item in listing["items"]:
        assert item["browser"] == "Chrome" and item["status"] == "active"
        assert (item["trusted_until"] is None) == (item["kind"] == "session")
        assert set(item) == {
            "kind", "id", "browser", "platform", "sign_in_method", "current", "status",
            "signed_in_at", "last_active_at", "trusted_until",
        }  # fmt: skip

    # A remembered browser stays listed after its short session has ended.
    stand.age(EIGHT_HOURS + 60)
    fresh, _ = sign_in(client, remember=False)
    later = call(client, "GET", ENTRIES, token=fresh["access_token"]).json()
    remembered = [item for item in later["items"] if item["kind"] == "device"]
    assert len(remembered) == 2 and {item["status"] for item in remembered} == {"remembered"}
    assert [item["current"] for item in later["items"] if item["kind"] == "session"] == [True]
    assert later["current"]["device_id"] is None
    # The list is read with a GET, which carries no Origin: it must not call the address insecure.
    assert later["current"]["remember_available"] is True
    assert later["current"]["remember_unavailable_reason"] is None
    stand.age(901)
    stale = call(client, "GET", ENTRIES, token=fresh["access_token"]).json()
    assert stale["current"]["remember_unavailable_reason"] == "sign_in_too_old"
    assert all(key in desk and key in phone and key in plain for key in ("session_id",))
    assert phone_cookie


def test_revoking_the_phone_from_the_desk_keeps_the_desk(stand: Stand) -> None:
    client = stand.client()
    desk, desk_cookie = sign_in(client, user_agent=DESKTOP)
    phone, phone_cookie = sign_in(client, user_agent=PHONE)
    phone_device = phone_cookie.split(".")[1]  # type: ignore[union-attr]

    revoked = call(
        client, "POST", REVOKE, token=desk["access_token"], json={"kind": "device", "id": phone_device}
    )
    assert revoked.status_code == 200 and revoked.json() == {"revoked": True, "current": False}
    assert device_cookie(revoked) is None
    assert not allowed(client, phone["access_token"])
    assert restore(client, phone_cookie, user_agent=PHONE).status_code == 401
    assert call(
        client, "POST", REFRESH, json={"refresh_token": phone["refresh_token"]}
    ).status_code == 401
    assert allowed(client, desk["access_token"])
    assert restore(client, desk_cookie).status_code == 200
    listing = call(client, "GET", ENTRIES, token=desk["access_token"]).json()
    assert [(item["kind"], item["platform"]) for item in listing["items"]] == [("device", "Windows")]

    # Ending the calling browser itself is reported and clears its cookie.
    own = call(
        client,
        "POST",
        REVOKE,
        token=desk["access_token"],
        cookie=desk_cookie,
        json={"kind": "device", "id": desk_cookie.split(".")[1]},  # type: ignore[union-attr]
    )
    assert own.json() == {"revoked": True, "current": True} and device_cookie(own) == ""
    assert not allowed(client, desk["access_token"])


def test_sign_out_everywhere_else_keeps_only_this_browser(stand: Stand) -> None:
    client = stand.client()
    desk, desk_cookie = sign_in(client, user_agent=DESKTOP)
    second_tab = restore(client, desk_cookie).json()
    desk_cookie = device_cookie(restore(client, desk_cookie))  # lost response, same secret
    phone, phone_cookie = sign_in(client, user_agent=PHONE)
    plain, _ = sign_in(client, remember=False)

    result = call(client, "POST", REVOKE_OTHERS, token=desk["access_token"])
    assert result.status_code == 200
    assert result.json() == {"revoked_devices": 1, "revoked_sessions": 2}
    assert not allowed(client, phone["access_token"]) and not allowed(client, plain["access_token"])
    assert restore(client, phone_cookie, user_agent=PHONE).status_code == 401
    assert allowed(client, desk["access_token"]) and allowed(client, second_tab["access_token"])
    assert restore(client, desk_cookie).status_code == 200


def test_another_operator_cannot_see_or_end_my_devices(stand: Stand) -> None:
    client = stand.client()
    mine, cookie = sign_in(client, "operator")
    theirs, _ = sign_in(client, "viewer", remember=False)
    device_id = cookie.split(".")[1]  # type: ignore[union-attr]

    listing = call(client, "GET", ENTRIES, token=theirs["access_token"]).json()
    assert [item["id"] for item in listing["items"]] == [theirs["session_id"]]
    for kind, entry_id in (("device", device_id), ("session", mine["session_id"])):
        refused = call(
            client, "POST", REVOKE, token=theirs["access_token"], json={"kind": kind, "id": entry_id}
        )
        assert refused.status_code == 404
    assert call(client, "POST", REVOKE_OTHERS, token=theirs["access_token"]).json() == {
        "revoked_devices": 0,
        "revoked_sessions": 0,
    }
    assert allowed(client, mine["access_token"]) and restore(client, cookie).status_code == 200
    for path, method in ((ENTRIES, "GET"), (REVOKE_OTHERS, "POST"), (REMEMBER, "POST")):
        body = {"refresh_token": "r" * 64} if path == REMEMBER else None
        assert call(client, method, path, json=body).status_code == 401
        assert call(client, method, path, json=body, token="not.a.token").status_code == 401


# --- Remember after sign-in, and browsers that drop the cookie -------------------


def test_remembering_later_needs_a_recent_explicit_sign_in(stand: Stand) -> None:
    client = stand.client()
    tokens, _ = sign_in(client, remember=False)
    proof = {"refresh_token": tokens["refresh_token"]}
    insecure = call(
        client, "POST", REMEMBER, token=tokens["access_token"], json=proof, origin="http://testserver"
    )
    assert insecure.json() == {"status": "unavailable", "reason": "insecure_origin", "expires_at": None}
    assert device_cookie(insecure) is None

    # A five-minute access token alone must not buy a month: the whole session is required.
    stolen = call(
        client, "POST", REMEMBER, token=tokens["access_token"], json={"refresh_token": "x" * 64}
    )
    assert stolen.json()["reason"] == "sign_in_required" and device_cookie(stolen) is None
    assert call(client, "POST", REMEMBER, token=tokens["access_token"]).status_code == 422
    assert call(client, "POST", REMEMBER, json=proof).status_code == 401
    assert stand.devices() == []

    remembered = call(client, "POST", REMEMBER, token=tokens["access_token"], json=proof)
    cookie = device_cookie(remembered)
    assert remembered.json()["status"] == "active" and cookie
    assert call(client, "POST", REMEMBER, token=tokens["access_token"], json=proof).json()[
        "reason"
    ] == "already_remembered"

    # A session that the cookie opened is not an explicit sign-in.
    restored = restore(client, cookie).json()
    opened = call(
        client,
        "POST",
        REMEMBER,
        token=restored["access_token"],
        json={"refresh_token": restored["refresh_token"]},
    )
    assert opened.json()["reason"] in {"sign_in_required", "already_remembered"}
    call(client, "POST", REVOKE, token=restored["access_token"], json={
        "kind": "device", "id": cookie.split(".")[1],  # type: ignore[union-attr]
    })
    late, _ = sign_in(client, remember=False)
    stand.age(901)
    assert call(
        client,
        "POST",
        REMEMBER,
        token=late["access_token"],
        json={"refresh_token": late["refresh_token"]},
    ).json()["reason"] == "sign_in_too_old"
    # The limit counts from the sign-in, not from the later request.
    recent, _ = sign_in(client, remember=False)
    stand.age(600)
    granted = call(
        client,
        "POST",
        REMEMBER,
        token=recent["access_token"],
        json={"refresh_token": recent["refresh_token"]},
    )
    header = next(h for h in granted.headers.get_list("set-cookie") if h.startswith(DEVICE_COOKIE))
    assert int(header.split("Max-Age=")[1].split(";")[0]) <= THIRTY_DAYS - 600


def test_a_browser_that_dropped_the_cookie_is_not_listed_as_remembered(stand: Stand) -> None:
    client = stand.client()
    tokens, cookie = sign_in(client)
    kept = call(client, "POST", CONFIRM, token=tokens["access_token"], cookie=cookie)
    assert kept.json() == {"stored": True}

    blocked, lost = sign_in(client)
    dropped = call(client, "POST", CONFIRM, token=blocked["access_token"])
    assert dropped.json() == {"stored": False}
    assert allowed(client, blocked["access_token"])  # the sign-in itself stands
    assert restore(client, lost).status_code == 401
    listing = call(client, "GET", ENTRIES, token=blocked["access_token"]).json()
    kinds = sorted((item["kind"], item["current"]) for item in listing["items"])
    assert kinds == [("device", False), ("session", True)]


def test_a_new_remembered_sign_in_replaces_the_previous_row_for_that_browser(stand: Stand) -> None:
    client = stand.client()
    _, first = sign_in(client)
    tokens, second = sign_in(client, cookie=first)
    assert second and second.split(".")[1] != first.split(".")[1]  # type: ignore[union-attr]
    assert restore(client, first).status_code == 401
    listing = call(client, "GET", ENTRIES, token=tokens["access_token"]).json()
    assert [item["kind"] for item in listing["items"]] == ["device"]
    assert sorted(str(row.revoked_reason) for row in stand.devices()) == ["None", "superseded"]


def test_ended_records_are_purged_after_the_retention_period(stand: Stand) -> None:
    client = stand.client(TrustedDevicePolicy(trust_seconds=DAY, retention_seconds=2 * DAY))
    tokens, cookie = sign_in(client)
    call(client, "POST", LOGOUT, json={"refresh_token": tokens["refresh_token"]}, cookie=cookie)
    _, kept = sign_in(client)
    with Session(stand.database.engine) as db, db.begin():
        for row in db.scalars(select(SecurityTrustedDevice)):
            if row.revoked_at is not None:
                row.revoked_at -= timedelta(days=3)
    sign_in(client, "viewer")  # issuing runs the bounded housekeeping
    remaining = stand.devices()
    assert len(remaining) == 2 and all(row.revoked_at is None for row in remaining)
    assert all(row.trusted_device_id is None for row in stand.sessions() if row.revoked_at)
    assert restore(client, kept).status_code == 200
