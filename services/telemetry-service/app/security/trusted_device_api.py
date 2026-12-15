"""HTTP routes for remembered browsers (#2505, ADR 0015).

Two kinds of proof are accepted here and they are never mixed up. Routes that
read the device cookie require a same-origin HTTPS request, because a cookie
travels without the page's consent. Routes that change or list the operator's
own devices require the bearer access token, which only same-origin script
can attach.
"""

from __future__ import annotations

from datetime import UTC, datetime
from typing import Any, Literal

from fastapi import APIRouter, Header, HTTPException, Request, Response, status
from pydantic import BaseModel, Field

from app.security.authentication import AuthenticationError, VerifiedIdentityClaims
from app.security.google_bridge import (
    ASSERTION_HEADER,
    GoogleBridgeError,
    GoogleBridgeUnavailableError,
    InvalidGoogleAssertionError,
)
from app.security.local_repository import LocalSessionInvalidError
from app.security.local_service import (
    DeviceTrustStatus,
    LocalAccountAccessError,
    LocalAuthService,
    LocalTokenPair,
    TrustedDeviceLimitedError,
)
from app.security.trusted_device_repository import (
    TrustedDeviceError,
    TrustedDeviceIneligibleError,
    TrustedDeviceLockedError,
)
from app.security.trusted_devices import (
    clear_device_cookie,
    device_cookie_presented,
    device_label,
    read_device_cookie,
    same_origin_fetch,
    secure_origin,
    set_device_cookie,
)

_NO_STORE = {"Cache-Control": "no-store", "Pragma": "no-cache"}


class DeviceTrustResponse(BaseModel):
    status: Literal["active", "unavailable"]
    reason: str | None = None
    expires_at: str | None = None


class DeviceRememberRequest(BaseModel):
    # The session's current refresh token: proof of the whole session.
    refresh_token: str = Field(min_length=32, max_length=1024)


class DeviceEntryRevokeRequest(BaseModel):
    kind: Literal["device", "session"]
    id: str = Field(min_length=36, max_length=36)


def request_origin(request: Request) -> str | None:
    """The HTTPS origin of a same-origin browser request, or None."""

    if not same_origin_fetch(request.headers.get("sec-fetch-site")):
        return None
    return secure_origin(request.headers.getlist("origin"), request.headers.get("host"))


def request_device_cookie(request: Request) -> tuple[str, str] | None:
    return read_device_cookie(request.headers.getlist("cookie"))


def trust_payload(status_value: DeviceTrustStatus | None) -> DeviceTrustResponse | None:
    if status_value is None:
        return None
    return DeviceTrustResponse(
        status="active" if status_value.status == "active" else "unavailable",
        reason=status_value.reason,
        expires_at=(
            status_value.expires_at.isoformat() if status_value.expires_at is not None else None
        ),
    )


def apply_device_cookie(response: Response, pair: LocalTokenPair) -> None:
    if pair.trusted_device is not None:
        response.headers.append(
            "Set-Cookie", set_device_cookie(pair.trusted_device, datetime.now(UTC))
        )


def drop_device_cookie(request: Request, response: Response) -> None:
    if device_cookie_presented(request.headers.getlist("cookie")):
        response.headers.append("Set-Cookie", clear_device_cookie())


