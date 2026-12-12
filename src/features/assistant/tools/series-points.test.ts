import { describe, expect, it } from "vitest";

import type { HistoryAggregateBucket } from "@/lib/telemetry/history-aggregate";

import { MAX_SERIES_POINTS, seriesPoints } from "./series-points";

function bucket(
  index: number,
  minimum: [number, number] | null,
  maximum: [number, number] | null,
): HistoryAggregateBucket {
  return {
    index,
    count: minimum ? 10 : 0,
    validCount: minimum ? 10 : 0,
    invalidCount: 0,
    firstInvalidMs: null,
    lastInvalidMs: null,
    first: minimum,
    last: maximum,
    minimum,
    maximum,
  };
}

describe("statistics series points (#2285, AI-08)", () => {
  it("plots each bucket's lowest and highest reading at their times and breaks at empty buckets", () => {
    const points = seriesPoints(
      {
        mode: "aggregate",
        raw: [],
        buckets: [
          bucket(0, [1_000, -0.6], [1_500, 2.1]),
          bucket(1, null, null),
          bucket(2, [3_400, 4.0], [3_100, 7.25]),
        ],
      },
      0,
      1_000,
    );
    expect(points).toEqual([
      [1_000, -0.6],
      [1_500, 2.1],
      [1_000 * 1 + 0, null],
      [3_100, 7.25],
      [3_400, 4.0],
    ]);
  });

  it("keeps raw readings in time order with invalid ones as breaks, and bounds their number", () => {
    expect(
      seriesPoints(
        {
          mode: "raw",
          raw: [
            [2_000, 4.2, "valid", null, "e2"],
            [1_000, 3.9, "valid", null, "e1"],
            [3_000, null, "sensor_error", null, "e3"],
          ],
          buckets: [],
        },
        0,
        1_000,
      ),
    ).toEqual([
      [1_000, 3.9],
      [2_000, 4.2],
      [3_000, null],
    ]);
    const many = Array.from(
      { length: 2_000 },
      (_, index) =>
        [index * 1_000, Math.sin(index), "valid", null, `e${index}`] as [
          number,
          number,
          string,
          null,
          string,
        ],
    );
    const reduced = seriesPoints({ mode: "raw", raw: many, buckets: [] }, 0, 1_000);
    expect(reduced.length).toBeLessThanOrEqual(MAX_SERIES_POINTS);
    // the extremes survive the reduction
    expect(Math.max(...reduced.map((point) => point[1] ?? -Infinity))).toBe(
      Math.max(...many.map((row) => row[1])),
    );
    expect(Math.min(...reduced.map((point) => point[1] ?? Infinity))).toBe(
      Math.min(...many.map((row) => row[1])),
    );
  });

  it("breaks at buckets the API omitted and at failures inside a bucket (#2285 review)", () => {
    const points = seriesPoints(
      {
        mode: "aggregate",
        raw: [],
        buckets: [
          bucket(0, [100, 1.0], [900, 2.0]),
          // index 1 omitted by the API: no readings
          {
            ...bucket(2, [2_100, 3.0], [2_900, 4.0]),
            invalidCount: 2,
            firstInvalidMs: 2_500,
            lastInvalidMs: 2_600,
          },
        ],
      },
      0,
      1_000,
      4_000,
    );
    expect(points).toEqual([
      [100, 1.0],
      [900, 2.0],
      [1_000, null],
      [2_100, 3.0],
      [2_500, null],
      [2_900, 4.0],
      [3_000, null],
    ]);
  });
});
