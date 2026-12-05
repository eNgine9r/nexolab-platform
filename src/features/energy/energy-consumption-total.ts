import type { EnergyConsumptionResult } from "./energy-consumption";

/**
 * #2165 (#1927): the consumption of all meters for the page period.
 *
 * The total is a number only when every meter has a confirmed figure. A meter without enough confirmed readings,
 * or with a counter reset or replacement, has «—»; adding the rest and calling it the total would understate the
 * consumption without saying so. In that case the total is «—» too, with the count of meters that have a figure.
 */
export type EnergyConsumptionTotal =
  | { state: "empty" }
  | { state: "loading"; meters: number }
  | { state: "complete"; meters: number; totalKwh: number }
  | { state: "incomplete"; meters: number; withFigure: number };

/** One entry per meter on the page; `null` while that meter's figure is still being computed. */
export function energyConsumptionTotal(
  results: readonly (EnergyConsumptionResult | null)[],
): EnergyConsumptionTotal {
  const meters = results.length;
  if (meters === 0) return { state: "empty" };
  if (results.some((result) => result === null)) return { state: "loading", meters };
  const figures = results.flatMap((result) =>
    result !== null &&
    result.status === "ready" &&
    result.valueKwh !== null &&
    Number.isFinite(result.valueKwh)
      ? [result.valueKwh]
      : [],
  );
  if (figures.length < meters) return { state: "incomplete", meters, withFigure: figures.length };
  return { state: "complete", meters, totalKwh: figures.reduce((sum, value) => sum + value, 0) };
}
