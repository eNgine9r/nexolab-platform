import { describe, expect, it } from "vitest";

import type { TelemetrySample } from "@/lib/telemetry/types";

import {
  isOperatorEmbracoTemperature,
  savedDashboardChannelLabel,
  savedDashboardDisplaySample,
  savedDashboardSeriesLabel,
  savedDashboardSeriesNames,
  savedDashboardSeriesTechnical,
  savedDashboardSeriesUnit,
} from "./embraco-series";
import type { LiveDashboardItem } from "./types";

const cabinet: LiveDashboardItem = {
  id: "cabinet",
  position: 1,
  channel_ref_id: null,
  node_id: "edge-01",
  equipment_id: "EMBRACO-2",
  channel_id: "2-cabinet-temperature",
  metric: "temperature.cabinet",
  native_unit: "degC",
  visualization: "line",
  color: "#00C6E0",
  display_unit: "degC",
};

const sample: TelemetrySample = {
  event_id: "sample-1",
  node_id: "edge-01",
  equipment_id: "EMBRACO-2",
  channel_id: "2-cabinet-temperature",
  metric: "temperature.cabinet",
  captured_at: "2026-11-19T19:12:20Z",
  value: null,
  raw_value: 65507,
  unit: "degC",
  quality: "unknown",
  source: "embraco-sync",
  alarm: null,
  raw_status: null,
};

describe("operator Embraco saved dashboard display", () => {
  it("shows explicitly operator-derived signed16 Celsius only for exact installed probe", () => {
    expect(savedDashboardSeriesLabel(cabinet)).toBe("Температура в об’ємі");
    expect(savedDashboardChannelLabel(cabinet)).toBe("Температура в об’ємі");
    expect(savedDashboardChannelLabel({ ...cabinet, node_id: "edge-02" })).toBe("2-cabinet-temperature");
    expect(
      savedDashboardChannelLabel({ ...cabinet, channel_id: "106-03", metric: "temperature.probe" }),
    ).toBe("106-03");
    expect(savedDashboardSeriesUnit(cabinet)).toBe("°C");
    expect(isOperatorEmbracoTemperature(cabinet)).toBe(true);
    expect(savedDashboardDisplaySample(cabinet, sample)).toEqual({
      value: -0.29,
      unit: "°C",
      operatorDerived: true,
    });
    expect(sample.value).toBeNull();
    expect(sample.quality).toBe("unknown");
    expect(sample.raw_value).toBe(65507);
  });

  it("shows exact defrost and RPM channels using their independent units", () => {
    const defrost = {
      ...cabinet,
      channel_id: "2-evaporator-temperature",
      metric: "temperature.evaporator",
    };
    const rpm = {
      ...cabinet,
      channel_id: "2-compressor-speed",
      metric: "compressor.speed",
      native_unit: "rpm",
    };
    expect(savedDashboardSeriesLabel(defrost)).toBe("Датчик відтайки");
    expect(
      savedDashboardDisplaySample(defrost, {
        ...sample,
        channel_id: defrost.channel_id,
        metric: defrost.metric,
        raw_value: 65468,
      })?.value,
    ).toBe(-0.68);
    expect(isOperatorEmbracoTemperature(rpm)).toBe(false);
    expect(savedDashboardSeriesLabel(rpm)).toBe("Обороти компресора");
    expect(
      savedDashboardDisplaySample(rpm, {
        ...sample,
        channel_id: rpm.channel_id,
        metric: rpm.metric,
        raw_value: 2198,
        value: 2198,
        unit: "rpm",
        quality: "valid",
      }),
    ).toEqual({ value: 2198, unit: "rpm", operatorDerived: false });
  });

  it("rejects forged scope, noncommissioned channels, missing raw and communication errors", () => {
    // #1852: a noncommissioned channel gets the automatic short name, never the Embraco operator name
    expect(savedDashboardSeriesLabel({ ...cabinet, channel_id: "2-evaporator-2-temperature" })).not.toBe(
      "Датчик відтайки",
    );
    for (const candidate of [
      { ...cabinet, node_id: "other-node" },
      { ...cabinet, equipment_id: "EMBRACO-3" },
      { ...cabinet, channel_ref_id: "some-registry-row" },
      { ...cabinet, channel_id: "2-evaporator-2-temperature" },
      { ...cabinet, metric: "temperature.ambient" },
    ]) {
      expect(isOperatorEmbracoTemperature(candidate)).toBe(false);
      expect(savedDashboardDisplaySample(candidate, sample)).toBeNull();
    }
    expect(savedDashboardDisplaySample(cabinet, { ...sample, raw_value: null })).toBeNull();
    expect(savedDashboardDisplaySample(cabinet, { ...sample, quality: "communication_error" })).toBeNull();
    expect(savedDashboardDisplaySample(cabinet, { ...sample, raw_value: 65536 })).toBeNull();
    expect(savedDashboardDisplaySample(cabinet, { ...sample, source: "different" })).toBeNull();
  });
});

