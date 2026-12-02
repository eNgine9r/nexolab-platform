import { describe, expect, it } from "vitest";

import type { TelemetrySample } from "@/lib/telemetry/types";

import { overviewQualityLabel, overviewTileSamples } from "./overview-tiles";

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
