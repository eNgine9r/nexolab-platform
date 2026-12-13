"""Exercise the session routes with an installation-scoped, mutable option source."""

from dataclasses import replace
from datetime import UTC, datetime, timedelta
from pathlib import Path

import pytest

from app.contracts import TelemetryEvent
from app.security.authentication import VerifiedIdentityClaims
from app.security.authorization import Role
from app.sessions.commissioned_options import CommissionedSessionOptions
from app.sessions.production_contract import PRODUCTION_CHANNELS, ProductionChannel
from tests import test_session_api_organization_scope as secured
from tests.test_session_configuration import (
    apply_production_bindings,
    build_client,
    create_session,
    transition,
)
from tests.test_session_telemetry_attribution import event, persist, session_history


OPTIONS = "/api/v1/sessions/binding-options/production"
SECTION = ProductionChannel(
    "edge-01", "XJP60D-S:bus-a:7.2", "bus-a:7.2-S01", "temperature.probe", "degC",
    "dixell-xjp60d-sections", "dixell-xjp60d-sections-v1-6", "section-01", 256,
)
OTHER = replace(SECTION, equipment_id="XJP60D-S:bus-b:7.2", channel_id="bus-b:7.2-S01")
METER = ProductionChannel(
    "edge-01", "SDM120M:commissioning-0123456789abcdef:1",
    "commissioning-0123456789abcdef:1-voltage", "electrical.voltage", "V",
    "eastron-sdm120m", "eastron-sdm120m-fc04-v1", "voltage", 0,
)


def sample(option: ProductionChannel, at: datetime, **changes) -> TelemetryEvent:
    reading = event(
        captured_at=at,
        equipment_id=option.equipment_id,
        channel_id=option.channel_id,
        metric=option.metric,
        unit=option.unit,
        value=12000 if option.analog_mode is not None else 12,
    )
    return reading.model_copy(update={
        "source": option.device_type,
        "raw_status": option.analog_mode,
        "raw_value": int(reading.value),
        **changes,
    })


def public_fields(option: ProductionChannel) -> dict:
    return {
        "node_id": option.node_id,
        "equipment_id": option.equipment_id,
        "channel_id": option.channel_id,
        "metric": option.metric,
        "unit": option.unit,
        **({"analog_mode": option.analog_mode} if option.analog_mode is not None else {}),
        "device_type": option.device_type,
        "profile_version": option.profile_version,
        "register_key": option.register_key,
        "register_address": option.register_address,
    }


def command(option: ProductionChannel = SECTION) -> dict:
    return {
        "actor_id": "spoofed-browser-actor",
        "node_id": option.node_id,
        "equipment_id": option.equipment_id,
        "channel_id": option.channel_id,
        "metric": option.metric,
        "unit": option.unit,
        **({"analog_mode": option.analog_mode} if option.analog_mode is not None else {}),
        "binding_metadata": {
            "profile_version": "tampered", "register_address": 0, "analog_mode": 7, "extra": True,
        },
    }


@pytest.fixture
def options(monkeypatch: pytest.MonkeyPatch) -> list[ProductionChannel]:
    # The resolver has separate registry tests. Here real JWT/SQLite handlers see
    # the options change between selection, saving, replay and a later restart.
    monkeypatch.setenv("COMMISSIONING_DEVICE_AGENT_BASE_URL", "http://localhost:8081")
    current = [SECTION, OTHER]
    monkeypatch.setattr(CommissionedSessionOptions, "__call__", lambda self, org: tuple(current))
    return current


