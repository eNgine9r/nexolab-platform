from __future__ import annotations

from datetime import UTC, datetime, timedelta
from pathlib import Path
from uuid import uuid4

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.commissioning.activation_client import (
    DeviceAgentActivationCommand,
    DeviceAgentActivationError,
    validate_activation_evidence,
    validate_activation_health,
)
from app.commissioning.activation_repository import (
    CommissioningActivationRepository,
    CommissioningPreflightStaleError,
)
from app.commissioning.repository import CommissioningLifecycleConflictError
from app.commissioning.activation_service import CommissioningActivationService
from app.commissioning.api import create_commissioning_router
from app.commissioning.repository import CommissioningRepository
from app.commissioning.models import (
    EquipmentCommissioningPreflightAttempt,
    EquipmentCommissioningSession,
)
from app.db import Database, TelemetryLatest
from app.model_registry import register_models
from app.refrigeration.controller_binding_repository import (
    PostgresRefrigerationControllerBindingRepository,
)
from app.refrigeration.models import RefrigerationControllerBinding, RefrigerationEquipmentRecord
from app.security.authorization import Role
from app.security.repository import AuditEventInput, SecurityRepository

ORG = "00000000-0000-0000-0000-000000000001"
PROFILE = "embraco-sync-fc03-v1.00.04"


def _audit(action: str) -> AuditEventInput:
    return AuditEventInput(
        organization_id=ORG,
        actor_identity_id=None,
        actor_subject="engineer",
        actor_roles=frozenset({Role.ADMINISTRATOR}),
        action=action,
        entity_type="equipment_commissioning_session",
        entity_id="session-1",
        reason="test",
    )


def _equipment(now: datetime) -> RefrigerationEquipmentRecord:
    return RefrigerationEquipmentRecord(
        id="equipment-1",
        organization_id=ORG,
        code="EQ-1",
        name="Commissioning target",
        location="Lab",
        laboratory=None,
        zone=None,
        node_id="edge-01",
        climate_chamber_id=None,
        equipment_type="Холодильна вітрина",
        manufacturer="Test",
        model="Fixture",
        serial_number="fixture-1",
        temperature_class="Test",
        installed_at=None,
        serviced_at=None,
        lifecycle_status="active",
        status="offline",
        average_temperature_c=0.0,
        min_temperature_c=0.0,
        max_temperature_c=0.0,
        online_sensors=0,
        total_sensors=1,
        active_alarms=0,
        last_seen_at=None,
        version=1,
        created_by="test",
        created_at=now,
        updated_at=now,
        deleted_by=None,
        deleted_at=None,
    )


def _database(tmp_path: Path, *, preflight_age_seconds: float = 0.0) -> Database:
    register_models()
    database = Database(f"sqlite:///{tmp_path / 'activation.db'}")
    database.create_schema()
    security = SecurityRepository(database)
    security.provision_organization(organization_id=ORG, slug="org", name="Organization")
    now = datetime.now(UTC)
    completed_at = now - timedelta(seconds=preflight_age_seconds)
    evidence = {
        "schema_version": 1,
        "result": "passed",
        "code": "preflight_passed",
        "evidence_level": "hardware_verified",
        "node_id": "edge-01",
        "bus_id": "rs485-main",
        "stable_transport_identifier": "/dev/serial/by-id/usb-test",
        "unit_id": 2,
        "profile_id": "embraco-sync",
        "profile_version": PROFILE,
        "read_method": "modbus_rtu_fc03",
        "function_codes": [3],
        "checks": [],
        "observations": [],
        "warnings": [],
        "duration_ms": 10,
        "modbus_writes": "none",
        "hardware_writes": "none",
    }
    with Session(database.engine) as session, session.begin():
        session.add(_equipment(now))
        session.add(
            EquipmentCommissioningSession(
                id="session-1",
                organization_id=ORG,
                create_idempotency_key="draft-1",
                create_fingerprint_sha256="0" * 64,
                lifecycle="verified",
                device_class="temperature-controller",
                manufacturer="Embraco",
                model="Sync",
                profile_id="embraco-sync",
                profile_version=PROFILE,
                transport_kind="modbus_rtu",
                node_id="edge-01",
                bus_id="rs485-main",
                stable_transport_identifier="/dev/serial/by-id/usb-test",
                unit_id=2,
                ip_address=None,
                target_equipment_key="equipment-1",
                blocked_reason=None,
                unsupported_reason=None,
                version=2,
                created_by="engineer",
                updated_by="engineer",
                created_at=now,
                updated_at=now,
                cancelled_at=None,
            )
        )
        session.add(
            EquipmentCommissioningPreflightAttempt(
                id="preflight-1",
                organization_id=ORG,
                session_id="session-1",
                idempotency_key="preflight-1",
                command_sha256="1" * 64,
                session_version=2,
                state="completed",
                result="passed",
                code="preflight_passed",
                evidence_level="hardware_verified",
                evidence=evidence,
                actor_subject="engineer",
                started_at=completed_at - timedelta(seconds=1),
                completed_at=completed_at,
            )
        )
    return database


class FakeActivationClient:
    def __init__(self, database: Database, *, persist_telemetry: bool = True) -> None:
        self.database = database
        self.persist_telemetry = persist_telemetry
        self.calls: list[DeviceAgentActivationCommand] = []

    def execute(self, command: DeviceAgentActivationCommand) -> dict[str, object]:
        self.calls.append(command)
        state = "rolled_back" if command.action == "rollback" else "active"
        if command.action == "activate" and self.persist_telemetry:
            now = datetime.now(UTC)
            with Session(self.database.engine) as session, session.begin():
                session.add(
                    TelemetryLatest(
                        sample_id=100,
                        event_id=str(uuid4()),
                        node_id="edge-01",
                        captured_at=now,
                        metric="refrigeration.control_state",
                        value=1.0,
                        unit="state",
                        quality="valid",
                        source="embraco-sync",
                        equipment_id="EMBRACO-2",
                        channel_id="2-control-state",
                        alarm=None,
                        raw_value=1,
                        raw_status=None,
                        stale_after_seconds=90.0,
                        received_at=now,
                    )
                )
        return {
            "schema_version": 1,
            "activation_id": command.activation_id,
            "state": state,
            "node_id": command.node_id,
            "bus_id": command.bus_id,
            "stable_transport_identifier": command.stable_transport_identifier,
            "unit_id": command.unit_id,
            "profile_id": command.profile_id,
            "profile_version": command.profile_version,
            "device_id": "embraco-2",
            "target_ids": ["embraco:2-control-state"],
            "registry_revision": 5,
            "telemetry_source": "embraco-sync",
            "telemetry_equipment_id": "EMBRACO-2",
            "polling_mode": "read_only_fc03",
            "modbus_writes": "none",
            "hardware_writes": "none",
            "reason": None,
        }

    def health(self, *, node_id: str, target_ids: list[str]) -> dict[str, object]:
        return {
            "status": "ok",
            "node_id": node_id,
            "mqtt_connected": True,
            "workers_healthy": True,
            "expected_bus_workers": 1,
            "active_bus_workers": 1,
            "target_ids": target_ids,
        }


