"""PostgreSQL state for remembered browsers (#2505, ADR 0015).

Every method is one short transaction. The secret is compared and replaced
under a row lock and with a compare-and-swap update, so two tabs presenting
the same cookie get one rotation and one session, on PostgreSQL and SQLite.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Literal
from uuid import uuid4

from sqlalchemy import delete, func, or_, select, update
from sqlalchemy.engine import Engine
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.security.local_models import (
    SecurityLocalAccount,
    SecurityLocalSession,
    SecurityTrustedDevice,
)
from app.security.local_repository import (
    LOCAL_AUTH_PROVIDER,
    LocalAccountRecord,
    account_record,
    bounded,
)
from app.security.models import SecurityIdentity
from app.security.trusted_devices import EXPLICIT_METHODS, GOOGLE_METHOD, RESTORED_METHOD

EntryKind = Literal["device", "session"]


class TrustedDeviceError(RuntimeError):
    """The cookie does not grant access. The reason is never sent to the browser."""

    code = "device_trust_invalid"


class TrustedDeviceRevokedError(TrustedDeviceError):
    """The attempt itself ended the trust. The revocation is already committed."""

    reason = "revoked"

    def __init__(self, device: "TrustedDeviceRecord", account: LocalAccountRecord) -> None:
        super().__init__(f"trusted device was revoked: {self.reason}")
        self.device = device
        self.account = account


class TrustedDeviceReuseError(TrustedDeviceRevokedError):
    """A replaced secret came back outside the recovery window."""

    reason = "reuse_detected"


class TrustedDeviceIdentityChangedError(TrustedDeviceRevokedError):
    """The gateway vouched for another person on a browser that holds the secret."""

    reason = "identity_changed"


class TrustedDeviceLockedError(TrustedDeviceError):
    def __init__(self, retry_after_seconds: int) -> None:
        super().__init__("local account is temporarily locked")
        self.retry_after_seconds = max(1, retry_after_seconds)


class TrustedDeviceIneligibleError(RuntimeError):
    """The current session cannot start remembering this browser."""

    def __init__(self, reason: str) -> None:
        super().__init__(reason)
        self.reason = reason


@dataclass(frozen=True, slots=True)
class TrustedDeviceRecord:
    id: str
    account_id: str
    origin: str
    sign_in_method: str
    browser: str | None
    platform: str | None
    created_at: datetime
    expires_at: datetime
    last_used_at: datetime


@dataclass(frozen=True, slots=True)
class DeviceExchange:
    device: TrustedDeviceRecord
    account: LocalAccountRecord
    session_id: str
    session_expires_at: datetime
    rotated: bool
    derived_refresh: bool


@dataclass(frozen=True, slots=True)
class SessionContext:
    session_id: str
    account_id: str
    trusted_device_id: str | None
    sign_in_method: str | None
    created_at: datetime


@dataclass(frozen=True, slots=True)
class DeviceEntry:
    kind: EntryKind
    id: str
    browser: str | None
    platform: str | None
    sign_in_method: str | None
    active: bool
    created_at: datetime
    last_active_at: datetime
    trusted_until: datetime | None
    user_agent: str | None = None


@dataclass(frozen=True, slots=True)
class RevocationResult:
    devices: tuple[TrustedDeviceRecord, ...] = ()
    session_ids: tuple[str, ...] = ()

    @property
    def found(self) -> bool:
        return bool(self.devices or self.session_ids)


class TrustedDeviceRepository:
    def __init__(self, engine: Engine) -> None:
        self._engine = engine

    def session_context(self, *, session_id: str, subject: str) -> SessionContext:
        with Session(self._engine) as session:
            row = session.execute(
                select(SecurityLocalSession, SecurityIdentity)
                .join(
                    SecurityLocalAccount,
                    SecurityLocalAccount.id == SecurityLocalSession.account_id,
                )
                .join(
                    SecurityIdentity,
                    SecurityIdentity.id == SecurityLocalAccount.identity_id,
                )
                .where(SecurityLocalSession.id == session_id)
            ).one_or_none()
            if row is None or row[1].subject != subject:
                raise TrustedDeviceError("local session was not found")
            return _context(row[0])

    def enroll(
        self,
        *,
        session_id: str,
        subject: str,
        secret_hash: str,
        origin: str,
        browser: str | None,
        platform: str | None,
        now: datetime,
        trust_seconds: int,
        enrollment_window_seconds: int,
        refresh_token_hash: str | None = None,
    ) -> TrustedDeviceRecord:
        """Remember the browser of a session that an explicit sign-in just created.

        `refresh_token_hash` is required from a caller that proves the session
        with tokens rather than with the password it has just checked: a
        five-minute access token alone must not buy a month of access.
        """

        with Session(self._engine, expire_on_commit=False) as session:
            with session.begin():
                row = session.execute(
                    select(SecurityLocalSession, SecurityLocalAccount, SecurityIdentity)
                    .join(
                        SecurityLocalAccount,
                        SecurityLocalAccount.id == SecurityLocalSession.account_id,
                    )
                    .join(
                        SecurityIdentity,
                        SecurityIdentity.id == SecurityLocalAccount.identity_id,
                    )
                    .where(SecurityLocalSession.id == session_id)
                    .with_for_update()
                ).one_or_none()
                if row is None:
                    raise TrustedDeviceIneligibleError("sign_in_required")
                local_session, account, identity = row
                if (
                    identity.subject != subject
                    or identity.provider != LOCAL_AUTH_PROVIDER
                    or local_session.revoked_at is not None
                    or _utc(local_session.expires_at) <= now
                    or not account.is_active
                    or not identity.is_active
                ):
                    raise TrustedDeviceIneligibleError("sign_in_required")
                if local_session.sign_in_method not in EXPLICIT_METHODS:
                    raise TrustedDeviceIneligibleError("sign_in_required")
                if (
                    refresh_token_hash is not None
                    and local_session.refresh_token_hash != refresh_token_hash
                ):
                    raise TrustedDeviceIneligibleError("sign_in_required")
                signed_in_at = _utc(local_session.created_at)
                if signed_in_at + timedelta(seconds=enrollment_window_seconds) <= now:
                    raise TrustedDeviceIneligibleError("sign_in_too_old")
                if local_session.trusted_device_id is not None:
                    raise TrustedDeviceIneligibleError("already_remembered")
                device = SecurityTrustedDevice(
                    id=str(uuid4()),
                    account_id=account.id,
                    secret_hash=secret_hash,
                    origin=origin,
                    sign_in_method=local_session.sign_in_method,
                    browser=bounded(browser, 48),
                    platform=bounded(platform, 48),
                    created_at=signed_in_at,
                    # The limit starts at the explicit sign-in, not at this request.
                    expires_at=signed_in_at + timedelta(seconds=trust_seconds),
                    rotated_at=now,
                    last_used_at=now,
                    revoked_at=None,
                    revoked_reason=None,
                )
                session.add(device)
                session.flush()
                local_session.trusted_device_id = device.id
                return _record(device)

    def peek(
        self,
        *,
        device_id: str,
        secret_hashes: tuple[str, ...],
    ) -> LocalAccountRecord | None:
        """Account of a device whose current secret is one of the given hashes."""

        with Session(self._engine) as session:
            row = session.execute(
                select(SecurityTrustedDevice, SecurityLocalAccount, SecurityIdentity)
                .join(
                    SecurityLocalAccount,
                    SecurityLocalAccount.id == SecurityTrustedDevice.account_id,
                )
                .join(
                    SecurityIdentity,
                    SecurityIdentity.id == SecurityLocalAccount.identity_id,
                )
                .where(SecurityTrustedDevice.id == device_id)
            ).one_or_none()
            if row is None or row[0].secret_hash not in secret_hashes:
                return None
            return account_record(row[1], row[2])

    def exchange(
        self,
        *,
        device_id: str,
        presented_hash: str,
        replacement_hash: str,
        derived_refresh_hash: str,
        fallback_refresh_hash: str,
        recovery_after: datetime,
        now: datetime,
        origin: str,
        not_before: datetime | None,
        session_expires_at: datetime,
        google_account_id: str | None,
        source_ip: str | None,
        user_agent: str | None,
    ) -> DeviceExchange:
        """Swap the presented secret for its replacement and open one session.

        `replacement_hash` is derived from the presented secret. If the stored
        hash already equals it, the caller holds the immediately previous
        secret: inside the recovery window that is a lost response and gets
        the same replacement and the same session; outside it, or for any
        other secret, the device and its sessions are revoked.
        """

        reused: tuple[TrustedDeviceRecord, LocalAccountRecord] | None = None
        another_person: tuple[TrustedDeviceRecord, LocalAccountRecord] | None = None
        result: DeviceExchange | None = None
        with Session(self._engine, expire_on_commit=False) as session:
            with session.begin():
                row = session.execute(
                    select(SecurityTrustedDevice, SecurityLocalAccount, SecurityIdentity)
                    .join(
                        SecurityLocalAccount,
                        SecurityLocalAccount.id == SecurityTrustedDevice.account_id,
                    )
                    .join(
                        SecurityIdentity,
                        SecurityIdentity.id == SecurityLocalAccount.identity_id,
                    )
                    .where(SecurityTrustedDevice.id == device_id)
                    .with_for_update()
                ).one_or_none()
                if row is None:
                    raise TrustedDeviceError("trusted device was not found")
                device, account, identity = row
                if device.revoked_at is not None:
                    raise TrustedDeviceError("trusted device is revoked")
                if _utc(device.expires_at) <= now:
                    raise TrustedDeviceError("trusted device is expired")
                if not_before is not None and _utc(device.created_at) < not_before:
                    raise TrustedDeviceError("trusted device predates the trust floor")
                if device.origin != origin:
                    raise TrustedDeviceError("trusted device belongs to another address")
                if (
                    not account.is_active
                    or not identity.is_active
                    or identity.provider != LOCAL_AUTH_PROVIDER
                ):
                    raise TrustedDeviceError("local account is inactive")
                # A browser remembered after Google sign-in is restored only for
                # the same verified person under the current server binding. A
                # gateway identity never restores another operator's browser.
                if device.sign_in_method == GOOGLE_METHOD and google_account_id is None:
                    raise TrustedDeviceError("gateway identity is required")
                if google_account_id is not None and (
                    google_account_id != account.id or identity.subject != google_account_id
                ):
                    if device.secret_hash not in (presented_hash, replacement_hash):
                        raise TrustedDeviceError("gateway identity mismatch")
                    # The browser holds the secret but Google now vouches for someone
                    # else: it has changed hands, so its trust ends on the server too.
                    device.revoked_at = now
                    device.revoked_reason = TrustedDeviceIdentityChangedError.reason
                    _revoke_device_sessions(session, (device.id,), now)
                    another_person = (_record(device), account_record(account, identity))
                locked_until = _utc(account.locked_until)
                if another_person is None and locked_until is not None and locked_until > now:
                    raise TrustedDeviceLockedError(
                        int((locked_until - now).total_seconds()) + 1
                    )

                record = account_record(account, identity)
                # Without row locks (SQLite) a second tab can lose the swap
                # below. It then re-reads the row once and takes the recovery
                # branch, exactly as it does after waiting for the lock.
                swapped = False
                if another_person is not None:
                    pass
                elif device.secret_hash == presented_hash:
                    swapped = (
                        session.execute(
                            update(SecurityTrustedDevice)
                            .where(
                                SecurityTrustedDevice.id == device.id,
                                SecurityTrustedDevice.secret_hash == presented_hash,
                                SecurityTrustedDevice.revoked_at.is_(None),
                            )
                            .values(
                                secret_hash=replacement_hash,
                                rotated_at=now,
                                last_used_at=now,
                            )
                            .execution_options(synchronize_session=False)
                        ).rowcount
                        == 1
                    )
                    session.refresh(device)
                if another_person is not None:
                    pass
                elif swapped:
                    session_id, derived = self._open_session(
                        session,
                        device,
                        derived_refresh_hash=derived_refresh_hash,
                        fallback_refresh_hash=fallback_refresh_hash,
                        now=now,
                        expires_at=session_expires_at,
                        source_ip=source_ip,
                        user_agent=user_agent,
                    )
                    result = DeviceExchange(
                        _record(device), record, session_id, session_expires_at, True, derived
                    )
                elif (
                    device.revoked_at is None
                    and device.secret_hash == replacement_hash
                    and _utc(device.rotated_at) >= recovery_after
                ):
                    existing = session.scalar(
                        select(SecurityLocalSession)
                        .where(
                            SecurityLocalSession.refresh_token_hash == derived_refresh_hash,
                            SecurityLocalSession.trusted_device_id == device.id,
                            SecurityLocalSession.revoked_at.is_(None),
                        )
                        .with_for_update()
                    )
                    if existing is not None and _utc(existing.expires_at) > now:
                        result = DeviceExchange(
                            _record(device),
                            record,
                            existing.id,
                            _utc(existing.expires_at),
                            False,
                            True,
                        )
                    else:
                        session_id, derived = self._open_session(
                            session,
                            device,
                            derived_refresh_hash=None,
                            fallback_refresh_hash=fallback_refresh_hash,
                            now=now,
                            expires_at=session_expires_at,
                            source_ip=source_ip,
                            user_agent=user_agent,
                        )
                        result = DeviceExchange(
                            _record(device), record, session_id, session_expires_at, False, derived
                        )
                elif device.revoked_at is not None:
                    raise TrustedDeviceError("trusted device is revoked")
                else:
                    device.revoked_at = now
                    device.revoked_reason = TrustedDeviceReuseError.reason
                    _revoke_device_sessions(session, (device.id,), now)
                    reused = (_record(device), record)
        # Both are raised after the commit so the revocation is durable.
        if another_person is not None:
            raise TrustedDeviceIdentityChangedError(*another_person)
        if reused is not None:
            raise TrustedDeviceReuseError(*reused)
        assert result is not None
        return result

    def forget(
        self,
        *,
        device_id: str,
        secret_hashes: tuple[str, ...],
        now: datetime,
        reason: str,
    ) -> RevocationResult:
        """Revoke the device that owns the presented cookie, and its sessions."""

        with Session(self._engine, expire_on_commit=False) as session:
            with session.begin():
                device = session.scalar(
                    select(SecurityTrustedDevice)
                    .where(SecurityTrustedDevice.id == device_id)
                    .with_for_update()
                )
                if (
                    device is None
                    or device.revoked_at is not None
                    or device.secret_hash not in secret_hashes
                ):
                    return RevocationResult()
                device.revoked_at = now
                device.revoked_reason = reason[:32]
                session_ids = _revoke_device_sessions(session, (device.id,), now)
                return RevocationResult((_record(device),), session_ids)

    def revoke_for_session(
        self,
        *,
        session_id: str,
        now: datetime,
        reason: str,
    ) -> RevocationResult:
        """Sign-out: drop the trust behind a session and that browser's other sessions."""

        with Session(self._engine, expire_on_commit=False) as session:
            with session.begin():
                local_session = session.get(SecurityLocalSession, session_id)
                if local_session is None or local_session.trusted_device_id is None:
                    return RevocationResult()
                device = session.scalar(
                    select(SecurityTrustedDevice)
                    .where(SecurityTrustedDevice.id == local_session.trusted_device_id)
                    .with_for_update()
                )
                if device is None:
                    return RevocationResult()
                devices: tuple[TrustedDeviceRecord, ...] = ()
                if device.revoked_at is None:
                    device.revoked_at = now
                    device.revoked_reason = reason[:32]
                    devices = (_record(device),)
                session_ids = _revoke_device_sessions(session, (device.id,), now)
                return RevocationResult(devices, session_ids)

    def list_entries(
        self,
        *,
        account_id: str,
        now: datetime,
        idle_timeout_seconds: int,
        not_before: datetime | None,
        streaming_session_ids: frozenset[str] = frozenset(),
    ) -> tuple[DeviceEntry, ...]:
        """Remembered browsers, then active sessions of browsers that are not remembered.

        A session with an open live stream stays listed after its idle window,
        because that stream is still served and must stay revocable by its owner.
        """

        idle_floor = now - timedelta(seconds=idle_timeout_seconds)
        in_use = SecurityLocalSession.expires_at > now
        in_use = in_use & (SecurityLocalSession.last_refreshed_at > idle_floor)
        if streaming_session_ids:
            in_use = or_(in_use, SecurityLocalSession.id.in_(sorted(streaming_session_ids)))
        with Session(self._engine) as session:
            devices = session.scalars(
                select(SecurityTrustedDevice).where(
                    SecurityTrustedDevice.account_id == account_id,
                    SecurityTrustedDevice.revoked_at.is_(None),
                    SecurityTrustedDevice.expires_at > now,
                )
            ).all()
            if not_before is not None:
                devices = [row for row in devices if _utc(row.created_at) >= not_before]
            sessions = session.scalars(
                select(SecurityLocalSession).where(
                    SecurityLocalSession.account_id == account_id,
                    SecurityLocalSession.revoked_at.is_(None),
                    in_use,
                )
            ).all()
        device_ids = {row.id for row in devices}

        def last_seen(row: SecurityLocalSession) -> datetime:
            # An open stream was checked within the last minute.
            return now if row.id in streaming_session_ids else _utc(row.last_refreshed_at)

        latest: dict[str, datetime] = {}
        for row in sessions:
            if row.trusted_device_id in device_ids:
                seen = last_seen(row)
                latest[row.trusted_device_id] = max(latest.get(row.trusted_device_id, seen), seen)
        entries = [
            DeviceEntry(
                kind="device",
                id=row.id,
                browser=row.browser,
                platform=row.platform,
                sign_in_method=row.sign_in_method,
                active=row.id in latest,
                created_at=_utc(row.created_at),
                last_active_at=max(_utc(row.last_used_at), latest.get(row.id, _utc(row.last_used_at))),
                trusted_until=_utc(row.expires_at),
            )
            for row in devices
        ]
        entries.extend(
            DeviceEntry(
                kind="session",
                id=row.id,
                browser=None,
                platform=None,
                sign_in_method=row.sign_in_method,
                active=True,
                created_at=_utc(row.created_at),
                last_active_at=last_seen(row),
                trusted_until=None,
                user_agent=row.user_agent,
            )
            for row in sessions
            if row.trusted_device_id not in device_ids
        )
        entries.sort(key=lambda entry: entry.last_active_at, reverse=True)
        return tuple(entries)

    def revoke_entry(
        self,
        *,
        account_id: str,
        kind: EntryKind,
        entry_id: str,
        now: datetime,
        reason: str,
        revoke_sessions: bool = True,
    ) -> RevocationResult:
        """Revoke one of the caller's own rows. Another account's row is not found.

        `revoke_sessions=False` drops only the trust and unlinks its sessions.
        It is for a secret the browser never stored, where the session that
        asked for it is still a normal sign-in.
        """

        with Session(self._engine, expire_on_commit=False) as session:
            with session.begin():
                if kind == "device":
                    device = session.scalar(
                        select(SecurityTrustedDevice)
                        .where(
                            SecurityTrustedDevice.id == entry_id,
                            SecurityTrustedDevice.account_id == account_id,
                            SecurityTrustedDevice.revoked_at.is_(None),
                        )
                        .with_for_update()
                    )
                    if device is None:
                        return RevocationResult()
                    device.revoked_at = now
                    device.revoked_reason = reason[:32]
                    if not revoke_sessions:
                        session.execute(
                            update(SecurityLocalSession)
                            .where(SecurityLocalSession.trusted_device_id == device.id)
                            .values(trusted_device_id=None)
                            .execution_options(synchronize_session=False)
                        )
                        return RevocationResult((_record(device),), ())
                    session_ids = _revoke_device_sessions(session, (device.id,), now)
                    return RevocationResult((_record(device),), session_ids)
                local_session = session.scalar(
                    select(SecurityLocalSession)
                    .where(
                        SecurityLocalSession.id == entry_id,
                        SecurityLocalSession.account_id == account_id,
                        SecurityLocalSession.revoked_at.is_(None),
                    )
                    .with_for_update()
                )
                if local_session is None:
                    return RevocationResult()
                local_session.revoked_at = now
                return RevocationResult((), (local_session.id,))

    def revoke_others(
        self,
        *,
        account_id: str,
        keep_session_id: str,
        now: datetime,
        reason: str,
    ) -> RevocationResult:
        """Keep the calling browser only: its session, its trust and sibling tabs."""

        with Session(self._engine, expire_on_commit=False) as session:
            with session.begin():
                current = session.scalar(
                    select(SecurityLocalSession).where(
                        SecurityLocalSession.id == keep_session_id,
                        SecurityLocalSession.account_id == account_id,
                    )
                )
                if current is None:
                    raise TrustedDeviceError("local session was not found")
                keep_device_id = current.trusted_device_id
                devices = session.scalars(
                    select(SecurityTrustedDevice)
                    .where(
                        SecurityTrustedDevice.account_id == account_id,
                        SecurityTrustedDevice.revoked_at.is_(None),
                    )
                    .with_for_update()
                ).all()
                revoked_devices: list[TrustedDeviceRecord] = []
                for device in devices:
                    if device.id == keep_device_id:
                        continue
                    device.revoked_at = now
                    device.revoked_reason = reason[:32]
                    revoked_devices.append(_record(device))
                sessions = session.scalars(
                    select(SecurityLocalSession)
                    .where(
                        SecurityLocalSession.account_id == account_id,
                        SecurityLocalSession.revoked_at.is_(None),
                        SecurityLocalSession.id != keep_session_id,
                    )
                    .with_for_update()
                ).all()
                revoked_sessions: list[str] = []
                for row in sessions:
                    if keep_device_id is not None and row.trusted_device_id == keep_device_id:
                        continue
                    row.revoked_at = now
                    revoked_sessions.append(row.id)
                return RevocationResult(tuple(revoked_devices), tuple(revoked_sessions))

    def revoke_all(self, *, account_id: str | None, now: datetime, reason: str) -> int:
        """Operator recovery: revoke trust for one account, or for every account."""

        with Session(self._engine) as session:
            with session.begin():
                query = select(SecurityTrustedDevice).where(
                    SecurityTrustedDevice.revoked_at.is_(None)
                )
                if account_id is not None:
                    query = query.where(SecurityTrustedDevice.account_id == account_id)
                rows = session.scalars(query.with_for_update()).all()
                for row in rows:
                    row.revoked_at = now
                    row.revoked_reason = reason[:32]
                _revoke_device_sessions(session, tuple(row.id for row in rows), now)
                return len(rows)

    def purge(self, *, now: datetime, retention_seconds: int, limit: int = 500) -> int:
        """Delete rows whose trust ended longer ago than the retention period."""

        floor = now - timedelta(seconds=retention_seconds)
        with Session(self._engine) as session:
            with session.begin():
                ended = func.coalesce(
                    SecurityTrustedDevice.revoked_at, SecurityTrustedDevice.expires_at
                )
                ids = session.scalars(
                    select(SecurityTrustedDevice.id)
                    .where(
                        or_(
                            SecurityTrustedDevice.revoked_at.is_not(None),
                            SecurityTrustedDevice.expires_at <= now,
                        ),
                        ended < floor,
                    )
                    .order_by(ended)
                    .limit(limit)
                ).all()
                if not ids:
                    return 0
                # SQLite test databases do not enforce ON DELETE SET NULL.
                session.execute(
                    update(SecurityLocalSession)
                    .where(SecurityLocalSession.trusted_device_id.in_(ids))
                    .values(trusted_device_id=None)
                    .execution_options(synchronize_session=False)
                )
                session.execute(
                    delete(SecurityTrustedDevice)
                    .where(SecurityTrustedDevice.id.in_(ids))
                    .execution_options(synchronize_session=False)
                )
                return len(ids)

    @staticmethod
    def _open_session(
        session: Session,
        device: SecurityTrustedDevice,
        *,
        derived_refresh_hash: str | None,
        fallback_refresh_hash: str,
        now: datetime,
        expires_at: datetime,
        source_ip: str | None,
        user_agent: str | None,
    ) -> tuple[str, bool]:
        """Insert the restored session. Returns its id and whether the derived token applies."""

        derived = derived_refresh_hash is not None
        if derived:
            taken = session.scalar(
                select(SecurityLocalSession.id).where(
                    SecurityLocalSession.refresh_token_hash == derived_refresh_hash
                )
            )
            derived = taken is None
        session_id = str(uuid4())
        session.add(
            SecurityLocalSession(
                id=session_id,
                account_id=device.account_id,
                refresh_token_hash=derived_refresh_hash if derived else fallback_refresh_hash,
                created_at=now,
                last_refreshed_at=now,
                expires_at=expires_at,
                revoked_at=None,
                source_ip=bounded(source_ip, 64),
                user_agent=bounded(user_agent, 512),
                sign_in_method=RESTORED_METHOD,
                trusted_device_id=device.id,
            )
        )
        try:
            session.flush()
        except IntegrityError:
            raise TrustedDeviceError("restored session collided") from None
        return session_id, derived


