import type { LaboratorySession, SessionState } from "@/lib/sessions/types";

/** States after which a session's data no longer changes (#1931). */
export const TERMINAL_SESSION_STATES: ReadonlySet<SessionState> = new Set([
  "completed",
  "cancelled",
  "archived",
]);

/**
 * #1931: the telemetry window of a session is its whole period, from start to completion or cancellation, or to
 * `nowMs` while it is still running or paused. No start, no window.
 */
export function sessionHistoryWindow(
  session: Pick<LaboratorySession, "started_at" | "completed_at" | "cancelled_at">,
  nowMs: number,
): { fromMs: number; toMs: number } | null {
  const fromMs = session.started_at ? Date.parse(session.started_at) : Number.NaN;
  if (!Number.isFinite(fromMs)) return null;
  const endedAt = session.completed_at ?? session.cancelled_at;
  const endMs = endedAt ? Date.parse(endedAt) : Number.NaN;
  const toMs = Number.isFinite(endMs) ? endMs : nowMs;
  // the history API requires from < to, so a session that ended in the same second still gets a 1 s window
  return { fromMs, toMs: Math.max(fromMs + 1_000, toMs) };
}
