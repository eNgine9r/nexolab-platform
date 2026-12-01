from __future__ import annotations

from pathlib import Path

from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.climate_catalog.repository import PostgresClimateCatalogRepository
from app.db import Database
from app.model_registry import register_models
from app.refrigeration.equipment_api import create_refrigeration_equipment_router
from app.refrigeration.equipment_repository import PostgresRefrigerationEquipmentRepository
from app.refrigeration.repository import PostgresRefrigerationLayoutRepository
from app.refrigeration.sensor_configuration_api import create_sensor_configuration_router
from app.refrigeration.sensor_configuration_repository import PostgresSensorConfigurationRepository
from app.refrigeration.storage import InMemoryObjectStorage
from app.security.repository import SecurityRepository


ORGANIZATION_ID = "00000000-0000-0000-0000-000000000001"


def build_client(tmp_path: Path) -> TestClient:
    register_models()
    database = Database(f"sqlite:///{tmp_path / 'climate-sensor-configuration.db'}")
    database.create_schema()
    security = SecurityRepository(database)
    security.provision_organization(
        organization_id=ORGANIZATION_ID,
        slug="default",
        name="Default organization",
    )
    catalog = PostgresClimateCatalogRepository(
        database,
        security_repository=security,
    )
    seeded = catalog.seed_default_catalog(organization_id=ORGANIZATION_ID)
    assert seeded.changed is True

    equipment = PostgresRefrigerationEquipmentRepository(database)
    layouts = PostgresRefrigerationLayoutRepository(database)
    sensor_configuration = PostgresSensorConfigurationRepository(
        database,
        climate_catalog_repository=catalog,
    )
    app = FastAPI()
    app.include_router(
        create_refrigeration_equipment_router(
            equipment,
            security_repository=security,
        )
    )
    app.include_router(
        create_sensor_configuration_router(
            sensor_configuration,
            layouts,
            InMemoryObjectStorage(),
            signed_url_seconds=300,
            security_repository=security,
        )
    )
    app.state.test_engine = database.engine
    return TestClient(app)


def equipment_payload(chamber_id: str = "KK1") -> dict[str, object]:
    return {
        "code": f"CS-{chamber_id}-CATALOG-01",
        "name": f"Вітрина {chamber_id}",
        "location": f"Лабораторія 1 · {chamber_id}",
        "laboratory": "Лабораторія 1",
        "zone": chamber_id,
        "climate_chamber_id": chamber_id,
        "equipment_type": "Холодильна вітрина",
        "manufacturer": "NEXOLAB",
        "model": f"NX-{chamber_id}",
        "serial_number": f"NX-{chamber_id}-0001",
        "temperature_class": "3M1 (0…+5 °C)",
        "installed_at": "2026-07-30",
        "serviced_at": None,
        "lifecycle_status": "active",
        "total_sensors": 48,
    }


def configuration(channel_id: str) -> dict[str, object]:
    return {
        "expected_draft_version": 1,
        "bindings": [
            {
                "slot_key": "front-01",
                "channel_id": channel_id,
                "label": "T01",
                "side": "front",
                "shelf": 1,
                "position": 1,
                "x": 0.2,
                "y": 0.3,
            }
        ],
    }


