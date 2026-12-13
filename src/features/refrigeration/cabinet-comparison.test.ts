import { describe, expect, it } from "vitest";

import { liveChannelKey } from "@/features/live/live-telemetry";
import type { TelemetrySample } from "@/lib/telemetry/types";

import {
  MAX_COMPARED_CABINETS,
  cabinetComparisonSeries,
  parseComparedCabinetIds,
  toggleComparedCabinet,
} from "./cabinet-comparison";

function sample(
  node_id: string,
  channel_id: string,
  metric = "temperature.probe",
  unit = "degC",
): TelemetrySample {
  return {
    event_id: `${node_id}-${channel_id}-${metric}`,
    node_id,
    equipment_id: "K106",
    channel_id,
    metric,
    unit,
    value: 4,
    quality: "valid",
    captured_at: "2026-12-01T08:00:00Z",
  } as TelemetrySample;
}

const binding = (
  channelId: string,
  label: string,
  boundAt = "2026-11-01T00:00:00Z",
  unboundAt: string | null = null,
) => ({
  nodeId: "edge-01",
  channelId,
  label,
  boundAt,
  unboundAt,
});

describe("multi-cabinet temperature comparison (#1950)", () => {
  const catalog = [
    sample("edge-01", "101-04"),
    sample("edge-01", "101-05"),
    sample("edge-01", "102-01"),
    sample("edge-01", "102-01", "relative_humidity", "%"),
    sample("edge-01", "E1", "active_power", "W"),
  ];

  it("puts the temperature sensors of every selected cabinet on one chart, named by cabinet", () => {
    const series = cabinetComparisonSeries(
      [
        { id: "a", name: "Вітрина 1", bindings: [binding("101-04", "Верх"), binding("101-05", "Низ")] },
        { id: "b", name: "Вітрина 2", bindings: [binding("102-01", " "), binding("E1", "Лічильник")] },
      ],
      catalog,
    );
    expect(series.keys).toEqual([catalog[0], catalog[1], catalog[2]].map(liveChannelKey).sort());
    expect(series.displayNames).toEqual({
      "edge-01/101-04": "Вітрина 1 · Верх",
      "edge-01/101-05": "Вітрина 1 · Низ",
      "edge-01/102-01": "Вітрина 2 · Датчик 1", // #1852: short automatic name for an unnamed sensor
    });
    expect([...series.cabinetsWithSeries]).toEqual(["a", "b"]);
  });

  it("ignores removed sensors and starts each series when its sensor was added", () => {
    const series = cabinetComparisonSeries(
      [
        {
          id: "a",
          name: "Вітрина 1",
          bindings: [
            binding("101-04", "Верх", "2026-11-20T10:00:00Z"),
            binding("101-05", "Низ", "2026-11-01T00:00:00Z", "2026-11-02T00:00:00Z"),
          ],
        },
      ],
      catalog,
    );
    expect(series.keys).toEqual([liveChannelKey(catalog[0])]);
    expect(series.bounds.get(liveChannelKey(catalog[0]))).toBe(Date.parse("2026-11-20T10:00:00Z"));
  });

  it("shares the chart's series limit across cabinets instead of dropping a cabinet", () => {
    const many = Array.from({ length: 5 }, (_, index) => sample("edge-01", `201-0${index + 1}`));
    const series = cabinetComparisonSeries(
      [
        {
          id: "a",
          name: "Вітрина 1",
          bindings: many.map((item) => binding(item.channel_id, item.channel_id)),
        },
        { id: "b", name: "Вітрина 2", bindings: [binding("102-01", "Середина")] },
      ],
      [...catalog, ...many],
      3,
    );
    expect(series.totalSeries).toBe(6);
    expect(series.keys).toHaveLength(3);
    expect(series.keys).toContain(liveChannelKey(catalog[2]));
    expect([...series.cabinetsWithSeries].sort()).toEqual(["a", "b"]);
  });

  it("is empty for cabinets without temperature sensors", () => {
    expect(cabinetComparisonSeries([{ id: "c", name: "Порожня", bindings: [] }], catalog).keys).toEqual([]);
  });

  it("reads unique cabinet ids from the URL and caps the selection", () => {
    const params = new URLSearchParams();
    for (const id of ["a", " a", "", "b", ...Array.from({ length: 12 }, (_, index) => `x${index}`)]) {
      params.append("cabinet", id);
    }
    const ids = parseComparedCabinetIds(params);
    expect(ids.slice(0, 3)).toEqual(["a", "b", "x0"]);
    expect(ids).toHaveLength(MAX_COMPARED_CABINETS);
    expect(toggleComparedCabinet(ids, "new")).toEqual(ids);
    expect(toggleComparedCabinet(["a", "b"], "a")).toEqual(["b"]);
    expect(toggleComparedCabinet(["a"], "b")).toEqual(["a", "b"]);
  });
});