def test_binding_checks_current_options_and_full_identity(tmp_path: Path, options: list) -> None:
    with build_client(tmp_path) as client:
        session_id = create_session(client, number="MUTABLE")
        path = f"/api/v1/sessions/{session_id}/bindings"
        assert client.get(OPTIONS).json() == [public_fields(SECTION), public_fields(OTHER)]
        for key, patch in (
            ("unit", {"unit": "V"}),
            ("missing-unit", {"unit": None}),
            ("node", {"node_id": "outside"}),
            ("equipment", {"equipment_id": OTHER.equipment_id}),
            ("channel", {"channel_id": OTHER.channel_id}),
            ("metric", {"metric": "temperature.internal"}),
        ):
            refused = client.post(
                path, headers={"Idempotency-Key": key}, json={**command(), **patch}
            )
            assert refused.status_code == 409
            assert refused.json()["detail"]["code"] == (
                "binding_unit_mismatch" if "unit" in patch else "unknown_production_channel"
            )
        options.clear()
        assert client.get(OPTIONS).json() == []
        for channel in (SECTION, PRODUCTION_CHANNELS[0]):
            refused = client.post(
                path, headers={"Idempotency-Key": "removed"}, json=command(channel)
            )
            assert refused.status_code == 409
        assert client.get(path).json() == []


def test_analog_snapshot_uses_the_current_server_mode(tmp_path: Path, options: list) -> None:
    option = ProductionChannel(
        "edge-01", "WAVESHARE-8AI:commissioning-abcdef0123456789:1",
        "commissioning-abcdef0123456789:1-ai-2", "analog.input", "mV",
        "waveshare-analog-input-8ch-b-v3", "waveshare-modbus-rtu-analog-input-8ch-b-v3-readonly-v1",
        "ai-2", 1, analog_mode=0,
    )
    options[:] = [option]
    with build_client(tmp_path) as client:
        session_id = create_session(client, number="ANALOG")
        root = f"/api/v1/sessions/{session_id}"
        assert client.get(OPTIONS).json() == [public_fields(option)]
        options[:] = [replace(option, unit="uA", analog_mode=3)]
        key = {"Idempotency-Key": "analog"}
        stale = client.post(f"{root}/bindings", headers=key, json=command(option))
        assert stale.status_code == 409
        assert stale.json()["detail"]["code"] == "binding_unit_mismatch"
        for mode, status in ((2, 409), (None, 409), (False, 422), (5, 422)):
            stale = client.post(
                f"{root}/bindings", headers=key,
                json={**command(options[0]), "analog_mode": mode},
            )
            assert stale.status_code == status, stale.text
        added = client.post(f"{root}/bindings", headers=key, json=command(options[0]))
        assert added.status_code == 201, added.text
        assert added.json()["binding"]["binding_metadata"] == options[0].metadata
        replay = client.post(
            f"{root}/bindings", headers=key, json=command(replace(options[0], analog_mode=2)),
        )
        assert replay.status_code == 409
        assert replay.json()["detail"]["code"] == "idempotency_key_reused"
        transition(client, session_id, "prepare", key="prepare")
        transition(client, session_id, "start", key="start")
        snapshot = client.get(f"{root}/configuration").json()["active_snapshot"]
        binding = snapshot["payload"]["bindings"][0]
        assert binding["metadata"]["analog_mode"] == 3
        assert binding["unit"] == "uA"
        at = datetime.now(UTC)
        correct = sample(options[0], at)
        assert persist(client, correct)
        for offset, changes in enumerate((
            {"raw_status": 2},  # 0–20 mA and 4–20 mA both use uA
            {"raw_status": None},
            {"unit": "mV"},
            {"source": "unexpected-source"},
        ), start=1):
            other = sample(options[0], at + timedelta(milliseconds=offset), **changes)
            assert persist(client, other)
            assert client.app.state.database.context_for_event(str(other.event_id)) is None
        records = session_history(
            client, session_id, from_at=at - timedelta(seconds=1), to_at=at + timedelta(seconds=1)
        )
        assert [row["event_id"] for row in records] == [str(correct.event_id)]


