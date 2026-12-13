import type { TimelineInterval } from "@/features/refrigeration/controller-timeline";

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
  /** A defrost run still on at the end of the known data. */
  ongoingAtEnd: boolean;
};

export function summarizeDefrost(timeline: readonly TimelineInterval[]): DefrostSummary {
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
  const lastKnown = known.at(-1);
  return {
    status: knownMs > 0 ? "available" : "unavailable",
    knownMs,
    defrostMs,
    runCount: runs.length,
    confirmedStarts: runs.filter((run) => run.confirmed).length,
    unconfirmedRuns: runs.filter((run) => !run.confirmed).length,
    longestRunMs: durations.length ? Math.max(...durations) : null,
    averageRunMs: durations.length
      ? Math.round(durations.reduce((a, b) => a + b, 0) / durations.length)
      : null,
    ongoingAtEnd: Boolean(lastKnown?.active),
  };
}
