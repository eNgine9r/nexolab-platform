"""Remembered browsers on PostgreSQL: migration round trip and the rotation race (#2505).

SQLite ignores row locks, so only this file proves that concurrent tabs are
serialized by `SELECT ... FOR UPDATE` and that the migration is additive.
"""

from __future__ import annotations

import os
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
from pathlib import Path
from threading import Barrier
from uuid import uuid4

import pytest
from sqlalchemy import create_engine, inspect, text
from sqlalchemy.engine import make_url
from sqlalchemy.orm import Session

from app.db import Database
from app.model_registry import register_models
from app.security.authorization import Role
from app.security.local_models import SecurityLocalSession, SecurityTrustedDevice
from app.security.local_repository import LocalAuthRepository
from app.security.trusted_device_repository import (
    DeviceExchange,
    TrustedDeviceRepository,
    TrustedDeviceReuseError,
)

pytestmark = pytest.mark.skipif(
    not os.environ.get("DATABASE_URL", "").startswith("postgresql"),
    reason="requires PostgreSQL",
)

SERVICE_ROOT = Path(__file__).resolve().parents[1]
ORGANIZATION_ID = "11111111-1111-1111-1111-111111111111"
ORIGIN = "https://lab.example"
NEW_COLUMNS = {"sign_in_method", "trusted_device_id"}


def _alembic(database_url: str, *args: str) -> None:
    subprocess.run(
        [sys.executable, "-m", "alembic", *args],
        cwd=SERVICE_ROOT,
        env={**os.environ, "DATABASE_URL": database_url},
        check=True,
        capture_output=True,
        timeout=300,
    )


def _session_columns(database_url: str) -> set[str]:
    engine = create_engine(database_url)
    try:
        return {column["name"] for column in inspect(engine).get_columns("security_local_sessions")}
    finally:
        engine.dispose()


def _tables(database_url: str) -> set[str]:
    engine = create_engine(database_url)
    try:
        return set(inspect(engine).get_table_names())
    finally:
        engine.dispose()


@pytest.fixture
def database_url() -> str:
    source_url = make_url(os.environ["DATABASE_URL"])
    name = f"trusted_devices_{uuid4().hex[:12]}"
    admin = create_engine(source_url.set(database="postgres"), isolation_level="AUTOCOMMIT")
    with admin.connect() as connection:
        connection.execute(text(f'CREATE DATABASE "{name}"'))
    try:
        yield source_url.set(database=name).render_as_string(hide_password=False)
    finally:
        with admin.connect() as connection:
            connection.execute(text(f'DROP DATABASE IF EXISTS "{name}" WITH (FORCE)'))
        admin.dispose()


def _account(database: Database) -> tuple[LocalAuthRepository, str]:
    register_models()
    accounts = LocalAuthRepository(database)
    account = accounts.bootstrap_account(
        username="operator",
        password_hash="not-a-real-hash",
        email=None,
        display_name="Operator",
        organization_id=ORGANIZATION_ID,
        organization_slug="nexolab-lab",
        organization_name="NEXOLAB Laboratory",
        roles={Role.OPERATOR},
    )
    return accounts, account.id


def _sign_in(accounts: LocalAuthRepository, account_id: str, now: datetime) -> str:
    return accounts.create_session(
        account_id=account_id,
        refresh_token_hash=uuid4().hex + uuid4().hex,
        expires_at=now + timedelta(hours=8),
        source_ip=None,
        user_agent=None,
        now=now,
        sign_in_method="password",
    )


