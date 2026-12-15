from __future__ import annotations

import base64
import hashlib
import hmac
import secrets
import threading
import time
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from math import ceil
from uuid import uuid4

import jwt
from cryptography.hazmat.primitives import serialization

from app.security.authentication import JwtAuthenticator, VerifiedIdentityClaims
from app.security.google_bridge import (
    DEVICE_AUDIENCE,
    REFRESH_AUDIENCE,
    SESSION_AUDIENCE,
    SOCKET_AUDIENCE,
    GoogleAccessDeniedError,
    GoogleBridgeError,
    InvalidGoogleAssertionError,
    read_google_bindings,
    verify_google_assertion,
)
from app.security.local_repository import (
    LOCAL_AUTH_PROVIDER,
    LocalAccountNotFoundError,
    LocalAccountRecord,
    LocalAuthRepository,
    LocalSessionInvalidError,
)
from app.security.passwords import dummy_password_hash, verify_password
from app.security.repository import (
    AuditEventInput,
    IdentityNotProvisionedError,
    SecurityRepository,
    SecuritySession,
)
from app.security.trusted_device_repository import (
    DeviceEntry,
    EntryKind,
    RevocationResult,
    TrustedDeviceError,
    TrustedDeviceIneligibleError,
    TrustedDeviceLockedError,
    TrustedDeviceRecord,
    TrustedDeviceRepository,
    TrustedDeviceRevokedError,
)
from app.security.trusted_devices import (
    GOOGLE_METHOD,
    PASSWORD_METHOD,
    AttemptLimiter,
    TrustedDeviceGrant,
    TrustedDevicePolicy,
    device_label,
    device_reference,
    encode_device_cookie,
)


_REFRESH_RETRY_GRACE_SECONDS = 30
_LOGOUT_ROTATION_DEPTH = 4
# Four repeated checks of an open stream (15 s each).
_OPEN_STREAM_SEEN_SECONDS = 60
_DEVICE_FAILURE_LIMIT = 5
_DEVICE_FAILURE_WINDOW_SECONDS = 300
_GLOBAL_DEVICE_FAILURE_LIMIT = 60
_GLOBAL_DEVICE_FAILURE_WINDOW_SECONDS = 60
_GLOBAL_DEVICE_KEY = "*"


class LocalAuthenticationError(RuntimeError):
    code = "local_authentication_failed"


class InvalidLocalCredentialsError(LocalAuthenticationError):
    code = "invalid_local_credentials"


class LocalAccountLockedError(LocalAuthenticationError):
    code = "local_account_locked"

    def __init__(self, message: str, *, retry_after_seconds: int) -> None:
        super().__init__(message)
        self.retry_after_seconds = max(1, retry_after_seconds)


class InvalidLocalRefreshTokenError(LocalAuthenticationError):
    code = "invalid_local_refresh_token"


class LocalAccountAccessError(LocalAuthenticationError):
    code = "local_account_access_denied"


class TrustedDeviceLimitedError(LocalAuthenticationError):
    code = "device_trust_limited"

    def __init__(self, retry_after_seconds: int) -> None:
        super().__init__("too many failed attempts to restore a remembered browser")
        self.retry_after_seconds = max(1, retry_after_seconds)


@dataclass(frozen=True, slots=True)
class DeviceTrustStatus:
    """What the sign-in response tells the browser about remembering it."""

    status: str
    reason: str | None = None
    expires_at: datetime | None = None


@dataclass(frozen=True, slots=True)
class DeviceEntryView:
    entry: DeviceEntry
    current: bool


@dataclass(frozen=True, slots=True)
class DeviceEntryList:
    session_id: str
    device_id: str | None
    remember_reason: str | None
    items: tuple[DeviceEntryView, ...]


@dataclass(frozen=True, slots=True)
class LocalTokenPair:
    access_token: str
    refresh_token: str
    subject: str
    session_id: str
    access_expires_at: datetime
    refresh_expires_at: datetime
    trusted_device: TrustedDeviceGrant | None = None
    device_trust: DeviceTrustStatus | None = None

    @property
    def access_expires_in(self) -> int:
        return max(0, int((self.access_expires_at - datetime.now(UTC)).total_seconds()))

    @property
    def refresh_expires_in(self) -> int:
        return max(0, int((self.refresh_expires_at - datetime.now(UTC)).total_seconds()))


