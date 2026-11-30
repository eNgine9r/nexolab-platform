"""Loads a session's attributed samples, events and limits for the shared statistics (#1934)."""

from __future__ import annotations

from dataclasses import dataclass

from sqlalchemy import select

from app.db import TelemetrySample
from app.sessions.models import SessionEvent, SessionLimit
from app.sessions.statistics import (
    ChannelStatistics,
    compute_session_statistics,
    limits_from_payloads,
    pause_intervals,
    sample_from_mapping,
)
from app.sessions.telemetry_attribution import (
    SessionAwareDatabase,
    TelemetrySessionContext,
)

# A bound on what one request may load on the edge device; a longer session is summarised by its report.
MAX_STATISTICS_SAMPLES = 500_000


class SessionStatisticsTooLargeError(RuntimeError):
    code = "session_statistics_too_large"


@dataclass(frozen=True, slots=True)
class SessionStatisticsResult:
    items: list[ChannelStatistics]
    sample_count: int


def load_session_statistics(
    database: SessionAwareDatabase,
    session_id: str,
    *,
    max_samples: int = MAX_STATISTICS_SAMPLES,
) -> SessionStatisticsResult:
    sample = TelemetrySample.__table__
    context = TelemetrySessionContext.__table__
    statement = (
        select(
            sample.c.captured_at,
            sample.c.equipment_id,
            sample.c.channel_id,
            sample.c.metric,
            sample.c.unit,
            sample.c.value,
            sample.c.quality,
            context.c.stage_id,
            context.c.binding_id,
        )
        .select_from(sample.join(context, sample.c.event_id == context.c.telemetry_event_id))
        .where(context.c.session_id == session_id)
        .order_by(sample.c.captured_at, sample.c.event_id)
        .limit(max_samples + 1)
    )
    event_statement = (
        select(SessionEvent.occurred_at, SessionEvent.next_state)
        .where(SessionEvent.session_id == session_id)
        .order_by(SessionEvent.occurred_at, SessionEvent.id)
    )
    limit_statement = select(
        SessionLimit.metric,
        SessionLimit.unit,
        SessionLimit.version,
        SessionLimit.effective_at,
        SessionLimit.lower_limit,
        SessionLimit.upper_limit,
        SessionLimit.binding_id,
    ).where(SessionLimit.session_id == session_id)
    with database.engine.connect() as connection:
        rows = [sample_from_mapping(row) for row in connection.execute(statement).mappings()]
        if len(rows) > max_samples:
            raise SessionStatisticsTooLargeError(
                f"the session has more than {max_samples} samples; use its report for the full statistics"
            )
        events = list(connection.execute(event_statement).mappings())
        limits = limits_from_payloads(connection.execute(limit_statement).mappings())
    return SessionStatisticsResult(
        items=compute_session_statistics(rows, pauses=pause_intervals(events), limits=limits),
        sample_count=len(rows),
    )
