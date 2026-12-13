import type { ChartXDomain } from "./domain";

/**
 * #2188 (acceptance A3): the plot can be zoomed from the keyboard. «+» halves the visible interval around the
 * cursor (or its middle), «−» doubles it inside the loaded period, «0» shows the whole loaded period.
 */
export const CHART_KEYBOARD_ZOOM_KEYS = ["+", "=", "-", "_", "0"] as const;

/** Zooming in stops here: a shorter interval holds too few measurements to read. */
export const CHART_KEYBOARD_MIN_SPAN_MS = 60_000;

export function isChartKeyboardZoomKey(key: string): boolean {
  return (CHART_KEYBOARD_ZOOM_KEYS as readonly string[]).includes(key);
}

/**
 * The visible interval after the key, or null when the key changes nothing (an unknown key, an empty period,
 * already the whole period, already at the closest zoom).
 */
export function keyboardZoomDomain(
  key: string,
  visible: ChartXDomain,
  full: ChartXDomain,
  cursorMs: number | null,
): ChartXDomain | null {
  if (!isChartKeyboardZoomKey(key)) return null;
  const span = visible.toMs - visible.fromMs;
  const fullSpan = full.toMs - full.fromMs;
  if (!(span > 0) || !(fullSpan > 0)) return null;
  const same = (next: ChartXDomain) => next.fromMs === visible.fromMs && next.toMs === visible.toMs;

  if (key === "0") {
    const whole = { fromMs: full.fromMs, toMs: full.toMs };
    return same(whole) ? null : whole;
  }

  const zoomIn = key === "+" || key === "=";
  const nextSpan = zoomIn
    ? Math.max(Math.min(span, CHART_KEYBOARD_MIN_SPAN_MS), span / 2)
    : Math.min(fullSpan, span * 2);
  // the cursor (when it is inside the picture) keeps its place on the screen
  const anchor =
    cursorMs !== null && cursorMs >= visible.fromMs && cursorMs <= visible.toMs
      ? cursorMs
      : visible.fromMs + span / 2;
  const ratio = (anchor - visible.fromMs) / span;
  let fromMs = Math.round(anchor - nextSpan * ratio);
  let toMs = Math.round(fromMs + nextSpan);
  if (fromMs < full.fromMs) {
    fromMs = full.fromMs;
    toMs = Math.round(fromMs + nextSpan);
  }
  if (toMs > full.toMs) {
    toMs = full.toMs;
    fromMs = Math.max(full.fromMs, Math.round(toMs - nextSpan));
  }
  const next = { fromMs, toMs };
  return same(next) ? null : next;
}
