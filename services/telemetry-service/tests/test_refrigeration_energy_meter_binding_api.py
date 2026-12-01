from __future__ import annotations

from datetime import UTC, datetime
from pathlib import Path
from uuid import uuid4

from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.db import Database, TelemetryLatest
from app.nodes.models import CentralNode
from app.refrigeration.energy_meter_binding import (
    EnergyMeterBindingRepository,
    create_refrigeration_energy_meter_binding_router,
)
from app.refrigeration.equipment_repository import PostgresRefrigerationEquipmentRepository
from app.refrigeration.models import RefrigerationEnergyMeterBinding, RefrigerationEquipmentRecord
from app.security.repository import SecurityRepository
from tests.test_refrigeration_controller_binding_api import ORGANIZATION_ID, _equipment

METER = "SDM120M:commissioning-0ae914347f704234:1"


def _client(tmp_path: Path) -> tuple[TestClient, Database]:
    database = Database(f"sqlite:///{tmp_path / 'energy-meter-binding.db'}")
    database.create_schema()
    security = SecurityRepository(database)
    security.provision_organization(organization_id=ORGANIZATION_ID, slug="default", name="Default organization")
    now = datetime.now(UTC)
    with Session(database.engine) as session:
        with session.begin():
            session.add_all([_equipment("equipment-1", "Cool jet"), _equipment("equipment-2", "Other")])
            session.add_all(
                [_node("edge-01", "active", now), _node("edge-02", "active", now), _node("edge-03", "revoked", now)]
            )
    app = FastAPI()
    app.include_router(
        create_refrigeration_energy_meter_binding_router(
            EnergyMeterBindingRepository(database), security_repository=security
        )
    )
    return TestClient(app), database


def _node(node_id: str, state: str, now: datetime) -> CentralNode:
    return CentralNode(
        id=str(uuid4()), organization_id=ORGANIZATION_ID, node_id=node_id,
        display_name=node_id, state=state, state_reason="test",
        clock_warning_ms=30000, clock_critical_ms=120000, clock_status="ok",
        created_by="test", created_at=now, updated_at=now,
    )


def _observe(database: Database, equipment_id: str = METER, metric: str = "electrical.power.active") -> None:
    now = datetime.now(UTC)
    with Session(database.engine) as session:
        with session.begin():
            session.add(
                TelemetryLatest(
                    sample_id=7,
                    event_id=str(uuid4()),
                    node_id="edge-01",
                    captured_at=now,
                    metric=metric,
                    value=120.0,
                    unit="W",
                    quality="valid",
                    source="sdm120",
                    equipment_id=equipment_id,
                    channel_id="commissioning-0ae914347f704234:1-active-power",
                    alarm=None,
                    raw_value=None,
                    raw_status=None,
                    stale_after_seconds=None,
                    received_at=now,
                )
            )


def _payload() -> dict[str, str]:
    return {"node_id": "edge-01", "meter_equipment_id": METER, "label": "Лічильник 1"}


def test_links_only_a_reporting_meter_and_one_cabinet_per_meter(tmp_path: Path) -> None:
    api, database = _client(tmp_path)
    refused = api.post("/api/v1/equipment/equipment-1/energy-meters", json=_payload())
    assert refused.status_code == 422
    assert refused.json()["detail"]["code"] == "energy_meter_unverified"

    _observe(database)
    linked = api.post("/api/v1/equipment/equipment-1/energy-meters", json=_payload())
    assert linked.status_code == 200
    assert linked.json()["meter_equipment_id"] == METER
    # repeating the same link is idempotent; another cabinet is refused
    assert api.post("/api/v1/equipment/equipment-1/energy-meters", json=_payload()).json()["id"] == linked.json()["id"]
    other = api.post("/api/v1/equipment/equipment-2/energy-meters", json=_payload())
    assert other.status_code == 409

    listed = api.get("/api/v1/equipment/equipment-1/energy-meters").json()["items"]
    assert [item["label"] for item in listed] == ["Лічильник 1"]


def test_unlink_keeps_history_and_frees_the_meter(tmp_path: Path) -> None:
    api, database = _client(tmp_path)
    _observe(database)
    binding_id = api.post("/api/v1/equipment/equipment-1/energy-meters", json=_payload()).json()["id"]
    assert api.delete(f"/api/v1/equipment/equipment-1/energy-meters/{binding_id}").status_code == 204
    assert api.get("/api/v1/equipment/equipment-1/energy-meters").json()["items"] == []
    assert api.delete(f"/api/v1/equipment/equipment-1/energy-meters/{binding_id}").status_code == 404
    with Session(database.engine) as session:
        rows = list(session.scalars(select(RefrigerationEnergyMeterBinding)))
    assert len(rows) == 1 and rows[0].unbound_at is not None
    assert api.post("/api/v1/equipment/equipment-2/energy-meters", json=_payload()).status_code == 200


