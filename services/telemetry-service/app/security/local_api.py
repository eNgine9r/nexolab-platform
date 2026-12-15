from __future__ import annotations

from collections.abc import Awaitable, Callable

from fastapi import APIRouter, HTTPException, Request, Response, status
from fastapi.exceptions import RequestValidationError
from fastapi.routing import APIRoute
from pydantic import BaseModel, Field

from app.security.google_bridge import (
    ASSERTION_HEADER,
    GoogleBridgeError,
    GoogleBridgeUnavailableError,
    InvalidGoogleAssertionError,
)
from app.security.trusted_device_api import (
    DeviceTrustResponse,
    add_trusted_device_routes,
    apply_device_cookie,
    drop_device_cookie,
    request_device_cookie,
    request_origin,
    trust_payload,
)
from app.security.local_service import (
    InvalidLocalCredentialsError,
    InvalidLocalRefreshTokenError,
    LocalAccountAccessError,
    LocalAccountLockedError,
    LocalAuthService,
    LocalAuthenticationError,
    LocalTokenPair,
)


class LocalLoginRequest(BaseModel):
    username: str = Field(min_length=3, max_length=128)
    password: str = Field(min_length=1, max_length=256)
    # #2505: opt-in, off by default, honoured only on an HTTPS entry.
    remember_device: bool = False


class LocalRefreshRequest(BaseModel):
    refresh_token: str = Field(min_length=32, max_length=1024)


class LocalLogoutRequest(BaseModel):
    refresh_token: str = Field(min_length=1, max_length=1024)


class LocalTokenResponse(BaseModel):
    token_type: str = "Bearer"
    access_token: str
    refresh_token: str
    subject: str
    session_id: str
    expires_in: int
    refresh_expires_in: int
    device_trust: DeviceTrustResponse | None = None


class _LocalAuthRoute(APIRoute):
    def get_route_handler(self) -> Callable[[Request], Awaitable[Response]]:
        handler = super().get_route_handler()

        async def handle(request: Request) -> Response:
            try:
                return await handler(request)
            except RequestValidationError:
                if self.name != "refresh" or ASSERTION_HEADER not in request.headers:
                    raise
                # FastAPI ordinarily echoes invalid inputs, including a short
                # or malformed refresh token, in validation error responses.
                raise _google_failure(InvalidLocalRefreshTokenError()) from None

        return handle


def _google_failure(error: GoogleBridgeError | LocalAuthenticationError) -> HTTPException:
    headers = {"Cache-Control": "no-store", "Pragma": "no-cache"}
    if isinstance(error, GoogleBridgeUnavailableError):
        code = status.HTTP_503_SERVICE_UNAVAILABLE
    elif isinstance(error, (InvalidGoogleAssertionError, InvalidLocalRefreshTokenError)):
        code = status.HTTP_401_UNAUTHORIZED
    elif isinstance(error, LocalAccountLockedError):
        code = status.HTTP_429_TOO_MANY_REQUESTS
        headers["Retry-After"] = str(error.retry_after_seconds)
    else:
        code = status.HTTP_403_FORBIDDEN
    return HTTPException(
        status_code=code,
        detail={"code": error.code, "message": "Не вдалося підтвердити доступ."},
        headers=headers,
    )