def test_catalog_channels_exist_without_telemetry_and_any_location_can_be_bound(
    tmp_path: Path,
) -> None:
    api = build_client(tmp_path)

    kk1_channels = api.get(
        "/api/v1/equipment/options/climate-chambers/KK1/channels"
    )
    kk2_channels = api.get(
        "/api/v1/equipment/options/climate-chambers/KK2/channels"
    )
    assert kk1_channels.status_code == 200
    assert kk2_channels.status_code == 200
    assert kk1_channels.json()["node_id"] == "edge-01"
    assert kk2_channels.json()["node_id"] == "edge-01"
    assert len(kk1_channels.json()["items"]) == 78
    assert len(kk2_channels.json()["items"]) == 114
    assert kk1_channels.json()["items"][0]["channel_id"] == "126-01"
    assert kk1_channels.json()["items"][-1]["channel_id"] == "138-06"
    assert kk2_channels.json()["items"][0]["channel_id"] == "96-01"
    assert kk2_channels.json()["items"][-1]["channel_id"] == "114-06"
    kk2_by_id = {
        item["channel_id"]: item for item in kk2_channels.json()["items"]
    }
    assert kk2_by_id["106-03"]["latest_value"] is None
    assert kk2_by_id["106-03"]["quality"] == "no-data"
    assert kk2_by_id["106-04"]["latest_value"] is None
    assert kk2_by_id["106-04"]["quality"] == "no-data"
    assert all(item["quality"] == "no-data" for item in kk1_channels.json()["items"])

    created = api.post("/api/v1/equipment", json=equipment_payload())
    assert created.status_code == 201
    assert created.json()["climate_chamber_id"] is not None
    assert created.json()["node_id"] == "edge-01"
    equipment_id = created.json()["id"]

    # #1962 (Product Owner 2026-12-01): KK1/KK2 is the cabinet's location, not a limit on its sensors;
    # a KK1 cabinet may use a KK2 probe on the same measurement node
    cross_location = api.put(
        f"/api/v1/equipment/{equipment_id}/sensor-configuration",
        headers={
            "If-Match": created.headers["etag"],
            "X-Audit-Reason": "Use a KK2 probe on a KK1 cabinet",
        },
        json=configuration("101-01"),
    )
    assert cross_location.status_code == 200, cross_location.text
    assert cross_location.json()["bindings"][0]["channel_id"] == "101-01"
    etag = cross_location.headers["etag"]

    configured = api.put(
        f"/api/v1/equipment/{equipment_id}/sensor-configuration",
        headers={
            "If-Match": etag,
            "X-Audit-Reason": "Bind a deterministic KK1 catalog channel",
        },
        json={**configuration("126-01"), "expected_draft_version": 2},
    )
    assert configured.status_code == 200
    assert configured.json()["bindings"][0]["node_id"] == "edge-01"
    assert configured.json()["bindings"][0]["channel_id"] == "126-01"
    assert configured.json()["draft"]["placements"] == [
        {"sensor_id": "126-01", "x": 0.2, "y": 0.3}
    ]


def test_kk2_no_data_channel_can_be_placed_before_physical_installation(
    tmp_path: Path,
) -> None:
    api = build_client(tmp_path)
    created = api.post("/api/v1/equipment", json=equipment_payload("KK2"))
    assert created.status_code == 201

    configured = api.put(
        f"/api/v1/equipment/{created.json()['id']}/sensor-configuration",
        headers={
            "If-Match": created.headers["etag"],
            "X-Audit-Reason": "Pre-plan KK2 sensor placement before installation",
        },
        json=configuration("106-04"),
    )

    assert configured.status_code == 200
    assert configured.json()["bindings"][0]["channel_id"] == "106-04"
    assert configured.json()["bindings"][0]["node_id"] == "edge-01"
    assert configured.json()["draft"]["placements"] == [
        {"sensor_id": "106-04", "x": 0.2, "y": 0.3}
    ]

    channels = api.get(
        "/api/v1/equipment/options/climate-chambers/KK2/channels"
    )
    item = next(
        row for row in channels.json()["items"] if row["channel_id"] == "106-04"
    )
    assert item["is_bound"] is True
    assert item["bound_equipment_id"] == created.json()["id"]
    assert item["latest_value"] is None
    assert item["quality"] == "no-data"


def test_zero_sensor_capacity_is_normalized_before_configuration(
    tmp_path: Path,
) -> None:
    api = build_client(tmp_path)
    payload = equipment_payload("KK2")
    payload["code"] = "CS-KK2-ZERO-CAPACITY"
    payload["serial_number"] = "NX-KK2-ZERO-CAPACITY"
    payload["total_sensors"] = 0

    created = api.post("/api/v1/equipment", json=payload)

    assert created.status_code == 201
    assert created.json()["total_sensors"] == 48

    configured = api.put(
        f"/api/v1/equipment/{created.json()['id']}/sensor-configuration",
        headers={
            "If-Match": created.headers["etag"],
            "X-Audit-Reason": "Recover legacy zero sensor slot capacity",
        },
        json=configuration("106-03"),
    )

    assert configured.status_code == 200
    assert configured.json()["bindings"][0]["channel_id"] == "106-03"


