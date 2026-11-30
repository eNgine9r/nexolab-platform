"""session evidence immutability: append-only evidence tables, binding intervals, RESTRICT sample context

Revision ID: 20261130_0043
Revises: 20261125_0042
Create Date: 2026-11-30 18:00:00

#1937 (ISO/IEC 17025 7.11). Production deployment of this migration is gated by DR #1428.
"""
from __future__ import annotations

from alembic import op


revision = "20261130_0043"
down_revision = "20261125_0042"
branch_labels = None
depends_on = None

_BINDING_IDENTITY = ["session_id", "node_id", "equipment_id", "channel_id", "metric"]

# The SQL is frozen here (a migration must not change when application code changes later); it matches
# app/sessions/evidence_immutability.py at the time of this revision.
_POSTGRES_FUNCTIONS = (
    """
    CREATE OR REPLACE FUNCTION nexolab_reject_evidence_mutation()
    RETURNS trigger
    LANGUAGE plpgsql
    AS $$
    BEGIN
        RAISE EXCEPTION '% is session evidence and append-only', TG_TABLE_NAME
            USING ERRCODE = '55000';
    END;
    $$
    """,
    """
    CREATE OR REPLACE FUNCTION nexolab_guard_session_binding()
    RETURNS trigger
    LANGUAGE plpgsql
    AS $$
    BEGIN
        IF TG_OP = 'DELETE' THEN
            RAISE EXCEPTION 'session_channel_bindings rows cannot be deleted' USING ERRCODE = '55000';
        END IF;
        IF NEW.session_id IS DISTINCT FROM OLD.session_id
            OR NEW.node_id IS DISTINCT FROM OLD.node_id
            OR NEW.equipment_id IS DISTINCT FROM OLD.equipment_id
            OR NEW.channel_id IS DISTINCT FROM OLD.channel_id
            OR NEW.metric IS DISTINCT FROM OLD.metric
            OR NEW.unit IS DISTINCT FROM OLD.unit
            OR NEW.created_at IS DISTINCT FROM OLD.created_at
            OR (OLD.activated_at IS NOT NULL AND NEW.activated_at IS DISTINCT FROM OLD.activated_at)
            OR (OLD.released_at IS NOT NULL AND NEW.released_at IS DISTINCT FROM OLD.released_at)
        THEN
            RAISE EXCEPTION 'a session channel binding interval is set once and never rewritten'
                USING ERRCODE = '55000';
        END IF;
        RETURN NEW;
    END;
    $$
    """,
    """
    CREATE OR REPLACE FUNCTION nexolab_guard_session_sample()
    RETURNS trigger
    LANGUAGE plpgsql
    AS $$
    BEGIN
        IF EXISTS (
            SELECT 1 FROM telemetry_session_contexts
            WHERE telemetry_event_id = OLD.event_id
        ) THEN
            RAISE EXCEPTION 'telemetry sample % is session evidence', OLD.event_id
                USING ERRCODE = '55000';
        END IF;
        IF TG_OP = 'DELETE' THEN
            RETURN OLD;
        END IF;
        RETURN NEW;
    END;
    $$
    """,
)

_POSTGRES_TRIGGERS = (
    """
    CREATE TRIGGER trg_telemetry_session_contexts_evidence_append_only
    BEFORE UPDATE OR DELETE ON telemetry_session_contexts
    FOR EACH ROW
    EXECUTE FUNCTION nexolab_reject_evidence_mutation()
    """,
    """
    CREATE TRIGGER trg_session_config_snapshots_evidence_append_only
    BEFORE UPDATE OR DELETE ON session_config_snapshots
    FOR EACH ROW
    EXECUTE FUNCTION nexolab_reject_evidence_mutation()
    """,
    """
    CREATE TRIGGER trg_session_limits_evidence_append_only
    BEFORE UPDATE OR DELETE ON session_limits
    FOR EACH ROW
    EXECUTE FUNCTION nexolab_reject_evidence_mutation()
    """,
    """
    CREATE TRIGGER trg_session_channel_bindings_interval_guard
    BEFORE UPDATE OR DELETE ON session_channel_bindings
    FOR EACH ROW
    EXECUTE FUNCTION nexolab_guard_session_binding()
    """,
    """
    CREATE TRIGGER trg_telemetry_samples_session_evidence_guard
    BEFORE UPDATE OR DELETE ON telemetry_samples
    FOR EACH ROW
    EXECUTE FUNCTION nexolab_guard_session_sample()
    """,
)

