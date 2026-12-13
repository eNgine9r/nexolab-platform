"""Instrument eligibility uses the registry, commissioning record and current reading together."""
from datetime import UTC, datetime, timedelta

import pytest
from sqlalchemy.orm import Session

from app.commissioning.models import EquipmentCommissioningSession
from app.db import Base, Database, TelemetryLatest
from app.model_registry import register_models
from app.nodes.models import CentralNode
from app.refrigeration.commissioned_channels import LocalCommissionedTemperatureReader
from app.sessions.commissioned_options import CommissionedSessionOptions
from app.sessions.commissioned_profiles import profile_candidates
from tests.test_commissioned_profiles import NODE, registry


ORG = "installation"
FAMILIES = ("xjp60d", "sdm120", "sdm120", "waveshare_8ai")


def node(org):
    return CentralNode(
        id=org, organization_id=org, node_id=NODE,
        display_name="Bench", state="active", created_by="test",
    )


def enrollment(item, key):
    return EquipmentCommissioningSession(
        id=key, organization_id=ORG, create_idempotency_key=key,
        create_fingerprint_sha256="1" * 64, lifecycle="active",
        device_class="instrument", manufacturer="Lab", model="Fixture",
        profile_id=item.profile_id, profile_version=item.spec.profile_version,
        transport_kind="modbus_rtu", node_id=NODE, bus_id=item.bus_id,
        unit_id=item.unit_id, created_by="test", updated_by="test",
    )


@pytest.fixture
def installation(monkeypatch):
    register_models()
    database = Database("sqlite://")
    Base.metadata.create_all(database.engine)
    snapshot = {"schema_version": 2, "revision": 8, "devices": [], "buses": [], "targets": []}
    config = {"node_id": NODE, "registry_revision": 8}
    reader = LocalCommissionedTemperatureReader("http://localhost:8081")
    endpoints = {
        "/api/v1/acquisition-registry": snapshot,
        "/api/v1/xjp60d/configuration": config,
    }
    monkeypatch.setattr(reader, "_read", endpoints.__getitem__)
    service = CommissionedSessionOptions(database, reader, ORG)
    with Session(database.engine, expire_on_commit=False) as session:
        session.add(node(ORG))
        now = datetime.now(UTC)
        records, readings = [], []
        for i, family in enumerate(FAMILIES):
            sample = registry(family, bus=f"commissioning-{i:016x}")
            for key in ("devices", "buses", "targets"):
                snapshot[key].extend(sample[key])
            candidates = profile_candidates(sample, NODE)
            records.append(enrollment(candidates[0], str(i)))
            for item in candidates:
                n = len(readings) + 1
                analog = item.input_number is not None
                readings.append(TelemetryLatest(
                    sample_id=n, event_id=f"sample-{n}", node_id=NODE,
                    captured_at=now, received_at=now, equipment_id=item.spec.equipment_id,
                    channel_id=item.spec.channel_id, metric=item.spec.metric,
                    source=item.source, quality="valid", value=25,
                    unit="mV" if analog else item.spec.unit,
                    raw_status=0 if analog else None, raw_value=25 if analog else None,
                ))
        session.add_all(records + readings)
        session.commit()
        yield service, session, records, readings, snapshot, config
    database.engine.dispose()


def test_live_options_and_retirement(installation):
    service, session, _, readings, snapshot, config = installation
    all_options = service(ORG)
    assert len(all_options) == len({o.identity for o in all_options}) == 30
    assert all_options[6].equipment_id != all_options[14].equipment_id
    assert all_options[6].metric == all_options[14].metric == "electrical.voltage"
    assert all(o.unit == "mV" and o.metadata["analog_mode"] == 0 for o in all_options[-8:])
    readings[-1].quality = readings[-2].quality = "unknown"
    session.commit()
    assert service(ORG) == all_options[:-2]
    snapshot["devices"][0]["lifecycle"] = "retired"
    assert service(ORG) == all_options[6:-2]
    config["registry_revision"] += 1
    assert not service(ORG)


