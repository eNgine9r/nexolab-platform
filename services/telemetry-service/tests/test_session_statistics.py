"""#1934: one statistics definition for the session screen and the report protocol."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from decimal import Decimal

import pytest

from app.sessions.statistics import (
    PauseInterval,
    StatisticsLimit,
    StatisticsSample,
    compute_session_statistics,
    limits_from_payloads,
    pause_intervals,
    sample_from_mapping,
)

T0 = datetime(2026, 11, 30, 8, 0, tzinfo=UTC)


def sample(
    seconds: float,
    value: object,
    *,
    quality: str = "valid",
    stage_id: str | None = None,
    binding_id: str | None = "binding-1",
) -> StatisticsSample:
    return StatisticsSample(
        captured_at=T0 + timedelta(seconds=seconds),
        equipment_id="cabinet-1",
        channel_id="t1",
        metric="temperature",
        unit="°C",
        value=value,
        quality=quality,
        stage_id=stage_id,
        binding_id=binding_id,
    )


def whole(rows):
    return [row for row in rows if row.stage_id is None]


def test_only_valid_numeric_samples_count_and_the_stddev_is_the_sample_stddev() -> None:
    rows = compute_session_statistics(
        [
            sample(0, "2"),
            sample(10, "4"),
            sample(20, "4"),
            sample(30, "4"),
            sample(40, "5"),
            sample(50, "5"),
            sample(60, "7"),
            sample(70, "9"),
            sample(80, "100", quality="invalid"),
            sample(90, ""),
            sample(100, "NaN"),
        ]
    )
    [row] = whole(rows)
    assert (row.sample_count, row.valid_count, row.invalid_count, row.paused_count) == (11, 8, 3, 0)
    assert (row.minimum, row.maximum, row.mean) == (Decimal(2), Decimal(9), Decimal(5))
    # values 2,4,4,4,5,5,7,9: squared deviations sum to 32; sample variance 32 / 7
    assert row.stddev == pytest.approx(Decimal(32 / 7).sqrt(), rel=Decimal("1e-9"))
    assert row.median_interval_seconds == 10
    assert row.gap_count == 0


def test_paused_samples_are_excluded_and_the_pause_is_not_a_gap() -> None:
    events = [
        {"occurred_at": T0.isoformat(), "next_state": "running"},
        {"occurred_at": (T0 + timedelta(seconds=25)).isoformat(), "next_state": "paused"},
        {"occurred_at": (T0 + timedelta(seconds=300)).isoformat(), "next_state": "running"},
    ]
    pauses = pause_intervals(events)
    assert pauses == [PauseInterval(T0 + timedelta(seconds=25), T0 + timedelta(seconds=300))]
    samples = [sample(seconds, "5") for seconds in (0, 10, 20)]
    samples += [sample(seconds, "40") for seconds in (30, 100, 200)]  # door open while paused
    samples += [sample(seconds, "5") for seconds in (300, 310, 320)]
    [row] = whole(compute_session_statistics(samples, pauses=pauses))
    assert row.paused_count == 3
    assert row.valid_count == 6
    assert row.maximum == Decimal(5)
    assert row.gap_count == 0


def test_a_long_interval_without_a_pause_is_a_gap() -> None:
    samples = [sample(seconds, "5") for seconds in (0, 10, 20, 30, 330, 340)]
    [row] = whole(compute_session_statistics(samples))
    assert row.gap_count == 1
    assert row.longest_gap_seconds == 300


def test_time_in_range_uses_the_newest_effective_limit_and_a_binding_limit_wins() -> None:
    limits = [
        StatisticsLimit("temperature", "°C", 1, T0 - timedelta(hours=1), Decimal(0), Decimal(10)),
        StatisticsLimit(
            "temperature", "°C", 1, T0 - timedelta(hours=1), Decimal(0), Decimal(4), binding_id="binding-1"
        ),
    ]
    samples = [sample(seconds, value) for seconds, value in ((0, "3"), (10, "3"), (20, "6"), (30, "3"))]
    [row] = whole(compute_session_statistics(samples, limits=limits))
    # binding limit 0..4: three of four samples inside, each held one 10 s interval
    assert row.out_of_range_count == 1
    assert row.limited_seconds == 40
    assert row.in_range_seconds == 30
    assert row.time_in_range_ratio == pytest.approx(0.75)

    other_binding = [sample(seconds, "6", binding_id="binding-2") for seconds in (0, 10)]
    [row] = whole(compute_session_statistics(other_binding, limits=limits))
    assert row.out_of_range_count == 0  # session-wide limit 0..10 applies


def test_the_last_sample_before_a_pause_holds_only_until_the_pause() -> None:
    pauses = [PauseInterval(T0 + timedelta(seconds=21), None)]
    limits = [StatisticsLimit("temperature", "°C", 1, T0 - timedelta(hours=1), Decimal(0), Decimal(4))]
    samples = [sample(0, "3"), sample(10, "3"), sample(20, "6")]
    [row] = whole(compute_session_statistics(samples, pauses=pauses, limits=limits))
    assert row.limited_seconds == 21
    assert row.in_range_seconds == 20
    assert row.time_in_range_ratio == pytest.approx(20 / 21)


def test_a_single_sample_outside_its_limit_is_counted_without_a_time_share() -> None:
    limits = [StatisticsLimit("temperature", "°C", 1, T0 - timedelta(hours=1), None, Decimal(5))]
    [row] = whole(compute_session_statistics([sample(0, "10")], limits=limits))
    assert (row.limited_count, row.out_of_range_count, row.time_in_range_ratio) == (1, 1, None)


def test_a_newer_unbounded_limit_version_supersedes_earlier_bounds() -> None:
    limits = [
        StatisticsLimit("temperature", "°C", 1, T0 - timedelta(hours=1), None, Decimal(5)),
        StatisticsLimit("temperature", "°C", 2, T0 + timedelta(seconds=15), None, None),
    ]
    samples = [sample(0, "10"), sample(10, "10"), sample(20, "10"), sample(30, "10")]
    [row] = whole(compute_session_statistics(samples, limits=limits))
    # only the samples before version 2 are limited (and out of range)
    assert row.out_of_range_count == 2
    assert row.limited_seconds == 20


def test_statistics_are_given_for_the_whole_session_and_per_stage() -> None:
    samples = [sample(0, "1", stage_id="stage-a"), sample(10, "3", stage_id="stage-a")]
    samples += [sample(20, "10", stage_id="stage-b"), sample(30, "20", stage_id="stage-b")]
    rows = compute_session_statistics(samples)
    assert [(row.stage_id, row.mean) for row in rows] == [
        (None, Decimal("8.5")),
        ("stage-a", Decimal(2)),
        ("stage-b", Decimal(15)),
    ]


def test_report_rows_and_limit_payloads_convert_without_loss() -> None:
    converted = sample_from_mapping(
        {
            "captured_at": "2026-11-30T08:00:00Z",
            "equipment_id": "cabinet-1",
            "channel_id": "t1",
            "metric": "temperature",
            "unit": "°C",
            "value": "-1.5",
            "quality": "valid",
            "stage_id": "",
            "binding_id": "binding-1",
        }
    )
    assert converted.captured_at == T0
    assert converted.stage_id is None
    assert converted.binding_id == "binding-1"
    [limit] = limits_from_payloads(
        [
            {
                "metric": "temperature",
                "unit": "°C",
                "version": 2,
                "effective_at": "2026-11-30T07:00:00+00:00",
                "lower_limit": -5.0,
                "upper_limit": None,
                "binding_id": None,
            }
        ]
    )
    assert (limit.version, limit.lower, limit.upper, limit.binding_id) == (2, Decimal("-5.0"), None, None)


def test_the_statistics_endpoint_returns_the_shared_statistics(tmp_path) -> None:
    from fastapi.testclient import TestClient

    from app.config import Settings
    from app.main import create_app

    settings = Settings(
        database_url=f"sqlite:///{tmp_path / 'statistics.db'}",
        auto_create_schema=True,
        mqtt_enabled=False,
        retention_enabled=False,
    )
    with TestClient(create_app(settings)) as client:
        created = client.post(
            "/api/v1/sessions",
            headers={"Idempotency-Key": "create-statistics"},
            json={
                "session_number": "NXL-STAT-001",
                "title": "Statistics",
                "test_object": "K106",
                "node_id": "edge-01",
                "actor_id": "operator-1",
            },
        )
        assert created.status_code == 201, created.text
        session_id = created.json()["session"]["id"]
        response = client.get(f"/api/v1/sessions/{session_id}/telemetry/statistics")
        assert response.status_code == 200, response.text
        body = response.json()
        assert body["statistics_version"] == "nexolab.session-statistics.v1"
        assert body["sample_count"] == 0
        assert body["items"] == []
        missing = client.get("/api/v1/sessions/00000000-0000-4000-8000-000000000999/telemetry/statistics")
        assert missing.status_code == 404


def test_only_the_limits_applied_to_a_channel_are_reported_for_it() -> None:
    own = StatisticsLimit("temperature", "°C", 1, T0 - timedelta(hours=1), Decimal(0), Decimal(10), binding_id="binding-1")
    other = StatisticsLimit(
        "temperature", "°C", 1, T0 - timedelta(hours=1), Decimal(100), Decimal(110), binding_id="binding-2"
    )
    [row] = whole(compute_session_statistics([sample(0, "5"), sample(10, "5")], limits=[own, other]))
    assert row.applied_limits == (own,)
