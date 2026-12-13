import { describe, expect, it } from "vitest";

import { chartSeriesKey, type ChartSeriesIdentity } from "./domain";
import { createBenchmarkScene } from "./fixtures";
import {
  axisUnitLabel,
  buildChartYAxisModel,
  chartYAxisId,
  displayUnit,
  groupCompatibleChartUnits,
  partitionChartSeriesByAxisBudget,
  valueUnitLabel,
  valueWithUnit,
} from "./units";

function identity(channelId: string, metric: string, nativeUnit: string): ChartSeriesIdentity {
  return { nodeId: "edge", equipmentId: "equipment", channelId, metric, nativeUnit };
}

function mixedSeries(definitions: Array<{ channelId: string; metric: string; unit: string }>) {
  const scene = createBenchmarkScene(definitions.length);
  return scene.series.map((series, index) => ({
    ...series,
    identity: {
      ...series.identity,
      equipmentId: "meter-01",
      channelId: definitions[index].channelId,
      metric: definitions[index].metric,
      nativeUnit: definitions[index].unit,
    },
  }));
}

describe("screen unit vocabulary (#2121)", () => {
  it("shows one vocabulary for electrical, pressure and speed units", () => {
    expect(["W", "kW", "kWh", "V", "A", "Hz", "var", "VA"].map(displayUnit)).toEqual([
      "Вт",
      "кВт",
      "кВт·год",
      "В",
      "А",
      "Гц",
      "вар",
      "ВА",
    ]);
    expect(["degC", "bar", "kPa", "rpm", "uA"].map(displayUnit)).toEqual([
      "°C",
      "бар",
      "кПа",
      "об/хв",
      "мкА",
    ]);
  });

  it("keeps an unknown unit as it is", () => {
    expect(displayUnit("°C")).toBe("°C");
    expect(displayUnit("%RH")).toBe("%RH");
    expect(displayUnit("m3/h")).toBe("m3/h");
  });

  it("shows the power factor as a bare number and captions its axis with cos φ", () => {
    expect(valueWithUnit("0.98", "ratio")).toBe("0.98");
    expect(valueWithUnit("230.1", "V")).toBe("230.1 В");
    expect(axisUnitLabel("ratio")).toBe("cos φ");
    expect(axisUnitLabel("V")).toBe("В");
    expect(valueUnitLabel("ratio")).toBe("");
    expect(valueUnitLabel("kWh")).toBe("кВт·год");
    // a generic «name · unit» caption never gets an empty unit and a dangling separator
    expect(displayUnit("ratio")).toBe("ratio");
  });

  it("does not change axis grouping: the identity keeps the machine code", () => {
    const groups = groupCompatibleChartUnits([identity("power", "electrical.power.active", "W")]);
    expect(groups[0].nativeUnit).toBe("W");
    expect(groups[0].id).toBe(chartYAxisId(identity("power", "electrical.power.active", "W")));
  });
});

describe("compatible chart unit grouping", () => {
  it("groups identical temperature units deterministically", () => {
    const groups = groupCompatibleChartUnits([
      identity("b", "temperature.probe", "°C"),
      identity("a", "temperature.probe", "°C"),
    ]);
    expect(groups).toHaveLength(1);
    expect(groups[0].series.map((item) => item.channelId)).toEqual(["a", "b"]);
  });

  it("separates incompatible physical quantities", () => {
    const groups = groupCompatibleChartUnits([
      identity("temperature", "temperature.probe", "°C"),
      identity("pressure", "pressure", "kPa"),
      identity("voltage", "voltage", "V"),
      identity("current", "current", "A"),
    ]);
    expect(groups.map((group) => group.physicalQuantity).sort()).toEqual([
      "current",
      "pressure",
      "temperature",
      "voltage",
    ]);
  });

  it("does not mix cumulative energy with instantaneous active power", () => {
    const groups = groupCompatibleChartUnits([
      identity("power", "active_power", "kW"),
      identity("energy", "active_energy", "kWh"),
    ]);
    expect(groups).toHaveLength(2);
    expect(groups.map((group) => group.physicalQuantity)).toContain("active_power");
    expect(groups.map((group) => group.physicalQuantity)).toContain("cumulative_energy");
  });

  it("does not perform implicit conversion between compatible quantities", () => {
    const groups = groupCompatibleChartUnits([
      identity("celsius", "temperature.probe", "°C"),
      identity("fahrenheit", "temperature.probe", "°F"),
    ]);
    expect(groups).toHaveLength(2);
  });

  it("keeps deterministic V/A/W axis identities across hide, show and solo", () => {
    const series = mixedSeries([
      { channelId: "voltage", metric: "electrical.voltage", unit: "V" },
      { channelId: "current", metric: "electrical.current", unit: "A" },
      { channelId: "power", metric: "electrical.active_power", unit: "W" },
    ]);
    const initial = buildChartYAxisModel(series);
    const initialAxisIds = initial.allAxes.map((axis) => axis.id);

    for (const item of series) {
      expect(initial.axisIdBySeriesKey.get(chartSeriesKey(item.identity))).toBe(chartYAxisId(item.identity));
    }

    const hidden = buildChartYAxisModel(series.map((item, index) => ({ ...item, visible: index !== 1 })));
    expect(hidden.allAxes.map((axis) => axis.id)).toEqual(initialAxisIds);
    expect(hidden.visibleAxes.map((axis) => axis.id)).not.toContain(chartYAxisId(series[1].identity));

    const restored = buildChartYAxisModel(series.map((item) => ({ ...item, visible: true })));
    expect(restored.visibleAxes.map((axis) => axis.id)).toEqual(initial.visibleAxes.map((axis) => axis.id));

    const solo = buildChartYAxisModel(series.map((item, index) => ({ ...item, visible: index === 2 })));
    expect(solo.visibleAxes.map((axis) => axis.id)).toEqual([chartYAxisId(series[2].identity)]);
  });

  it("partitions more than five axes without mixing equipment-scene axis budgets", () => {
    const series = mixedSeries([
      { channelId: "voltage", metric: "electrical.voltage", unit: "V" },
      { channelId: "current", metric: "electrical.current", unit: "A" },
      { channelId: "power", metric: "electrical.active_power", unit: "W" },
      { channelId: "frequency", metric: "electrical.frequency", unit: "Hz" },
      { channelId: "energy", metric: "electrical.energy", unit: "kWh" },
      { channelId: "factor", metric: "electrical.power_factor", unit: "PF" },
    ]);

    const partitions = partitionChartSeriesByAxisBudget(series);
    expect(partitions).toHaveLength(2);
    expect(partitions.map((partition) => buildChartYAxisModel(partition).allAxes.length)).toEqual([5, 1]);
    expect(partitions[0].map((item) => item.identity.channelId)).toEqual([
      "voltage",
      "current",
      "power",
      "frequency",
      "energy",
    ]);
    expect(partitions[1].map((item) => item.identity.channelId)).toEqual(["factor"]);
    expect(partitions.flatMap((partition) => partition)).toHaveLength(series.length);
  });
});
