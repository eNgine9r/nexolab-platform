import { ENERGY_CONSUMPTION_ANCHOR_TOLERANCE_MS, type EnergyConsumptionResult } from "./energy-consumption";

/**
 * #2165 (#1927): the consumption of all meters for the page period.
 *
 * The total is a number only when every meter has a confirmed figure for the same stretch of time.
 *
 * - A meter without enough confirmed readings, or with a counter reset or replacement, has «—»; adding the rest
 *   and calling it the total would understate the consumption without saying so.
 * - Each meter computes its figure when its own counter reading arrives, so the stretches can differ: by seconds
 *   in normal work, by a day when «Сьогодні» crosses midnight before every meter has refreshed, by hours when one
 *   meter stopped reporting. Figures for different stretches are not added.
 */
export type EnergyConsumptionTotal =
  | { state: "empty" }
  | { state: "loading"; meters: number }
  | { state: "complete"; meters: number; totalKwh: number }
  | { state: "incomplete"; meters: number; withFigure: number }
  | { state: "different_periods"; meters: number };

/** One meter's figure with the stretch of time it was computed for. */
export interface EnergyConsumptionTotalEntry {
  result: EnergyConsumptionResult;
  fromMs: number;
  toMs: number;
}

function spread(values: readonly number[]): number {
  return Math.max(...values) - Math.min(...values);
}

/** One entry per meter on the page; `null` while that meter's figure is still being computed. */
export function energyConsumptionTotal(
  entries: readonly (EnergyConsumptionTotalEntry | null)[],
): EnergyConsumptionTotal {
  const meters = entries.length;
  if (meters === 0) return { state: "empty" };
  const settled = entries.filter((entry) => entry !== null);
  if (settled.length < meters) return { state: "loading", meters };
  const figures = settled.flatMap(({ result }) =>
    result.status === "ready" && result.valueKwh !== null && Number.isFinite(result.valueKwh)
      ? [result.valueKwh]
      : [],
  );
  if (figures.length < meters) return { state: "incomplete", meters, withFigure: figures.length };
  // the same tolerance the calculation itself allows between a period edge and the counter reading it uses
  const sameStretch =
    spread(settled.map((entry) => entry.fromMs)) <= ENERGY_CONSUMPTION_ANCHOR_TOLERANCE_MS &&
    spread(settled.map((entry) => entry.toMs)) <= ENERGY_CONSUMPTION_ANCHOR_TOLERANCE_MS;
  if (!sameStretch) return { state: "different_periods", meters };
  return { state: "complete", meters, totalKwh: figures.reduce((sum, value) => sum + value, 0) };
}
