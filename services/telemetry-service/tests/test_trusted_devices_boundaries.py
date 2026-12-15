"""Remembered browsers at the system boundaries (#2505, ADR 0015).

The Google gateway, the long-lived WebSocket, administrator actions, operator
recovery commands and the configuration that turns the feature on.
"""

from __future__ import annotations

import json
from datetime import UTC, datetime, timedelta
from functools import partial
from pathlib import Path
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

import app.main as main_module
from app.db import Database
from app.live_api import create_live_router
from app.security import local_cli
from app.security.authorization import Permission, Role
from app.security.google_bridge import DEVICE_AUDIENCE, SOCKET_AUDIENCE
from app.security.local_config import LocalAuthSettings
from app.security.local_models import SecurityLocalSession, SecurityTrustedDevice
from app.security.models import SecurityOrganizationMembership
from app.security.trusted_devices import DEVICE_COOKIE, TrustedDevicePolicy
from tests.test_google_bridge import (  # noqa: F401 - `gateway` is a fixture
    EXCHANGE,
    OTHER_SUBJECT,
    SUBJECT,
    Gateway,
    gateway,
)
from tests.test_local_auth_api import ORGANIZATION_ID, PASSWORD
from tests.test_local_user_admin import build_runtime, create_engineer
from tests.websocket_test_support import websocket_session

ORIGIN = "https://testserver"
THIRTY_DAYS = 30 * 86_400
LOGIN = "/api/v1/auth/local/login"
LOGOUT = "/api/v1/auth/local/logout"
RESTORE = "/api/v1/auth/device/restore"
REMEMBER = "/api/v1/auth/device/remember"
LIVE = "/api/v1/telemetry/live"


@pytest.fixture
def remembering(monkeypatch: pytest.MonkeyPatch) -> None:
    """Turn the policy on and make an open socket re-check its session quickly."""

    monkeypatch.setenv("AUTH_LOCAL_TRUSTED_DEVICE_SECONDS", str(THIRTY_DAYS))
    monkeypatch.setenv("WEBSOCKET_HEARTBEAT_SECONDS", "1")
    monkeypatch.setattr(
        main_module,
        "create_live_router",
        partial(create_live_router, session_recheck_seconds=0.05),
    )


def send(
    client: TestClient,
    path: str,
    *,
    json: dict | None = None,
    token: str | None = None,
    cookie: str | None = None,
    headers: dict[str, str] | None = None,
):
    client.cookies.clear()
    sent = {"Origin": ORIGIN}
    if token is not None:
        sent["Authorization"] = f"Bearer {token}"
    if cookie is not None:
        sent["Cookie"] = f"{DEVICE_COOKIE}={cookie}"
    sent.update(headers or {})
    return client.post(path, json=json, headers=sent)


def issued_cookie(response) -> str | None:
    for header in response.headers.get_list("set-cookie"):
        name, _, rest = header.partition("=")
        if name == DEVICE_COOKIE:
            return rest.split(";", 1)[0]
    return None


def device_assertion(gateway: Gateway, **claims: object) -> dict[str, str]:
    return gateway.headers(aud=DEVICE_AUDIENCE, **claims)


def devices(gateway: Gateway) -> list[SecurityTrustedDevice]:
    with Session(gateway.client.app.state.database.engine) as session:
        return list(session.scalars(select(SecurityTrustedDevice)))


# --- Google gateway -----------------------------------------------------------


