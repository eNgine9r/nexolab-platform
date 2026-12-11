from __future__ import annotations

from .catalog import profile_unit_ids, section_probe_count

import hashlib
import json
from dataclasses import dataclass, replace
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import uuid4

from sqlalchemy import or_, select, text
from sqlalchemy.orm import Session

from app.commissioning.catalog import supported_profile
from app.commissioning.models import (
    EquipmentCommissioningActivationAttempt,
    EquipmentCommissioningPreflightAttempt,
    EquipmentCommissioningSession,
)
from app.commissioning.repository import (
    CommissioningEquipmentReferenceError,
    CommissioningIdempotencyConflictError,
    CommissioningLifecycleConflictError,
    CommissioningNotFoundError,
    CommissioningVersionConflictError,
)
from app.db import Database, TelemetryLatest
from app.refrigeration.models import RefrigerationControllerBinding, RefrigerationEquipmentRecord
from app.security.repository import AuditEventInput, SecurityRepository

class CommissioningActivationNotFoundError(CommissioningNotFoundError):
    code = "commissioning_activation_not_found"


class CommissioningActivationConflictError(CommissioningLifecycleConflictError):
    code = "commissioning_activation_conflict"


class CommissioningPreflightStaleError(CommissioningLifecycleConflictError):
    code = "commissioning_preflight_stale"


@dataclass(frozen=True, slots=True)
class CommissioningActivationPreparation:
    attempt: EquipmentCommissioningActivationAttempt
    command: dict[str, object]
    replayed: bool


