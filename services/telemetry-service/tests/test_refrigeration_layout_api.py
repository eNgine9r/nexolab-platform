from __future__ import annotations

import base64
from io import BytesIO
from pathlib import Path

from fastapi import FastAPI
from fastapi.testclient import TestClient
from PIL import Image

from app.db import Database
from app.refrigeration.api import create_refrigeration_router
from app.refrigeration.repository import PostgresRefrigerationLayoutRepository
from app.refrigeration.storage import InMemoryObjectStorage


def client(tmp_path: Path) -> tuple[TestClient, PostgresRefrigerationLayoutRepository, InMemoryObjectStorage]:
    database = Database(f"sqlite:///{tmp_path / 'api.db'}")
    database.create_schema()
    repository = PostgresRefrigerationLayoutRepository(database)
    storage = InMemoryObjectStorage()
    app = FastAPI()
    app.include_router(
        create_refrigeration_router(
            repository,
            storage,
            image_max_bytes=15 * 1024 * 1024,
            signed_url_seconds=900,
        )
    )
    return TestClient(app), repository, storage


def png_bytes() -> bytes:
    output = BytesIO()
    Image.new("RGB", (4, 3), (20, 30, 40)).save(output, format="PNG")
    return output.getvalue()


def corrupted_png_bytes() -> bytes:
    return base64.b64decode(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9ZlZsAAAAASUVORK5CYII="
    )


def test_full_draft_publish_history_restore_flow(tmp_path: Path) -> None:
    api, repository, _ = client(tmp_path)

    draft = api.get("/api/v1/equipment/showcase-1/layout/draft")
    assert draft.status_code == 200
    assert draft.json()["version"] == 1
    assert draft.headers["etag"] == 'W/"layout-draft-v1"'

    image = api.post(
        "/api/v1/equipment/showcase-1/images",
        headers={"X-Actor-Id": "operator-1"},
        files={"file": ("showcase.png", png_bytes(), "image/png")},
    )
    assert image.status_code == 201
    image_payload = image.json()
    assert image_payload["width_px"] == 4
    assert image_payload["height_px"] == 3
    assert image_payload["content_url"].startswith("memory://")

    saved = api.put(
        "/api/v1/equipment/showcase-1/layout/draft",
        headers={"If-Match": draft.headers["etag"]},
        json={
            "image_id": image_payload["id"],
            "placements": [{"sensor_id": "sensor-1", "x": 0.25, "y": 0.5}],
        },
    )
    assert saved.status_code == 200
    assert saved.json()["version"] == 2

    external = repository.save_draft(
        equipment_id="showcase-1",
        expected_version=2,
        image_id=image_payload["id"],
        placements=saved.json()["placements"],
    )
    assert external.version == 3

    stale = api.put(
        "/api/v1/equipment/showcase-1/layout/draft",
        headers={"If-Match": saved.headers["etag"]},
        json={
            "image_id": image_payload["id"],
            "placements": [{"sensor_id": "sensor-1", "x": 0.9, "y": 0.5}],
        },
    )
    assert stale.status_code == 409
    assert stale.json()["detail"] == {
        "code": "layout_version_conflict",
        "message": "layout version conflict: expected 2, actual 3",
        "expected_version": 2,
        "actual_version": 3,
    }
    assert repository.get_draft("showcase-1").placements[0]["x"] == 0.25

    published = api.post(
        "/api/v1/equipment/showcase-1/layout/publish",
        headers={"If-Match": 'W/"layout-draft-v3"'},
        json={"actor_id": "operator-1"},
    )
    assert published.status_code == 201
    assert published.json()["published"]["revision"] == 1
    assert published.json()["draft"]["version"] == 4

    history = api.get("/api/v1/equipment/showcase-1/layout/history")
    assert history.status_code == 200
    assert [item["revision"] for item in history.json()["items"]] == [1]

    restored = api.post(
        f"/api/v1/equipment/showcase-1/layout/history/{history.json()['items'][0]['id']}/restore",
        headers={"If-Match": 'W/"layout-draft-v4"'},
    )
    assert restored.status_code == 200
    assert restored.json()["version"] == 5


def test_upload_rejects_mismatched_media_type(tmp_path: Path) -> None:
    api, _, storage = client(tmp_path)
    response = api.post(
        "/api/v1/equipment/showcase-1/images",
        headers={"X-Actor-Id": "operator-1"},
        files={"file": ("showcase.jpg", png_bytes(), "image/jpeg")},
    )
    assert response.status_code == 415
    assert response.json()["detail"]["code"] == "image_media_type_mismatch"
    assert storage.objects == {}