def test_google_browser_is_remembered_and_restored_only_for_the_same_verified_person(
    remembering: None, gateway: Gateway
) -> None:
    client = gateway.client
    tokens = client.post(EXCHANGE, headers=gateway.headers()).json()
    assert tokens["subject"] == gateway.viewer and "device_trust" not in tokens

    # Remembering needs the gateway to vouch for the same person on that request.
    proof = {"refresh_token": tokens["refresh_token"]}
    bare = send(client, REMEMBER, token=tokens["access_token"], json=proof)
    assert bare.json()["reason"] == "gateway_required" and issued_cookie(bare) is None
    other = send(
        client,
        REMEMBER,
        token=tokens["access_token"],
        json=proof,
        headers=device_assertion(gateway, sub=OTHER_SUBJECT),
    )
    assert other.status_code == 403 and other.json()["detail"]["code"] == "google_access_denied"
    wrong_purpose = send(
        client, REMEMBER, token=tokens["access_token"], json=proof, headers=gateway.headers()
    )
    assert wrong_purpose.status_code == 401
    assert devices(gateway) == []

    remembered = send(
        client, REMEMBER, token=tokens["access_token"], json=proof, headers=device_assertion(gateway)
    )
    cookie = issued_cookie(remembered)
    assert remembered.json()["status"] == "active" and cookie
    (device,) = devices(gateway)
    assert device.sign_in_method == "google" and device.account_id == gateway.viewer

    # Admission by Google alone never restores a browser: not without the
    # assertion, and not for another admitted person.
    assert send(client, RESTORE, cookie=cookie).status_code == 401
    assert send(
        client, RESTORE, cookie=cookie, headers=gateway.headers(aud=SOCKET_AUDIENCE)
    ).status_code == 401
    assert devices(gateway)[0].revoked_at is None

    restored = send(client, RESTORE, cookie=cookie, headers=device_assertion(gateway))
    assert restored.status_code == 200 and restored.json()["subject"] == gateway.viewer
    cookie = issued_cookie(restored)

    # Removing the binding ends the path at once, and the cookie is not burnt.
    gateway.write_config({OTHER_SUBJECT: gateway.admin})
    unbound = send(client, RESTORE, cookie=cookie, headers=device_assertion(gateway))
    assert unbound.status_code == 403 and issued_cookie(unbound) is None
    gateway.path.unlink()
    assert send(
        client, RESTORE, cookie=cookie, headers=device_assertion(gateway)
    ).status_code == 503
    assert devices(gateway)[0].revoked_at is None

    # Google now vouches for someone else on a browser that holds the secret:
    # the browser has changed hands, so the trust and its sessions end.
    gateway.write_config({SUBJECT: gateway.viewer, OTHER_SUBJECT: gateway.admin})
    changed = send(
        client, RESTORE, cookie=cookie, headers=device_assertion(gateway, sub=OTHER_SUBJECT)
    )
    assert changed.status_code == 401 and issued_cookie(changed) == ""
    assert devices(gateway)[0].revoked_reason == "identity_changed"
    session = client.get(
        "/api/v1/auth/session",
        headers={"Authorization": f"Bearer {restored.json()['access_token']}"},
    )
    assert session.status_code == 401
    assert send(
        client, RESTORE, cookie=cookie, headers=device_assertion(gateway)
    ).status_code == 401


def test_gateway_identity_cannot_restore_a_password_browser_of_someone_else(
    remembering: None, gateway: Gateway
) -> None:
    client = gateway.client
    signed_in = send(
        client, LOGIN, json={"username": "viewer", "password": PASSWORD, "remember_device": True}
    )
    cookie = issued_cookie(signed_in)
    assert cookie and devices(gateway)[0].sign_in_method == "password"

    # A guessed secret with another person's assertion changes nothing.
    guess = f"v1.{cookie.split('.')[1]}.{'g' * 64}"
    assert send(
        client, RESTORE, cookie=guess, headers=device_assertion(gateway, sub=OTHER_SUBJECT)
    ).status_code == 401
    assert devices(gateway)[0].revoked_at is None
    same_person = send(client, RESTORE, cookie=cookie, headers=device_assertion(gateway))
    assert same_person.status_code == 200
    # Without a gateway in front (LAN over HTTPS) the cookie alone is enough.
    alone = send(client, RESTORE, cookie=issued_cookie(same_person))
    assert alone.status_code == 200
    # The real secret presented by another admitted person ends the trust.
    assert send(
        client,
        RESTORE,
        cookie=issued_cookie(alone),
        headers=device_assertion(gateway, sub=OTHER_SUBJECT),
    ).status_code == 401
    assert devices(gateway)[0].revoked_reason == "identity_changed"


# --- Open connections ---------------------------------------------------------


def _authenticate(websocket, access_token: str) -> None:
    websocket.send_json(
        {"type": "authenticate", "access_token": access_token, "organization_id": ORGANIZATION_ID}
    )
    assert websocket.receive_json()["type"] == "authenticated"


def _frames_until_close(websocket, limit: int = 12) -> tuple[list[str], int | None]:
    """Collect frame types until the server closes; returns them and the close code."""

    seen: list[str] = []
    for _ in range(limit):
        message = websocket.receive()
        if message["type"] == "websocket.close":
            return seen, message["code"]
        seen.append(json.loads(message["text"])["type"])
    return seen, None