def _service(database: Database, fake: FakeActivationClient) -> CommissioningActivationService:
    security = SecurityRepository(database)
    return CommissioningActivationService(
        repository=CommissioningActivationRepository(database, security_repository=security),
        client=fake,  # type: ignore[arg-type]
        controller_binding_repository=PostgresRefrigerationControllerBindingRepository(database),
        security_repository=security,
        freshness_seconds=60.0,
        verification_timeout_seconds=0.03,
        poll_interval_seconds=0.001,
    )


def test_activation_requires_fresh_matching_preflight(tmp_path: Path) -> None:
    database = _database(tmp_path, preflight_age_seconds=120.0)
    repository = CommissioningActivationRepository(database)
    with pytest.raises(CommissioningPreflightStaleError):
        repository.plan("session-1", organization_id=ORG, freshness_seconds=60.0)


def test_discovery_only_akcc25_profile_cannot_generate_activation_plan(tmp_path: Path) -> None:
    database = _database(tmp_path)
    with Session(database.engine) as session, session.begin():
        commissioning = session.get(EquipmentCommissioningSession, "session-1")
        assert commissioning is not None
        commissioning.manufacturer = "Danfoss"
        commissioning.model = "AK-CC25 Pro"
        commissioning.profile_id = "danfoss-ak-cc25-pro"
        commissioning.profile_version = "danfoss-ak-cc25-pro-sw1.3x-fc03-v1"
        commissioning.unit_id = 35
        preflight = session.get(EquipmentCommissioningPreflightAttempt, "preflight-1")
        assert preflight is not None and isinstance(preflight.evidence, dict)
        preflight.evidence = {
            **preflight.evidence,
            "unit_id": 35,
            "profile_id": "danfoss-ak-cc25-pro",
            "profile_version": "danfoss-ak-cc25-pro-sw1.3x-fc03-v1",
        }

    repository = CommissioningActivationRepository(database)
    with pytest.raises(CommissioningLifecycleConflictError, match="discovery-only"):
        repository.plan("session-1", organization_id=ORG, freshness_seconds=60.0)


def test_activation_persists_runtime_evidence_binding_and_replays(tmp_path: Path) -> None:
    database = _database(tmp_path)
    fake = FakeActivationClient(database)
    service = _service(database, fake)

    first = service.run(
        "session-1",
        organization_id=ORG,
        expected_version=2,
        idempotency_key="activate-1",
        actor_subject="engineer",
        started_audit_event=_audit("equipment.commissioning.activation.started"),
        completed_audit_event=_audit("equipment.commissioning.activation.completed"),
        binding_audit_event=_audit("equipment.controller_binding.updated"),
    )
    replay = service.run(
        "session-1",
        organization_id=ORG,
        expected_version=2,
        idempotency_key="activate-1",
        actor_subject="engineer",
        started_audit_event=_audit("equipment.commissioning.activation.started"),
        completed_audit_event=_audit("equipment.commissioning.activation.completed"),
        binding_audit_event=_audit("equipment.controller_binding.updated"),
    )

    assert first.state == replay.state == "active"
    assert first.id == replay.id
    assert len(fake.calls) == 1
    assert first.evidence is not None
    assert first.evidence["modbus_writes"] == "none"
    assert first.evidence["hardware_writes"] == "none"
    with Session(database.engine) as session:
        commissioning = session.get(EquipmentCommissioningSession, "session-1")
        assert commissioning is not None and commissioning.lifecycle == "active"
        binding = session.query(RefrigerationControllerBinding).one()
        assert binding.controller_equipment_id == "EMBRACO-2"
        assert binding.equipment_id == "equipment-1"


def test_activation_without_new_telemetry_rolls_back(tmp_path: Path) -> None:
    database = _database(tmp_path)
    fake = FakeActivationClient(database, persist_telemetry=False)
    service = _service(database, fake)
    result = service.run(
        "session-1",
        organization_id=ORG,
        expected_version=2,
        idempotency_key="activate-timeout",
        actor_subject="engineer",
        started_audit_event=_audit("equipment.commissioning.activation.started"),
        completed_audit_event=_audit("equipment.commissioning.activation.completed"),
        binding_audit_event=_audit("equipment.controller_binding.updated"),
    )

    assert result.state == "rolled_back"
    assert [call.action for call in fake.calls] == ["activate", "rollback"]
    assert result.evidence is not None
    assert result.evidence["modbus_writes"] == "none"
    assert result.evidence["hardware_writes"] == "none"
    with Session(database.engine) as session:
        commissioning = session.get(EquipmentCommissioningSession, "session-1")
        assert commissioning is not None and commissioning.lifecycle == "rolled_back"
        assert session.query(RefrigerationControllerBinding).count() == 0


def test_activation_http_plan_and_mutation_contract(tmp_path: Path) -> None:
    database = _database(tmp_path)
    fake = FakeActivationClient(database)
    service = _service(database, fake)
    security = SecurityRepository(database)
    app = FastAPI()
    app.include_router(
        create_commissioning_router(
            CommissioningRepository(database, security_repository=security),
            default_organization_id=ORG,
            activation_repository=service.repository,
            activation_service=service,
            activation_freshness_seconds=60.0,
        )
    )
    api = TestClient(app)

    plan = api.get("/api/v1/equipment/commissioning/sessions/session-1/activation-plan")
    activated = api.post(
        "/api/v1/equipment/commissioning/sessions/session-1/activation",
        headers={
            "If-Match": 'W/"commissioning-session-v2"',
            "Idempotency-Key": "http-activation-1",
        },
    )
    latest = api.get("/api/v1/equipment/commissioning/sessions/session-1/activation")

    assert plan.status_code == 200
    assert plan.json()["polling_mode"] == "read_only_fc03"
    assert "Modbus FC05/06/15/16 writes" in plan.json()["will_not_perform"]
    assert activated.status_code == 200
    assert activated.json()["state"] == "active"
    assert activated.json()["evidence"]["modbus_writes"] == "none"
    assert latest.json()["id"] == activated.json()["id"]


