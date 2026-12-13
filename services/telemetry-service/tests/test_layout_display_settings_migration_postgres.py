from __future__ import annotations

import os
import subprocess
import sys
from pathlib import Path
from uuid import uuid4

import pytest
from sqlalchemy import create_engine, inspect, text
from sqlalchemy.engine import make_url
from sqlalchemy.orm import Session

from app.db import Database
from app.refrigeration.repository import PostgresRefrigerationLayoutRepository
from app.refrigeration.schemas import display_settings_response
from app.security.repository import SecurityRepository
from tests.test_refrigeration_controller_binding_api import ORGANIZATION_ID, _equipment

pytestmark = pytest.mark.skipif(
    not os.environ.get("DATABASE_URL", "").startswith("postgresql"),
    reason="PostgreSQL is required for migration rollback validation",
)

SERVICE_ROOT = Path(__file__).resolve().parents[1]
TABLES = ("refrigeration_layout_drafts", "refrigeration_layout_revisions")
COLUMN = "display_settings"


def _alembic(database_url: str, *args: str) -> None:
    subprocess.run(
        [sys.executable, "-m", "alembic", *args],
        cwd=SERVICE_ROOT,
        env={**os.environ, "DATABASE_URL": database_url},
        check=True,
        capture_output=True,
        text=True,
    )


def _columns(database_url: str, table: str) -> dict[str, dict]:
    engine = create_engine(database_url)
    try:
        return {column["name"]: column for column in inspect(engine).get_columns(table)}
    finally:
        engine.dispose()


def test_marker_display_migration_is_additive_and_its_rollback_keeps_the_scheme() -> None:
    """#2274: 0046 adds two nullable columns; rolling back drops only the size, never placements or history."""
    source_url = make_url(os.environ["DATABASE_URL"])
    name = f"nexolab_0046_{uuid4().hex[:12]}"
    admin = create_engine(source_url.set(database="postgres"), isolation_level="AUTOCOMMIT")
    with admin.connect() as connection:
        connection.execute(text(f'CREATE DATABASE "{name}"'))
    database_url = source_url.set(database=name).render_as_string(hide_password=False)
    try:
        _alembic(database_url, "upgrade", "head")
        for table in TABLES:
            assert _columns(database_url, table)[COLUMN]["nullable"] is True
        database = Database(database_url)
        SecurityRepository(database).provision_organization(
            organization_id=ORGANIZATION_ID, slug=f"m0046-{uuid4().hex[:8]}", name="Migration 0046"
        )
        with Session(database.engine) as session, session.begin():
            session.add(_equipment("equipment-1", "Cool jet"))
        store = PostgresRefrigerationLayoutRepository(database)
        draft = store.get_or_create_draft("equipment-1", organization_id=ORGANIZATION_ID)
        saved = store.save_draft(
            equipment_id="equipment-1",
            expected_version=draft.version,
            image_id=None,
            placements=[{"sensor_id": "sensor-1", "x": 0.2, "y": 0.3}],
            display={"marker_mode": "compact", "marker_size_percent": 75, "marker_size_overrides": {}},
            organization_id=ORGANIZATION_ID,
        )
        assert store.get_draft("equipment-1", organization_id=ORGANIZATION_ID).display_settings == (
            saved.display_settings
        )
        database.engine.dispose()

        _alembic(database_url, "downgrade", "20261210_0045")
        for table in TABLES:
            assert COLUMN not in _columns(database_url, table)
        engine = create_engine(database_url)
        with engine.connect() as connection:
            placements = connection.execute(
                text("SELECT placements FROM refrigeration_layout_drafts WHERE equipment_id = 'equipment-1'")
            ).scalar_one()
        engine.dispose()
        assert placements == [{"sensor_id": "sensor-1", "x": 0.2, "y": 0.3}]

        _alembic(database_url, "upgrade", "head")
        database = Database(database_url)
        store = PostgresRefrigerationLayoutRepository(database)
        restored = store.get_draft("equipment-1", organization_id=ORGANIZATION_ID)
        # after the round trip the scheme reads the default size again; its markers are where they were
        assert restored.display_settings is None
        assert display_settings_response(restored.display_settings).marker_size_percent == 100
        assert restored.placements == [{"sensor_id": "sensor-1", "x": 0.2, "y": 0.3}]
        database.engine.dispose()
    finally:
        with admin.connect() as connection:
            connection.execute(text(f'DROP DATABASE IF EXISTS "{name}" WITH (FORCE)'))
        admin.dispose()
