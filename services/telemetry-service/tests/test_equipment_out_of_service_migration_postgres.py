from __future__ import annotations

import os
import subprocess
import sys
from datetime import UTC, datetime, timedelta
from pathlib import Path
from uuid import uuid4

import pytest
from sqlalchemy import create_engine, inspect, select, text
from sqlalchemy.engine import make_url
from sqlalchemy.orm import Session

from app.db import Database
from app.refrigeration.models import RefrigerationEquipmentRecord
from app.security.repository import SecurityRepository
from tests.test_refrigeration_controller_binding_api import ORGANIZATION_ID, _equipment

pytestmark = pytest.mark.skipif(
    not os.environ.get("DATABASE_URL", "").startswith("postgresql"),
    reason="PostgreSQL is required for migration rollback validation",
)

SERVICE_ROOT = Path(__file__).resolve().parents[1]
TABLE = "refrigeration_equipment"
OWN = ("equipment-1", "equipment-2")
COLUMN = "out_of_service_until"


def _alembic(database_url: str, *args: str) -> None:
    subprocess.run(
        [sys.executable, "-m", "alembic", *args],
        cwd=SERVICE_ROOT,
        env={**os.environ, "DATABASE_URL": database_url},
        check=True,
        capture_output=True,
        text=True,
    )


def _columns(database_url: str) -> dict[str, dict]:
    engine = create_engine(database_url)
    try:
        return {column["name"]: column for column in inspect(engine).get_columns(TABLE)}
    finally:
        engine.dispose()


def test_out_of_service_migration_is_additive_and_its_rollback_keeps_cabinets() -> None:
    """#2239: 0045 adds one nullable column; rolling it back ends declared windows and keeps the cabinets."""
    source_url = make_url(os.environ["DATABASE_URL"])
    name = f"nexolab_0045_{uuid4().hex[:12]}"
    admin = create_engine(source_url.set(database="postgres"), isolation_level="AUTOCOMMIT")
    with admin.connect() as connection:
        connection.execute(text(f'CREATE DATABASE "{name}"'))
    database_url = source_url.set(database=name).render_as_string(hide_password=False)
    try:
        _alembic(database_url, "upgrade", "head")
        column = _columns(database_url)[COLUMN]
        assert column["nullable"] is True
        database = Database(database_url)
        SecurityRepository(database).provision_organization(
            organization_id=ORGANIZATION_ID, slug=f"m0045-{uuid4().hex[:8]}", name="Migration 0045"
        )
        until = datetime.now(UTC).replace(microsecond=0) + timedelta(hours=2)
        with Session(database.engine) as session, session.begin():
            session.add(_equipment("equipment-1", "Cool jet"))
            session.add(_equipment("equipment-2", "Cool jet 2"))
        with Session(database.engine) as session, session.begin():
            first = session.scalar(
                select(RefrigerationEquipmentRecord).where(RefrigerationEquipmentRecord.id == "equipment-1")
            )
            assert first is not None and first.out_of_service_until is None
            first.out_of_service_until = until
        with Session(database.engine) as session:
            # the migrations seed cabinets of their own; only the two of this test are compared
            stored = dict(
                session.execute(
                    select(
                        RefrigerationEquipmentRecord.id, RefrigerationEquipmentRecord.out_of_service_until
                    ).where(RefrigerationEquipmentRecord.id.in_(OWN))
                ).all()
            )
            assert stored == {"equipment-1": until, "equipment-2": None}
            seeded = session.scalars(
                select(RefrigerationEquipmentRecord.out_of_service_until).where(
                    RefrigerationEquipmentRecord.id.not_in(OWN)
                )
            ).all()
            # every cabinet that existed before the migration reads «not declared»
            assert all(value is None for value in seeded)
        database.engine.dispose()

        _alembic(database_url, "downgrade", "20261201_0044")
        assert COLUMN not in _columns(database_url)
        engine = create_engine(database_url)
        with engine.connect() as connection:
            names = (
                connection.execute(
                    text(f"SELECT name FROM {TABLE} WHERE id IN ('equipment-1', 'equipment-2') ORDER BY id")
                )
                .scalars()
                .all()
            )
        engine.dispose()
        assert names == ["Cool jet", "Cool jet 2"]

        _alembic(database_url, "upgrade", "head")
        engine = create_engine(database_url)
        with engine.connect() as connection:
            values = connection.execute(text(f"SELECT {COLUMN} FROM {TABLE}")).scalars().all()
        engine.dispose()
        # after the round trip no cabinet carries a window: the downgrade ended the declared one
        assert len(values) >= 2
        assert all(value is None for value in values)
    finally:
        with admin.connect() as connection:
            connection.execute(text(f'DROP DATABASE IF EXISTS "{name}" WITH (FORCE)'))
        admin.dispose()
