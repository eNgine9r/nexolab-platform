from __future__ import annotations

from dataclasses import dataclass
from typing import Callable, Literal

from fastapi import Header, HTTPException, status

from app.security.authentication import (
    AuthenticationError,
    JwtAuthenticator,
    VerifiedIdentityClaims,
)
from app.security.authorization import (
    AuthenticatedPrincipal,
    Permission,
    Role,
    authorize,
)
from app.security.local_repository import LocalSessionInvalidError
from app.security.repository import (
    IdentityNotProvisionedError,
    MembershipSummary,
    OrganizationMembershipNotFoundError,
    SecurityRepository,
    SecuritySession,
)


@dataclass(frozen=True, slots=True)
class AuthorizedRequest:
    identity_id: str | None
    principal: AuthenticatedPrincipal


class SecurityDependencies:
    def __init__(
        self,
        repository: SecurityRepository,
        *,
        mode: Literal["disabled", "jwt", "local"],
        authenticator: JwtAuthenticator | None,
        default_organization_id: str,
        local_session_validator: Callable[[VerifiedIdentityClaims], None] | None = None,
        local_stream_validator: Callable[[VerifiedIdentityClaims], None] | None = None,
    ) -> None:
        if mode in {"jwt", "local"} and authenticator is None:
            raise ValueError("JWT authenticator is required when authentication is enabled")
        if mode == "local" and local_session_validator is None:
            raise ValueError("local session validator is required in local mode")
        self._repository = repository
        self._mode = mode
        self._authenticator = authenticator
        self._default_organization_id = default_organization_id
        self._local_session_validator = local_session_validator
        # #2505: the check repeated on an open stream. Without one, the request check is used.
        self._local_stream_validator = local_stream_validator or local_session_validator

    @property
    def authentication_required(self) -> bool:
        return self._mode != "disabled"

    @property
    def local_user_administration_enabled(self) -> bool:
        return self._mode == "local"

    def current_session(
        self,
        authorization: str | None = Header(default=None, alias="Authorization"),
    ) -> SecuritySession:
        if self._mode == "disabled":
            membership = MembershipSummary(
                organization_id=self._default_organization_id,
                organization_slug="development",
                organization_name="Development organization",
                roles=frozenset({Role.ADMINISTRATOR}),
            )
            return SecuritySession(
                identity_id="development-system",
                provider="disabled",
                subject="development-system",
                email=None,
                display_name="Development system",
                memberships=(membership,),
            )

        claims = self._verify(authorization)
        try:
            return self._repository.resolve_session(claims)
        except IdentityNotProvisionedError as error:
            raise _forbidden(error.code, str(error)) from error

    def authorized_request(
        self,
        permission: Permission,
    ) -> Callable[..., AuthorizedRequest]:
        def dependency(
            authorization: str | None = Header(default=None, alias="Authorization"),
            selected_organization_id: str | None = Header(
                default=None,
                alias="X-Organization-ID",
            ),
        ) -> AuthorizedRequest:
            return self.authorize_credentials(
                authorization,
                selected_organization_id,
                permission,
            )

        return dependency

    def authorize_credentials(
        self,
        authorization: str | None,
        selected_organization_id: str | None,
        permission: Permission,
    ) -> AuthorizedRequest:
        resolved_organization_id = self._resolve_organization_id(
            selected_organization_id
        )
        if self._mode == "disabled":
            principal = AuthenticatedPrincipal(
                subject="development-system",
                organization_id=resolved_organization_id,
                roles=frozenset({Role.ADMINISTRATOR}),
                display_name="Development system",
                provider="disabled",
            )
            identity_id: str | None = None
        else:
            claims = self._verify(authorization)
            try:
                identity_id, principal = self._repository.resolve_principal(
                    claims,
                    organization_id=resolved_organization_id,
                )
            except IdentityNotProvisionedError as error:
                raise _forbidden(error.code, str(error)) from error
            except OrganizationMembershipNotFoundError as error:
                raise _forbidden(error.code, str(error)) from error

        decision = authorize(
            principal,
            permission,
            resource_organization_id=resolved_organization_id,
        )
        if not decision.allowed:
            raise _forbidden(
                decision.code,
                f"permission {permission.value!r} is required",
            )
        return AuthorizedRequest(identity_id=identity_id, principal=principal)

    def authorize_stream(
        self,
        authorization: str | None,
        selected_organization_id: str | None,
        permission: Permission,
    ) -> tuple[AuthorizedRequest, Callable[[], None]]:
        """Authorize a long-lived connection and return a check to repeat on it.

        A socket outlives the five-minute access token by design, so the check
        ignores token expiry. It re-reads what the server can change meanwhile:
        the local session and account, the membership and the permission. It
        raises the same HTTP errors as a fresh request (#2505). The stream
        validator decides whether the idle window alone ends an open stream.
        """

        authorized = self.authorize_credentials(
            authorization, selected_organization_id, permission
        )
        if self._mode == "disabled":
            return authorized, lambda: None
        claims = self._verify(authorization)
        organization_id = authorized.principal.organization_id

        def recheck() -> None:
            if self._mode == "local":
                assert self._local_stream_validator is not None
                try:
                    self._local_stream_validator(claims)
                except LocalSessionInvalidError as error:
                    raise HTTPException(
                        status_code=status.HTTP_401_UNAUTHORIZED,
                        detail={"code": error.code, "message": str(error)},
                    ) from error
            try:
                _, principal = self._repository.resolve_principal(
                    claims, organization_id=organization_id
                )
            except (IdentityNotProvisionedError, OrganizationMembershipNotFoundError) as error:
                raise _forbidden(error.code, str(error)) from error
            decision = authorize(
                principal, permission, resource_organization_id=organization_id
            )
            if not decision.allowed:
                raise _forbidden(
                    decision.code, f"permission {permission.value!r} is required"
                )

        return authorized, recheck

    def authorize_identity(
        self,
        identity_id: str,
        organization_id: str,
        permission: Permission,
    ) -> AuthorizedRequest:
        if self._mode == "disabled":
            raise _forbidden(
                "identity_link_authorization_unavailable",
                "linked identity authorization requires an enabled authentication provider",
            )
        try:
            resolved_identity_id, principal = self._repository.resolve_principal_by_identity_id(
                identity_id,
                organization_id=organization_id,
            )
        except (IdentityNotProvisionedError, OrganizationMembershipNotFoundError) as error:
            raise _forbidden("linked_identity_access_denied", "linked identity access denied") from error
        decision = authorize(
            principal,
            permission,
            resource_organization_id=organization_id,
        )
        if not decision.allowed:
            raise _forbidden("linked_identity_access_denied", "linked identity access denied")
        return AuthorizedRequest(identity_id=resolved_identity_id, principal=principal)

    def _verify(self, authorization: str | None) -> VerifiedIdentityClaims:
        assert self._authenticator is not None
        try:
            claims = self._authenticator.verify(authorization)
            if self._mode == "local":
                assert self._local_session_validator is not None
                self._local_session_validator(claims)
            return claims
        except AuthenticationError as error:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail={"code": error.code, "message": str(error)},
                headers={"WWW-Authenticate": "Bearer"},
            ) from error
        except LocalSessionInvalidError as error:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail={"code": error.code, "message": str(error)},
                headers={"WWW-Authenticate": "Bearer"},
            ) from error

    def _resolve_organization_id(self, organization_id: str | None) -> str:
        if organization_id is None or not organization_id.strip():
            if self._mode == "disabled":
                return self._default_organization_id
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail={
                    "code": "organization_header_required",
                    "message": "X-Organization-ID header is required",
                },
            )
        return organization_id.strip()


def _forbidden(code: str, message: str) -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_403_FORBIDDEN,
        detail={"code": code, "message": message},
    )
