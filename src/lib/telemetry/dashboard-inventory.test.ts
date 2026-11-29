import { describe, expect, it } from "vitest";

import type { TelemetrySample } from "./types";
import { channelStatusCategory, channelStatusCounts, deriveTelemetryInventory } from "./dashboard-inventory";

function sample(
  eventId: string,
  nodeId: string,
  equipmentId: string,
  channelId: string,
  quality: TelemetrySample["quality"] = "valid",
): TelemetrySample {
  return {
    event_id: eventId,
    node_id: nodeId,
    captured_at: `2026-07-26T07:00:0${eventId.at(-1) ?? "0"}Z`,
    metric: "temperature.probe",
    value: quality === "valid" ? 4.2 : null,
    unit: "degC",
    quality,
    source: "test",
    equipment_id: equipmentId,
    channel_id: channelId,
    alarm: null,
    raw_value: null,
    raw_status: null,
  };
}

describe("deriveTelemetryInventory", () => {
  it("groups API records by real nodes, equipment and channels", () => {
    const inventory = deriveTelemetryInventory(
      [
        sample("event-1", "edge-01", "K106", "106-03"),
        sample("event-2", "edge-01", "K106", "106-04", "sensor_error"),
        sample("event-3", "edge-02", "M200", "voltage"),
      ],
      "live",
    );

    expect(inventory.nodes).toEqual([
      expect.objectContaining({
        nodeId: "edge-01",
        state: "warning",
        equipmentCount: 1,
        channelCount: 2,
        validCount: 1,
        issueCount: 1,
      }),
      expect.objectContaining({
        nodeId: "edge-02",
        state: "online",
        equipmentCount: 1,
        channelCount: 1,
      }),
    ]);
    expect(inventory.equipment).toEqual([
      expect.objectContaining({ equipmentId: "K106", nodeId: "edge-01", channelCount: 2 }),
      expect.objectContaining({ equipmentId: "M200", nodeId: "edge-02", channelCount: 1 }),
    ]);
  });

  it("marks all discovered nodes offline when the transport is offline", () => {
    const inventory = deriveTelemetryInventory([sample("event-1", "edge-01", "K106", "106-03")], "offline");
    expect(inventory.nodes[0]?.state).toBe("offline");
  });
});

describe("channel status categories (#1853)", () => {
  it("maps the latest-value contract to distinct categories with the alarm first", () => {
    expect(channelStatusCategory({ quality: "valid", alarm: null })).toBe("active");
    expect(channelStatusCategory({ quality: "sensor_error", alarm: null })).toBe("sensor_error");
    expect(channelStatusCategory({ quality: "communication_error", alarm: null })).toBe(
      "communication_error",
    );
    expect(channelStatusCategory({ quality: "unknown", alarm: null })).toBe("unknown");
    expect(channelStatusCategory({ quality: "valid", alarm: "high" })).toBe("out_of_limits");
    expect(channelStatusCategory({ quality: "sensor_error", alarm: "low" })).toBe("out_of_limits");
  });

  it("counts every latest value in exactly one category", () => {
    const samples = [
      sample("event-1", "edge-01", "K106", "a"),
      sample("event-2", "edge-01", "K106", "b", "sensor_error"),
      sample("event-3", "edge-01", "K106", "c", "communication_error"),
      { ...sample("event-4", "edge-01", "K106", "d"), alarm: "high" as const },
    ];
    const counts = channelStatusCounts(samples);
    expect(counts).toEqual({
      active: 1,
      out_of_limits: 1,
      sensor_error: 1,
      communication_error: 1,
      unknown: 0,
    });
    const node = deriveTelemetryInventory(samples, "live").nodes[0];
    expect(node.statusCounts).toEqual(counts);
    expect(Object.values(counts).reduce((a, b) => a + b, 0)).toBe(node.validCount + node.issueCount);
  });
});
