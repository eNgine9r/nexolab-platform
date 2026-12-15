from __future__ import annotations

from datetime import datetime

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    String,
    UniqueConstraint,
    func,
    text,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.db import Base


class SecurityLocalAccount(Base):
    __tablename__ = "security_local_accounts"
    __table_args__ = (
        UniqueConstraint("username", name="uq_security_local_accounts_username"),
        UniqueConstraint("identity_id", name="uq_security_local_accounts_identity"),
        Index("ix_security_local_accounts_active_username", "is_active", "username"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    identity_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey(
            "security_identities.id",
            name="fk_security_local_account_identity",
            ondelete="CASCADE",
        ),
        nullable=False,
    )
    username: Mapped[str] = mapped_column(String(128), nullable=False)
    password_hash: Mapped[str] = mapped_column(String(512), nullable=False)
    is_active: Mapped[bool] = mapped_column(
        Boolean,
        nullable=False,
        default=True,
        server_default=text("true"),
    )
    failed_login_count: Mapped[int] = mapped_column(
        Integer,
        nullable=False,
        default=0,
        server_default=text("0"),
    )
    locked_until: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True),
        nullable=True,
    )
    password_changed_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
        onupdate=func.now(),
    )


class SecurityLocalSession(Base):
    __tablename__ = "security_local_sessions"
    __table_args__ = (
        UniqueConstraint(
            "refresh_token_hash",
            name="uq_security_local_sessions_refresh_hash",
        ),
        Index(
            "ix_security_local_sessions_account_active",
            "account_id",
            "revoked_at",
            "expires_at",
        ),
        Index("ix_security_local_sessions_expires", "expires_at"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    account_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey(
            "security_local_accounts.id",
            name="fk_security_local_session_account",
            ondelete="CASCADE",
        ),
        nullable=False,
    )
    refresh_token_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
    )
    last_refreshed_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
    )
    expires_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
    )
    revoked_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True),
        nullable=True,
    )
    source_ip: Mapped[str | None] = mapped_column(String(64), nullable=True)
    user_agent: Mapped[str | None] = mapped_column(String(512), nullable=True)
    # #2505. NULL on rows written before the trusted-browser migration.
    sign_in_method: Mapped[str | None] = mapped_column(String(16), nullable=True)
    trusted_device_id: Mapped[str | None] = mapped_column(
        String(36),
        ForeignKey(
            "security_trusted_devices.id",
            name="fk_security_local_session_trusted_device",
            ondelete="SET NULL",
        ),
        nullable=True,
        index=True,
    )


class SecurityTrustedDevice(Base):
    """One remembered browser profile for one account on one entry address."""

    __tablename__ = "security_trusted_devices"
    __table_args__ = (
        UniqueConstraint(
            "secret_hash",
            name="uq_security_trusted_devices_secret_hash",
        ),
        CheckConstraint(
            "sign_in_method IN ('password', 'google')",
            name="ck_security_trusted_devices_sign_in_method",
        ),
        CheckConstraint(
            "expires_at > created_at",
            name="ck_security_trusted_devices_bounded",
        ),
        Index(
            "ix_security_trusted_devices_account_active",
            "account_id",
            "revoked_at",
            "expires_at",
        ),
        Index("ix_security_trusted_devices_expires", "expires_at"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    account_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey(
            "security_local_accounts.id",
            name="fk_security_trusted_device_account",
            ondelete="CASCADE",
        ),
        nullable=False,
    )
    # Only the SHA-256 of the current restore secret is stored.
    secret_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    origin: Mapped[str] = mapped_column(String(255), nullable=False)
    sign_in_method: Mapped[str] = mapped_column(String(16), nullable=False)
    browser: Mapped[str | None] = mapped_column(String(48), nullable=True)
    platform: Mapped[str | None] = mapped_column(String(48), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
    )
    # Absolute limit from the explicit sign-in. Rotation never moves it.
    expires_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
    )
    rotated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
    )
    last_used_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
    )
    revoked_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True),
        nullable=True,
    )
    revoked_reason: Mapped[str | None] = mapped_column(String(32), nullable=True)