def test_refuses_non_electrical_or_other_node_sources(tmp_path: Path) -> None:
    api, database = _client(tmp_path)
    _observe(database, metric="temperature.probe")
    assert api.post("/api/v1/equipment/equipment-1/energy-meters", json=_payload()).status_code == 422
    _observe_other = {"node_id": "edge-02", "meter_equipment_id": METER, "label": "x"}
    # the cabinet is on edge-01: a meter from another node is refused
    assert api.post("/api/v1/equipment/equipment-1/energy-meters", json=_observe_other).status_code == 409


def test_refuses_a_meter_on_a_node_outside_the_organization_or_revoked(tmp_path: Path) -> None:
    api, database = _client(tmp_path)
    with Session(database.engine) as session:
        with session.begin():
            cabinet = session.scalar(
                select(RefrigerationEquipmentRecord).where(RefrigerationEquipmentRecord.id == "equipment-1")
            )
            cabinet.node_id = None
    for sample_id, node_id in ((101, "edge-99"), (102, "edge-03")):
        _observe_on(database, node_id, sample_id)
        refused = api.post(
            "/api/v1/equipment/equipment-1/energy-meters",
            json={"node_id": node_id, "meter_equipment_id": METER, "label": "x"},
        )
        assert refused.status_code == 409, refused.text


def test_deleting_a_cabinet_releases_its_meters_and_keeps_history(tmp_path: Path) -> None:
    api, database = _client(tmp_path)
    _observe(database)
    assert api.post("/api/v1/equipment/equipment-1/energy-meters", json=_payload()).status_code == 200
    repository = PostgresRefrigerationEquipmentRepository(database)
    repository.soft_delete("equipment-1", expected_version=1, actor_id="tester", organization_id=ORGANIZATION_ID)
    with Session(database.engine) as session:
        rows = list(session.scalars(select(RefrigerationEnergyMeterBinding)))
    assert len(rows) == 1 and rows[0].unbound_at is not None and rows[0].unbound_by == "tester"
    assert api.post("/api/v1/equipment/equipment-2/energy-meters", json=_payload()).status_code == 200


def _observe_on(database: Database, node_id: str, sample_id: int) -> None:
    now = datetime.now(UTC)
    with Session(database.engine) as session:
        with session.begin():
            session.add(
                TelemetryLatest(
                    sample_id=sample_id,
                    event_id=str(uuid4()),
                    node_id=node_id,
                    captured_at=now,
                    metric="electrical.power.active",
                    value=1.0,
                    unit="W",
                    quality="valid",
                    source="sdm120",
                    equipment_id=METER,
                    channel_id=f"{node_id}-active-power",
                    alarm=None,
                    raw_value=None,
                    raw_status=None,
                    stale_after_seconds=None,
                    received_at=now,
                )
            )


def test_a_cabinet_with_a_linked_meter_cannot_move_to_another_node(tmp_path: Path) -> None:
    import pytest

    from app.refrigeration.equipment_repository import EquipmentBindingConflictError
    from app.refrigeration.schemas import RefrigerationEquipmentUpdate

    api, database = _client(tmp_path)
    _observe(database)
    assert api.post("/api/v1/equipment/equipment-1/energy-meters", json=_payload()).status_code == 200
    update = RefrigerationEquipmentUpdate(
        code="Cool jet",
        name="Cool jet",
        location="Lab",
        node_id="edge-02",
        manufacturer="Test",
        model="Test",
        serial_number="Cool jet",
        temperature_class="test",
    )
    repository = PostgresRefrigerationEquipmentRepository(database)
    with pytest.raises(EquipmentBindingConflictError, match="unlink energy meters"):
        repository.update(
            "equipment-1", update, expected_version=1, actor_id="tester", organization_id=ORGANIZATION_ID
        )


def test_retiring_a_cabinet_releases_its_meters(tmp_path: Path) -> None:
    from app.refrigeration.schemas import RefrigerationEquipmentUpdate

    api, database = _client(tmp_path)
    _observe(database)
    assert api.post("/api/v1/equipment/equipment-1/energy-meters", json=_payload()).status_code == 200
    retire = RefrigerationEquipmentUpdate(
        code="Cool jet",
        name="Cool jet",
        location="Lab",
        node_id="edge-01",
        manufacturer="Test",
        model="Test",
        serial_number="Cool jet",
        temperature_class="test",
        lifecycle_status="retired",
    )
    PostgresRefrigerationEquipmentRepository(database).update(
        "equipment-1", retire, expected_version=1, actor_id="tester", organization_id=ORGANIZATION_ID
    )
    with Session(database.engine) as session:
        rows = list(session.scalars(select(RefrigerationEnergyMeterBinding)))
    assert len(rows) == 1 and rows[0].unbound_at is not None
    assert api.post("/api/v1/equipment/equipment-2/energy-meters", json=_payload()).status_code == 200
