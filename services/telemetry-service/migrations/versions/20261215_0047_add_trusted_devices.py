"""remembered browsers for local operator sign-in (#2505, ADR 0015)

Additive. One new table holds the hash of a rotating restore secret per remembered browser, and
`security_local_sessions` gains two nullable columns that link a session to that browser and record how
it began. Existing sessions keep NULL and behave as before, and an earlier service image ignores all of it.

The downgrade drops the table and both columns. Every remembered browser then needs one ordinary sign-in.
Accounts, sessions, memberships and audit records are untouched.

Revision ID: 20261215_0047
Revises: 20261211_0046
"""

from __future__ import annotations

from alembic import op
import sqlalchemy as sa

revision = "20261215_0047"
down_revision = "20261211_0046"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "security_trusted_devices",
        sa.Column("id", sa.String(length=36), nullable=False),
        sa.Column("account_id", sa.String(length=36), nullable=False),
        sa.Column("secret_hash", sa.String(length=64), nullable=False),
        sa.Column("origin", sa.String(length=255), nullable=False),
        sa.Column("sign_in_method", sa.String(length=16), nullable=False),
        sa.Column("browser", sa.String(length=48), nullable=True),
        sa.Column("platform", sa.String(length=48), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("rotated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("last_used_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("revoked_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("revoked_reason", sa.String(length=32), nullable=True),
        sa.CheckConstraint(
            "sign_in_method IN ('password', 'google')",
            name="ck_security_trusted_devices_sign_in_method",
        ),
        sa.CheckConstraint("expires_at > created_at", name="ck_security_trusted_devices_bounded"),
        sa.ForeignKeyConstraint(
            ["account_id"],
            ["security_local_accounts.id"],
            name="fk_security_trusted_device_account",
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("secret_hash", name="uq_security_trusted_devices_secret_hash"),
    )
    op.create_index(
        "ix_security_trusted_devices_account_active",
        "security_trusted_devices",
        ["account_id", "revoked_at", "expires_at"],
    )
    op.create_index("ix_security_trusted_devices_expires", "security_trusted_devices", ["expires_at"])
    op.add_column("security_local_sessions", sa.Column("sign_in_method", sa.String(length=16), nullable=True))
    op.add_column(
        "security_local_sessions",
        sa.Column(
            "trusted_device_id",
            sa.String(length=36),
            sa.ForeignKey(
                "security_trusted_devices.id",
                name="fk_security_local_session_trusted_device",
                ondelete="SET NULL",
            ),
            nullable=True,
        ),
    )
    op.create_index(
        "ix_security_local_sessions_trusted_device_id",
        "security_local_sessions",
        ["trusted_device_id"],
    )


def downgrade() -> None:
    op.drop_index("ix_security_local_sessions_trusted_device_id", table_name="security_local_sessions")
    op.drop_constraint(
        "fk_security_local_session_trusted_device",
        "security_local_sessions",
        type_="foreignkey",
    )
    op.drop_column("security_local_sessions", "trusted_device_id")
    op.drop_column("security_local_sessions", "sign_in_method")
    op.drop_index("ix_security_trusted_devices_expires", table_name="security_trusted_devices")
    op.drop_index("ix_security_trusted_devices_account_active", table_name="security_trusted_devices")
    op.drop_table("security_trusted_devices")