def test_activation_client_validation_rejects_write_or_health_drift() -> None:
    command = DeviceAgentActivationCommand(
        activation_id="activation-1",
        action="activate",
        node_id="edge-01",
        bus_id="rs485-main",
        stable_transport_identifier="/dev/serial/by-id/usb-test",
        unit_id=2,
        profile_id="embraco-sync",
        profile_version=PROFILE,
    )
    valid = {
        "schema_version": 1,
        "activation_id": "activation-1",
        "state": "active",
        "node_id": "edge-01",
        "bus_id": "rs485-main",
        "stable_transport_identifier": "/dev/serial/by-id/usb-test",
        "unit_id": 2,
        "profile_id": "embraco-sync",
        "profile_version": PROFILE,
        "device_id": "embraco-2",
        "target_ids": ["embraco:2-control-state"],
        "registry_revision": 5,
        "telemetry_source": "embraco-sync",
        "telemetry_equipment_id": "EMBRACO-2",
        "polling_mode": "read_only_fc03",
        "modbus_writes": "none",
        "hardware_writes": "none",
    }
    validate_activation_evidence(valid, command)
    with pytest.raises(DeviceAgentActivationError):
        validate_activation_evidence({**valid, "modbus_writes": "present"}, command)
    health = {
        "status": "ok",
        "node_id": "edge-01",
        "mqtt_connected": True,
        "acquisition": {"scheduler": {"workers_healthy": True, "targets": [{"target_id": "embraco:2-control-state"}]}},
    }
    validate_activation_health(health, node_id="edge-01", target_ids=["embraco:2-control-state"])
    with pytest.raises(DeviceAgentActivationError):
        validate_activation_health({**health, "mqtt_connected": False}, node_id="edge-01", target_ids=["embraco:2-control-state"])


def test_standalone_activation_does_not_create_refrigeration_binding(tmp_path: Path) -> None:
    database = _database(tmp_path)
    with Session(database.engine) as db, db.begin():
        row = db.get(EquipmentCommissioningSession, "session-1")
        row.target_equipment_key = None
        row.display_name = "Standalone Embraco"
    fake = FakeActivationClient(database)
    result = _service(database, fake).run(
        "session-1", organization_id=ORG, expected_version=2,
        idempotency_key="activate-standalone", actor_subject="engineer",
        started_audit_event=_audit("equipment.commissioning.activation.started"),
        completed_audit_event=_audit("equipment.commissioning.activation.completed"),
        binding_audit_event=_audit("equipment.controller_binding.updated"),
    )
    assert result.state == "active"
    assert result.plan["target_equipment_key"] is None
    assert result.plan["binding_kind"] == "standalone_instrument"
    assert result.evidence["binding"]["kind"] == "standalone_instrument"
    with Session(database.engine) as db:
        assert db.query(RefrigerationControllerBinding).count() == 0


def test_activation_health_is_scoped_to_selected_bus_without_hiding_degradation() -> None:
    health = {"node_id": "edge-01", "status": "error", "mqtt_connected": True,
        "acquisition": {"scheduler": {"workers_healthy": True,
            "targets": [{"target_id": "xjp60d:002-01", "bus_id": "test", "cooldown": False}],
            "buses": {"test": {"worker_state": "running"}}},
            "rs485_buses": [{"bus_id": "test", "device_path_present": True},
                            {"bus_id": "old", "device_path_present": False}]}}
    result = validate_activation_health(health, node_id="edge-01", target_ids=["xjp60d:002-01"])
    assert result["status"] == "selected_targets_verified_global_degraded"
    health["acquisition"]["rs485_buses"][0]["device_path_present"] = False
    with pytest.raises(DeviceAgentActivationError):
        validate_activation_health(health, node_id="edge-01", target_ids=["xjp60d:002-01"])


def test_only_health_can_read_bounded_503_body(monkeypatch) -> None:
    import io
    import json
    from urllib.error import HTTPError
    from app.commissioning.activation_client import DeviceAgentActivationClient
    def unavailable(request, **kwargs):
        raise HTTPError(request.full_url, 503, "degraded", {}, io.BytesIO(json.dumps({"status": "error"}).encode()))
    monkeypatch.setattr("app.commissioning.activation_client.urlopen", unavailable)
    client = DeviceAgentActivationClient("http://edge-device-agent:8081")
    assert client._request_json("/health", method="GET", allow_degraded_health=True) == {"status": "error"}
    with pytest.raises(DeviceAgentActivationError):
        client._request_json("/api/v1/commissioning/activation", method="POST", body={})


@pytest.mark.parametrize("peer_base,conflicts", [(1,False),(6,True)])
def test_section_activation_plan_has_new_identity_and_rejects_range_overlap(tmp_path: Path, peer_base: int, conflicts: bool) -> None:
    from app.commissioning.activation_repository import CommissioningActivationConflictError
    database = _database(tmp_path)
    with Session(database.engine) as db, db.begin():
        row = db.get(EquipmentCommissioningSession, "session-1")
        row.profile_id = "dixell-xjp60d-sections-2"
        row.profile_version = "dixell-xjp60d-sections-v1-2"
        row.manufacturer = "Dixell"
        row.model = "XJP60D"
        row.unit_id = 7
        row.display_name = "Second Dixell"
        row.target_equipment_key = None
        fields = {c.name:getattr(row,c.name) for c in row.__table__.columns}
        fields.update(id="peer", create_idempotency_key="peer", lifecycle="active", unit_id=peer_base,
                      profile_id="dixell-xjp60d-sections-6",profile_version="dixell-xjp60d-sections-v1-6")
        db.add(EquipmentCommissioningSession(**fields));db.flush()
        preflight = db.get(EquipmentCommissioningPreflightAttempt, "preflight-1")
        if conflicts:
            with pytest.raises(CommissioningActivationConflictError, match="address range"):
                CommissioningActivationRepository._plan(db,row,preflight,ORG)
        else:
            plan = CommissioningActivationRepository._plan(db,row,preflight,ORG)
            assert plan["telemetry_source"] == "dixell-xjp60d-sections"
            assert plan["telemetry_equipment_id"] == "XJP60D-S:rs485-main:7"
            assert plan["binding_kind"] == "standalone_instrument"


def _section_pair(database: Database, *, enrolled: int, requested: int, **peer_overrides: object) -> None:
    """`peer` is the active registration of a section instrument; `session-1` asks for another count."""
    with Session(database.engine) as db, db.begin():
        row = db.get(EquipmentCommissioningSession, "session-1")
        row.profile_id = f"dixell-xjp60d-sections-{requested}"
        row.profile_version = f"dixell-xjp60d-sections-v1-{requested}"
        row.manufacturer = "Dixell"
        row.model = "XJP60D"
        row.unit_id = 7
        row.display_name = "K.120"
        row.target_equipment_key = None
        fields = {column.name: getattr(row, column.name) for column in row.__table__.columns}
        fields.update(
            id="peer", create_idempotency_key="peer", lifecycle="active",
            profile_id=f"dixell-xjp60d-sections-{enrolled}",
            profile_version=f"dixell-xjp60d-sections-v1-{enrolled}",
        )
        fields.update(peer_overrides)
        db.add(EquipmentCommissioningSession(**fields))