def test_unowned_unavailable_or_ambiguous_resources_fail_closed(installation, monkeypatch):
    service, session, records, _, snapshot, _ = installation
    assert not service("unrelated")
    all_options = service(ORG)
    records[0].profile_version = "unconfirmed"
    records[1].lifecycle = "draft"
    records[2].cancelled_at = datetime.now(UTC)
    session.commit()
    assert service(ORG) == all_options[-8:]
    session.add(enrollment(profile_candidates(snapshot, NODE)[-1], "duplicate"))
    session.commit()
    assert not service(ORG)
    records[0].profile_version = all_options[0].profile_version
    session.commit()
    assert service(ORG) == all_options[:6]
    session.add(node("duplicate-node"))
    session.commit()
    assert not service(ORG)

    def unavailable():
        raise TimeoutError

    monkeypatch.setattr(service._reader, "session_registry", unavailable)
    assert not service(ORG)


def test_only_fresh_exact_readings_per_channel(installation):
    service, session, _, readings, _, _ = installation
    all_options = service(ORG)
    readings[0].source = "unexpected"
    readings[1].quality = "invalid"
    readings[2].value = float("inf")
    readings[3].captured_at += timedelta(minutes=1)
    readings[4].captured_at -= timedelta(minutes=1)
    readings[5].unit = "degF"
    readings[6].metric = "unknown"
    readings[7].value = None
    readings[8].captured_at -= timedelta(minutes=1)
    readings[8].stale_after_seconds = 180
    session.commit()
    assert service(ORG) == all_options[8:]


@pytest.mark.parametrize("mode,unit,value,accepted", [
    (0, "mV", 10000, True), (1, "mV", 1999, False), (1, "mV", 2000, True),
    (2, "uA", 0, True), (3, "uA", 4000, True), (3, "uA", 3999, False),
    (3, "mV", 5000, False), (4, "count", 65535, True), (4, "count", 65536, False),
    (None, "mV", 500, False), (9, "raw", 1, False),
])
def test_analog_mode_native_range_and_raw_value(installation, mode, unit, value, accepted):
    service, session, _, readings, _, _ = installation
    row = readings[-1]
    row.raw_status, row.unit = mode, unit
    row.raw_value = row.value = value
    session.commit()
    matches = [o for o in service(ORG) if o.channel_id == row.channel_id]
    assert bool(matches) is accepted
    if accepted:
        assert matches[0].unit == unit
        assert matches[0].metadata["analog_mode"] == mode
        row.raw_value += 1
        session.commit()
        assert all(o.channel_id != row.channel_id for o in service(ORG))


def test_grants_and_session_node_are_checked_before_attaching(tmp_path, monkeypatch):
    from sqlalchemy import delete

    from app.security.authorization import Permission
    from app.security.models import SecurityMembershipPermission
    from tests import test_session_api_organization_scope as secured
    from tests.test_commissioned_binding_options_api import OPTIONS, SECTION, command

    monkeypatch.setenv("COMMISSIONING_DEVICE_AGENT_BASE_URL", "http://localhost:8081")
    monkeypatch.setattr(CommissionedSessionOptions, "__call__", lambda self, org: (SECTION,))
    with secured.build_client(tmp_path / "grants.db") as client:
        headers = secured.headers("engineer-a", secured.ORGANIZATION_A)
        created = client.post(
            "/api/v1/sessions", headers={**headers, "Idempotency-Key": "create"},
            json={**secured.create_payload(), "node_id": "different-node"},
        )
        assert created.status_code == 201, created.text
        path = f"/api/v1/sessions/{created.json()['session']['id']}/bindings"
        request = {"headers": {**headers, "Idempotency-Key": "bind"}, "json": command()}
        assert client.post(path, **request).status_code == 409
        with Session(client.app.state.database.engine) as session:
            session.execute(delete(SecurityMembershipPermission).where(
                SecurityMembershipPermission.permission == Permission.READ_TELEMETRY.value
            ))
            session.commit()
        assert client.get(OPTIONS, headers=headers).status_code == 403
        assert client.post(path, **request).status_code == 403
