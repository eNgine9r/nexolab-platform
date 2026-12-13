"""Session options for the local installation. Observations alone never authorize a binding."""
from __future__ import annotations

from collections import defaultdict
from dataclasses import replace
from datetime import UTC, datetime
from http.client import HTTPException
import math

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.commissioning.models import EquipmentCommissioningSession
from app.db import Database, TelemetryLatest
from app.nodes.domain import NodeState
from app.nodes.models import CentralNode
from app.refrigeration.commissioned_channels import LocalCommissionedTemperatureReader
from app.refrigeration.freshness import declared_freshness_seconds
from app.sessions.commissioned_profiles import SessionCandidate, profile_candidates
from app.sessions.production_contract import ProductionChannel
from app.sessions.time_utils import as_utc

# Electrical mode words from the read-only Waveshare B V3 profile. No inferred
# pressure, temperature, calibration or engineering-unit conversion is applied.
_ANALOG_RANGES = {
    0: ("mV", 0, 10000),
    1: ("mV", 2000, 10000),
    2: ("uA", 0, 20000),
    3: ("uA", 4000, 20000),
    4: ("count", 0, 65535),
}


def _confirmed(
    candidate: SessionCandidate, latest: TelemetryLatest, now: datetime
) -> ProductionChannel | None:
    spec = candidate.spec
    age = (now - as_utc(latest.captured_at)).total_seconds()
    if (
        latest.source != candidate.source
        or latest.quality != "valid"
        or latest.value is None
        or not math.isfinite(latest.value)
        or not 0 <= age <= declared_freshness_seconds(latest.stale_after_seconds)
    ):
        return None
    if candidate.profile_id != "waveshare-8ai-b-v3":
        return spec if latest.unit == spec.unit else None
    mode = latest.raw_status
    if type(mode) is not int or mode not in _ANALOG_RANGES:
        return None
    unit, lower, upper = _ANALOG_RANGES[mode]
    if (
        latest.unit != unit or type(latest.raw_value) is not int
        or latest.value != latest.raw_value or not lower <= latest.raw_value <= upper
    ):
        return None
    return replace(spec, unit=unit, analog_mode=mode)


class CommissionedSessionOptions:
    """Re-read the registry for both listing and binding, outside SQL locks."""

    def __init__(
        self,
        database: Database,
        reader: LocalCommissionedTemperatureReader,
        organization_id: str,
    ) -> None:
        self._engine = database.engine
        self._reader = reader
        self._organization_id = organization_id

    def __call__(self, organization_id: str) -> tuple[ProductionChannel, ...]:
        if not organization_id or organization_id != self._organization_id:
            return ()
        try:
            node, registry = self._reader.session_registry()
            candidates = profile_candidates(registry, node)
        except (OSError, HTTPException, ValueError):
            return ()
        if not candidates:
            return ()

        with Session(self._engine) as session:
            owners = session.execute(
                select(CentralNode.organization_id, CentralNode.state)
                .where(CentralNode.node_id == node).limit(2)
            ).all()
            if len(owners) != 1 or tuple(owners[0]) != (organization_id, NodeState.ACTIVE.value):
                return ()

            commissioning = EquipmentCommissioningSession
            profiles: dict[tuple[str, int], list[tuple[str, str]]] = defaultdict(list)
            for row in session.execute(
                select(commissioning.bus_id, commissioning.unit_id,
                       commissioning.profile_id, commissioning.profile_version)
                .where(
                    commissioning.organization_id == organization_id,
                    commissioning.node_id == node,
                    commissioning.transport_kind == "modbus_rtu",
                    commissioning.lifecycle == "active",
                    commissioning.cancelled_at.is_(None),
                )
            ):
                profiles[row.bus_id, row.unit_id].append((row.profile_id, row.profile_version))

            eligible = [
                item for item in candidates
                if profiles.get((item.bus_id, item.unit_id))
                == [(item.profile_id, item.spec.profile_version)]
            ]
            if not eligible:
                return ()
            latest = {
                (t.node_id, t.equipment_id, t.channel_id, t.metric): t
                for t in session.scalars(
                    select(TelemetryLatest).where(
                        TelemetryLatest.node_id == node,
                        TelemetryLatest.equipment_id.in_({c.spec.equipment_id for c in eligible}),
                    )
                )
            }
            now = datetime.now(UTC)
            result: list[ProductionChannel] = []
            for candidate in eligible:
                row = latest.get(candidate.spec.identity)
                if row is not None and (spec := _confirmed(candidate, row, now)) is not None:
                    result.append(spec)
            return tuple(result)
