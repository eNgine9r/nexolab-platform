"""#1930: event times are set by the server clock; a skewed client clock is rejected; events stay in order."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from pathlib import Path

import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app
from app.reports.approval import ApprovalCommand
from app.reports.output_repository import SupersedeCommand
from app.sessions.domain import SessionAction
from app.sessions.event_time import MAX_CLIENT_CLOCK_SKEW, server_event_time
from app.sessions.repository import SessionConflictError
from app.sessions.schemas import SessionTransitionRequest

pytestmark = pytest.mark.real_event_clock

NOW = datetime(2026, 11, 30, 12, 0, tzinfo=UTC)


def build_client(database_path: Path) -> TestClient:
    return TestClient(
        create_app(
            Settings(
                database_url=f"sqlite:///{database_path}",
                auto_create_schema=True,
                mqtt_enabled=False,
                retention_enabled=False,
            )
        )
    )


def command(at: datetime) -> dict[str, object]:
    return {
        "actor_id": "operator-1",
        "actor_source": "event-time-test",
        "occurred_at": at.isoformat(),
        "reason": "event time test",
    }


def create_session(client: TestClient, number: str) -> str:
    response = client.post(
        "/api/v1/sessions",
        headers={"Idempotency-Key": f"create-{number}"},
        json={
            "session_number": number,
            "title": "Event time",
            "test_object": "K106",
            "node_id": "edge-01",
            **command(datetime.now(UTC)),
        },
    )
    assert response.status_code == 201, response.text
    return response.json()["session"]["id"]


def test_server_time_is_returned_and_a_client_clock_beyond_the_skew_limit_is_rejected() -> None:
    assert server_event_time(NOW - timedelta(minutes=4), now=NOW) == NOW
    assert server_event_time(NOW + timedelta(minutes=4), now=NOW) == NOW
    assert server_event_time(None, now=NOW) == NOW
    for skewed in (NOW - MAX_CLIENT_CLOCK_SKEW - timedelta(seconds=1), NOW + timedelta(hours=2)):
        with pytest.raises(HTTPException) as raised:
            server_event_time(skewed, now=NOW)
        assert raised.value.status_code == 422
        assert raised.value.detail["code"] == "client_clock_skew"


def test_a_backdated_start_is_rejected_and_an_accepted_start_records_server_time(tmp_path: Path) -> None:
    with build_client(tmp_path / "event-time.db") as client:
        session_id = create_session(client, "NXL-TIME-001")

        backdated = client.post(
            f"/api/v1/sessions/{session_id}/prepare",
            headers={"Idempotency-Key": "prepare-backdated"},
            json=command(datetime.now(UTC) - timedelta(days=2)),
        )
        assert backdated.status_code == 422, backdated.text
        assert backdated.json()["detail"]["code"] == "client_clock_skew"
        assert client.get(f"/api/v1/sessions/{session_id}").json()["state"] == "draft"

        client_time = datetime.now(UTC) - timedelta(minutes=2)
        before = datetime.now(UTC)
        accepted = client.post(
            f"/api/v1/sessions/{session_id}/prepare",
            headers={"Idempotency-Key": "prepare-accepted"},
            json=command(client_time),
        )
        after = datetime.now(UTC)
        assert accepted.status_code == 200, accepted.text
        event = accepted.json()["event"]
        recorded = datetime.fromisoformat(event["occurred_at"]).astimezone(UTC)
        assert before <= recorded <= after
        assert event["payload"]["client_occurred_at"] == client_time.isoformat()


def test_an_event_earlier_than_the_previous_session_event_is_refused(tmp_path: Path) -> None:
    with build_client(tmp_path / "event-order.db") as client:
        session_id = create_session(client, "NXL-TIME-002")
        prepared = client.post(
            f"/api/v1/sessions/{session_id}/prepare",
            headers={"Idempotency-Key": "prepare-order"},
            json=command(datetime.now(UTC)),
        )
        assert prepared.status_code == 200, prepared.text
        prepared_at = datetime.fromisoformat(prepared.json()["event"]["occurred_at"]).astimezone(UTC)

        repository = client.app.state.session_repository
        organization_id = prepared.json()["session"]["organization_id"]
        scoped = repository.for_organization(organization_id) if organization_id else repository
        # the server clock stepped back one minute (e.g. an edge device before NTP synchronisation)
        stepped_back = SessionTransitionRequest(
            actor_id="operator-1",
            actor_source="event-time-test",
            occurred_at=prepared_at - timedelta(minutes=1),
        )
        with pytest.raises(SessionConflictError) as raised:
            scoped.transition(session_id, SessionAction.START, stepped_back, idempotency_key="start-regressed")
        assert raised.value.code == "event_time_regression"
        assert client.get(f"/api/v1/sessions/{session_id}").json()["state"] == "ready"


def test_report_commands_record_server_time_without_changing_their_replay_identity() -> None:
    sha = "a" * 64
    client_time = NOW - timedelta(minutes=1)
    plain = ApprovalCommand(
        idempotency_key="approve-1",
        actor_subject="manager-1",
        reason="Independent review",
        expected_manifest_sha256=sha,
        occurred_at=client_time,
    )
    recorded = ApprovalCommand(
        idempotency_key="approve-1",
        actor_subject="manager-1",
        reason="Independent review",
        expected_manifest_sha256=sha,
        occurred_at=client_time,
        recorded_at=NOW,
    )
    assert recorded.effective_at == NOW
    assert plain.effective_at == client_time
    assert recorded.command_sha256 == plain.command_sha256

    supersede = SupersedeCommand(
        idempotency_key="supersede-1",
        actor_subject="manager-1",
        reason="Corrected",
        expected_manifest_sha256=sha,
        replacement_report_id="report-2",
        occurred_at=client_time,
        recorded_at=NOW,
    )
    assert supersede.effective_at == NOW


def test_a_skewed_clock_is_refused_only_for_new_writes() -> None:
    old = NOW - timedelta(minutes=30)
    assert server_event_time(old, now=NOW, is_replay=lambda: True) == NOW
    with pytest.raises(HTTPException):
        server_event_time(old, now=NOW, is_replay=lambda: False)


def test_a_retry_of_a_committed_command_replays_after_the_skew_window(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    from app.sessions import event_time

    with build_client(tmp_path / "event-replay.db") as client:
        session_id = create_session(client, "NXL-TIME-003")
        request = command(datetime.now(UTC))
        first = client.post(
            f"/api/v1/sessions/{session_id}/prepare",
            headers={"Idempotency-Key": "prepare-lost-response"},
            json=request,
        )
        assert first.status_code == 200, first.text

        # the response was lost; the identical request is retried 10 minutes later
        later = datetime.now(UTC) + timedelta(minutes=10)
        monkeypatch.setattr(event_time, "_server_now", lambda client_time: later)
        retried = client.post(
            f"/api/v1/sessions/{session_id}/prepare",
            headers={"Idempotency-Key": "prepare-lost-response"},
            json=request,
        )
        assert retried.status_code == 200, retried.text
        assert retried.json()["replayed"] is True
        assert retried.json()["event"]["id"] == first.json()["event"]["id"]

        fresh = client.post(
            f"/api/v1/sessions/{session_id}/start",
            headers={"Idempotency-Key": "start-new-write"},
            json=request,
        )
        assert fresh.status_code == 422, fresh.text


def test_an_idempotency_key_replayed_with_another_action_is_refused(tmp_path: Path) -> None:
    """#1938: a replay must be the same command, not just the same key."""
    with build_client(tmp_path / "replay-action.db") as client:
        session_id = create_session(client, "NXL-TIME-004")
        request = command(datetime.now(UTC))
        first = client.post(
            f"/api/v1/sessions/{session_id}/prepare",
            headers={"Idempotency-Key": "shared-key"},
            json=request,
        )
        assert first.status_code == 200, first.text
        other = client.post(
            f"/api/v1/sessions/{session_id}/start",
            headers={"Idempotency-Key": "shared-key"},
            json=request,
        )
        assert other.status_code == 409, other.text
        assert other.json()["detail"]["code"] == "idempotency_key_reused"
        assert client.get(f"/api/v1/sessions/{session_id}").json()["state"] == "ready"
