from __future__ import annotations

import hashlib
import json
from dataclasses import dataclass, replace
from datetime import UTC, datetime
from typing import Any
from uuid import uuid4

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.commissioning.catalog import (
    profile_matches_identity,
    profile_unit_ids,
    resolve_supported_profile,
    section_probe_count,
    supported_profile,
)
from app.commissioning.models import (
    EquipmentCommissioningActivationAttempt,
    EquipmentCommissioningSession,
)
from app.commissioning.schemas import CommissioningSessionPatch, CommissioningSessionWrite
from app.db import Database
from app.refrigeration.models import RefrigerationControllerBinding, RefrigerationEquipmentRecord
from app.security.repository import AuditEventInput, SecurityRepository


class CommissioningRepositoryError(RuntimeError):
    code = "commissioning_repository_error"


class CommissioningNotFoundError(CommissioningRepositoryError):
    code = "commissioning_session_not_found"


class CommissioningVersionConflictError(CommissioningRepositoryError):
    code = "commissioning_session_version_conflict"

    def __init__(self, *, expected_version: int, actual_version: int) -> None:
        super().__init__(
            f"commissioning session version conflict: expected {expected_version}, actual {actual_version}"
        )
        self.expected_version = expected_version
        self.actual_version = actual_version


class CommissioningIdempotencyConflictError(CommissioningRepositoryError):
    code = "commissioning_idempotency_key_reused"


class CommissioningLifecycleConflictError(CommissioningRepositoryError):
    code = "commissioning_lifecycle_conflict"


class CommissioningEquipmentReferenceError(CommissioningRepositoryError):
    code = "commissioning_equipment_reference_invalid"


@dataclass(frozen=True, slots=True)
class CommissioningCreateResult:
    session: EquipmentCommissioningSession
    replayed: bool


