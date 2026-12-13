"""One statistics definition for the session screen and the report protocol (#1934, ISO/IEC 17025 7.8).

The protocol used to average every attributed sample (also invalid ones and those taken while the session was
paused) while the screen skipped invalid samples, so both showed different numbers for the same test. Both now use
this module:

- a sample counts only when its quality is ``valid`` and its value is a finite number; others are counted as invalid;
- samples captured while the session was paused are excluded and counted separately;
- minimum, maximum, mean and the sample standard deviation (n − 1) use the counted samples;
- a gap is an interval between consecutive counted samples longer than ``GAP_FACTOR`` × the channel's median
  interval (at least ``MIN_GAP_SECONDS``); intervals that contain a pause are not gaps;
- time in range holds each counted sample until the next one, at most one median interval, never across a pause, and
  compares it with the newest limit version that applies to the sample (its binding, or a session-wide limit for the
  same metric and unit) and was effective at the sample time;
- every statistic is computed for the whole session and for each stage.
"""

from __future__ import annotations

import math
from bisect import bisect_right
from collections import defaultdict
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass
from datetime import datetime, timedelta
from decimal import Decimal, InvalidOperation
from statistics import median
from typing import Any

from app.sessions.time_utils import as_utc

STATISTICS_VERSION = "nexolab.session-statistics.v1"
GAP_FACTOR = 3
MIN_GAP_SECONDS = 30.0
VALID_QUALITY = "valid"


@dataclass(frozen=True, slots=True)
class StatisticsSample:
    captured_at: datetime
    equipment_id: str
    channel_id: str
    metric: str
    unit: str
    value: Any
    quality: str
    stage_id: str | None = None
    binding_id: str | None = None


@dataclass(frozen=True, slots=True)
class StatisticsLimit:
    metric: str
    unit: str
    version: int
    effective_at: datetime
    lower: Decimal | None
    upper: Decimal | None
    binding_id: str | None = None


@dataclass(frozen=True, slots=True)
class PauseInterval:
    start: datetime
    end: datetime | None  # None: still paused at the end of the data

    def contains(self, at: datetime) -> bool:
        return self.start <= at and (self.end is None or at < self.end)

    def overlaps(self, start: datetime, end: datetime) -> bool:
        return self.start < end and (self.end is None or start < self.end)


@dataclass(frozen=True, slots=True)
class ChannelStatistics:
    equipment_id: str
    channel_id: str
    metric: str
    unit: str
    stage_id: str | None  # None: the whole session
    sample_count: int
    valid_count: int
    invalid_count: int
    paused_count: int
    minimum: Decimal | None
    maximum: Decimal | None
    mean: Decimal | None
    stddev: Decimal | None
    first_captured_at: datetime | None
    last_captured_at: datetime | None
    median_interval_seconds: float | None
    gap_count: int
    longest_gap_seconds: float | None
    limited_seconds: float
    in_range_seconds: float
    out_of_range_count: int
    # samples compared with a limit (0: no limits apply); the time share needs at least two samples
    limited_count: int = 0
    # the limit versions that were applied to the counted samples, in the order they became effective
    applied_limits: tuple[StatisticsLimit, ...] = ()

    @property
    def time_in_range_ratio(self) -> float | None:
        if self.limited_seconds <= 0:
            return None
        return self.in_range_seconds / self.limited_seconds

    def as_payload(self) -> dict[str, Any]:
        return {
            "equipment_id": self.equipment_id,
            "channel_id": self.channel_id,
            "metric": self.metric,
            "unit": self.unit,
            "stage_id": self.stage_id,
            "sample_count": self.sample_count,
            "valid_count": self.valid_count,
            "invalid_count": self.invalid_count,
            "paused_count": self.paused_count,
            "minimum": _number(self.minimum),
            "maximum": _number(self.maximum),
            "mean": _number(self.mean),
            "stddev": _number(self.stddev),
            "first_captured_at": self.first_captured_at,
            "last_captured_at": self.last_captured_at,
            "median_interval_seconds": self.median_interval_seconds,
            "gap_count": self.gap_count,
            "longest_gap_seconds": self.longest_gap_seconds,
            "limited_seconds": self.limited_seconds,
            "in_range_seconds": self.in_range_seconds,
            "time_in_range_ratio": self.time_in_range_ratio,
            "out_of_range_count": self.out_of_range_count,
            "limited_count": self.limited_count,
        }


