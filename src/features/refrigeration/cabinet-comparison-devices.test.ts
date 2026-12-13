import { describe, expect, it } from "vitest";

import { liveChannelKey } from "@/features/live/live-telemetry";
import type { TelemetrySample } from "@/lib/telemetry/types";

import { cabinetDeviceSeries } from "./cabinet-comparison";

function sample(node: string, equipment: string, channel: string, metric: string): TelemetrySample {
  return {
    event_id: `${node}-${equipment}-${channel}`,
    node_id: node,
    equipment_id: equipment,
    channel_id: channel,
    metric,
    unit: metric === "compressor.speed" ? "rpm" : "W",
    value: 1,
    quality: "valid",
    source: "test",
    captured_at: "2026-12-03T06:00:00Z",
    alarm: null,
    raw_value: null,
    raw_status: null,
  } as TelemetrySample;
}

describe("cabinetDeviceSeries (#2036)", () => {
  const catalog = [
    sample("edge-01", "EMBRACO-2", "2-compressor-speed", "compressor.speed"),
    sample("edge-01", "EMBRACO-2", "2-control-state", "refrigeration.control_state"),
    sample("edge-01", "SDM120M-1", "1-power", "electrical.power.active"),
    sample("edge-02", "SDM120M-1", "1-power", "electrical.power.active"),
  ];

  it("charts one metric of the devices linked to each cabinet, named «Вітрина · прилад», from the link time", () => {
    const series = cabinetDeviceSeries(
      [
        {
          id: "a",
          name: "Вітрина A",
          devices: [
            {
              nodeId: "edge-01",
              equipmentId: "SDM120M-1",
              label: "Лічильник",
              boundAt: "2026-12-01T10:00:00Z",
            },
          ],
        },
        {
          id: "b",
          name: "Вітрина B",
          devices: [
            {
              nodeId: "edge-01",
              equipmentId: "EMBRACO-2",
              label: "Компресор",
              boundAt: "2026-12-02T10:00:00Z",
            },
          ],
        },
      ],
      catalog,
      "electrical.power.active",
    );
    // only the meter on the linked node; the controller has no power series
    expect(series.keys).toEqual([liveChannelKey(catalog[2])]);
    expect(series.displayNames["edge-01/1-power"]).toBe("Вітрина A · Лічильник");
    expect(series.bounds.get(liveChannelKey(catalog[2]))).toBe(Date.parse("2026-12-01T10:00:00Z"));
    expect([...series.cabinetsWithSeries]).toEqual(["a"]);
  });

  it("finds the compressor speed of a linked controller and nothing for a cabinet without devices", () => {
    const series = cabinetDeviceSeries(
      [
        {
          id: "b",
          name: "Вітрина B",
          devices: [
            {
              nodeId: "edge-01",
              equipmentId: "EMBRACO-2",
              label: "Компресор",
              boundAt: "2026-12-02T10:00:00Z",
            },
          ],
        },
        { id: "c", name: "Вітрина C", devices: [] },
      ],
      catalog,
      "compressor.speed",
    );
    expect(series.keys).toEqual([liveChannelKey(catalog[0])]);
    expect(series.displayNames["edge-01/2-compressor-speed"]).toBe("Вітрина B · Компресор");
    expect(series.cabinetsWithSeries.has("c")).toBe(false);
  });
});
