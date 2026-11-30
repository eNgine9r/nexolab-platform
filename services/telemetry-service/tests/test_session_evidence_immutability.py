"""#1937: session evidence is immutable in the database; binding intervals are kept; metadata edits are audited."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from pathlib import Path
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import text
from sqlalchemy.exc import DatabaseError

from app.config import Settings
from app.contracts import TelemetryEvent
from app.main import create_app

BASE = datetime(2026, 11, 2, 8, 0, tzinfo=UTC)


def build_client(tmp_path: Path) -> TestClient:
    return TestClient(
        create_app(
            Settings(
                database_url=f"sqlite:///{tmp_path / 'evidence.db'}",
                auto_create_schema=True,
                mqtt_enabled=False,
                retention_enabled=False,
            )
        )
    )


def post(client: TestClient, path: str, key: str, payload: dict, status: int) -> dict:
    response = client.post(path, headers={"Idempotency-Key": key}, json=payload)
    assert response.status_code == status, response.text
    return response.json()


def command(at: datetime) -> dict:
    return {"actor_id": "operator-1", "actor_source": "test", "occurred_at": at.isoformat()}


def binding_payload(at: datetime) -> dict:
    return {
        **command(at),
        "node_id": "edge-01",
        "equipment_id": "K106",
        "channel_id": "106-03",
        "metric": "temperature.probe",
        "unit": "degC",
    }


def running_session_with_sample(client: TestClient, number: str) -> tuple[str, str, str]:
    session_id = post(
        client,
        "/api/v1/sessions",
        f"create-{number}",
        {"session_number": number, "title": "Evidence", "test_object": "K106", "node_id": "edge-01", **command(BASE)},
        201,
    )["session"]["id"]
    binding_id = post(
        client, f"/api/v1/sessions/{session_id}/bindings", f"bind-{number}", binding_payload(BASE), 201
    )["binding"]["id"]
    post(client, f"/api/v1/sessions/{session_id}/prepare", f"prepare-{number}", command(BASE + timedelta(seconds=5)), 200)
    post(client, f"/api/v1/sessions/{session_id}/start", f"start-{number}", command(BASE + timedelta(seconds=10)), 200)
    sample = TelemetryEvent(
        event_id=uuid4(),
        node_id="edge-01",
        captured_at=BASE + timedelta(seconds=20),
        metric="temperature.probe",
        value=4.2,
        unit="degC",
        quality="valid",
        source="evidence-test",
        equipment_id="K106",
        channel_id="106-03",
    )
    assert client.app.state.database.persist(sample, sample.normalized_payload()) is True
    return session_id, binding_id, str(sample.event_id)


def refused(client: TestClient, statement: str, **params: object) -> None:
    with pytest.raises(DatabaseError):
        with client.app.state.database.engine.begin() as connection:
            connection.execute(text(statement), params)


def test_session_evidence_rows_cannot_be_rewritten_or_deleted(tmp_path: Path) -> None:
    with build_client(tmp_path) as client:
        session_id, binding_id, event_id = running_session_with_sample(client, "NXL-EVID-001")
        engine = client.app.state.database.engine
        with engine.connect() as connection:
            assert connection.execute(
                text("SELECT count(*) FROM telemetry_session_contexts WHERE telemetry_event_id = :id"), {"id": event_id}
            ).scalar_one() == 1

        refused(client, "DELETE FROM telemetry_samples WHERE event_id = :id", id=event_id)
        refused(client, "UPDATE telemetry_samples SET value = 99 WHERE event_id = :id", id=event_id)
        refused(client, "UPDATE telemetry_session_contexts SET stage_id = NULL WHERE telemetry_event_id = :id", id=event_id)
        refused(client, "DELETE FROM telemetry_session_contexts WHERE telemetry_event_id = :id", id=event_id)
        refused(client, "UPDATE session_config_snapshots SET source = 'forged' WHERE session_id = :id", id=session_id)
        refused(client, "DELETE FROM session_config_snapshots WHERE session_id = :id", id=session_id)
        refused(client, "DELETE FROM session_channel_bindings WHERE id = :id", id=binding_id)
        refused(client, "UPDATE session_channel_bindings SET channel_id = '106-04' WHERE id = :id", id=binding_id)
        refused(
            client,
            "UPDATE session_channel_bindings SET activated_at = :at WHERE id = :id",
            id=binding_id,
            at=(BASE - timedelta(days=1)).isoformat(),
        )

        # an ordinary monitoring sample (not session evidence) can still be removed by retention
        other = TelemetryEvent(
            event_id=uuid4(),
            node_id="edge-02",
            captured_at=BASE,
            metric="temperature.probe",
            value=1.0,
            unit="degC",
            quality="valid",
            source="evidence-test",
            equipment_id="OTHER",
            channel_id="1",
        )
        assert client.app.state.database.persist(other, other.normalized_payload()) is True
        with engine.begin() as connection:
            deleted = connection.execute(
                text("DELETE FROM telemetry_samples WHERE event_id = :id"), {"id": str(other.event_id)}
            )
            assert deleted.rowcount == 1


def test_a_re_added_channel_keeps_its_row_and_its_previous_interval_in_the_event_log(tmp_path: Path) -> None:
    with build_client(tmp_path) as client:
        session_id, binding_id, _ = running_session_with_sample(client, "NXL-EVID-002")
        removed = client.post(
            f"/api/v1/sessions/{session_id}/bindings/{binding_id}/remove",
            headers={"Idempotency-Key": "remove-002"},
            json={**command(BASE + timedelta(minutes=1)), "allow_active_change": True, "reason": "Probe replaced"},
        )
        assert removed.status_code in (200, 201), removed.text
        readded = post(
            client,
            f"/api/v1/sessions/{session_id}/bindings",
            "bind-again-002",
            {**binding_payload(BASE + timedelta(minutes=2)), "allow_active_change": True, "reason": "Probe back"},
            201,
        )
        # the row is reopened so binding-specific limits stay attached to it
        assert readded["binding"]["id"] == binding_id
        events = client.get(f"/api/v1/sessions/{session_id}/events").json()["items"]
        removal = next(item for item in events if item["event_type"] == "session_binding_removed")
        readd = [item for item in events if item["event_type"] == "session_binding_added"][-1]
        closed = removal["payload"]["interval"]
        assert closed["activated_at"] is not None and closed["released_at"] is not None
        assert readd["payload"]["previous_interval"] == closed

        # an open interval cannot be rewritten in the database
        refused(
            client,
            "UPDATE session_channel_bindings SET activated_at = :at WHERE id = :id",
            id=binding_id,
            at=(BASE - timedelta(days=1)).isoformat(),
        )


def test_limits_can_be_added_while_running_but_never_rewritten(tmp_path: Path) -> None:
    with build_client(tmp_path) as client:
        session_id, _, _ = running_session_with_sample(client, "NXL-EVID-004")
        limit_set = post(
            client,
            f"/api/v1/sessions/{session_id}/limits",
            "limits-running",
            {
                **command(BASE + timedelta(minutes=1)),
                "allow_active_change": True,
                "reason": "Tighter tolerance",
                "limits": [{"metric": "temperature.probe", "unit": "degC", "lower_limit": 0, "upper_limit": 5}],
            },
            201,
        )
        limit_id = limit_set["limits"][0]["id"]
        assert limit_set["limits"][0]["config_snapshot_id"]
        refused(client, "UPDATE session_limits SET upper_limit = 50 WHERE id = :id", id=limit_id)
        refused(client, "UPDATE session_limits SET config_snapshot_id = NULL WHERE id = :id", id=limit_id)
        refused(client, "DELETE FROM session_limits WHERE id = :id", id=limit_id)


def test_a_metadata_edit_is_an_audited_event_with_the_changes(tmp_path: Path) -> None:
    with build_client(tmp_path) as client:
        session_id = post(
            client,
            "/api/v1/sessions",
            "create-meta",
            {"session_number": "NXL-EVID-003", "title": "Before", "test_object": "K106", "node_id": "edge-01", **command(BASE)},
            201,
        )["session"]["id"]
        patched = client.patch(f"/api/v1/sessions/{session_id}", json={"title": "After", "customer": "Lab"})
        assert patched.status_code == 200, patched.text
        unchanged = client.patch(f"/api/v1/sessions/{session_id}", json={"title": "After"})
        assert unchanged.status_code == 200, unchanged.text
        events = client.get(f"/api/v1/sessions/{session_id}/events").json()["items"]
        updates = [item for item in events if item["event_type"] == "session_metadata_updated"]
        assert len(updates) == 1
        assert updates[0]["payload"]["changes"] == {
            "title": {"from": "Before", "to": "After"},
            "customer": {"from": None, "to": "Lab"},
        }
        assert updates[0]["actor_id"]