def pause_intervals(events: Iterable[Mapping[str, Any]]) -> list[PauseInterval]:
    """Pause intervals from session events (``next_state`` paused → the next event that leaves it)."""
    ordered = sorted(
        (
            (as_utc(_datetime(event["occurred_at"])), event.get("next_state"))
            for event in events
            if event.get("occurred_at") is not None
        ),
        key=lambda item: item[0],
    )
    intervals: list[PauseInterval] = []
    paused_since: datetime | None = None
    for occurred_at, next_state in ordered:
        if next_state == "paused":
            if paused_since is None:
                paused_since = occurred_at
        elif paused_since is not None:
            intervals.append(PauseInterval(paused_since, occurred_at))
            paused_since = None
    if paused_since is not None:
        intervals.append(PauseInterval(paused_since, None))
    return intervals


def compute_session_statistics(
    samples: Iterable[StatisticsSample],
    *,
    pauses: Sequence[PauseInterval] = (),
    limits: Sequence[StatisticsLimit] = (),
) -> list[ChannelStatistics]:
    """Whole-session rows (``stage_id`` None) first, then per-stage rows, each sorted by channel."""
    whole: dict[tuple[str, str, str, str], list[StatisticsSample]] = defaultdict(list)
    staged: dict[tuple[str, str, str, str, str], list[StatisticsSample]] = defaultdict(list)
    for sample in samples:
        key = (sample.equipment_id, sample.channel_id, sample.metric, sample.unit)
        whole[key].append(sample)
        if sample.stage_id:
            staged[(*key, sample.stage_id)].append(sample)
    resolver = _LimitResolver(limits)
    rows = [_channel_statistics(key, None, group, pauses, resolver) for key, group in sorted(whole.items())]
    rows.extend(
        _channel_statistics(key[:4], key[4], group, pauses, resolver)
        for key, group in sorted(staged.items())
    )
    return rows


def sample_from_mapping(row: Mapping[str, Any]) -> StatisticsSample:
    """A sample from an attributed telemetry row (database mapping or report ``telemetry.csv`` row)."""
    return StatisticsSample(
        captured_at=as_utc(_datetime(row["captured_at"])),
        equipment_id=str(row.get("equipment_id") or ""),
        channel_id=str(row.get("channel_id") or ""),
        metric=str(row.get("metric") or ""),
        unit=str(row.get("unit") or ""),
        value=row.get("value"),
        quality=str(row.get("quality") or ""),
        stage_id=(str(row["stage_id"]) if row.get("stage_id") else None),
        binding_id=(str(row["binding_id"]) if row.get("binding_id") else None),
    )


def limits_from_payloads(payloads: Iterable[Mapping[str, Any]]) -> list[StatisticsLimit]:
    """Limits from session limit rows (database mapping or the report source snapshot)."""
    limits: list[StatisticsLimit] = []
    for payload in payloads:
        effective_at = payload.get("effective_at")
        if effective_at is None:
            continue
        limits.append(
            StatisticsLimit(
                metric=str(payload.get("metric") or ""),
                unit=str(payload.get("unit") or ""),
                version=int(payload.get("version") or 0),
                effective_at=as_utc(_datetime(effective_at)),
                lower=numeric_value(payload.get("lower_limit")),
                upper=numeric_value(payload.get("upper_limit")),
                binding_id=(str(payload["binding_id"]) if payload.get("binding_id") else None),
            )
        )
    return limits


def numeric_value(value: Any) -> Decimal | None:
    if value is None or value == "":
        return None
    try:
        number = Decimal(str(value))
    except (InvalidOperation, ValueError):
        return None
    return number if number.is_finite() else None


class _LimitResolver:
    def __init__(self, limits: Sequence[StatisticsLimit]) -> None:
        self._by_key: dict[tuple[str | None, str, str], list[StatisticsLimit]] = defaultdict(list)
        for limit in limits:
            # an unbounded version is kept: it supersedes earlier bounds (the channel is then not limited)
            self._by_key[(limit.binding_id, limit.metric, limit.unit)].append(limit)
        for candidates in self._by_key.values():
            candidates.sort(key=lambda limit: (as_utc(limit.effective_at), limit.version))
        self._starts = {
            key: [as_utc(limit.effective_at) for limit in candidates]
            for key, candidates in self._by_key.items()
        }

    def resolve(self, sample: StatisticsSample, at: datetime) -> StatisticsLimit | None:
        # a limit of the sample's own binding wins over a session-wide limit for the same metric and unit
        for key in ((sample.binding_id, sample.metric, sample.unit), (None, sample.metric, sample.unit)):
            candidates = self._by_key.get(key)
            if not candidates:
                continue
            index = bisect_right(self._starts[key], at)
            if index:
                return candidates[index - 1]
        return None


