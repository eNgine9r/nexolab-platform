"""Session programme tests use synthetic sessions only, never the kiosk or hardware."""

from __future__ import annotations

import json
import os
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from threading import Barrier
from uuid import uuid4

import pytest
from pydantic import ValidationError
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from app.model_registry import register_models
from app.security.authorization import Permission
from app.security.models import SecurityMembershipPermission
from app.sessions.audit_repository import AuditedSessionRepository
from app.sessions.models import AuditLog, TestSession as SessionRecord
from app.sessions.repository import SessionConflictError
from app.sessions.schemas import DoorProgram, SessionCreate, SessionPatch
from app.sessions.telemetry_attribution import SessionAwareDatabase
from tests.test_session_api import build_client, create_session, transition
from tests.test_session_api_organization_scope import (
    ORGANIZATION_A,
    ORGANIZATION_B,
    build_client as scoped_client,
    create_payload,
    headers,
)


KEY = "iso23953_door_program"
PLAN = {
    "mode": "MT",
    "door_count": 3,
    "test_duration_hours": 12,
    "door_open_time_sec": 0.5,
    "door_close_time_sec": 0.5,
}
DISABLED = {"debug_10x": False, "start_local": "", "light_delay_minutes": None}


def program_patch(version: int, plan: dict | None) -> dict:
    return {"expected_lock_version": version, "door_program": plan}


@pytest.mark.parametrize(
    "change",
    [
        {"mode": "manual"},
        {"door_count": 0},
        {"door_count": 6},
        {"door_count": True},
        {"door_count": 3.0},
        {"test_duration_hours": 0},
        {"test_duration_hours": 169},
        {"test_duration_hours": "12"},
        {"door_open_time_sec": -0.1},
        {"door_open_time_sec": 0.10000000001},
        {"door_close_time_sec": 60.1},
        {"door_close_time_sec": 0.05},
        {"door_open_time_sec": True},
        {"door_close_time_sec": "1"},
        {"door_close_time_sec": float("nan")},
        {"door_open_time_sec": float("inf")},
        {"debug": True},
        {"scheduled_start": "2026-12-14T12:00"},
        {"debug_10x": True},
        {"start_local": "2026-12-14T12:00"},
        {"light_delay_minutes": 1},
    ],
)
def test_strict_program_values(change: dict) -> None:
    with pytest.raises(ValidationError):
        DoorProgram.model_validate({**PLAN, **change})


@pytest.mark.parametrize(
    "option",
    [
        {"debug_10x": True},
        {"light_delay_minutes": 0},
        {"light_delay_minutes": 4379},
        {"start_local": "2000-02-29T00:00"},
        {"start_local": "2099-12-31T23:59"},
        {"start_local": "2025-03-30T04:00"},
        {"start_local": "2025-10-26T02:59"},
    ],
)
def test_review_accepts_each_option_independently(option: dict) -> None:
    plan = {**PLAN, "review": {**DISABLED, **option}}
    patch = program_patch(1, plan)
    assert SessionPatch.model_validate(patch).model_dump(exclude_unset=True) == patch


@pytest.mark.parametrize(
    "review",
    [
        None,
        [],
        DISABLED,
        {"debug_10x": True, "start_local": ""},
        {"debug_10x": True, "light_delay_minutes": None},
        {"start_local": "", "light_delay_minutes": 1},
        {**DISABLED, "debug_10x": True, "extra": 1},
        {**DISABLED, "debug_10x": 1},
        {**DISABLED, "debug_10x": "true"},
        {**DISABLED, "start_local": None},
        {**DISABLED, "light_delay_minutes": -1},
        {**DISABLED, "light_delay_minutes": 4380},
        {**DISABLED, "light_delay_minutes": True},
        {**DISABLED, "light_delay_minutes": 1.0},
        {**DISABLED, "light_delay_minutes": "10"},
    ],
)
def test_review_must_be_complete_strict_and_active(review: object) -> None:
    with pytest.raises(ValidationError):
        DoorProgram.model_validate({**PLAN, "review": review})


