import { describe, expect, it } from "vitest";

import type { HistoryAggregateRawRow } from "@/lib/telemetry/history-aggregate";

import { extractValuePredicate } from "../fast-mode/value-predicate";

import { intervalStatistics } from "./raw-statistics";
import { countSamples } from "./sample-counts";

function predicate(question: string) {
  const result = extractValuePredicate(question);
  if (!result || "problem" in result) throw new Error(question);
  return result.predicate;
}

const START = Date.parse("2026-12-10T12:00:00.000Z");

/** One reading every 10 s for 24 hours: 8640 rows. */
function day(value: (index: number) => number): HistoryAggregateRawRow[] {
  return Array.from({ length: 8640 }, (_, index) => [
    START + index * 10_000,
    value(index),
    "valid",
    null,
    `e-${index}`,
  ]);
}

describe("measurement counts (#2440, AI-06)", () => {
  it("counts every valid reading once and the readings that satisfy the condition", () => {
    const rows = day((index) => 2 + (index % 100) / 100);
    const all = countSamples(rows, null);
    expect(all).toEqual({
      records: 8640,
      valid: 8640,
      invalidRecords: 0,
      duplicateRecords: 0,
      matches: null,
    });
    // the same denominator as the server's statistics
    expect(all.valid).toBe(intervalStatistics(rows).valid_count);
    expect(countSamples(rows, predicate("вище 25 °C")).matches).toBe(0);
    // 2.00 … 2.99 repeating: every stored 2.5 matches, and only those
    expect(countSamples(rows, predicate("температура була 2,5 градуса")).matches).toBe(
      rows.filter(([, value]) => value === 2.5).length,
    );
    expect(countSamples(rows, predicate("між 2 і 2,09 °C")).matches).toBe(
      rows.filter(([, value]) => (value as number) >= 2 && (value as number) <= 2.09).length,
    );
  });

  it("excludes invalid readings and counts a repeated timestamp once, like the server", () => {
    const rows: HistoryAggregateRawRow[] = [
      [START, 25, "valid", null, "a"],
      // the same millisecond again: the first valid reading counts
      [START, 30, "valid", null, "b"],
      [START + 10_000, 25, "invalid", null, "c"],
      [START + 20_000, null, "valid", null, "d"],
      [START + 30_000, Number.NaN, "valid", null, "e"],
      [START + 40_000, 24.96, "valid", null, "f"],
      [START + 50_000, -25, "valid", null, "g"],
    ];
    const counted = countSamples(rows, predicate("температура була 25 градусів"));
    expect(counted).toEqual({ records: 7, valid: 3, invalidRecords: 3, duplicateRecords: 1, matches: 1 });
    expect(counted.valid).toBe(intervalStatistics(rows).valid_count);
    // a negative threshold
    expect(countSamples(rows, predicate("нижче -2 °C")).matches).toBe(1);
  });

  it("has nothing to count in an empty period", () => {
    expect(countSamples([], predicate("вище 8 °C"))).toEqual({
      records: 0,
      valid: 0,
      invalidRecords: 0,
      duplicateRecords: 0,
      matches: 0,
    });
  });
});
