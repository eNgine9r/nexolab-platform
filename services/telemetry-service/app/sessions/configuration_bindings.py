from __future__ import annotations

from collections.abc import Callable
from uuid import uuid4

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.sessions.configuration_schemas import (
    ProductionBindingsCreate,
    SessionBindingCreate,
    SessionBindingRemove,
)
from app.sessions.configuration_support import (
    ACTIVE_STATES,
    BindingMutationResult,
    BindingRemovalResult,
    ProductionBindingsResult,
)
from app.sessions.models import SessionChannelBinding
from app.sessions.production_contract import (
    EXPECTED_PRODUCTION_SERIES_COUNT,
    PRODUCTION_CHANNEL_BY_IDENTITY,
    PRODUCTION_CHANNELS,
    ProductionChannel,
)
from app.sessions.repository import SessionConflictError
from app.sessions.time_utils import as_utc


class BindingRepositoryMixin:
    def add_binding(
        self,
        session_id: str,
        payload: SessionBindingCreate,
        *,
        idempotency_key: str,
        commissioned_options: Callable[[str], tuple[ProductionChannel, ...]] | None = None,
    ) -> BindingMutationResult:
        normalized_key = self._normalize_idempotency_key(idempotency_key)
        identity = (
            payload.node_id,
            payload.equipment_id,
            payload.channel_id,
            payload.metric,
        )
        # Re-read the authority before locking the session. A committed command can
        # be replayed after its instrument is removed, even with the agent offline.
        if commissioned_options is None:
            specification = PRODUCTION_CHANNEL_BY_IDENTITY.get(identity)
        elif self.has_committed_command(session_id, normalized_key):
            specification = None
        else:
            matches = [
                channel for channel in commissioned_options(self._organization_id)
                if channel.identity == identity
            ]
            specification = matches[0] if len(matches) == 1 else None

        with Session(self._engine, expire_on_commit=False) as db_session:
            try:
                with db_session.begin():
                    record = self._locked_session(db_session, session_id)
                    existing_event = self._event_by_key(
                        db_session,
                        session_id,
                        normalized_key,
                    )
                    if existing_event is not None:
                        if existing_event.event_type != "session_binding_added":
                            raise SessionConflictError(
                                "idempotency_key_reused",
                                "Idempotency-Key was used for another session command",
                            )
                        binding_id = str(existing_event.payload["binding_id"])
                        binding = db_session.get(SessionChannelBinding, binding_id)
                        if binding is None or binding.session_id != session_id:
                            raise SessionConflictError(
                                "binding_replay_conflict",
                                "idempotent binding result is no longer available",
                            )
                        if (
                            existing_event.payload.get("identity") != list(identity)
                            or existing_event.payload.get("analog_mode") != payload.analog_mode
                            or (payload.unit is not None and payload.unit != binding.unit)
                            or ("unit" in existing_event.payload
                                and existing_event.payload["unit"] != payload.unit)
                        ):
                            raise SessionConflictError(
                                "idempotency_key_reused",
                                "Idempotency-Key was used for another binding",
                            )
                        return self._detach_binding_result(
                            db_session,
                            binding,
                            existing_event,
                            existing_event.payload.get("config_snapshot_id"),
                            replayed=True,
                        )

                    if specification is None or (
                        commissioned_options is not None and record.node_id != specification.node_id
                    ):
                        raise SessionConflictError(
                            "unknown_production_channel",
                            "binding does not match the validated production channel contract",
                        )
                    if (
                        commissioned_options is not None or payload.unit is not None
                    ) and payload.unit != specification.unit:
                        raise SessionConflictError(
                            "binding_unit_mismatch",
                            f"channel {payload.channel_id!r} requires unit {specification.unit!r}",
                        )
                    if payload.analog_mode != specification.analog_mode:
                        raise SessionConflictError(
                            "binding_analog_mode_mismatch",
                            "The selected analog input range must match the current configuration",
                        )
                    metadata = (
                        specification.metadata
                        if commissioned_options is not None
                        else {**payload.binding_metadata, **specification.metadata}
                    )
                    state = self._assert_configuration_change_allowed(record, payload)
                    binding = db_session.scalar(
                        select(SessionChannelBinding)
                        .where(
                            SessionChannelBinding.session_id == session_id,
                            SessionChannelBinding.node_id == payload.node_id,
                            SessionChannelBinding.equipment_id == payload.equipment_id,
                            SessionChannelBinding.channel_id == payload.channel_id,
                            SessionChannelBinding.metric == payload.metric,
                        )
                        .with_for_update()
                    )
                    if binding is not None and binding.released_at is None:
                        raise SessionConflictError(
                            "duplicate_session_binding",
                            "the channel is already bound to this session",
                        )

                    previous_interval: dict[str, str | None] | None = None
                    if binding is None:
                        binding = SessionChannelBinding(
                            id=str(uuid4()),
                            session_id=session_id,
                            node_id=payload.node_id,
                            equipment_id=payload.equipment_id,
                            channel_id=payload.channel_id,
                            metric=payload.metric,
                            unit=specification.unit,
                            binding_metadata=metadata,
                            activated_at=(
                                payload.occurred_at
                                if state in ACTIVE_STATES
                                else None
                            ),
                            released_at=None,
                            created_at=payload.occurred_at,
                        )
                        db_session.add(binding)
                    else:
                        # #1937: a re-added channel reopens its row (its limits stay keyed to it); the closed
                        # interval is recorded in this event before it is reopened
                        # A released interval may reopen, but its unit is immutable.
                        # Reject cross-unit reuse before the evidence guard fires.
                        if binding.unit != specification.unit:
                            raise SessionConflictError(
                                "binding_historical_unit_mismatch",
                                "This input used a different unit in this session. "
                                "Start a new session for the new unit.",
                            )
                        previous_interval = _interval_payload(binding)
                        binding.binding_metadata = metadata
                        binding.activated_at = (
                            payload.occurred_at if state in ACTIVE_STATES else None
                        )
                        binding.released_at = None
                    db_session.flush()

                    snapshot = None
                    if state in ACTIVE_STATES:
                        snapshot = self._freeze_configuration(
                            db_session,
                            record,
                            actor_id=payload.actor_id,
                            captured_at=payload.occurred_at,
                            source="active_binding_change",
                        )

                    event = self._configuration_event(
                        record,
                        event_type="session_binding_added",
                        command=payload,
                        idempotency_key=normalized_key,
                        entity_type="session_channel_binding",
                        entity_id=binding.id,
                        payload={
                            "binding_id": binding.id,
                            "identity": list(identity),
                            "unit": payload.unit,
                            "analog_mode": payload.analog_mode,
                            "config_snapshot_id": snapshot.id if snapshot else None,
                            "previous_interval": previous_interval,
                        },
                    )
                    audit = self._audit_for_configuration_event(
                        event,
                        entity_type="session_channel_binding",
                        entity_id=binding.id,
                    )
                    db_session.add_all([event, audit])
                    record.lock_version += 1
                    record.updated_at = payload.occurred_at
                    db_session.flush()

                return self._detach_binding_result(
                    db_session,
                    binding,
                    event,
                    record.active_config_snapshot_id,
                    replayed=False,
                )
            except IntegrityError as error:
                db_session.rollback()
                raise SessionConflictError(
                    "active_channel_lease_conflict",
                    "the channel is already leased by another active session",
                ) from error

    def add_production_bindings(
        self,
        session_id: str,
        payload: ProductionBindingsCreate,
        *,
        idempotency_key: str,
    ) -> ProductionBindingsResult:
        normalized_key = self._normalize_idempotency_key(idempotency_key)

        with Session(self._engine, expire_on_commit=False) as db_session:
            try:
                with db_session.begin():
                    record = self._locked_session(db_session, session_id)
                    existing_event = self._event_by_key(
                        db_session,
                        session_id,
                        normalized_key,
                    )
                    if existing_event is not None:
                        if existing_event.event_type != "production_bindings_applied":
                            raise SessionConflictError(
                                "idempotency_key_reused",
                                "Idempotency-Key was used for another session command",
                            )
                        bindings = self._bindings_for_session(
                            db_session,
                            session_id,
                            include_released=False,
                        )
                        return self._detach_production_result(
                            db_session,
                            bindings,
                            existing_event,
                            existing_event.payload.get("config_snapshot_id"),
                            replayed=True,
                        )

                    state = self._assert_configuration_change_allowed(record, payload)
                    existing_by_identity = {
                        (
                            item.node_id,
                            item.equipment_id,
                            item.channel_id,
                            item.metric,
                        ): item
                        for item in self._bindings_for_session(
                            db_session,
                            session_id,
                            include_released=True,
                        )
                    }
                    added_ids: list[str] = []
                    reopened_intervals: dict[str, dict[str, str | None]] = {}
                    for specification in PRODUCTION_CHANNELS:
                        binding = existing_by_identity.get(specification.identity)
                        if binding is not None and binding.released_at is None:
                            continue
                        if binding is None:
                            binding = SessionChannelBinding(
                                id=str(uuid4()),
                                session_id=session_id,
                                node_id=specification.node_id,
                                equipment_id=specification.equipment_id,
                                channel_id=specification.channel_id,
                                metric=specification.metric,
                                unit=specification.unit,
                                binding_metadata={
                                    **payload.binding_metadata,
                                    **specification.metadata,
                                },
                                activated_at=(
                                    payload.occurred_at
                                    if state in ACTIVE_STATES
                                    else None
                                ),
                                released_at=None,
                                created_at=payload.occurred_at,
                            )
                            db_session.add(binding)
                        else:
                            reopened_intervals[binding.id] = _interval_payload(binding)
                            binding.unit = specification.unit
                            binding.binding_metadata = {
                                **payload.binding_metadata,
                                **specification.metadata,
                            }
                            binding.activated_at = (
                                payload.occurred_at
                                if state in ACTIVE_STATES
                                else None
                            )
                            binding.released_at = None
                        added_ids.append(binding.id)
                    db_session.flush()

                    snapshot = None
                    if state in ACTIVE_STATES:
                        snapshot = self._freeze_configuration(
                            db_session,
                            record,
                            actor_id=payload.actor_id,
                            captured_at=payload.occurred_at,
                            source="active_binding_change",
                        )

                    bindings = self._bindings_for_session(
                        db_session,
                        session_id,
                        include_released=False,
                    )
                    event = self._configuration_event(
                        record,
                        event_type="production_bindings_applied",
                        command=payload,
                        idempotency_key=normalized_key,
                        entity_type="test_session",
                        entity_id=session_id,
                        payload={
                            "added_binding_ids": added_ids,
                            "reopened_binding_intervals": reopened_intervals,
                            "binding_count": len(bindings),
                            "expected_series_count": (
                                EXPECTED_PRODUCTION_SERIES_COUNT
                            ),
                            "config_snapshot_id": snapshot.id if snapshot else None,
                        },
                    )
                    audit = self._audit_for_configuration_event(
                        event,
                        entity_type="test_session",
                        entity_id=session_id,
                    )
                    db_session.add_all([event, audit])
                    record.lock_version += 1
                    record.updated_at = payload.occurred_at
                    db_session.flush()

                return self._detach_production_result(
                    db_session,
                    bindings,
                    event,
                    record.active_config_snapshot_id,
                    replayed=False,
                )
            except IntegrityError as error:
                db_session.rollback()
                raise SessionConflictError(
                    "active_channel_lease_conflict",
                    "one or more production channels are leased "
                    "by another active session",
                ) from error

    def remove_binding(
        self,
        session_id: str,
        binding_id: str,
        payload: SessionBindingRemove,
        *,
        idempotency_key: str,
    ) -> BindingRemovalResult:
        normalized_key = self._normalize_idempotency_key(idempotency_key)

        with Session(self._engine, expire_on_commit=False) as db_session:
            with db_session.begin():
                record = self._locked_session(db_session, session_id)
                existing_event = self._event_by_key(
                    db_session,
                    session_id,
                    normalized_key,
                )
                if existing_event is not None:
                    if existing_event.event_type != "session_binding_removed":
                        raise SessionConflictError(
                            "idempotency_key_reused",
                            "Idempotency-Key was used for another session command",
                        )
                    replay_binding_id = str(existing_event.payload["binding_id"])
                    snapshot_id = existing_event.payload.get("config_snapshot_id")
                    db_session.expunge(existing_event)
                    db_session.expunge(record)
                    return BindingRemovalResult(
                        binding_id=replay_binding_id,
                        event=existing_event,
                        replayed=True,
                        active_config_snapshot_id=snapshot_id,
                    )

                state = self._assert_configuration_change_allowed(record, payload)
                binding = db_session.scalar(
                    select(SessionChannelBinding)
                    .where(
                        SessionChannelBinding.id == binding_id,
                        SessionChannelBinding.session_id == session_id,
                    )
                    .with_for_update()
                )
                if binding is None:
                    raise SessionConflictError(
                        "session_binding_not_found",
                        f"binding {binding_id!r} was not found in the session",
                    )
                if binding.released_at is not None:
                    raise SessionConflictError(
                        "session_binding_already_removed",
                        "binding has already been removed",
                    )

                if binding.activated_at is None:
                    binding.activated_at = payload.occurred_at
                elif as_utc(payload.occurred_at) < as_utc(binding.activated_at):
                    raise SessionConflictError(
                        "binding_release_time_invalid",
                        "binding removal cannot precede activation",
                    )
                binding.released_at = payload.occurred_at
                db_session.flush()

                snapshot = None
                if state in ACTIVE_STATES:
                    snapshot = self._freeze_configuration(
                        db_session,
                        record,
                        actor_id=payload.actor_id,
                        captured_at=payload.occurred_at,
                        source="active_binding_change",
                    )

                event = self._configuration_event(
                    record,
                    event_type="session_binding_removed",
                    command=payload,
                    idempotency_key=normalized_key,
                    entity_type="session_channel_binding",
                    entity_id=binding_id,
                    payload={
                        "binding_id": binding_id,
                        "config_snapshot_id": snapshot.id if snapshot else None,
                        # #1937: the closed interval, kept in the append-only event log
                        "interval": _interval_payload(binding),
                    },
                )
                audit = self._audit_for_configuration_event(
                    event,
                    entity_type="session_channel_binding",
                    entity_id=binding_id,
                )
                db_session.add_all([event, audit])
                record.lock_version += 1
                record.updated_at = payload.occurred_at
                db_session.flush()

            db_session.expunge(event)
            db_session.expunge(record)
            return BindingRemovalResult(
                binding_id=binding_id,
                event=event,
                replayed=False,
                active_config_snapshot_id=record.active_config_snapshot_id,
            )

    def bindings(
        self,
        session_id: str,
        *,
        include_released: bool,
    ) -> list[SessionChannelBinding]:
        with Session(self._engine, expire_on_commit=False) as db_session:
            self._require_session(db_session, session_id)
            items = self._bindings_for_session(
                db_session,
                session_id,
                include_released=include_released,
            )
            for item in items:
                db_session.expunge(item)
            return items


def _interval_payload(binding: SessionChannelBinding) -> dict[str, str | None]:
    """#1937: a binding interval as recorded in the append-only session event log."""
    return {
        "activated_at": as_utc(binding.activated_at).isoformat() if binding.activated_at else None,
        "released_at": as_utc(binding.released_at).isoformat() if binding.released_at else None,
    }
