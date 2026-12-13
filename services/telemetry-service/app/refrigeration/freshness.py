from __future__ import annotations

# #1991: a reading is current until the deadline its Device Agent declared for the real poll interval; without a
# declaration the conservative 30 s default applies. The upper bound mirrors the dashboard (1.5 x one hour).
DEFAULT_FRESHNESS_SECONDS = 30.0
MAX_FRESHNESS_SECONDS = 5400.0


def declared_freshness_seconds(stale_after_seconds: float | None) -> float:
    if stale_after_seconds is None or stale_after_seconds <= 0:
        return DEFAULT_FRESHNESS_SECONDS
    return min(float(stale_after_seconds), MAX_FRESHNESS_SECONDS)
