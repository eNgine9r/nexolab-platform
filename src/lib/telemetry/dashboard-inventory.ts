import type { DashboardTelemetryStatus } from "./dashboard-state";
import type { TelemetrySample } from "./types";

export type TelemetryInventoryState = "online" | "warning" | "offline";

/**
 * #1853: distinct channel status categories from the existing latest-value contract (quality and alarm),
 * instead of one "error or alarm" bucket. Nothing is hidden: every issue lands in exactly one category, and an
 * alarm (out of limits) wins over a quality problem so a real alarm is never shown as a lesser issue.
 */
export type ChannelStatusCategory =
  "active" | "out_of_limits" | "sensor_error" | "communication_error" | "unknown";

export const CHANNEL_STATUS_ISSUE_ORDER: readonly ChannelStatusCategory[] = [
  "out_of_limits",
  "communication_error",
  "sensor_error",
  "unknown",
];

export type ChannelStatusCounts = Record<ChannelStatusCategory, number>;

export function channelStatusCategory(
  sample: Pick<TelemetrySample, "quality" | "alarm">,
): ChannelStatusCategory {
  if (sample.alarm !== null) return "out_of_limits";
  switch (sample.quality) {
    case "valid":
      return "active";
    case "sensor_error":
      return "sensor_error";
    case "communication_error":
      return "communication_error";
    default:
      return "unknown";
  }
}

export function channelStatusCounts(samples: readonly TelemetrySample[]): ChannelStatusCounts {
  const counts: ChannelStatusCounts = {
    active: 0,
    out_of_limits: 0,
    sensor_error: 0,
    communication_error: 0,
    unknown: 0,
  };
  for (const sample of samples) counts[channelStatusCategory(sample)] += 1;
  return counts;
}

export type TelemetryNodeInventory = {
  nodeId: string;
  state: TelemetryInventoryState;
  equipmentCount: number;
  channelCount: number;
  validCount: number;
  issueCount: number;
  statusCounts: ChannelStatusCounts;
  lastCapturedAt: string | null;
};

export type TelemetryEquipmentInventory = {
  equipmentId: string;
  nodeId: string;
  channelCount: number;
  validCount: number;
  issueCount: number;
  statusCounts: ChannelStatusCounts;
  lastCapturedAt: string | null;
};

export type TelemetryInventory = {
  nodes: TelemetryNodeInventory[];
  equipment: TelemetryEquipmentInventory[];
};

function newest(samples: readonly TelemetrySample[]): string | null {
  return (
    samples.reduce<string | null>((latest, sample) => {
      if (latest === null || Date.parse(sample.captured_at) > Date.parse(latest)) {
        return sample.captured_at;
      }
      return latest;
    }, null) ?? null
  );
}

function inventoryState(
  status: DashboardTelemetryStatus,
  samples: readonly TelemetrySample[],
): TelemetryInventoryState {
  if (status === "offline" || status === "error") return "offline";
  if (status !== "live" || samples.some((sample) => sample.quality !== "valid" || sample.alarm !== null)) {
    return "warning";
  }
  return "online";
}

function uniqueChannels(samples: readonly TelemetrySample[]): number {
  return new Set(samples.map((sample) => `${sample.equipment_id}:${sample.channel_id}`)).size;
}

export function deriveTelemetryInventory(
  samples: readonly TelemetrySample[],
  status: DashboardTelemetryStatus,
): TelemetryInventory {
  const byNode = new Map<string, TelemetrySample[]>();
  const byEquipment = new Map<string, TelemetrySample[]>();

  for (const sample of samples) {
    const nodeSamples = byNode.get(sample.node_id) ?? [];
    nodeSamples.push(sample);
    byNode.set(sample.node_id, nodeSamples);

    const equipmentKey = `${sample.node_id}:${sample.equipment_id}`;
    const equipmentSamples = byEquipment.get(equipmentKey) ?? [];
    equipmentSamples.push(sample);
    byEquipment.set(equipmentKey, equipmentSamples);
  }

  const equipment = [...byEquipment.values()]
    .map<TelemetryEquipmentInventory>((equipmentSamples) => ({
      equipmentId: equipmentSamples[0]?.equipment_id ?? "unknown-equipment",
      nodeId: equipmentSamples[0]?.node_id ?? "unknown-node",
      channelCount: new Set(equipmentSamples.map((sample) => sample.channel_id)).size,
      validCount: equipmentSamples.filter((sample) => sample.quality === "valid" && sample.alarm === null)
        .length,
      issueCount: equipmentSamples.filter((sample) => sample.quality !== "valid" || sample.alarm !== null)
        .length,
      statusCounts: channelStatusCounts(equipmentSamples),
      lastCapturedAt: newest(equipmentSamples),
    }))
    .sort((left, right) => left.equipmentId.localeCompare(right.equipmentId));

  const nodes = [...byNode.entries()]
    .map<TelemetryNodeInventory>(([nodeId, nodeSamples]) => ({
      nodeId,
      state: inventoryState(status, nodeSamples),
      equipmentCount: new Set(nodeSamples.map((sample) => sample.equipment_id)).size,
      channelCount: uniqueChannels(nodeSamples),
      validCount: nodeSamples.filter((sample) => sample.quality === "valid" && sample.alarm === null).length,
      issueCount: nodeSamples.filter((sample) => sample.quality !== "valid" || sample.alarm !== null).length,
      statusCounts: channelStatusCounts(nodeSamples),
      lastCapturedAt: newest(nodeSamples),
    }))
    .sort((left, right) => left.nodeId.localeCompare(right.nodeId));

  return { nodes, equipment };
}
