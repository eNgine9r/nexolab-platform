from __future__ import annotations

from typing import Any
from uuid import uuid4

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.db import Database
from app.sessions.configuration_bindings import BindingRepositoryMixin
from app.sessions.configuration_limits import LimitRepositoryMixin
from app.sessions.configuration_support import ConfigurationSupportMixin
from app.sessions.domain import (
    SessionAction,
    SessionState,
    TransitionCommand,
    transition_session,
)
from app.sessions.models import (
    SessionChannelBinding,
    SessionEvent,
    TestSession,
)
from app.sessions.repository import (
    SessionConflictError,
    SessionRepository,
    TransitionResult,
)
from app.sessions.schemas import SessionTransitionRequest
from app.sessions.time_utils import as_utc


class ConfiguredSessionRepository(
    BindingRepositoryMixin,
    LimitRepositoryMixin,
    ConfigurationSupportMixin,
    SessionRepository,
):
    def __init__(self, database: Database) -> None:
        SessionRepository.__init__(self, database)

    def transition(
        self,
        session_id: str,
        action: SessionAction,
        request: SessionTransitionRequest,
        *,
        idempotency_key: str,
    ) -> TransitionResult:
        normalized_key = self._normalize_idempotency_key(idempotency_key)

        with Session(self._engine, expire_on_commit=False) as db_session:
            try:
                with db_session.begin():
                    record = self._locked_session(db_session, session_id)
                    existing = self._event_by_key(
                        db_session,
                        session_id,
                        normalized_key,
                    )
                    if existing is not None:
                        self._require_same_transition(existing, action)
                        db_session.expunge(existing)
                        db_session.expunge(record)
                        return TransitionResult(
                            session=record,
                            event=existing,
                            replayed=True,
                        )

                    command = TransitionCommand(
                        idempotency_key=normalized_key,
                        actor_id=request.actor_id,
                        occurred_at=request.occurred_at,
                        reason=request.reason,
                    )
                    transition = transition_session(
                        SessionState(record.state),
                        action,
                        command,
                    )
                    self._require_ordered_event_time(
                        db_session, session_id, request.occurred_at
                    )
                    event_payload: dict[str, Any] = {
                        "action": action.value,
                        **self._client_time_payload(request),
                    }

                    if action is SessionAction.START:
                        bindings = self._bindings_for_session(
                            db_session,
                            session_id,
                            include_released=False,
                        )
                        for binding in bindings:
                            if binding.activated_at is None:
                                binding.activated_at = request.occurred_at
                        db_session.flush()
                        snapshot = self._freeze_configuration(
                            db_session,
                            record,
                            actor_id=request.actor_id,
                            captured_at=request.occurred_at,
                            source="session_start",
                        )
                        event_payload.update(
                            {
                                "config_snapshot_id": snapshot.id,
                                "config_snapshot_version": snapshot.version,
                                "production_complete": snapshot.payload[
                                    "production_contract"
                                ]["complete"],
                            }
                        )
                    elif action in {SessionAction.COMPLETE, SessionAction.CANCEL}:
                        active_bindings = list(
                            db_session.scalars(
                                select(SessionChannelBinding).where(
                                    SessionChannelBinding.session_id == session_id,
                                    SessionChannelBinding.activated_at.is_not(None),
                                    SessionChannelBinding.released_at.is_(None),
                                )
                            )
                        )
                        for binding in active_bindings:
                            if (
                                binding.activated_at is not None
                                and as_utc(request.occurred_at)
                                < as_utc(binding.activated_at)
                            ):
                                raise SessionConflictError(
                                    "binding_release_time_invalid",
                                    "session completion cannot precede "
                                    "binding activation",
                                )
                            binding.released_at = request.occurred_at

                    event = SessionEvent(
                        id=str(uuid4()),
                        session_id=session_id,
                        event_type=transition.event_type,
                        previous_state=transition.previous_state.value,
                        next_state=transition.next_state.value,
                        actor_id=request.actor_id,
                        actor_source=request.actor_source,
                        reason=request.reason,
                        payload=event_payload,
                        idempotency_key=normalized_key,
                        occurred_at=request.occurred_at,
                        inserted_at=request.occurred_at,
                    )
                    record.state = transition.next_state.value
                    record.lock_version += 1
                    record.updated_at = request.occurred_at
                    self._apply_transition_timestamp(
                        record,
                        action=action,
                        occurred_at=request.occurred_at,
                    )
                    db_session.add(event)
                    db_session.add(
                        self._audit_for_event(event, entity_type="test_session")
                    )
                    db_session.flush()

                db_session.expunge(event)
                db_session.expunge(record)
                return TransitionResult(
                    session=record,
                    event=event,
                    replayed=False,
                )
            except IntegrityError as error:
                db_session.rollback()
                existing = self._event_by_key(
                    db_session,
                    session_id,
                    normalized_key,
                )
                record = db_session.scalar(
                    select(TestSession).where(
                        TestSession.id == session_id,
                        TestSession.organization_id == self._organization_id,
                    )
                )
                if existing is not None and record is not None:
                    self._require_same_transition(existing, action)
                    db_session.expunge(existing)
                    db_session.expunge(record)
                    return TransitionResult(
                        session=record,
                        event=existing,
                        replayed=True,
                    )
                code = (
                    "active_channel_lease_conflict"
                    if action is SessionAction.START
                    else "session_transition_conflict"
                )
                raise SessionConflictError(
                    code,
                    "session transition conflicted with another committed change",
                ) from error
