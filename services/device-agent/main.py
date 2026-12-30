from __future__ import annotations

from collections.abc import Callable
import json
import math
import logging
import os
import random
import signal
import sqlite3
import threading
import time
import uuid
from dataclasses import asdict, dataclass, replace
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any

import paho.mqtt.client as mqtt

from clock_status import clock_status
from committed_receipt_mode import (
    CommittedReceiptConfig,
    parse_committed_receipt_config,
)
from embraco import EmbracoSyncReader, REGISTERS as EMBRACO_REGISTERS
from le01mp import LE01MPReader, REGISTERS as LE01MP_REGISTERS
from modbus_rtu import ModbusError, ModbusRTUClient
from sdm120 import SDM120Reader, REGISTERS as SDM120_REGISTERS
from waveshare_8ai import CHANNEL_COUNT as WAVESHARE_8AI_CHANNEL_COUNT, Waveshare8AIReader
from mqtt_tls import MQTTTLSConfig
from operational_streams import NodeOperationalPublisher
from xjp60d import XJP60DReader

LOG = logging.getLogger("nexolab.device_agent")


def mode_uses_xjp60d(device_mode: str) -> bool:
    return device_mode in {"xjp60d", "modbus"}


def mode_uses_le01mp(device_mode: str) -> bool:
    return device_mode in {"le01mp", "modbus"}


def mode_uses_embraco(device_mode: str) -> bool:
    return device_mode in {"embraco", "modbus"}


def mode_uses_sdm120(device_mode: str) -> bool:
    return device_mode in {"sdm120", "modbus"}


def mode_uses_waveshare_8ai(device_mode: str) -> bool:
    return device_mode in {"waveshare_8ai", "modbus"}


def parse_bool(value: str, *, label: str) -> bool:
    normalized = value.strip().casefold()
    if normalized in {"1", "true", "yes", "on"}:
        return True
    if normalized in {"0", "false", "no", "off"}:
        return False
    raise ValueError(f"{label} must be true or false")


def read_mounted_secret(path: Path, *, label: str) -> str:
    if not path.is_file() or not os.access(path, os.R_OK):
        raise ValueError(f"{label} file is not readable")
    try:
        value = path.read_text(encoding="utf-8").rstrip("\r\n")
    except (OSError, UnicodeError) as exc:
        raise ValueError(f"{label} file could not be read") from exc
    if not value:
        raise ValueError(f"{label} must not be empty")
    if any(
        character.isspace()
        or ord(character) < 33
        or ord(character) == 127
        for character in value
    ):
        raise ValueError(
            f"{label} must not contain whitespace or control characters"
        )
    return value


def parse_xjp60d_points(value: str) -> tuple[tuple[int, int], ...]:
    points: list[tuple[int, int]] = []
    for token in value.split(","):
        token = token.strip()
        if not token:
            continue
        try:
            unit_text, channel_text = token.split(":", maxsplit=1)
            unit_id = int(unit_text)
            channel = int(channel_text)
        except (TypeError, ValueError) as exc:
            raise ValueError(
                f"Invalid XJP60D point {token!r}; expected UNIT_ID:CHANNEL"
            ) from exc
        if not 1 <= unit_id <= 247:
            raise ValueError(f"XJP60D unit ID must be 1..247, got {unit_id}")
        if not 1 <= channel <= 6:
            raise ValueError(f"XJP60D channel must be 1..6, got {channel}")
        point = (unit_id, channel)
        if point not in points:
            points.append(point)
    return tuple(points)


def parse_optional_positive_float(value: str, *, label: str) -> float | None:
    normalized = value.strip()
    if not normalized:
        return None
    try:
        parsed = float(normalized)
    except ValueError as exc:
        raise ValueError(f"{label} must be numeric") from exc
    if parsed <= 0:
        raise ValueError(f"{label} must be positive")
    return parsed


def parse_unit_ids(value: str, *, label: str) -> tuple[int, ...]:
    unit_ids: list[int] = []
    for token in value.split(","):
        token = token.strip()
        if not token:
            continue
        try:
            unit_id = int(token)
        except ValueError as exc:
            raise ValueError(f"Invalid {label} unit ID: {token!r}") from exc
        if not 1 <= unit_id <= 247:
            raise ValueError(f"{label} unit ID must be 1..247, got {unit_id}")
        if unit_id not in unit_ids:
            unit_ids.append(unit_id)
    return tuple(unit_ids)


