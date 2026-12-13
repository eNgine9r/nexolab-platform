import type { TimelineInterval } from "@/features/refrigeration/controller-timeline";
import type { TelemetrySample } from "@/lib/telemetry/types";

/** The controller's reported defrost state code (`refrigeration.control_state`), as the controller screen reads it. */
export const DEFROST_STATE_CODE = 3;
/** The newest valid observation must be at most this old at the end of the period to tell the state there. */
export const END_STATE_FRESHNESS_MS = 120_000;

/**
 * #2283 review: the state at the end of the period comes from the newest valid controller observation, and only when
 * it is close to the end; otherwise it is unknown. An old defrost reading is never presented as still running.
 */
export function defrostEndState(
  samples: readonly TelemetrySample[],
  endMs: number,
  freshnessMs: number = END_STATE_FRESHNESS_MS,
): "defrost" | "not_defrost" | "unknown" {
  let newest: { atMs: number; value: number } | null = null;
  for (const sample of samples) {
    const atMs = Date.parse(sample.captured_at);
    if (sample.quality !== "valid" || sample.value === null || !Number.isFinite(sample.value)) continue;
    if (!Number.isFinite(atMs) || atMs > endMs) continue;
    if (!newest || atMs > newest.atMs) newest = { atMs, value: sample.value };
  }
  if (!newest || endMs - newest.atMs > freshnessMs) return "unknown";
  return Math.trunc(newest.value) === DEFROST_STATE_CODE ? "defrost" : "not_defrost";
}

/**
 * #2283 (AI-06): defrost cycles of a controller, only from its confirmed control state (`refrigeration.control_state`,
 * code 3 = defrost, as the controller screen shows it). The intervals come from `buildDefrostTimeline`: one per pair of
 * consecutive valid polls within the cadence tolerance, so an interval is a state the controller reported, never an
 * inference. A gap or an invalid poll is simply not an interval.
 *
 * - A **run** is a maximal sequence of contiguous ON intervals.
 * - A run is a **confirmed start** only when a contiguous OFF interval comes right before it. A run at the start of
 *   the period, or right after a gap, may have begun earlier, so it is counted, but as unconfirmed.
 * - Nothing is estimated: without a valid state the answer says so.
 */
export type DefrostSummary = {
  status: "available" | "unavailable";
  /** Time with a known state (ON or OFF) in the period. */
  knownMs: number;
  /** Time in defrost. */
  defrostMs: number;
  /** Maximal contiguous defrost runs in the period. */
  runCount: number;
  /** Runs that a reported non-defrost state comes right before: a defrost seen to begin. */
  confirmedStarts: number;
  /** Runs at the start of the period or after a gap: their beginning was not seen. */
  unconfirmedRuns: number;
  longestRunMs: number | null;
  averageRunMs: number | null;
};

/**
 * #2283 review: a defrost that begins at the newest poll has no interval yet (an interval needs the next poll), but
 * its start was observed: the previous valid poll reported another state, right before it within the cadence (the
 * timeline has a non-defrost interval ending exactly there). It counts as a confirmed start with no duration.
 */
export function startsAtLastPoll(
  samples: readonly TelemetrySample[],
  timeline: readonly TimelineInterval[],
): boolean {
  const valid = samples
    .map((sample) => ({ atMs: Date.parse(sample.captured_at), value: sample.value, quality: sample.quality }))
    .filter(
      (item) =>
        item.quality === "valid" &&
        item.value !== null &&
        Number.isFinite(item.value) &&
        Number.isFinite(item.atMs),
    )
    .sort((a, b) => a.atMs - b.atMs);
  const last = valid.at(-1);
  const previous = valid.at(-2);
  if (!last || !previous) return false;
  if (
    Math.trunc(last.value as number) !== DEFROST_STATE_CODE ||
    Math.trunc(previous.value as number) === DEFROST_STATE_CODE
  ) {
    return false;
  }
  return timeline.some(
    (interval) => interval.kind !== "unknown" && !interval.active && interval.toMs === last.atMs,
  );
}

export function summarizeDefrost(timeline: readonly TimelineInterval[], startsAtEnd = false): DefrostSummary {
  const known = [...timeline]
    .filter((interval) => interval.kind !== "unknown")
    .sort((a, b) => a.fromMs - b.fromMs);
  const knownMs = known.reduce((total, interval) => total + (interval.toMs - interval.fromMs), 0);
  const runs: { fromMs: number; toMs: number; confirmed: boolean }[] = [];
  let previous: TimelineInterval | null = null;
  for (const interval of known) {
    const contiguous = previous !== null && previous.toMs === interval.fromMs;
    if (interval.active) {
      const last = runs.at(-1);
      if (contiguous && previous?.active && last) {
        last.toMs = interval.toMs;
      } else {
        runs.push({
          fromMs: interval.fromMs,
          toMs: interval.toMs,
          // a defrost seen to begin: the controller reported a non-defrost state right before it
          confirmed: contiguous && previous !== null && !previous.active,
        });
      }
    }
    previous = interval;
  }
  const defrostMs = runs.reduce((total, run) => total + (run.toMs - run.fromMs), 0);
  const durations = runs.map((run) => run.toMs - run.fromMs);
  const finalStart = startsAtEnd ? 1 : 0; // observed, with no duration yet: durations stay those of the runs
  return {
    status: knownMs > 0 ? "available" : "unavailable",
    knownMs,
    defrostMs,
    runCount: runs.length + finalStart,
    confirmedStarts: runs.filter((run) => run.confirmed).length + finalStart,
    unconfirmedRuns: runs.filter((run) => !run.confirmed).length,
    longestRunMs: durations.length ? Math.max(...durations) : null,
    averageRunMs: durations.length
      ? Math.round(durations.reduce((a, b) => a + b, 0) / durations.length)
      : null,
  };
}
