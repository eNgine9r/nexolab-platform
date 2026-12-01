import type { TelemetrySample } from "@/lib/telemetry/types";

/**
 * #1989 (pilot monitoring): one rule for "is this equipment still in use" across working lists.
 *
 * A device that is configured keeps producing records every poll — valid readings or communication errors — so a
 * series without any record for a day belongs to equipment that is no longer acquired (replaced, disconnected or
 * removed from the configuration). Such series are hidden from working lists by default, never deleted: history
 * stays queryable and one click shows them again. A device that reports errors stays visible, because an operator
 * must see a failing device.
 */
export const SERIES_INACTIVE_AFTER_MS = 24 * 60 * 60 * 1000;

export function isSeriesReporting(sample: Pick<TelemetrySample, "captured_at">, now: number): boolean {
  const capturedAt = Date.parse(sample.captured_at);
  return Number.isFinite(capturedAt) && now - capturedAt <= SERIES_INACTIVE_AFTER_MS;
}

export function partitionByActivity<T extends Pick<TelemetrySample, "captured_at">>(
  samples: readonly T[],
  now: number,
): { active: T[]; inactive: T[] } {
  const active: T[] = [];
  const inactive: T[] = [];
  for (const sample of samples) (isSeriesReporting(sample, now) ? active : inactive).push(sample);
  return { active, inactive };
}

/** Last record time of each equipment on a node, keyed `node\nequipment`. */
export function latestByEquipment(
  samples: readonly Pick<TelemetrySample, "node_id" | "equipment_id" | "captured_at">[],
): Map<string, number> {
  const latest = new Map<string, number>();
  for (const sample of samples) {
    const capturedAt = Date.parse(sample.captured_at);
    if (!Number.isFinite(capturedAt)) continue;
    const key = `${sample.node_id}\n${sample.equipment_id}`;
    if ((latest.get(key) ?? Number.NEGATIVE_INFINITY) < capturedAt) latest.set(key, capturedAt);
  }
  return latest;
}
