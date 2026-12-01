import { describe, expect, it } from "vitest";

import { liveChannelKey } from "@/features/live/live-telemetry";
import type { TelemetrySample } from "@/lib/telemetry/types";

import { boundTelemetryToCabinet, cabinetSeriesBounds, cabinetSeriesKeys } from "./cabinet-series";
import type { LiveTelemetryModel } from "@/hooks/use-live-telemetry";

function sample(node_id: string, channel_id: string, metric = "temperature.probe"): TelemetrySample {
  return {
    event_id: `${node_id}-${channel_id}-${metric}`,
    node_id,
    equipment_id: "K106",
    channel_id,
    metric,
    unit: "degC",
    value: 4,
    quality: "valid",
    captured_at: "2026-12-01T08:00:00Z",
  } as TelemetrySample;
}

const open = (nodeId: string, channelId: string) => ({ nodeId, channelId, unboundAt: null });

describe("cabinet chart series (#1955)", () => {
  it("selects the live series of the cabinet sensors", () => {
    const catalog = [sample("edge-01", "106-03"), sample("edge-01", "106-04"), sample("edge-01", "200")];
    expect(cabinetSeriesKeys([open("edge-01", "106-03"), open("edge-01", "106-04")], catalog)).toEqual(
      [liveChannelKey(catalog[0]), liveChannelKey(catalog[1])].sort(),
    );
  });

  it("matches a channel alone only when it is unique, and ignores removed sensors", () => {
    const catalog = [sample("edge-01", "106-03"), sample("edge-02", "7"), sample("edge-03", "7")];
    expect(cabinetSeriesKeys([open("kk1", "106-03")], catalog)).toEqual([liveChannelKey(catalog[0])]);
    expect(cabinetSeriesKeys([open("kk1", "7")], catalog)).toEqual([]);
    expect(
      cabinetSeriesKeys(
        [{ nodeId: "edge-01", channelId: "106-03", unboundAt: "2026-11-30T00:00:00Z" }],
        catalog,
      ),
    ).toEqual([]);
  });
});

describe("cabinet history bounds (#1955 review)", () => {
  it("drops readings taken before the sensor was added to the cabinet", () => {
    const catalog = [sample("edge-01", "106-03")];
    const bounds = cabinetSeriesBounds(
      [{ nodeId: "edge-01", channelId: "106-03", unboundAt: null, boundAt: "2026-12-01T08:00:00Z" }],
      catalog,
    );
    const before = { ...catalog[0], event_id: "old", captured_at: "2026-12-01T07:59:00Z" };
    const after = { ...catalog[0], event_id: "new", captured_at: "2026-12-01T08:01:00Z" };
    const statistics = (_key: string, fromMs: number) => ({ fromMs }) as never;
    const bounded = boundTelemetryToCabinet(
      { historySamples: [before, after], intervalStatistics: statistics } as unknown as LiveTelemetryModel,
      bounds,
    );
    expect(bounded.historySamples.map((item) => item.event_id)).toEqual(["new"]);
    const key = liveChannelKey(catalog[0]);
    expect(bounded.intervalStatistics!(key, 0, Date.parse("2026-12-01T09:00:00Z"))).toEqual({
      fromMs: Date.parse("2026-12-01T08:00:00Z"),
    });
    expect(bounded.intervalStatistics!(key, 0, Date.parse("2026-12-01T07:00:00Z"))).toBeNull();
  });
});
