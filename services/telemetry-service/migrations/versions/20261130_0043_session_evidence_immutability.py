"""session evidence immutability: append-only evidence, guarded binding intervals and limits, RESTRICT context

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
        THEN
            RAISE EXCEPTION 'a session channel binding identity never changes' USING ERRCODE = '55000';
        END IF;
        IF OLD.released_at IS NOT NULL AND NEW.released_at IS NULL THEN
            RETURN NEW;
        END IF;
        IF (OLD.activated_at IS NOT NULL AND NEW.activated_at IS DISTINCT FROM OLD.activated_at)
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
    CREATE OR REPLACE FUNCTION nexolab_guard_session_limit()
    RETURNS trigger
    LANGUAGE plpgsql
    AS $$
    BEGIN
        IF TG_OP = 'DELETE' THEN
            RAISE EXCEPTION 'session_limits rows cannot be deleted' USING ERRCODE = '55000';
        END IF;
        IF OLD.config_snapshot_id IS NULL
            AND NEW.config_snapshot_id IS NOT NULL
            AND NOT (
                NEW.id IS DISTINCT FROM OLD.id
            OR NEW.session_id IS DISTINCT FROM OLD.session_id
            OR NEW.binding_id IS DISTINCT FROM OLD.binding_id
            OR NEW.supersedes_limit_id IS DISTINCT FROM OLD.supersedes_limit_id
            OR NEW.metric IS DISTINCT FROM OLD.metric
            OR NEW.unit IS DISTINCT FROM OLD.unit
            OR NEW.version IS DISTINCT FROM OLD.version
            OR NEW.lower_limit IS DISTINCT FROM OLD.lower_limit
            OR NEW.upper_limit IS DISTINCT FROM OLD.upper_limit
            OR NEW.hysteresis IS DISTINCT FROM OLD.hysteresis
            OR NEW.duration_seconds IS DISTINCT FROM OLD.duration_seconds
            OR NEW.created_by IS DISTINCT FROM OLD.created_by
            OR NEW.effective_at IS DISTINCT FROM OLD.effective_at
            OR NEW.created_at IS DISTINCT FROM OLD.created_at
                OR NEW.payload::text IS DISTINCT FROM OLD.payload::text
            )
        THEN
            RETURN NEW;
        END IF;
        RAISE EXCEPTION 'session_limits rows are append-only' USING ERRCODE = '55000';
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
    CREATE TRIGGER trg_session_limits_evidence_guard
    BEFORE UPDATE OR DELETE ON session_limits
    FOR EACH ROW
    EXECUTE FUNCTION nexolab_guard_session_limit()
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
    "DROP TRIGGER IF EXISTS trg_session_limits_evidence_guard ON session_limits",
    "DROP TRIGGER IF EXISTS trg_session_channel_bindings_interval_guard ON session_channel_bindings",
    "DROP FUNCTION IF EXISTS nexolab_guard_session_limit()",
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
    CREATE TRIGGER IF NOT EXISTS trg_session_channel_bindings_interval_update
    BEFORE UPDATE ON session_channel_bindings
    WHEN NEW.session_id IS NOT OLD.session_id OR NEW.node_id IS NOT OLD.node_id OR NEW.equipment_id IS NOT OLD.equipment_id OR NEW.channel_id IS NOT OLD.channel_id OR NEW.metric IS NOT OLD.metric OR NEW.unit IS NOT OLD.unit OR NEW.created_at IS NOT OLD.created_at
        OR (
            NOT (OLD.released_at IS NOT NULL AND NEW.released_at IS NULL)
            AND (
                (OLD.activated_at IS NOT NULL AND NEW.activated_at IS NOT OLD.activated_at)
                OR (OLD.released_at IS NOT NULL AND NEW.released_at IS NOT OLD.released_at)
            )
        )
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
    """
    CREATE TRIGGER IF NOT EXISTS trg_session_limits_evidence_update
    BEFORE UPDATE ON session_limits
    WHEN OLD.config_snapshot_id IS NOT NULL OR NEW.config_snapshot_id IS NULL OR NEW.id IS NOT OLD.id OR NEW.session_id IS NOT OLD.session_id OR NEW.binding_id IS NOT OLD.binding_id OR NEW.supersedes_limit_id IS NOT OLD.supersedes_limit_id OR NEW.metric IS NOT OLD.metric OR NEW.unit IS NOT OLD.unit OR NEW.version IS NOT OLD.version OR NEW.lower_limit IS NOT OLD.lower_limit OR NEW.upper_limit IS NOT OLD.upper_limit OR NEW.hysteresis IS NOT OLD.hysteresis OR NEW.duration_seconds IS NOT OLD.duration_seconds OR NEW.created_by IS NOT OLD.created_by OR NEW.effective_at IS NOT OLD.effective_at OR NEW.created_at IS NOT OLD.created_at OR NEW.payload IS NOT OLD.payload
    BEGIN
        SELECT RAISE(ABORT, 'session_limits rows are append-only');
    END
    """,
    """
    CREATE TRIGGER IF NOT EXISTS trg_session_limits_evidence_delete
    BEFORE DELETE ON session_limits
    BEGIN
        SELECT RAISE(ABORT, 'session_limits rows cannot be deleted');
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
    "trg_session_channel_bindings_interval_update",
    "trg_session_channel_bindings_delete",
    "trg_session_limits_evidence_update",
    "trg_session_limits_evidence_delete",
)


def _replace_context_sample_foreign_key(ondelete: str) -> None:
    """Swap the ON DELETE action of the context -> sample key without re-checking every existing row.

    The key keeps the same columns and the same referenced unique key; only the delete action changes. Every
    existing row was already checked by the key being replaced, so it is re-created ``NOT VALID``: PostgreSQL
    enforces it for every new and updated row at once, and skips the full validation scan of
    ``telemetry_session_contexts`` with one probe into ``telemetry_samples`` per row. On the site (about 13 M
    samples) that scan held both tables locked for the whole migration transaction while the Telemetry Service
    was stopped (#2409). ``ALTER TABLE ... VALIDATE CONSTRAINT`` can be run later without blocking reads or writes;
    it only sets the catalog flag.
    """
    if ondelete not in ("RESTRICT", "CASCADE"):
        raise ValueError(f"unsupported ON DELETE action: {ondelete}")
    op.drop_constraint(
        "fk_telemetry_context_event_id",
        "telemetry_session_contexts",
        type_="foreignkey",
    )
    op.execute(
        "ALTER TABLE telemetry_session_contexts ADD CONSTRAINT fk_telemetry_context_event_id "
        "FOREIGN KEY (telemetry_event_id) REFERENCES telemetry_samples (event_id) "
        f"ON DELETE {ondelete} NOT VALID"
    )


def upgrade() -> None:
    dialect = op.get_bind().dialect.name
    if dialect == "postgresql":
        _replace_context_sample_foreign_key("RESTRICT")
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
        _replace_context_sample_foreign_key("CASCADE")
    elif dialect == "sqlite":
        for name in _SQLITE_TRIGGER_NAMES:
            op.execute(f"DROP TRIGGER IF EXISTS {name}")