_POSTGRES_DROPS = (
    "DROP TRIGGER IF EXISTS trg_telemetry_session_contexts_evidence_append_only ON telemetry_session_contexts",
    "DROP TRIGGER IF EXISTS trg_session_config_snapshots_evidence_append_only ON session_config_snapshots",
    "DROP TRIGGER IF EXISTS trg_session_limits_evidence_append_only ON session_limits",
    "DROP TRIGGER IF EXISTS trg_session_channel_bindings_interval_guard ON session_channel_bindings",
    "DROP TRIGGER IF EXISTS trg_telemetry_samples_session_evidence_guard ON telemetry_samples",
    "DROP FUNCTION IF EXISTS nexolab_guard_session_sample()",
    "DROP FUNCTION IF EXISTS nexolab_guard_session_binding()",
    "DROP FUNCTION IF EXISTS nexolab_reject_evidence_mutation()",
)

_SQLITE_TRIGGERS = (
    """
    CREATE TRIGGER IF NOT EXISTS trg_telemetry_session_contexts_evidence_update
    BEFORE UPDATE ON telemetry_session_contexts
    BEGIN
        SELECT RAISE(ABORT, 'telemetry_session_contexts is session evidence and append-only');
    END
    """,
    """
    CREATE TRIGGER IF NOT EXISTS trg_telemetry_session_contexts_evidence_delete
    BEFORE DELETE ON telemetry_session_contexts
    BEGIN
        SELECT RAISE(ABORT, 'telemetry_session_contexts is session evidence and append-only');
    END
    """,
    """
    CREATE TRIGGER IF NOT EXISTS trg_telemetry_samples_session_evidence_update
    BEFORE UPDATE ON telemetry_samples
    WHEN EXISTS (SELECT 1 FROM telemetry_session_contexts WHERE telemetry_event_id = OLD.event_id)
    BEGIN
        SELECT RAISE(ABORT, 'telemetry sample is session evidence');
    END
    """,
    """
    CREATE TRIGGER IF NOT EXISTS trg_telemetry_samples_session_evidence_delete
    BEFORE DELETE ON telemetry_samples
    WHEN EXISTS (SELECT 1 FROM telemetry_session_contexts WHERE telemetry_event_id = OLD.event_id)
    BEGIN
        SELECT RAISE(ABORT, 'telemetry sample is session evidence');
    END
    """,
    """
    CREATE TRIGGER IF NOT EXISTS trg_session_config_snapshots_evidence_update
    BEFORE UPDATE ON session_config_snapshots
    BEGIN
        SELECT RAISE(ABORT, 'session_config_snapshots is session evidence and append-only');
    END
    """,
    """
    CREATE TRIGGER IF NOT EXISTS trg_session_config_snapshots_evidence_delete
    BEFORE DELETE ON session_config_snapshots
    BEGIN
        SELECT RAISE(ABORT, 'session_config_snapshots is session evidence and append-only');
    END
    """,
    """
    CREATE TRIGGER IF NOT EXISTS trg_session_limits_evidence_update
    BEFORE UPDATE ON session_limits
    BEGIN
        SELECT RAISE(ABORT, 'session_limits is session evidence and append-only');
    END
    """,
    """
    CREATE TRIGGER IF NOT EXISTS trg_session_limits_evidence_delete
    BEFORE DELETE ON session_limits
    BEGIN
        SELECT RAISE(ABORT, 'session_limits is session evidence and append-only');
    END
    """,
    """
    CREATE TRIGGER IF NOT EXISTS trg_session_channel_bindings_interval_update
    BEFORE UPDATE ON session_channel_bindings
    WHEN NEW.session_id IS NOT OLD.session_id OR NEW.node_id IS NOT OLD.node_id OR NEW.equipment_id IS NOT OLD.equipment_id OR NEW.channel_id IS NOT OLD.channel_id OR NEW.metric IS NOT OLD.metric OR NEW.unit IS NOT OLD.unit OR NEW.created_at IS NOT OLD.created_at
        OR (OLD.activated_at IS NOT NULL AND NEW.activated_at IS NOT OLD.activated_at)
        OR (OLD.released_at IS NOT NULL AND NEW.released_at IS NOT OLD.released_at)
    BEGIN
        SELECT RAISE(ABORT, 'a session channel binding interval is set once and never rewritten');
    END
    """,
    """
    CREATE TRIGGER IF NOT EXISTS trg_session_channel_bindings_delete
    BEFORE DELETE ON session_channel_bindings
    BEGIN
        SELECT RAISE(ABORT, 'session_channel_bindings rows cannot be deleted');
    END
    """,
)