@dataclass(frozen=True)
class Settings:
    node_id: str
    organization_id: str | None
    mqtt_host: str
    mqtt_port: int
    mqtt_topic: str
    health_interval_seconds: float
    software_version: str
    sample_interval_seconds: float
    database_path: Path
    health_host: str
    health_port: int
    device_mode: str
    serial_device: str
    serial_baudrate: int
    serial_parity: str
    serial_stopbits: int
    serial_timeout_seconds: float
    serial_retries: int
    xjp60d_points: tuple[tuple[int, int], ...]
    xjp60d_scale: float
    le01mp_unit_ids: tuple[int, ...]
    sdm120_unit_ids: tuple[int, ...] = ()
    sdm120_bus_id: str | None = None
    waveshare_8ai_unit_ids: tuple[int, ...] = ()
    waveshare_8ai_bus_id: str | None = None
    embraco_unit_ids: tuple[int, ...] = ()
    embraco_temperature_scale: float | None = None
    embraco_control_scale: float | None = None
    mqtt_auth_required: bool = False
    mqtt_username: str | None = None
    mqtt_client_id: str = ""
    mqtt_password_file: Path | None = None
    # #1762 slice 2: None unless DEVICE_AGENT_COMMITTED_RECEIPTS=enabled.
    committed_receipts: CommittedReceiptConfig | None = None

    @classmethod
    def from_env(cls) -> "Settings":
        node_id = os.getenv("NEXOLAB_NODE_ID", "edge-01").strip()
        organization_id = (
            os.getenv("NEXOLAB_ORGANIZATION_ID", "").strip() or None
        )
        mqtt_auth_required = parse_bool(
            os.getenv("MQTT_AUTH_REQUIRED", "false"),
            label="MQTT_AUTH_REQUIRED",
        )
        expected_username = (
            f"node:{organization_id}:{node_id}"
            if organization_id is not None
            else None
        )
        expected_client_id = (
            f"nexolab-{organization_id}-{node_id}"
            if organization_id is not None
            else node_id
        )
        mqtt_username = os.getenv("MQTT_USERNAME", "").strip() or (
            expected_username if mqtt_auth_required else None
        )
        mqtt_client_id = os.getenv("MQTT_CLIENT_ID", "").strip() or (
            expected_client_id if mqtt_auth_required else node_id
        )
        password_file_value = os.getenv("MQTT_PASSWORD_FILE", "").strip()
        mqtt_password_file = (
            Path(password_file_value) if password_file_value else None
        )

        settings = cls(
            node_id=node_id,
            organization_id=organization_id,
            mqtt_host=os.getenv("MQTT_HOST", "mqtt"),
            mqtt_port=int(os.getenv("MQTT_PORT", "1883")),
            mqtt_topic=os.getenv("MQTT_TOPIC", "nexolab/telemetry"),
            health_interval_seconds=float(
                os.getenv("NODE_HEALTH_INTERVAL_SECONDS", "30")
            ),
            software_version=os.getenv(
                "NEXOLAB_DEVICE_AGENT_VERSION", "0.15.0"
            ),
            sample_interval_seconds=float(os.getenv("SAMPLE_INTERVAL_SECONDS", "5")),
            database_path=Path(os.getenv("DATABASE_PATH", "/var/lib/nexolab/edge.db")),
            health_host=os.getenv("HEALTH_HOST", "0.0.0.0"),
            health_port=int(os.getenv("HEALTH_PORT", "8081")),
            device_mode=os.getenv("DEVICE_MODE", "simulator").strip().casefold(),
            serial_device=os.getenv("SERIAL_DEVICE", "/dev/rs485"),
            serial_baudrate=int(os.getenv("SERIAL_BAUDRATE", "9600")),
            serial_parity=os.getenv("SERIAL_PARITY", "N").strip().upper(),
            serial_stopbits=int(os.getenv("SERIAL_STOPBITS", "1")),
            serial_timeout_seconds=float(os.getenv("SERIAL_TIMEOUT_SECONDS", "0.30")),
            serial_retries=int(os.getenv("SERIAL_RETRIES", "1")),
            xjp60d_points=parse_xjp60d_points(os.getenv("XJP60D_POINTS", "")),
            xjp60d_scale=float(os.getenv("XJP60D_SCALE", "0.1")),
            le01mp_unit_ids=parse_unit_ids(
                os.getenv("LE01MP_UNIT_IDS", ""),
                label="LE-01MP",
            ),
            sdm120_unit_ids=parse_unit_ids(
                os.getenv("SDM120_UNIT_IDS", ""),
                label="Eastron SDM120",
            ),
            sdm120_bus_id=os.getenv("SDM120_BUS_ID", "").strip().casefold() or None,
            waveshare_8ai_unit_ids=parse_unit_ids(
                os.getenv("WAVESHARE_8AI_UNIT_IDS", ""),
                label="Waveshare 8AI",
            ),
            waveshare_8ai_bus_id=os.getenv("WAVESHARE_8AI_BUS_ID", "").strip().casefold() or None,
            embraco_unit_ids=parse_unit_ids(
                os.getenv("EMBRACO_UNIT_IDS", ""),
                label="Embraco Sync",
            ),
            embraco_temperature_scale=parse_optional_positive_float(
                os.getenv("EMBRACO_TEMPERATURE_SCALE", ""),
                label="EMBRACO_TEMPERATURE_SCALE",
            ),
            embraco_control_scale=parse_optional_positive_float(
                os.getenv("EMBRACO_CONTROL_SCALE", ""),
                label="EMBRACO_CONTROL_SCALE",
            ),
            mqtt_auth_required=mqtt_auth_required,
            mqtt_username=mqtt_username,
            mqtt_client_id=mqtt_client_id,
            mqtt_password_file=mqtt_password_file,
        )
        allowed_modes = {
            "simulator", "xjp60d", "le01mp", "sdm120", "waveshare_8ai", "embraco", "modbus"
        }
        if settings.device_mode not in allowed_modes:
            raise ValueError(
                "DEVICE_MODE must be simulator, xjp60d, le01mp, sdm120, waveshare_8ai, embraco, or modbus"
            )
        if settings.device_mode == "xjp60d" and not settings.xjp60d_points:
            raise ValueError("XJP60D_POINTS is required when DEVICE_MODE=xjp60d")
        if settings.device_mode == "le01mp" and not settings.le01mp_unit_ids:
            raise ValueError("LE01MP_UNIT_IDS is required when DEVICE_MODE=le01mp")
        if settings.device_mode == "sdm120" and not settings.sdm120_unit_ids:
            raise ValueError("SDM120_UNIT_IDS is required when DEVICE_MODE=sdm120")
        if settings.sdm120_unit_ids and settings.sdm120_bus_id is None:
            raise ValueError(
                "SDM120_BUS_ID is required whenever SDM120_UNIT_IDS enables polling"
            )
        if settings.sdm120_unit_ids and not os.getenv("RS485_BUS_CONFIG_JSON", "").strip():
            raise ValueError(
                "RS485_BUS_CONFIG_JSON is required whenever SDM120_UNIT_IDS enables polling"
            )
        if settings.device_mode == "waveshare_8ai" and not settings.waveshare_8ai_unit_ids:
            raise ValueError("WAVESHARE_8AI_UNIT_IDS is required when DEVICE_MODE=waveshare_8ai")
        if settings.waveshare_8ai_unit_ids and settings.waveshare_8ai_bus_id is None:
            raise ValueError(
                "WAVESHARE_8AI_BUS_ID is required whenever WAVESHARE_8AI_UNIT_IDS enables polling"
            )
        if settings.waveshare_8ai_unit_ids and not os.getenv("RS485_BUS_CONFIG_JSON", "").strip():
            raise ValueError(
                "RS485_BUS_CONFIG_JSON is required whenever WAVESHARE_8AI_UNIT_IDS enables polling"
            )
        if settings.device_mode == "embraco" and not settings.embraco_unit_ids:
            raise ValueError("EMBRACO_UNIT_IDS is required when DEVICE_MODE=embraco")
        if (
            settings.device_mode == "modbus"
            and not settings.xjp60d_points
            and not settings.le01mp_unit_ids
            and not settings.sdm120_unit_ids
            and not settings.waveshare_8ai_unit_ids
            and not settings.embraco_unit_ids
        ):
            raise ValueError(
                "At least one XJP60D point, LE-01MP, SDM120, Waveshare 8AI, or Embraco unit is required "
                "when DEVICE_MODE=modbus"
            )
        if settings.health_interval_seconds <= 0:
            raise ValueError("NODE_HEALTH_INTERVAL_SECONDS must be positive")
        if not settings.node_id or any(
            character.isspace() for character in settings.node_id
        ):
            raise ValueError(
                "NEXOLAB_NODE_ID must not be empty or contain whitespace"
            )
        if settings.mqtt_auth_required:
            if settings.organization_id is None:
                raise ValueError(
                    "NEXOLAB_ORGANIZATION_ID is required when "
                    "MQTT_AUTH_REQUIRED=true"
                )
            if settings.mqtt_username != settings.expected_mqtt_username:
                raise ValueError(
                    "MQTT_USERNAME does not match the provisioned node identity"
                )
            if settings.mqtt_client_id != settings.expected_mqtt_client_id:
                raise ValueError(
                    "MQTT_CLIENT_ID does not match the provisioned node identity"
                )
            if settings.mqtt_password_file is None:
                raise ValueError(
                    "MQTT_PASSWORD_FILE is required when "
                    "MQTT_AUTH_REQUIRED=true"
                )
            read_mounted_secret(
                settings.mqtt_password_file,
                label="MQTT password",
            )
        elif (
            settings.mqtt_username is not None
            or settings.mqtt_password_file is not None
        ):
            raise ValueError(
                "MQTT username/password require MQTT_AUTH_REQUIRED=true"
            )
        committed_receipts = parse_committed_receipt_config(
            organization_id=settings.organization_id,
            node_id=settings.node_id,
            mqtt_auth_required=settings.mqtt_auth_required,
            telemetry_username=settings.mqtt_username,
            telemetry_client_id=settings.mqtt_client_id,
            read_secret=read_mounted_secret,
        )
        if committed_receipts is not None:
            settings = replace(settings, committed_receipts=committed_receipts)
        return settings

    @property
    def expected_mqtt_username(self) -> str | None:
        if self.organization_id is None:
            return None
        return f"node:{self.organization_id}:{self.node_id}"

    @property
    def expected_mqtt_client_id(self) -> str:
        if self.organization_id is None:
            return self.node_id
        return f"nexolab-{self.organization_id}-{self.node_id}"

    @property
    def resolved_telemetry_topic(self) -> str:
        if self.organization_id is None:
            return self.mqtt_topic
        return f"nexolab/v1/{self.organization_id}/{self.node_id}/telemetry"


