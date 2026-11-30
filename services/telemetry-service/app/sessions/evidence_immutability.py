"""Database-level immutability of session evidence (#1937, ISO/IEC 17025 7.11).

Session events and the audit log were already append-only. The evidence they refer to was not: attribution
contexts, configuration snapshots, limits and channel bindings could be updated or deleted, and deleting a
telemetry sample cascaded to its session context. These statements make the database itself refuse it:

- ``telemetry_session_contexts``, ``session_config_snapshots`` and ``session_limits`` are append-only;
- ``session_channel_bindings`` cannot be deleted; an update may only set ``activated_at`` or ``released_at`` once
  (an interval is opened and closed, never rewritten) and never changes the channel identity or unit;
- a ``telemetry_samples`` row attributed to a session cannot be updated or deleted (retention and raw-payload
  redaction already skip such rows).

The same SQL is used by the Alembic migration (PostgreSQL production) and by ``create_all`` (SQLite tests).
"""

from __future__ import annotations

from sqlalchemy import DDL, event

APPEND_ONLY_TABLES = (
    "telemetry_session_contexts",
    "session_config_snapshots",
    "session_limits",
)

BINDING_IDENTITY_COLUMNS = (
    "session_id",
    "node_id",
    "equipment_id",
    "channel_id",
    "metric",
    "unit",
    "created_at",
)

POSTGRES_FUNCTIONS = (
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


def postgres_trigger_statements() -> list[str]:
    statements = [
        f"""
        CREATE TRIGGER trg_{table}_evidence_append_only
        BEFORE UPDATE OR DELETE ON {table}
        FOR EACH ROW
        EXECUTE FUNCTION nexolab_reject_evidence_mutation()
        """
        for table in APPEND_ONLY_TABLES
    ]
    statements.append(
        """
        CREATE TRIGGER trg_session_channel_bindings_interval_guard
        BEFORE UPDATE OR DELETE ON session_channel_bindings
        FOR EACH ROW
        EXECUTE FUNCTION nexolab_guard_session_binding()
        """
    )
    statements.append(
        """
        CREATE TRIGGER trg_telemetry_samples_session_evidence_guard
        BEFORE UPDATE OR DELETE ON telemetry_samples
        FOR EACH ROW
        EXECUTE FUNCTION nexolab_guard_session_sample()
        """
    )
    return statements


def postgres_drop_statements() -> list[str]:
    statements = [
        f"DROP TRIGGER IF EXISTS trg_{table}_evidence_append_only ON {table}" for table in APPEND_ONLY_TABLES
    ]
    statements += [
        "DROP TRIGGER IF EXISTS trg_session_channel_bindings_interval_guard ON session_channel_bindings",
        "DROP TRIGGER IF EXISTS trg_telemetry_samples_session_evidence_guard ON telemetry_samples",
        "DROP FUNCTION IF EXISTS nexolab_guard_session_sample()",
        "DROP FUNCTION IF EXISTS nexolab_guard_session_binding()",
        "DROP FUNCTION IF EXISTS nexolab_reject_evidence_mutation()",
    ]
    return statements


def sqlite_trigger_statements() -> dict[str, list[str]]:
    """Statements per table (each must run after that table exists)."""
    by_table: dict[str, list[str]] = {}
    for table in APPEND_ONLY_TABLES:
        by_table[table] = [
            f"""
            CREATE TRIGGER IF NOT EXISTS trg_{table}_evidence_update
            BEFORE UPDATE ON {table}
            BEGIN
                SELECT RAISE(ABORT, '{table} is session evidence and append-only');
            END
            """,
            f"""
            CREATE TRIGGER IF NOT EXISTS trg_{table}_evidence_delete
            BEFORE DELETE ON {table}
            BEGIN
                SELECT RAISE(ABORT, '{table} is session evidence and append-only');
            END
            """,
        ]
    identity_changed = " OR ".join(f"NEW.{column} IS NOT OLD.{column}" for column in BINDING_IDENTITY_COLUMNS)
    by_table["session_channel_bindings"] = [
        f"""
        CREATE TRIGGER IF NOT EXISTS trg_session_channel_bindings_interval_update
        BEFORE UPDATE ON session_channel_bindings
        WHEN {identity_changed}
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
    ]
    # telemetry_samples is created before the context table; the sample guard runs when contexts are created
    by_table["telemetry_session_contexts"] += [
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
    ]
    return by_table


_registered = False


def register_session_evidence_immutability() -> None:
    """SQLite triggers for databases created with ``create_all`` (PostgreSQL uses the migration)."""
    global _registered
    if _registered:
        return
    from app.db import Base

    statements = sqlite_trigger_statements()
    for table_name, ddl_statements in statements.items():
        table = Base.metadata.tables.get(table_name)
        if table is None:
            continue
        for statement in ddl_statements:
            event.listen(table, "after_create", DDL(statement).execute_if(dialect="sqlite"))
    _registered = True
