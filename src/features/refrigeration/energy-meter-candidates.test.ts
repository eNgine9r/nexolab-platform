import { describe, expect, it } from "vitest";

import type { TelemetrySample } from "@/lib/telemetry/types";

import { energyMeterBindingErrorMessage } from "./energy-meter-binding-repository";
import {
  energyMeterCandidates,
  energyMeterLabel,
  loadEnergyMeterCandidateSamples,
  loadEnergyMeterReadings,
} from "./energy-meter-candidates";

const NOW = Date.parse("2026-12-01T12:53:25Z");

function sample(
  equipment_id: string,
  captured_at: string,
  metric = "electrical.power.active",
  node_id = "edge-01",
) {
  return {
    node_id,
    equipment_id,
    metric,
    captured_at,
    value: 0,
    quality: "valid",
    unit: "W",
  } as TelemetrySample;
}

describe("energy meters for a cabinet (#1994)", () => {
  it("offers meters that report active power, on the cabinet node, not yet linked", () => {
    const candidates = energyMeterCandidates(
      [
        sample("SDM120M:commissioning-0ae914347f704234:1", "2026-12-01T12:53:20Z"),
        sample("SDM120M:commissioning-7503ba85cecba753:1", "2026-12-01T12:53:20Z"),
        sample("LE01MP-200", "2026-11-05T14:17:06Z"),
        sample("SDM120M:commissioning-ffff000000000000:1", "2026-12-01T12:53:20Z", undefined, "edge-02"),
      ],
      [{ nodeId: "edge-01", meterEquipmentId: "SDM120M:commissioning-7503ba85cecba753:1" }],
      { cabinetNodeId: "edge-01", now: NOW },
    );
    expect(candidates.map((item) => item.label)).toEqual(["SDM120M · адреса 1 (0ae9)"]);
  });

  it("names meters for operators", () => {
    expect(energyMeterLabel("LE01MP-201")).toBe("LE01MP · адреса 201");
    expect(energyMeterLabel("custom")).toBe("custom");
  });

  it("reads the newest power and energy of a linked meter", async () => {
    const readings = await loadEnergyMeterReadings(
      {
        latest: async () => ({
          items: [
            sample("M", "2026-12-01T12:53:00Z"),
            sample("M", "2026-12-01T12:53:20Z"),
            sample("M", "2026-12-01T12:53:21Z", "electrical.energy.active"),
          ],
          count: 3,
          limit: 50,
          offset: 0,
          next_offset: null,
        }),
      },
      { nodeId: "edge-01", meterEquipmentId: "M" },
    );
    expect(readings.power?.captured_at).toBe("2026-12-01T12:53:20Z");
    expect(readings.energy?.metric).toBe("electrical.energy.active");
    expect(energyMeterBindingErrorMessage(422)).toMatch(/не надсилає даних/);
  });

  it("filters by the cabinet node on the server and follows every page", async () => {
    const queries: unknown[] = [];
    const samples = await loadEnergyMeterCandidateSamples(
      {
        latest: async (query) => {
          queries.push(query);
          const offset = query?.offset ?? 0;
          return {
            items: [sample(`M-${offset}`, "2026-12-01T12:53:20Z")],
            count: 2,
            limit: 200,
            offset,
            next_offset: offset === 0 ? 200 : null,
          };
        },
      },
      { cabinetNodeId: "edge-01" },
    );
    expect(samples).toHaveLength(2);
    expect(queries).toEqual([
      { metric: "electrical.power.active", limit: 200, offset: 0, node_id: "edge-01" },
      { metric: "electrical.power.active", limit: 200, offset: 200, node_id: "edge-01" },
    ]);
  });
});
