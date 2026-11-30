from __future__ import annotations

import os
import sys
from pathlib import Path

import pytest

SERVICE_ROOT = Path(__file__).resolve().parents[1]
if str(SERVICE_ROOT) not in sys.path:
    sys.path.insert(0, str(SERVICE_ROOT))

os.environ.setdefault("DATABASE_URL", "sqlite:///:memory:")
os.environ.setdefault("MQTT_ENABLED", "false")
os.environ.setdefault("AUTO_CREATE_SCHEMA", "true")


@pytest.fixture(autouse=True)
def _historical_event_clock(request: pytest.FixtureRequest, monkeypatch: pytest.MonkeyPatch) -> None:
    """#1930: the server clock is the recorded event time. Timeline tests replay fixed historical commands over
    HTTP, so by default the server clock is simulated at the submitted time. Tests marked ``real_event_clock``
    exercise the real server clock and the skew rejection."""
    if request.node.get_closest_marker("real_event_clock") is not None:
        return
    from datetime import UTC, datetime

    from app.sessions import event_time
    from app.sessions.time_utils import as_utc

    monkeypatch.setattr(
        event_time,
        "_server_now",
        lambda client: as_utc(client) if client is not None else datetime.now(UTC),
    )
