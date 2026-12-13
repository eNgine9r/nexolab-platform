import type {
  HistoryAggregateRawRow,
  HistoryAggregateSeries,
  HistoryIntervalStatisticsWire,
  HistorySeriesKey,
} from "@/lib/telemetry/history-aggregate";
import type { TelemetrySample } from "@/lib/telemetry/types";

/**
 * A backend older than the aggregated history API (#1811/#1813, e.g. the deployed `75ceb465`) answers
 * `GET /api/v1/telemetry/history/aggregate` with 404. The assistant's statistics then come from the raw history of the
 * same series, with the server's own reference algorithm (`interval_statistics` in
 * `services/telemetry-service/app/history_aggregate.py`), so the answer is the same number either way.
 */
export const RECENT_VALID_SAMPLES = 6;
export const MINIMUM_SOURCE_GAP_MS = 30_000;
export const SOURCE_GAP_MULTIPLIER = 3;

function isValid(quality: string, value: number | null): value is number {
  return quality === "valid" && typeof value === "number" && Number.isFinite(value);
}

/** Port of the server's `interval_statistics` over (captured_ms, value, quality) rows. */
export function intervalStatistics(rows: readonly HistoryAggregateRawRow[]): HistoryIntervalStatisticsWire {
  const valid = new Map<number, number>();
  const invalid = new Set<number>();
  for (const [capturedMs, value, quality] of rows) {
    if (isValid(quality, value)) {
      if (!valid.has(capturedMs)) valid.set(capturedMs, value);
    } else {
      invalid.add(capturedMs);
    }
  }
  const stamps = [...valid.keys()].sort((a, b) => a - b);
  const spacings = stamps
    .slice(1)
    .map((stamp, index) => stamp - stamps[index])
    .filter((delta) => delta > 0)
    .sort((a, b) => a - b);
  let median: number | null = null;
  if (spacings.length >= 2) {
    const middle = Math.floor(spacings.length / 2);
    median = spacings.length % 2 === 0 ? (spacings[middle - 1] + spacings[middle]) / 2 : spacings[middle];
  }
  const tolerance =
    median === null ? MINIMUM_SOURCE_GAP_MS : Math.max(MINIMUM_SOURCE_GAP_MS, median * SOURCE_GAP_MULTIPLIER);
  const gaps = spacings.filter((delta) => delta > tolerance);
  // #2423 review: no spread into Math.min/max: a series of 100 000 readings exceeds the argument limit
  let minimum: number | null = null;
  let maximum: number | null = null;
  let validSum = 0;
  for (const value of valid.values()) {
    if (minimum === null || value < minimum) minimum = value;
    if (maximum === null || value > maximum) maximum = value;
    validSum += value;
  }
  const longestGap = gaps.length ? gaps[gaps.length - 1] : 0; // the spacings are sorted
  return {
    valid_count: stamps.length,
    invalid_count: invalid.size,
    minimum,
    maximum,
    valid_sum: validSum,
    first_valid_ms: stamps.length ? stamps[0] : null,
    last_valid_ms: stamps.length ? stamps[stamps.length - 1] : null,
    median_spacing_ms: median,
    gap_count: gaps.length,
    gap_total_ms: gaps.reduce((sum, gap) => sum + gap, 0),
    gap_longest_ms: longestGap,
    recent_valid_ms: stamps.slice(-RECENT_VALID_SAMPLES),
  };
}

const TIMESTAMP = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d+))?(Z|[+-]\d{2}:\d{2})$/i;

/**
 * #2423 review: a timestamp in exact microseconds since the epoch (PostgreSQL keeps microseconds; `Date.parse` drops
 * them), or NaN.
 */
export function epochMicroseconds(value: string): number {
  const match = TIMESTAMP.exec(value);
  if (!match) return Number.NaN;
  const seconds = Date.parse(`${match[1]}${match[3].toUpperCase() === "Z" ? "Z" : match[3]}`);
  if (!Number.isFinite(seconds)) return Number.NaN;
  const fraction = Number((match[2] ?? "").slice(0, 6).padEnd(6, "0"));
  return seconds * 1000 + fraction;
}

/** The server's `epoch_ms`: milliseconds rounded half up from exact microseconds. */
export function epochMsHalfUp(microseconds: number): number {
  return Math.floor((microseconds + 500) / 1000);
}

/**
 * The raw readings of one series as the server's raw-mode series: rows in captured order and their statistics.
 * #2423 review: the period is the aggregate API's, `from <= captured_at <= to` (the raw history API excludes `to`, so the
 * caller reads one millisecond past it), and readings are ordered and rounded as the server does (exact time, then
 * event id; milliseconds half up), so the first reading of a millisecond is the server's.
 */
export function rawStatisticsSeries(
  key: HistorySeriesKey,
  samples: readonly TelemetrySample[],
  period?: { fromMs: number; toMs: number },
): HistoryAggregateSeries {
  const own = samples
    .filter(
      (sample) =>
        sample.node_id === key.node_id &&
        sample.equipment_id === key.equipment_id &&
        sample.channel_id === key.channel_id &&
        sample.metric === key.metric,
    )
    .map((sample) => ({ sample, micros: epochMicroseconds(sample.captured_at) }))
    .filter(
      ({ micros }) =>
        Number.isFinite(micros) &&
        (!period || (micros >= period.fromMs * 1000 && micros <= period.toMs * 1000)),
    )
    .sort(
      (a, b) =>
        a.micros - b.micros ||
        (a.sample.event_id < b.sample.event_id ? -1 : a.sample.event_id > b.sample.event_id ? 1 : 0),
    )
    .map(({ sample, micros }) => ({ sample, ms: epochMsHalfUp(micros) }));
  const raw: HistoryAggregateRawRow[] = own.map(({ sample, ms }) => [
    ms,
    typeof sample.value === "number" && Number.isFinite(sample.value) ? sample.value : null,
    sample.quality,
    typeof sample.alarm === "string" ? sample.alarm : null,
    sample.event_id,
  ]);
  const statistics = intervalStatistics(raw);
  return {
    ...key,
    unit: own.length ? own[own.length - 1].sample.unit : null,
    mode: "raw",
    count: raw.length,
    validCount: raw.filter(([, value, quality]) => isValid(quality, value)).length,
    raw,
    buckets: [],
    statistics,
  };
}
