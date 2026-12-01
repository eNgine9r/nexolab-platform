from __future__ import annotations

import os
import subprocess
import sys
from datetime import UTC, datetime
from pathlib import Path
from uuid import uuid4

import pytest
from sqlalchemy import create_engine, inspect, select, text
from sqlalchemy.engine import make_url
from sqlalchemy.orm import Session

from app.db import Database
from app.refrigeration.models import RefrigerationEnergyMeterBinding, RefrigerationEquipmentRecord
from app.security.repository import SecurityRepository
from tests.test_refrigeration_controller_binding_api import ORGANIZATION_ID, _equipment

pytestmark = pytest.mark.skipif(
    not os.environ.get("DATABASE_URL", "").startswith("postgresql"),
    reason="PostgreSQL is required for migration rollback validation",
)

SERVICE_ROOT = Path(__file__).resolve().parents[1]
TABLE = "refrigeration_energy_meter_bindings"


def _alembic(database_url: str, *args: str) -> None:
    subprocess.run(
        [sys.executable, "-m", "alembic", *args],
        cwd=SERVICE_ROOT,
        env={**os.environ, "DATABASE_URL": database_url},
        check=True,
        capture_output=True,
        text=True,
    )


def test_energy_meter_link_migration_upgrades_downgrades_and_keeps_existing_data() -> None:
    """#2004: migration 0044 is additive; rolling it back removes only the new table and keeps cabinets."""
    source_url = make_url(os.environ["DATABASE_URL"])
    name = f"nexolab_0044_{uuid4().hex[:12]}"
    admin = create_engine(source_url.set(database="postgres"), isolation_level="AUTOCOMMIT")
    with admin.connect() as connection:
        connection.execute(text(f'CREATE DATABASE "{name}"'))
    database_url = source_url.set(database=name).render_as_string(hide_password=False)
    try:
        _alembic(database_url, "upgrade", "head")
        database = Database(database_url)
        SecurityRepository(database).provision_organization(
            organization_id=ORGANIZATION_ID, slug=f"m0044-{uuid4().hex[:8]}", name="Migration 0044"
        )
        now = datetime.now(UTC)
        with Session(database.engine) as session, session.begin():
            session.add(_equipment("equipment-1", "Cool jet"))
            session.flush()
            session.add(
                RefrigerationEnergyMeterBinding(
                    id=str(uuid4()),
                    organization_id=ORGANIZATION_ID,
                    equipment_id="equipment-1",
                    node_id="edge-01",
                    meter_equipment_id="SDM120M:commissioning-0ae914347f704234:1",
                    label="Лічильник",
                    bound_by="test",
                    bound_at=now,
                    unbound_by=None,
                    unbound_at=None,
                )
            )
        database.engine.dispose()

        # a downgrade never discards operator data: refused while links exist ...
        refused = subprocess.run(
            [sys.executable, "-m", "alembic", "downgrade", "20261130_0043"],
            cwd=SERVICE_ROOT,
            env={**os.environ, "DATABASE_URL": database_url},
            capture_output=True,
            text=True,
        )
        assert refused.returncode != 0
        assert "Export and clear energy meter links" in refused.stderr + refused.stdout
        # ... and possible after the approved export-and-clear step of the rollback plan
        engine = create_engine(database_url)
        with engine.begin() as connection:
            exported = connection.execute(text(f"SELECT meter_equipment_id FROM {TABLE}")).scalars().all()
            assert exported == ["SDM120M:commissioning-0ae914347f704234:1"]
            connection.execute(text(f"DELETE FROM {TABLE}"))
        engine.dispose()

        _alembic(database_url, "downgrade", "20261130_0043")
        engine = create_engine(database_url)
        assert TABLE not in inspect(engine).get_table_names()
        with Session(engine) as session:
            assert session.scalar(
                select(RefrigerationEquipmentRecord.name).where(RefrigerationEquipmentRecord.id == "equipment-1")
            ) == "Cool jet"
        engine.dispose()

        # the rollback path to the deployed backend (#2004): down to its head 0039, existing cabinets intact
        _alembic(database_url, "downgrade", "20261116_0039")
        engine = create_engine(database_url)
        tables = set(inspect(engine).get_table_names())
        assert not {"telemetry_committed_receipts", "commissioned_channel_names", TABLE} & tables
        with Session(engine) as session:
            assert session.scalar(
                select(RefrigerationEquipmentRecord.name).where(RefrigerationEquipmentRecord.id == "equipment-1")
            ) == "Cool jet"
        engine.dispose()

        _alembic(database_url, "upgrade", "head")
        engine = create_engine(database_url)
        assert TABLE in inspect(engine).get_table_names()
        with Session(engine) as session:
            assert session.scalar(select(text("count(*)")).select_from(text(TABLE))) == 0
            assert session.scalar(
                select(RefrigerationEquipmentRecord.name).where(RefrigerationEquipmentRecord.id == "equipment-1")
            ) == "Cool jet"
        engine.dispose()
    finally:
        with admin.connect() as connection:
            connection.execute(text(f'DROP DATABASE IF EXISTS "{name}" WITH (FORCE)'))
        admin.dispose()