def test_committed_binding_survives_retirement_and_restart(tmp_path: Path, options: list) -> None:
    with build_client(tmp_path) as client:
        session_id = create_session(client, number="SCOPED")
        root = f"/api/v1/sessions/{session_id}"
        path = f"{root}/bindings"
        key = {"Idempotency-Key": "selection"}
        created = client.post(path, headers=key, json=command())
        assert created.status_code == 201, created.text
        assert created.json()["binding"]["binding_metadata"] == SECTION.metadata
        transition(client, session_id, "prepare", key="prepare")
        transition(client, session_id, "start", key="start")
        snapshot = client.get(f"{root}/configuration").json()["active_snapshot"]
        assert snapshot["payload"]["bindings"][0]["metadata"] == SECTION.metadata
        assert snapshot["payload"]["production_contract"]["complete"] is False
        at = datetime.now(UTC)
        for channel in (SECTION, OTHER):
            assert persist(client, sample(channel, at))
        assert persist(client, sample(SECTION, at, unit="K"))
        assert persist(client, sample(SECTION, at, source="unexpected-source"))

    options.clear()
    with build_client(tmp_path) as client:
        assert client.get(OPTIONS).json() == []
        replay = client.post(path, headers=key, json=command())
        assert replay.status_code == 201
        assert replay.json()["replayed"] is True
        assert replay.json()["event"]["id"] == created.json()["event"]["id"]
        for conflict in (command(OTHER), {**command(), "unit": "V"}, {**command(), "unit": None}):
            refused = client.post(path, headers=key, json=conflict)
            assert refused.status_code == 409
            assert refused.json()["detail"]["code"] == "idempotency_key_reused"
        assert client.get(f"{root}/configuration").json()["active_snapshot"] == snapshot
        records = session_history(
            client, session_id, from_at=at - timedelta(seconds=1), to_at=at + timedelta(seconds=1)
        )
        assert [item["channel_id"] for item in records] == [SECTION.channel_id]


def test_meter_sample_must_use_frozen_source_and_unit(tmp_path: Path, options: list) -> None:
    options[:] = [METER]
    with build_client(tmp_path) as client:
        session_id = create_session(client, number="METER")
        created = client.post(
            f"/api/v1/sessions/{session_id}/bindings",
            headers={"Idempotency-Key": "meter"}, json=command(METER),
        )
        assert created.status_code == 201, created.text
        transition(client, session_id, "prepare", key="prepare")
        transition(client, session_id, "start", key="start")
        at = datetime.now(UTC)
        for changes in ({}, {"source": "unexpected-source"}, {"unit": "kV"}):
            reading = sample(METER, at, **changes)
            assert persist(client, reading)
            context = client.app.state.database.context_for_event(str(reading.event_id))
            assert (context is None) == bool(changes)


def test_legacy_user_metadata_cannot_enable_commissioned_checks(tmp_path: Path) -> None:
    with build_client(tmp_path) as client:
        session_id = create_session(client, number="OLD")
        created = client.post(
            f"/api/v1/sessions/{session_id}/bindings",
            headers={"Idempotency-Key": "legacy"}, json=command(PRODUCTION_CHANNELS[0]),
        )
        assert created.status_code == 201, created.text
        assert created.json()["binding"]["binding_metadata"]["analog_mode"] == 7
        transition(client, session_id, "prepare", key="prepare")
        transition(client, session_id, "start", key="start")
        reading = event(captured_at=datetime.now(UTC))
        assert persist(client, reading)
        context = client.app.state.database.context_for_event(str(reading.event_id))
        assert context is not None and context.session_id == session_id


def test_legacy_preset_stays_independent_of_new_choices(tmp_path: Path, options: list) -> None:
    with build_client(tmp_path) as client:
        session_id = create_session(client, number="REFERENCE")
        applied = apply_production_bindings(client, session_id, key="reference")
        assert len(applied["bindings"]) == applied["expected_series_count"] == 34
        assert not any(row["equipment_id"] == SECTION.equipment_id for row in applied["bindings"])
        transition(client, session_id, "prepare", key="prepare")
        transition(client, session_id, "start", key="start")
        path = f"/api/v1/sessions/{session_id}/configuration"
        snapshot = client.get(path).json()["active_snapshot"]
        assert snapshot["payload"]["production_contract"]["complete"] is True
    options.clear()
    with build_client(tmp_path) as client:
        assert client.get(OPTIONS).json() == []
        assert client.get(path).json()["active_snapshot"] == snapshot


