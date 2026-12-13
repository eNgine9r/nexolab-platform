from __future__ import annotations

import json
import time
from base64 import urlsafe_b64decode, urlsafe_b64encode
from collections.abc import Iterator
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from pathlib import Path
from uuid import uuid4

import jwt
import pytest
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.config import Settings
from app.main import create_app
from app.security.authorization import Role
from app.security.google_bridge import (
    ASSERTION_HEADER,
    REFRESH_AUDIENCE,
    SESSION_AUDIENCE,
    SOCKET_AUDIENCE,
    GoogleBridgeUnavailableError,
    verify_google_assertion,
)
from app.security.local_models import SecurityLocalAccount, SecurityLocalSession
from app.security.local_repository import LocalAuthRepository
from app.security.models import SecurityIdentity, SecurityOrganizationMembership
from app.security.passwords import hash_password
from tests.test_local_auth_api import ORGANIZATION_ID, PASSWORD, authorization, login
from tests.test_local_user_admin_app_composition import write_key_pair
from tests.websocket_test_support import websocket_session


EXCHANGE = "/api/v1/auth/google/session"
REFRESH = "/api/v1/auth/local/refresh"
SUBJECT = "123456789012345678901"
OTHER_SUBJECT = "222222222222222222222"


@dataclass
class Gateway:
    path: Path
    key: Ed25519PrivateKey
    client: TestClient
    viewer: str
    admin: str

    def write_config(self, bindings: dict[str, str]) -> None:
        public_key = self.key.public_key().public_bytes(
            serialization.Encoding.PEM, serialization.PublicFormat.SubjectPublicKeyInfo
        ).decode()
        self.path.write_text(json.dumps({"public_key": public_key, "bindings": bindings}))

    def headers(self, **overrides: object) -> dict[str, str]:
        now = int(time.time())
        claims = {
            "iss": "urn:nexolab:google-gateway",
            "aud": SESSION_AUDIENCE,
            "sub": SUBJECT,
            "jti": str(uuid4()),
            "iat": now,
            "exp": now + 30,
            **overrides,
        }
        return {ASSERTION_HEADER: jwt.encode(claims, self.key, algorithm="EdDSA")}