def test_upload_rejects_checksum_corrupted_png(tmp_path: Path) -> None:
    api, _, storage = client(tmp_path)
    response = api.post(
        "/api/v1/equipment/showcase-1/images",
        headers={"X-Actor-Id": "operator-1"},
        files={"file": ("corrupted.png", corrupted_png_bytes(), "image/png")},
    )
    assert response.status_code == 415
    assert response.json()["detail"]["code"] == "invalid_image"
    assert storage.objects == {}


def test_equipment_image_content_is_private_bounded_and_verified(tmp_path: Path) -> None:
    api, repository, storage = client(tmp_path)
    image_bytes = png_bytes()
    uploaded = api.post(
        "/api/v1/equipment/showcase-1/images",
        files={"file": ("showcase.png", image_bytes, "image/png")},
    )
    assert uploaded.status_code == 201
    image_id = uploaded.json()["id"]
    base = f"/api/v1/equipment/showcase-1/images/{image_id}/content"

    response = api.get(base)
    assert response.status_code == 200
    assert response.content == image_bytes
    assert response.headers["content-type"] == "image/png"
    assert response.headers["cache-control"] == "private, no-store"
    assert response.headers["x-content-type-options"] == "nosniff"

    other_equipment = api.get(f"/api/v1/equipment/showcase-2/images/{image_id}/content")
    assert other_equipment.status_code == 404

    saved = repository.get_image("showcase-1", image_id)
    content, media_type, checksum = storage.objects[saved.storage_key]
    storage.objects[saved.storage_key] = (content + b"altered", media_type, checksum)
    corrupted = api.get(base)
    assert corrupted.status_code == 503
    assert corrupted.json()["detail"]["code"] == "object_storage_unavailable"


def test_external_stage_does_not_return_private_s3_signed_urls(tmp_path: Path, monkeypatch) -> None:
    monkeypatch.setenv("NEXOLAB_EQUIPMENT_IMAGE_AUTHENTICATED_URLS", "true")
    api, _, _ = client(tmp_path)
    uploaded = api.post(
        "/api/v1/equipment/showcase-1/images",
        files={"file": ("showcase.png", png_bytes(), "image/png")},
    )
    assert uploaded.status_code == 201
    image_id = uploaded.json()["id"]
    expected = f"/api/v1/equipment/showcase-1/images/{image_id}/content"
    assert uploaded.json()["content_url"] == expected
    assert "memory://" not in uploaded.text
    assert "X-Amz-" not in uploaded.text
    response = api.get(expected)
    assert response.status_code == 200
    assert response.content == png_bytes()


def test_marker_display_settings_round_trip_defaults_validation_and_publish(tmp_path: Path) -> None:
    """#2274 (Smart Layout SL-02): the scheme's marker size travels with the draft and the published revision."""
    api, _, _ = client(tmp_path)

    draft = api.get("/api/v1/equipment/showcase-1/layout/draft")
    assert draft.json()["display"] == {
        "marker_mode": "compact",
        "marker_size_percent": 100,
        "marker_size_overrides": {},
    }
    image = api.post(
        "/api/v1/equipment/showcase-1/images",
        headers={"X-Actor-Id": "operator-1"},
        files={"file": ("showcase.png", png_bytes(), "image/png")},
    ).json()

    refused = api.put(
        "/api/v1/equipment/showcase-1/layout/draft",
        headers={"If-Match": draft.headers["etag"]},
        json={"image_id": image["id"], "placements": [], "display": {"marker_size_percent": 47}},
    )
    assert refused.status_code == 422

    saved = api.put(
        "/api/v1/equipment/showcase-1/layout/draft",
        headers={"If-Match": draft.headers["etag"]},
        json={
            "image_id": image["id"],
            "placements": [{"sensor_id": "sensor-1", "x": 0.25, "y": 0.5}],
            "display": {"marker_size_percent": 70},
        },
    )
    assert saved.status_code == 200
    assert saved.json()["display"]["marker_size_percent"] == 70

    # an older client without the field keeps the size
    kept = api.put(
        "/api/v1/equipment/showcase-1/layout/draft",
        headers={"If-Match": saved.headers["etag"]},
        json={"image_id": image["id"], "placements": [{"sensor_id": "sensor-1", "x": 0.3, "y": 0.5}]},
    )
    assert kept.json()["display"]["marker_size_percent"] == 70

    published = api.post(
        "/api/v1/equipment/showcase-1/layout/publish",
        headers={"If-Match": kept.headers["etag"]},
        json={"actor_id": "operator-1"},
    )
    assert published.status_code == 201
    assert published.json()["published"]["display"]["marker_size_percent"] == 70
    current = api.get("/api/v1/equipment/showcase-1/layout/published")
    assert current.status_code == 200
    assert current.json()["display"]["marker_size_percent"] == 70
