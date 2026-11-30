"""Server-authoritative event times (#1930, ISO/IEC 17025 7.5/7.11).

A client-supplied ``occurred_at`` used to become a session's ``started_at``/``completed_at``, a binding's activation
and release, a stage entry and a report's approval time. Those times select which measurements belong to a session,
so a backdated or future-dated command could move data in or out of a test record. The server clock is now the
recorded time. The client time is only checked: a command whose clock differs from the server by more than
``MAX_CLIENT_CLOCK_SKEW`` is rejected, because such a client (or a replayed command) cannot be trusted to describe
when the operator acted.
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from collections.abc import Callable
from typing import TypeVar

from fastapi import HTTPException, status
from pydantic import BaseModel

from app.sessions.time_utils import as_utc

MAX_CLIENT_CLOCK_SKEW = timedelta(minutes=5)

CommandT = TypeVar("CommandT", bound=BaseModel)


def _server_now(client_occurred_at: datetime | None) -> datetime:
    """The laboratory server clock. Tests that replay historical timelines over HTTP replace this hook."""
    del client_occurred_at
    return datetime.now(UTC)


def server_event_time(
    client_occurred_at: datetime | None,
    *,
    now: datetime | None = None,
    max_skew: timedelta = MAX_CLIENT_CLOCK_SKEW,
    is_replay: Callable[[], bool] | None = None,
) -> datetime:
    """Return the server time for an event; reject a client clock outside ``max_skew``.

    A retry of a command that was already committed (its response was lost) keeps its original time, so the skew
    limit applies only to new writes: ``is_replay`` is asked before refusing, and a replay is let through to the
    repository, which returns the stored result.
    """
    recorded_at = as_utc(now) if now is not None else as_utc(_server_now(client_occurred_at))
    if client_occurred_at is not None:
        skew = as_utc(client_occurred_at) - recorded_at
        if abs(skew) > max_skew and not (is_replay is not None and is_replay()):
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail={
                    "code": "client_clock_skew",
                    "message": (
                        "the device clock differs from the laboratory server by "
                        f"{int(abs(skew).total_seconds())} s (limit "
                        f"{int(max_skew.total_seconds())} s); correct the clock and retry"
                    ),
                    "client_occurred_at": as_utc(client_occurred_at).isoformat(),
                    "server_time": recorded_at.isoformat(),
                },
            )
    return recorded_at


def with_server_time(
    command: CommandT,
    *,
    now: datetime | None = None,
    is_replay: Callable[[], bool] | None = None,
) -> CommandT:
    """Copy a command with ``occurred_at`` replaced by the server time (the client value is skew-checked).

    The client value is kept as ``client_occurred_at`` when the command model declares that field.
    """
    fields = type(command).model_fields
    if "occurred_at" not in fields:
        return command
    client = getattr(command, "occurred_at", None)
    update: dict[str, object] = {
        "occurred_at": server_event_time(client, now=now, is_replay=is_replay)
    }
    if "client_occurred_at" in fields:
        update["client_occurred_at"] = client
    return command.model_copy(update=update)
