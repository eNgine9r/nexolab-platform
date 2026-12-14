import type { Aggregation, FastIntent, FastPlan, PlanTimeRange } from "../fast-mode/parse-query";
import { validatePredicate } from "../fast-mode/value-predicate";
import { MAX_RANGE_DAYS } from "../tools/time-range";

/**
 * #2282 (AI-05): the schema of a Fast Mode plan that comes from outside the server (the conversation context the
 * browser sends back with a follow-up). Only Fast Mode makes plans; a plan from anywhere else is data and passes this
 * validator before it can shape a tool call. Unknown keys, unknown values, oversized strings and impossible periods are
 * refused; the result is a fresh object with only the known fields.
 */

const INTENTS: ReadonlySet<FastIntent> = new Set<FastIntent>([
  "current_reading",
  "current_readings",
  "temperature_statistics",
  "pressure_statistics",
  "refrigeration_metrics",
  "superheat",
  "subcooling",
  "compressor_runtime",
  "energy_statistics",
  "defrost_events",
  "active_alerts",
  "alert_history",
  "data_quality",
  "compare_periods",
  "compare_test_sessions",
  "test_summary",
  "chart",
  "analysis",
  "conclusion",
  "unavailable_or_invalid",
  "forbidden",
  "clarify",
]);

const AGGREGATIONS: ReadonlySet<Aggregation> = new Set<Aggregation>([
  "current",
  "minimum",
  "maximum",
  "average",
  "range",
  "count",
]);

const KEYS: ReadonlySet<string> = new Set([
  "intent",
  "sensorRef",
  "equipmentRef",
  "timeRange",
  "assumedPeriod",
  "aggregation",
  "needsLlm",
  "reason",
  "lang",
  "metric",
  "comparisonRange",
  "alertState",
  "alertSeverity",
  "quantities",
  "unsupported",
  "predicate",
]);

export const MAX_REFERENCE_LENGTH = 80;
export const MAX_REASON_LENGTH = 500;
const MAX_HOURS = MAX_RANGE_DAYS * 24;
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/u;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function text(value: unknown, maxLength: number): string | null | undefined {
  if (value === null) return null;
  if (typeof value !== "string") return undefined;
  if (value.length === 0 || value.length > maxLength || CONTROL_CHARACTERS.test(value)) return undefined;
  return value;
}

function oneOf<T extends string>(value: unknown, allowed: readonly T[]): T | null | undefined {
  if (value === null) return null;
  return typeof value === "string" && (allowed as readonly string[]).includes(value)
    ? (value as T)
    : undefined;
}

function list<T extends string>(value: unknown, allowed: ReadonlySet<T>, max: number): T[] | undefined {
  if (!Array.isArray(value) || value.length > max) return undefined;
  const result: T[] = [];
  for (const item of value) {
    if (typeof item !== "string" || !allowed.has(item as T) || result.includes(item as T)) return undefined;
    result.push(item as T);
  }
  return result;
}

const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/u;

/** A period as Fast Mode writes it: relative up to 31 days, or an ordered absolute window of at most 31 days. */
export function validateTimeRange(value: unknown): PlanTimeRange | null | undefined {
  if (value === null) return null;
  if (!isRecord(value)) return undefined;
  if (value.type === "relative") {
    if (Object.keys(value).some((key) => key !== "type" && key !== "hours")) return undefined;
    const hours = value.hours;
    if (typeof hours !== "number" || !Number.isFinite(hours) || hours <= 0 || hours > MAX_HOURS)
      return undefined;
    return { type: "relative", hours };
  }
  if (value.type === "absolute") {
    if (Object.keys(value).some((key) => !["type", "from", "to", "label"].includes(key))) return undefined;
    const { from, to } = value;
    const label = text(value.label, MAX_REFERENCE_LENGTH);
    if (
      typeof from !== "string" ||
      typeof to !== "string" ||
      !ISO_INSTANT.test(from) ||
      !ISO_INSTANT.test(to)
    ) {
      return undefined;
    }
    if (typeof label !== "string") return undefined;
    const start = Date.parse(from);
    const end = Date.parse(to);
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return undefined;
    if (end - start > MAX_HOURS * 3_600_000) return undefined;
    return { type: "absolute", from, to, label };
  }
  return undefined;
}

/** Returns a copy of a valid plan, or null for anything else. */
export function validatePlan(value: unknown): FastPlan | null {
  if (!isRecord(value) || Object.getPrototypeOf(value) !== Object.prototype) return null;
  if (Object.keys(value).some((key) => !KEYS.has(key))) return null;
  if (typeof value.intent !== "string" || !INTENTS.has(value.intent as FastIntent)) return null;
  const sensorRef = text(value.sensorRef, MAX_REFERENCE_LENGTH);
  const equipmentRef = text(value.equipmentRef, MAX_REFERENCE_LENGTH);
  const reason = text(value.reason, MAX_REASON_LENGTH);
  const timeRange = validateTimeRange(value.timeRange);
  const comparisonRange = validateTimeRange(value.comparisonRange);
  const aggregation = list(value.aggregation, AGGREGATIONS, AGGREGATIONS.size);
  const lang = oneOf(value.lang, ["uk", "en"] as const);
  const metric = oneOf(value.metric, ["temperature", "pressure"] as const);
  const alertState = oneOf(value.alertState, ["acknowledged", "resolved", "closed"] as const);
  const alertSeverity = oneOf(value.alertSeverity, ["critical", "warning"] as const);
  if (
    sensorRef === undefined ||
    equipmentRef === undefined ||
    reason === undefined ||
    timeRange === undefined ||
    comparisonRange === undefined ||
    aggregation === undefined ||
    !lang ||
    metric === undefined ||
    alertState === undefined ||
    alertSeverity === undefined ||
    typeof value.assumedPeriod !== "boolean" ||
    typeof value.needsLlm !== "boolean"
  ) {
    return null;
  }
  const plan: FastPlan = {
    intent: value.intent as FastIntent,
    sensorRef,
    equipmentRef,
    timeRange,
    assumedPeriod: value.assumedPeriod,
    aggregation,
    needsLlm: value.needsLlm,
    reason,
    lang,
    metric,
    comparisonRange,
    alertState,
    alertSeverity,
  };
  if (value.quantities !== undefined) {
    const quantities = list(value.quantities, new Set(["temperature", "pressure"] as const), 2);
    if (!quantities) return null;
    plan.quantities = quantities;
  }
  if (value.unsupported !== undefined) {
    const unsupported = list(
      value.unsupported,
      new Set(["aggregation", "condition", "grouping"] as const),
      3,
    );
    if (!unsupported) return null;
    plan.unsupported = unsupported;
  }
  if (value.predicate !== undefined) {
    // #2440: a count's condition is checked like a parsed one, and belongs to a measurement count only
    const predicate = validatePredicate(value.predicate);
    if (!predicate) return null;
    if (
      (plan.intent !== "temperature_statistics" && plan.intent !== "pressure_statistics") ||
      plan.aggregation.length !== 1 ||
      plan.aggregation[0] !== "count"
    ) {
      return null;
    }
    plan.predicate = predicate;
  }
  return plan;
}
