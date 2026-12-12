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
  toMs: number = Number.NaN,
): SeriesPoint[] {
  if (item.mode === "raw") {
    const rows = [...item.raw].sort((left, right) => left[0] - right[0]);
    const points = rows.map(([timestampMs, value, quality]): SeriesPoint => [
      timestampMs,
      validValue(value, quality),
    ]);
    if (points.length <= MAX_SERIES_POINTS) return points;
    // more raw rows than a chart in an answer needs: each slot keeps its lowest and highest reading at their times,
    // and a slot with an invalid reading keeps a break at it
    const slots = MAX_SERIES_POINTS / 3;
    const size = Math.ceil(points.length / slots);
    const reduced: SeriesPoint[] = [];
    for (let start = 0; start < points.length; start += size) {
      const slot = points.slice(start, start + size);
      const valid = slot.filter((point): point is [number, number] => point[1] !== null);
      const broken = slot.find((point) => point[1] === null);
      if (!valid.length) {
        reduced.push([slot[0][0], null]);
        continue;
      }
      const low = valid.reduce((a, b) => (b[1] < a[1] ? b : a));
      const high = valid.reduce((a, b) => (b[1] > a[1] ? b : a));
      const kept: SeriesPoint[] = low[0] === high[0] ? [low] : [low, high];
      if (broken) kept.push(broken);
      reduced.push(...kept.sort((a, b) => a[0] - b[0]));
    }
    return reduced;
  }
  // #2285 review: the API omits empty buckets, so every missing index is a break too (with the window's end, also the
  // trailing ones)
  const byIndex = new Map(item.buckets.map((bucket) => [bucket.index, bucket]));
  const indices = item.buckets.map((bucket) => bucket.index);
  const windowBuckets = Number.isFinite(toMs) && bucketMs > 0 ? Math.ceil((toMs - fromMs) / bucketMs) : 0;
  const last = Math.max(windowBuckets - 1, ...indices, -1);
  const points: SeriesPoint[] = [];
  for (let index = 0; index <= last; index += 1) {
    const bucket = byIndex.get(index);
    const low = bucket && bucket.validCount > 0 ? bucket.minimum : null;
    const high = bucket && bucket.validCount > 0 ? bucket.maximum : null;
    if (!bucket || !low || !high) {
      points.push([fromMs + index * bucketMs, null]);
      continue;
    }
    const kept: SeriesPoint[] =
      low[0] === high[0]
        ? [[low[0], low[1]]]
        : [
            [low[0], low[1]],
            [high[0], high[1]],
          ];
    // #2285 review: an invalid reading inside the bucket is a failure boundary; the line breaks at it
    if (bucket.invalidCount > 0) {
      const at = bucket.firstInvalidMs ?? bucket.lastInvalidMs ?? fromMs + index * bucketMs;
      kept.push([at, null]);
    }
    points.push(...kept.sort((a, b) => a[0] - b[0]));
  }
  return points;
}
