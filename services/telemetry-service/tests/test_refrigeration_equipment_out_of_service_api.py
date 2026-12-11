"""#2239: the operator-declared «Поза роботою» window of one refrigeration cabinet."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta, timezone
from pathlib import Path

from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.db import Database
from app.refrigeration.equipment_api import create_refrigeration_equipment_router
from app.refrigeration.equipment_repository import PostgresRefrigerationEquipmentRepository
from app.security.authentication import JwtAuthenticator, VerifiedIdentityClaims
from app.security.authorization import Role
from app.security.dependencies import SecurityDependencies
from app.security.repository import SecurityRepository
from tests.test_refrigeration_equipment_api import (
    AUDIENCE,
    ISSUER,
    ORGANIZATION_ID,
    SECRET,
    auth_headers,
    development_client,
    payload,
    provision_climate_chamber,
)

OTHER_ORGANIZATION_ID = "22222222-2222-2222-2222-222222222222"


def _iso(moment: datetime) -> str:
    return moment.astimezone(UTC).isoformat().replace("+00:00", "Z")


def _parsed(value: str) -> datetime:
    return datetime.fromisoformat(value.replace("Z", "+00:00")).astimezone(UTC)


def _client(tmp_path: Path) -> tuple[TestClient, SecurityRepository]:
    """One database, two organizations: an engineer and a viewer in the first, an engineer in the second."""
    database = Database(f"sqlite:///{tmp_path / 'out-of-service.db'}")
    database.create_schema()
    security = SecurityRepository(database)
    for organization_id, slug in ((ORGANIZATION_ID, "nexolab-lab"), (OTHER_ORGANIZATION_ID, "other-lab")):
        security.provision_organization(organization_id=organization_id, slug=slug, name=slug)
        provision_climate_chamber(database, organization_id)
    for organization_id, subject, roles in (
        (ORGANIZATION_ID, "engineer", {Role.ENGINEER}),
        (ORGANIZATION_ID, "viewer", {Role.VIEWER}),
        (OTHER_ORGANIZATION_ID, "outsider", {Role.ENGINEER}),
    ):
        security.provision_membership(
            organization_id=organization_id,
            claims=VerifiedIdentityClaims(
                provider="test-oidc",
                subject=subject,
                email=f"{subject}@example.test",
                display_name=subject,
            ),
            roles=roles,
        )
    dependencies = SecurityDependencies(
        security,
        mode="jwt",
        authenticator=JwtAuthenticator(
            public_key=SECRET,
            algorithm="HS256",
            issuer=ISSUER,
            audience=AUDIENCE,
            provider="test-oidc",
        ),
        default_organization_id=ORGANIZATION_ID,
    )
    app = FastAPI()
    app.include_router(
        create_refrigeration_equipment_router(
            PostgresRefrigerationEquipmentRepository(database),
            security_dependencies=dependencies,
            security_repository=security,
            default_organization_id=ORGANIZATION_ID,
        )
    )
    return TestClient(app), security


def _create(api: TestClient, code: str = "CS-P1250-2026-108-01") -> tuple[str, str]:
    created = api.post("/api/v1/equipment", headers=auth_headers("engineer"), json=payload(code))
    assert created.status_code == 201, created.text
    return created.json()["id"], created.headers["etag"]


def _declare(api: TestClient, equipment_id: str, etag: str, until: object, subject: str = "engineer", **headers: str):
    return api.put(
        f"/api/v1/equipment/{equipment_id}/out-of-service",
        headers={**auth_headers(subject), "If-Match": etag, **headers},
        json={"until": until},
    )


def test_new_and_listed_cabinets_report_no_window(tmp_path: Path) -> None:
    api, _ = _client(tmp_path)
    equipment_id, _etag = _create(api)

    fetched = api.get(f"/api/v1/equipment/{equipment_id}", headers=auth_headers("engineer"))
    listed = api.get("/api/v1/equipment", headers=auth_headers("viewer"))

    assert fetched.json()["out_of_service_until"] is None
    assert [item["out_of_service_until"] for item in listed.json()["items"]] == [None]


def test_engineer_declares_the_window_and_only_the_deadline_changes(tmp_path: Path) -> None:
    api, security = _client(tmp_path)
    equipment_id, etag = _create(api)
    before = api.get(f"/api/v1/equipment/{equipment_id}", headers=auth_headers("engineer")).json()
    until = datetime.now(UTC).replace(microsecond=0) + timedelta(hours=4)

    declared = _declare(api, equipment_id, etag, _iso(until), **{"X-Audit-Reason": "Defrost and cleaning"})

    assert declared.status_code == 200, declared.text
    assert declared.headers["etag"] == 'W/"equipment-v2"'
    body = declared.json()
    assert _parsed(body["out_of_service_until"]) == until
    assert body["version"] == 2
    assert body["lifecycle_status"] == "active"

    # a viewer reads the declared state; nothing else of the passport moved; the list carries it too
    seen = api.get(f"/api/v1/equipment/{equipment_id}", headers=auth_headers("viewer")).json()
    assert _parsed(seen["out_of_service_until"]) == until
    changed = {"out_of_service_until", "version", "updated_at"}
    assert {key: value for key, value in seen.items() if key not in changed} == {
        key: value for key, value in before.items() if key not in changed
    }
    listed = api.get("/api/v1/equipment", headers=auth_headers("viewer")).json()["items"]
    assert _parsed(listed[0]["out_of_service_until"]) == until

    events = security.list_audit_events(
        organization_id=ORGANIZATION_ID,
        entity_type="refrigeration_equipment",
        entity_id=equipment_id,
        limit=10,
    )
    assert [event.action for event in events] == ["equipment.out_of_service.declared", "equipment.created"]
    assert events[0].actor_subject == "engineer"
    assert events[0].reason == "Defrost and cleaning"
    assert events[0].before_snapshot["out_of_service_until"] is None
    assert _parsed(events[0].after_snapshot["out_of_service_until"]) == until


def test_a_deadline_with_an_offset_is_stored_as_the_same_instant(tmp_path: Path) -> None:
    api, _ = _client(tmp_path)
    equipment_id, etag = _create(api)
    until = datetime.now(UTC).replace(microsecond=0) + timedelta(hours=2)
    local = until.astimezone(timezone(timedelta(hours=2)))

    declared = _declare(api, equipment_id, etag, local.isoformat())

    assert declared.status_code == 200, declared.text
    assert _parsed(declared.json()["out_of_service_until"]) == until


def test_ending_the_window_early_clears_it_and_is_audited(tmp_path: Path) -> None:
    api, security = _client(tmp_path)
    equipment_id, etag = _create(api)
    declared = _declare(api, equipment_id, etag, _iso(datetime.now(UTC) + timedelta(hours=1)))

    ended = _declare(api, equipment_id, declared.headers["etag"], None)

    assert ended.status_code == 200, ended.text
    assert ended.json()["out_of_service_until"] is None
    assert ended.json()["version"] == 3
    events = security.list_audit_events(
        organization_id=ORGANIZATION_ID,
        entity_type="refrigeration_equipment",
        entity_id=equipment_id,
        limit=10,
    )
    assert [event.action for event in events][:2] == [
        "equipment.out_of_service.ended",
        "equipment.out_of_service.declared",
    ]


def test_viewer_and_unauthenticated_requests_cannot_declare_the_window(tmp_path: Path) -> None:
    api, _ = _client(tmp_path)
    equipment_id, etag = _create(api)
    until = _iso(datetime.now(UTC) + timedelta(hours=1))

    denied = _declare(api, equipment_id, etag, until, subject="viewer")
    anonymous = api.put(
        f"/api/v1/equipment/{equipment_id}/out-of-service",
        headers={"If-Match": etag, "X-Organization-ID": ORGANIZATION_ID},
        json={"until": until},
    )

    assert denied.status_code == 403
    assert denied.json()["detail"]["code"] == "permission_denied"
    assert anonymous.status_code == 401
    current = api.get(f"/api/v1/equipment/{equipment_id}", headers=auth_headers("engineer")).json()
    assert current["out_of_service_until"] is None
    assert current["version"] == 1


def test_another_organization_cannot_change_or_see_the_cabinet(tmp_path: Path) -> None:
    api, _ = _client(tmp_path)
    equipment_id, etag = _create(api)
    until = _iso(datetime.now(UTC) + timedelta(hours=1))
    outsider = {**auth_headers("outsider"), "X-Organization-ID": OTHER_ORGANIZATION_ID}

    # an engineer of another organization: the cabinet does not exist for them
    own_scope = api.put(
        f"/api/v1/equipment/{equipment_id}/out-of-service",
        headers={**outsider, "If-Match": etag},
        json={"until": until},
    )
    # the same person naming the first organization: no membership there
    foreign_scope = api.put(
        f"/api/v1/equipment/{equipment_id}/out-of-service",
        headers={**auth_headers("outsider"), "If-Match": etag},
        json={"until": until},
    )

    assert own_scope.status_code == 404
    assert own_scope.json()["detail"]["code"] == "equipment_not_found"
    assert foreign_scope.status_code == 403
    assert foreign_scope.json()["detail"]["code"] == "organization_membership_not_found"
    current = api.get(f"/api/v1/equipment/{equipment_id}", headers=auth_headers("engineer")).json()
    assert current["out_of_service_until"] is None
    assert current["version"] == 1


def test_malformed_past_and_too_distant_deadlines_are_refused(tmp_path: Path) -> None:
    api, _ = _client(tmp_path)
    equipment_id, etag = _create(api)
    now = datetime.now(UTC)

    naive = _declare(api, equipment_id, etag, (now + timedelta(hours=1)).replace(tzinfo=None).isoformat())
    garbage = _declare(api, equipment_id, etag, "tomorrow")
    past = _declare(api, equipment_id, etag, _iso(now - timedelta(seconds=1)))
    distant = _declare(api, equipment_id, etag, _iso(now + timedelta(days=31)))
    missing = api.put(
        f"/api/v1/equipment/{equipment_id}/out-of-service",
        headers={**auth_headers("engineer"), "If-Match": etag},
        json={},
    )
    extra = api.put(
        f"/api/v1/equipment/{equipment_id}/out-of-service",
        headers={**auth_headers("engineer"), "If-Match": etag},
        json={"until": None, "lifecycle_status": "retired"},
    )

    assert naive.status_code == 422
    assert garbage.status_code == 422
    assert past.status_code == 422
    assert past.json()["detail"] == {
        "code": "equipment_out_of_service_window_invalid",
        "message": "out-of-service deadline must be in the future",
    }
    assert distant.status_code == 422
    assert distant.json()["detail"]["code"] == "equipment_out_of_service_window_invalid"
    assert missing.status_code == 422
    assert extra.status_code == 422
    current = api.get(f"/api/v1/equipment/{equipment_id}", headers=auth_headers("engineer")).json()
    assert current["out_of_service_until"] is None
    assert current["version"] == 1


def test_a_stale_or_missing_version_is_refused_explicitly(tmp_path: Path) -> None:
    api, _ = _client(tmp_path)
    equipment_id, etag = _create(api)
    until = _iso(datetime.now(UTC) + timedelta(hours=1))
    first = _declare(api, equipment_id, etag, until)
    assert first.status_code == 200

    stale = _declare(api, equipment_id, etag, None)
    unversioned = api.put(
        f"/api/v1/equipment/{equipment_id}/out-of-service",
        headers={**auth_headers("engineer"), "If-Match": "*"},
        json={"until": None},
    )

    assert stale.status_code == 409
    assert stale.json()["detail"] == {
        "code": "equipment_version_conflict",
        "message": "equipment version conflict: expected 1, actual 2",
        "expected_version": 1,
        "actual_version": 2,
    }
    assert unversioned.status_code == 428
    assert unversioned.json()["detail"]["code"] == "equipment_version_required"
    current = api.get(f"/api/v1/equipment/{equipment_id}", headers=auth_headers("engineer")).json()
    assert current["out_of_service_until"] is not None
    assert current["version"] == 2


def test_the_window_belongs_to_one_cabinet_and_survives_a_passport_edit(tmp_path: Path) -> None:
    api, _ = _client(tmp_path)
    first_id, first_etag = _create(api, "CS-P1250-2026-108-01")
    second_id, _second_etag = _create(api, "CS-P1250-2026-108-02")
    until = datetime.now(UTC).replace(microsecond=0) + timedelta(hours=3)
    declared = _declare(api, first_id, first_etag, _iso(until))
    assert declared.status_code == 200

    # the ordinary passport form does not know the deadline and must not end the window
    edited = api.put(
        f"/api/v1/equipment/{first_id}",
        headers={**auth_headers("engineer"), "If-Match": declared.headers["etag"]},
        json={**payload("CS-P1250-2026-108-01"), "name": "Вітрина №108-01 (мийка)", "lifecycle_status": "maintenance"},
    )

    assert edited.status_code == 200, edited.text
    assert edited.json()["lifecycle_status"] == "maintenance"
    assert _parsed(edited.json()["out_of_service_until"]) == until
    items = {
        item["id"]: item
        for item in api.get("/api/v1/equipment", headers=auth_headers("engineer")).json()["items"]
    }
    assert _parsed(items[first_id]["out_of_service_until"]) == until
    assert items[second_id]["out_of_service_until"] is None
    assert items[second_id]["version"] == 1


def test_retired_equipment_stays_read_only(tmp_path: Path) -> None:
    api, _ = _client(tmp_path)
    equipment_id, etag = _create(api)
    retired = api.put(
        f"/api/v1/equipment/{equipment_id}",
        headers={**auth_headers("engineer"), "If-Match": etag},
        json={**payload(), "lifecycle_status": "retired"},
    )
    assert retired.status_code == 200, retired.text

    refused = _declare(api, equipment_id, retired.headers["etag"], _iso(datetime.now(UTC) + timedelta(hours=1)))

    assert refused.status_code == 409
    assert refused.json()["detail"]["code"] == "equipment_lifecycle_conflict"


def test_without_security_the_development_principal_can_declare_the_window(tmp_path: Path) -> None:
    api, repository, _layouts = development_client(tmp_path)
    created = api.post("/api/v1/equipment", json=payload())
    equipment_id = created.json()["id"]
    until = datetime.now(UTC).replace(microsecond=0) + timedelta(minutes=30)

    declared = api.put(
        f"/api/v1/equipment/{equipment_id}/out-of-service",
        headers={"If-Match": created.headers["etag"]},
        json={"until": _iso(until)},
    )

    assert declared.status_code == 200, declared.text
    assert _parsed(declared.json()["out_of_service_until"]) == until
    stored = repository.get_active(equipment_id).out_of_service_until
    assert stored is not None
    if stored.tzinfo is None:  # SQLite returns the UTC instant without an offset
        stored = stored.replace(tzinfo=UTC)
    assert stored == until