class CommissioningActivationRepository:
    def __init__(
        self,
        database: Database,
        *,
        security_repository: SecurityRepository | None = None,
    ) -> None:
        self._engine = database.engine
        self._security_repository = security_repository or SecurityRepository(database)
    def plan(
        self,
        session_id: str,
        *,
        organization_id: str,
        freshness_seconds: float,
    ) -> dict[str, object]:
        with Session(self._engine) as db:
            row = self._commissioning(db, session_id, organization_id)
            preflight = self._current_preflight(
                db,
                row,
                organization_id=organization_id,
                freshness_seconds=freshness_seconds,
            )
            return self._plan(db, row, preflight, organization_id)

    def prepare(
        self,
        session_id: str,
        *,
        organization_id: str,
        expected_version: int,
        idempotency_key: str,
        actor_subject: str,
        freshness_seconds: float,
        audit_event: AuditEventInput,
    ) -> CommissioningActivationPreparation:
        normalized_key = _idempotency_key(idempotency_key)
        now = datetime.now(UTC)
        with Session(self._engine, expire_on_commit=False) as db, db.begin():
            place = self._serialize_bus_ownership(db, session_id, organization_id)
            commissioning = self._locked_commissioning(
                db, session_id, organization_id
            )
            if place is not None and place != (commissioning.node_id, commissioning.bus_id):
                raise CommissioningActivationConflictError(
                    "Commissioning intent changed while the activation was being prepared"
                )
            if commissioning.version != expected_version:
                raise CommissioningVersionConflictError(
                    expected_version=expected_version,
                    actual_version=commissioning.version,
                )
            preflight = self._current_preflight(
                db,
                commissioning,
                organization_id=organization_id,
                freshness_seconds=freshness_seconds,
            )
            plan = self._plan(db, commissioning, preflight, organization_id)
            command_identity = {
                "session_id": commissioning.id,
                "session_version": commissioning.version,
                "preflight_attempt_id": preflight.id,
                "node_id": plan["node_id"],
                "bus_id": plan["bus_id"],
                "stable_transport_identifier": plan["stable_transport_identifier"],
                "unit_id": plan["unit_id"],
                "profile_id": plan["profile_id"],
                "profile_version": plan["profile_version"],
            }
            command_sha256 = _digest(command_identity)
            existing = db.scalar(
                select(EquipmentCommissioningActivationAttempt)
                .where(
                    EquipmentCommissioningActivationAttempt.organization_id
                    == organization_id,
                    EquipmentCommissioningActivationAttempt.session_id == session_id,
                    EquipmentCommissioningActivationAttempt.idempotency_key
                    == normalized_key,
                )
                .with_for_update()
            )
            if existing is not None:
                if existing.command_sha256 != command_sha256:
                    raise CommissioningIdempotencyConflictError(
                        "Idempotency-Key was already used for a different activation plan"
                    )
                if existing.state in {"active", "rolled_back"}:
                    db.expunge(existing)
                    return CommissioningActivationPreparation(
                        existing,
                        self._command(existing, plan, action="activate"),
                        True,
                    )
                commissioning.lifecycle = "pending_activation"
                commissioning.updated_by = actor_subject
                commissioning.updated_at = now
                db.expunge(existing)
                return CommissioningActivationPreparation(
                    existing,
                    self._command(existing, plan, action="activate"),
                    False,
                )
            competing = db.scalar(
                select(EquipmentCommissioningActivationAttempt.id).where(
                    EquipmentCommissioningActivationAttempt.organization_id
                    == organization_id,
                    EquipmentCommissioningActivationAttempt.session_id == session_id,
                    EquipmentCommissioningActivationAttempt.state.in_(
                        ("pending_activation", "active", "recovery_required")
                    ),
                )
            )
            if competing is not None:
                raise CommissioningActivationConflictError(
                    "Another activation attempt already owns this commissioning session"
                )
            attempt = EquipmentCommissioningActivationAttempt(
                id=str(uuid4()),
                organization_id=organization_id,
                session_id=session_id,
                preflight_attempt_id=preflight.id,
                idempotency_key=normalized_key,
                command_sha256=command_sha256,
                session_version=commissioning.version,
                state="pending_activation",
                plan=plan,
                evidence=None,
                actor_subject=actor_subject,
                started_at=now,
                completed_at=None,
            )
            db.add(attempt)
            commissioning.lifecycle = "pending_activation"
            commissioning.updated_by = actor_subject
            commissioning.updated_at = now
            db.flush()
            self._security_repository.append_audit_event(
                replace(
                    audit_event,
                    entity_id=session_id,
                    after_snapshot={
                        "activation_attempt_id": attempt.id,
                        "preflight_attempt_id": preflight.id,
                        "session_version": commissioning.version,
                        "state": "pending_activation",
                        "profile_id": plan["profile_id"],
                        "polling_mode": plan["polling_mode"],
                        "modbus_writes": "none",
                        "hardware_writes": "none",
                    },
                ),
                session=db,
            )
            command = self._command(attempt, plan, action="activate")
            db.expunge(attempt)
            return CommissioningActivationPreparation(attempt, command, False)

    def complete(
        self,
        attempt_id: str,
        *,
        organization_id: str,
        state: str,
        evidence: dict[str, object],
        audit_event: AuditEventInput,
    ) -> EquipmentCommissioningActivationAttempt:
        if state not in {
            "active", "activation_failed", "rolled_back", "recovery_required"
        }:
            raise ValueError("unsupported activation completion state")
        now = datetime.now(UTC)
        with Session(self._engine, expire_on_commit=False) as db, db.begin():
            # #2236: the same serialisation as in `prepare`, taken before any row lock
            owner_session_id = db.scalar(
                select(EquipmentCommissioningActivationAttempt.session_id).where(
                    EquipmentCommissioningActivationAttempt.id == attempt_id,
                    EquipmentCommissioningActivationAttempt.organization_id == organization_id,
                )
            )
            if owner_session_id is not None:
                self._serialize_bus_ownership(db, owner_session_id, organization_id)
            attempt = db.scalar(
                select(EquipmentCommissioningActivationAttempt)
                .where(
                    EquipmentCommissioningActivationAttempt.id == attempt_id,
                    EquipmentCommissioningActivationAttempt.organization_id
                    == organization_id,
                )
                .with_for_update()
            )
            if attempt is None:
                raise CommissioningActivationNotFoundError(attempt_id)
            commissioning = self._locked_commissioning(
                db, attempt.session_id, organization_id
            )
            attempt.state = state
            attempt.evidence = evidence
            attempt.completed_at = now
            superseded: list[EquipmentCommissioningSession] = []
            owner = commissioning
            if state == "active":
                commissioning.lifecycle = "active"
                owner, superseded = self._settle_section_ownership(
                    db, attempt, commissioning, organization_id, now
                )
            elif state == "rolled_back":
                commissioning.lifecycle = "rolled_back"
            else:
                commissioning.lifecycle = "activation_failed"
            commissioning.updated_by = attempt.actor_subject
            commissioning.updated_at = now
            db.flush()
            self._security_repository.append_audit_event(
                replace(
                    audit_event,
                    entity_id=attempt.session_id,
                    after_snapshot={
                        "activation_attempt_id": attempt.id,
                        "state": state,
                        "session_version": attempt.session_version,
                        "modbus_writes": "none",
                        "hardware_writes": "none",
                    },
                ),
                session=db,
            )
            for earlier in superseded:
                self._security_repository.append_audit_event(
                    replace(
                        audit_event,
                        action="equipment.commissioning.session.superseded",
                        entity_id=earlier.id,
                        before_snapshot={
                            "lifecycle": "pending_activation" if earlier is commissioning else "active",
                            "profile_id": earlier.profile_id,
                        },
                        after_snapshot={
                            "lifecycle": earlier.lifecycle,
                            "superseded_by_session_id": owner.id,
                            "superseded_by_profile_id": owner.profile_id,
                            "activation_attempt_id": attempt.id,
                            "modbus_writes": "none",
                            "hardware_writes": "none",
                        },
                    ),
                    session=db,
                )
            db.expunge(attempt)
            return attempt

    def _serialize_bus_ownership(
        self, db: Session, session_id: str, organization_id: str
    ) -> tuple[str | None, str | None] | None:
        """#2236: one ownership decision at a time for a bus of a node.

        `prepare` decides whether an address range is free and claims it; `complete` decides which
        registration of an instrument stays. Row locks on the registrations involved are not enough for that on
        PostgreSQL: two transactions each lock their own registration and neither sees what the other has not
        committed. Both therefore take one transaction-scoped advisory lock for the bus before any row lock and
        hold it until they commit, so the second one reads what the first one decided. Returns the node and bus
        the lock was taken for (None when the registration is unknown).
        """
        place = db.execute(
            select(EquipmentCommissioningSession.node_id, EquipmentCommissioningSession.bus_id).where(
                EquipmentCommissioningSession.id == session_id,
                EquipmentCommissioningSession.organization_id == organization_id,
            )
        ).first()
        if place is None:
            return None
        node_id, bus_id = place
        if node_id and bus_id:
            self._lock_bus(db, organization_id, str(node_id), str(bus_id))
        return node_id, bus_id

    @staticmethod
    def _lock_bus(db: Session, organization_id: str, node_id: str, bus_id: str) -> None:
        # other databases (the SQLite of unit tests) have a single writer and need no lock
        if db.get_bind().dialect.name != "postgresql":
            return
        db.execute(
            text("SELECT pg_advisory_xact_lock(:lock_id)"),
            {"lock_id": bus_ownership_lock_id(organization_id, node_id, bus_id)},
        )

    def _settle_section_ownership(
        self,
        db: Session,
        attempt: EquipmentCommissioningActivationAttempt,
        commissioning: EquipmentCommissioningSession,
        organization_id: str,
        now: datetime,
    ) -> tuple[EquipmentCommissioningSession, list[EquipmentCommissioningSession]]:
        """#2236: one section instrument has one active registration.

        Decided when an activation is confirmed, under row locks, and not from the plan, which may be minutes
        old. Among the confirmed registration and the other active registrations of the same instrument the
        one that declares the most probes stays (the confirmed one on a tie: the Device Agent refuses a lower
        count for an enrolled instrument, so the highest declared count is what it polls). Every other one is
        closed as `cancelled` — the lifecycle set has no separate value for it and the schema stays as it is;
        the audit entry names the registration that replaced it. Returns the one that stays and the closed.
        """
        if section_probe_count(commissioning.profile_id) is None:
            return commissioning, []
        peers = [
            peer
            for peer in db.scalars(
                select(EquipmentCommissioningSession)
                .where(
                    EquipmentCommissioningSession.organization_id == organization_id,
                    EquipmentCommissioningSession.id != commissioning.id,
                    EquipmentCommissioningSession.node_id == commissioning.node_id,
                    EquipmentCommissioningSession.bus_id == commissioning.bus_id,
                    EquipmentCommissioningSession.unit_id == commissioning.unit_id,
                    EquipmentCommissioningSession.lifecycle == "active",
                )
                .order_by(EquipmentCommissioningSession.id)
                .with_for_update()
            ).all()
            if _is_same_section_instrument(peer, commissioning)
        ]
        winner = commissioning
        for peer in peers:
            if (section_probe_count(peer.profile_id) or 0) > (section_probe_count(winner.profile_id) or 0):
                winner = peer
        closed = [row for row in (*peers, commissioning) if row is not winner]
        for row in closed:
            row.lifecycle = "cancelled"
            row.cancelled_at = now
            if row is not commissioning:
                row.version += 1
                row.updated_by = attempt.actor_subject
                row.updated_at = now
        return winner, closed

    def latest(
        self,
        session_id: str,
        *,
        organization_id: str,
    ) -> EquipmentCommissioningActivationAttempt:
        with Session(self._engine, expire_on_commit=False) as db:
            self._commissioning(db, session_id, organization_id)
            attempt = db.scalar(
                select(EquipmentCommissioningActivationAttempt)
                .where(
                    EquipmentCommissioningActivationAttempt.organization_id
                    == organization_id,
                    EquipmentCommissioningActivationAttempt.session_id == session_id,
                )
                .order_by(
                    EquipmentCommissioningActivationAttempt.started_at.desc(),
                    EquipmentCommissioningActivationAttempt.id.desc(),
                )
            )
            if attempt is None:
                raise CommissioningActivationNotFoundError(session_id)
            db.expunge(attempt)
            return attempt

    def telemetry_evidence(
        self,
        *,
        node_id: str,
        source: str,
        equipment_id: str,
        received_after: datetime,
    ) -> dict[str, object] | None:
        with Session(self._engine) as db:
            row = db.scalar(
                select(TelemetryLatest)
                .where(
                    TelemetryLatest.node_id == node_id,
                    TelemetryLatest.source == source,
                    TelemetryLatest.equipment_id == equipment_id,
                    TelemetryLatest.received_at >= received_after,
                )
                .order_by(
                    TelemetryLatest.received_at.desc(),
                    TelemetryLatest.id.desc(),
                )
                .limit(1)
            )
            if row is None:
                return None
            return {
                "event_id": row.event_id,
                "metric": row.metric,
                "quality": row.quality,
                "captured_at": _aware(row.captured_at).isoformat(),
                "received_at": _aware(row.received_at).isoformat(),
                "source": row.source,
                "equipment_id": row.equipment_id,
            }

    @staticmethod
    def _command(
        attempt: EquipmentCommissioningActivationAttempt,
        plan: dict[str, object],
        *,
        action: str,
    ) -> dict[str, object]:
        return {
            "activation_id": attempt.id,
            "action": action,
            "node_id": plan["node_id"],
            "bus_id": plan["bus_id"],
            "stable_transport_identifier": plan["stable_transport_identifier"],
            "unit_id": plan["unit_id"],
            "profile_id": plan["profile_id"],
            "profile_version": plan["profile_version"],
        }

    def _current_preflight(
        self,
        db: Session,
        row: EquipmentCommissioningSession,
        *,
        organization_id: str,
        freshness_seconds: float,
    ) -> EquipmentCommissioningPreflightAttempt:
        attempt = db.scalar(
            select(EquipmentCommissioningPreflightAttempt)
            .where(
                EquipmentCommissioningPreflightAttempt.organization_id
                == organization_id,
                EquipmentCommissioningPreflightAttempt.session_id == row.id,
                EquipmentCommissioningPreflightAttempt.state == "completed",
            )
            .order_by(
                EquipmentCommissioningPreflightAttempt.completed_at.desc(),
                EquipmentCommissioningPreflightAttempt.id.desc(),
            )
            .limit(1)
        )
        if (
            attempt is None
            or attempt.result != "passed"
            or attempt.session_version != row.version
            or attempt.completed_at is None
        ):
            raise CommissioningPreflightStaleError(
                "Activation requires a successful preflight for the current commissioning version"
            )
        completed_at = _aware(attempt.completed_at)
        if completed_at + timedelta(seconds=freshness_seconds) < datetime.now(UTC):
            raise CommissioningPreflightStaleError(
                "The successful commissioning preflight is no longer fresh"
            )
        evidence = attempt.evidence
        exact = {
            "node_id": row.node_id,
            "bus_id": row.bus_id,
            "stable_transport_identifier": row.stable_transport_identifier,
            "unit_id": row.unit_id,
            "profile_id": row.profile_id,
            "profile_version": row.profile_version,
            "modbus_writes": "none",
            "hardware_writes": "none",
        }
        if not isinstance(evidence, dict) or any(
            evidence.get(key) != value for key, value in exact.items()
        ):
            raise CommissioningPreflightStaleError(
                "Preflight evidence does not match the current commissioning intent"
            )
        return attempt

    @staticmethod
    def _plan(
        db: Session,
        row: EquipmentCommissioningSession,
        preflight: EquipmentCommissioningPreflightAttempt,
        organization_id: str,
    ) -> dict[str, object]:
        if row.lifecycle not in {
            "ready_for_preflight",
            "verified",
            "pending_activation",
            "active",
            "activation_failed",
            "rolled_back",
        }:
            raise CommissioningLifecycleConflictError(
                "Commissioning session is not eligible for activation"
            )
        profile = supported_profile(row.profile_id)
        if profile is None or row.profile_version != profile.version:
            raise CommissioningLifecycleConflictError(
                "Commissioning profile is unavailable or stale"
            )
        if not profile.activation_supported:
            raise CommissioningLifecycleConflictError(
                "Commissioning profile is discovery-only and cannot be activated"
            )
        required = (
            row.node_id,
            row.bus_id,
            row.stable_transport_identifier,
            row.unit_id,
            row.target_equipment_key or row.display_name,
        )
        if any(value is None or value == "" for value in required):
            raise CommissioningLifecycleConflictError(
                "Commissioning activation intent is incomplete"
            )
        if row.target_equipment_key:
            equipment = db.scalar(
                select(RefrigerationEquipmentRecord).where(
                    RefrigerationEquipmentRecord.id == row.target_equipment_key,
                    RefrigerationEquipmentRecord.organization_id == organization_id,
                    RefrigerationEquipmentRecord.deleted_at.is_(None),
                    RefrigerationEquipmentRecord.lifecycle_status != "retired",
                )
            )
            if equipment is None:
                raise CommissioningEquipmentReferenceError(
                    "Target equipment is unavailable in the active organization"
                )
        requested_units = set(profile_unit_ids(row.profile_id, int(row.unit_id)))
        peers = db.scalars(select(EquipmentCommissioningSession).where(
            EquipmentCommissioningSession.organization_id == organization_id,
            EquipmentCommissioningSession.id != row.id,
            EquipmentCommissioningSession.node_id == row.node_id,
            EquipmentCommissioningSession.bus_id == row.bus_id,
            EquipmentCommissioningSession.lifecycle == "active",
        )).all()
        # #2236: an active registration of the same instrument with fewer attached probes is not a competitor.
        # The new registration takes its place once its activation is confirmed; until then it stays active.
        superseded_ids = sorted(peer.id for peer in peers if _is_attached_count_increase(peer, row))
        if any(
            peer.id not in superseded_ids
            and peer.unit_id is not None
            and requested_units.intersection(profile_unit_ids(peer.profile_id, peer.unit_id))
            for peer in peers
        ):
            raise CommissioningActivationConflictError("Another instrument owns part of this Modbus address range")
        # #2236: one outstanding activation per address range. Two registrations verified at the same time
        # could be confirmed and rolled back in any order, each undoing or duplicating the other.
        outstanding = db.scalars(select(EquipmentCommissioningSession).where(
            EquipmentCommissioningSession.organization_id == organization_id,
            EquipmentCommissioningSession.id != row.id,
            EquipmentCommissioningSession.node_id == row.node_id,
            EquipmentCommissioningSession.bus_id == row.bus_id,
            EquipmentCommissioningSession.lifecycle == "pending_activation",
        )).all()
        if any(
            peer.unit_id is not None
            and requested_units.intersection(profile_unit_ids(peer.profile_id, peer.unit_id))
            for peer in outstanding
        ):
            raise CommissioningActivationConflictError(
                "Another activation of this Modbus address range is still being verified"
            )
        conflict = db.scalar(
            select(EquipmentCommissioningSession.id)
            .where(
                EquipmentCommissioningSession.organization_id == organization_id,
                EquipmentCommissioningSession.id != row.id,
                EquipmentCommissioningSession.id.notin_(superseded_ids),
                EquipmentCommissioningSession.lifecycle == "active",
                or_(
                    (EquipmentCommissioningSession.target_equipment_key == row.target_equipment_key)
                    if row.target_equipment_key else False,
                    (
                        (EquipmentCommissioningSession.node_id == row.node_id)
                        & (EquipmentCommissioningSession.bus_id == row.bus_id)
                        & (EquipmentCommissioningSession.unit_id == row.unit_id)
                    ),
                ),
            )
            .limit(1)
        )
        if conflict is not None:
            raise CommissioningActivationConflictError(
                "Another active commissioning session already owns this equipment or Modbus identity"
            )
        if row.target_equipment_key and profile.device_class == "temperature-controller":
            active_binding = db.scalar(
                select(RefrigerationControllerBinding).where(
                    RefrigerationControllerBinding.organization_id == organization_id,
                    RefrigerationControllerBinding.equipment_id == row.target_equipment_key,
                    RefrigerationControllerBinding.unbound_at.is_(None),
                )
            )
            if active_binding is not None:
                matching_replay = (
                    profile.device_family == "embraco"
                    and active_binding.node_id == row.node_id
                    and active_binding.unit_id == row.unit_id
                    and active_binding.profile_version == row.profile_version
                    and active_binding.controller_equipment_id == f"EMBRACO-{row.unit_id}"
                )
                if not matching_replay:
                    raise CommissioningEquipmentReferenceError(
                        "Target equipment already has a different active controller binding"
                    )
        family = profile.device_family
        source = {
            "xjp60d": "dixell-xjp60d",
            "le01mp": "f-and-f-le-01mp",
            "embraco": "embraco-sync",
            "sdm120": "eastron-sdm120m",
            "waveshare_8ai": "waveshare-analog-input-8ch-b-v3",
        }[family]
        equipment_id = {
            "xjp60d": f"K{row.unit_id}",
            "le01mp": f"LE01MP-{row.unit_id}",
            "embraco": f"EMBRACO-{row.unit_id}",
            "sdm120": f"SDM120M:{row.bus_id}:{row.unit_id}" if str(row.bus_id).startswith("commissioning-") else f"SDM120M-{row.unit_id}",
            "waveshare_8ai": f"WAVESHARE-8AI:{row.bus_id}:{row.unit_id}" if str(row.bus_id).startswith("commissioning-") else f"WAVESHARE-8AI-{row.unit_id}",
        }[family]
        if section_probe_count(profile.id) is not None:
            source = "dixell-xjp60d-sections"
            equipment_id = f"XJP60D-S:{row.bus_id}:{row.unit_id}"
        evidence = preflight.evidence if isinstance(preflight.evidence, dict) else {}
        warnings = list(evidence.get("warnings", [])) if isinstance(evidence.get("warnings"), list) else []
        if preflight.evidence_level != "hardware_verified":
            warnings.append(
                "Preflight passed with partial evidence; engineering values remain at their existing verification level."
            )
        return {
            "schema_version": 1,
            "session_id": row.id,
            "session_version": row.version,
            "preflight_attempt_id": preflight.id,
            "preflight_completed_at": _aware(preflight.completed_at).isoformat(),
            "preflight_evidence_level": preflight.evidence_level,
            "device_class": row.device_class,
            "manufacturer": row.manufacturer,
            "model": row.model,
            "profile_id": profile.id,
            "profile_version": profile.version,
            "device_family": family,
            "node_id": str(row.node_id),
            "bus_id": str(row.bus_id),
            "stable_transport_identifier": str(row.stable_transport_identifier),
            "unit_id": int(row.unit_id),
            "target_equipment_key": row.target_equipment_key,
            "telemetry_source": source,
            "telemetry_equipment_id": equipment_id,
            "polling_mode": "read_only_fc03_fc04" if family == "waveshare_8ai" else "read_only_fc04" if family == "sdm120" else "read_only_fc03",
            "binding_kind": (
                "standalone_instrument" if not row.target_equipment_key
                else "refrigeration_controller" if family == "embraco" else "commissioning_target"
            ),
            "warnings": warnings,
            "supersedes_session_ids": superseded_ids,
            "will_not_perform": [
                "Modbus FC05/06/15/16 writes",
                "controller parameter changes",
                "generic RS-485 scanning",
                "public cloud dependency",
                "production deployment or site cutover",
            ],
        }

    @staticmethod
    def _locked_commissioning(
        db: Session,
        session_id: str,
        organization_id: str,
    ) -> EquipmentCommissioningSession:
        row = db.scalar(
            select(EquipmentCommissioningSession)
            .where(
                EquipmentCommissioningSession.id == session_id,
                EquipmentCommissioningSession.organization_id == organization_id,
            )
            .with_for_update()
        )
        if row is None:
            raise CommissioningNotFoundError(session_id)
        return row

    @staticmethod
    def _commissioning(
        db: Session,
        session_id: str,
        organization_id: str,
    ) -> EquipmentCommissioningSession:
        row = db.scalar(
            select(EquipmentCommissioningSession).where(
                EquipmentCommissioningSession.id == session_id,
                EquipmentCommissioningSession.organization_id == organization_id,
            )
        )
        if row is None:
            raise CommissioningNotFoundError(session_id)
        return row