@dataclass(frozen=True)
class TelemetryRecord:
    event_id: str
    node_id: str
    captured_at: str
    metric: str
    value: float | None
    unit: str
    quality: str
    source: str
    equipment_id: str | None = None
    channel_id: str | None = None
    alarm: str | None = None
    raw_value: int | None = None
    raw_status: int | None = None
    # #1991: the freshness deadline the server and UI use; omitted from the payload when unknown.
    stale_after_seconds: float | None = None


def stale_after_for_interval(interval_seconds: float) -> float:
    """Freshness deadline for a poll interval: 1.5 intervals plus propagation grace, at least 30 s.

    Mirrors the dashboard cadence rule (`staleAfterForCadenceMs`): one fully missed poll becomes stale.
    """
    interval = min(max(float(interval_seconds), 0.0), 3600.0)
    return float(max(30, math.ceil(interval * 1.5 + 15)))


def with_declared_freshness(record: "TelemetryRecord", interval_seconds: object) -> "TelemetryRecord":
    """Adds the deadline for a known poll interval; an unknown interval declares nothing."""
    if record.stale_after_seconds is not None:
        return record
    if (
        isinstance(interval_seconds, bool)
        or not isinstance(interval_seconds, (int, float))
        or not math.isfinite(interval_seconds)
        or interval_seconds <= 0
    ):
        return record
    return replace(record, stale_after_seconds=stale_after_for_interval(interval_seconds))