def add_trusted_device_routes(
    router: APIRouter,
    service: LocalAuthService,
    token_response: Any,
    token_response_model: Any,
) -> None:
    @router.get("/device/policy")
    def device_policy(response: Response) -> dict[str, Any]:
        """Public and secret-free: lets the sign-in form offer the choice honestly."""

        policy = service.device_policy
        response.headers.update(_NO_STORE)
        return {"enabled": policy.enabled, "trust_days": policy.trust_days}

    @router.post(
        "/device/restore",
        response_model=token_response_model,
        response_model_exclude_none=True,
    )
    def device_restore(request: Request, response: Response) -> Any:
        origin = request_origin(request)
        if origin is None:
            raise _origin_rejected()
        cookie = request_device_cookie(request)
        if cookie is None:
            raise _trust_invalid(request)
        assertions = request.headers.getlist(ASSERTION_HEADER)
        if len(assertions) > 1:
            raise _google_failure(InvalidGoogleAssertionError())
        try:
            pair = service.restore_device(
                cookie,
                origin=origin,
                source_ip=request.client.host if request.client is not None else None,
                user_agent=request.headers.get("User-Agent"),
                google_assertion=assertions[0] if assertions else None,
            )
        except TrustedDeviceLimitedError as error:
            raise _limited(error.code, error.retry_after_seconds) from None
        except TrustedDeviceLockedError as error:
            raise _limited("local_account_locked", error.retry_after_seconds) from None
        except TrustedDeviceError:
            raise _trust_invalid(request) from None
        except LocalAccountAccessError as error:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail={"code": error.code, "message": "Обліковий запис не має доступу."},
                headers=_NO_STORE,
            ) from None
        except GoogleBridgeError as error:
            raise _google_failure(error) from None
        response.headers.update(_NO_STORE)
        apply_device_cookie(response, pair)
        return token_response(pair)

    @router.post("/device/remember", response_model=DeviceTrustResponse)
    def device_remember(
        payload: DeviceRememberRequest,
        request: Request,
        response: Response,
        authorization: str | None = Header(default=None, alias="Authorization"),
    ) -> DeviceTrustResponse:
        claims = _claims(service, authorization)
        assertions = request.headers.getlist(ASSERTION_HEADER)
        if len(assertions) > 1:
            raise _google_failure(InvalidGoogleAssertionError())
        origin = request_origin(request)
        previous = request_device_cookie(request) if origin is not None else None
        response.headers.update(_NO_STORE)
        try:
            grant = service.remember_device(
                claims,
                origin=origin,
                source_ip=request.client.host if request.client is not None else None,
                user_agent=request.headers.get("User-Agent"),
                refresh_token=payload.refresh_token,
                google_assertion=assertions[0] if assertions else None,
                previous_cookie=previous,
            )
        except TrustedDeviceIneligibleError as error:
            return DeviceTrustResponse(status="unavailable", reason=error.reason)
        except GoogleBridgeError as error:
            raise _google_failure(error) from None
        except TrustedDeviceError:
            raise _unauthorized() from None
        response.headers.append("Set-Cookie", set_device_cookie(grant, datetime.now(UTC)))
        return DeviceTrustResponse(status="active", expires_at=grant.expires_at.isoformat())

    @router.post("/device/confirm")
    def device_confirm(
        request: Request,
        response: Response,
        authorization: str | None = Header(default=None, alias="Authorization"),
    ) -> dict[str, bool]:
        """After sign-in: did the browser keep the cookie it was just given?"""

        claims = _claims(service, authorization)
        response.headers.update(_NO_STORE)
        try:
            stored = service.device_cookie_is_current(claims, request_device_cookie(request))
        except TrustedDeviceError:
            raise _unauthorized() from None
        return {"stored": stored}

    @router.post("/device/forget", status_code=status.HTTP_204_NO_CONTENT)
    def device_forget(request: Request, response: Response) -> Response:
        """Drop this browser's trust without a session, e.g. after a failed sign-out."""

        if request_origin(request) is None:
            raise _origin_rejected()
        cookie = request_device_cookie(request)
        if cookie is not None:
            service.forget_device(cookie, reason="forgotten")
        response.headers.update(_NO_STORE)
        drop_device_cookie(request, response)
        response.status_code = status.HTTP_204_NO_CONTENT
        return response

    @router.get("/device/entries")
    def device_entries(
        request: Request,
        response: Response,
        authorization: str | None = Header(default=None, alias="Authorization"),
    ) -> dict[str, Any]:
        claims = _claims(service, authorization)
        response.headers.update(_NO_STORE)
        try:
            listing = service.device_entries(claims, origin=request_origin(request))
        except TrustedDeviceError:
            raise _unauthorized() from None
        policy = service.device_policy
        items: list[dict[str, Any]] = []
        for view in listing.items:
            entry = view.entry
            browser, platform = (
                (entry.browser, entry.platform)
                if entry.kind == "device"
                else device_label(entry.user_agent)
            )
            items.append(
                {
                    "kind": entry.kind,
                    "id": entry.id,
                    "browser": browser,
                    "platform": platform,
                    "sign_in_method": entry.sign_in_method,
                    "current": view.current,
                    "status": "active" if entry.active else "remembered",
                    "signed_in_at": entry.created_at.isoformat(),
                    "last_active_at": entry.last_active_at.isoformat(),
                    "trusted_until": (
                        entry.trusted_until.isoformat()
                        if entry.trusted_until is not None
                        else None
                    ),
                }
            )
        return {
            "policy": {"enabled": policy.enabled, "trust_days": policy.trust_days},
            "current": {
                "session_id": listing.session_id,
                "device_id": listing.device_id,
                "remember_available": listing.remember_reason is None,
                "remember_unavailable_reason": listing.remember_reason,
            },
            "items": items,
        }

    @router.post("/device/entries/revoke")
    def device_entry_revoke(
        payload: DeviceEntryRevokeRequest,
        request: Request,
        response: Response,
        authorization: str | None = Header(default=None, alias="Authorization"),
    ) -> dict[str, bool]:
        claims = _claims(service, authorization)
        response.headers.update(_NO_STORE)
        try:
            found, current = service.revoke_device_entry(
                claims, kind=payload.kind, entry_id=payload.id
            )
        except TrustedDeviceError:
            raise _unauthorized() from None
        if not found:
            # Another operator's row and a missing row look the same.
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail={"code": "device_entry_not_found", "message": "Запис не знайдено."},
                headers=_NO_STORE,
            )
        if current:
            drop_device_cookie(request, response)
        return {"revoked": True, "current": current}

    @router.post("/device/entries/revoke-others")
    def device_entries_revoke_others(
        response: Response,
        authorization: str | None = Header(default=None, alias="Authorization"),
    ) -> dict[str, int]:
        claims = _claims(service, authorization)
        response.headers.update(_NO_STORE)
        try:
            devices, sessions = service.revoke_other_device_entries(claims)
        except TrustedDeviceError:
            raise _unauthorized() from None
        return {"revoked_devices": devices, "revoked_sessions": sessions}


