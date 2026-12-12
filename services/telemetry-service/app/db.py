from __future__ import annotations

from contextlib import nullcontext
from dataclasses import dataclass, replace
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import uuid4

from sqlalchemy import (
    BigInteger,
    Boolean,
    DateTime,
    Float,
    Index,
    Integer,
    JSON,
    LargeBinary,
    String,
    and_,
    create_engine,
    delete,
    func,
    or_,
    select,
    text,
    update,
)
from sqlalchemy.dialects.postgresql import insert as postgresql_insert
from sqlalchemy.exc import OperationalError
from sqlalchemy.exc import TimeoutError as SQLAlchemyTimeoutError
from sqlalchemy.dialects.sqlite import insert as sqlite_insert
from sqlalchemy.orm import DeclarativeBase, Mapped, Session, mapped_column, sessionmaker

from app.contracts import TelemetryEvent
from app.committed_receipts import CommittedReceiptIdentity, prepare_committed_receipt


TELEMETRY_HISTORY_ADVISORY_LOCK_ID = 263_000_001
# #1807: history reads use their own bounded pool so chart loading can never starve ingestion or
# the other APIs of connections, and they fail fast inside the browser's 8 s request budget
# instead of queueing for the default 30 s pool checkout.
HISTORY_READ_POOL_SIZE = 4
HISTORY_READ_POOL_TIMEOUT_SECONDS = 2.0
HISTORY_READ_STATEMENT_TIMEOUT_MS = 6_000


class HistoryCapacityError(RuntimeError):
    """History read capacity or time budget exhausted; the client should retry later."""


def _is_statement_timeout(error: OperationalError) -> bool:
    # PostgreSQL SQLSTATE 57014 query_canceled (statement_timeout).
    return getattr(getattr(error, "orig", None), "sqlstate", None) == "57014"


class Base(DeclarativeBase):
    pass


class TelemetrySample(Base):
    __tablename__ = "telemetry_samples"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    event_id: Mapped[str] = mapped_column(String(36), nullable=False, unique=True)
    node_id: Mapped[str] = mapped_column(String(128), nullable=False)
    captured_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False
    )
    metric: Mapped[str] = mapped_column(String(128), nullable=False)
    value: Mapped[float | None] = mapped_column(Float, nullable=True)
    unit: Mapped[str] = mapped_column(String(32), nullable=False)
    quality: Mapped[str] = mapped_column(String(32), nullable=False)
    source: Mapped[str] = mapped_column(String(128), nullable=False)
    equipment_id: Mapped[str] = mapped_column(String(128), nullable=False)
    channel_id: Mapped[str] = mapped_column(String(128), nullable=False)
    alarm: Mapped[str | None] = mapped_column(String(32), nullable=True)
    raw_value: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
    raw_status: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
    raw_payload: Mapped[dict[str, Any]] = mapped_column(JSON, nullable=False)
    raw_payload_retained: Mapped[bool] = mapped_column(
        Boolean,
        nullable=False,
        default=True,
        server_default=text("true"),
    )
    received_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )


class TelemetryCommittedReceipt(Base):
    """Transactional intent only; a separate authenticated publisher owns delivery."""

    __tablename__ = "telemetry_committed_receipts"

    event_id: Mapped[str] = mapped_column(String(36), primary_key=True)
    receipt_id: Mapped[str] = mapped_column(String(36), nullable=False, unique=True)
    organization_id: Mapped[str] = mapped_column(String(36), nullable=False)
    node_id: Mapped[str] = mapped_column(String(128), nullable=False)
    node_sequence: Mapped[int] = mapped_column(BigInteger, nullable=False)
    topic: Mapped[str] = mapped_column(String(256), nullable=False)
    payload: Mapped[dict[str, Any]] = mapped_column(JSON, nullable=False)
    committed_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    published_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    attempts: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    next_attempt_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


Index(
    "ix_telemetry_committed_receipts_pending",
    TelemetryCommittedReceipt.published_at,
    TelemetryCommittedReceipt.committed_at,
)
Index(
    "uq_telemetry_committed_receipts_node_sequence",
    TelemetryCommittedReceipt.organization_id,
    TelemetryCommittedReceipt.node_id,
    TelemetryCommittedReceipt.node_sequence,
    unique=True,
)


