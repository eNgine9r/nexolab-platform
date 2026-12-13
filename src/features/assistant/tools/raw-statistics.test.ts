import { describe, expect, it } from "vitest";

import type { HistoryAggregateRawRow } from "@/lib/telemetry/history-aggregate";

import { intervalStatistics, rawStatisticsSeries } from "./raw-statistics";

const row = (ms: number, value: number | null, quality = "valid"): HistoryAggregateRawRow => [
  ms,
  value,
  quality,
  null,
  `e${ms}`,
];

describe("statistics from raw readings, as the server computes them (#2283, AI-06)", () => {
  it("matches the server's interval_statistics: duplicates, invalid readings, median spacing and gaps", () => {
    const rows = [
      row(0, 4),
      row(30_000, 5),
      row(30_000, 9), // a duplicate time keeps the first valid value
      row(60_000, null, "communication_error"),
      row(90_000, 3),
      row(120_000, 6),
      row(600_000, 2), // 480 s after the previous: a gap (tolerance 3 × median, at least 30 s)
    ];
    const statistics = intervalStatistics(rows);
    expect(statistics).toMatchObject({
      valid_count: 5,
      invalid_count: 1,
      minimum: 2,
      maximum: 6,
      valid_sum: 20,
      first_valid_ms: 0,
      last_valid_ms: 600_000,
      median_spacing_ms: 45_000, // spacings 30, 30, 60 and 480 s: the median of an even count
      gap_count: 1,
      gap_total_ms: 480_000,
      gap_longest_ms: 480_000,
    });
    expect(statistics.recent_valid_ms).toEqual([0, 30_000, 90_000, 120_000, 600_000]);
  });

  it("handles a series near the answer's row budget (#2423 review: no argument-limit overflow)", () => {
    const rows = Array.from({ length: 124_000 }, (_, index) => row(index * 30_000, (index % 1000) / 10));
    const statistics = intervalStatistics(rows);
    expect(statistics).toMatchObject({ valid_count: 124_000, minimum: 0, maximum: 99.9, gap_count: 0 });
  });

  it("has no statistics without valid readings", () => {
    expect(intervalStatistics([row(0, null, "sensor_error")])).toMatchObject({
      valid_count: 0,
      invalid_count: 1,
      minimum: null,
      maximum: null,
      median_spacing_ms: null,
      gap_count: 0,
    });
  });

  it("keeps only the series' own readings, in captured order, as a raw-mode series", () => {
    const sample = (channel: string, at: string, value: number) =>
      ({
        event_id: `${channel}-${at}`,
        node_id: "edge-01",
        equipment_id: "XJP60D-S:rs485-sdm120:1",
        channel_id: channel,
        metric: "temperature",
        unit: "degC",
        captured_at: at,
        value,
        quality: "valid",
        alarm: null,
      }) as never;
    const series = rawStatisticsSeries(
      {
        node_id: "edge-01",
        equipment_id: "XJP60D-S:rs485-sdm120:1",
        channel_id: "S01",
        metric: "temperature",
      },
      [
        sample("S01", "2026-12-11T10:01:00Z", 5),
        sample("S02", "2026-12-11T10:00:30Z", 99),
        sample("S01", "2026-12-11T10:00:00Z", 3),
      ],
    );
    expect(series.mode).toBe("raw");
    expect(series.unit).toBe("degC");
    expect(series.raw.map(([, value]) => value)).toEqual([3, 5]);
    expect(series.statistics).toMatchObject({ minimum: 3, maximum: 5, valid_count: 2 });
  });
});
