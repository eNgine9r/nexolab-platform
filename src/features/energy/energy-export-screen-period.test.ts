import { describe, expect, it } from "vitest";

import { energyExportScreenPeriod } from "./energy-export-screen-period";

describe("energyExportScreenPeriod (#2181)", () => {
  it("takes each rolling period of the chart as the same export period", () => {
    for (const preset of ["1h", "6h", "24h", "7d"] as const) {
      expect(energyExportScreenPeriod(preset, null)).toEqual({ kind: "preset", preset });
    }
  });

  it("takes the fixed window of the chart with its exact instants", () => {
    expect(
      energyExportScreenPeriod("custom", {
        from: "2026-08-18T23:00:00.000Z",
        to: "2026-08-19T01:00:00.000Z",
      }),
    ).toEqual({ kind: "window", from: "2026-08-18T23:00:00.000Z", to: "2026-08-19T01:00:00.000Z" });
  });

  it("gives nothing for a fixed period without a window, an unreadable or an empty window, or an unknown period", () => {
    expect(energyExportScreenPeriod("custom", null)).toBeNull();
    expect(
      energyExportScreenPeriod("custom", { from: "not a time", to: "2026-08-19T01:00:00.000Z" }),
    ).toBeNull();
    expect(
      energyExportScreenPeriod("custom", {
        from: "2026-08-19T01:00:00.000Z",
        to: "2026-08-19T01:00:00.000Z",
      }),
    ).toBeNull();
    expect(energyExportScreenPeriod("30d", null)).toBeNull();
  });
});