def test_open_socket_survives_checks_and_ends_when_its_browser_is_revoked(
    remembering: None, gateway: Gateway
) -> None:
    client = gateway.client
    desk = send(
        client, LOGIN, json={"username": "viewer", "password": PASSWORD, "remember_device": True}
    ).json()
    phone_response = send(
        client, LOGIN, json={"username": "viewer", "password": PASSWORD, "remember_device": True}
    )
    phone, phone_cookie = phone_response.json(), issued_cookie(phone_response)
    client.cookies.clear()

    with websocket_session(client, LIVE) as desk_socket:
        _authenticate(desk_socket, desk["access_token"])
        with websocket_session(client, LIVE) as phone_socket:
            _authenticate(phone_socket, phone["access_token"])
            # Several session checks pass while nothing has changed.
            assert phone_socket.receive_json()["type"] == "heartbeat"
            assert phone_socket.receive_json()["type"] == "heartbeat"

            revoked = send(
                client,
                "/api/v1/auth/device/entries/revoke",
                token=desk["access_token"],
                json={"kind": "device", "id": phone_cookie.split(".")[1]},  # type: ignore[union-attr]
            )
            assert revoked.json() == {"revoked": True, "current": False}
            frames, code = _frames_until_close(phone_socket)
            assert code == 1008 and frames[-1] == "error"
        # The desk keeps its stream.
        assert desk_socket.receive_json()["type"] == "heartbeat"


def test_open_socket_ends_on_sign_out_lost_rights_and_removed_binding(
    remembering: None, gateway: Gateway
) -> None:
    client = gateway.client
    database = client.app.state.database

    tokens = send(client, LOGIN, json={"username": "viewer", "password": PASSWORD}).json()
    with websocket_session(client, LIVE) as websocket:
        _authenticate(websocket, tokens["access_token"])
        assert send(client, LOGOUT, json={"refresh_token": tokens["refresh_token"]}).status_code == 204
        assert _frames_until_close(websocket)[1] == 1008

    tokens = send(client, LOGIN, json={"username": "viewer", "password": PASSWORD}).json()
    with websocket_session(client, LIVE) as websocket:
        _authenticate(websocket, tokens["access_token"])
        with Session(database.engine) as session, session.begin():
            for membership in session.scalars(select(SecurityOrganizationMembership)):
                membership.is_active = False
        assert _frames_until_close(websocket)[1] == 1008
    with Session(database.engine) as session, session.begin():
        for membership in session.scalars(select(SecurityOrganizationMembership)):
            membership.is_active = True

    tokens = client.post(EXCHANGE, headers=gateway.headers()).json()
    client.headers.update(gateway.headers(aud=SOCKET_AUDIENCE))
    with websocket_session(client, LIVE) as websocket:
        _authenticate(websocket, tokens["access_token"])
        assert websocket.receive_json()["type"] == "heartbeat"
        gateway.write_config({OTHER_SUBJECT: gateway.admin})
        assert _frames_until_close(websocket)[1] == 1008


