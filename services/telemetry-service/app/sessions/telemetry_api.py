from __future__ import annotations

from datetime import datetime, timedelta
from typing import Annotated, Any, Callable

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel

from app.contracts import Alarm, Quality
from app.security.authorization import AuthenticatedPrincipal, Permission, Role
from app.security.dependencies import AuthorizedRequest, SecurityDependencies
from app.sessions.statistics import STATISTICS_VERSION
from app.sessions.statistics_repository import (
    SessionStatisticsTooLargeError,
    load_session_statistics,
)
from app.sessions.telemetry_attribution import (
    SessionAwareDatabase,
    SessionTelemetryQuery,
)


class AttributedTelemetrySampleResponse(BaseModel):
    event_id: str
    node_id: str
    captured_at: datetime
    metric: str
    value: float | None
    unit: str
    quality: Quality
    source: str
    equipment_id: str
    channel_id: str
    alarm: Alarm | None
    raw_value: int | None
    raw_status: int | None
    received_at: datetime
    session_id: str
    stage_id: str | None
    binding_id: str
    config_snapshot_id: str
    resolver_version: str


class SessionChannelStatisticsResponse(BaseModel):
    equipment_id: str
    channel_id: str
    metric: str
    unit: str
    stage_id: str | None
    sample_count: int
    valid_count: int
    invalid_count: int
    paused_count: int
    minimum: float | None
    maximum: float | None
    mean: float | None
    stddev: float | None
    first_captured_at: datetime | None
    last_captured_at: datetime | None
    median_interval_seconds: float | None
    gap_count: int
    longest_gap_seconds: float | None
    limited_seconds: float
    in_range_seconds: float
    time_in_range_ratio: float | None
    out_of_range_count: int
    limited_count: int


class SessionStatisticsResponse(BaseModel):
    """#1934: the statistics the report protocol prints, computed by the same module."""

    statistics_version: str
    sample_count: int
    items: list[SessionChannelStatisticsResponse]


class AttributedTelemetryCollectionResponse(BaseModel):
    items: list[AttributedTelemetrySampleResponse]
    count: int
    limit: int
    offset: int
    next_offset: int | None


def _collection(
    rows: list[dict[str, Any]],
    *,
    limit: int,
    offset: int,
) -> AttributedTelemetryCollectionResponse:
    has_more = len(rows) > limit
    page = rows[:limit]
    return AttributedTelemetryCollectionResponse(
        items=[AttributedTelemetrySampleResponse.model_validate(item) for item in page],
        count=len(page),
        limit=limit,
        offset=offset,
        next_offset=offset + limit if has_more else None,
    )


def create_session_telemetry_router(
    database: SessionAwareDatabase,
    *,
    max_history_days: int,
    max_page_size: int,
    security_dependencies: SecurityDependencies | None = None,
) -> APIRouter:
    router = APIRouter(
        prefix="/api/v1/sessions/{session_id}/telemetry",
        tags=["session-telemetry"],
    )
    read_access = _read_access_dependency(security_dependencies)

    def require_session(
        session_id: str,
        organization_id: str,
    ) -> None:
        if not database.session_exists(session_id, organization_id):
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail={
                    "code": "session_not_found",
                    "message": f"session {session_id!r} was not found",
                },
            )

    def validate_limit(limit: int) -> None:
        if limit > max_page_size:
            raise HTTPException(
                status_code=422,
                detail=f"limit must not exceed {max_page_size}",
            )

    @router.get("/latest", response_model=AttributedTelemetryCollectionResponse)
    def latest(
        session_id: str,
        authorized: AuthorizedRequest = Depends(read_access),
        stage_id: str | None = None,
        node_id: str | None = None,
        equipment_id: str | None = None,
        channel_id: str | None = None,
        metric: str | None = None,
        quality: Quality | None = None,
        alarm: Alarm | None = None,
        limit: Annotated[int, Query(ge=1, le=1000)] = 200,
        offset: Annotated[int, Query(ge=0)] = 0,
    ) -> AttributedTelemetryCollectionResponse:
        require_session(session_id, authorized.principal.organization_id)
        validate_limit(limit)
        rows = database.session_latest_samples(
            session_id=session_id,
            query=SessionTelemetryQuery(
                stage_id=stage_id,
                node_id=node_id,
                equipment_id=equipment_id,
                channel_id=channel_id,
                metric=metric,
                quality=quality,
                alarm=alarm,
            ),
            limit=limit + 1,
            offset=offset,
        )
        return _collection(rows, limit=limit, offset=offset)

    @router.get("/statistics", response_model=SessionStatisticsResponse)
    def statistics(
        session_id: str,
        authorized: AuthorizedRequest = Depends(read_access),
    ) -> SessionStatisticsResponse:
        require_session(session_id, authorized.principal.organization_id)
        try:
            result = load_session_statistics(database, session_id)
        except SessionStatisticsTooLargeError as error:
            raise HTTPException(
                status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
                detail={"code": error.code, "message": str(error)},
            ) from error
        return SessionStatisticsResponse(
            statistics_version=STATISTICS_VERSION,
            sample_count=result.sample_count,
            items=[
                SessionChannelStatisticsResponse.model_validate(item.as_payload())
                for item in result.items
            ],
        )

    @router.get("/history", response_model=AttributedTelemetryCollectionResponse)
    def history(
        session_id: str,
        from_at: Annotated[datetime, Query(alias="from")],
        to_at: Annotated[datetime, Query(alias="to")],
        authorized: AuthorizedRequest = Depends(read_access),
        stage_id: str | None = None,
        node_id: str | None = None,
        equipment_id: str | None = None,
        channel_id: str | None = None,
        metric: str | None = None,
        quality: Quality | None = None,
        alarm: Alarm | None = None,
        limit: Annotated[int, Query(ge=1, le=1000)] = 200,
        offset: Annotated[int, Query(ge=0)] = 0,
    ) -> AttributedTelemetryCollectionResponse:
        require_session(session_id, authorized.principal.organization_id)
        validate_limit(limit)
        if from_at.tzinfo is None or to_at.tzinfo is None:
            raise HTTPException(
                status_code=422,
                detail="from and to must be timezone-aware timestamps",
            )
        if from_at >= to_at:
            raise HTTPException(status_code=422, detail="from must be earlier than to")
        if to_at - from_at > timedelta(days=max_history_days):
            raise HTTPException(
                status_code=422,
                detail=f"history range must not exceed {max_history_days} days",
            )

        rows = database.session_history_samples(
            session_id=session_id,
            query=SessionTelemetryQuery(
                stage_id=stage_id,
                node_id=node_id,
                equipment_id=equipment_id,
                channel_id=channel_id,
                metric=metric,
                quality=quality,
                alarm=alarm,
                from_at=from_at,
                to_at=to_at,
            ),
            limit=limit + 1,
            offset=offset,
        )
        return _collection(rows, limit=limit, offset=offset)

    return router


def _read_access_dependency(
    security_dependencies: SecurityDependencies | None,
) -> Callable[..., AuthorizedRequest]:
    if security_dependencies is not None:
        return security_dependencies.authorized_request(Permission.READ_TELEMETRY)

    def development_access() -> AuthorizedRequest:
        return AuthorizedRequest(
            identity_id=None,
            principal=AuthenticatedPrincipal(
                subject="development-system",
                organization_id="00000000-0000-0000-0000-000000000001",
                roles=frozenset({Role.ADMINISTRATOR}),
                provider="disabled",
            ),
        )

    return development_access