def create_local_auth_router(service: LocalAuthService) -> APIRouter:
    router = APIRouter(
        prefix="/api/v1/auth", tags=["local-auth"], route_class=_LocalAuthRoute
    )

    @router.post(
        "/google/session",
        response_model=LocalTokenResponse,
        response_model_exclude_none=True,
    )
    def google_session(request: Request, response: Response) -> LocalTokenResponse:
        assertions = request.headers.getlist(ASSERTION_HEADER)
        if (
            len(assertions) != 1
            or request.query_params
            or request.headers.get("content-length", "0") != "0"
            or "transfer-encoding" in request.headers
        ):
            raise _google_failure(InvalidGoogleAssertionError())
        try:
            pair = service.google_login(
                assertions[0],
                source_ip=request.client.host if request.client is not None else None,
            )
        except (GoogleBridgeError, LocalAccountLockedError) as error:
            raise _google_failure(error) from None
        _no_store(response)
        return _token_response(pair)

    @router.post(
        "/local/login",
        response_model=LocalTokenResponse,
        response_model_exclude_none=True,
    )
    def login(payload: LocalLoginRequest, request: Request, response: Response) -> LocalTokenResponse:
        origin = request_origin(request) if payload.remember_device else None
        try:
            pair = service.login(
                username=payload.username,
                password=payload.password,
                source_ip=(request.client.host if request.client is not None else None),
                user_agent=request.headers.get("User-Agent"),
                remember_device=payload.remember_device,
                origin=origin,
                previous_device_cookie=(
                    request_device_cookie(request) if origin is not None else None
                ),
            )
        except InvalidLocalCredentialsError as error:
            raise _unauthorized(error.code, "Неправильний логін або пароль.") from error
        except LocalAccountLockedError as error:
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail={
                    "code": error.code,
                    "message": "Обліковий запис тимчасово заблоковано після невдалих спроб входу.",
                },
                headers={"Retry-After": str(error.retry_after_seconds)},
            ) from error
        except LocalAccountAccessError as error:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail={"code": error.code, "message": str(error)},
            ) from error
        _no_store(response)
        apply_device_cookie(response, pair)
        return _token_response(pair)

    @router.post(
        "/local/refresh",
        response_model=LocalTokenResponse,
        response_model_exclude_none=True,
    )
    def refresh(
        payload: LocalRefreshRequest, request: Request, response: Response
    ) -> LocalTokenResponse:
        assertions = request.headers.getlist(ASSERTION_HEADER)
        if len(assertions) > 1:
            raise _google_failure(InvalidGoogleAssertionError())
        try:
            pair = service.refresh(
                payload.refresh_token, google_assertion=assertions[0] if assertions else None
            )
        except GoogleBridgeError as error:
            raise _google_failure(error) from None
        except InvalidLocalRefreshTokenError as error:
            if assertions:
                raise _google_failure(error) from None
            raise _unauthorized(error.code, "Локальна сесія завершена або недійсна.") from error
        except LocalAccountAccessError as error:
            if assertions:
                raise _google_failure(error) from None
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail={"code": error.code, "message": str(error)},
            ) from error
        _no_store(response)
        return _token_response(pair)

    @router.post("/local/logout", status_code=status.HTTP_204_NO_CONTENT)
    def logout(payload: LocalLogoutRequest, request: Request, response: Response) -> Response:
        # A cookie is honoured only on a same-origin HTTPS request. The refresh
        # token in the body needs no such check: other sites cannot know it.
        cookie = request_device_cookie(request) if request_origin(request) else None
        try:
            service.logout(payload.refresh_token, device_cookie=cookie)
        except LocalAuthenticationError:
            pass
        _no_store(response)
        # Signing out on this browser also ends its remembered state.
        drop_device_cookie(request, response)
        response.status_code = status.HTTP_204_NO_CONTENT
        return response

    add_trusted_device_routes(router, service, _token_response, LocalTokenResponse)
    return router


def _token_response(pair: LocalTokenPair) -> LocalTokenResponse:
    return LocalTokenResponse(
        access_token=pair.access_token,
        refresh_token=pair.refresh_token,
        subject=pair.subject,
        session_id=pair.session_id,
        expires_in=pair.access_expires_in,
        refresh_expires_in=pair.refresh_expires_in,
        device_trust=trust_payload(pair.device_trust),
    )


def _unauthorized(code: str, message: str) -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail={"code": code, "message": message},
        headers={"WWW-Authenticate": "Bearer"},
    )


def _no_store(response: Response) -> None:
    response.headers["Cache-Control"] = "no-store"
    response.headers["Pragma"] = "no-cache"