class OfflineQueue:
    def __init__(
        self,
        database_path: Path,
        *,
        busy_timeout_ms: int = 2000,
        busy_retry_attempts: int = 3,
        busy_retry_delay_seconds: float = 0.05,
        health_busy_timeout_ms: int = 100,
    ) -> None:
        if busy_timeout_ms <= 0:
            raise ValueError("busy_timeout_ms must be positive")
        if busy_retry_attempts <= 0:
            raise ValueError("busy_retry_attempts must be positive")
        if busy_retry_delay_seconds < 0:
            raise ValueError("busy_retry_delay_seconds must be non-negative")
        if health_busy_timeout_ms <= 0:
            raise ValueError("health_busy_timeout_ms must be positive")
        database_path.parent.mkdir(parents=True, exist_ok=True)
        self._database_path = database_path
        self._database_uri = database_path.absolute().as_uri()
        self._health_busy_timeout_ms = health_busy_timeout_ms
        self._connection = sqlite3.connect(
            database_path,
            check_same_thread=False,
            timeout=busy_timeout_ms / 1000,
        )
        self._connection.execute(f"PRAGMA busy_timeout = {busy_timeout_ms}")
        self._lock = threading.Lock()
        self._state_lock = threading.Lock()
        self._busy_retry_attempts = busy_retry_attempts
        self._busy_retry_delay_seconds = busy_retry_delay_seconds
        self._busy_events_total = 0
        self._busy_retries_total = 0
        self._busy_exhausted_total = 0
        self._busy_recoveries_total = 0
        self._busy_consecutive_exhaustions = 0
        self._busy_unresolved_exhaustions: dict[str, int] = {}
        self._busy_last_operation: str | None = None
        self._busy_last_error: str | None = None
        self._last_known_size = 0
        self._health_stale_total = 0

        def initialize() -> None:
            with self._connection:
                self._connection.execute(
                    """
                    CREATE TABLE IF NOT EXISTS outbound_queue (
                        id INTEGER PRIMARY KEY AUTOINCREMENT,
                        event_id TEXT NOT NULL UNIQUE,
                        topic TEXT NOT NULL,
                        payload TEXT NOT NULL,
                        created_at TEXT NOT NULL
                    )
                    """
                )
                self._connection.execute(
                    """
                    CREATE TABLE IF NOT EXISTS node_stream_sequences (
                        stream TEXT PRIMARY KEY,
                        last_sequence INTEGER NOT NULL CHECK(last_sequence >= 0)
                    )
                    """
                )
                row = self._connection.execute(
                    "SELECT COUNT(*) FROM outbound_queue"
                ).fetchone()
                with self._state_lock:
                    self._last_known_size = int(row[0] if row else 0)

        with self._lock:
            self._retry_busy("initialize", initialize)

    @staticmethod
    def _is_busy_error(error: sqlite3.OperationalError) -> bool:
        message = str(error).casefold()
        return "locked" in message or "busy" in message

    def _retry_busy(self, label: str, operation: Callable[[], Any]) -> Any:
        saw_busy = False
        for attempt in range(1, self._busy_retry_attempts + 1):
            try:
                result = operation()
                with self._state_lock:
                    unresolved = self._busy_unresolved_exhaustions.pop(label, 0)
                    if saw_busy or unresolved > 0:
                        self._busy_recoveries_total += 1
                    self._busy_consecutive_exhaustions = sum(
                        self._busy_unresolved_exhaustions.values()
                    )
                return result
            except sqlite3.OperationalError as error:
                if self._connection.in_transaction:
                    self._connection.rollback()
                if not self._is_busy_error(error):
                    raise
                saw_busy = True
                exhausted = attempt >= self._busy_retry_attempts
                with self._state_lock:
                    self._busy_events_total += 1
                    self._busy_last_operation = label
                    self._busy_last_error = str(error)
                    if exhausted:
                        self._busy_exhausted_total += 1
                        self._busy_unresolved_exhaustions[label] = (
                            self._busy_unresolved_exhaustions.get(label, 0) + 1
                        )
                        self._busy_consecutive_exhaustions = sum(
                            self._busy_unresolved_exhaustions.values()
                        )
                    else:
                        self._busy_retries_total += 1
                if exhausted:
                    LOG.error(
                        "SQLite queue %s exhausted lock-contention retry budget %s/%s",
                        label,
                        attempt,
                        self._busy_retry_attempts,
                    )
                    raise
                LOG.warning(
                    "SQLite queue %s deferred by lock contention; retry %s/%s",
                    label,
                    attempt,
                    self._busy_retry_attempts,
                )
                if self._busy_retry_delay_seconds:
                    time.sleep(self._busy_retry_delay_seconds * attempt)
        raise RuntimeError("SQLite busy retry loop exhausted unexpectedly")

    def contention_snapshot(self) -> dict[str, Any]:
        with self._state_lock:
            return {
                "schema_version": 1,
                "busy_events_total": self._busy_events_total,
                "busy_retries_total": self._busy_retries_total,
                "busy_exhausted_total": self._busy_exhausted_total,
                "busy_recoveries_total": self._busy_recoveries_total,
                "consecutive_exhaustions": self._busy_consecutive_exhaustions,
                "last_operation": self._busy_last_operation,
                "last_error": self._busy_last_error,
                "health_stale_total": self._health_stale_total,
            }

    def enqueue(self, topic: str, payload: str, event_id: str) -> None:
        def operation() -> None:
            with self._connection:
                self._connection.execute(
                    """
                    INSERT OR IGNORE INTO outbound_queue(event_id, topic, payload, created_at)
                    VALUES (?, ?, ?, ?)
                    """,
                    (
                        event_id,
                        topic,
                        payload,
                        datetime.now(timezone.utc).isoformat(),
                    ),
                )

        with self._lock:
            self._retry_busy("enqueue", operation)

    def _next_sequence_in_transaction(self, stream: str) -> int:
        self._connection.execute(
            """
            INSERT INTO node_stream_sequences(stream, last_sequence)
            VALUES (?, 0)
            ON CONFLICT(stream) DO NOTHING
            """,
            (stream,),
        )
        self._connection.execute(
            """
            UPDATE node_stream_sequences
            SET last_sequence = last_sequence + 1
            WHERE stream = ?
            """,
            (stream,),
        )
        row = self._connection.execute(
            "SELECT last_sequence FROM node_stream_sequences WHERE stream = ?",
            (stream,),
        ).fetchone()
        if row is None:
            raise RuntimeError("node stream sequence allocation failed")
        return int(row[0])

    def enqueue_with_sequence(
        self,
        topic: str,
        payload_data: dict[str, Any],
        event_id: str,
        *,
        stream: str,
    ) -> str:
        normalized = stream.strip().lower()
        if not normalized:
            raise ValueError("stream is required")

        def operation() -> str:
            with self._connection:
                # Serialize writers before checking event_id so sequence allocation
                # and durable enqueue are one idempotent transaction. A retry after
                # a later flush failure reuses the existing queued payload instead
                # of consuming another node_sequence.
                self._connection.execute("BEGIN IMMEDIATE")
                existing = self._connection.execute(
                    "SELECT payload FROM outbound_queue WHERE event_id = ?",
                    (event_id,),
                ).fetchone()
                if existing is not None:
                    return str(existing[0])

                sequence = self._next_sequence_in_transaction(normalized)
                sequenced_payload = dict(payload_data)
                sequenced_payload["node_sequence"] = sequence
                payload = json.dumps(
                    sequenced_payload, separators=(",", ":"), ensure_ascii=False
                )
                self._connection.execute(
                    """
                    INSERT INTO outbound_queue(event_id, topic, payload, created_at)
                    VALUES (?, ?, ?, ?)
                    """,
                    (
                        event_id,
                        topic,
                        payload,
                        datetime.now(timezone.utc).isoformat(),
                    ),
                )
                return payload

        with self._lock:
            return str(self._retry_busy("enqueue_with_sequence", operation))

    def oldest(self, limit: int = 100) -> list[tuple[int, str, str]]:
        def operation() -> list[tuple[int, str, str]]:
            rows = self._connection.execute(
                "SELECT id, topic, payload FROM outbound_queue ORDER BY id LIMIT ?",
                (limit,),
            ).fetchall()
            return [(int(row[0]), str(row[1]), str(row[2])) for row in rows]

        with self._lock:
            return self._retry_busy("oldest", operation)

    def delete(self, record_id: int) -> None:
        def operation() -> None:
            with self._connection:
                self._connection.execute(
                    "DELETE FROM outbound_queue WHERE id = ?",
                    (record_id,),
                )

        with self._lock:
            self._retry_busy("delete", operation)

    def size(self) -> int:
        def operation() -> int:
            row = self._connection.execute(
                "SELECT COUNT(*) FROM outbound_queue"
            ).fetchone()
            value = int(row[0] if row else 0)
            with self._state_lock:
                self._last_known_size = value
            return value

        with self._lock:
            return int(self._retry_busy("size", operation))

    def _read_health_depth(self) -> int:
        connection = sqlite3.connect(
            f"{self._database_uri}?mode=ro",
            uri=True,
            timeout=self._health_busy_timeout_ms / 1000,
        )
        try:
            connection.execute(
                f"PRAGMA busy_timeout = {self._health_busy_timeout_ms}"
            )
            row = connection.execute(
                "SELECT COUNT(*) FROM outbound_queue"
            ).fetchone()
            return int(row[0] if row else 0)
        finally:
            connection.close()

    def health_depth(self) -> tuple[int, bool]:
        """Return queue depth within the health-probe budget."""
        try:
            value = self._read_health_depth()
        except sqlite3.OperationalError as error:
            if not self._is_busy_error(error):
                raise
            with self._state_lock:
                self._health_stale_total += 1
                return self._last_known_size, True
        with self._state_lock:
            self._last_known_size = value
        return value, False

    def next_sequence(self, stream: str) -> int:
        normalized = stream.strip().lower()
        if not normalized:
            raise ValueError("stream is required")

        def operation() -> int:
            with self._connection:
                return self._next_sequence_in_transaction(normalized)

        with self._lock:
            return int(self._retry_busy("next_sequence", operation))


