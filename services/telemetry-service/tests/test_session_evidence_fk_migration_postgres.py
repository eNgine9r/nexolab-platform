from __future__ import annotations

import os
import subprocess
import sys
from pathlib import Path
from uuid import uuid4

import pytest
from sqlalchemy import create_engine, text
from sqlalchemy.engine import make_url

pytestmark = pytest.mark.skipif(
    not os.environ.get("DATABASE_URL", "").startswith("postgresql"),
    reason="PostgreSQL is required for migration validation",
)

SERVICE_ROOT = Path(__file__).resolve().parents[1]
KEY = "fk_telemetry_context_event_id"


def _alembic(database_url: str, *args: str) -> None:
    subprocess.run(
        [sys.executable, "-m", "alembic", *args],
        cwd=SERVICE_ROOT,
        env={**os.environ, "DATABASE_URL": database_url},
        check=True,
        capture_output=True,
        text=True,
    )


def _key(database_url: str) -> tuple[str, bool, int]:
    """(ON DELETE action, validated, number of enforcement triggers) of the context -> sample key."""
    engine = create_engine(database_url)
    try:
        with engine.connect() as connection:
            action, validated, oid = connection.execute(
                text("SELECT confdeltype, convalidated, oid FROM pg_constraint WHERE conname = :name"),
                {"name": KEY},
            ).one()
            triggers = connection.execute(
                text("SELECT count(*) FROM pg_trigger WHERE tgconstraint = :oid"), {"oid": oid}
            ).scalar_one()
        return str(action), bool(validated), int(triggers)
    finally:
        engine.dispose()


def test_0043_swaps_the_delete_action_without_a_full_validation_scan() -> None:
    """#2409: the key is re-created NOT VALID (no scan of the history), stays enforced, and switches both ways."""
    source_url = make_url(os.environ["DATABASE_URL"])
    name = f"nexolab_0043_{uuid4().hex[:12]}"
    admin = create_engine(source_url.set(database="postgres"), isolation_level="AUTOCOMMIT")
    with admin.connect() as connection:
        connection.execute(text(f'CREATE DATABASE "{name}"'))
    database_url = source_url.set(database=name).render_as_string(hide_password=False)
    try:
        _alembic(database_url, "upgrade", "20261125_0042")
        action, validated, triggers = _key(database_url)
        assert (action, validated) == ("c", True)  # the deployed key: ON DELETE CASCADE, validated
        assert triggers >= 4

        _alembic(database_url, "upgrade", "20261130_0043")
        action, validated, triggers = _key(database_url)
        assert action == "r"  # ON DELETE RESTRICT
        assert validated is False  # created NOT VALID: no full scan inside the release window
        assert triggers >= 4  # enforced for every new and updated row

        _alembic(database_url, "downgrade", "20261125_0042")
        action, validated, triggers = _key(database_url)
        assert (action, validated) == ("c", False)
        assert triggers >= 4

        _alembic(database_url, "upgrade", "head")
        assert _key(database_url)[0] == "r"
        # the later, non-blocking validation sets the flag
        engine = create_engine(database_url)
        try:
            with engine.begin() as connection:
                connection.execute(text(f"ALTER TABLE telemetry_session_contexts VALIDATE CONSTRAINT {KEY}"))
        finally:
            engine.dispose()
        assert _key(database_url)[:2] == ("r", True)
    finally:
        with admin.connect() as connection:
            connection.execute(text(f'DROP DATABASE IF EXISTS "{name}" WITH (FORCE)'))
        admin.dispose()
