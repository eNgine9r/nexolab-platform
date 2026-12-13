"""Instrument identity and calibration status frozen at session start (#1936, ISO/IEC 17025 6.4 / 6.5).

A session's configuration snapshot named only the device type, profile and register of each channel; the
instrument registry and its calibration history were never consulted, so a report could not state which
instrument measured a channel or whether it was calibrated. At session start every binding is now resolved through
the instrument registry (acquisition source → signal → instrument → calibration valid at the start time) and the
result is frozen into the snapshot:

- a calibration that is ``expired`` or ``revoked`` blocks the start (the instrument must not be used);
- an unregistered channel, an ambiguous registration, a missing calibration, or a ``due``/``unknown`` state is a
  warning recorded with the snapshot, so the gap is visible in the session and its report.
"""

from __future__ import annotations

from collections.abc import Iterable
from datetime import datetime
from typing import Any

from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from app.instrumentation.models import (
    AnalogScalingProfileRecord,
    Instrument,
    InstrumentCalibrationRecord,
    Signal,
    SignalAcquisitionSourceRecord,
)
from app.sessions.models import SessionChannelBinding
from app.sessions.time_utils import as_utc

INSTRUMENT_EVIDENCE_VERSION = "nexolab.session-instrument-evidence.v1"
BLOCKING_CALIBRATION_STATES = frozenset({"expired", "revoked"})
DEFAULT_CALIBRATION_SCOPE = "instrument"


def resolve_instrument_evidence(
    db_session: Session,
    *,
    organization_id: str,
    bindings: Iterable[SessionChannelBinding],
    at: datetime,
) -> dict[str, Any]:
    resolved_at = as_utc(at)
    items = [
        _binding_evidence(db_session, organization_id, binding, resolved_at)
        for binding in sorted(bindings, key=lambda item: (item.equipment_id, item.channel_id, item.metric, item.id))
    ]
    return {
        "version": INSTRUMENT_EVIDENCE_VERSION,
        "resolved_at": resolved_at.isoformat(),
        "items": items,
        "blocked_count": sum(1 for item in items if item["verdict"] == "blocked"),
        "warning_count": sum(1 for item in items if item["verdict"] == "warning"),
    }


def blocking_messages(evidence: dict[str, Any]) -> list[str]:
    return [
        f"{item['equipment_id']}/{item['channel_id']}: {item['message']}"
        for item in evidence.get("items", [])
        if item.get("verdict") == "blocked"
    ]


