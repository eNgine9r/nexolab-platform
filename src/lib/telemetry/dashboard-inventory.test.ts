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

const NOW = Date.parse("2026-07-26T07:00:10Z"); // every fixture value is a few seconds old

describe("deriveTelemetryInventory", () => {
  it("groups API records by real nodes, equipment and channels", () => {
    const inventory = deriveTelemetryInventory(
      [
        sample("event-1", "edge-01", "K106", "106-03"),
        sample("event-2", "edge-01", "K106", "106-04", "sensor_error"),
        sample("event-3", "edge-02", "M200", "voltage"),
      ],
      "live",
      NOW,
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
    const inventory = deriveTelemetryInventory(
      [sample("event-1", "edge-01", "K106", "106-03")],
      "offline",
      NOW,
    );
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
    const counts = channelStatusCounts(samples, NOW);
    expect(counts).toEqual({
      active: 1,
      out_of_limits: 1,
      disconnected: 0,
      communication_error: 1,
      sensor_error: 1,
      stale: 0,
      unknown: 0,
    });
    const node = deriveTelemetryInventory(samples, "live", NOW).nodes[0];
    expect(node.statusCounts).toEqual(counts);
    expect(Object.values(counts).reduce((a, b) => a + b, 0)).toBe(node.validCount + node.issueCount);
  });
});

describe("freshness categories (#1853)", () => {
  const later = NOW + 5 * 60_000; // five minutes after the fixtures

  it("a valid value past its freshness threshold is stale, never a correct current value", () => {
    const fresh = {
      ...sample("event-1", "edge-01", "K106", "a"),
      captured_at: new Date(later - 5_000).toISOString(),
    };
    const old = sample("event-2", "edge-01", "K106", "b");
    const counts = channelStatusCounts([fresh, old], later);
    expect(counts.stale).toBe(1);
    expect(counts.active).toBe(1);
    const node = deriveTelemetryInventory([fresh, old], "live", later).nodes[0];
    expect(node.validCount).toBe(1);
    expect(node.issueCount).toBe(1);
    expect(node.state).toBe("warning");
  });

  it("an equipment whose every channel is stale is disconnected; alarms still come first", () => {
    const silent = [sample("event-1", "edge-01", "K106", "a"), sample("event-2", "edge-01", "K106", "b")];
    const alarm = { ...sample("event-3", "edge-01", "K106", "c"), alarm: "high" as const };
    const counts = channelStatusCounts([...silent, alarm], later);
    expect(counts.disconnected).toBe(2);
    expect(counts.out_of_limits).toBe(1);
    expect(counts.stale).toBe(0);
  });

  it("uses the caller's learned freshness (observed cadence) instead of the 30 s default", () => {
    const slow = sample("event-1", "edge-01", "K106", "a"); // 5 min old, but on time for a slow channel
    const counts = channelStatusCounts([slow], later, () => true);
    expect(counts.active).toBe(1);
    expect(counts.stale + counts.disconnected).toBe(0);
    expect(channelStatusCounts([slow], later, () => false).disconnected).toBe(1);
  });

  it("without a clock only quality and alarm are judged (no invented staleness)", () => {
    expect(
      channelStatusCategory({ quality: "valid", alarm: null, captured_at: "2000-01-01T00:00:00Z" }),
    ).toBe("active");
  });
});