def _revoke_device_sessions(
    session: Session,
    device_ids: tuple[str, ...],
    now: datetime,
) -> tuple[str, ...]:
    if not device_ids:
        return ()
    rows = session.scalars(
        select(SecurityLocalSession)
        .where(
            SecurityLocalSession.trusted_device_id.in_(device_ids),
            SecurityLocalSession.revoked_at.is_(None),
        )
        .with_for_update()
    ).all()
    for row in rows:
        row.revoked_at = now
    return tuple(row.id for row in rows)


def _record(device: SecurityTrustedDevice) -> TrustedDeviceRecord:
    return TrustedDeviceRecord(
        id=device.id,
        account_id=device.account_id,
        origin=device.origin,
        sign_in_method=device.sign_in_method,
        browser=device.browser,
        platform=device.platform,
        created_at=_utc(device.created_at),
        expires_at=_utc(device.expires_at),
        last_used_at=_utc(device.last_used_at),
    )


def _context(local_session: SecurityLocalSession) -> SessionContext:
    return SessionContext(
        session_id=local_session.id,
        account_id=local_session.account_id,
        trusted_device_id=local_session.trusted_device_id,
        sign_in_method=local_session.sign_in_method,
        created_at=_utc(local_session.created_at),
    )


def _utc(value: datetime | None) -> datetime | None:
    if value is None:
        return None
    if value.tzinfo is None:
        return value.replace(tzinfo=UTC)
    return value.astimezone(UTC)