def test_plan_accepts_the_same_section_instrument_with_more_attached_probes(tmp_path: Path) -> None:
    database = _database(tmp_path)
    _section_pair(database, enrolled=2, requested=6)
    with Session(database.engine) as db:
        row = db.get(EquipmentCommissioningSession, "session-1")
        preflight = db.get(EquipmentCommissioningPreflightAttempt, "preflight-1")
        plan = CommissioningActivationRepository._plan(db, row, preflight, ORG)
    # the same telemetry identity as before: channels, bindings and history stay where they are
    assert plan["telemetry_equipment_id"] == "XJP60D-S:rs485-main:7"
    assert plan["supersedes_session_ids"] == ["peer"]


@pytest.mark.parametrize(
    "enrolled,requested,overrides,message",
    [
        (6, 2, {}, "address range"),  # fewer probes than are registered
        (4, 4, {}, "address range"),  # the same count is a second registration, not a change
        (2, 6, {"unit_id": 8}, "address range"),  # another instrument inside the requested range
        (2, 6, {"stable_transport_identifier": "/dev/serial/by-id/usb-other"}, "address range"),
    ],
)
def test_plan_still_refuses_everything_but_a_count_increase_of_the_same_instrument(
    tmp_path: Path, enrolled: int, requested: int, overrides: dict[str, object], message: str
) -> None:
    from app.commissioning.activation_repository import CommissioningActivationConflictError

    database = _database(tmp_path)
    _section_pair(database, enrolled=enrolled, requested=requested, **overrides)
    with Session(database.engine) as db:
        row = db.get(EquipmentCommissioningSession, "session-1")
        preflight = db.get(EquipmentCommissioningPreflightAttempt, "preflight-1")
        with pytest.raises(CommissioningActivationConflictError, match=message):
            CommissioningActivationRepository._plan(db, row, preflight, ORG)


def _section_attempt(database: Database) -> None:
    from app.commissioning.models import EquipmentCommissioningActivationAttempt

    with Session(database.engine) as db, db.begin():
        row = db.get(EquipmentCommissioningSession, "session-1")
        preflight = db.get(EquipmentCommissioningPreflightAttempt, "preflight-1")
        plan = CommissioningActivationRepository._plan(db, row, preflight, ORG)
        row.lifecycle = "pending_activation"
        db.add(
            EquipmentCommissioningActivationAttempt(
                id="attempt-sections", organization_id=ORG, session_id="session-1",
                preflight_attempt_id="preflight-1", idempotency_key="attempt-sections",
                command_sha256="2" * 64, session_version=row.version, state="pending_activation",
                plan=plan, evidence=None, actor_subject="engineer",
                started_at=datetime.now(UTC), completed_at=None,
            )
        )


def test_confirmed_count_increase_closes_the_earlier_registration_with_an_audit_entry(tmp_path: Path) -> None:
    from sqlalchemy import select

    from app.security.models import SecurityAuditEvent

    database = _database(tmp_path)
    _section_pair(database, enrolled=2, requested=6)
    _section_attempt(database)
    repository = CommissioningActivationRepository(database, security_repository=SecurityRepository(database))

    repository.complete(
        "attempt-sections", organization_id=ORG, state="active", evidence={},
        audit_event=_audit("equipment.commissioning.activation.completed"),
    )

    with Session(database.engine) as db:
        current = db.get(EquipmentCommissioningSession, "session-1")
        earlier = db.get(EquipmentCommissioningSession, "peer")
        assert current.lifecycle == "active"
        # one active registration per instrument: the earlier one is closed, not left as a duplicate
        assert earlier.lifecycle == "cancelled" and earlier.cancelled_at is not None
        events = db.scalars(
            select(SecurityAuditEvent).where(
                SecurityAuditEvent.action == "equipment.commissioning.session.superseded"
            )
        ).all()
        assert [event.entity_id for event in events] == ["peer"]
        assert events[0].after_snapshot["superseded_by_session_id"] == "session-1"
        assert events[0].after_snapshot["modbus_writes"] == "none"


@pytest.mark.parametrize("state", ["rolled_back", "activation_failed", "recovery_required"])
def test_unconfirmed_count_increase_leaves_the_earlier_registration_active(tmp_path: Path, state: str) -> None:
    database = _database(tmp_path)
    _section_pair(database, enrolled=2, requested=6)
    _section_attempt(database)
    repository = CommissioningActivationRepository(database, security_repository=SecurityRepository(database))

    repository.complete(
        "attempt-sections", organization_id=ORG, state=state, evidence={},
        audit_event=_audit("equipment.commissioning.activation.completed"),
    )

    with Session(database.engine) as db:
        earlier = db.get(EquipmentCommissioningSession, "peer")
        assert earlier.lifecycle == "active" and earlier.cancelled_at is None


def test_registration_changed_after_the_plan_is_not_closed(tmp_path: Path) -> None:
    database = _database(tmp_path)
    _section_pair(database, enrolled=2, requested=6)
    _section_attempt(database)
    # between the plan and its confirmation the earlier registration stopped describing this instrument
    with Session(database.engine) as db, db.begin():
        db.get(EquipmentCommissioningSession, "peer").unit_id = 20
    repository = CommissioningActivationRepository(database, security_repository=SecurityRepository(database))

    repository.complete(
        "attempt-sections", organization_id=ORG, state="active", evidence={},
        audit_event=_audit("equipment.commissioning.activation.completed"),
    )

    with Session(database.engine) as db:
        assert db.get(EquipmentCommissioningSession, "peer").lifecycle == "active"


def test_two_count_increases_verified_at_once_leave_one_active_registration(tmp_path: Path) -> None:
    database = _database(tmp_path)
    _section_pair(database, enrolled=2, requested=6)
    _section_attempt(database)
    # a four-probe registration of the same instrument was planned at the same time and confirmed first: the
    # plan of the six-probe one does not know it
    with Session(database.engine) as db, db.begin():
        peer = db.get(EquipmentCommissioningSession, "peer")
        fields = {column.name: getattr(peer, column.name) for column in peer.__table__.columns}
        fields.update(
            id="middle", create_idempotency_key="middle", lifecycle="active",
            profile_id="dixell-xjp60d-sections-4", profile_version="dixell-xjp60d-sections-v1-4",
        )
        db.add(EquipmentCommissioningSession(**fields))
        # and another instrument on the same bus, which must not be touched
        fields.update(id="other", create_idempotency_key="other", unit_id=20)
        db.add(EquipmentCommissioningSession(**fields))
    repository = CommissioningActivationRepository(database, security_repository=SecurityRepository(database))

    repository.complete(
        "attempt-sections", organization_id=ORG, state="active", evidence={},
        audit_event=_audit("equipment.commissioning.activation.completed"),
    )

    with Session(database.engine) as db:
        lifecycles = {
            name: db.get(EquipmentCommissioningSession, name).lifecycle
            for name in ("session-1", "peer", "middle", "other")
        }
    assert lifecycles == {"session-1": "active", "peer": "cancelled", "middle": "cancelled", "other": "active"}