def test_a_cabinet_without_location_can_use_probes_of_every_location(tmp_path: Path) -> None:
    """#1962: no climate chamber is required; KK1 and KK2 probes on the node are all available."""
    api = build_client(tmp_path)
    payload = equipment_payload()
    payload["climate_chamber_id"] = None
    created = api.post("/api/v1/equipment", json={**payload, "code": "CS-NO-LOCATION-01"})
    assert created.status_code == 201, created.text
    assert created.json()["climate_chamber_id"] is None
    equipment_id = created.json()["id"]

    configured = api.put(
        f"/api/v1/equipment/{equipment_id}/sensor-configuration",
        headers={"If-Match": created.headers["etag"], "X-Audit-Reason": "Cabinet without a location"},
        json={
            "expected_draft_version": 1,
            "bindings": [
                {**configuration("106-03")["bindings"][0]},
                {**configuration("126-01")["bindings"][0], "slot_key": "front-02", "position": 2, "label": "T02"},
            ],
        },
    )
    assert configured.status_code == 200, configured.text
    assert sorted(item["channel_id"] for item in configured.json()["bindings"]) == ["106-03", "126-01"]
    assert {item["node_id"] for item in configured.json()["bindings"]} == {"edge-01"}


def test_a_cabinet_without_location_is_refused_when_the_catalog_node_is_revoked(tmp_path: Path) -> None:
    """#1969 review: the inferred node is validated like an explicit one."""
    from sqlalchemy import update
    from sqlalchemy.orm import Session

    from app.nodes.models import CentralNode

    api = build_client(tmp_path)
    payload = equipment_payload()
    payload["climate_chamber_id"] = None
    created = api.post("/api/v1/equipment", json={**payload, "code": "CS-NO-LOCATION-REVOKED"})
    assert created.status_code == 201, created.text
    engine = api.app.state.test_engine
    with Session(engine) as session:
        session.execute(update(CentralNode).values(state="revoked"))
        session.commit()
    refused = api.put(
        f"/api/v1/equipment/{created.json()['id']}/sensor-configuration",
        headers={"If-Match": created.headers["etag"], "X-Audit-Reason": "Revoked node"},
        json=configuration("106-03"),
    )
    assert refused.status_code in (404, 409, 422), refused.text


def test_a_bound_catalog_channel_keeps_its_latest_reading_without_history(tmp_path: Path) -> None:
    """#1969 review: after the first binding persists the node, the projected reading must not become a placeholder."""
    from datetime import UTC, datetime
    from uuid import uuid4

    from sqlalchemy import select
    from sqlalchemy.orm import Session

    from app.db import TelemetryLatest
    from app.refrigeration.models import EquipmentSensorBinding, RefrigerationEquipmentRecord

    api = build_client(tmp_path)
    engine = api.app.state.test_engine
    now = datetime.now(UTC)
    with Session(engine) as session, session.begin():
        session.add(
            TelemetryLatest(
                sample_id=1,
                event_id=str(uuid4()),
                node_id="edge-01",
                captured_at=now,
                metric="temperature.probe",
                value=2.5,
                unit="degC",
                quality="good",
                source="modbus",
                equipment_id="K106",
                channel_id="106-03",
                alarm=None,
                raw_value=25,
                raw_status=0,
                stale_after_seconds=None,
                received_at=now,
            )
        )
    payload = equipment_payload()
    payload["climate_chamber_id"] = None
    created = api.post("/api/v1/equipment", json={**payload, "code": "CS-LATEST-01"})
    equipment_id = created.json()["id"]
    configured = api.put(
        f"/api/v1/equipment/{equipment_id}/sensor-configuration",
        headers={"If-Match": created.headers["etag"], "X-Audit-Reason": "Latest reading stays"},
        json=configuration("106-03"),
    )
    assert configured.status_code == 200, configured.text

    database = Database(f"sqlite:///{tmp_path / 'climate-sensor-configuration.db'}")
    catalog = PostgresClimateCatalogRepository(database, security_repository=SecurityRepository(database))
    repository = PostgresSensorConfigurationRepository(database, climate_catalog_repository=catalog)
    with Session(engine) as session:
        equipment = session.scalar(
            select(RefrigerationEquipmentRecord).where(RefrigerationEquipmentRecord.id == equipment_id)
        )
        bindings = list(
            session.scalars(
                select(EquipmentSensorBinding).where(EquipmentSensorBinding.equipment_id == equipment_id)
            )
        )
        session.expunge_all()
    assert equipment is not None and equipment.node_id == "edge-01"
    channels = {
        item.channel_id: item
        for item in repository.list_scheme_channels(equipment, bindings, organization_id=ORGANIZATION_ID)
    }
    assert channels["106-03"].latest_value == 2.5