def _binding_evidence(
    db_session: Session,
    organization_id: str,
    binding: SessionChannelBinding,
    at: datetime,
) -> dict[str, Any]:
    evidence: dict[str, Any] = {
        "binding_id": binding.id,
        "node_id": binding.node_id,
        "equipment_id": binding.equipment_id,
        "channel_id": binding.channel_id,
        "metric": binding.metric,
        "instrument": None,
        "calibration": None,
    }
    sources = list(
        db_session.scalars(
            select(SignalAcquisitionSourceRecord).where(
                SignalAcquisitionSourceRecord.organization_id == organization_id,
                SignalAcquisitionSourceRecord.node_id == binding.node_id,
                SignalAcquisitionSourceRecord.equipment_id == binding.equipment_id,
                SignalAcquisitionSourceRecord.channel_id == binding.channel_id,
                SignalAcquisitionSourceRecord.metric == binding.metric,
                SignalAcquisitionSourceRecord.valid_from <= at,
                or_(
                    SignalAcquisitionSourceRecord.valid_to.is_(None),
                    SignalAcquisitionSourceRecord.valid_to > at,
                ),
            )
        )
    )
    if not sources:
        return _verdict(evidence, "unregistered", "warning", "Канал не зареєстровано в реєстрі приладів.")
    if len({source.signal_id for source in sources}) > 1:
        return _verdict(evidence, "ambiguous", "warning", "Канал зареєстровано для кількох сигналів.")
    source = sources[0]
    signal = db_session.scalar(
        select(Signal).where(Signal.organization_id == organization_id, Signal.id == source.signal_id)
    )
    instrument = (
        db_session.scalar(
            select(Instrument).where(
                Instrument.organization_id == organization_id,
                Instrument.id == signal.instrument_id,
            )
        )
        if signal is not None
        else None
    )
    if instrument is None:
        return _verdict(evidence, "unregistered", "warning", "Прилад для каналу не знайдено в реєстрі.")
    evidence["instrument"] = {
        "id": instrument.id,
        "inventory_key": instrument.inventory_key,
        "display_name": instrument.display_name,
        "manufacturer": instrument.manufacturer,
        "model": instrument.model,
        "serial_number": instrument.serial_number,
        "signal_id": signal.id if signal is not None else None,
    }
    # the scope comes from the acquisition source, else from the scaling profile effective at that time (as the
    # refrigeration derived read does), else the instrument-wide calibration
    scope = source.calibration_scope
    if scope is None:
        scalings = list(
            db_session.scalars(
                select(AnalogScalingProfileRecord).where(
                    AnalogScalingProfileRecord.organization_id == organization_id,
                    AnalogScalingProfileRecord.signal_id == source.signal_id,
                    AnalogScalingProfileRecord.acquisition_source_id == source.id,
                    AnalogScalingProfileRecord.effective_from <= at,
                    or_(
                        AnalogScalingProfileRecord.effective_to.is_(None),
                        AnalogScalingProfileRecord.effective_to > at,
                    ),
                )
            )
        )
        if len(scalings) > 1:
            return _verdict(evidence, "resolved", "warning", "Профіль масштабування каналу неоднозначний.")
        if scalings:
            scope = scalings[0].calibration_scope
    scope = scope or DEFAULT_CALIBRATION_SCOPE
    calibrations = list(
        db_session.scalars(
            select(InstrumentCalibrationRecord).where(
                InstrumentCalibrationRecord.organization_id == organization_id,
                InstrumentCalibrationRecord.instrument_id == instrument.id,
                InstrumentCalibrationRecord.calibration_scope == scope,
                InstrumentCalibrationRecord.valid_from <= at,
                or_(
                    InstrumentCalibrationRecord.valid_to.is_(None),
                    InstrumentCalibrationRecord.valid_to > at,
                ),
            )
        )
    )
    if not calibrations:
        return _verdict(evidence, "resolved", "warning", "Немає чинного запису калібрування.")
    if len(calibrations) > 1:
        return _verdict(evidence, "resolved", "warning", "Історія калібрування неоднозначна.")
    calibration = calibrations[0]
    evidence["calibration"] = {
        "record_id": calibration.id,
        "scope": calibration.calibration_scope,
        "state": calibration.state,
        "certificate_reference": calibration.certificate_reference,
        "valid_from": as_utc(calibration.valid_from).isoformat(),
        "valid_to": as_utc(calibration.valid_to).isoformat() if calibration.valid_to else None,
        "revision": calibration.revision,
    }
    if calibration.state in BLOCKING_CALIBRATION_STATES:
        state = "прострочене" if calibration.state == "expired" else "відкликане"
        return _verdict(
            evidence,
            "resolved",
            "blocked",
            f"Калібрування приладу «{instrument.display_name}» {state}; прилад не можна використовувати.",
        )
    if calibration.state != "valid":
        return _verdict(
            evidence,
            "resolved",
            "warning",
            f"Стан калібрування приладу «{instrument.display_name}»: {calibration.state}.",
        )
    return _verdict(evidence, "resolved", "ok", "Прилад зареєстровано, калібрування чинне.")


def _verdict(evidence: dict[str, Any], status: str, verdict: str, message: str) -> dict[str, Any]:
    evidence["status"] = status
    evidence["verdict"] = verdict
    evidence["message"] = message
    return evidence