def test_smaller_registration_confirmed_after_a_larger_one_is_the_one_that_closes(tmp_path: Path) -> None:
    database = _database(tmp_path)
    _section_pair(database, enrolled=2, requested=4)
    _section_attempt(database)
    with Session(database.engine) as db, db.begin():
        peer = db.get(EquipmentCommissioningSession, "peer")
        fields = {column.name: getattr(peer, column.name) for column in peer.__table__.columns}
        fields.update(
            id="larger", create_idempotency_key="larger", lifecycle="active",
            profile_id="dixell-xjp60d-sections-6", profile_version="dixell-xjp60d-sections-v1-6",
        )
        db.add(EquipmentCommissioningSession(**fields))
    repository = CommissioningActivationRepository(database, security_repository=SecurityRepository(database))

    repository.complete(
        "attempt-sections", organization_id=ORG, state="active", evidence={},
        audit_event=_audit("equipment.commissioning.activation.completed"),
    )

    from sqlalchemy import select

    from app.security.models import SecurityAuditEvent

    with Session(database.engine) as db:
        # the six-probe registration is what the agent polls: it stays, and it stays alone
        assert db.get(EquipmentCommissioningSession, "larger").lifecycle == "active"
        assert db.get(EquipmentCommissioningSession, "session-1").lifecycle == "cancelled"
        assert db.get(EquipmentCommissioningSession, "peer").lifecycle == "cancelled"
        events = db.scalars(
            select(SecurityAuditEvent).where(
                SecurityAuditEvent.action == "equipment.commissioning.session.superseded"
            )
        ).all()
        assert sorted(event.entity_id for event in events) == ["peer", "session-1"]
        assert {event.after_snapshot["superseded_by_session_id"] for event in events} == {"larger"}


def test_plan_refuses_an_address_range_whose_activation_is_still_being_verified(tmp_path: Path) -> None:
    from app.commissioning.activation_repository import CommissioningActivationConflictError

    database = _database(tmp_path)
    _section_pair(database, enrolled=2, requested=6)
    with Session(database.engine) as db, db.begin():
        peer = db.get(EquipmentCommissioningSession, "peer")
        fields = {column.name: getattr(peer, column.name) for column in peer.__table__.columns}
        fields.update(
            id="verifying", create_idempotency_key="verifying", lifecycle="pending_activation",
            profile_id="dixell-xjp60d-sections-4", profile_version="dixell-xjp60d-sections-v1-4",
        )
        db.add(EquipmentCommissioningSession(**fields))
    with Session(database.engine) as db:
        row = db.get(EquipmentCommissioningSession, "session-1")
        preflight = db.get(EquipmentCommissioningPreflightAttempt, "preflight-1")
        with pytest.raises(CommissioningActivationConflictError, match="still being verified"):
            CommissioningActivationRepository._plan(db, row, preflight, ORG)
    # once that activation is finished either way, the count change can be planned
    with Session(database.engine) as db, db.begin():
        db.get(EquipmentCommissioningSession, "verifying").lifecycle = "rolled_back"
    with Session(database.engine) as db:
        row = db.get(EquipmentCommissioningSession, "session-1")
        preflight = db.get(EquipmentCommissioningPreflightAttempt, "preflight-1")
        assert CommissioningActivationRepository._plan(db, row, preflight, ORG)["supersedes_session_ids"] == ["peer"]


class FakeSectionAgent:
    """A section instrument on a simulated Device Agent: it keeps the declared probe count of the instrument,
    polls that many inputs and restores the earlier count on a rollback."""

    def __init__(self, database: Database, *, report_telemetry: bool = True) -> None:
        self.database = database
        self.report_telemetry = report_telemetry
        self.calls: list[DeviceAgentActivationCommand] = []
        self.polled = 0
        self._before: dict[str, int] = {}
        self._samples = 500

    def execute(self, command: DeviceAgentActivationCommand) -> dict[str, object]:
        self.calls.append(command)
        count = int(command.profile_id.rsplit("-", 1)[1])
        if command.action == "activate":
            self._before[command.activation_id] = self.polled
            self.polled = count
            state = "active"
            if self.report_telemetry:
                now = datetime.now(UTC)
                self._samples += 1
                with Session(self.database.engine) as session, session.begin():
                    session.add(
                        TelemetryLatest(
                            sample_id=self._samples, event_id=str(uuid4()), node_id=command.node_id,
                            captured_at=now, metric="temperature", value=4.2, unit="celsius", quality="valid",
                            source="dixell-xjp60d-sections",
                            equipment_id=f"XJP60D-S:{command.bus_id}:{command.unit_id}",
                            channel_id=f"{command.bus_id}:{command.unit_id}-S{count:02d}-{self._samples}",
                            alarm=None, raw_value=42, raw_status=None, stale_after_seconds=30.0, received_at=now,
                        )
                    )
        else:
            self.polled = self._before.get(command.activation_id, self.polled)
            state = "rolled_back"
        return {
            "schema_version": 1, "activation_id": command.activation_id, "state": state,
            "node_id": command.node_id, "bus_id": command.bus_id,
            "stable_transport_identifier": command.stable_transport_identifier, "unit_id": command.unit_id,
            "profile_id": command.profile_id, "profile_version": command.profile_version,
            "device_id": f"xjp60d-sections:{command.bus_id}:{command.unit_id}",
            "target_ids": [f"{command.bus_id}:{command.unit_id}-S{index:02d}" for index in range(1, self.polled + 1)],
            "registry_revision": 5 + len(self.calls),
            "telemetry_source": "dixell-xjp60d-sections",
            "telemetry_equipment_id": f"XJP60D-S:{command.bus_id}:{command.unit_id}",
            "polling_mode": "read_only_fc03", "modbus_writes": "none", "hardware_writes": "none", "reason": None,
        }

    def health(self, *, node_id: str, target_ids: list[str]) -> dict[str, object]:
        return {
            "status": "ok", "node_id": node_id, "mqtt_connected": True, "workers_healthy": True,
            "expected_bus_workers": 1, "active_bus_workers": 1, "target_ids": target_ids,
        }