def test_open_socket_outlives_the_idle_window_and_still_ends_when_revoked(
    remembering: None, gateway: Gateway
) -> None:
    """A wall monitor that only streams is in use: the idle window alone must not stop it."""

    client = gateway.client
    database = client.app.state.database
    tokens = send(client, LOGIN, json={"username": "viewer", "password": PASSWORD}).json()
    bearer = {"Authorization": f"Bearer {tokens['access_token']}", "X-Organization-ID": ORGANIZATION_ID}

    with websocket_session(client, LIVE) as websocket:
        _authenticate(websocket, tokens["access_token"])
        # Nine hours pass without a single refresh.
        with Session(database.engine) as session, session.begin():
            row = session.get(SecurityLocalSession, tokens["session_id"])
            row.last_refreshed_at -= timedelta(hours=9)
            row.expires_at -= timedelta(hours=9)
        # A request and a new connection are refused: the session has expired.
        assert client.get("/api/v1/auth/session", headers=bearer).status_code == 401
        with websocket_session(client, LIVE) as late:
            late.send_json(
                {
                    "type": "authenticate",
                    "access_token": tokens["access_token"],
                    "organization_id": ORGANIZATION_ID,
                }
            )
            assert _frames_until_close(late)[1] == 1008
        # The open stream passes many checks meanwhile and keeps running.
        assert websocket.receive_json()["type"] == "heartbeat"
        assert websocket.receive_json()["type"] == "heartbeat"

        # Another browser of the same person still sees that screen and can end it.
        other = send(client, LOGIN, json={"username": "viewer", "password": PASSWORD}).json()
        listed = client.get(
            "/api/v1/auth/device/entries",
            headers={"Authorization": f"Bearer {other['access_token']}"},
        ).json()["items"]
        monitor = [entry for entry in listed if entry["id"] == tokens["session_id"]]
        assert [(entry["kind"], entry["current"], entry["status"]) for entry in monitor] == [
            ("session", False, "active")
        ]
        revoked = send(
            client,
            "/api/v1/auth/device/entries/revoke",
            token=other["access_token"],
            json={"kind": "session", "id": tokens["session_id"]},
        )
        assert revoked.json() == {"revoked": True, "current": False}
        frames, code = _frames_until_close(websocket)
        assert code == 1008 and frames[-1] == "error"

    # With the stream gone, an expired session is not listed.
    with Session(database.engine) as session, session.begin():
        row = session.get(SecurityLocalSession, tokens["session_id"])
        row.revoked_at = None
    client.app.state.local_auth_service._open_streams[tokens["session_id"]] -= 61
    listed = client.get(
        "/api/v1/auth/device/entries",
        headers={"Authorization": f"Bearer {other['access_token']}"},
    ).json()["items"]
    assert tokens["session_id"] not in [entry["id"] for entry in listed]


# --- Administrator actions ----------------------------------------------------


def _remember(database, account_id: str) -> str:
    now = datetime.now(UTC)
    device_id = str(uuid4())
    with Session(database.engine) as session, session.begin():
        session.add(
            SecurityTrustedDevice(
                id=device_id,
                account_id=account_id,
                secret_hash=uuid4().hex + uuid4().hex,
                origin=ORIGIN,
                sign_in_method="password",
                created_at=now,
                expires_at=now + timedelta(days=30),
                rotated_at=now,
                last_used_at=now,
            )
        )
    return device_id


def _reason(database, device_id: str) -> str | None:
    with Session(database.engine) as session:
        return session.get(SecurityTrustedDevice, device_id).revoked_reason


def test_administrator_actions_end_trust_except_a_plain_rights_change(tmp_path: Path) -> None:
    database, _, _, service, actor, actor_identity_id = build_runtime(tmp_path)
    user = create_engineer(service, actor=actor, actor_identity_id=actor_identity_id)
    context = {
        "organization_id": ORGANIZATION_ID,
        "account_id": user.account_id,
        "actor_identity_id": actor_identity_id,
        "actor": actor,
        "reason": "test",
        "request_id": "request",
        "source_ip": "127.0.0.1",
        "user_agent": "pytest",
    }

    # New rights apply through the server on the next request. The browser stays remembered.
    kept = _remember(database, user.account_id)
    service.set_permissions(
        permissions={Permission.READ_DASHBOARD, Permission.READ_TELEMETRY}, **context
    )
    service.update_user(role=Role.LABORATORY_TECHNICIAN.value, is_active=None, **context)
    assert _reason(database, kept) is None

    service.revoke_sessions(**context)
    assert _reason(database, kept) == "sessions_revoked"

    reset = _remember(database, user.account_id)
    service.reset_password(password="Another-password-456", **context)
    assert _reason(database, reset) == "password_reset"

    disabled = _remember(database, user.account_id)
    service.update_user(role=None, is_active=False, **context)
    assert _reason(database, disabled) == "account_disabled"
    database.dispose()


# --- Operator recovery and configuration --------------------------------------


