"""#1936: instrument identity and calibration status are frozen at session start; expired calibration blocks it."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from pathlib import Path

from fastapi.testclient import TestClient

from app.config import Settings
from app.instrumentation.repository import InstrumentationRepository
from app.instrumentation.schemas import (
    AcquisitionSourceAppendRequest,
    AnalogScalingProfileAppendRequest,
    CalibrationAppendRequest,
    InstrumentCreate,
    SignalCreate,
)
from app.main import create_app

ORGANIZATION_ID = "00000000-0000-0000-0000-000000000001"
BASE = datetime(2026, 11, 1, 8, 0, tzinfo=UTC)


def build_client(tmp_path: Path) -> TestClient:
    return TestClient(
        create_app(
            Settings(
                database_url=f"sqlite:///{tmp_path / 'instrument-evidence.db'}",
                auto_create_schema=True,
                mqtt_enabled=False,
                retention_enabled=False,
            )
        )
    )


def register_probe(
    client: TestClient,
    *,
    calibration_state: str | None,
    scaling_scope: str | None = None,
    scope_calibration_state: str | None = None,
) -> str:
    repository = InstrumentationRepository(client.app.state.database)
    instrument = repository.create_instrument(
        InstrumentCreate(
            inventory_key="PROBE-106-03",
            display_name="Probe 106-03",
            instrument_kind="temperature_probe",
            serial_number="SN-10603",
        ),
        actor_id="test-suite",
        organization_id=ORGANIZATION_ID,
    )
    signal = repository.create_signal(
        instrument.id,
        SignalCreate(
            business_key="PROBE-106-03.T",
            display_name="Temperature",
            physical_quantity="temperature",
            engineering_unit="degC",
        ),
        actor_id="test-suite",
        organization_id=ORGANIZATION_ID,
    )
    source = repository.append_acquisition_source(
        instrument.id,
        signal.id,
        AcquisitionSourceAppendRequest(
            node_id="edge-01",
            equipment_id="K106",
            channel_id="106-03",
            metric="temperature.probe",
            unit="degC",
            valid_from=BASE - timedelta(days=30),
        ),
        actor_id="test-suite",
        organization_id=ORGANIZATION_ID,
    )
    if scaling_scope is not None:
        repository.append_analog_scaling_profile(
            instrument.id,
            signal.id,
            AnalogScalingProfileAppendRequest(
                raw_unit="mA",
                raw_min="4",
                raw_max="20",
                engineering_min="-50",
                engineering_max="50",
                engineering_unit="degC",
                acquisition_source_id=source.id,
                calibration_scope=scaling_scope,
                effective_from=BASE - timedelta(days=20),
            ),
            actor_id="test-suite",
            organization_id=ORGANIZATION_ID,
        )
        repository.append_calibration(
            instrument.id,
            CalibrationAppendRequest(
                calibration_scope=scaling_scope,
                state=scope_calibration_state,
                valid_from=BASE - timedelta(days=10),
                certificate_reference="CERT-SCOPE-7",
            ),
            actor_id="test-suite",
            organization_id=ORGANIZATION_ID,
        )
    if calibration_state is not None:
        repository.append_calibration(
            instrument.id,
            CalibrationAppendRequest(
                state=calibration_state,
                valid_from=BASE - timedelta(days=10),
                certificate_reference="CERT-2026-0042",
            ),
            actor_id="test-suite",
            organization_id=ORGANIZATION_ID,
        )
    return instrument.id


def prepare_session(client: TestClient, number: str) -> str:
    created = client.post(
        "/api/v1/sessions",
        headers={"Idempotency-Key": f"create-{number}"},
        json={
            "session_number": number,
            "title": "Instrument evidence",
            "test_object": "K106",
            "node_id": "edge-01",
            "actor_id": "operator-1",
            "occurred_at": BASE.isoformat(),
        },
    )
    assert created.status_code == 201, created.text
    session_id = created.json()["session"]["id"]
    binding = client.post(
        f"/api/v1/sessions/{session_id}/bindings",
        headers={"Idempotency-Key": f"binding-{number}"},
        json={
            "actor_id": "operator-1",
            "occurred_at": (BASE + timedelta(seconds=5)).isoformat(),
            "node_id": "edge-01",
            "equipment_id": "K106",
            "channel_id": "106-03",
            "metric": "temperature.probe",
            "unit": "degC",
        },
    )
    assert binding.status_code == 201, binding.text
    prepared = client.post(
        f"/api/v1/sessions/{session_id}/prepare",
        headers={"Idempotency-Key": f"prepare-{number}"},
        json={"actor_id": "operator-1", "occurred_at": (BASE + timedelta(seconds=10)).isoformat()},
    )
    assert prepared.status_code == 200, prepared.text
    return session_id


def start(client: TestClient, session_id: str):
    return client.post(
        f"/api/v1/sessions/{session_id}/start",
        headers={"Idempotency-Key": f"start-{session_id}"},
        json={"actor_id": "operator-1", "occurred_at": (BASE + timedelta(minutes=1)).isoformat()},
    )


def snapshot_evidence(client: TestClient, session_id: str) -> dict:
    configuration = client.get(f"/api/v1/sessions/{session_id}/configuration")
    assert configuration.status_code == 200, configuration.text
    snapshot = configuration.json()["snapshots"][-1]
    return snapshot["payload"]["instrument_evidence"]


def test_a_valid_calibration_is_frozen_with_the_instrument_identity(tmp_path: Path) -> None:
    with build_client(tmp_path) as client:
        instrument_id = register_probe(client, calibration_state="valid")
        session_id = prepare_session(client, "NXL-INSTR-001")
        started = start(client, session_id)
        assert started.status_code == 200, started.text
        evidence = snapshot_evidence(client, session_id)
        assert evidence["version"] == "nexolab.session-instrument-evidence.v1"
        assert (evidence["blocked_count"], evidence["warning_count"]) == (0, 0)
        [item] = evidence["items"]
        assert item["verdict"] == "ok"
        assert item["instrument"]["id"] == instrument_id
        assert item["instrument"]["serial_number"] == "SN-10603"
        assert item["calibration"]["state"] == "valid"
        assert item["calibration"]["certificate_reference"] == "CERT-2026-0042"


def test_an_expired_calibration_blocks_the_start(tmp_path: Path) -> None:
    with build_client(tmp_path) as client:
        register_probe(client, calibration_state="expired")
        session_id = prepare_session(client, "NXL-INSTR-002")
        refused = start(client, session_id)
        assert refused.status_code == 409, refused.text
        assert refused.json()["detail"]["code"] == "instrument_calibration_invalid"
        assert "Probe 106-03" in refused.json()["detail"]["message"]
        assert client.get(f"/api/v1/sessions/{session_id}").json()["state"] == "ready"


def test_an_unregistered_channel_starts_with_a_recorded_warning(tmp_path: Path) -> None:
    with build_client(tmp_path) as client:
        session_id = prepare_session(client, "NXL-INSTR-003")
        started = start(client, session_id)
        assert started.status_code == 200, started.text
        evidence = snapshot_evidence(client, session_id)
        [item] = evidence["items"]
        assert (item["status"], item["verdict"]) == ("unregistered", "warning")
        assert evidence["warning_count"] == 1


def test_the_scaling_profile_scope_is_checked_before_the_instrument_scope(tmp_path: Path) -> None:
    with build_client(tmp_path) as client:
        register_probe(
            client,
            calibration_state="valid",
            scaling_scope="temperature",
            scope_calibration_state="revoked",
        )
        session_id = prepare_session(client, "NXL-INSTR-004")
        refused = start(client, session_id)
        assert refused.status_code == 409, refused.text
        assert refused.json()["detail"]["code"] == "instrument_calibration_invalid"
