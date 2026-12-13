import { describe, expect, it, vi } from "vitest";

import {
  assessCounterContinuity,
  energyCheckpoints,
  deriveEnergyConsumption,
  loadEnergyConsumption,
  resolveEnergyConsumptionWindow,
} from "@/features/energy/energy-consumption";
import { ENERGY_METERS } from "@/features/energy/energy-telemetry";
import type { CommissionedEnergyMeter } from "@/features/energy/energy-commissioned-meters";
import type { TelemetryAdapter, TelemetrySample } from "@/lib/telemetry/types";

const meter = ENERGY_METERS[0];

function sample(eventId: string, capturedAt: string, value: number): TelemetrySample {
  return {
    event_id: eventId,
    node_id: "edge-01",
    captured_at: capturedAt,
    metric: "electrical.energy.active",
    value,
    unit: "kWh",
    quality: "valid",
    source: "modbus",
    equipment_id: meter.equipmentId,
    channel_id: "200-energy-active",
    alarm: null,
    raw_value: Math.round(value * 100),
    raw_status: null,
  };
}

describe("energy consumption windows", () => {
  it("resolves local calendar and rolling presets", () => {
    const now = new Date(2026, 7, 17, 20, 16, 0);
    const today = resolveEnergyConsumptionWindow("today", now)!;
    expect([today.from.getFullYear(), today.from.getMonth(), today.from.getDate()]).toEqual([2026, 7, 17]);
    expect([today.from.getHours(), today.from.getMinutes()]).toEqual([0, 0]);
    expect(today.to.getTime()).toBe(now.getTime());

    const yesterday = resolveEnergyConsumptionWindow("yesterday", now)!;
    expect(yesterday.from.getDate()).toBe(16);
    expect(yesterday.to.getDate()).toBe(17);
    expect(yesterday.to.getHours()).toBe(0);

    const last24h = resolveEnergyConsumptionWindow("last24h", now)!;
    expect(last24h.to.getTime() - last24h.from.getTime()).toBe(24 * 60 * 60 * 1000);
  });

  it("validates custom local ranges", () => {
    const now = new Date(2026, 7, 17, 20, 16, 0);
    const custom = resolveEnergyConsumptionWindow("custom", now, {
      fromLocal: "2026-08-17T08:00",
      toLocal: "2026-08-17T20:00",
    });
    expect(custom?.from.getHours()).toBe(8);
    expect(custom?.to.getHours()).toBe(20);
    expect(
      resolveEnergyConsumptionWindow("custom", now, {
        fromLocal: "2026-08-17T20:00",
        toLocal: "2026-08-17T08:00",
      }),
    ).toBeNull();
  });
});

describe("deriveEnergyConsumption", () => {
  it("rejects boundaries from different nodes or channels", () => {
    const start = sample("start", "2026-08-17T08:00:00.000Z", 10);
    const end = sample("end", "2026-08-17T20:00:00.000Z", 20);
    expect(deriveEnergyConsumption(start, { ...end, node_id: "edge-02" }, meter).status).toBe("unavailable");
    expect(deriveEnergyConsumption(start, { ...end, channel_id: "other-energy" }, meter).status).toBe(
      "unavailable",
    );
  });

  it("calculates scoped meter consumption without using another bus or node", () => {
    const scoped: CommissionedEnergyMeter = {
      nodeId: "edge-01",
      busId: "commissioning-0123456789abcdef",
      unitId: 1,
      equipmentId: "SDM120M:commissioning-0123456789abcdef:1",
      label: "First",
      modelLabel: "SDM",
      family: "sdm120",
    };
    const start = {
      ...sample("start", "2026-08-17T08:00:00.000Z", 10),
      equipment_id: scoped.equipmentId,
      channel_id: "1-energy-active",
    };
    const end = {
      ...sample("end", "2026-08-17T20:00:00.000Z", 25),
      equipment_id: scoped.equipmentId,
      channel_id: "1-energy-active",
    };
    expect(deriveEnergyConsumption(start, end, scoped)).toMatchObject({ status: "ready", valueKwh: 15 });
    expect(deriveEnergyConsumption(start, { ...end, node_id: "edge-02" }, scoped).status).toBe("unavailable");
    expect(
      deriveEnergyConsumption(
        start,
        { ...end, equipment_id: "SDM120M:commissioning-fedcba9876543210:1" },
        scoped,
      ).status,
    ).toBe("unavailable");
  });
  it("derives kWh only from cumulative boundary readings", () => {
    const result = deriveEnergyConsumption(
      sample("start", "2026-08-17T08:00:00.000Z", 25_390.73),
      sample("end", "2026-08-17T20:00:00.000Z", 25_409.45),
      meter,
    );
    expect(result.status).toBe("ready");
    expect(result.valueKwh).toBeCloseTo(18.72, 6);
  });

  it("refuses negative reset/rollover-like deltas", () => {
    expect(
      deriveEnergyConsumption(
        sample("start", "2026-08-17T08:00:00.000Z", 100),
        sample("end", "2026-08-17T20:00:00.000Z", 5),
        meter,
      ),
    ).toMatchObject({ status: "discontinuity", valueKwh: null });
  });

  it("returns unavailable without both boundaries", () => {
    expect(deriveEnergyConsumption(null, null, meter)).toMatchObject({
      status: "unavailable",
      valueKwh: null,
    });
  });
});