def _channel_statistics(
    key: tuple[str, str, str, str],
    stage_id: str | None,
    group: list[StatisticsSample],
    pauses: Sequence[PauseInterval],
    resolver: _LimitResolver,
) -> ChannelStatistics:
    counted: list[tuple[datetime, Decimal, StatisticsSample]] = []
    invalid = paused = 0
    for sample in group:
        at = as_utc(sample.captured_at)
        if any(pause.contains(at) for pause in pauses):
            paused += 1
            continue
        value = numeric_value(sample.value)
        if sample.quality != VALID_QUALITY or value is None:
            invalid += 1
            continue
        counted.append((at, value, sample))
    counted.sort(key=lambda item: item[0])

    values = [value for _, value, _ in counted]
    mean = sum(values, Decimal(0)) / len(values) if values else None
    stddev: Decimal | None = None
    if mean is not None and len(values) >= 2:
        variance = sum(((value - mean) ** 2 for value in values), Decimal(0)) / (len(values) - 1)
        stddev = variance.sqrt()

    intervals: list[tuple[datetime, datetime]] = [
        (counted[index][0], counted[index + 1][0]) for index in range(len(counted) - 1)
    ]
    usable = [
        (end - start).total_seconds()
        for start, end in intervals
        if end > start and not any(pause.overlaps(start, end) for pause in pauses)
    ]
    median_interval = float(median(usable)) if usable else None
    gap_threshold = max(GAP_FACTOR * median_interval, MIN_GAP_SECONDS) if median_interval else None
    gaps = [seconds for seconds in usable if gap_threshold is not None and seconds > gap_threshold]

    limited = in_range = 0.0
    out_of_range = limited_count = 0
    applied: list[StatisticsLimit] = []
    for index, (at, value, sample) in enumerate(counted):
        limit = resolver.resolve(sample, at)
        if limit is None or (limit.lower is None and limit.upper is None):
            continue
        if limit not in applied:
            applied.append(limit)
        limited_count += 1
        inside = (limit.lower is None or value >= limit.lower) and (limit.upper is None or value <= limit.upper)
        if not inside:
            out_of_range += 1
        if median_interval is None:
            continue
        # a sample holds until the next counted sample, at most one median interval, and never into a pause
        # (also the last sample before a pause or the end of the data)
        hold = median_interval
        if index + 1 < len(counted):
            hold = min(hold, (counted[index + 1][0] - at).total_seconds())
        hold_end = at + timedelta(seconds=hold)
        pause_starts = [pause.start for pause in pauses if pause.overlaps(at, hold_end)]
        if pause_starts:
            hold = max(0.0, (min(pause_starts) - at).total_seconds())
        limited += hold
        if inside:
            in_range += hold

    return ChannelStatistics(
        equipment_id=key[0],
        channel_id=key[1],
        metric=key[2],
        unit=key[3],
        stage_id=stage_id,
        sample_count=len(group),
        valid_count=len(values),
        invalid_count=invalid,
        paused_count=paused,
        minimum=min(values) if values else None,
        maximum=max(values) if values else None,
        mean=mean,
        stddev=stddev,
        first_captured_at=counted[0][0] if counted else None,
        last_captured_at=counted[-1][0] if counted else None,
        median_interval_seconds=median_interval,
        gap_count=len(gaps),
        longest_gap_seconds=max(gaps) if gaps else None,
        limited_seconds=limited,
        in_range_seconds=in_range,
        out_of_range_count=out_of_range,
        limited_count=limited_count,
        applied_limits=tuple(applied),
    )


def _datetime(value: Any) -> datetime:
    if isinstance(value, datetime):
        return value
    return datetime.fromisoformat(str(value).replace("Z", "+00:00"))


def _number(value: Decimal | None) -> float | None:
    if value is None:
        return None
    number = float(value)
    return number if math.isfinite(number) else None