def test_migration_is_additive_and_its_rollback_keeps_accounts_and_sessions(
    database_url: str,
) -> None:
    _alembic(database_url, "upgrade", "20261211_0046")
    assert "security_trusted_devices" not in _tables(database_url)
    assert not NEW_COLUMNS & _session_columns(database_url)
    database = Database(database_url)
    accounts, account_id = _account(database)
    engine = create_engine(database_url)
    # A session written by the previous service image, which knows no new column.
    with engine.begin() as connection:
        connection.execute(
            text(
                "INSERT INTO security_local_sessions (id, account_id, refresh_token_hash, expires_at) "
                "VALUES (:id, :account, :hash, now() + interval '8 hours')"
            ),
            {"id": "old-image-session", "account": account_id, "hash": "0" * 64},
        )
    database.engine.dispose()

    _alembic(database_url, "upgrade", "head")
    assert "security_trusted_devices" in _tables(database_url)
    assert NEW_COLUMNS <= _session_columns(database_url)
    with engine.connect() as connection:
        assert connection.execute(
            text(
                "SELECT sign_in_method, trusted_device_id FROM security_local_sessions "
                "WHERE id = 'old-image-session'"
            )
        ).one() == (None, None)

    database = Database(database_url)
    accounts = LocalAuthRepository(database)
    now = datetime.now(UTC)
    session_id = _sign_in(accounts, account_id, now)
    device = TrustedDeviceRepository(database.engine).enroll(
        session_id=session_id,
        subject=account_id,
        secret_hash="1" * 64,
        origin=ORIGIN,
        browser="Chrome",
        platform="Linux",
        now=now,
        trust_seconds=30 * 86_400,
        enrollment_window_seconds=900,
    )
    # The database itself refuses values the service must never write.
    with pytest.raises(Exception, match="ck_security_trusted_devices"):
        with engine.begin() as connection:
            connection.execute(
                text("UPDATE security_trusted_devices SET sign_in_method = 'token' WHERE id = :id"),
                {"id": device.id},
            )
    database.engine.dispose()

    _alembic(database_url, "downgrade", "20261211_0046")
    assert "security_trusted_devices" not in _tables(database_url)
    assert not NEW_COLUMNS & _session_columns(database_url)
    with engine.connect() as connection:
        assert connection.execute(text("SELECT count(*) FROM security_local_sessions")).scalar_one() == 2
        assert connection.execute(text("SELECT count(*) FROM security_local_accounts")).scalar_one() == 1

    _alembic(database_url, "upgrade", "head")
    with engine.connect() as connection:
        assert connection.execute(text("SELECT count(*) FROM security_trusted_devices")).scalar_one() == 0
    engine.dispose()


def test_concurrent_tabs_get_one_rotation_one_session_and_reuse_is_revoked(
    database_url: str,
) -> None:
    _alembic(database_url, "upgrade", "head")
    database = Database(database_url)
    accounts, account_id = _account(database)
    devices = TrustedDeviceRepository(database.engine)
    now = datetime.now(UTC)
    session_id = _sign_in(accounts, account_id, now)
    device = devices.enroll(
        session_id=session_id,
        subject=account_id,
        secret_hash="a" * 64,
        origin=ORIGIN,
        browser=None,
        platform=None,
        now=now,
        trust_seconds=30 * 86_400,
        enrollment_window_seconds=900,
    )
    tabs = 6
    barrier = Barrier(tabs)

    def exchange(index: int, presented: str = "a", replacement: str = "b") -> DeviceExchange:
        barrier.wait(timeout=30)
        return devices.exchange(
            device_id=device.id,
            presented_hash=presented * 64,
            replacement_hash=replacement * 64,
            derived_refresh_hash="c" * 64,
            fallback_refresh_hash=f"{index:064x}",
            recovery_after=now - timedelta(seconds=30),
            now=now,
            origin=ORIGIN,
            not_before=None,
            session_expires_at=now + timedelta(hours=8),
            google_account_id=None,
            source_ip=None,
            user_agent=None,
        )

    with ThreadPoolExecutor(max_workers=tabs) as pool:
        results = list(pool.map(exchange, range(tabs)))
    assert sum(result.rotated for result in results) == 1
    assert {result.session_id for result in results} == {results[0].session_id}
    assert all(result.derived_refresh for result in results)
    with Session(database.engine) as session:
        stored = session.get(SecurityTrustedDevice, device.id)
        assert stored.secret_hash == "b" * 64 and stored.revoked_at is None
        linked = session.query(SecurityLocalSession).filter_by(trusted_device_id=device.id).count()
        assert linked == 2  # the sign-in and exactly one restored session

    # The replaced secret outside the recovery window ends the trust for everyone.
    with Session(database.engine) as session, session.begin():
        session.get(SecurityTrustedDevice, device.id).rotated_at = now - timedelta(seconds=31)
    barrier = Barrier(1)
    with pytest.raises(TrustedDeviceReuseError):
        exchange(99)
    with Session(database.engine) as session:
        stored = session.get(SecurityTrustedDevice, device.id)
        assert stored.revoked_reason == "reuse_detected"
        active = (
            session.query(SecurityLocalSession)
            .filter_by(trusted_device_id=device.id, revoked_at=None)
            .count()
        )
        assert active == 0
    database.engine.dispose()
