import type { TelemetryAdapter, TelemetrySample } from "@/lib/telemetry/types";

import type { RefrigerationControllerBindingRepository } from "./controller-binding-repository";
import { EMBRACO_METRICS } from "./controller-monitoring";

/** The acquisition profile the Device Agent uses for Embraco Sync controllers (commissioning preflight profile). */
export const EMBRACO_PROFILE_VERSION = "embraco-sync-fc03-v1.00.04";
const EMBRACO_EQUIPMENT_PATTERN = /^EMBRACO-([1-9]\d{0,2})$/;
const CANDIDATE_PAGE_LIMIT = 200;
const CANDIDATE_MAX_PAGES = 5;
/** The same online window as the controller snapshot (buildEmbracoSnapshot). */
export const CONTROLLER_RESPONDING_WINDOW_MS = 120_000;

export type ControllerCandidate = {
  nodeId: string;
  controllerEquipmentId: string;
  unitId: number;
  lastSeenAt: string;
  /** The latest reading is valid and recent (within {@link CONTROLLER_RESPONDING_WINDOW_MS}). */
  responding: boolean;
  /** Name of the cabinet this controller is already bound to, if any. */
  boundToCabinet: string | null;
};

/**
 * #1950 item 5: controllers an operator can bind to a cabinet without the technical onboarding wizard — Embraco
 * Sync controllers that already send telemetry (the server accepts only those). On a cabinet with a node, only
 * controllers of that node are offered, because the server rejects a controller from another node.
 */
export type ControllerOwner = { equipmentId: string; nodeId: string; controllerEquipmentId: string };

export function controllerCandidates(
  samples: readonly TelemetrySample[],
  owners: readonly ControllerOwner[],
  options: {
    equipmentId: string;
    cabinetNodeId?: string | null;
    cabinetNames?: ReadonlyMap<string, string>;
    now?: number;
  },
): ControllerCandidate[] {
  const now = options.now ?? Date.now();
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
    // #1984 review: a controller identity is unique per node, so ownership is matched on node and controller
    const owner = owners.find(
      (item) =>
        item.nodeId === nodeId &&
        item.controllerEquipmentId === sample.equipment_id &&
        item.equipmentId !== options.equipmentId,
    );
    const capturedMs = Date.parse(sample.captured_at);
    byIdentity.set(key, {
      nodeId,
      controllerEquipmentId: sample.equipment_id,
      unitId: Number(match[1]),
      lastSeenAt: sample.captured_at,
      // #1984 review: the latest reading persists after a controller stops; only a recent valid one counts
      responding:
        sample.quality === "valid" &&
        Number.isFinite(capturedMs) &&
        now - capturedMs <= CONTROLLER_RESPONDING_WINDOW_MS,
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

/**
 * Who holds which controller. Summaries name the cabinet and controller but not the node, so the binding of each
 * cabinet whose controller id appears among the reporting controllers is read to learn its node.
 */
export async function loadControllerOwners(
  repository: Pick<RefrigerationControllerBindingRepository, "get" | "listSummaries">,
  controllerIds: ReadonlySet<string>,
  signal?: AbortSignal,
): Promise<ControllerOwner[]> {
  const summaries = await repository.listSummaries(signal);
  const relevant = summaries.filter((summary) => controllerIds.has(summary.controllerEquipmentId));
  const bindings = await Promise.all(relevant.map((summary) => repository.get(summary.equipmentId, signal)));
  return bindings.flatMap((binding) =>
    binding
      ? [
          {
            equipmentId: binding.equipmentId,
            nodeId: binding.nodeId,
            controllerEquipmentId: binding.controllerEquipmentId,
          },
        ]
      : [],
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