describe("#1852 saved dashboard operator names", () => {
  const item = (id: string, channel: string, equipment: string, metric = "temperature.probe") => ({
    id,
    position: 0,
    channel_ref_id: null,
    node_id: "edge-01",
    equipment_id: equipment,
    channel_id: channel,
    metric,
    native_unit: "degC",
    visualization: "line" as const,
    color: null,
    display_unit: null,
  });

  it("names series by user, then commissioned, then automatic name and keeps technical IDs out of labels", () => {
    const names = savedDashboardSeriesNames(
      [item("a", "106-03", "K106"), item("b", "106-04", "K106"), item("c", "107-S06", "XJP60D-7")].map(
        (entry) => ({
          item: entry,
        }),
      ),
      {
        userNames: { "edge-01/106-03": "Верхня полиця" },
        commissionedNames: { "edge-01/106-04": "Нижня полиця" },
      },
    );
    expect(names.get("a")).toBe("Верхня полиця");
    expect(names.get("b")).toBe("Нижня полиця");
    expect(names.get("c")).toBe("Датчик 6");
    for (const label of names.values()) expect(label).not.toMatch(/106-0|107-S06/);
  });

  it("adds the device only when equal names would otherwise collide", () => {
    const names = savedDashboardSeriesNames(
      [item("a", "1-S06", "XJP60D-1"), item("b", "2-S06", "XJP60D-2")].map((entry) => ({ item: entry })),
    );
    expect(names.get("a")).not.toBe(names.get("b"));
    expect(names.get("a")).toMatch(/^Датчик 6 · /);
  });

  it("finds the user's name of a registered item through its telemetry (#2107 review)", () => {
    const registered = {
      ...item("r", "106-03", "K106"),
      channel_ref_id: "registry-row",
      node_id: null,
      equipment_id: null,
    };
    const names = savedDashboardSeriesNames(
      [{ item: registered, latest: { node_id: "edge-01", equipment_id: "K106" } }],
      { userNames: { "edge-01/106-03": "Верхня полиця" } },
    );
    expect(names.get("r")).toBe("Верхня полиця");
  });

  it("keeps Embraco names below the user's name and disambiguates them (#2107 review)", () => {
    const evaporator = {
      ...cabinet,
      id: "e",
      channel_id: "2-evaporator-temperature",
      metric: "temperature.evaporator",
    };
    const other = { ...item("o", "106-03", "K106"), id: "o" };
    const names = savedDashboardSeriesNames([{ item: evaporator }, { item: other }], {
      userNames: { "edge-01/106-03": "Датчик відтайки" },
    });
    expect(names.get("e")).not.toBe(names.get("o"));
    expect(names.get("e")).toMatch(/^Датчик відтайки · /);
    expect(
      savedDashboardSeriesNames([{ item: evaporator }], {
        userNames: { "edge-01/2-evaporator-temperature": "Випарник камери" },
      }).get("e"),
    ).toBe("Випарник камери");
  });

  it("keeps the technical identity for tooltips", () => {
    expect(savedDashboardSeriesTechnical(item("a", "106-03", "K106"))).toBe(
      "K106 · 106-03 · temperature.probe",
    );
  });
});