def test_only_authenticated_scope_can_resolve_and_bind(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("COMMISSIONING_DEVICE_AGENT_BASE_URL", "http://localhost:8081")
    seen = []

    def scoped_options(self, organization_id: str) -> tuple[ProductionChannel, ...]:
        seen.append(organization_id)
        return (SECTION,) if organization_id == secured.ORGANIZATION_A else ()

    monkeypatch.setattr(CommissionedSessionOptions, "__call__", scoped_options)
    with secured.build_client(tmp_path / "scope.db") as client:
        a = secured.headers("engineer-a", secured.ORGANIZATION_A)
        b = secured.headers("engineer-b", secured.ORGANIZATION_B)
        client.app.state.security_repository.provision_membership(
            organization_id=secured.ORGANIZATION_A,
            claims=VerifiedIdentityClaims(provider="scope-test-oidc", subject="reader"),
            roles={Role.VIEWER},
        )
        viewer = secured.headers("reader", secured.ORGANIZATION_A)
        assert client.get(
            OPTIONS, headers={"X-Organization-ID": secured.ORGANIZATION_A}
        ).status_code == 401
        assert client.get(
            OPTIONS, headers=secured.headers("engineer-b", secured.ORGANIZATION_A)
        ).status_code == 403
        assert seen == []
        assert client.get(OPTIONS, headers=viewer).json() == [public_fields(SECTION)]
        assert client.get(OPTIONS, headers=b).json() == []
        created = client.post(
            "/api/v1/sessions", headers={**a, "Idempotency-Key": "new"}, json=secured.create_payload()
        )
        assert created.status_code == 201, created.text
        path = f"/api/v1/sessions/{created.json()['session']['id']}/bindings"
        key = {"Idempotency-Key": "bind"}
        assert client.post(path, headers={**viewer, **key}, json=command()).status_code == 403
        assert seen == [secured.ORGANIZATION_A, secured.ORGANIZATION_B]
        bound = client.post(path, headers={**a, **key}, json=command())
        assert bound.status_code == 201, bound.text
        assert bound.json()["event"]["actor_id"] == "engineer-a"
        assert seen[-1] == secured.ORGANIZATION_A
        assert client.post(path, headers={**b, **key}, json=command()).status_code == 404


def test_reopen_preserves_historical_unit(tmp_path: Path, options: list) -> None:
    voltage = ProductionChannel(
        "edge-01", "WAVESHARE-8AI:commissioning-abcdef0123456789:1",
        "commissioning-abcdef0123456789:1-ai-2", "analog.input", "mV",
        "waveshare-analog-input-8ch-b-v3", "waveshare-modbus-rtu-analog-input-8ch-b-v3-readonly-v1",
        "ai-2", 1, analog_mode=0,
    )
    options[:] = [voltage]
    with build_client(tmp_path) as client:
        session_id = create_session(client, number="ANALOG-REOPEN")
        path = f"/api/v1/sessions/{session_id}/bindings"
        saved = client.post(path, headers={"Idempotency-Key": "voltage"}, json=command(voltage))
        assert saved.status_code == 201
        binding_id = saved.json()["binding"]["id"]
        removed = client.post(
            f"{path}/{binding_id}/remove",
            headers={"Idempotency-Key": "release"}, json={"actor_id": "test"},
        )
        assert removed.status_code == 200
        original = client.get(path, params={"include_released": True}).json()
        assert len(original) == 1 and original[0]["released_at"]
        options[:] = [replace(voltage, unit="uA", analog_mode=3)]
        denied = client.post(path, headers={"Idempotency-Key": "current"}, json=command(options[0]))
        assert denied.status_code == 409
        assert denied.json()["detail"]["code"] == "binding_historical_unit_mismatch"
        assert client.get(path, params={"include_released": True}).json() == original
        options[:] = [replace(voltage, analog_mode=1)]
        reopened = client.post(path, headers={"Idempotency-Key": "reopen"}, json=command(options[0]))
        assert reopened.status_code == 201
        assert reopened.json()["binding"]["id"] == binding_id
        assert reopened.json()["binding"]["binding_metadata"]["analog_mode"] == 1