class AgentState:
    # A clock correction is diagnostic only. Never gate offline sampling on NTP.
    _CLOCK_STEP_SECONDS = 2.0

    def __init__(self) -> None:
        self.started_at = datetime.now(timezone.utc)
        self._started_monotonic = time.monotonic()
        self._clock_baseline = 0.0
        self._clock_steps = 0
        self._last_clock_step: dict[str, Any] | None = None
        self.mqtt_connected = False
        self.last_sample_at: str | None = None
        self.last_publish_at: str | None = None
        self.last_error: str | None = None
        self.samples_total = 0
        self._lock = threading.Lock()

    def update(self, **values: Any) -> None:
        with self._lock:
            for key, value in values.items():
                setattr(self, key, value)

    def _clock_snapshot_locked(self) -> tuple[int, dict[str, Any]]:
        # Compare against the process start, including steps before the first
        # health read. Rebase after a correction so it is only counted once.
        elapsed_utc = (datetime.now(timezone.utc) - self.started_at).total_seconds()
        elapsed = max(0.0, time.monotonic() - self._started_monotonic)
        offset = elapsed_utc - elapsed
        change = offset - self._clock_baseline
        if abs(change) >= self._CLOCK_STEP_SECONDS:
            self._clock_baseline = offset
            self._clock_steps += 1
            self._last_clock_step = {
                "direction": "forward" if change > 0 else "backward",
                "offset_seconds": round(change, 3),
                "observed_at_uptime_seconds": int(elapsed),
            }
        return int(elapsed), {
            **clock_status(),
            "step_count": self._clock_steps,
            "last_step": dict(self._last_clock_step) if self._last_clock_step else None,
        }

    def snapshot(self, queue_size: int, settings: Settings) -> dict[str, Any]:
        configured_points = (
            [
                f"{unit_id}-{channel:02d}"
                for unit_id, channel in settings.xjp60d_points
            ]
            if mode_uses_xjp60d(settings.device_mode)
            else []
        )
        configured_devices: list[str] = []
        if mode_uses_le01mp(settings.device_mode):
            configured_devices.extend(f"LE01MP-{unit_id}" for unit_id in settings.le01mp_unit_ids)
        if mode_uses_sdm120(settings.device_mode):
            configured_devices.extend(
                f"SDM120M-{unit_id}" for unit_id in settings.sdm120_unit_ids
            )
        if mode_uses_waveshare_8ai(settings.device_mode):
            configured_devices.extend(
                f"WAVESHARE-8AI-{unit_id}"
                for unit_id in settings.waveshare_8ai_unit_ids
            )
        if mode_uses_embraco(settings.device_mode):
            configured_devices.extend(f"EMBRACO-{unit_id}" for unit_id in settings.embraco_unit_ids)
        with self._lock:
            uptime, clock = self._clock_snapshot_locked()
            return {
                "status": "ok" if self.last_error is None else "degraded",
                "node_id": settings.node_id,
                "device_mode": settings.device_mode,
                "configured_points": configured_points,
                "configured_devices": configured_devices,
                "mqtt_connected": self.mqtt_connected,
                "queue_size": queue_size,
                "queue_depth": queue_size,
                "uptime_seconds": uptime,
                "samples_total": self.samples_total,
                "last_sample_at": self.last_sample_at,
                "last_publish_at": self.last_publish_at,
                "last_error": self.last_error,
                "started_at": self.started_at.isoformat(),
                # Honest timestamps (#1734 WP2e): samples captured while the
                # kernel clock is unsynchronized may carry wrong captured_at.
                "clock": clock,
            }


