import { describe, expect, it } from "vitest";

import type { TelemetrySample } from "@/lib/telemetry/types";

import { controllerBindingErrorMessage } from "./controller-binding-repository";
import {
  controllerCandidates,
  loadControllerCandidateSamples,
  loadControllerOwners,
} from "./controller-candidates";

function sample(
  node_id: string,
  equipment_id: string,
  captured_at = "2026-12-01T08:00:00Z",
  quality = "valid",
  source = "embraco-sync",
): TelemetrySample {
  return {
    event_id: `${node_id}-${equipment_id}-${captured_at}`,
    node_id,
    equipment_id,
    channel_id: "1-control-state",
    metric: "refrigeration.control_state",
    unit: "state",
    value: 1,
    quality,
    source,
    captured_at,
  } as TelemetrySample;
}

describe("simple controller binding candidates (#1950)", () => {
  it("offers Embraco controllers that report, newest reading per controller, free ones first", () => {
    const candidates = controllerCandidates(
      [
        sample("edge-01", "EMBRACO-2", "2026-12-01T07:00:00Z"),
        sample("edge-01", "EMBRACO-2", "2026-12-01T08:00:00Z", "communication_error"),
        sample("edge-01", "EMBRACO-1"),
        sample("edge-01", "K101", undefined, "valid", "dixell-xjp60d"),
        sample("edge-01", "EMBRACO-300"),
      ],
      [{ equipmentId: "other", nodeId: "edge-01", controllerEquipmentId: "EMBRACO-1" }],
      {
        equipmentId: "cab",
        cabinetNames: new Map([["other", "Вітрина 2"]]),
        now: Date.parse("2026-12-01T08:01:00Z"),
      },
    );
    expect(candidates).toEqual([
      {
        nodeId: "edge-01",
        controllerEquipmentId: "EMBRACO-2",
        unitId: 2,
        lastSeenAt: "2026-12-01T08:00:00Z",
        responding: false,
        boundToCabinet: null,
      },
      {
        nodeId: "edge-01",
        controllerEquipmentId: "EMBRACO-1",
        unitId: 1,
        lastSeenAt: "2026-12-01T08:00:00Z",
        responding: true,
        boundToCabinet: "Вітрина 2",
      },
    ]);
  });

  it("keeps to the cabinet's node and does not report its own controller as taken", () => {
    const candidates = controllerCandidates(
      [sample("edge-01", "EMBRACO-1"), sample("edge-02", "EMBRACO-1")],
      [{ equipmentId: "cab", nodeId: "edge-02", controllerEquipmentId: "EMBRACO-1" }],
      { equipmentId: "cab", cabinetNodeId: "edge-02" },
    );
    expect(candidates.map((item) => [item.nodeId, item.boundToCabinet])).toEqual([["edge-02", null]]);
  });

  it("treats an old valid reading as not responding and matches ownership per node", () => {
    const [stale, otherNode] = controllerCandidates(
      [sample("edge-01", "EMBRACO-2", "2026-12-01T06:00:00Z"), sample("edge-02", "EMBRACO-2")],
      [{ equipmentId: "other", nodeId: "edge-03", controllerEquipmentId: "EMBRACO-2" }],
      { equipmentId: "cab", now: Date.parse("2026-12-01T08:01:00Z") },
    );
    expect(stale).toMatchObject({ nodeId: "edge-01", responding: false, boundToCabinet: null });
    expect(otherNode).toMatchObject({ nodeId: "edge-02", responding: true, boundToCabinet: null });
  });

  it("learns the node of each owning cabinet from its binding", async () => {
    const owners = await loadControllerOwners(
      {
        listSummaries: async () => [
          {
            equipmentId: "other",
            controllerFamily: "embraco",
            controllerEquipmentId: "EMBRACO-2",
            unitId: 2,
            profileVersion: "p",
            controlState: null,
            compressorSpeedRpm: null,
            lastSeenAt: null,
          },
          {
            equipmentId: "unrelated",
            controllerFamily: "embraco",
            controllerEquipmentId: "EMBRACO-9",
            unitId: 9,
            profileVersion: "p",
            controlState: null,
            compressorSpeedRpm: null,
            lastSeenAt: null,
          },
        ],
        get: async (equipmentId) => ({
          id: "b",
          equipmentId,
          nodeId: "edge-03",
          controllerFamily: "embraco",
          controllerEquipmentId: "EMBRACO-2",
          unitId: 2,
          profileVersion: "p",
          boundAt: "2026-12-01T00:00:00Z",
          verifiedFromTelemetry: true,
        }),
      },
      new Set(["EMBRACO-2"]),
    );
    expect(owners).toEqual([{ equipmentId: "other", nodeId: "edge-03", controllerEquipmentId: "EMBRACO-2" }]);
  });

  it("pages through the latest control-state readings", async () => {
    const queries: unknown[] = [];
    const items = await loadControllerCandidateSamples({
      latest: async (query) => {
        queries.push(query);
        const offset = query?.offset ?? 0;
        return {
          items: [sample("edge-01", `EMBRACO-${offset + 1}`)],
          count: 2,
          limit: 200,
          offset,
          next_offset: offset === 0 ? 1 : null,
        };
      },
    });
    expect(items).toHaveLength(2);
    expect(queries).toEqual([
      { metric: "refrigeration.control_state", limit: 200, offset: 0 },
      { metric: "refrigeration.control_state", limit: 200, offset: 1 },
    ]);
  });

  it("explains a refused binding in operator terms", () => {
    expect(controllerBindingErrorMessage(422)).toMatch(/не надсилає даних/);
    expect(controllerBindingErrorMessage(409)).toMatch(/уже прив’язаний/);
  });
});
