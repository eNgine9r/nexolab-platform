from __future__ import annotations

from datetime import datetime

from pydantic import Field, field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class LocalAuthSettings(BaseSettings):
    model_config = SettingsConfigDict(
        env_prefix="",
        case_sensitive=False,
        extra="ignore",
    )

    auth_local_enabled: bool = False
    auth_google_bridge_file: str | None = None
    auth_local_private_key_file: str | None = None
    auth_local_public_key_file: str | None = None
    auth_local_issuer: str = "urn:nexolab:local"
    auth_local_audience: str = "nexolab-api"
    auth_local_provider: str = "nexolab-local"
    auth_local_access_token_seconds: int = Field(default=300, ge=60, le=3600)
    auth_local_refresh_token_seconds: int = Field(default=28_800, ge=300, le=2_592_000)
    auth_local_max_failed_attempts: int = Field(default=5, ge=3, le=20)
    auth_local_lockout_seconds: int = Field(default=300, ge=30, le=86_400)
    # Trusted browsers (#2505). Zero keeps the feature off: no secret is issued
    # and an old cookie is refused. The limit is counted from the explicit
    # sign-in and is never extended by rotation or background traffic.
    auth_local_trusted_device_seconds: int = Field(default=0, ge=0, le=2_592_000)
    auth_local_trusted_device_retention_seconds: int = Field(
        default=7_776_000, ge=86_400, le=31_536_000
    )
    # Operator-set floor that survives a database restore: trust created before
    # this instant is refused even when an old backup shows it as active.
    auth_local_trusted_device_not_before: datetime | None = None

    @field_validator("auth_local_trusted_device_not_before", mode="before")
    @classmethod
    def _blank_floor_is_unset(cls, value: object) -> object:
        # Compose passes an unset variable as an empty string.
        if isinstance(value, str) and not value.strip():
            return None
        return value

    @model_validator(mode="after")
    def validate_local_auth(self) -> "LocalAuthSettings":
        if not self.auth_local_enabled:
            return self
        required = {
            "AUTH_LOCAL_PRIVATE_KEY_FILE": self.auth_local_private_key_file,
            "AUTH_LOCAL_PUBLIC_KEY_FILE": self.auth_local_public_key_file,
            "AUTH_LOCAL_ISSUER": self.auth_local_issuer,
            "AUTH_LOCAL_AUDIENCE": self.auth_local_audience,
            "AUTH_LOCAL_PROVIDER": self.auth_local_provider,
        }
        missing = [
            name
            for name, value in required.items()
            if value is None or not str(value).strip()
        ]
        if missing:
            raise ValueError(
                "local authentication is enabled but required settings are missing: "
                + ", ".join(sorted(missing))
            )
        if self.auth_local_provider.strip() != "nexolab-local":
            raise ValueError("AUTH_LOCAL_PROVIDER must be nexolab-local")
        if 0 < self.auth_local_trusted_device_seconds < 86_400:
            raise ValueError(
                "AUTH_LOCAL_TRUSTED_DEVICE_SECONDS must be 0 or at least 86400"
            )
        floor = self.auth_local_trusted_device_not_before
        if floor is not None and floor.tzinfo is None:
            raise ValueError(
                "AUTH_LOCAL_TRUSTED_DEVICE_NOT_BEFORE must include a UTC offset"
            )
        return self
