import type { HistoryAggregateRawRow } from "@/lib/telemetry/history-aggregate";

import { matchesPredicate, type ValuePredicate } from "../fast-mode/value-predicate";

/**
 * #2440 (AI-06): the measurement count of one series, with the identity and time rules of the server's
 * `interval_statistics` (ported in `raw-statistics.ts`): a reading is valid when its quality is `valid` and its value
 * a finite number; readings of one millisecond count once (the first valid one, in the server's order); a reading that
 * is not valid is excluded and counted as such. A condition is applied to the stored value of each counted reading.
 */
export type SampleCount = {
  /** Every row read for the period, as stored. */
  records: number;
  /** Valid readings counted, one per millisecond: the denominator. */
  valid: number;
  /** Rows that are not valid (quality other than `valid`, or no finite value); excluded. */
  invalidRecords: number;
  /** Valid rows that share a millisecond with an earlier valid row; counted once. */
  duplicateRecords: number;
  /** Counted readings that satisfy the condition; null without a condition. */
  matches: number | null;
  /** #2447 review: rows in a unit other than °C (a unit change inside the period); excluded, never compared in °C. */
  otherUnitRecords?: number;
};

function isValid(quality: string, value: number | null): value is number {
  return quality === "valid" && typeof value === "number" && Number.isFinite(value);
}

/** The count of rows in the server's order (`rawStatisticsSeries` sorts and rounds them). */
export function countSamples(
  rows: readonly HistoryAggregateRawRow[],
  predicate: ValuePredicate | null,
): SampleCount {
  const counted = new Map<number, number>();
  let invalidRecords = 0;
  let duplicateRecords = 0;
  for (const [capturedMs, value, quality] of rows) {
    if (!isValid(quality, value)) {
      invalidRecords += 1;
      continue;
    }
    if (counted.has(capturedMs)) {
      duplicateRecords += 1;
      continue;
    }
    counted.set(capturedMs, value);
  }
  let matches: number | null = null;
  if (predicate) {
    matches = 0;
    for (const value of counted.values()) if (matchesPredicate(value, predicate)) matches += 1;
  }
  return { records: rows.length, valid: counted.size, invalidRecords, duplicateRecords, matches };
}
