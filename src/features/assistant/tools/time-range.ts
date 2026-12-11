import { AssistantToolError } from "./read-only-fetch";

/** The Telemetry API refuses longer history windows (`history_max_range_days`, default 31). */
export const MAX_RANGE_DAYS = 31;
const DAY_MS = 86_400_000;

export type TimeRangeInput =
  { type: "relative"; hours: number } | { type: "absolute"; from: string; to: string };

export type ResolvedTimeRange = { from: Date; to: Date; label: string };

/**
 * #2278: a validated, bounded period. Relative ranges end now; absolute ranges must be ordered, in the past or
 * present, and at most 31 days long. Nothing outside these rules reaches the API.
 */
export function resolveTimeRange(input: unknown, now: Date = new Date()): ResolvedTimeRange {
  if (!input || typeof input !== "object") throw invalid("a period is required");
  const range = input as Partial<Record<string, unknown>>;
  if (range.type === "relative") {
    const hours = range.hours;
    if (typeof hours !== "number" || !Number.isFinite(hours) || hours <= 0 || hours > MAX_RANGE_DAYS * 24) {
      throw invalid(`a relative period is 1 minute to ${MAX_RANGE_DAYS} days`);
    }
    if (hours * 60 < 1) throw invalid("a relative period is at least 1 minute");
    const to = new Date(now.getTime());
    return { from: new Date(to.getTime() - hours * 3_600_000), to, label: relativeLabel(hours) };
  }
  if (range.type === "absolute") {
    const from = typeof range.from === "string" ? new Date(range.from) : new Date(Number.NaN);
    const to = typeof range.to === "string" ? new Date(range.to) : new Date(Number.NaN);
    if (!Number.isFinite(from.getTime()) || !Number.isFinite(to.getTime()))
      throw invalid("dates must be ISO 8601");
    if (!/(Z|[+-]\d{2}:\d{2})$/.test(String(range.from)) || !/(Z|[+-]\d{2}:\d{2})$/.test(String(range.to))) {
      throw invalid("dates must carry a time zone");
    }
    if (from >= to) throw invalid("the period must start before it ends");
    if (to.getTime() - from.getTime() > MAX_RANGE_DAYS * DAY_MS)
      throw invalid(`a period is at most ${MAX_RANGE_DAYS} days`);
    const end = to.getTime() > now.getTime() ? new Date(now.getTime()) : to;
    if (from >= end) throw invalid("the period lies in the future");
    return { from, to: end, label: `${from.toISOString()} — ${end.toISOString()}` };
  }
  throw invalid("the period type is relative or absolute");
}

function relativeLabel(hours: number): string {
  if (hours % 24 === 0) return hours === 24 ? "останні 24 години" : `останні ${hours / 24} діб`;
  if (hours >= 1 && Number.isInteger(hours)) return hours === 1 ? "остання година" : `останні ${hours} год`;
  return `останні ${Math.round(hours * 60)} хв`;
}

function invalid(message: string): AssistantToolError {
  return new AssistantToolError("invalid_parameters", `Invalid period: ${message}`);
}
