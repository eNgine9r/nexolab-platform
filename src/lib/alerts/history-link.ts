import { fromZonedInputValue, toZonedInputValue } from "@/features/display-time/zoned-input";

import type { AlertInstance } from "./types";

/**
 * #2130 (UI redesign, pass 3): from an alert to the chart of its sensor at the time of the event.
 *
 * An alert that still lasts opens the shortest standard period that contains its start, so the chart keeps
 * following new data. A finished alert opens a fixed period around it. «Графіки» show the last seven days, so an
 * older finished event gets a reason instead of a link to an empty chart.
 */
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const CHART_HISTORY_MS = 7 * DAY;

const ROLLING_PERIODS = [
  { id: "1h", label: "1 година", durationMs: HOUR },
  { id: "6h", label: "6 годин", durationMs: 6 * HOUR },
  { id: "24h", label: "24 години", durationMs: DAY },
  { id: "7d", label: "7 днів", durationMs: CHART_HISTORY_MS },
] as const;

type AlertEvent = Pick<
  AlertInstance,
  | "node_id"
  | "equipment_id"
  | "channel_id"
  | "metric"
  | "context"
  | "triggered_at"
  | "resolved_at"
  | "closed_at"
>;

export type AlertHistoryLink =
  { available: true; href: string; period: string; fixed: boolean } | { available: false; reason: string };

/** The series key «Графіки» use for a sensor; null when the alert does not say the unit of its measurements. */
export function alertSeriesKey(alert: AlertEvent): string | null {
  const unit = alert.context.unit;
  if (typeof unit !== "string" || !unit.trim()) return null;
  return [alert.node_id, alert.equipment_id, alert.channel_id, alert.metric, unit.trim()]
    .map((part) => encodeURIComponent(part))
    .join("|");
}

/**
 * The period travels as wall-clock minutes in the display time zone, so it is made safe for that trip:
 * the start is rounded down and the end up to a whole minute, and in the hour the clocks repeat in autumn —
 * which «Графіки» read as its first occurrence — the end moves forward until it reads back no earlier than the
 * real instant. The opened period can only be wider than the event, never short of it.
 */
function wallClockWindow(fromMs: number, toMs: number, timeZone: string): { from: string; to: string } {
  const from = toZonedInputValue(Math.floor(fromMs / MINUTE) * MINUTE, timeZone);
  let endMs = Math.ceil(toMs / MINUTE) * MINUTE;
  for (let step = 0; step < 8; step += 1) {
    const restored = fromZonedInputValue(toZonedInputValue(endMs, timeZone), timeZone);
    if (restored !== null && restored >= endMs) break;
    endMs += 15 * MINUTE;
  }
  return { from, to: toZonedInputValue(endMs, timeZone) };
}

function chartHref(seriesKey: string, range: string, window?: { from: string; to: string }): string {
  const params = new URLSearchParams({ workspace: "explorer", range });
  if (window) {
    params.set("from", window.from);
    params.set("to", window.to);
  }
  params.append("compare", seriesKey);
  return `/live?${params.toString()}`;
}

export function alertHistoryLink(
  alert: AlertEvent,
  nowMs: number,
  displayTimeZone: string,
): AlertHistoryLink {
  const seriesKey = alertSeriesKey(alert);
  if (!seriesKey) {
    return {
      available: false,
      reason: "Тривога не містить одиниці виміру датчика, тому графік не відкрити.",
    };
  }
  const startMs = Date.parse(alert.triggered_at);
  if (!Number.isFinite(startMs)) {
    return { available: false, reason: "У тривоги немає часу початку, тому графік не відкрити." };
  }
  const endedAt = alert.resolved_at ?? alert.closed_at;
  const endMs = endedAt ? Date.parse(endedAt) : Number.NaN;

  if (!Number.isFinite(endMs)) {
    // still lasting: a rolling period, with a tenth of it kept before the start so the rise is visible
    const ageMs = Math.max(0, nowMs - startMs);
    const period =
      ROLLING_PERIODS.find((item) => ageMs <= item.durationMs * 0.9) ??
      ROLLING_PERIODS[ROLLING_PERIODS.length - 1];
    return { available: true, href: chartHref(seriesKey, period.id), period: period.label, fixed: false };
  }

  const durationMs = Math.max(0, endMs - startMs);
  const marginMs = Math.min(2 * HOUR, Math.max(10 * MINUTE, durationMs / 4));
  const fromMs = startMs - marginMs;
  const toMs = Math.min(nowMs, endMs + marginMs);
  if (fromMs < nowMs - CHART_HISTORY_MS || toMs - fromMs > CHART_HISTORY_MS || toMs <= fromMs) {
    return {
      available: false,
      reason: "Подія старша за 7 днів: «Графіки» показують лише останні 7 днів.",
    };
  }
  const { from, to } = wallClockWindow(fromMs, toMs, displayTimeZone);
  return {
    available: true,
    href: chartHref(seriesKey, "custom", { from, to }),
    period: `${from.replace("T", " ")} – ${to.replace("T", " ")}`,
    fixed: true,
  };
}