_SQLITE_TRIGGER_NAMES = (
    "trg_telemetry_session_contexts_evidence_update",
    "trg_telemetry_session_contexts_evidence_delete",
    "trg_telemetry_samples_session_evidence_update",
    "trg_telemetry_samples_session_evidence_delete",
    "trg_session_config_snapshots_evidence_update",
    "trg_session_config_snapshots_evidence_delete",
    "trg_session_limits_evidence_update",
    "trg_session_limits_evidence_delete",
    "trg_session_channel_bindings_interval_update",
    "trg_session_channel_bindings_delete",
)


def upgrade() -> None:
    dialect = op.get_bind().dialect.name
    # one row per activation interval: only one open row per channel identity
    with op.batch_alter_table("session_channel_bindings") as batch:
        batch.drop_constraint("uq_session_channel_binding_identity", type_="unique")
    op.create_index(
        "uq_session_channel_binding_open_identity",
        "session_channel_bindings",
        _BINDING_IDENTITY,
        unique=True,
        postgresql_where="released_at IS NULL",
        sqlite_where="released_at IS NULL",
    )
    if dialect == "postgresql":
        op.drop_constraint(
            "fk_telemetry_context_event_id",
            "telemetry_session_contexts",
            type_="foreignkey",
        )
        op.create_foreign_key(
            "fk_telemetry_context_event_id",
            "telemetry_session_contexts",
            "telemetry_samples",
            ["telemetry_event_id"],
            ["event_id"],
            ondelete="RESTRICT",
        )
        for statement in (*_POSTGRES_FUNCTIONS, *_POSTGRES_TRIGGERS):
            op.execute(statement)
    elif dialect == "sqlite":
        for statement in _SQLITE_TRIGGERS:
            op.execute(statement)


def downgrade() -> None:
    dialect = op.get_bind().dialect.name
    if dialect == "postgresql":
        for statement in _POSTGRES_DROPS:
            op.execute(statement)
        op.drop_constraint(
            "fk_telemetry_context_event_id",
            "telemetry_session_contexts",
            type_="foreignkey",
        )
        op.create_foreign_key(
            "fk_telemetry_context_event_id",
            "telemetry_session_contexts",
            "telemetry_samples",
            ["telemetry_event_id"],
            ["event_id"],
            ondelete="CASCADE",
        )
    elif dialect == "sqlite":
        for name in _SQLITE_TRIGGER_NAMES:
            op.execute(f"DROP TRIGGER IF EXISTS {name}")
    op.drop_index("uq_session_channel_binding_open_identity", table_name="session_channel_bindings")
    # a downgrade cannot restore the old identity constraint if a channel was re-added as a new interval row
    with op.batch_alter_table("session_channel_bindings") as batch:
        batch.create_unique_constraint("uq_session_channel_binding_identity", _BINDING_IDENTITY)