class DeviceAgent:
    def __init__(self, settings: Settings) -> None:
        self.settings = settings
        receipt_config = getattr(settings, "committed_receipts", None)
        if receipt_config is None:
            self.queue = OfflineQueue(settings.database_path)
        else:
            # Receipt mode: PUBACK never deletes; only a validated
            # postgres_committed receipt prunes (#1762 slice 2).
            from receipt_retention import CommittedReceiptQueue

            self.queue = CommittedReceiptQueue(settings.database_path)
        self.state = AgentState()
        self.stop_event = threading.Event()
        self.client = mqtt.Client(
            mqtt.CallbackAPIVersion.VERSION2,
            client_id=settings.mqtt_client_id or settings.node_id,
        )
        if settings.mqtt_auth_required:
            if (
                settings.mqtt_username is None
                or settings.mqtt_password_file is None
            ):
                raise RuntimeError("Secure MQTT settings were not validated")
            mqtt_password = read_mounted_secret(
                settings.mqtt_password_file,
                label="MQTT password",
            )
            self.client.username_pw_set(
                settings.mqtt_username,
                mqtt_password,
            )
            del mqtt_password
        self.mqtt_tls = MQTTTLSConfig.from_environment()
        self.mqtt_tls.apply(self.client)
        self.client.enable_logger(LOG)
        self.client.on_connect = self._on_connect
        self.client.on_disconnect = self._on_disconnect
        self.committed_receipts: Any = None
        if receipt_config is not None:
            from committed_receipt_mode import build_runtime

            self.committed_receipts = build_runtime(
                receipt_config,
                self.queue,
                publish_client=self.client,
                telemetry_connected=lambda: bool(self.state.mqtt_connected),
                read_secret=read_mounted_secret,
                tls_config=self.mqtt_tls,
            )
        self.operational: NodeOperationalPublisher | None = None
        if settings.organization_id is not None:
            self.operational = NodeOperationalPublisher(
                self.client,
                organization_id=settings.organization_id,
                node_id=settings.node_id,
                software_version=settings.software_version,
                device_mode=settings.device_mode,
                health_interval_seconds=settings.health_interval_seconds,
                next_sequence=self.queue.next_sequence,
                state_snapshot=self._state_snapshot_for_health,
            )
        self.modbus_client: ModbusRTUClient | None = None
        self.xjp60d_reader: XJP60DReader | None = None
        self.le01mp_reader: LE01MPReader | None = None
        self.sdm120_reader: SDM120Reader | None = None
        self.waveshare_8ai_reader: Waveshare8AIReader | None = None
        self.embraco_reader: EmbracoSyncReader | None = None

        if settings.device_mode != "simulator":
            self.modbus_client = ModbusRTUClient(
                settings.serial_device,
                baudrate=settings.serial_baudrate,
                parity=settings.serial_parity,
                stopbits=settings.serial_stopbits,
                timeout=settings.serial_timeout_seconds,
                retries=settings.serial_retries,
            )

        if mode_uses_xjp60d(settings.device_mode) and settings.xjp60d_points:
            if self.modbus_client is None:
                raise RuntimeError("Modbus client was not initialized")
            self.xjp60d_reader = XJP60DReader(
                self.modbus_client,
                scale=settings.xjp60d_scale,
                unit="degC",
            )

        if mode_uses_le01mp(settings.device_mode) and settings.le01mp_unit_ids:
            if self.modbus_client is None:
                raise RuntimeError("Modbus client was not initialized")
            self.le01mp_reader = LE01MPReader(self.modbus_client)

        if mode_uses_sdm120(settings.device_mode) and settings.sdm120_unit_ids:
            if self.modbus_client is None:
                raise RuntimeError("Modbus client was not initialized")
            self.sdm120_reader = SDM120Reader(self.modbus_client)

        if mode_uses_waveshare_8ai(settings.device_mode) and settings.waveshare_8ai_unit_ids:
            if self.modbus_client is None:
                raise RuntimeError("Modbus client was not initialized")
            self.waveshare_8ai_reader = Waveshare8AIReader(self.modbus_client)

        if mode_uses_embraco(settings.device_mode) and settings.embraco_unit_ids:
            if self.modbus_client is None:
                raise RuntimeError("Modbus client was not initialized")
            self.embraco_reader = EmbracoSyncReader(
                self.modbus_client,
                temperature_scale=settings.embraco_temperature_scale,
                control_scale=settings.embraco_control_scale,
            )

    def _state_snapshot_for_health(self) -> dict[str, Any]:
        queue_depth, queue_depth_stale = self.queue.health_depth()
        payload = self.state.snapshot(queue_depth, self.settings)
        queue_contention = self.queue.contention_snapshot()
        payload["sqlite_contention"] = {
            "schema_version": 1,
            "queue_depth_stale": queue_depth_stale,
            "queue": queue_contention,
        }
        queue_exhaustion_unresolved = (
            int(queue_contention.get("consecutive_exhaustions", 0)) > 0
        )
        if queue_depth_stale or queue_exhaustion_unresolved:
            payload["status"] = "degraded"
            contention_errors = (
                (
                    "SQLite queue depth is lock-contended; "
                    "reporting last known value"
                )
                if queue_depth_stale
                else None,
                (
                    "SQLite queue operation has unresolved lock contention"
                )
                if queue_exhaustion_unresolved
                else None,
            )
            payload["last_error"] = "; ".join(
                dict.fromkeys(
                    value
                    for value in (*contention_errors, payload.get("last_error"))
                    if value
                )
            )
        receipts = getattr(self, "committed_receipts", None)
        if receipts is not None:
            receipt_snapshot = receipts.snapshot()
            payload["committed_receipts"] = receipt_snapshot
            if receipt_snapshot.get("head_blocked_reason"):
                payload["status"] = "degraded"
                payload["last_error"] = "; ".join(
                    value
                    for value in (
                        "Committed-receipt outbox head is blocked",
                        payload.get("last_error"),
                    )
                    if value
                )
        return payload

    def _on_connect(
        self,
        client: mqtt.Client,
        userdata: Any,
        flags: mqtt.ConnectFlags,
        reason_code: mqtt.ReasonCode,
        properties: mqtt.Properties | None,
    ) -> None:
        connected = reason_code == 0
        self.state.update(mqtt_connected=connected)
        if connected and self.operational is not None:
            if not self.operational.on_connected():
                self.state.update(last_error="online status publish failed")
            self.operational.publish_health_if_due(force=True)
        LOG.info("MQTT connection result: %s", reason_code)

    def _on_disconnect(
        self,
        client: mqtt.Client,
        userdata: Any,
        disconnect_flags: mqtt.DisconnectFlags,
        reason_code: mqtt.ReasonCode,
        properties: mqtt.Properties | None,
    ) -> None:
        self.state.update(mqtt_connected=False)
        LOG.warning("MQTT disconnected: %s", reason_code)

    def connect(self) -> None:
        if self.operational is not None:
            self.operational.prepare_connection()
        self.client.reconnect_delay_set(min_delay=1, max_delay=30)
        self.client.connect_async(
            self.settings.mqtt_host,
            self.settings.mqtt_port,
            keepalive=30,
        )
        self.client.loop_start()
        receipts = getattr(self, "committed_receipts", None)
        if receipts is not None:
            receipts.start(self.settings.mqtt_host, self.settings.mqtt_port)

    def stop_committed_receipts(self) -> None:
        receipts = getattr(self, "committed_receipts", None)
        if receipts is not None:
            receipts.stop()

    def _sample_xjp60d(
        self,
        captured_at: str,
        records: list[TelemetryRecord],
        errors: list[str],
    ) -> None:
        if not self.settings.xjp60d_points:
            return
        if self.xjp60d_reader is None:
            raise RuntimeError("XJP60D reader was not initialized")

        for unit_id, channel in self.settings.xjp60d_points:
            equipment_id = f"K{unit_id}"
            channel_id = f"{unit_id}-{channel:02d}"
            try:
                reading = self.xjp60d_reader.read_channel(unit_id, channel)
            except (ModbusError, OSError, RuntimeError) as exc:
                LOG.warning("XJP60D read failed for %s: %s", channel_id, exc)
                errors.append(f"{channel_id}: {exc}")
                records.append(
                    TelemetryRecord(
                        event_id=str(uuid.uuid4()),
                        node_id=self.settings.node_id,
                        captured_at=captured_at,
                        metric="temperature.probe",
                        value=None,
                        unit="degC",
                        quality="communication_error",
                        source="dixell-xjp60d",
                        equipment_id=equipment_id,
                        channel_id=channel_id,
                    )
                )
                continue

            records.append(
                TelemetryRecord(
                    event_id=str(uuid.uuid4()),
                    node_id=self.settings.node_id,
                    captured_at=captured_at,
                    metric="temperature.probe",
                    value=reading.value,
                    unit=reading.unit,
                    quality=reading.quality,
                    source="dixell-xjp60d",
                    equipment_id=equipment_id,
                    channel_id=channel_id,
                    alarm=reading.alarm,
                    raw_value=reading.raw_value,
                    raw_status=reading.raw_status,
                )
            )

    def _sample_le01mp(
        self,
        captured_at: str,
        records: list[TelemetryRecord],
        errors: list[str],
    ) -> None:
        if not self.settings.le01mp_unit_ids:
            return
        if self.le01mp_reader is None:
            raise RuntimeError("LE-01MP reader was not initialized")

        for unit_id in self.settings.le01mp_unit_ids:
            equipment_id = f"LE01MP-{unit_id}"
            for register in LE01MP_REGISTERS:
                channel_id = f"{unit_id}-{register.key.replace('_', '-')}"
                try:
                    reading = self.le01mp_reader.read_metric(unit_id, register.key)
                except (ModbusError, OSError, RuntimeError) as exc:
                    LOG.warning("LE-01MP read failed for %s: %s", channel_id, exc)
                    errors.append(f"{channel_id}: {exc}")
                    records.append(
                        TelemetryRecord(
                            event_id=str(uuid.uuid4()),
                            node_id=self.settings.node_id,
                            captured_at=captured_at,
                            metric=register.metric,
                            value=None,
                            unit=register.unit,
                            quality="communication_error",
                            source="f-and-f-le-01mp",
                            equipment_id=equipment_id,
                            channel_id=channel_id,
                        )
                    )
                    continue

                records.append(
                    TelemetryRecord(
                        event_id=str(uuid.uuid4()),
                        node_id=self.settings.node_id,
                        captured_at=captured_at,
                        metric=reading.metric,
                        value=reading.value,
                        unit=reading.unit,
                        quality=reading.quality,
                        source="f-and-f-le-01mp",
                        equipment_id=equipment_id,
                        channel_id=channel_id,
                        raw_value=reading.raw_value,
                    )
                )

    def _sample_sdm120(
        self,
        captured_at: str,
        records: list[TelemetryRecord],
        errors: list[str],
    ) -> None:
        if not self.settings.sdm120_unit_ids:
            return
        if self.sdm120_reader is None:
            raise RuntimeError("SDM120 reader was not initialized")

        for unit_id in self.settings.sdm120_unit_ids:
            equipment_id = f"SDM120M-{unit_id}"
            for register in SDM120_REGISTERS:
                channel_id = f"{unit_id}-{register.key.replace('_', '-')}"
                try:
                    reading = self.sdm120_reader.read_metric(unit_id, register.key)
                except (ModbusError, OSError, RuntimeError) as exc:
                    LOG.warning("SDM120 read failed for %s: %s", channel_id, exc)
                    errors.append(f"{channel_id}: {exc}")
                    records.append(
                        TelemetryRecord(
                            event_id=str(uuid.uuid4()),
                            node_id=self.settings.node_id,
                            captured_at=captured_at,
                            metric=register.metric,
                            value=None,
                            unit=register.unit,
                            quality="communication_error",
                            source="eastron-sdm120m",
                            equipment_id=equipment_id,
                            channel_id=channel_id,
                        )
                    )
                    continue
                records.append(
                    TelemetryRecord(
                        event_id=str(uuid.uuid4()),
                        node_id=self.settings.node_id,
                        captured_at=captured_at,
                        metric=reading.metric,
                        value=reading.value,
                        unit=reading.unit,
                        quality=reading.quality,
                        source="eastron-sdm120m",
                        equipment_id=equipment_id,
                        channel_id=channel_id,
                        raw_value=reading.raw_value,
                    )
                )

    def _sample_waveshare_8ai(
        self,
        captured_at: str,
        records: list[TelemetryRecord],
        errors: list[str],
    ) -> None:
        if not self.settings.waveshare_8ai_unit_ids:
            return
        if self.waveshare_8ai_reader is None:
            raise RuntimeError("Waveshare 8AI reader was not initialized")

        for unit_id in self.settings.waveshare_8ai_unit_ids:
            equipment_id = f"WAVESHARE-8AI-{unit_id}"
            for channel in range(1, WAVESHARE_8AI_CHANNEL_COUNT + 1):
                channel_id = f"{unit_id}-ai-{channel}"
                try:
                    reading = self.waveshare_8ai_reader.read_channel(unit_id, channel)
                except (ModbusError, OSError, RuntimeError) as exc:
                    LOG.warning("Waveshare 8AI read failed for %s: %s", channel_id, exc)
                    errors.append(f"{channel_id}: {exc}")
                    records.append(
                        TelemetryRecord(
                            event_id=str(uuid.uuid4()), node_id=self.settings.node_id,
                            captured_at=captured_at, metric="analog.input", value=None,
                            unit="raw", quality="communication_error",
                            source="waveshare-analog-input-8ch-b-v3",
                            equipment_id=equipment_id, channel_id=channel_id,
                        )
                    )
                    continue
                records.append(
                    TelemetryRecord(
                        event_id=str(uuid.uuid4()), node_id=self.settings.node_id,
                        captured_at=captured_at, metric="analog.input", value=reading.value,
                        unit=reading.unit, quality=reading.quality,
                        source="waveshare-analog-input-8ch-b-v3",
                        equipment_id=equipment_id, channel_id=channel_id,
                        raw_value=reading.raw_value, raw_status=reading.mode,
                    )
                )

    def _sample_embraco(
        self,
        captured_at: str,
        records: list[TelemetryRecord],
        errors: list[str],
    ) -> None:
        if not self.settings.embraco_unit_ids:
            return
        if self.embraco_reader is None:
            raise RuntimeError("Embraco Sync reader was not initialized")

        for unit_id in self.settings.embraco_unit_ids:
            equipment_id = f"EMBRACO-{unit_id}"
            for register in EMBRACO_REGISTERS:
                channel_id = f"{unit_id}-{register.key.replace('_', '-')}"
                try:
                    reading = self.embraco_reader.read_metric(unit_id, register.key)
                except (ModbusError, OSError, RuntimeError) as exc:
                    LOG.warning("Embraco Sync read failed for %s: %s", channel_id, exc)
                    errors.append(f"{channel_id}: {exc}")
                    records.append(
                        TelemetryRecord(
                            event_id=str(uuid.uuid4()),
                            node_id=self.settings.node_id,
                            captured_at=captured_at,
                            metric=register.metric,
                            value=None,
                            unit=register.unit,
                            quality="communication_error",
                            source="embraco-sync",
                            equipment_id=equipment_id,
                            channel_id=channel_id,
                        )
                    )
                    continue
                records.append(
                    TelemetryRecord(
                        event_id=str(uuid.uuid4()),
                        node_id=self.settings.node_id,
                        captured_at=captured_at,
                        metric=reading.metric,
                        value=reading.value,
                        unit=reading.unit,
                        quality=reading.quality,
                        source="embraco-sync",
                        equipment_id=equipment_id,
                        channel_id=channel_id,
                        raw_value=reading.raw_value,
                    )
                )

    def sample_batch(self) -> tuple[list[TelemetryRecord], str | None]:
        if self.settings.device_mode == "simulator":
            now = datetime.now(timezone.utc).isoformat()
            return (
                [
                    TelemetryRecord(
                        event_id=str(uuid.uuid4()),
                        node_id=self.settings.node_id,
                        captured_at=now,
                        metric="temperature.air",
                        value=round(random.uniform(2.0, 8.0), 2),
                        unit="degC",
                        quality="valid",
                        source="simulator",
                        equipment_id=f"SIM-{self.settings.node_id}",
                        channel_id="ambient-temperature",
                    )
                ],
                None,
            )

        captured_at = datetime.now(timezone.utc).isoformat()
        records: list[TelemetryRecord] = []
        errors: list[str] = []
        if mode_uses_xjp60d(self.settings.device_mode):
            self._sample_xjp60d(captured_at, records, errors)
        if mode_uses_le01mp(self.settings.device_mode):
            self._sample_le01mp(captured_at, records, errors)
        if mode_uses_sdm120(self.settings.device_mode):
            self._sample_sdm120(captured_at, records, errors)
        if mode_uses_waveshare_8ai(self.settings.device_mode):
            self._sample_waveshare_8ai(captured_at, records, errors)
        if mode_uses_embraco(self.settings.device_mode):
            self._sample_embraco(captured_at, records, errors)

        if not records:
            raise RuntimeError("No Modbus telemetry sources are configured")

        error = "; ".join(errors) if errors else None
        return records, error

    def publish_or_queue(self, record: TelemetryRecord) -> bool:
        payload_data = asdict(record)
        if payload_data.get("stale_after_seconds") is None:
            payload_data.pop("stale_after_seconds", None)
        topic = self.settings.resolved_telemetry_topic

        # Persist before touching the network. For organization-scoped telemetry,
        # sequence allocation and enqueue are one idempotent SQLite transaction so
        # retrying the same event after a later flush failure cannot consume a new
        # node_sequence. Operational stream sequencing remains independent.
        if self.settings.organization_id is not None:
            payload = self.queue.enqueue_with_sequence(
                topic, payload_data, record.event_id, stream="telemetry"
            )
        else:
            payload = json.dumps(
                payload_data, separators=(",", ":"), ensure_ascii=False
            )
            self.queue.enqueue(topic, payload, record.event_id)

        # A successful ``publish()`` return only means Paho accepted the message
        # locally; durability starts only after the QoS 1 acknowledgement is
        # observed and the queued row is deleted. This preserves FIFO ordering
        # across reconnects.
        if not self.state.mqtt_connected:
            return False
        return self.flush_queue()

    def flush_queue(self) -> bool:
        if not self.state.mqtt_connected:
            return False

        receipts = getattr(self, "committed_receipts", None)
        if receipts is not None:
            # Receipt mode: send without deleting on PUBACK.
            return receipts.flush_pending(
                on_puback=lambda: self.state.update(
                    last_publish_at=datetime.now(timezone.utc).isoformat(),
                )
            )

        for record_id, topic, payload in self.queue.oldest():
            try:
                result = self.client.publish(topic, payload, qos=1)
                result.wait_for_publish(timeout=5)
            except (RuntimeError, ValueError, OSError) as exc:
                LOG.warning("MQTT queue flush deferred: %s", exc)
                return False

            if result.rc != mqtt.MQTT_ERR_SUCCESS:
                LOG.warning(
                    "MQTT queue flush deferred: publish rc=%s",
                    result.rc,
                )
                return False
            if not result.is_published():
                LOG.warning(
                    "MQTT queue flush deferred: QoS 1 acknowledgement timed out"
                )
                return False

            self.queue.delete(record_id)
            self.state.update(
                last_publish_at=datetime.now(timezone.utc).isoformat(),
            )
        return True

    def run(self) -> None:
        self.connect()
        LOG.info("Starting device agent for %s", self.settings.node_id)

        try:
            while not self.stop_event.is_set():
                try:
                    records, sample_error = self.sample_batch()
                    publish_results = [
                        self.publish_or_queue(
                            with_declared_freshness(
                                record, self.settings.sample_interval_seconds
                            )
                        )
                        for record in records
                    ]
                    publish_ok = all(publish_results)
                    flush_ok = self.flush_queue()
                    last_error = sample_error
                    if last_error is None and (not publish_ok or not flush_ok):
                        last_error = "MQTT unavailable; telemetry queued locally"
                    self.state.update(
                        last_sample_at=records[-1].captured_at if records else None,
                        samples_total=self.state.samples_total + len(records),
                        last_error=last_error,
                    )
                    if (
                        self.operational is not None
                        and self.state.mqtt_connected
                        and self.operational.publish_health_if_due() is False
                    ):
                        self.state.update(last_error="node health publish failed")
                except Exception as exc:  # noqa: BLE001
                    LOG.exception("Device-agent cycle failed")
                    self.state.update(last_error=str(exc))
                self.stop_event.wait(self.settings.sample_interval_seconds)
        finally:
            if self.modbus_client is not None:
                self.modbus_client.close()
            if self.operational is not None and self.state.mqtt_connected:
                self.operational.publish_graceful_offline()
            self.stop_committed_receipts()
            self.client.disconnect()
            self.client.loop_stop()


