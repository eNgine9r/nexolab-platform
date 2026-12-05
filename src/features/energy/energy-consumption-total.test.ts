import { describe, expect, it } from "vitest";

import type { EnergyConsumptionResult } from "./energy-consumption";
import { energyConsumptionTotal } from "./energy-consumption-total";

function result(status: EnergyConsumptionResult["status"], valueKwh: number | null): EnergyConsumptionResult {
  return { status, valueKwh, startSample: null, endSample: null, message: null };
}

describe("total consumption of all meters (#2165)", () => {
  it("adds the figures when every meter has a confirmed one, a measured zero included", () => {
    expect(
      energyConsumptionTotal([result("ready", 12.4), result("ready", 0), result("ready", 3.05)]),
    ).toEqual({
      state: "complete",
      meters: 3,
      totalKwh: 15.45,
    });
  });

  it("gives no number when one meter has a counter discontinuity", () => {
    expect(
      energyConsumptionTotal([result("ready", 12.4), result("discontinuity", null), result("ready", 3)]),
    ).toEqual({ state: "incomplete", meters: 3, withFigure: 2 });
  });

  it("gives no number when a figure is missing, failed, or not a finite number", () => {
    expect(energyConsumptionTotal([result("ready", 1), result("unavailable", null)])).toEqual({
      state: "incomplete",
      meters: 2,
      withFigure: 1,
    });
    expect(energyConsumptionTotal([result("ready", 1), result("error", null)])).toEqual({
      state: "incomplete",
      meters: 2,
      withFigure: 1,
    });
    expect(energyConsumptionTotal([result("ready", 1), result("ready", Number.NaN)])).toEqual({
      state: "incomplete",
      meters: 2,
      withFigure: 1,
    });
  });

  it("waits while any meter is still being computed, and is empty without meters", () => {
    expect(energyConsumptionTotal([result("ready", 1), null])).toEqual({ state: "loading", meters: 2 });
    expect(energyConsumptionTotal([])).toEqual({ state: "empty" });
  });
});
