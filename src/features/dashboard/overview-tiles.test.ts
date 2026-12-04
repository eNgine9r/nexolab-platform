import { describe, expect, it } from "vitest";

import type { TelemetrySample } from "@/lib/telemetry/types";

import { overviewQualityLabel, overviewTileSamples, overviewTileState } from "./overview-tiles";

const NOW = Date.parse("2026-12-02T08:00:00Z");

function sample(channel_id: string, captured_at: string, quality: TelemetrySample["quality"] = "valid") {
  return {
    event_id: channel_id,
    node_id: "edge-01",
    equipment_id: channel_id.startsWith("rs485") ? "XJP60D-S:rs485-sdm120:1" : `K${channel_id.split("-")[0]}`,
    channel_id,
    metric: "temperature.probe",
    unit: "degC",
    value: quality === "valid" ? 4 : null,
    quality,
    source: "xjp60d",
    alarm: null,
    captured_at,
  } as TelemetrySample;
}

describe("Overview tiles show equipment that still reports (#2017)", () => {
  it("drops legacy channels silent for months and keeps live probes and current failures", () => {
    const tiles = overviewTileSamples(
      [
        sample("rs485-sdm120:1-S01", "2026-12-02T07:59:50Z"),
        sample("106-03", "2026-12-02T07:59:50Z", "communication_error"),
        sample("106-02", "2026-11-05T14:17:37Z", "communication_error"),
        sample("128-01", "2026-07-31T10:28:32Z", "communication_error"),
      ],
      NOW,
    );
    // the live section probe and a device failing right now stay; equipment silent for months leaves the grid
    expect(tiles.map((item) => item.channel_id)).toEqual(["rs485-sdm120:1-S01", "106-03"]);
  });
});

describe("Overview tile quality wording (#2023)", () => {
  it("shows plain operator words, never raw protocol codes", () => {
    expect(overviewQualityLabel("valid")).toBe("Норма");
    expect(overviewQualityLabel("sensor_error")).toBe("Помилка датчика");
    expect(overviewQualityLabel("communication_error")).toBe("Немає зв’язку");
    expect(overviewQualityLabel("unknown")).toBe("Якість невідома");
  });
});

describe("#2097 a tile never shows an outdated or invalid reading as current", () => {
  const now = Date.parse("2026-12-04T10:00:00Z");
  const reading = (capturedAt: string, quality: TelemetrySample["quality"] = "valid") =>
    ({
      event_id: "e",
      node_id: "edge-01",
      equipment_id: "XJP60D-S:rs485:1",
      channel_id: "rs485:1-S06",
      metric: "temperature.probe",
      unit: "degC",
      value: 3.2,
      quality,
      alarm: null,
      captured_at: capturedAt,
    }) as TelemetrySample;

  it("is current and «Норма» while fresh", () => {
    expect(overviewTileState(reading("2026-12-04T09:59:50Z"), now)).toEqual({
      current: true,
      problem: false,
      stale: false,
      label: "Норма",
    });
  });

  it("is «Застаріло» with its age once older than the freshness threshold", () => {
    const state = overviewTileState(reading("2026-12-04T09:48:00Z"), now);
    expect(state).toMatchObject({ current: false, stale: true, label: "Застаріло · 12 хв тому" });
    expect(overviewTileState(reading("2026-12-04T07:00:00Z"), now).label).toBe("Застаріло · 3 год тому");
  });

  it("keeps the last alarm visible when the reading becomes stale", () => {
    const alarmed = { ...reading("2026-12-04T09:48:00Z"), alarm: "high" } as TelemetrySample;
    expect(overviewTileState(alarmed, now)).toMatchObject({ current: false, stale: true, problem: true });
  });

  it("reports a sensor error as a problem, never as a value", () => {
    expect(overviewTileState(reading("2026-12-04T09:59:50Z", "sensor_error"), now)).toMatchObject({
      current: false,
      problem: true,
      label: "Помилка датчика",
    });
  });
});
