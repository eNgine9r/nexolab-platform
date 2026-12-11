import { describe, expect, it } from "vitest";

import {
  MARKER_STATE_LABELS,
  compactSensorLabel,
  dixellCompactLabel,
  dixellReference,
  formatMarkerValue,
  markerState,
} from "./compact-sensor-label";

describe("compact sensor label (#2273)", () => {
  it.each([
    ["DIX-115-T01", "115-1"],
    ["DIX-115-T02", "115-2"],
    ["DIX-115-T03", "115-3"],
    ["DIX-115-T04", "115-4"],
    ["DIX-115-T05", "115-5"],
    ["DIX-115-T06", "115-6"],
    ["DIX-120-T01", "120-1"],
    ["DIX-120-T02", "120-2"],
    ["dix_115_t01", "115-1"],
    ["DIX115T1", "115-1"],
    [" DIX 115 T 1 ", "115-1"],
    ["К.115 · вхід 1", "115-1"],
    ["K.120 · вхід 2", "120-2"],
    ["К115 вхід 3", "115-3"],
    ["К.115, вх. 4", "115-4"],
    ["K.121 input 5", "121-5"],
    ["К.125-6", "125-6"],
  ])("%s → %s", (full, compact) => {
    expect(compactSensorLabel(full)).toBe(compact);
  });

  it("keeps other names as they are and never guesses a Dixell format", () => {
    for (const name of [
      "Датчик 6",
      "Камера продукту",
      "EMBRACO-2 · ambient",
      "SDM120M-1",
      "KK2-1",
      "К.115",
      "DIX-115",
      "DIX-0-T01",
      "DIX-115-T00",
      "rs485-sdm120:7-S01",
    ]) {
      expect(dixellCompactLabel(name)).toBeNull();
      expect(compactSensorLabel(name)).toBe(name);
    }
    expect(compactSensorLabel("  Камера продукту  ")).toBe("Камера продукту");
    expect(compactSensorLabel("")).toBe("");
  });

  it("is derived from the operator's name only, never from the Modbus address in the channel id", () => {
    // К.120 moved from address 7 to 31 (#2261): its channel id still carries 7, its name says 120
    expect(compactSensorLabel("К.120 · вхід 1")).toBe("120-1");
    expect(compactSensorLabel("rs485-sdm120:7-S01")).toBe("rs485-sdm120:7-S01");
  });
});

describe("Dixell reference (#2276)", () => {
  it("names the controller and input of a confirmed designation and nothing else", () => {
    expect(dixellReference("DIX-115-T01")).toEqual({ controller: 115, input: 1 });
    expect(dixellReference("К120 вхід 3")).toEqual({ controller: 120, input: 3 });
    expect(dixellReference("101-03")).toBeNull();
    expect(dixellReference("441")).toBeNull();
  });
});

describe("marker value (#2273)", () => {
  it.each([
    [21.44, "degC", "21.4°"],
    [-18.36, "degC", "-18.4°"],
    [-0.04, "degC", "0.0°"],
    [105.25, "degC", "105.3°"],
    [-105.25, "degC", "-105.3°"],
    [55.5, "percent", "55.5%"],
    [3.25, "bar(a)", "3.3 бар(а)"],
    [230.1, "V", "230.1 В"],
    [1234.4, "W", "1234 Вт"],
    [7, "rpm", "7.0 rpm"],
  ])("%d %s → %s", (value, unit, text) => {
    expect(formatMarkerValue(value, unit)).toBe(text);
  });

  it("shows «—» instead of a number when there is no value", () => {
    expect(formatMarkerValue(null)).toBe("—");
    expect(formatMarkerValue(Number.NaN)).toBe("—");
    expect(formatMarkerValue(null, "V")).toBe("—");
  });
});

describe("marker state (#2273)", () => {
  it.each([
    [{ value: 4.1, quality: "valid" }, "live"],
    [{ value: 4.1, quality: "good" }, "live"],
    [{ value: 4.1, quality: "warning" }, "warning"],
    [{ value: 4.1, quality: "uncertain" }, "warning"],
    [{ value: 9.4, quality: "alarm_high" }, "alarm"],
    [{ value: 22.5, quality: "unknown" }, "unverified"],
    [{ value: 22.5, quality: "" }, "unverified"],
    [{ value: 22.5, quality: "invalid" }, "unverified"],
    [{ value: null, quality: "stale" }, "stale"],
    [{ value: 4.1, quality: "stale" }, "stale"],
    [{ value: null, quality: "offline" }, "offline"],
    [{ value: null, quality: "communication_error" }, "offline"],
    [{ value: null, quality: "sensor_open" }, "fault"],
    [{ value: null, quality: "planned" }, "planned"],
    [{ value: null, quality: "valid" }, "no-data"],
    [null, "no-data"],
  ] as const)("%j → %s", (reading, kind) => {
    const result = markerState(reading);
    expect(result.kind).toBe(kind);
    expect(result.label).toBe(MARKER_STATE_LABELS[kind]);
  });
});