def _section_registration(database: Database, session_id: str, count: int) -> None:
    """A verified registration of the section instrument at address 7 with a fresh matching preflight."""
    profile = {"profile_id": f"dixell-xjp60d-sections-{count}", "profile_version": f"dixell-xjp60d-sections-v1-{count}"}
    with Session(database.engine) as db, db.begin():
        template = db.get(EquipmentCommissioningSession, "session-1")
        preflight = db.get(EquipmentCommissioningPreflightAttempt, "preflight-1")
        intent = dict(
            profile, manufacturer="Dixell", model="XJP60D", unit_id=7, display_name="K.120",
            target_equipment_key=None, lifecycle="verified",
        )
        evidence = {**preflight.evidence, **profile, "unit_id": 7, "read_method": "modbus_rtu_fc03"}
        if session_id == "session-1":
            for key, value in intent.items():
                setattr(template, key, value)
            preflight.evidence = evidence
            return
        fields = {column.name: getattr(template, column.name) for column in template.__table__.columns}
        fields.update(intent, id=session_id, create_idempotency_key=session_id)
        db.add(EquipmentCommissioningSession(**fields))
        db.flush()
        attempt = {column.name: getattr(preflight, column.name) for column in preflight.__table__.columns}
        attempt.update(
            id=f"preflight-{session_id}", session_id=session_id, idempotency_key=f"preflight-{session_id}",
            command_sha256="3" * 64, evidence=evidence,
        )
        db.add(EquipmentCommissioningPreflightAttempt(**attempt))


def _run_section_activation(service: CommissioningActivationService, session_id: str):
    return service.run(
        session_id, organization_id=ORG, expected_version=2, idempotency_key=f"activate-{session_id}",
        actor_subject="engineer",
        started_audit_event=_audit("equipment.commissioning.activation.started"),
        completed_audit_event=_audit("equipment.commissioning.activation.completed"),
        binding_audit_event=_audit("equipment.controller_binding.updated"),
    )


def test_whole_path_two_probes_then_six_keeps_one_registration_and_the_telemetry_identity(tmp_path: Path) -> None:
    from sqlalchemy import select

    from app.security.models import SecurityAuditEvent

    database = _database(tmp_path)
    agent = FakeSectionAgent(database)
    service = _service(database, agent)  # type: ignore[arg-type]

    _section_registration(database, "session-1", 2)
    first = _run_section_activation(service, "session-1")
    assert first.state == "active" and agent.polled == 2
    assert first.plan["supersedes_session_ids"] == []

    # four more probes are attached: the operator registers the same instrument with six
    _section_registration(database, "six", 6)
    second = _run_section_activation(service, "six")

    assert second.state == "active" and agent.polled == 6
    assert second.plan["supersedes_session_ids"] == ["session-1"]
    # the same telemetry identity: channels, bindings and history stay where they are
    assert second.plan["telemetry_equipment_id"] == first.plan["telemetry_equipment_id"] == "XJP60D-S:rs485-main:7"
    assert second.evidence["binding"]["kind"] == "standalone_instrument"
    assert second.evidence["modbus_writes"] == "none" and second.evidence["hardware_writes"] == "none"
    # the agent was asked to activate twice and never to roll back
    assert [(call.action, call.profile_id) for call in agent.calls] == [
        ("activate", "dixell-xjp60d-sections-2"),
        ("activate", "dixell-xjp60d-sections-6"),
    ]
    with Session(database.engine) as db:
        assert db.get(EquipmentCommissioningSession, "six").lifecycle == "active"
        assert db.get(EquipmentCommissioningSession, "session-1").lifecycle == "cancelled"
        assert db.query(RefrigerationControllerBinding).count() == 0
        superseded = db.scalars(
            select(SecurityAuditEvent).where(
                SecurityAuditEvent.action == "equipment.commissioning.session.superseded"
            )
        ).all()
        assert [event.entity_id for event in superseded] == ["session-1"]
        assert superseded[0].after_snapshot["superseded_by_session_id"] == "six"


def test_whole_path_count_increase_without_new_telemetry_is_rolled_back_to_two_probes(tmp_path: Path) -> None:
    database = _database(tmp_path)
    agent = FakeSectionAgent(database)
    service = _service(database, agent)  # type: ignore[arg-type]
    _section_registration(database, "session-1", 2)
    assert _run_section_activation(service, "session-1").state == "active"

    _section_registration(database, "six", 6)
    agent.report_telemetry = False
    # the reading of the first activation must not count as evidence for the second one
    with Session(database.engine) as db, db.begin():
        for row in db.query(TelemetryLatest).all():
            row.received_at = datetime.now(UTC) - timedelta(minutes=5)
    failed = _run_section_activation(service, "six")

    assert failed.state == "rolled_back"
    assert [call.action for call in agent.calls] == ["activate", "activate", "rollback"]
    # the instrument is back at two polled inputs and its registration is untouched
    assert agent.polled == 2
    with Session(database.engine) as db:
        assert db.get(EquipmentCommissioningSession, "session-1").lifecycle == "active"
        assert db.get(EquipmentCommissioningSession, "six").lifecycle == "rolled_back"


def test_bus_ownership_lock_key_is_stable_and_distinct_per_bus() -> None:
    from app.commissioning.activation_repository import bus_ownership_lock_id

    key = bus_ownership_lock_id(ORG, "edge-01", "rs485-main")
    assert key == bus_ownership_lock_id(ORG, "edge-01", "rs485-main")
    assert -(2**63) <= key < 2**63
    assert len({
        key,
        bus_ownership_lock_id(ORG, "edge-01", "rs485-other"),
        bus_ownership_lock_id(ORG, "edge-02", "rs485-main"),
        bus_ownership_lock_id("00000000-0000-0000-0000-000000000002", "edge-01", "rs485-main"),
    }) == 4


def test_prepare_refuses_an_intent_that_moved_to_another_bus_while_it_waited(tmp_path: Path, monkeypatch) -> None:
    from app.commissioning.activation_repository import CommissioningActivationConflictError

    database = _database(tmp_path)
    repository = CommissioningActivationRepository(database, security_repository=SecurityRepository(database))
    real = repository._serialize_bus_ownership

    def moved_meanwhile(db, session_id, organization_id):
        real(db, session_id, organization_id)
        # the serialisation was taken for another bus than the one the registration is on now
        return ("edge-01", "rs485-elsewhere")

    monkeypatch.setattr(repository, "_serialize_bus_ownership", moved_meanwhile)
    with pytest.raises(CommissioningActivationConflictError, match="intent changed"):
        repository.prepare(
            "session-1", organization_id=ORG, expected_version=2, idempotency_key="moved",
            actor_subject="engineer", freshness_seconds=60.0,
            audit_event=_audit("equipment.commissioning.activation.started"),
        )