@pytest.mark.parametrize(
    "value",
    [
        "1999-12-31T23:59",
        "2100-01-01T00:00",
        "2025-02-29T12:00",
        "2025-01-01T24:00",
        "2025-01-01T12:60",
        "2025-1-1T2:00",
        "2025-01-01 12:00",
        "2025-01-01T12:00:00",
        "2025-01-01T12:00Z",
        "2025-01-01T12:00+02:00",
        "2025-01-01T12:00\n",
        "2025-03-30T03:30",  # Kyiv spring clock gap
        "2025-10-26T03:30",  # Kyiv autumn fold
    ],
)
def test_review_requires_one_unambiguous_local_minute(value: str) -> None:
    with pytest.raises(ValidationError):
        DoorProgram.model_validate({**PLAN, "review": {**DISABLED, "start_local": value}})


def test_review_is_passive_and_can_be_replaced_by_a_legacy_plan(tmp_path: Path) -> None:
    review = {"debug_10x": True, "start_local": "2000-02-29T12:15", "light_delay_minutes": 0}
    plan = {**PLAN, "review": review}
    with build_client(tmp_path) as client:
        session = create_session(client)["session"]
        path = f"/api/v1/sessions/{session['id']}"
        for invalid in (None, DISABLED, {**review, "start_local": "2025-10-26T03:30"}):
            rejected = client.patch(path, json=program_patch(1, {**PLAN, "review": invalid}))
            assert rejected.status_code == 422
        assert client.get(path).json() == session
        saved = client.patch(path, json=program_patch(1, plan)).json()
        assert saved["metadata_payload"][KEY] == plan
        assert saved["state"] == "draft" and saved["started_at"] is None
        assert client.get(f"{path}/door-program").json() == saved
        assert client.patch(path, json=program_patch(2, plan)).json() == saved
        replaced = client.patch(path, json=program_patch(2, PLAN)).json()
        assert replaced["metadata_payload"][KEY] == PLAN
        assert replaced["lock_version"] == 3


def test_openapi_review_is_optional_but_not_nullable(tmp_path: Path) -> None:
    with build_client(tmp_path) as client:
        schemas = client.get("/openapi.json").json()["components"]["schemas"]
    program = schemas["DoorProgram"]
    assert set(program["required"]) == set(PLAN)
    assert program["properties"]["review"]["$ref"] == "#/components/schemas/DoorProgramReview"
    review = schemas["DoorProgramReview"]
    assert set(review["required"]) == set(DISABLED)
    assert review["additionalProperties"] is False