def bus_ownership_lock_id(organization_id: str, node_id: str, bus_id: str) -> int:
    """A stable signed 64-bit key of the advisory lock that serialises ownership decisions for one bus."""
    digest = hashlib.sha256(f"commissioning-bus-ownership:{organization_id}:{node_id}:{bus_id}".encode()).digest()
    return int.from_bytes(digest[:8], "big", signed=True)


def _is_same_section_instrument(
    existing: EquipmentCommissioningSession, requested: EquipmentCommissioningSession
) -> bool:
    """#2236: both registrations describe one section instrument: the same place on the bus and the same target."""
    return (
        section_probe_count(existing.profile_id) is not None
        and section_probe_count(requested.profile_id) is not None
        and existing.node_id == requested.node_id
        and existing.bus_id == requested.bus_id
        and existing.unit_id == requested.unit_id
        and existing.stable_transport_identifier == requested.stable_transport_identifier
        and existing.target_equipment_key == requested.target_equipment_key
    )


def _is_attached_count_increase(
    existing: EquipmentCommissioningSession, requested: EquipmentCommissioningSession
) -> bool:
    """#2236: one section instrument, and the requested registration declares more probes."""
    if not _is_same_section_instrument(existing, requested):
        return False
    return (section_probe_count(requested.profile_id) or 0) > (section_probe_count(existing.profile_id) or 0)


def _idempotency_key(value: str) -> str:
    normalized = value.strip()
    if not normalized or len(normalized) > 128:
        raise CommissioningLifecycleConflictError(
            "Idempotency-Key must be 1..128 characters"
        )
    return normalized


def _digest(payload: dict[str, object]) -> str:
    encoded = json.dumps(
        payload,
        sort_keys=True,
        separators=(",", ":"),
        ensure_ascii=False,
    ).encode("utf-8")
    return hashlib.sha256(encoded).hexdigest()


def _aware(value: datetime | None) -> datetime:
    if value is None:
        raise CommissioningPreflightStaleError(
            "Successful preflight completion timestamp is missing"
        )
    return value if value.tzinfo is not None else value.replace(tzinfo=UTC)
