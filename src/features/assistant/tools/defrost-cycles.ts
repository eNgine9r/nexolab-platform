import { controlStateObservations } from "@/features/refrigeration/controller-timeline";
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
 * code 3 = defrost, as the controller screen shows it). Counting works over the polls themselves
 * (`controlStateObservations`), so an observed transition is never lost because a gap, an invalid poll or the end of the
 * data follows it. Durations come only from contiguous pairs of valid polls, as on the controller screen's timeline.
 *
 * - A **run** is a maximal sequence of defrost polls, each contiguous with the previous one.
 * - A run is a **confirmed start** only when the poll right before it is contiguous and reported another state. A run at
 *   the start of the period, or right after a gap or an invalid poll, may have begun earlier: counted, but unconfirmed.
 * - A run's **measured duration** covers only its contiguous pairs; a run seen at one poll has none, and the longest and
 *   average durations are taken over measured runs only.
 * - Nothing is estimated: without a valid state the answer says so.
 */
export type DefrostSummary = {
  status: "available" | "unavailable";
  /** Time with a known state (defrost or another state) in the period. */
  knownMs: number;
  /** Measured time in defrost. */
  defrostMs: number;
  /** Maximal contiguous defrost runs in the period, including runs seen at a single poll. */
  runCount: number;
  /** Runs that a reported non-defrost state comes right before: a defrost seen to begin. */
  confirmedStarts: number;
  /** Runs at the start of the period or after a gap or an invalid poll: their beginning was not seen. */
  unconfirmedRuns: number;
  /** Runs with a measured duration; a run seen at one poll only, or cut by a gap right after it, has none. */
  measuredRuns: number;
  longestRunMs: number | null;
  averageRunMs: number | null;
};

export function summarizeDefrost(
  samples: readonly TelemetrySample[],
  range: { from: Date; to: Date },
): DefrostSummary {
  const observations = controlStateObservations(samples, range);
  const fromBound = range.from.getTime();
  const toBound = range.to.getTime();
  const span = (fromMs: number, toMs: number) =>
    Math.max(0, Math.min(toBound, toMs) - Math.max(fromBound, fromMs));
  let knownMs = 0;
  const runs: { confirmed: boolean; measuredMs: number }[] = [];
  observations.forEach((observation, index) => {
    const previous = index > 0 ? observations[index - 1] : undefined;
    const next = observations[index + 1];
    const measured = next?.linkedToPrevious ? span(observation.atMs, next.atMs) : 0;
    knownMs += measured;
    if (observation.state !== DEFROST_STATE_CODE) return;
    const continues = observation.linkedToPrevious && previous?.state === DEFROST_STATE_CODE;
    const run = runs.at(-1);
    if (continues && run) {
      run.measuredMs += measured;
    } else {
      // a defrost seen to begin: the contiguous poll right before it reported another known state
      runs.push({ confirmed: observation.linkedToPrevious, measuredMs: measured });
    }
  });
  const defrostMs = runs.reduce((total, run) => total + run.measuredMs, 0);
  const durations = runs.map((run) => run.measuredMs).filter((duration) => duration > 0);
  return {
    status:
      knownMs > 0 || observations.some((observation) => observation.state !== null)
        ? "available"
        : "unavailable",
    knownMs,
    defrostMs,
    runCount: runs.length,
    confirmedStarts: runs.filter((run) => run.confirmed).length,
    unconfirmedRuns: runs.filter((run) => !run.confirmed).length,
    measuredRuns: durations.length,
    longestRunMs: durations.length ? Math.max(...durations) : null,
    averageRunMs: durations.length
      ? Math.round(durations.reduce((a, b) => a + b, 0) / durations.length)
      : null,
  };
}