def test_operator_commands_revoke_and_purge_remembered_browsers(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    database, _, local, service, actor, actor_identity_id = build_runtime(tmp_path)
    user = create_engineer(service, actor=actor, actor_identity_id=actor_identity_id)
    admin_id = local.get_account("admin").id
    first, second = _remember(database, user.account_id), _remember(database, admin_id)
    now = datetime.now(UTC)
    session_id = local.create_session(
        account_id=user.account_id,
        refresh_token_hash="b" * 64,
        expires_at=now + timedelta(hours=1),
        source_ip=None,
        user_agent=None,
        now=now,
    )
    with Session(database.engine) as session, session.begin():
        session.get(SecurityLocalSession, session_id).trusted_device_id = first
    database.dispose()
    monkeypatch.setenv("DATABASE_URL", f"sqlite:///{tmp_path / 'local-user-admin.db'}")

    assert local_cli.main(["revoke-trusted-devices", "--username", "engineer.one"]) == 0
    assert "revoked 1 remembered browsers for 'engineer.one'" in capsys.readouterr().out
    check = Database(f"sqlite:///{tmp_path / 'local-user-admin.db'}")
    assert (_reason(check, first), _reason(check, second)) == ("operator", None)
    with Session(check.engine) as session:
        assert session.get(SecurityLocalSession, session_id).revoked_at is not None

    assert local_cli.main(["revoke-trusted-devices", "--all"]) == 0
    assert "revoked 1 remembered browsers for every account" in capsys.readouterr().out
    assert _reason(check, second) == "operator"
    with pytest.raises(SystemExit):
        local_cli.main(["revoke-trusted-devices"])

    with Session(check.engine) as session, session.begin():
        session.get(SecurityTrustedDevice, first).revoked_at = now - timedelta(days=91)
    assert local_cli.main(["purge-trusted-devices"]) == 0
    assert "purged 1 ended remembered-browser records" in capsys.readouterr().out
    with Session(check.engine) as session:
        assert session.get(SecurityTrustedDevice, first) is None
        assert session.get(SecurityTrustedDevice, second) is not None
    check.dispose()


def test_policy_is_off_by_default_and_read_from_the_environment(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    for name in (
        "AUTH_LOCAL_TRUSTED_DEVICE_SECONDS",
        "AUTH_LOCAL_TRUSTED_DEVICE_RETENTION_SECONDS",
        "AUTH_LOCAL_TRUSTED_DEVICE_NOT_BEFORE",
    ):
        monkeypatch.delenv(name, raising=False)
    assert TrustedDevicePolicy.from_environment() == TrustedDevicePolicy()
    assert not TrustedDevicePolicy.from_environment().enabled

    monkeypatch.setenv("AUTH_LOCAL_TRUSTED_DEVICE_SECONDS", str(THIRTY_DAYS))
    # Compose passes an unset variable as an empty string.
    monkeypatch.setenv("AUTH_LOCAL_TRUSTED_DEVICE_NOT_BEFORE", "")
    policy = TrustedDevicePolicy.from_environment()
    assert (policy.trust_days, policy.not_before, policy.retention_seconds) == (30, None, 90 * 86_400)

    monkeypatch.setenv("AUTH_LOCAL_TRUSTED_DEVICE_NOT_BEFORE", "2026-12-15T10:00:00+00:00")
    assert TrustedDevicePolicy.from_environment().not_before == datetime(
        2026, 12, 15, 10, tzinfo=UTC
    )
    monkeypatch.setenv("AUTH_LOCAL_TRUSTED_DEVICE_SECONDS", str(THIRTY_DAYS + 1))
    with pytest.raises(ValueError):
        LocalAuthSettings()


def test_enabled_local_auth_rejects_an_ambiguous_floor_or_a_lifetime_under_a_day(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("AUTH_LOCAL_ENABLED", "true")
    monkeypatch.setenv("AUTH_LOCAL_PRIVATE_KEY_FILE", str(tmp_path / "private.pem"))
    monkeypatch.setenv("AUTH_LOCAL_PUBLIC_KEY_FILE", str(tmp_path / "public.pem"))
    monkeypatch.setenv("AUTH_LOCAL_TRUSTED_DEVICE_SECONDS", "3600")
    with pytest.raises(ValueError, match="AUTH_LOCAL_TRUSTED_DEVICE_SECONDS"):
        LocalAuthSettings()
    monkeypatch.setenv("AUTH_LOCAL_TRUSTED_DEVICE_SECONDS", "86400")
    monkeypatch.setenv("AUTH_LOCAL_TRUSTED_DEVICE_NOT_BEFORE", "2026-12-15T10:00:00")
    with pytest.raises(ValueError, match="AUTH_LOCAL_TRUSTED_DEVICE_NOT_BEFORE"):
        LocalAuthSettings()