@pytest.mark.integration
def test_postgres_bus_ownership_lock_makes_a_second_transaction_wait() -> None:
    import os

    from sqlalchemy import text

    from app.commissioning.activation_repository import bus_ownership_lock_id

    database_url = os.environ.get("DATABASE_URL", "")
    if not database_url.startswith("postgresql"):
        pytest.skip("PostgreSQL integration database is not configured")
    database = Database(database_url)
    node = f"lock-{uuid4()}"
    key = bus_ownership_lock_id(ORG, node, "rs485-main")
    other = bus_ownership_lock_id(ORG, node, "rs485-other")
    probe = text("SELECT pg_try_advisory_xact_lock(:lock_id)")

    with Session(database.engine) as first, first.begin():
        CommissioningActivationRepository._lock_bus(first, ORG, node, "rs485-main")
        with Session(database.engine) as second, second.begin():
            # the same bus is taken, another bus of the same node is free
            assert second.execute(probe, {"lock_id": key}).scalar_one() is False
            assert second.execute(probe, {"lock_id": other}).scalar_one() is True
    # released with the transaction that took it
    with Session(database.engine) as third, third.begin():
        assert third.execute(probe, {"lock_id": key}).scalar_one() is True


def test_active_session_carries_the_identity_reported_at_activation(tmp_path: Path) -> None:
    from app.commissioning.api import _response
    from app.commissioning.repository import CommissioningRepository

    database = _database(tmp_path)
    repository = CommissioningRepository(database)
    before = repository.get_session("session-1", organization_id=ORG)
    assert getattr(before, "telemetry_equipment_id") is None
    _service(database, FakeActivationClient(database)).run(
        "session-1", organization_id=ORG, expected_version=2,
        idempotency_key="activate-identity", actor_subject="engineer",
        started_audit_event=_audit("equipment.commissioning.activation.started"),
        completed_audit_event=_audit("equipment.commissioning.activation.completed"),
        binding_audit_event=_audit("equipment.controller_binding.updated"),
    )
    # the Live link and the registry use what the Device Agent reported, not the address (#2261)
    listed = repository.list_sessions(organization_id=ORG)
    assert [getattr(item, "telemetry_equipment_id") for item in listed] == ["EMBRACO-2"]
    assert _response(repository.get_session("session-1", organization_id=ORG)).telemetry_equipment_id == "EMBRACO-2"


class FakeSectionActivationClient(FakeActivationClient):
    """A section instrument at address 7 with two probes; telemetry arrives under its identity."""

    def execute(self, command: DeviceAgentActivationCommand) -> dict[str, object]:
        self.calls.append(command)
        identity = f"XJP60D-S:{command.bus_id}:{command.unit_id}"
        if command.action == "activate":
            now = datetime.now(UTC)
            with Session(self.database.engine) as session, session.begin():
                session.add(TelemetryLatest(
                    sample_id=200, event_id=str(uuid4()), node_id="edge-01", captured_at=now,
                    metric="temperature.probe", value=4.2, unit="degC", quality="valid",
                    source="dixell-xjp60d-sections", equipment_id=identity,
                    channel_id=f"{command.bus_id}:{command.unit_id}-S01", alarm=None, raw_value=42,
                    raw_status=None, stale_after_seconds=90.0, received_at=now,
                ))
        return {
            "schema_version": 1, "activation_id": command.activation_id,
            "state": "rolled_back" if command.action == "rollback" else "active",
            "node_id": command.node_id, "bus_id": command.bus_id,
            "stable_transport_identifier": command.stable_transport_identifier, "unit_id": command.unit_id,
            "profile_id": command.profile_id, "profile_version": command.profile_version,
            "device_id": f"xjp60d-sections:{command.bus_id}:{command.unit_id}",
            "target_ids": [f"xjp60d-sections:{command.bus_id}:{command.unit_id}-S01"],
            "registry_revision": 57, "telemetry_source": "dixell-xjp60d-sections",
            "telemetry_equipment_id": identity, "polling_mode": "read_only_fc03",
            "modbus_writes": "none", "hardware_writes": "none", "reason": None,
        }


def test_session_follows_an_address_move_only_after_the_device_agent_made_it(tmp_path: Path) -> None:
    from app.commissioning.repository import CommissioningRepository

    database = _database(tmp_path)
    with Session(database.engine) as db, db.begin():
        row = db.get(EquipmentCommissioningSession, "session-1")
        row.profile_id, row.profile_version = "dixell-xjp60d-sections-2", "dixell-xjp60d-sections-v1-2"
        row.manufacturer, row.model, row.unit_id = "Dixell", "XJP60D", 7
        row.display_name, row.target_equipment_key = "К.120", None
        preflight = db.get(EquipmentCommissioningPreflightAttempt, "preflight-1")
        preflight.evidence = {**preflight.evidence, "unit_id": 7, "profile_id": "dixell-xjp60d-sections-2",
                              "profile_version": "dixell-xjp60d-sections-v1-2"}
    result = _service(database, FakeSectionActivationClient(database)).run(
        "session-1", organization_id=ORG, expected_version=2,
        idempotency_key="activate-k120", actor_subject="engineer",
        started_audit_event=_audit("equipment.commissioning.activation.started"),
        completed_audit_event=_audit("equipment.commissioning.activation.completed"),
        binding_audit_event=_audit("equipment.controller_binding.updated"),
    )
    assert result.state == "active"
    repository = CommissioningRepository(database)
    version = repository.get_session("session-1", organization_id=ORG).version

    def registry(unit: int) -> dict[str, object]:
        return {"devices": [{"device_id": "xjp60d-sections:rs485-main:7", "bus_id": "rs485-main", "unit_id": unit}]}

    def follow(previous: int, new: int, unit_in_agent: int, expected: int):
        return repository.follow_section_address(
            "session-1", organization_id=ORG, expected_version=expected,
            previous_address=previous, new_address=new, agent_registry=registry(unit_in_agent),
            actor_subject="engineer", audit_event=_audit("equipment.commissioning.address_moved"),
        )

    # the agent has not moved the instrument yet: the session does not move
    with pytest.raises(CommissioningLifecycleConflictError, match="has not moved"):
        follow(7, 31, 7, version)
    moved = follow(7, 31, 31, version)
    assert (moved.unit_id, moved.version) == (31, version + 1)
    # identity is unchanged: the Live link still opens К.120's history
    assert getattr(repository.get_session("session-1", organization_id=ORG), "telemetry_equipment_id") == (
        "XJP60D-S:rs485-main:7"
    )
    # a repeated request after an interruption changes nothing
    assert follow(7, 31, 31, version).version == version + 1

    # the vacated address no longer blocks a new controller's plan
    with Session(database.engine) as db, db.begin():
        k120 = db.get(EquipmentCommissioningSession, "session-1")
        fields = {c.name: getattr(k120, c.name) for c in k120.__table__.columns}
        fields.update(id="k116", create_idempotency_key="k116", lifecycle="verified", unit_id=7,
                      display_name="К.116", version=1)
        db.add(EquipmentCommissioningSession(**fields))
        db.flush()
        plan = CommissioningActivationRepository._plan(
            db, db.get(EquipmentCommissioningSession, "k116"),
            db.get(EquipmentCommissioningPreflightAttempt, "preflight-1"), ORG,
        )
        assert plan["unit_id"] == 7

    # the rollback is the same call with the addresses swapped, after the agent's rollback
    back = follow(31, 7, 7, version + 1)
    assert back.unit_id == 7

