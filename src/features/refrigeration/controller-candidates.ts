import type { TelemetryAdapter, TelemetrySample } from "@/lib/telemetry/types";

import type { RefrigerationControllerSummary } from "./controller-binding-repository";
import { EMBRACO_METRICS } from "./controller-monitoring";

/** The acquisition profile the Device Agent uses for Embraco Sync controllers (commissioning preflight profile). */
export const EMBRACO_PROFILE_VERSION = "embraco-sync-fc03-v1.00.04";
const EMBRACO_EQUIPMENT_PATTERN = /^EMBRACO-([1-9]\d{0,2})$/;
const CANDIDATE_PAGE_LIMIT = 200;
const CANDIDATE_MAX_PAGES = 5;

export type ControllerCandidate = {
  nodeId: string;
  controllerEquipmentId: string;
  unitId: number;
  lastSeenAt: string;
  /** The latest reading is usable (valid quality), not a communication error. */
  responding: boolean;
  /** Name of the cabinet this controller is already bound to, if any. */
  boundToCabinet: string | null;
};

/**
 * #1950 item 5: controllers an operator can bind to a cabinet without the technical onboarding wizard — Embraco
 * Sync controllers that already send telemetry (the server accepts only those). On a cabinet with a node, only
 * controllers of that node are offered, because the server rejects a controller from another node.
 */
export function controllerCandidates(
  samples: readonly TelemetrySample[],
  summaries: readonly Pick<RefrigerationControllerSummary, "equipmentId" | "controllerEquipmentId">[],
  options: { equipmentId: string; cabinetNodeId?: string | null; cabinetNames?: ReadonlyMap<string, string> },
): ControllerCandidate[] {
  const byIdentity = new Map<string, ControllerCandidate>();
  for (const sample of samples) {
    if (sample.source !== "embraco-sync") continue;
    const match = EMBRACO_EQUIPMENT_PATTERN.exec(sample.equipment_id);
    if (!match || Number(match[1]) > 247) continue;
    const nodeId = sample.node_id.trim();
    if (!nodeId || (options.cabinetNodeId?.trim() && options.cabinetNodeId.trim() !== nodeId)) continue;
    const key = `${nodeId}\n${sample.equipment_id}`;
    const current = byIdentity.get(key);
    if (current && Date.parse(current.lastSeenAt) >= Date.parse(sample.captured_at)) continue;
    const owner = summaries.find(
      (summary) =>
        summary.controllerEquipmentId === sample.equipment_id && summary.equipmentId !== options.equipmentId,
    );
    byIdentity.set(key, {
      nodeId,
      controllerEquipmentId: sample.equipment_id,
      unitId: Number(match[1]),
      lastSeenAt: sample.captured_at,
      responding: sample.quality === "valid",
      boundToCabinet: owner ? (options.cabinetNames?.get(owner.equipmentId) ?? "іншої вітрини") : null,
    });
  }
  return [...byIdentity.values()].sort(
    (left, right) =>
      Number(left.boundToCabinet !== null) - Number(right.boundToCabinet !== null) ||
      left.nodeId.localeCompare(right.nodeId) ||
      left.unitId - right.unitId,
  );
}

/** Latest control-state readings: one per Embraco controller that reports. */
export async function loadControllerCandidateSamples(
  adapter: Pick<TelemetryAdapter, "latest">,
  signal?: AbortSignal,
): Promise<TelemetrySample[]> {
  const samples: TelemetrySample[] = [];
  let offset: number | null = 0;
  for (let page = 0; page < CANDIDATE_MAX_PAGES && offset !== null; page += 1) {
    const response = await adapter.latest(
      { metric: EMBRACO_METRICS.controlState, limit: CANDIDATE_PAGE_LIMIT, offset },
      signal,
    );
    for (const item of response.items) samples.push(item);
    offset = response.next_offset;
  }
  return samples;
}