class LocalAuthService:
    def __init__(
        self,
        repository: LocalAuthRepository,
        security_repository: SecurityRepository,
        *,
        private_key: str,
        algorithm: str,
        issuer: str,
        audience: str,
        access_token_seconds: int,
        refresh_token_seconds: int,
        max_failed_attempts: int,
        lockout_seconds: int,
        google_bridge_file: str | None = None,
        trusted_device_policy: TrustedDevicePolicy | None = None,
    ) -> None:
        if algorithm != "RS256":
            raise ValueError("local authentication currently requires RS256")
        if not private_key.strip():
            raise ValueError("local authentication private key is required")
        if not issuer.strip() or not audience.strip():
            raise ValueError("local authentication issuer and audience are required")
        self._repository = repository
        self._security_repository = security_repository
        self._private_key = private_key
        self._refresh_rotation_key = hashlib.sha256(
            b"nexolab-local-refresh-rotation-v1\0" + private_key.encode("utf-8")
        ).digest()
        self._algorithm = algorithm
        self._issuer = issuer
        self._audience = audience
        self._access_token_seconds = access_token_seconds
        self._refresh_token_seconds = refresh_token_seconds
        self._max_failed_attempts = max_failed_attempts
        self._lockout_seconds = lockout_seconds
        self._google_bridge_file = google_bridge_file
        # #2505. The policy comes from the same environment as the settings above
        # unless a caller passes one, so the application wiring stays unchanged.
        self._device_policy = (
            trusted_device_policy
            if trusted_device_policy is not None
            else TrustedDevicePolicy.from_environment()
        )
        self._devices = TrustedDeviceRepository(repository.engine)
        # Sessions whose open live stream passed its repeated check, with the time
        # of that check. One process serves every stream, so memory is enough: a
        # restart closes the streams, and a new one needs a session in its window.
        self._open_streams: dict[str, float] = {}
        self._open_streams_lock = threading.Lock()
        self._device_rotation_key = hashlib.sha256(
            b"nexolab-trusted-device-rotation-v1\0" + private_key.encode("utf-8")
        ).digest()
        self._device_session_key = hashlib.sha256(
            b"nexolab-trusted-device-session-v1\0" + private_key.encode("utf-8")
        ).digest()
        self._device_limiter = AttemptLimiter(
            limit=_DEVICE_FAILURE_LIMIT,
            window_seconds=_DEVICE_FAILURE_WINDOW_SECONDS,
        )
        self._device_global_limiter = AttemptLimiter(
            limit=_GLOBAL_DEVICE_FAILURE_LIMIT,
            window_seconds=_GLOBAL_DEVICE_FAILURE_WINDOW_SECONDS,
            max_keys=1,
        )
        public_key = (
            serialization.load_pem_private_key(private_key.encode("utf-8"), password=None)
            .public_key()
            .public_bytes(
                serialization.Encoding.PEM,
                serialization.PublicFormat.SubjectPublicKeyInfo,
            )
            .decode("ascii")
        )
        self._access_authenticator = JwtAuthenticator(
            public_key=public_key,
            algorithm=algorithm,
            issuer=issuer,
            audience=audience,
            provider=LOCAL_AUTH_PROVIDER,
        )

    def login(
        self,
        *,
        username: str,
        password: str,
        source_ip: str | None,
        user_agent: str | None,
        remember_device: bool = False,
        origin: str | None = None,
        previous_device_cookie: tuple[str, str] | None = None,
    ) -> LocalTokenPair:
        now = datetime.now(UTC)
        try:
            account = self._repository.get_account(username)
        except (LocalAccountNotFoundError, ValueError):
            verify_password(password, dummy_password_hash())
            raise InvalidLocalCredentialsError("invalid username or password") from None

        password_valid = verify_password(password, account.password_hash)
        if account.locked_until is not None and account.locked_until > now:
            raise LocalAccountLockedError(
                "local account is temporarily locked",
                retry_after_seconds=ceil((account.locked_until - now).total_seconds()),
            )
        if not account.is_active or not password_valid:
            locked_until = self._repository.record_failed_login(
                account_id=account.id,
                max_failed_attempts=self._max_failed_attempts,
                lockout_seconds=self._lockout_seconds,
                now=now,
            )
            if locked_until is not None:
                raise LocalAccountLockedError(
                    "local account is temporarily locked",
                    retry_after_seconds=ceil((locked_until - now).total_seconds()),
                )
            raise InvalidLocalCredentialsError("invalid username or password")

        pair = self._issue_session(
            account, now=now, source_ip=source_ip, user_agent=user_agent
        )
        if not remember_device:
            return pair
        remembered = self._remember_after_sign_in(
            pair, origin=origin, source_ip=source_ip, user_agent=user_agent, now=now
        )
        if remembered.trusted_device is not None and previous_device_cookie is not None:
            # The new cookie overwrites the old one in the browser. Its trust
            # must not stay behind as a second row for the same browser.
            self.forget_device(previous_device_cookie, reason="superseded")
        return remembered

    def google_login(self, assertion: str, *, source_ip: str | None) -> LocalTokenPair:
        binding = verify_google_assertion(
            self._google_bridge_file, assertion, audience=SESSION_AUDIENCE
        )
        now = datetime.now(UTC)
        try:
            account = self._repository.get_bound_account(binding.account_id)
            if account.locked_until is not None and account.locked_until > now:
                raise LocalAccountLockedError(
                    "local account is temporarily locked",
                    retry_after_seconds=ceil((account.locked_until - now).total_seconds()),
                )
            return self._issue_session(
                account,
                now=now,
                source_ip=source_ip,
                user_agent=None,
                assertion_id=binding.assertion_id,
            )
        except (
            LocalAccountNotFoundError,
            IdentityNotProvisionedError,
            LocalAccountAccessError,
        ):
            raise GoogleAccessDeniedError() from None
        except LocalSessionInvalidError:
            raise InvalidGoogleAssertionError() from None

    def _issue_session(
        self,
        account: LocalAccountRecord,
        *,
        now: datetime,
        source_ip: str | None,
        user_agent: str | None,
        assertion_id: str | None = None,
    ) -> LocalTokenPair:
        security_session = self._security_repository.resolve_session(account.claims)
        if not security_session.memberships:
            raise LocalAccountAccessError(
                "local account has no active organization membership"
            )
        if assertion_id is None:
            self._repository.record_successful_login(account_id=account.id, now=now)

        refresh_token = secrets.token_urlsafe(48)
        refresh_expires_at = now + timedelta(seconds=self._refresh_token_seconds)
        session_id = self._repository.create_session(
            account_id=account.id,
            refresh_token_hash=hash_refresh_token(refresh_token),
            expires_at=refresh_expires_at,
            source_ip=source_ip,
            user_agent=user_agent,
            now=now,
            assertion_id=assertion_id,
            sign_in_method=GOOGLE_METHOD if assertion_id is not None else PASSWORD_METHOD,
        )
        token_pair = self._token_pair(
            claims=account.claims,
            session_id=session_id,
            refresh_token=refresh_token,
            refresh_expires_at=refresh_expires_at,
            now=now,
        )
        first_membership = security_session.memberships[0]
        self._security_repository.append_audit_event(
            AuditEventInput(
                organization_id=first_membership.organization_id,
                actor_identity_id=account.identity_id,
                actor_subject=account.subject,
                actor_roles=first_membership.roles,
                action="security.local_login.succeeded",
                entity_type="local_auth_session",
                entity_id=session_id,
                after_snapshot={
                    "provider": LOCAL_AUTH_PROVIDER,
                    "username": account.username,
                    **({"method": "google"} if assertion_id is not None else {}),
                    "session_expires_at": refresh_expires_at.isoformat(),
                },
                source_ip=source_ip,
                user_agent=user_agent,
            )
        )
        return token_pair

    def refresh(
        self, refresh_token: str, *, google_assertion: str | None = None
    ) -> LocalTokenPair:
        expected_subject = None
        if google_assertion is not None:
            expected_subject = verify_google_assertion(
                self._google_bridge_file, google_assertion, audience=REFRESH_AUDIENCE
            ).account_id
        now = datetime.now(UTC)
        replacement = self._replacement_refresh_token(refresh_token)
        refresh_expires_at = now + timedelta(seconds=self._refresh_token_seconds)
        try:
            session = self._repository.rotate_refresh_token(
                refresh_token_hash=hash_refresh_token(refresh_token),
                replacement_hash=hash_refresh_token(replacement),
                recovery_hash=hash_refresh_token(replacement),
                recovery_after=now - timedelta(seconds=_REFRESH_RETRY_GRACE_SECONDS),
                expires_at=refresh_expires_at,
                idle_timeout_seconds=self._refresh_token_seconds,
                now=now,
                expected_subject=expected_subject,
            )
        except LocalSessionInvalidError as error:
            raise InvalidLocalRefreshTokenError(str(error)) from error

        security_session = self._security_repository.resolve_session(
            session.account.claims
        )
        if not security_session.memberships:
            raise LocalAccountAccessError(
                "local account has no active organization membership"
            )
        return self._token_pair(
            claims=session.account.claims,
            session_id=session.id,
            refresh_token=replacement,
            refresh_expires_at=session.expires_at,
            now=now,
        )

    def logout(
        self,
        refresh_token: str,
        *,
        device_cookie: tuple[str, str] | None = None,
    ) -> None:
        """Revoke the session and, on a remembered browser, the trust behind it."""

        now = datetime.now(UTC)
        if refresh_token.strip():
            lineage: list[str] = []
            candidate = refresh_token
            for _ in range(_LOGOUT_ROTATION_DEPTH):
                candidate = self._replacement_refresh_token(candidate)
                lineage.append(hash_refresh_token(candidate))
            session_id = self._repository.revoke_session_by_refresh_token(
                refresh_token_hash=hash_refresh_token(refresh_token),
                recovery_hashes=tuple(lineage),
                recovery_after=now - timedelta(seconds=_REFRESH_RETRY_GRACE_SECONDS),
                now=now,
            )
            if session_id is not None:
                self._audit_revocation(
                    self._devices.revoke_for_session(
                        session_id=session_id, now=now, reason="logout"
                    ),
                    reason="logout",
                )
        if device_cookie is not None:
            # Covers a sign-out after the short session has already ended.
            self.forget_device(device_cookie, reason="logout")

    # --- Remembered browsers (#2505, ADR 0015) ---------------------------------

    @property
    def device_policy(self) -> TrustedDevicePolicy:
        return self._device_policy

    def authenticate(self, authorization_header: str | None) -> VerifiedIdentityClaims:
        """Verify a bearer access token and its server session for device routes."""

        claims = self._access_authenticator.verify(authorization_header)
        self.validate_access_claims(claims)
        return claims

    def remember_device(
        self,
        claims: VerifiedIdentityClaims,
        *,
        origin: str | None,
        source_ip: str | None,
        user_agent: str | None,
        refresh_token: str,
        google_assertion: str | None = None,
        previous_cookie: tuple[str, str] | None = None,
    ) -> TrustedDeviceGrant:
        """Start remembering the browser of the session that just signed in.

        The caller proves the whole session: the access token in `claims` and
        the session's current refresh token. A stolen access token alone
        cannot turn five minutes of access into a remembered browser.
        """

        if not self._device_policy.enabled:
            raise TrustedDeviceIneligibleError("disabled")
        if origin is None:
            raise TrustedDeviceIneligibleError("insecure_origin")
        if claims.session_id is None:
            raise TrustedDeviceIneligibleError("sign_in_required")
        context = self._devices.session_context(
            session_id=claims.session_id, subject=claims.subject
        )
        if context.sign_in_method == GOOGLE_METHOD or google_assertion is not None:
            # The gateway vouches for the same person on this very request.
            if google_assertion is None:
                raise TrustedDeviceIneligibleError("gateway_required")
            binding = verify_google_assertion(
                self._google_bridge_file, google_assertion, audience=DEVICE_AUDIENCE
            )
            if binding.account_id != claims.subject:
                raise GoogleAccessDeniedError()
        grant = self._enroll(
            session_id=claims.session_id,
            subject=claims.subject,
            origin=origin,
            source_ip=source_ip,
            user_agent=user_agent,
            now=datetime.now(UTC),
            refresh_token_hash=hash_refresh_token(refresh_token),
        )
        if previous_cookie is not None and previous_cookie[0] != grant.device_id:
            self.forget_device(previous_cookie, reason="superseded")
        return grant

    def restore_device(
        self,
        device_cookie: tuple[str, str],
        *,
        origin: str,
        source_ip: str | None,
        user_agent: str | None,
        google_assertion: str | None = None,
    ) -> LocalTokenPair:
        """Exchange the cookie secret for a rotated one and a new short session."""

        policy = self._device_policy
        if not policy.enabled:
            raise TrustedDeviceError("trusted devices are disabled")
        device_id, secret = device_cookie
        retry_after = max(
            self._device_limiter.retry_after(device_id),
            self._device_global_limiter.retry_after(_GLOBAL_DEVICE_KEY),
        )
        if retry_after:
            raise TrustedDeviceLimitedError(retry_after)
        google_account_id: str | None = None
        if google_assertion is not None:
            google_account_id = verify_google_assertion(
                self._google_bridge_file, google_assertion, audience=DEVICE_AUDIENCE
            ).account_id

        now = datetime.now(UTC)
        replacement = self._derive(self._device_rotation_key, secret)
        derived_refresh = self._derive(self._device_session_key, secret)
        fallback_refresh = secrets.token_urlsafe(48)
        presented_hash = hash_refresh_token(secret)
        replacement_hash = hash_refresh_token(replacement)

        # Rights are checked before the secret is replaced. A browser whose
        # account has lost access is refused without burning its cookie.
        security_session: SecuritySession | None = None
        account = self._devices.peek(
            device_id=device_id, secret_hashes=(presented_hash, replacement_hash)
        )
        if account is not None and account.is_active:
            try:
                security_session = self._security_repository.resolve_session(account.claims)
            except IdentityNotProvisionedError:
                security_session = None
            if security_session is None or not security_session.memberships:
                raise LocalAccountAccessError(
                    "local account has no active organization membership"
                )

        try:
            exchange = self._devices.exchange(
                device_id=device_id,
                presented_hash=presented_hash,
                replacement_hash=replacement_hash,
                derived_refresh_hash=hash_refresh_token(derived_refresh),
                fallback_refresh_hash=hash_refresh_token(fallback_refresh),
                recovery_after=now - timedelta(seconds=_REFRESH_RETRY_GRACE_SECONDS),
                now=now,
                origin=origin,
                not_before=policy.not_before,
                session_expires_at=now + timedelta(seconds=self._refresh_token_seconds),
                google_account_id=google_account_id,
                source_ip=source_ip,
                user_agent=user_agent,
            )
        except TrustedDeviceRevokedError as error:
            self._record_device_failure(device_id)
            self._audit_device(
                "security.trusted_device.revoked",
                error.device,
                account=error.account,
                snapshot={"reason": error.reason},
                source_ip=source_ip,
            )
            raise
        except TrustedDeviceLockedError:
            raise
        except TrustedDeviceError:
            self._record_device_failure(device_id)
            raise

        if security_session is None:
            # Only when the secret was rotated between the check and the exchange.
            try:
                security_session = self._security_repository.resolve_session(
                    exchange.account.claims
                )
            except IdentityNotProvisionedError:
                security_session = None
            if security_session is None or not security_session.memberships:
                raise LocalAccountAccessError(
                    "local account has no active organization membership"
                )
        pair = self._token_pair(
            claims=exchange.account.claims,
            session_id=exchange.session_id,
            refresh_token=derived_refresh if exchange.derived_refresh else fallback_refresh,
            refresh_expires_at=exchange.session_expires_at,
            now=now,
        )
        grant = TrustedDeviceGrant(
            device_id=exchange.device.id,
            cookie_value=encode_device_cookie(exchange.device.id, replacement),
            expires_at=exchange.device.expires_at,
        )
        if exchange.rotated:
            self._audit_device(
                "security.trusted_device.restored",
                exchange.device,
                account=exchange.account,
                snapshot={"session_id": exchange.session_id},
                source_ip=source_ip,
                security_session=security_session,
            )
        return LocalTokenPair(
            access_token=pair.access_token,
            refresh_token=pair.refresh_token,
            subject=pair.subject,
            session_id=pair.session_id,
            access_expires_at=pair.access_expires_at,
            refresh_expires_at=pair.refresh_expires_at,
            trusted_device=grant,
            device_trust=DeviceTrustStatus("active", expires_at=exchange.device.expires_at),
        )

    def forget_device(self, device_cookie: tuple[str, str], *, reason: str) -> bool:
        """Revoke the trust a cookie stands for. Used by sign-out and cleanup."""

        device_id, secret = device_cookie
        result = self._devices.forget(
            device_id=device_id,
            secret_hashes=(
                hash_refresh_token(secret),
                hash_refresh_token(self._derive(self._device_rotation_key, secret)),
            ),
            now=datetime.now(UTC),
            reason=reason,
        )
        self._audit_revocation(result, reason=reason)
        return result.found

    def device_cookie_is_current(
        self,
        claims: VerifiedIdentityClaims,
        device_cookie: tuple[str, str] | None,
    ) -> bool:
        """Whether the browser really stored the secret of this session's device."""

        if claims.session_id is None:
            return False
        context = self._devices.session_context(
            session_id=claims.session_id, subject=claims.subject
        )
        if context.trusted_device_id is None:
            return False
        if device_cookie is not None and device_cookie[0] == context.trusted_device_id:
            account = self._devices.peek(
                device_id=device_cookie[0],
                secret_hashes=(hash_refresh_token(device_cookie[1]),),
            )
            if account is not None:
                return True
        # The browser refused or lost the cookie: nobody holds the secret.
        self._audit_revocation(
            self._devices.revoke_entry(
                account_id=context.account_id,
                kind="device",
                entry_id=context.trusted_device_id,
                now=datetime.now(UTC),
                reason="not_stored",
                revoke_sessions=False,
            ),
            reason="not_stored",
        )
        return False

    def device_entries(self, claims: VerifiedIdentityClaims) -> DeviceEntryList:
        """Own sessions and remembered browsers, and whether this session may still be remembered.

        The address is deliberately not judged here: a browser sends no
        `Origin` on a same-origin GET, so the list cannot know it. The page
        knows whether it is on HTTPS, and enrollment checks the origin itself.
        """

        if claims.session_id is None:
            raise TrustedDeviceError("local session is required")
        now = datetime.now(UTC)
        context = self._devices.session_context(
            session_id=claims.session_id, subject=claims.subject
        )
        policy = self._device_policy
        entries = self._devices.list_entries(
            account_id=context.account_id,
            now=now,
            idle_timeout_seconds=self._refresh_token_seconds,
            not_before=policy.not_before,
            streaming_session_ids=self._open_stream_sessions(),
        )
        device_ids = {entry.id for entry in entries if entry.kind == "device"}
        current_device = (
            context.trusted_device_id if context.trusted_device_id in device_ids else None
        )
        if not policy.enabled:
            reason: str | None = "disabled"
        elif current_device is not None:
            reason = "already_remembered"
        elif context.sign_in_method not in (PASSWORD_METHOD, GOOGLE_METHOD) or (
            context.created_at + timedelta(seconds=policy.enrollment_window_seconds) <= now
        ):
            reason = "sign_in_too_old"
        else:
            reason = None
        return DeviceEntryList(
            session_id=context.session_id,
            device_id=current_device,
            remember_reason=reason,
            items=tuple(
                DeviceEntryView(
                    entry,
                    current=(
                        entry.id == current_device
                        if entry.kind == "device"
                        else entry.id == context.session_id
                    ),
                )
                for entry in entries
            ),
        )

    def revoke_device_entry(
        self,
        claims: VerifiedIdentityClaims,
        *,
        kind: EntryKind,
        entry_id: str,
    ) -> tuple[bool, bool]:
        """Revoke one own row. Returns `(found, it_was_the_calling_browser)`."""

        if claims.session_id is None:
            raise TrustedDeviceError("local session is required")
        context = self._devices.session_context(
            session_id=claims.session_id, subject=claims.subject
        )
        result = self._devices.revoke_entry(
            account_id=context.account_id,
            kind=kind,
            entry_id=entry_id,
            now=datetime.now(UTC),
            reason="user",
        )
        self._audit_revocation(result, reason="user")
        current = claims.session_id in result.session_ids or (
            kind == "device" and entry_id == context.trusted_device_id
        )
        return result.found, current

    def revoke_other_device_entries(self, claims: VerifiedIdentityClaims) -> tuple[int, int]:
        """Keep only the calling browser. Returns revoked `(devices, sessions)`."""

        if claims.session_id is None:
            raise TrustedDeviceError("local session is required")
        context = self._devices.session_context(
            session_id=claims.session_id, subject=claims.subject
        )
        result = self._devices.revoke_others(
            account_id=context.account_id,
            keep_session_id=context.session_id,
            now=datetime.now(UTC),
            reason="revoke_others",
        )
        self._audit_revocation(result, reason="revoke_others")
        return len(result.devices), len(result.session_ids)

    def google_binding_active(self, account_id: str) -> bool:
        """Whether the bridge still binds a Google identity to this account."""

        try:
            return account_id in read_google_bindings(self._google_bridge_file)
        except GoogleBridgeError:
            return False

    def _remember_after_sign_in(
        self,
        pair: LocalTokenPair,
        *,
        origin: str | None,
        source_ip: str | None,
        user_agent: str | None,
        now: datetime,
    ) -> LocalTokenPair:
        """Sign-in always succeeds; remembering is reported beside it."""

        grant: TrustedDeviceGrant | None = None
        if not self._device_policy.enabled:
            status = DeviceTrustStatus("unavailable", "disabled")
        elif origin is None:
            status = DeviceTrustStatus("unavailable", "insecure_origin")
        else:
            try:
                grant = self._enroll(
                    session_id=pair.session_id,
                    subject=pair.subject,
                    origin=origin,
                    source_ip=source_ip,
                    user_agent=user_agent,
                    now=now,
                )
                status = DeviceTrustStatus("active", expires_at=grant.expires_at)
            except TrustedDeviceIneligibleError as error:
                status = DeviceTrustStatus("unavailable", error.reason)
        return LocalTokenPair(
            access_token=pair.access_token,
            refresh_token=pair.refresh_token,
            subject=pair.subject,
            session_id=pair.session_id,
            access_expires_at=pair.access_expires_at,
            refresh_expires_at=pair.refresh_expires_at,
            trusted_device=grant,
            device_trust=status,
        )

    def _enroll(
        self,
        *,
        session_id: str,
        subject: str,
        origin: str,
        source_ip: str | None,
        user_agent: str | None,
        now: datetime,
        refresh_token_hash: str | None = None,
    ) -> TrustedDeviceGrant:
        policy = self._device_policy
        secret = secrets.token_urlsafe(48)
        browser, platform = device_label(user_agent)
        device = self._devices.enroll(
            session_id=session_id,
            subject=subject,
            secret_hash=hash_refresh_token(secret),
            origin=origin,
            browser=browser,
            platform=platform,
            now=now,
            trust_seconds=policy.trust_seconds,
            enrollment_window_seconds=policy.enrollment_window_seconds,
            refresh_token_hash=refresh_token_hash,
        )
        # Opportunistic, bounded housekeeping under the retention policy.
        self._devices.purge(now=now, retention_seconds=policy.retention_seconds, limit=200)
        self._audit_device(
            "security.trusted_device.issued",
            device,
            snapshot={"session_id": session_id},
            source_ip=source_ip,
        )
        return TrustedDeviceGrant(
            device_id=device.id,
            cookie_value=encode_device_cookie(device.id, secret),
            expires_at=device.expires_at,
        )

    def _record_device_failure(self, device_id: str) -> None:
        self._device_limiter.record_failure(device_id)
        self._device_global_limiter.record_failure(_GLOBAL_DEVICE_KEY)

    def _audit_revocation(self, result: RevocationResult, *, reason: str) -> None:
        for device in result.devices:
            self._audit_device(
                "security.trusted_device.revoked",
                device,
                snapshot={
                    "reason": reason,
                    "revoked_session_count": len(result.session_ids),
                },
                source_ip=None,
            )

    def _audit_device(
        self,
        action: str,
        device: TrustedDeviceRecord,
        *,
        snapshot: dict[str, object],
        source_ip: str | None,
        account: LocalAccountRecord | None = None,
        security_session: SecuritySession | None = None,
    ) -> None:
        """Minimal audit of issue, restore and revocation. Never the secret."""

        try:
            if account is None:
                account = self._repository.get_bound_account(device.account_id)
            if security_session is None:
                security_session = self._security_repository.resolve_session(account.claims)
        except (LocalAccountNotFoundError, IdentityNotProvisionedError):
            return
        if not security_session.memberships:
            # The audit table needs an organization. An account without one has
            # no access left to record against.
            return
        membership = security_session.memberships[0]
        self._security_repository.append_audit_event(
            AuditEventInput(
                organization_id=membership.organization_id,
                actor_identity_id=account.identity_id,
                actor_subject=account.subject,
                actor_roles=membership.roles,
                action=action,
                entity_type="trusted_device",
                # Not the row id: the cookie carries that, and whoever may read
                # the audit log must not learn enough to address a device.
                entity_id=device_reference(device.id),
                after_snapshot={
                    "sign_in_method": device.sign_in_method,
                    "trusted_until": device.expires_at.isoformat(),
                    **snapshot,
                },
                source_ip=source_ip,
            )
        )

    @staticmethod
    def _derive(key: bytes, secret: str) -> str:
        digest = hmac.new(key, secret.strip().encode("utf-8"), hashlib.sha256).digest()
        return base64.urlsafe_b64encode(digest).decode("ascii").rstrip("=")

    def validate_access_claims(self, claims: VerifiedIdentityClaims) -> None:
        if claims.provider != LOCAL_AUTH_PROVIDER:
            raise LocalSessionInvalidError("unexpected local token provider")
        if claims.token_type != "access" or claims.session_id is None:
            raise LocalSessionInvalidError("local access token claims are incomplete")
        self._repository.validate_access_session(
            session_id=claims.session_id,
            subject=claims.subject,
        )

    def validate_open_stream(self, claims: VerifiedIdentityClaims) -> None:
        """Re-check a live stream that is already open (#2505).

        It ends with a revoked session, a disabled account or a changed subject. The idle window
        alone does not end it: the stream itself is the use, and a new connection or any request
        still needs a session that has not expired.
        """

        if claims.provider != LOCAL_AUTH_PROVIDER:
            raise LocalSessionInvalidError("unexpected local token provider")
        if claims.token_type != "access" or claims.session_id is None:
            raise LocalSessionInvalidError("local access token claims are incomplete")
        self._repository.validate_access_session(
            session_id=claims.session_id,
            subject=claims.subject,
            open_stream=True,
        )
        with self._open_streams_lock:
            self._open_streams[claims.session_id] = time.monotonic()

    def _open_stream_sessions(self) -> frozenset[str]:
        """Sessions with a stream that passed its check in the last minute.

        The device list keeps them, so a screen that only streams stays visible
        and revocable after its idle window. A closed stream drops out by itself.
        """

        floor = time.monotonic() - _OPEN_STREAM_SEEN_SECONDS
        with self._open_streams_lock:
            for session_id in [key for key, seen in self._open_streams.items() if seen < floor]:
                del self._open_streams[session_id]
            return frozenset(self._open_streams)

    def validate_google_socket(self, assertion: str, local_subject: str) -> None:
        binding = verify_google_assertion(
            self._google_bridge_file, assertion, audience=SOCKET_AUDIENCE
        )
        if binding.account_id != local_subject:
            raise GoogleAccessDeniedError()
        try:
            account = self._repository.get_bound_account(binding.account_id)
        except LocalAccountNotFoundError:
            raise GoogleAccessDeniedError() from None
        if account.locked_until is not None and account.locked_until > datetime.now(UTC):
            raise GoogleAccessDeniedError()

    def _replacement_refresh_token(self, refresh_token: str) -> str:
        normalized = refresh_token.strip()
        if not normalized:
            raise InvalidLocalRefreshTokenError("refresh token is required")
        digest = hmac.new(
            self._refresh_rotation_key,
            normalized.encode("utf-8"),
            hashlib.sha256,
        ).digest()
        return base64.urlsafe_b64encode(digest).decode("ascii").rstrip("=")

    def _token_pair(
        self,
        *,
        claims: VerifiedIdentityClaims,
        session_id: str,
        refresh_token: str,
        refresh_expires_at: datetime,
        now: datetime,
    ) -> LocalTokenPair:
        access_expires_at = now + timedelta(seconds=self._access_token_seconds)
        payload: dict[str, object] = {
            "iss": self._issuer,
            "aud": self._audience,
            "sub": claims.subject,
            "iat": now,
            "nbf": now,
            "exp": access_expires_at,
            "jti": str(uuid4()),
            "sid": session_id,
            "typ": "access",
        }
        if claims.email is not None:
            payload["email"] = claims.email
        if claims.display_name is not None:
            payload["name"] = claims.display_name
        access_token = jwt.encode(
            payload,
            self._private_key,
            algorithm=self._algorithm,
        )
        return LocalTokenPair(
            access_token=access_token,
            refresh_token=refresh_token,
            subject=claims.subject,
            session_id=session_id,
            access_expires_at=access_expires_at,
            refresh_expires_at=refresh_expires_at,
        )


def hash_refresh_token(token: str) -> str:
    normalized = token.strip()
    if not normalized:
        raise InvalidLocalRefreshTokenError("refresh token is required")
    return hashlib.sha256(normalized.encode("utf-8")).hexdigest()
