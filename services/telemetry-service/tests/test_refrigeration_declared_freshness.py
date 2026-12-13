from __future__ import annotations

from app.refrigeration.freshness import (
    DEFAULT_FRESHNESS_SECONDS,
    MAX_FRESHNESS_SECONDS,
    declared_freshness_seconds,
)


def test_declared_deadline_is_used_instead_of_a_fixed_30_seconds() -> None:
    # #1991: a 60 s poll declares 105 s; the reading stays current between two on-time polls
    assert declared_freshness_seconds(105.0) == 105.0
    assert declared_freshness_seconds(None) == DEFAULT_FRESHNESS_SECONDS
    assert declared_freshness_seconds(0.0) == DEFAULT_FRESHNESS_SECONDS
    assert declared_freshness_seconds(1e9) == MAX_FRESHNESS_SECONDS