@pytest.fixture
def gateway(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Iterator[Gateway]:
    private, public = write_key_pair(tmp_path)
    config = tmp_path / "bindings.json"
    monkeypatch.setenv("AUTH_LOCAL_ENABLED", "true")
    monkeypatch.setenv("AUTH_LOCAL_PRIVATE_KEY_FILE", str(private))
    monkeypatch.setenv("AUTH_LOCAL_PUBLIC_KEY_FILE", str(public))
    monkeypatch.setenv("AUTH_GOOGLE_BRIDGE_FILE", str(config))
    app = create_app(
        Settings(
            database_url=f"sqlite:///{tmp_path / 'google.db'}",
            auth_mode="jwt",
            auto_create_schema=True,
            mqtt_enabled=False,
            auth_default_organization_id=ORGANIZATION_ID,
        )
    )
    with TestClient(app) as client:
        repository = LocalAuthRepository(app.state.database)
        password_hash = hash_password(PASSWORD)
        viewer, admin = [
            repository.bootstrap_account(
                username=username,
                password_hash=password_hash,
                email=f"{username}@example.test",
                display_name=username,
                organization_id=ORGANIZATION_ID,
                organization_slug="local",
                organization_name="Local",
                roles={role},
            ).id
            for username, role in (("viewer", Role.VIEWER), ("admin", Role.ADMINISTRATOR))
        ]
        instance = Gateway(config, Ed25519PrivateKey.generate(), client, viewer, admin)
        instance.write_config({SUBJECT: viewer, OTHER_SUBJECT: admin})
        yield instance


def test_exchange_is_revocable_once_only_and_keeps_local_roles(gateway: Gateway) -> None:
    client = gateway.client
    sid = str(uuid4())
    headers = gateway.headers(jti=sid)
    headers.update({"X-Forwarded-Email": "admin@example.test", "X-User": "admin"})
    response = client.post(EXCHANGE, headers=headers)
    assert response.status_code == 200
    assert response.headers["cache-control"] == "no-store"
    tokens = response.json()
    assert tokens["subject"] == gateway.viewer
    assert tokens["session_id"] == sid
    session = client.get("/api/v1/auth/session", headers=authorization(tokens["access_token"]))
    assert session.json()["memberships"][0]["roles"] == ["viewer"]
    assert session.json()["identity"]["provider"] == "nexolab-local"
    assert SUBJECT not in session.text
    assert client.post(EXCHANGE, headers=headers).status_code == 401
    assert client.post(
        "/api/v1/auth/local/logout", json={"refresh_token": tokens["refresh_token"]}
    ).status_code == 204
    assert client.get(
        "/api/v1/auth/session", headers=authorization(tokens["access_token"])
    ).status_code == 401
    assert client.post(EXCHANGE, headers=headers).status_code == 401
    admin = login(client, "admin")
    audit = client.get("/api/v1/audit/events", headers=authorization(admin["access_token"]))
    events = [item for item in audit.json()["items"] if item["actor_subject"] == gateway.viewer]
    assert len(events) == 1
    assert events[0]["after_snapshot"]["method"] == "google"
    assert SUBJECT not in audit.text
    assert headers[ASSERTION_HEADER] not in audit.text


def test_concurrent_exchange_cannot_issue_twice(gateway: Gateway) -> None:
    headers = gateway.headers()

    def exchange() -> int:
        return gateway.client.post(EXCHANGE, headers=headers).status_code

    with ThreadPoolExecutor(max_workers=2) as pool:
        requests = [pool.submit(exchange) for _ in range(2)]
        assert sorted(task.result() for task in requests) == [200, 401]


def test_even_signed_duplicate_fields_or_unexpected_headers_fail(gateway: Gateway) -> None:
    header, payload, _ = gateway.headers()[ASSERTION_HEADER].split(".")
    raw_header = urlsafe_b64decode(header + "==")
    raw_payload = urlsafe_b64decode(payload + "==")
    for head, body in [
        (b'{"alg":"RS256",' + raw_header[1:], raw_payload),
        (b'{"kid":"unknown",' + raw_header[1:], raw_payload),
        (raw_header, b'{"sub":"999",' + raw_payload[1:]),
        (raw_header, b'{"only":"one-claim"}'),
    ]:
        data = b".".join(urlsafe_b64encode(item).rstrip(b"=") for item in (head, body))
        signature = urlsafe_b64encode(gateway.key.sign(data)).rstrip(b"=")
        headers = {ASSERTION_HEADER: (data + b"." + signature).decode()}
        assert gateway.client.post(EXCHANGE, headers=headers).status_code == 401


def test_rejects_untrusted_claims_signatures_and_client_identity(gateway: Gateway) -> None:
    client = gateway.client
    headers = gateway.headers()
    token = headers[ASSERTION_HEADER]
    now = int(time.time())
    for overrides in [
        {"aud": REFRESH_AUDIENCE}, {"aud": [SESSION_AUDIENCE]}, {"iss": "other"},
        {"iat": now - 40, "exp": now - 10}, {"exp": now + 60},
        {"iat": now + 10}, {"iat": str(now)}, {"exp": 1.5}, {"iat": True},
        {"sub": "admin@example.test"}, {"sub": 123}, {"sub": "9" * 256},
        {"sub": "１２"}, {"email": "admin@example.test"}, {"jti": "123"},
        {"jti": str(uuid4()).upper()}, {"jti": "11111111-1111-1111-1111-111111111111"},
    ]:
        response = client.post(EXCHANGE, headers=gateway.headers(**overrides))
        assert response.status_code == 401
        assert response.json()["detail"]["code"] == "invalid_google_assertion"
        assert response.headers["cache-control"] == "no-store"
        assert SUBJECT not in response.text
    for bad_headers in [
        {}, {"X-Forwarded-Email": "viewer@example.test"},
        {"Authorization": f"Bearer {token}"}, {ASSERTION_HEADER: ""},
        {ASSERTION_HEADER: "x" * 2049}, {ASSERTION_HEADER: token + "x"},
        [(ASSERTION_HEADER, token), (ASSERTION_HEADER, token)],
    ]:
        assert client.post(EXCHANGE, headers=bad_headers).status_code == 401
    assert client.post(EXCHANGE, headers=headers, json={"username": "admin"}).status_code == 401
    assert client.post(EXCHANGE + "?username=admin", headers=headers).status_code == 401
    assert client.post(EXCHANGE, headers=gateway.headers(sub="999")).status_code == 403
    gateway.key = Ed25519PrivateKey.generate()
    assert client.post(EXCHANGE, headers=gateway.headers()).status_code == 401
    with Session(client.app.state.database.engine) as db:
        assert db.scalar(select(SecurityLocalSession.id)) is None


def test_unavailable_or_ambiguous_config_never_blocks_lan_login(gateway: Gateway) -> None:
    client = gateway.client
    headers = gateway.headers()
    for path in (None, "relative.json"):
        with pytest.raises(GoogleBridgeUnavailableError):
            verify_google_assertion(path, headers[ASSERTION_HEADER], audience=SESSION_AUDIENCE)
    raw = gateway.path.read_text()
    gateway.path.unlink()
    assert client.post(EXCHANGE, headers=headers).status_code == 503
    for data in [
        " " * 65537,
        raw.replace('"bindings"', '"bindings": {}, "bindings"'),
        raw.replace(f'"{SUBJECT}"', f'"{SUBJECT}": "other", "{SUBJECT}"'),
        raw.replace(gateway.viewer, gateway.admin),
        raw.replace(gateway.viewer, "viewer@example.test"),
        raw.replace(SUBJECT, "admin@example.test"),
        raw.replace("BEGIN PUBLIC KEY", "BEGIN PRIVATE KEY"),
    ]:
        gateway.path.write_text(data)
        response = client.post(EXCHANGE, headers=headers)
        assert response.status_code == 503
        assert response.headers["cache-control"] == "no-store"
        assert SUBJECT not in response.text and str(gateway.path) not in response.text
    gateway.path.write_text(raw)
    gateway.path.chmod(0o666)
    assert client.post(EXCHANGE, headers=headers).status_code == 503
    tokens = login(client, "viewer")
    assert client.post(REFRESH, json={"refresh_token": tokens["refresh_token"]}).status_code == 200


def test_bridge_is_unavailable_without_local_auth(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("AUTH_LOCAL_ENABLED", "false")
    monkeypatch.setenv("AUTH_GOOGLE_BRIDGE_FILE", str(tmp_path / "unused.json"))
    app = create_app(
        Settings(
            database_url=f"sqlite:///{tmp_path / 'disabled.db'}",
            auto_create_schema=True,
            auth_mode="disabled",
            mqtt_enabled=False,
        )
    )
    with TestClient(app) as client:
        assert client.post(EXCHANGE).status_code == 404
        client.headers[ASSERTION_HEADER] = "untrusted"
        with websocket_session(client, "/api/v1/telemetry/live") as websocket:
            assert websocket.receive()["code"] == 1008


def test_binding_requires_live_account_subject_membership_and_no_lockout(gateway: Gateway) -> None:
    client = gateway.client
    gateway.write_config({SUBJECT: str(uuid4())})
    assert client.post(EXCHANGE, headers=gateway.headers()).status_code == 403
    gateway.write_config({SUBJECT: gateway.viewer})
    with Session(client.app.state.database.engine) as db:
        account = db.get(SecurityLocalAccount, gateway.viewer)
        identity = db.get(SecurityIdentity, account.identity_id)
        membership = db.scalar(select(SecurityOrganizationMembership).where(
            SecurityOrganizationMembership.identity_id == identity.id
        ))
        for field, name, value, status in [
            (identity, "subject", str(uuid4()), 403),
            (identity, "provider", "other", 403),
            (account, "is_active", False, 403),
            (identity, "is_active", False, 403),
            (membership, "is_active", False, 403),
            (account, "locked_until", datetime.now(UTC) + timedelta(minutes=1), 429),
        ]:
            original = getattr(field, name)
            setattr(field, name, value)
            db.commit()
            response = client.post(EXCHANGE, headers=gateway.headers())
            assert response.status_code == status
            assert response.headers["cache-control"] == "no-store"
            setattr(field, name, original)
            db.commit()
        assert db.scalar(select(SecurityLocalSession.id)) is None


def test_google_refresh_checks_subject_before_rotation_and_during_recovery(gateway: Gateway) -> None:
    client = gateway.client
    initial = client.post(EXCHANGE, headers=gateway.headers()).json()
    body = {"refresh_token": initial["refresh_token"]}
    good = gateway.headers(aud=REFRESH_AUDIENCE)
    wrong = gateway.headers(aud=REFRESH_AUDIENCE, sub=OTHER_SUBJECT)
    for headers in [wrong, gateway.headers(), {ASSERTION_HEADER: "bad"}]:
        response = client.post(REFRESH, json=body, headers=headers)
        assert response.status_code == 401
        assert response.headers["cache-control"] == "no-store"
        assert body["refresh_token"] not in response.text
    response = client.post(REFRESH, json={"refresh_token": "sensitive"}, headers=good)
    assert response.status_code == 401 and "sensitive" not in response.text
    with Session(client.app.state.database.engine) as db:
        session = db.get(SecurityLocalSession, initial["session_id"])
        assert session.last_refreshed_at == session.created_at
    refreshed = client.post(REFRESH, json=body, headers=good)
    assert refreshed.status_code == 200
    assert refreshed.json()["session_id"] == initial["session_id"]
    assert client.post(REFRESH, json=body, headers=wrong).status_code == 401
    gateway.write_config({OTHER_SUBJECT: gateway.admin})
    assert client.post(REFRESH, json=body, headers=good).status_code == 403


def test_socket_authentication_is_bound_to_forwarded_subject(gateway: Gateway) -> None:
    client = gateway.client
    viewer = login(client, "viewer")
    for headers, allowed in [
        (gateway.headers(aud=SOCKET_AUDIENCE), True),
        (gateway.headers(aud=SOCKET_AUDIENCE, sub=OTHER_SUBJECT), False),
        (gateway.headers(aud=SESSION_AUDIENCE), False),
        ({ASSERTION_HEADER: "invalid"}, False),
    ]:
        client.headers.update(headers)
        with websocket_session(client, "/api/v1/telemetry/live") as websocket:
            websocket.send_json({
                "type": "authenticate",
                "access_token": viewer["access_token"],
                "organization_id": ORGANIZATION_ID,
            })
            if allowed:
                assert websocket.receive_json()["subject"] == gateway.viewer
            else:
                assert websocket.receive()["code"] == 1008