class FakeNoProbeActivationClient(FakeActivationClient):
    """A section controller registered without probes: no polling target, no telemetry."""

    def execute(self, command: DeviceAgentActivationCommand) -> dict[str, object]:
        self.calls.append(command)
        return {
            "schema_version": 1,
            "activation_id": command.activation_id,
            "state": "rolled_back" if command.action == "rollback" else "active",
            "node_id": command.node_id,
            "bus_id": command.bus_id,
            "stable_transport_identifier": command.stable_transport_identifier,
            "unit_id": command.unit_id,
            "profile_id": command.profile_id,
            "profile_version": command.profile_version,
            "device_id": f"xjp60d-sections:{command.bus_id}:{command.unit_id}",
            "target_ids": [],
            "registry_revision": 58,
            "telemetry_source": "dixell-xjp60d-sections",
            "telemetry_equipment_id": f"XJP60D-S:{command.bus_id}:{command.unit_id}",
            "polling_mode": "read_only_fc03",
            "modbus_writes": "none",
            "hardware_writes": "none",
            "reason": None,
        }

    def health(self, *, node_id: str, target_ids: list[str]) -> dict[str, object]:
        raise AssertionError("a controller without probes has no polling target to verify")


def _as_section_controller_without_probes(database: Database) -> None:
    with Session(database.engine) as db, db.begin():
        row = db.get(EquipmentCommissioningSession, "session-1")
        row.profile_id = "dixell-xjp60d-sections-0"
        row.profile_version = "dixell-xjp60d-sections-v1-0"
        row.manufacturer = "Dixell"
        row.model = "XJP60D"
        row.unit_id = 13
        row.display_name = "К.117"
        row.target_equipment_key = None
        preflight = db.get(EquipmentCommissioningPreflightAttempt, "preflight-1")
        preflight.evidence = {
            **preflight.evidence,
            "unit_id": 13,
            "profile_id": "dixell-xjp60d-sections-0",
            "profile_version": "dixell-xjp60d-sections-v1-0",
            "evidence_level": "partially_verified",
        }
        preflight.evidence_level = "partially_verified"


def test_controller_without_probes_is_activated_without_waiting_for_telemetry(tmp_path: Path) -> None:
    database = _database(tmp_path)
    _as_section_controller_without_probes(database)
    fake = FakeNoProbeActivationClient(database, persist_telemetry=False)
    result = _service(database, fake).run(
        "session-1", organization_id=ORG, expected_version=2,
        idempotency_key="activate-k117", actor_subject="engineer",
        started_audit_event=_audit("equipment.commissioning.activation.started"),
        completed_audit_event=_audit("equipment.commissioning.activation.completed"),
        binding_audit_event=_audit("equipment.controller_binding.updated"),
    )
    assert result.state == "active"
    assert result.plan["profile_id"] == "dixell-xjp60d-sections-0"
    assert result.plan["telemetry_equipment_id"] == "XJP60D-S:rs485-main:13"
    assert result.evidence["activation"]["target_ids"] == []
    assert result.evidence["telemetry"] == {"status": "not_required", "reason": "controller_without_probes"}
    assert result.evidence["binding"]["kind"] == "standalone_instrument"
    assert result.evidence["modbus_writes"] == "none"
    with Session(database.engine) as db:
        assert db.get(EquipmentCommissioningSession, "session-1").lifecycle == "active"
        assert db.query(RefrigerationControllerBinding).count() == 0


def test_only_a_controller_without_probes_may_report_no_polling_target() -> None:
    def command(profile_id: str, version: str) -> DeviceAgentActivationCommand:
        return DeviceAgentActivationCommand(
            activation_id="activation-1", action="activate", node_id="edge-01", bus_id="rs485-main",
            stable_transport_identifier="/dev/serial/by-id/usb-test", unit_id=13,
            profile_id=profile_id, profile_version=version,
        )

    def evidence(profile_id: str, version: str, target_ids: list[str]) -> dict[str, object]:
        return {
            "schema_version": 1, "activation_id": "activation-1", "state": "active", "node_id": "edge-01",
            "bus_id": "rs485-main", "stable_transport_identifier": "/dev/serial/by-id/usb-test", "unit_id": 13,
            "profile_id": profile_id, "profile_version": version, "device_id": "xjp60d-sections:rs485-main:13",
            "target_ids": target_ids, "registry_revision": 58, "telemetry_source": "dixell-xjp60d-sections",
            "telemetry_equipment_id": "XJP60D-S:rs485-main:13", "polling_mode": "read_only_fc03",
            "modbus_writes": "none", "hardware_writes": "none",
        }

    none = ("dixell-xjp60d-sections-0", "dixell-xjp60d-sections-v1-0")
    two = ("dixell-xjp60d-sections-2", "dixell-xjp60d-sections-v1-2")
    one_target = ["xjp60d-sections:rs485-main:13-S01"]
    assert validate_activation_evidence(evidence(*none, []), command(*none))["target_ids"] == []
    with pytest.raises(DeviceAgentActivationError):
        validate_activation_evidence(evidence(*none, one_target), command(*none))
    with pytest.raises(DeviceAgentActivationError):
        validate_activation_evidence(evidence(*two, []), command(*two))
    assert validate_activation_evidence(evidence(*two, one_target), command(*two))["target_ids"] == one_target


def test_catalog_offers_the_section_profile_without_probes() -> None:
    from app.commissioning.catalog import profile_unit_ids, section_probe_count, supported_profile

    profile = supported_profile("dixell-xjp60d-sections-0")
    assert profile is not None and profile.activation_supported
    assert profile.version == "dixell-xjp60d-sections-v1-0"
    assert "без датчиків" in profile.display_name
    assert section_probe_count("dixell-xjp60d-sections-0") == 0
    assert section_probe_count("dixell-xjp60d-sections-7") is None
    assert list(profile_unit_ids("dixell-xjp60d-sections-0", 13)) == list(range(13, 19))
