import { describe, expect, it } from "vitest";

import type { EnergyConsumptionResult } from "./energy-consumption";
import { energyConsumptionTotal, type EnergyConsumptionTotalEntry } from "./energy-consumption-total";

const DAY = 24 * 60 * 60 * 1000;
const NOON = Date.parse("2026-12-05T12:00:00Z");

function entry(
  status: EnergyConsumptionResult["status"],
  valueKwh: number | null,
  toMs = NOON,
  fromMs = toMs - DAY,
): EnergyConsumptionTotalEntry {
  return { result: { status, valueKwh, startSample: null, endSample: null, message: null }, fromMs, toMs };
}

describe("total consumption of all meters (#2165)", () => {
  it("adds the figures when every meter has a confirmed one, a measured zero included", () => {
    expect(energyConsumptionTotal([entry("ready", 12.4), entry("ready", 0), entry("ready", 3.05)])).toEqual({
      state: "complete",
      meters: 3,
      totalKwh: 15.45,
    });
  });

  it("adds figures whose stretches differ by the seconds between two meters' readings", () => {
    expect(energyConsumptionTotal([entry("ready", 1, NOON), entry("ready", 2, NOON + 40_000)])).toEqual({
      state: "complete",
      meters: 2,
      totalKwh: 3,
    });
  });

  it("does not add «Сьогодні» of one meter to yesterday's «Сьогодні» of another", () => {
    const midnight = Date.parse("2026-12-06T00:00:00Z");
    expect(
      energyConsumptionTotal([
        // refreshed after midnight: today so far
        entry("ready", 0.1, midnight + 60_000, midnight),
        // not refreshed yet: the whole previous day
        entry("ready", 9.5, midnight - 30_000, midnight - DAY),
      ]),
    ).toEqual({ state: "different_periods", meters: 2 });
  });

  it("does not add a meter that stopped reporting hours ago to the others", () => {
    expect(
      energyConsumptionTotal([entry("ready", 4, NOON), entry("ready", 3, NOON - 3 * 60 * 60 * 1000)]),
    ).toEqual({ state: "different_periods", meters: 2 });
  });

  it("gives no number when one meter has a counter discontinuity", () => {
    expect(
      energyConsumptionTotal([entry("ready", 12.4), entry("discontinuity", null), entry("ready", 3)]),
    ).toEqual({ state: "incomplete", meters: 3, withFigure: 2 });
  });

  it("gives no number when a figure is missing, failed, or not a finite number", () => {
    expect(energyConsumptionTotal([entry("ready", 1), entry("unavailable", null)])).toEqual({
      state: "incomplete",
      meters: 2,
      withFigure: 1,
    });
    expect(energyConsumptionTotal([entry("ready", 1), entry("error", null, Number.NaN)])).toEqual({
      state: "incomplete",
      meters: 2,
      withFigure: 1,
    });
    expect(energyConsumptionTotal([entry("ready", 1), entry("ready", Number.NaN)])).toEqual({
      state: "incomplete",
      meters: 2,
      withFigure: 1,
    });
  });

  it("waits while any meter is still being computed, and is empty without meters", () => {
    expect(energyConsumptionTotal([entry("ready", 1), null])).toEqual({ state: "loading", meters: 2 });
    expect(energyConsumptionTotal([])).toEqual({ state: "empty" });
  });
});