class TelemetryLatest(Base):
    """Bounded durable projection containing one row per canonical telemetry series."""

    __tablename__ = "telemetry_latest"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    sample_id: Mapped[int] = mapped_column(Integer, nullable=False)
    event_id: Mapped[str] = mapped_column(String(36), nullable=False)
    node_id: Mapped[str] = mapped_column(String(128), nullable=False)
    captured_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False
    )
    metric: Mapped[str] = mapped_column(String(128), nullable=False)
    value: Mapped[float | None] = mapped_column(Float, nullable=True)
    unit: Mapped[str] = mapped_column(String(32), nullable=False)
    quality: Mapped[str] = mapped_column(String(32), nullable=False)
    source: Mapped[str] = mapped_column(String(128), nullable=False)
    equipment_id: Mapped[str] = mapped_column(String(128), nullable=False)
    channel_id: Mapped[str] = mapped_column(String(128), nullable=False)
    alarm: Mapped[str | None] = mapped_column(String(32), nullable=True)
    raw_value: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
    raw_status: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
    stale_after_seconds: Mapped[float | None] = mapped_column(Float, nullable=True)
    received_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)

    @property
    def raw_payload(self) -> dict[str, Any]:
        """Expose only delivery metadata needed by the existing projection contract."""
        if self.stale_after_seconds is None:
            return {}
        return {"stale_after_seconds": self.stale_after_seconds}


class DeadLetterEvent(Base):
    __tablename__ = "telemetry_dead_letters"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    topic: Mapped[str | None] = mapped_column(String(256), nullable=True)
    reason_code: Mapped[str] = mapped_column(String(64), nullable=False)
    reason_detail: Mapped[str] = mapped_column(String(2048), nullable=False)
    payload: Mapped[bytes] = mapped_column(LargeBinary, nullable=False)
    payload_size: Mapped[int] = mapped_column(Integer, nullable=False)
    payload_truncated: Mapped[bool] = mapped_column(Boolean, nullable=False)
    received_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )


Index(
    "ix_telemetry_channel_captured",
    TelemetrySample.node_id,
    TelemetrySample.equipment_id,
    TelemetrySample.channel_id,
    TelemetrySample.captured_at,
)
Index(
    "ix_telemetry_metric_captured",
    TelemetrySample.metric,
    TelemetrySample.captured_at,
)
Index(
    "ix_telemetry_latest_lookup",
    TelemetrySample.node_id,
    TelemetrySample.equipment_id,
    TelemetrySample.channel_id,
    TelemetrySample.metric,
    TelemetrySample.captured_at,
    TelemetrySample.event_id,
)
Index(
    "ix_telemetry_history_lookup",
    TelemetrySample.node_id,
    TelemetrySample.channel_id,
    TelemetrySample.captured_at,
    TelemetrySample.event_id,
)
Index(
    "uq_telemetry_latest_series",
    TelemetryLatest.node_id,
    TelemetryLatest.equipment_id,
    TelemetryLatest.channel_id,
    TelemetryLatest.metric,
    unique=True,
)
Index(
    "ix_telemetry_latest_order",
    TelemetryLatest.captured_at,
    TelemetryLatest.event_id,
)
Index(
    "ix_telemetry_latest_filters",
    TelemetryLatest.quality,
    TelemetryLatest.alarm,
    TelemetryLatest.captured_at,
    TelemetryLatest.event_id,
)
Index(
    "ix_dead_letter_reason_received",
    DeadLetterEvent.reason_code,
    DeadLetterEvent.received_at,
)
Index(
    "ix_dead_letter_received",
    DeadLetterEvent.received_at,
)


@dataclass(frozen=True)
class TelemetryQuery:
    node_id: str | None = None
    equipment_id: str | None = None
    channel_id: str | None = None
    metric: str | None = None
    quality: str | None = None
    alarm: str | None = None
    from_at: datetime | None = None
    to_at: datetime | None = None
    received_before: datetime | None = None