def test_program_is_scoped_versioned_and_audited(tmp_path: Path) -> None:
    with scoped_client(tmp_path / "auth.db") as client:
        own = headers("engineer-a", ORGANIZATION_A)
        other = headers("engineer-b", ORGANIZATION_B)
        metadata = {"stage_plan": [{"name": "Stabilization"}], "expected_data_interval": {"seconds": 10}}
        response = client.post(
            "/api/v1/sessions",
            headers={**own, "Idempotency-Key": "create"},
            json={**create_payload(), "metadata_payload": metadata},
        )
        assert response.status_code == 201, response.text
        session_id = response.json()["session"]["id"]
        path = f"/api/v1/sessions/{session_id}"
        handoff = f"{path}/door-program"
        assert client.get(handoff, headers=other).status_code == 404
        absent = client.get(handoff, headers=own)
        assert absent.status_code == 409
        assert absent.json()["detail"]["code"] == "door_program_unavailable"
        patch = program_patch(1, PLAN)
        assert client.patch(path, headers=other, json=patch).status_code == 404
        saved = client.patch(path, headers=own, json=patch)
        assert saved.status_code == 200, saved.text
        expected = {**metadata, KEY: PLAN}
        assert saved.json()["metadata_payload"] == expected
        assert saved.json()["lock_version"] == 2
        assert saved.json()["state"] == "draft"
        for plan in (None, PLAN, {**PLAN, "mode": "LT"}):
            stale = client.patch(path, headers=own, json=program_patch(1, plan))
            assert stale.status_code == 409
            assert stale.json()["detail"]["code"] == "door_program_conflict"

        # A no-op stays idempotent at the current revision. Revoking only the
        # management permission must still allow the operator to read the plan.
        same = client.patch(path, headers=own, json=program_patch(2, PLAN))
        assert same.json() == saved.json()
        with Session(client.app.state.database.engine) as session:
            audit = session.scalars(
                select(AuditLog).where(
                    AuditLog.session_id == session_id,
                    AuditLog.action == "session_metadata_updated",
                )
            ).one()
            assert audit.actor_id == "engineer-a"
            assert audit.actor_source == "scope-test-oidc"
            assert audit.payload["event_payload"]["changes"] == {
                "metadata_payload": {"from": metadata, "to": expected}
            }
            session.execute(
                delete(SecurityMembershipPermission).where(
                    SecurityMembershipPermission.permission == Permission.MANAGE_SESSIONS.value
                )
            )
            session.commit()
        assert client.patch(path, headers=own, json=program_patch(2, None)).status_code == 403
        assert client.get(path, headers=own).json() == saved.json()
        verified = client.get(handoff, headers=own)
        assert verified.headers["cache-control"] == "no-store"
        assert verified.json() == saved.json()


@pytest.mark.parametrize("missing", [Permission.READ_DASHBOARD, Permission.OPERATE_SESSIONS])
def test_handoff_requires_both_grants(tmp_path: Path, missing: Permission) -> None:
    with scoped_client(tmp_path / "permissions.db") as client:
        own = headers("engineer-a", ORGANIZATION_A)
        created = client.post(
            "/api/v1/sessions",
            headers={**own, "Idempotency-Key": "create"},
            json=create_payload(),
        ).json()["session"]
        path = f"/api/v1/sessions/{created['id']}"
        assert client.patch(path, headers=own, json=program_patch(1, PLAN)).status_code == 200
        with Session(client.app.state.database.engine) as session:
            session.execute(
                delete(SecurityMembershipPermission).where(
                    SecurityMembershipPermission.permission == missing.value
                )
            )
            session.commit()
        assert client.get(f"{path}/door-program", headers=own).status_code == 403


def test_rejects_invalid_operations_and_generic_metadata_bypass(tmp_path: Path) -> None:
    with build_client(tmp_path) as client:
        for fields in ({"metadata_payload": {KEY: PLAN}}, {"door_program": PLAN}):
            invalid = client.post(
                "/api/v1/sessions",
                headers={"Idempotency-Key": "invalid"},
                json={**create_payload(), **fields},
            )
            assert invalid.status_code == 422
        session = create_session(client)["session"]
        path = f"/api/v1/sessions/{session['id']}"
        for invalid_patch in (
            {"door_program": PLAN},
            {"door_program": None},
            {"expected_lock_version": 1},
            {"door_progam": PLAN},
            {"metadata_payload": {KEY: PLAN}},
            {"metadata_payload": None},
            {**program_patch(1, PLAN), "metadata_payload": {}},
            {**program_patch(1, PLAN), "start": True},
            program_patch(1, {"mode": "MT"}),
            program_patch(1, {**PLAN, "debug": True}),
            program_patch(True, PLAN),
            {**program_patch(1, PLAN), "expected_lock_version": "1"},
        ):
            assert client.patch(path, json=invalid_patch).status_code == 422
        overflow = json.dumps(program_patch(1, PLAN)).replace("0.5", "1e999")
        assert client.patch(
            path, content=overflow, headers={"Content-Type": "application/json"}
        ).status_code == 422
        assert client.get(path).json() == session
        saved = client.patch(path, json=program_patch(1, PLAN))
        assert saved.status_code == 200
        assert client.patch(path, json={"metadata_payload": {KEY: None}}).status_code == 422
        generic = client.patch(path, json={"metadata_payload": {"laboratory": "Lab 2"}})
        assert generic.json()["metadata_payload"] == {"laboratory": "Lab 2", KEY: PLAN}
        cleared = client.patch(path, json=program_patch(3, None))
        assert cleared.json()["metadata_payload"] == {"laboratory": "Lab 2"}
        assert cleared.json()["lock_version"] == 4
        assert client.get(f"{path}/door-program").status_code == 409