def _claims(service: LocalAuthService, authorization: str | None) -> VerifiedIdentityClaims:
    try:
        return service.authenticate(authorization)
    except (AuthenticationError, LocalSessionInvalidError):
        raise _unauthorized() from None


def _unauthorized() -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail={
            "code": "authentication_required",
            "message": "Локальна сесія завершена або недійсна.",
        },
        headers={"WWW-Authenticate": "Bearer", **_NO_STORE},
    )


def _trust_invalid(request: Request) -> HTTPException:
    headers = dict(_NO_STORE)
    if device_cookie_presented(request.headers.getlist("cookie")):
        # One generic answer for unknown, expired, revoked and replayed secrets.
        headers["Set-Cookie"] = clear_device_cookie()
    return HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail={
            "code": "device_trust_invalid",
            "message": "Цей пристрій більше не запам’ятовано. Увійдіть ще раз.",
        },
        headers=headers,
    )


def _origin_rejected() -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_403_FORBIDDEN,
        detail={
            "code": "device_origin_rejected",
            "message": "Запам’ятовування доступне лише через захищену адресу входу.",
        },
        headers=_NO_STORE,
    )


def _limited(code: str, retry_after_seconds: int) -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_429_TOO_MANY_REQUESTS,
        detail={"code": code, "message": "Забагато спроб. Спробуйте ще раз пізніше."},
        headers={"Retry-After": str(retry_after_seconds), **_NO_STORE},
    )


def _google_failure(error: GoogleBridgeError) -> HTTPException:
    if isinstance(error, GoogleBridgeUnavailableError):
        code = status.HTTP_503_SERVICE_UNAVAILABLE
    elif isinstance(error, InvalidGoogleAssertionError):
        code = status.HTTP_401_UNAUTHORIZED
    else:
        code = status.HTTP_403_FORBIDDEN
    return HTTPException(
        status_code=code,
        detail={"code": error.code, "message": "Не вдалося підтвердити доступ."},
        headers=_NO_STORE,
    )
