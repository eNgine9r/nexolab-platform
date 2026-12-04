import { describe, expect, it } from "vitest";

import { energyMetricCaption, energySeriesDisplayUnit } from "./energy-series-selection";

describe("energy quantity captions (#2121)", () => {
  it("names a quantity in words with its screen unit", () => {
    expect(energyMetricCaption("electrical.voltage")).toBe("Напруга, В");
    expect(energyMetricCaption("electrical.power.active")).toBe("Активна потужність, Вт");
    expect(energyMetricCaption("electrical.energy.active")).toBe("Накопичена активна енергія, кВт·год");
    expect(energyMetricCaption("temperature.internal")).toBe("Температура лічильника, °C");
  });

  it("keeps the power factor a bare name and captions its axis with cos φ", () => {
    expect(energyMetricCaption("electrical.power_factor")).toBe("Коефіцієнт потужності");
    expect(energySeriesDisplayUnit("electrical.power_factor")).toBe("cos φ");
    expect(energySeriesDisplayUnit("electrical.power.reactive")).toBe("вар");
  });
});