@pytest.mark.parametrize("invalid", [{"debug": True}, {"review": None}, {"review": DISABLED}])
def test_handoff_rechecks_preexisting_metadata(tmp_path: Path, invalid: dict) -> None:
    with build_client(tmp_path) as client:
        session_id = create_session(client)["session"]["id"]
        with Session(client.app.state.database.engine) as session:
            record = session.get(SessionRecord, session_id)
            assert record is not None
            record.metadata_payload = {KEY: {**PLAN, **invalid}}
            session.commit()
        rejected = client.get(f"/api/v1/sessions/{session_id}/door-program")
        assert rejected.status_code == 409
        assert rejected.json()["detail"]["code"] == "door_program_unavailable"


def test_ready_edits_are_frozen_after_start_and_cancellation(tmp_path: Path) -> None:
    with build_client(tmp_path) as client:
        session_id = create_session(client)["session"]["id"]
        path = f"/api/v1/sessions/{session_id}"
        ready = transition(client, session_id, "prepare", key="prepare")["session"]
        limits = dict(
            PLAN,
            mode="LT",
            door_count=5,
            test_duration_hours=168,
            door_open_time_sec=0,
            door_close_time_sec=60,
        )
        saved = client.patch(path, json=program_patch(ready["lock_version"], limits))
        assert saved.status_code == 200, saved.text
        assert client.get(f"{path}/door-program").json() == saved.json()
        for action in ("start", "pause", "cancel", "archive"):
            session = transition(client, session_id, action, key=action, reason="Test")["session"]
            assert session["metadata_payload"][KEY] == limits
            assert client.get(f"{path}/door-program").status_code == 409
            rejected = client.patch(path, json=program_patch(session["lock_version"], None))
            assert rejected.status_code == 409
            assert rejected.json()["detail"]["code"] == (
                "session_configuration_locked" if action in ("start", "pause") else "session_immutable"
            )
            assert client.get(path).json() == session


@pytest.mark.skipif(
    not os.environ.get("DATABASE_URL", "").startswith("postgresql"),
    reason="PostgreSQL required for concurrent row locking",
)
def test_two_editors_at_same_revision_commit_exactly_one_program() -> None:
    register_models()
    database = SessionAwareDatabase(os.environ["DATABASE_URL"])
    repo = AuditedSessionRepository(database)
    barrier = Barrier(2)
    try:
        created = repo.create(
            SessionCreate(**{**create_payload(), "session_number": str(uuid4())}),
            idempotency_key=str(uuid4()),
        )
        session_id = created.session.id

        def save(mode: str) -> str:
            payload = SessionPatch.model_validate(program_patch(1, dict(PLAN, mode=mode)))
            barrier.wait(timeout=10)
            try:
                repo.patch(session_id, payload)
            except SessionConflictError as error:
                return error.code
            return mode

        with ThreadPoolExecutor(max_workers=2) as workers:
            outcomes = list(workers.map(save, ["LT", "MT"]))
        saved = repo.get(session_id)
        assert saved.lock_version == 2
        assert sorted(outcomes) == [saved.metadata_payload[KEY]["mode"], "door_program_conflict"]
        assert repo.events(session_id, limit=10, offset=0).count == 2
    finally:
        database.dispose()