describe("loadEnergyConsumption", () => {
  it("uses current live cumulative as the end boundary and queries only the start anchor", async () => {
    const history = vi.fn().mockResolvedValue({
      items: [sample("start", "2026-08-17T07:59:30.000Z", 10)],
      count: 1,
      limit: 1,
      offset: 0,
      next_offset: null,
      snapshot_at: "2026-08-17T20:00:00.000Z",
    });
    const adapter = { history } as unknown as TelemetryAdapter;
    const result = await loadEnergyConsumption(adapter, {
      nodeId: "edge-01",
      meter,
      window: {
        from: new Date("2026-08-17T08:00:00.000Z"),
        to: new Date("2026-08-17T20:00:00.000Z"),
      },
      currentCumulative: sample("end", "2026-08-17T19:59:45.000Z", 12.5),
    });

    expect(result).toMatchObject({ status: "ready", valueKwh: 2.5 });
    expect(history).toHaveBeenCalledTimes(1);
    expect(history).toHaveBeenCalledWith(
      expect.objectContaining({
        node_id: "edge-01",
        equipment_id: meter.equipmentId,
        metric: "electrical.energy.active",
        quality: "valid",
        limit: 1,
      }),
      undefined,
    );
  });

  it("returns unavailable when persisted boundary evidence is missing", async () => {
    const history = vi.fn().mockResolvedValue({
      items: [],
      count: 0,
      limit: 1,
      offset: 0,
      next_offset: null,
      snapshot_at: "2026-08-17T20:00:00.000Z",
    });
    const adapter = { history } as unknown as TelemetryAdapter;
    const result = await loadEnergyConsumption(adapter, {
      nodeId: "edge-01",
      meter,
      window: {
        from: new Date("2026-08-17T08:00:00.000Z"),
        to: new Date("2026-08-17T20:00:00.000Z"),
      },
      currentCumulative: sample("end", "2026-08-17T19:59:45.000Z", 12.5),
    });
    expect(result).toMatchObject({ status: "unavailable", valueKwh: null });
  });
});

describe("#1927 counter continuity inside the period", () => {
  it("places hourly checkpoints up to a day and daily beyond, bounded", () => {
    const from = new Date("2026-08-17T00:00:00Z");
    expect(energyCheckpoints(from, new Date("2026-08-17T04:00:00Z")).map((d) => d.toISOString())).toEqual([
      "2026-08-17T01:00:00.000Z",
      "2026-08-17T02:00:00.000Z",
      "2026-08-17T03:00:00.000Z",
    ]);
    expect(energyCheckpoints(from, new Date("2026-08-18T00:00:00Z"))).toHaveLength(5); // 4-hour grid
    expect(energyCheckpoints(from, new Date("2026-08-24T00:00:00Z"))).toHaveLength(6);
    // a rolling window keeps the same grid-aligned checkpoints between refreshes (cache reuse)
    const rolling = (start: string) =>
      energyCheckpoints(new Date(start), new Date(Date.parse(start) + 30 * 86_400_000)).map((d) =>
        d.getTime(),
      );
    const a = rolling("2026-08-01T10:03:00Z");
    const b = rolling("2026-08-01T10:07:00Z");
    expect(a.slice(0, 5)).toEqual(b.slice(0, 5));
    expect(a.every((at) => at % 86_400_000 === 0)).toBe(true);
    expect(energyCheckpoints(from, new Date("2027-08-17T00:00:00Z")).length).toBeLessThanOrEqual(6);
    expect(energyCheckpoints(from, from)).toEqual([]);
  });

  it("flags a reset that climbs back above the start, and an implausible jump", () => {
    const start = sample("s", "2026-08-17T00:00:00Z", 100);
    const reset = sample("r", "2026-08-17T06:00:00Z", 2);
    const end = sample("e", "2026-08-17T12:00:00Z", 140);
    expect(assessCounterContinuity([start, reset, end])?.status).toBe("discontinuity");
    const swap = sample("w", "2026-08-17T06:00:00Z", 5_000);
    expect(assessCounterContinuity([start, swap, end])?.status).toBe("discontinuity");
    const jump = sample("j", "2026-08-17T00:30:00Z", 900);
    expect(assessCounterContinuity([start, jump])?.message).toContain("неправдоподібно");
  });

  it("accepts monotonic plausible readings and skips missing checkpoints", () => {
    const readings = [
      sample("a", "2026-08-17T00:00:00Z", 100),
      null,
      sample("b", "2026-08-17T06:00:00Z", 104),
      sample("c", "2026-08-17T12:00:00Z", 110),
    ];
    expect(assessCounterContinuity(readings)).toBeNull();
  });
});
