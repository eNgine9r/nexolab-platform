import type { HistoryAggregateSeries } from "@/lib/telemetry/history-aggregate";

/**
 * #2285 (AI-08): the points of one statistics series for a chart, straight from the history aggregate the statistics
 * were computed from — nothing is computed or smoothed. A bucket's lowest and highest valid readings are plotted at
 * their own times; a bucket without a valid reading is a `null` point, so the chart breaks the line there instead of
 * joining across a gap.
 */
export type SeriesPoint = [timestampMs: number, value: number | null];

/** Enough for a readable chart in an answer; the aggregate asks for 60 buckets, so at most 120 points come from it. */
export const MAX_SERIES_POINTS = 240;

function validValue(value: number | null, quality: string): number | null {
  return quality === "valid" && typeof value === "number" && Number.isFinite(value) ? value : null;
}

export function seriesPoints(
  item: Pick<HistoryAggregateSeries, "mode" | "raw" | "buckets">,
  fromMs: number,
  bucketMs: number,
): SeriesPoint[] {
  if (item.mode === "raw") {
    const rows = [...item.raw].sort((left, right) => left[0] - right[0]);
    const points = rows.map(([timestampMs, value, quality]): SeriesPoint => [
      timestampMs,
      validValue(value, quality),
    ]);
    if (points.length <= MAX_SERIES_POINTS) return points;
    // more raw rows than a chart in an answer needs: each slot keeps its lowest and highest reading at their times
    const slots = MAX_SERIES_POINTS / 2;
    const size = Math.ceil(points.length / slots);
    const reduced: SeriesPoint[] = [];
    for (let start = 0; start < points.length; start += size) {
      const slot = points.slice(start, start + size);
      const valid = slot.filter((point): point is [number, number] => point[1] !== null);
      if (!valid.length) {
        reduced.push([slot[0][0], null]);
        continue;
      }
      const low = valid.reduce((a, b) => (b[1] < a[1] ? b : a));
      const high = valid.reduce((a, b) => (b[1] > a[1] ? b : a));
      reduced.push(...(low[0] === high[0] ? [low] : low[0] < high[0] ? [low, high] : [high, low]));
    }
    return reduced;
  }
  const points: SeriesPoint[] = [];
  for (const bucket of [...item.buckets].sort((left, right) => left.index - right.index)) {
    const low = bucket.validCount > 0 ? bucket.minimum : null;
    const high = bucket.validCount > 0 ? bucket.maximum : null;
    if (!low || !high) {
      points.push([fromMs + bucket.index * bucketMs, null]);
      continue;
    }
    if (low[0] === high[0]) points.push([low[0], low[1]]);
    else if (low[0] < high[0]) points.push([low[0], low[1]], [high[0], high[1]]);
    else points.push([high[0], high[1]], [low[0], low[1]]);
  }
  return points;
}