@dataclass(frozen=True)
class RetentionResult:
    telemetry_deleted: int = 0
    raw_payloads_redacted: int = 0
    dead_letters_deleted: int = 0
    batches: int = 0
    backlog_remaining: bool = False
    duration_seconds: float = 0.0


@dataclass(frozen=True)
class RetentionInventory:
    """Read-only counts for an owner decision before telemetry deletion is enabled."""

    cutoff: str
    older_than_cutoff: int
    eligible: int
    preserved_session_evidence: int


def _stale_after_seconds(raw_payload: dict[str, Any]) -> float | None:
    value = raw_payload.get("stale_after_seconds")
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    resolved = float(value)
    return resolved if resolved > 0 else None


class Database:
    def __init__(
        self,
        database_url: str,
        *,
        connect_timeout_seconds: int = 3,
    ) -> None:
        connect_args: dict[str, Any] = {}
        if database_url.startswith("sqlite"):
            connect_args["check_same_thread"] = False
        elif database_url.startswith("postgresql"):
            connect_args["connect_timeout"] = connect_timeout_seconds

        self.engine = create_engine(
            database_url,
            pool_pre_ping=True,
            connect_args=connect_args,
        )
        self._sessions = sessionmaker(
            bind=self.engine,
            expire_on_commit=False,
            class_=Session,
        )
        if self.engine.dialect.name == "postgresql":
            self.history_engine = create_engine(
                database_url,
                pool_pre_ping=True,
                pool_size=HISTORY_READ_POOL_SIZE,
                max_overflow=0,
                pool_timeout=HISTORY_READ_POOL_TIMEOUT_SECONDS,
                connect_args=connect_args,
            )
        else:
            self.history_engine = self.engine
        self._history_sessions = sessionmaker(
            bind=self.history_engine,
            expire_on_commit=False,
            class_=Session,
        )

    def create_schema(self) -> None:
        Base.metadata.create_all(self.engine)

    def dispose(self) -> None:
        if self.history_engine is not self.engine:
            self.history_engine.dispose()
        self.engine.dispose()

    def ping(self) -> bool:
        try:
            with self.engine.connect() as connection:
                connection.execute(text("SELECT 1"))
            return True
        except Exception:
            return False

    @staticmethod
    def _latest_values(
        *,
        values: dict[str, Any],
        sample_id: int,
        received_at: datetime,
        raw_payload: dict[str, Any],
    ) -> dict[str, Any]:
        return {
            "sample_id": sample_id,
            "event_id": values["event_id"],
            "node_id": values["node_id"],
            "captured_at": values["captured_at"],
            "metric": values["metric"],
            "value": values["value"],
            "unit": values["unit"],
            "quality": values["quality"],
            "source": values["source"],
            "equipment_id": values["equipment_id"],
            "channel_id": values["channel_id"],
            "alarm": values["alarm"],
            "raw_value": values["raw_value"],
            "raw_status": values["raw_status"],
            "stale_after_seconds": _stale_after_seconds(raw_payload),
            "received_at": received_at,
        }

    @staticmethod
    def _upsert_latest(
        connection: Any,
        *,
        dialect: str,
        values: dict[str, Any],
    ) -> None:
        table = TelemetryLatest.__table__
        series_columns = ["node_id", "equipment_id", "channel_id", "metric"]
        update_columns = {
            key: value
            for key, value in values.items()
            if key not in {"node_id", "equipment_id", "channel_id", "metric"}
        }

        if dialect in {"postgresql", "sqlite"}:
            insert_fn = postgresql_insert if dialect == "postgresql" else sqlite_insert
            statement = insert_fn(table).values(**values)
            excluded = statement.excluded
            newer = or_(
                excluded.captured_at > table.c.captured_at,
                (
                    (excluded.captured_at == table.c.captured_at)
                    & (excluded.sample_id > table.c.sample_id)
                ),
            )
            statement = statement.on_conflict_do_update(
                index_elements=series_columns,
                set_=update_columns,
                where=newer,
            )
            connection.execute(statement)
            return

        key_filter = (
            (table.c.node_id == values["node_id"])
            & (table.c.equipment_id == values["equipment_id"])
            & (table.c.channel_id == values["channel_id"])
            & (table.c.metric == values["metric"])
        )
        existing = connection.execute(
            select(table.c.id, table.c.captured_at, table.c.sample_id).where(key_filter)
        ).first()
        if existing is None:
            connection.execute(table.insert().values(**values))
            return

        existing_captured_at = existing.captured_at
        incoming_captured_at = values["captured_at"]
        if existing_captured_at.tzinfo is None and incoming_captured_at.tzinfo is not None:
            existing_captured_at = existing_captured_at.replace(tzinfo=UTC)
        if incoming_captured_at.tzinfo is None and existing_captured_at.tzinfo is not None:
            incoming_captured_at = incoming_captured_at.replace(tzinfo=UTC)

        if (
            incoming_captured_at > existing_captured_at
            or (
                incoming_captured_at == existing_captured_at
                and values["sample_id"] > existing.sample_id
            )
        ):
            connection.execute(
                update(table).where(table.c.id == existing.id).values(**update_columns)
            )

    def persist(
        self,
        event: TelemetryEvent,
        raw_payload: dict[str, Any],
        *,
        receipt_identity: CommittedReceiptIdentity | None = None,
        receipt_outbox_max_pending: int = 10_000,
        connection: Any | None = None,
    ) -> bool:
        """Persist telemetry and optional central-receipt intent atomically.

        receipt_identity MUST come from a successful node-registry ingress
        authorization and a separately verified authenticated MQTT boundary.
        This parameter is opt-in; only the default-OFF #1762 committed path
        (NEXOLAB_COMMITTED_RECEIPTS=enabled) supplies it at runtime.
        """
        if receipt_identity is not None:
            if receipt_outbox_max_pending < 1:
                raise ValueError("invalid_receipt_outbox_capacity")
            receipt_identity.validate_raw(event, raw_payload)

        values = {
            "event_id": str(event.event_id),
            "node_id": event.node_id,
            "captured_at": event.captured_at,
            "metric": event.metric,
            "value": event.value,
            "unit": event.unit,
            "quality": event.quality,
            "source": event.source,
            "equipment_id": event.equipment_id,
            "channel_id": event.channel_id,
            "alarm": event.alarm,
            "raw_value": event.raw_value,
            "raw_status": event.raw_status,
            "raw_payload": raw_payload,
            "raw_payload_retained": True,
        }

        table = TelemetrySample.__table__
        dialect = self.engine.dialect.name
        if receipt_identity is not None and dialect != "postgresql":
            raise RuntimeError("postgresql_required_for_committed_receipt")

        if connection is not None and not connection.in_transaction():
            raise RuntimeError("receipt_persist_requires_active_transaction")

        with (self.engine.begin() if connection is None else nullcontext(connection)) as connection:
            if receipt_identity is not None and dialect == "postgresql":
                # Serialize capacity checks across concurrent central workers.
                connection.execute(
                    text("SELECT pg_advisory_xact_lock(:lock_id)"),
                    {"lock_id": 263_000_002},
                )
            if dialect == "postgresql":
                connection.execute(
                    text("SELECT pg_advisory_xact_lock_shared(:lock_id)"),
                    {"lock_id": TELEMETRY_HISTORY_ADVISORY_LOCK_ID},
                )
                statement = (
                    postgresql_insert(table)
                    .values(**values, received_at=func.clock_timestamp())
                    .on_conflict_do_nothing(index_elements=["event_id"])
                    .returning(table.c.id, table.c.received_at)
                )
                inserted = connection.execute(statement).first()
            elif dialect == "sqlite":
                statement = (
                    sqlite_insert(table)
                    .values(**values)
                    .on_conflict_do_nothing(index_elements=["event_id"])
                    .returning(table.c.id, table.c.received_at)
                )
                inserted = connection.execute(statement).first()
            else:
                existing = connection.execute(
                    select(TelemetrySample.id).where(
                        TelemetrySample.event_id == str(event.event_id)
                    )
                ).first()
                if existing is not None:
                    return False
                result = connection.execute(table.insert().values(**values))
                sample_id = int(result.inserted_primary_key[0])
                inserted = connection.execute(
                    select(table.c.id, table.c.received_at).where(table.c.id == sample_id)
                ).first()

            if inserted is None:
                if receipt_identity is not None:
                    existing = connection.execute(
                        select(TelemetrySample.raw_payload, TelemetrySample.node_id)
                        .where(TelemetrySample.event_id == str(event.event_id))
                    ).first()
                    if (
                        existing is None
                        or existing.node_id != receipt_identity.node_id
                        or existing.raw_payload != raw_payload
                    ):
                        raise ValueError("receipt_duplicate_event_identity_conflict")
                    self._queue_committed_receipt(
                        connection,
                        event_id=str(event.event_id),
                        identity=receipt_identity,
                        max_pending=receipt_outbox_max_pending,
                    )
                return False

            latest_values = self._latest_values(
                values=values,
                sample_id=int(inserted.id),
                received_at=inserted.received_at,
                raw_payload=raw_payload,
            )
            self._upsert_latest(
                connection,
                dialect=dialect,
                values=latest_values,
            )
            if receipt_identity is not None:
                self._queue_committed_receipt(
                    connection,
                    event_id=str(event.event_id),
                    identity=receipt_identity,
                    max_pending=receipt_outbox_max_pending,
                )
            return True

    @staticmethod
    def _queue_committed_receipt(
        connection: Any,
        *,
        event_id: str,
        identity: CommittedReceiptIdentity,
        max_pending: int,
    ) -> None:
        """Enqueue only under the caller's open telemetry transaction."""
        table = TelemetryCommittedReceipt.__table__
        existing = connection.execute(
            select(table).where(table.c.event_id == event_id)
        ).mappings().first()
        if existing is not None:
            if (
                existing["organization_id"] != identity.organization_id
                or existing["node_id"] != identity.node_id
                or existing["node_sequence"] != identity.node_sequence
                or existing["topic"] != identity.receipt_topic
            ):
                raise ValueError("receipt_outbox_identity_conflict")
            if existing["published_at"] is not None:
                pending = connection.scalar(
                    select(func.count())
                    .select_from(table)
                    .where(table.c.published_at.is_(None))
                )
                if pending is None or pending >= max_pending:
                    raise RuntimeError("receipt_outbox_capacity_reached")
                # A valid replay may request a fresh receipt if an old MQTT
                # reply was dropped or exceeded the seven-day freshness budget.
                # The original immutable PostgreSQL sample is first verified
                # by persist() before this reissue is permitted.
                payload, observed = prepare_committed_receipt(
                    event_id=event_id,
                    identity=identity,
                    receipt_id=str(uuid4()),
                )
                connection.execute(
                    table.update()
                    .where(table.c.event_id == event_id)
                    .values(
                        receipt_id=payload["receipt_id"],
                        payload=payload,
                        committed_at=observed,
                        published_at=None,
                        attempts=0,
                        next_attempt_at=None,
                    )
                )
            return
        pending = connection.scalar(
            select(func.count())
            .select_from(table)
            .where(table.c.published_at.is_(None))
        )
        if pending is None or pending >= max_pending:
            raise RuntimeError("receipt_outbox_capacity_reached")
        receipt_id = str(uuid4())
        payload, committed_at = prepare_committed_receipt(
            event_id=event_id, identity=identity, receipt_id=receipt_id
        )
        connection.execute(
            table.insert().values(
                event_id=event_id,
                receipt_id=receipt_id,
                organization_id=identity.organization_id,
                node_id=identity.node_id,
                node_sequence=identity.node_sequence,
                topic=identity.receipt_topic,
                payload=payload,
                committed_at=committed_at,
                published_at=None,
                attempts=0,
                next_attempt_at=None,
            )
        )

    def persist_dead_letter(
        self,
        *,
        payload: bytes,
        payload_size: int,
        payload_truncated: bool,
        reason_code: str,
        reason_detail: str,
        topic: str | None,
    ) -> int:
        statement = DeadLetterEvent.__table__.insert().values(
            topic=topic,
            reason_code=reason_code,
            reason_detail=reason_detail[:2048],
            payload=payload,
            payload_size=payload_size,
            payload_truncated=payload_truncated,
        )
        with self.engine.begin() as connection:
            result = connection.execute(statement)
            return int(result.inserted_primary_key[0])

    @staticmethod
    def _apply_filters(statement: Any, query: TelemetryQuery) -> Any:
        filters = []
        if query.node_id is not None:
            filters.append(TelemetrySample.node_id == query.node_id)
        if query.equipment_id is not None:
            filters.append(TelemetrySample.equipment_id == query.equipment_id)
        if query.channel_id is not None:
            filters.append(TelemetrySample.channel_id == query.channel_id)
        if query.metric is not None:
            filters.append(TelemetrySample.metric == query.metric)
        if query.quality is not None:
            filters.append(TelemetrySample.quality == query.quality)
        if query.alarm is not None:
            filters.append(TelemetrySample.alarm == query.alarm)
        if query.from_at is not None:
            filters.append(TelemetrySample.captured_at >= query.from_at)
        if query.to_at is not None:
            filters.append(TelemetrySample.captured_at < query.to_at)
        if query.received_before is not None:
            filters.append(TelemetrySample.received_at <= query.received_before)
        if filters:
            statement = statement.where(*filters)
        return statement

    @staticmethod
    def _apply_latest_filters(statement: Any, query: TelemetryQuery) -> Any:
        filters = []
        if query.node_id is not None:
            filters.append(TelemetryLatest.node_id == query.node_id)
        if query.equipment_id is not None:
            filters.append(TelemetryLatest.equipment_id == query.equipment_id)
        if query.channel_id is not None:
            filters.append(TelemetryLatest.channel_id == query.channel_id)
        if query.metric is not None:
            filters.append(TelemetryLatest.metric == query.metric)
        if query.quality is not None:
            filters.append(TelemetryLatest.quality == query.quality)
        if query.alarm is not None:
            filters.append(TelemetryLatest.alarm == query.alarm)
        if query.from_at is not None:
            filters.append(TelemetryLatest.captured_at >= query.from_at)
        if query.to_at is not None:
            filters.append(TelemetryLatest.captured_at < query.to_at)
        if query.received_before is not None:
            filters.append(TelemetryLatest.received_at <= query.received_before)
        if filters:
            statement = statement.where(*filters)
        return statement

    def latest_samples(
        self,
        *,
        query: TelemetryQuery,
        limit: int,
        offset: int,
    ) -> list[TelemetryLatest]:
        statement = select(TelemetryLatest)
        statement = self._apply_latest_filters(statement, query)
        statement = (
            statement.order_by(
                TelemetryLatest.captured_at.desc(),
                TelemetryLatest.event_id.desc(),
            )
            .limit(limit)
            .offset(offset)
        )
        with self._sessions() as session:
            return list(session.scalars(statement))

    def _history_statement(
        self,
        *,
        query: TelemetryQuery,
        limit: int,
        offset: int,
    ) -> Any:
        statement = select(TelemetrySample)
        statement = self._apply_filters(statement, query)
        return (
            statement.order_by(
                TelemetrySample.captured_at.desc(),
                TelemetrySample.event_id.desc(),
            )
            .limit(limit)
            .offset(offset)
        )

    def history_samples(
        self,
        *,
        query: TelemetryQuery,
        limit: int,
        offset: int,
    ) -> list[TelemetrySample]:
        statement = self._history_statement(
            query=query,
            limit=limit,
            offset=offset,
        )
        with self._sessions() as session:
            return list(session.scalars(statement))

    def history_snapshot_samples(
        self,
        *,
        query: TelemetryQuery,
        limit: int,
        offset: int,
        snapshot_at: datetime | None = None,
    ) -> tuple[list[TelemetrySample], datetime]:
        """One history page under an ingestion snapshot watermark.

        #1807: the watermark is fixed in its own short transaction. The exclusive advisory lock
        waits for in-flight inserts (which hold it shared) and is released at once, so the
        page SELECT never blocks ingestion or other history requests. Previously the lock was
        held for the whole SELECT, and concurrent chart loads exhausted the shared pool.
        """
        try:
            resolved_snapshot_at = (
                snapshot_at if snapshot_at is not None else self._establish_history_snapshot()
            )
            if not isinstance(resolved_snapshot_at, datetime):
                raise RuntimeError("Unable to establish telemetry history snapshot")
            snapshot_query = replace(query, received_before=resolved_snapshot_at)
            statement = self._history_statement(query=snapshot_query, limit=limit, offset=offset)
            with self._history_sessions() as session:
                with session.begin():
                    self._limit_history_statement(session)
                    rows = list(session.scalars(statement))
        except SQLAlchemyTimeoutError as error:
            raise HistoryCapacityError("History read capacity is exhausted") from error
        except OperationalError as error:
            if _is_statement_timeout(error):
                raise HistoryCapacityError("History query exceeded its time budget") from error
            raise
        return rows, resolved_snapshot_at

    def _establish_history_snapshot(self) -> datetime:
        with self._history_sessions() as session:
            with session.begin():
                if self.history_engine.dialect.name != "postgresql":
                    return datetime.now(UTC)
                self._limit_history_statement(session)
                session.execute(
                    text("SELECT pg_advisory_xact_lock(:lock_id)"),
                    {"lock_id": TELEMETRY_HISTORY_ADVISORY_LOCK_ID},
                )
                resolved = session.scalar(select(func.clock_timestamp()))
        if not isinstance(resolved, datetime):
            raise RuntimeError("Unable to establish telemetry history snapshot")
        return resolved

    def _limit_history_statement(self, session: Session) -> None:
        if self.history_engine.dialect.name == "postgresql":
            session.execute(
                text(f"SET LOCAL statement_timeout = {int(HISTORY_READ_STATEMENT_TIMEOUT_MS)}")
            )

    @staticmethod
    def _session_linked() -> Any:
        """Predicate for samples that are laboratory session evidence (#1551).

        Two independent guards (ADR 0014):

        * the sample is attributed to a session: telemetry_session_contexts
          references samples with ON DELETE CASCADE up to revision 0042, so
          deleting it would silently destroy session evidence;
        * the sample lies inside the window of a session channel binding for its
          series (activated, and not yet released or released after the
          sample). This keeps a session's samples even when attribution lagged
          or failed, so a report can always be re-rendered from them.

        The current reading is not at risk: telemetry_latest keeps its own copy
        of each series' latest value and is never rebuilt from history.
        Imported lazily to avoid the attribution -> db import cycle.
        """
        from app.sessions.models import SessionChannelBinding
        from app.sessions.telemetry_attribution import TelemetrySessionContext

        attributed = (
            select(TelemetrySessionContext.telemetry_event_id)
            .where(TelemetrySessionContext.telemetry_event_id == TelemetrySample.event_id)
            .exists()
        )
        binding = SessionChannelBinding
        in_session_window = (
            select(binding.id)
            .where(
                binding.node_id == TelemetrySample.node_id,
                binding.equipment_id == TelemetrySample.equipment_id,
                binding.channel_id == TelemetrySample.channel_id,
                binding.metric == TelemetrySample.metric,
                binding.activated_at.is_not(None),
                binding.activated_at <= TelemetrySample.captured_at,
                or_(binding.released_at.is_(None), binding.released_at >= TelemetrySample.captured_at),
            )
            .exists()
        )
        return or_(attributed, in_session_window)

    def cleanup_retention(
        self,
        *,
        now: datetime,
        telemetry_retention_days: int,
        raw_payload_retention_days: int,
        dead_letter_retention_days: int,
        batch_size: int,
        delete_telemetry: bool = True,
    ) -> RetentionResult:
        """Run ONE bounded batch of each retention action in one short transaction.

        Telemetry deletion removes only ordinary monitoring samples older than the
        cutoff, never session-linked evidence; telemetry_latest is untouched.
        ``delete_telemetry=False`` keeps every sample (raw payload redaction and
        dead-letter cleanup still run).
        """
        telemetry_cutoff = now - timedelta(days=telemetry_retention_days)
        raw_payload_cutoff = now - timedelta(days=raw_payload_retention_days)
        dead_letter_cutoff = now - timedelta(days=dead_letter_retention_days)
        session_linked = self._session_linked()
        eligible = and_(TelemetrySample.captured_at < telemetry_cutoff, ~session_linked)

        with self.engine.begin() as connection:
            telemetry_ids: list[int] = []
            if delete_telemetry:
                telemetry_ids = list(
                    connection.scalars(
                        select(TelemetrySample.id)
                        .where(eligible)
                        .order_by(TelemetrySample.id)
                        .limit(batch_size)
                        .with_for_update(skip_locked=True)
                    )
                )
                if telemetry_ids:
                    # Re-check the protection inside the DELETE so a sample that was
                    # attributed to a session after selection is never removed.
                    connection.execute(
                        delete(TelemetrySample).where(
                            TelemetrySample.id.in_(telemetry_ids),
                            eligible,
                        )
                    )

            raw_payload_ids = list(
                connection.scalars(
                    select(TelemetrySample.id)
                    .where(
                        TelemetrySample.received_at < raw_payload_cutoff,
                        TelemetrySample.raw_payload_retained.is_(True),
                        ~session_linked,
                    )
                    .order_by(TelemetrySample.id)
                    .limit(batch_size)
                    .with_for_update(skip_locked=True)
                )
            )
            if raw_payload_ids:
                connection.execute(
                    update(TelemetrySample)
                    .where(TelemetrySample.id.in_(raw_payload_ids), ~session_linked)
                    .values(raw_payload={}, raw_payload_retained=False)
                )

            dead_letter_ids = list(
                connection.scalars(
                    select(DeadLetterEvent.id)
                    .where(DeadLetterEvent.received_at < dead_letter_cutoff)
                    .order_by(DeadLetterEvent.id)
                    .limit(batch_size)
                )
            )
            if dead_letter_ids:
                connection.execute(
                    delete(DeadLetterEvent).where(
                        DeadLetterEvent.id.in_(dead_letter_ids)
                    )
                )

        return RetentionResult(
            telemetry_deleted=len(telemetry_ids),
            raw_payloads_redacted=len(raw_payload_ids),
            dead_letters_deleted=len(dead_letter_ids),
            batches=1,
        )

    def retention_inventory(
        self,
        *,
        now: datetime,
        telemetry_retention_days: int,
    ) -> RetentionInventory:
        """Count eligible and preserved samples without changing anything."""
        cutoff = now - timedelta(days=telemetry_retention_days)
        session_linked = self._session_linked()
        older = TelemetrySample.captured_at < cutoff
        with self._sessions() as session:
            def count(*conditions: Any) -> int:
                return int(
                    session.scalar(
                        select(func.count()).select_from(TelemetrySample).where(*conditions)
                    )
                    or 0
                )

            return RetentionInventory(
                cutoff=cutoff.isoformat(),
                older_than_cutoff=count(older),
                eligible=count(older, ~session_linked),
                preserved_session_evidence=count(older, session_linked),
            )

    def count_samples(self) -> int:
        with self._sessions() as session:
            return int(
                session.scalar(select(func.count()).select_from(TelemetrySample))
                or 0
            )

    def count_latest_samples(self) -> int:
        with self._sessions() as session:
            return int(
                session.scalar(select(func.count()).select_from(TelemetryLatest))
                or 0
            )

    def count_dead_letters(self) -> int:
        with self._sessions() as session:
            return int(
                session.scalar(select(func.count()).select_from(DeadLetterEvent))
                or 0
            )

    def count_retained_raw_payloads(self) -> int:
        with self._sessions() as session:
            return int(
                session.scalar(
                    select(func.count())
                    .select_from(TelemetrySample)
                    .where(TelemetrySample.raw_payload_retained.is_(True))
                )
                or 0
            )

    def list_dead_letters(self, limit: int = 100) -> list[DeadLetterEvent]:
        statement = (
            select(DeadLetterEvent)
            .order_by(DeadLetterEvent.received_at.desc(), DeadLetterEvent.id.desc())
            .limit(limit)
        )
        with self._sessions() as session:
            return list(session.scalars(statement))