class HealthHandler(BaseHTTPRequestHandler):
    agent: DeviceAgent

    def do_GET(self) -> None:  # noqa: N802
        if self.path not in {"/health", "/ready"}:
            self.send_response(404)
            self.end_headers()
            return

        payload = self.agent._state_snapshot_for_health()
        status = 200 if payload["status"] in {"ok", "degraded"} else 503
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, format: str, *args: Any) -> None:
        LOG.debug("health: " + format, *args)


def run_agent_with_health_server(
    agent: DeviceAgent,
    server: ThreadingHTTPServer,
    *,
    endpoint_label: str,
) -> None:
    """Tie HTTP availability to the top-level acquisition runtime lifetime."""

    server_errors: list[Exception] = []

    def serve() -> None:
        try:
            server.serve_forever(poll_interval=0.5)
        except Exception as error:  # noqa: BLE001
            server_errors.append(error)
            agent.state.update(last_error=f"health server failed: {error}")
            agent.stop_event.set()

    server_thread = threading.Thread(
        target=serve,
        name="device-agent-health",
        daemon=True,
    )
    server_thread.start()
    LOG.info(
        "%s listening on %s:%s",
        endpoint_label,
        agent.settings.health_host,
        agent.settings.health_port,
    )

    runtime_error: Exception | None = None
    try:
        agent.run()
        if not agent.stop_event.is_set():
            runtime_error = RuntimeError("device-agent runtime exited unexpectedly")
    except Exception as error:  # noqa: BLE001
        runtime_error = error
        agent.state.update(last_error=f"device-agent runtime failed: {error}")
        LOG.exception("Device-agent runtime failed closed")
    finally:
        server.shutdown()
        server.server_close()
        server_thread.join(timeout=10)

    if server_thread.is_alive():
        raise RuntimeError("device-agent health server failed to stop")
    if runtime_error is not None:
        raise RuntimeError("device-agent runtime failed") from runtime_error
    if server_errors:
        raise RuntimeError("device-agent health server failed") from server_errors[0]


def main() -> None:
    logging.basicConfig(
        level=os.getenv("LOG_LEVEL", "INFO").upper(),
        format="%(asctime)s %(levelname)s %(name)s %(message)s",
    )
    settings = Settings.from_env()
    agent = DeviceAgent(settings)
    HealthHandler.agent = agent
    server = ThreadingHTTPServer(
        (settings.health_host, settings.health_port),
        HealthHandler,
    )

    def stop(signum: int, frame: Any) -> None:
        del frame
        LOG.info("Received signal %s", signum)
        agent.stop_event.set()

    signal.signal(signal.SIGTERM, stop)
    signal.signal(signal.SIGINT, stop)

    run_agent_with_health_server(
        agent,
        server,
        endpoint_label="Health endpoint",
    )

if __name__ == "__main__":
    main()