class CommissioningRepository:
    def __init__(
        self,
        database: Database,
        *,
        security_repository: SecurityRepository | None = None,
    ) -> None:
        self._engine = database.engine
        self._security_repository = security_repository or SecurityRepository(database)

    def list_sessions(self, *, organization_id: str) -> tuple[EquipmentCommissioningSession, ...]:
        with Session(self._engine, expire_on_commit=False) as session:
            rows = list(
                session.scalars(
                    select(EquipmentCommissioningSession)
                    .where(EquipmentCommissioningSession.organization_id == organization_id)
                    .order_by(
                        EquipmentCommissioningSession.updated_at.desc(),
                        EquipmentCommissioningSession.id.desc(),
                    )
                )
            )
            self._apply_current_target_availability(
                session,
                rows,
                organization_id=organization_id,
            )
            self._apply_active_telemetry_identity(session, rows, organization_id=organization_id)
            session.expunge_all()
            return tuple(rows)

    def get_session(
        self,
        session_id: str,
        *,
        organization_id: str,
    ) -> EquipmentCommissioningSession:
        with Session(self._engine, expire_on_commit=False) as session:
            row = self._row(session, session_id, organization_id=organization_id)
            self._apply_current_target_availability(
                session,
                [row],
                organization_id=organization_id,
            )
            self._apply_active_telemetry_identity(session, [row], organization_id=organization_id)
            session.expunge(row)
            return row

    def create_session(
        self,
        payload: CommissioningSessionWrite,
        *,
        organization_id: str,
        idempotency_key: str,
        actor_subject: str,
        audit_event: AuditEventInput,
    ) -> CommissioningCreateResult:
        normalized_key = _normalize_idempotency_key(idempotency_key)
        values = payload.model_dump()
        fingerprint = _fingerprint(values)
        now = datetime.now(UTC)
        try:
            with Session(self._engine, expire_on_commit=False) as session:
                with session.begin():
                    existing = session.scalar(
                        select(EquipmentCommissioningSession).where(
                            EquipmentCommissioningSession.organization_id == organization_id,
                            EquipmentCommissioningSession.create_idempotency_key == normalized_key,
                        )
                    )
                    if existing is not None:
                        return self._replay(existing, fingerprint)
                    resolved = _resolve_values(values)
                    self._validate_target_equipment(
                        session,
                        resolved.get("target_equipment_key"),
                        organization_id=organization_id,
                        reject_active_controller_binding=_is_supported_controller_intent(resolved),
                    )
                    row = EquipmentCommissioningSession(
                        id=str(uuid4()),
                        organization_id=organization_id,
                        create_idempotency_key=normalized_key,
                        create_fingerprint_sha256=fingerprint,
                        version=1,
                        created_by=actor_subject,
                        updated_by=actor_subject,
                        created_at=now,
                        updated_at=now,
                        cancelled_at=None,
                        **resolved,
                    )
                    session.add(row)
                    session.flush()
                    self._security_repository.append_audit_event(
                        replace(
                            audit_event,
                            entity_id=row.id,
                            after_snapshot=_snapshot(row),
                        ),
                        session=session,
                    )
                session.expunge(row)
                return CommissioningCreateResult(session=row, replayed=False)
        except IntegrityError as error:
            with Session(self._engine, expire_on_commit=False) as session:
                existing = session.scalar(
                    select(EquipmentCommissioningSession).where(
                        EquipmentCommissioningSession.organization_id == organization_id,
                        EquipmentCommissioningSession.create_idempotency_key == normalized_key,
                    )
                )
                if existing is not None:
                    return self._replay(existing, fingerprint)
            raise CommissioningRepositoryError("commissioning draft could not be persisted") from error

    def update_session(
        self,
        session_id: str,
        payload: CommissioningSessionPatch,
        *,
        organization_id: str,
        expected_version: int,
        actor_subject: str,
        audit_event: AuditEventInput,
    ) -> EquipmentCommissioningSession:
        changes = payload.model_dump(exclude_unset=True)
        if not changes:
            raise CommissioningLifecycleConflictError("commissioning update must change at least one field")
        with Session(self._engine, expire_on_commit=False) as session:
            with session.begin():
                row = self._locked_row(session, session_id, organization_id=organization_id)
                self._check_version(row, expected_version)
                if row.lifecycle == "cancelled":
                    raise CommissioningLifecycleConflictError("cancelled commissioning sessions are read-only")
                if row.lifecycle in {"pending_activation", "active"}:
                    raise CommissioningLifecycleConflictError(
                        "active commissioning workflow must be rolled back before editing intent"
                    )
                merged = _editable_values(row)
                merged.update(changes)
                if not merged.get("device_class") or not merged.get("manufacturer") or not merged.get("model"):
                    raise CommissioningLifecycleConflictError(
                        "device_class, manufacturer and model are required"
                    )
                before = _snapshot(row)
                resolved = _resolve_values(merged)
                self._validate_target_equipment(
                    session,
                    resolved.get("target_equipment_key"),
                    organization_id=organization_id,
                    reject_active_controller_binding=_is_supported_controller_intent(resolved),
                )
                for key, value in resolved.items():
                    setattr(row, key, value)
                row.version += 1
                row.updated_by = actor_subject
                row.updated_at = datetime.now(UTC)
                session.flush()
                self._security_repository.append_audit_event(
                    replace(
                        audit_event,
                        entity_id=row.id,
                        before_snapshot=before,
                        after_snapshot=_snapshot(row),
                    ),
                    session=session,
                )
            session.expunge(row)
            return row

    def cancel_session(
        self,
        session_id: str,
        *,
        organization_id: str,
        expected_version: int,
        actor_subject: str,
        audit_event: AuditEventInput,
    ) -> EquipmentCommissioningSession:
        with Session(self._engine, expire_on_commit=False) as session:
            with session.begin():
                row = self._locked_row(session, session_id, organization_id=organization_id)
                self._check_version(row, expected_version)
                if row.lifecycle == "cancelled":
                    return row
                if row.lifecycle in {"pending_activation", "active"}:
                    raise CommissioningLifecycleConflictError(
                        "active commissioning workflow cannot be cancelled; use controlled rollback/deactivation"
                    )
                before = _snapshot(row)
                now = datetime.now(UTC)
                row.lifecycle = "cancelled"
                row.version += 1
                row.updated_by = actor_subject
                row.updated_at = now
                row.cancelled_at = now
                session.flush()
                self._security_repository.append_audit_event(
                    replace(
                        audit_event,
                        entity_id=row.id,
                        before_snapshot=before,
                        after_snapshot=_snapshot(row),
                    ),
                    session=session,
                )
            session.expunge(row)
            return row

    def follow_section_address(
        self,
        session_id: str,
        *,
        organization_id: str,
        expected_version: int,
        previous_address: int,
        new_address: int,
        agent_registry: dict[str, Any],
        actor_subject: str,
        audit_event: AuditEventInput,
    ) -> EquipmentCommissioningSession:
        """Move the address of an active section instrument after the Device Agent moved it (#2261).

        The Device Agent is the authority: the session follows only when the agent's registry
        already holds the instrument, under the identity it reported at activation, at the new
        address. Identity, bindings and history do not change. The same call with the addresses
        swapped follows the agent's rollback.
        """
        with Session(self._engine, expire_on_commit=False) as session:
            with session.begin():
                row = self._locked_row(session, session_id, organization_id=organization_id)
                if row.lifecycle != "active" or section_probe_count(row.profile_id) is None:
                    raise CommissioningLifecycleConflictError(
                        "Only an active section-addressed instrument can follow an address move"
                    )
                if row.unit_id == new_address:
                    return row  # the move was already followed; a repeated request changes nothing
                self._check_version(row, expected_version)
                if row.unit_id != previous_address:
                    raise CommissioningLifecycleConflictError("The instrument address changed since the request")
                attempt = session.scalar(
                    select(EquipmentCommissioningActivationAttempt)
                    .where(
                        EquipmentCommissioningActivationAttempt.organization_id == organization_id,
                        EquipmentCommissioningActivationAttempt.session_id == row.id,
                        EquipmentCommissioningActivationAttempt.state == "active",
                    )
                    .order_by(
                        EquipmentCommissioningActivationAttempt.completed_at.desc(),
                        EquipmentCommissioningActivationAttempt.id.desc(),
                    )
                    .limit(1)
                )
                evidence = attempt.evidence if attempt is not None and isinstance(attempt.evidence, dict) else {}
                activation = evidence.get("activation") if isinstance(evidence.get("activation"), dict) else {}
                device_id = activation.get("device_id")
                devices = agent_registry.get("devices") if isinstance(agent_registry, dict) else None
                device = next(
                    (item for item in devices or [] if isinstance(item, dict) and item.get("device_id") == device_id),
                    None,
                )
                if (
                    not isinstance(device_id, str)
                    or device is None
                    or device.get("bus_id") != row.bus_id
                    or device.get("unit_id") != new_address
                ):
                    raise CommissioningLifecycleConflictError(
                        "The Device Agent has not moved this instrument to the requested address"
                    )
                requested = set(profile_unit_ids(row.profile_id, new_address))
                peers = session.scalars(
                    select(EquipmentCommissioningSession).where(
                        EquipmentCommissioningSession.organization_id == organization_id,
                        EquipmentCommissioningSession.id != row.id,
                        EquipmentCommissioningSession.node_id == row.node_id,
                        EquipmentCommissioningSession.bus_id == row.bus_id,
                        EquipmentCommissioningSession.lifecycle == "active",
                    )
                ).all()
                if any(
                    peer.unit_id is not None
                    and requested.intersection(profile_unit_ids(peer.profile_id, peer.unit_id))
                    for peer in peers
                ):
                    raise CommissioningLifecycleConflictError(
                        "Another instrument owns part of the new Modbus address range"
                    )
                before = _snapshot(row)
                row.unit_id = new_address
                row.version += 1
                row.updated_by = actor_subject
                row.updated_at = datetime.now(UTC)
                session.flush()
                self._security_repository.append_audit_event(
                    replace(audit_event, entity_id=row.id, before_snapshot=before, after_snapshot=_snapshot(row)),
                    session=session,
                )
            session.expunge(row)
            return row

    @staticmethod
    def _validate_target_equipment(
        session: Session,
        target_equipment_key: object,
        *,
        organization_id: str,
        reject_active_controller_binding: bool,
    ) -> None:
        if target_equipment_key is None or target_equipment_key == "":
            return
        exists = session.scalar(
            select(RefrigerationEquipmentRecord.id).where(
                RefrigerationEquipmentRecord.id == str(target_equipment_key),
                RefrigerationEquipmentRecord.organization_id == organization_id,
                RefrigerationEquipmentRecord.deleted_at.is_(None),
                RefrigerationEquipmentRecord.lifecycle_status != "retired",
            )
        )
        if exists is None:
            raise CommissioningEquipmentReferenceError(
                "Target equipment is unavailable in the active organization"
            )
        if reject_active_controller_binding:
            active_binding = session.scalar(
                select(RefrigerationControllerBinding.id).where(
                    RefrigerationControllerBinding.organization_id == organization_id,
                    RefrigerationControllerBinding.equipment_id == str(target_equipment_key),
                    RefrigerationControllerBinding.unbound_at.is_(None),
                )
            )
            if active_binding is not None:
                raise CommissioningEquipmentReferenceError(
                    "Target equipment already has an active controller binding"
                )

    @staticmethod
    def _apply_active_telemetry_identity(
        session: Session,
        rows: list[EquipmentCommissioningSession],
        *,
        organization_id: str,
    ) -> None:
        """Attach the identity the Device Agent reported for the active instrument.

        The address alone no longer names an instrument: a Dixell moved to another address keeps
        its identity and a new controller at the vacated address gets another one (#2261).
        """
        active = [row for row in rows if row.lifecycle == "active"]
        for row in rows:
            row.telemetry_equipment_id = None  # type: ignore[attr-defined]
        if not active:
            return
        attempts = session.scalars(
            select(EquipmentCommissioningActivationAttempt)
            .where(
                EquipmentCommissioningActivationAttempt.organization_id == organization_id,
                EquipmentCommissioningActivationAttempt.session_id.in_([row.id for row in active]),
                EquipmentCommissioningActivationAttempt.state == "active",
            )
            .order_by(
                EquipmentCommissioningActivationAttempt.completed_at.desc(),
                EquipmentCommissioningActivationAttempt.id.desc(),
            )
        )
        identities: dict[str, str] = {}
        for attempt in attempts:
            evidence = attempt.evidence if isinstance(attempt.evidence, dict) else {}
            activation = evidence.get("activation")
            identity = activation.get("telemetry_equipment_id") if isinstance(activation, dict) else None
            if isinstance(identity, str) and identity and attempt.session_id not in identities:
                identities[attempt.session_id] = identity
        for row in active:
            row.telemetry_equipment_id = identities.get(row.id)  # type: ignore[attr-defined]

    @staticmethod
    def _apply_current_target_availability(
        session: Session,
        rows: list[EquipmentCommissioningSession],
        *,
        organization_id: str,
    ) -> None:
        ready_targets = {
            row.target_equipment_key
            for row in rows
            if row.lifecycle == "ready_for_preflight" and row.target_equipment_key
        }
        if not ready_targets:
            return
        available_targets = set(
            session.scalars(
                select(RefrigerationEquipmentRecord.id).where(
                    RefrigerationEquipmentRecord.id.in_(ready_targets),
                    RefrigerationEquipmentRecord.organization_id == organization_id,
                    RefrigerationEquipmentRecord.deleted_at.is_(None),
                    RefrigerationEquipmentRecord.lifecycle_status != "retired",
                )
            )
        )
        ready_controller_targets = {
            row.target_equipment_key
            for row in rows
            if row.lifecycle == "ready_for_preflight"
            and row.target_equipment_key
            and _is_supported_controller_intent(_editable_values(row))
        }
        bound_targets = (
            set(
                session.scalars(
                    select(RefrigerationControllerBinding.equipment_id).where(
                        RefrigerationControllerBinding.organization_id == organization_id,
                        RefrigerationControllerBinding.equipment_id.in_(ready_controller_targets),
                        RefrigerationControllerBinding.unbound_at.is_(None),
                    )
                )
            )
            if ready_controller_targets
            else set()
        )
        for row in rows:
            if row.lifecycle == "ready_for_preflight" and row.target_equipment_key and (
                row.target_equipment_key not in available_targets
                or row.target_equipment_key in bound_targets
            ):
                row.lifecycle = "blocked"
                row.blocked_reason = (
                    "Target equipment already has an active controller binding"
                    if row.target_equipment_key in bound_targets
                    else "Target equipment is unavailable in the active organization"
                )

    @staticmethod
    def _replay(row: EquipmentCommissioningSession, fingerprint: str) -> CommissioningCreateResult:
        if row.create_fingerprint_sha256 != fingerprint:
            raise CommissioningIdempotencyConflictError(
                "Idempotency-Key was already used for a different commissioning draft"
            )
        return CommissioningCreateResult(session=row, replayed=True)

    @staticmethod
    def _check_version(row: EquipmentCommissioningSession, expected_version: int) -> None:
        if row.version != expected_version:
            raise CommissioningVersionConflictError(
                expected_version=expected_version,
                actual_version=row.version,
            )

    @staticmethod
    def _row(
        session: Session,
        session_id: str,
        *,
        organization_id: str,
    ) -> EquipmentCommissioningSession:
        row = session.scalar(
            select(EquipmentCommissioningSession).where(
                EquipmentCommissioningSession.id == session_id,
                EquipmentCommissioningSession.organization_id == organization_id,
            )
        )
        if row is None:
            raise CommissioningNotFoundError(session_id)
        return row

    @classmethod
    def _locked_row(
        cls,
        session: Session,
        session_id: str,
        *,
        organization_id: str,
    ) -> EquipmentCommissioningSession:
        row = session.scalar(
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


def _resolve_values(values: dict[str, Any]) -> dict[str, Any]:
    device_class = str(values["device_class"]).strip()
    manufacturer = str(values["manufacturer"]).strip()
    model = str(values["model"]).strip()
    requested_profile_id = values.get("profile_id")
    profile = resolve_supported_profile(
        profile_id=requested_profile_id,
        manufacturer=manufacturer,
        model=model,
    )
    resolved = {
        "device_class": device_class,
        "manufacturer": manufacturer,
        "model": model,
        "display_name": values.get("display_name"),
        "profile_id": profile.id if profile is not None else requested_profile_id,
        "profile_version": profile.version if profile is not None else None,
        "transport_kind": profile.transport_kind if profile is not None else None,
        "node_id": values.get("node_id"),
        "bus_id": values.get("bus_id"),
        "stable_transport_identifier": values.get("stable_transport_identifier"),
        "unit_id": values.get("unit_id"),
        "ip_address": values.get("ip_address"),
        "target_equipment_key": values.get("target_equipment_key"),
        "blocked_reason": None,
        "unsupported_reason": None,
    }
    if profile is None:
        resolved["lifecycle"] = "unsupported"
        resolved["unsupported_reason"] = "Unsupported / Profile required"
        return resolved
    if not profile_matches_identity(
        profile,
        device_class=device_class,
        manufacturer=manufacturer,
        model=model,
    ):
        resolved["lifecycle"] = "blocked"
        resolved["blocked_reason"] = "Selected profile does not match device identity"
        return resolved
    if profile.transport_kind == "modbus_rtu":
        stable_identifier = resolved["stable_transport_identifier"]
        if stable_identifier and not _is_stable_serial_identifier(str(stable_identifier)):
            resolved["lifecycle"] = "blocked"
            resolved["blocked_reason"] = (
                "Stable serial device path must use /dev/serial/by-id/<device-id>"
            )
            return resolved
        required = (
            resolved["node_id"],
            resolved["bus_id"],
            resolved["stable_transport_identifier"],
            resolved["unit_id"],
            resolved["target_equipment_key"] or resolved["display_name"],
        )
        resolved["lifecycle"] = "ready_for_preflight" if all(item is not None and item != "" for item in required) else "draft"
        return resolved
    resolved["lifecycle"] = "draft"
    return resolved


def _is_stable_serial_identifier(value: str) -> bool:
    prefix = "/dev/serial/by-id/"
    identifier = value.strip()
    device_id = identifier.removeprefix(prefix)
    return (
        identifier.startswith(prefix)
        and bool(device_id)
        and device_id not in {".", ".."}
        and "/" not in device_id
        and not any(character.isspace() for character in device_id)
    )


def _is_supported_controller_intent(values: dict[str, Any]) -> bool:
    profile_id = values.get("profile_id")
    profile = supported_profile(str(profile_id)) if profile_id else None
    return profile is not None and profile.device_class == "temperature-controller"


def _editable_values(row: EquipmentCommissioningSession) -> dict[str, Any]:
    return {
        "device_class": row.device_class,
        "manufacturer": row.manufacturer,
        "model": row.model,
        "display_name": row.display_name,
        "profile_id": row.profile_id,
        "node_id": row.node_id,
        "bus_id": row.bus_id,
        "stable_transport_identifier": row.stable_transport_identifier,
        "unit_id": row.unit_id,
        "ip_address": row.ip_address,
        "target_equipment_key": row.target_equipment_key,
    }


def _snapshot(row: EquipmentCommissioningSession) -> dict[str, Any]:
    return {
        "id": row.id,
        "organization_id": row.organization_id,
        "lifecycle": row.lifecycle,
        "device_class": row.device_class,
        "manufacturer": row.manufacturer,
        "model": row.model,
        "display_name": row.display_name,
        "profile_id": row.profile_id,
        "profile_version": row.profile_version,
        "transport_kind": row.transport_kind,
        "node_id": row.node_id,
        "bus_id": row.bus_id,
        "stable_transport_identifier": row.stable_transport_identifier,
        "unit_id": row.unit_id,
        "ip_address": row.ip_address,
        "target_equipment_key": row.target_equipment_key,
        "blocked_reason": row.blocked_reason,
        "unsupported_reason": row.unsupported_reason,
        "version": row.version,
        "cancelled_at": row.cancelled_at.isoformat() if row.cancelled_at else None,
    }


def _normalize_idempotency_key(value: str) -> str:
    normalized = value.strip()
    if not normalized or len(normalized) > 128:
        raise CommissioningLifecycleConflictError("Idempotency-Key must be 1..128 characters")
    return normalized


def _fingerprint(values: dict[str, Any]) -> str:
    # Omit absent names to preserve pre-upgrade idempotency fingerprints.
    values = {key: value for key, value in values.items() if key != "display_name" or value is not None}
    encoded = json.dumps(values, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
    return hashlib.sha256(encoded).hexdigest()
