import { resolveLiveFreshness } from "@/features/live/freshness";

import type { DashboardTelemetryStatus } from "./dashboard-state";
import type { TelemetrySample } from "./types";

export type TelemetryInventoryState = "online" | "warning" | "offline";

/**
 * #1853: distinct channel status categories from the existing latest-value contract (quality and alarm),
 * instead of one "error or alarm" bucket. Nothing is hidden: every issue lands in exactly one category, and an
 * alarm (out of limits) wins over a quality problem so a real alarm is never shown as a lesser issue.
 */
export type ChannelStatusCategory =
  "active" | "out_of_limits" | "disconnected" | "communication_error" | "sensor_error" | "stale" | "unknown";

/** Issue categories, most urgent first. A real alarm always comes first and is never hidden. */
export const CHANNEL_STATUS_ISSUE_ORDER: readonly ChannelStatusCategory[] = [
  "out_of_limits",
  "disconnected",
  "communication_error",
  "sensor_error",
  "stale",
  "unknown",
];

export type ChannelStatusCounts = Record<ChannelStatusCategory, number>;

/**
 * Freshness judge: the caller's learned per-channel judgement when given (the Overview passes the set it already
 * considers fresh, including observed cadence, #1853 review); otherwise the sample's own contract or 30 s.
 */
export type FreshnessJudge = (sample: TelemetrySample) => boolean;

function isStale(sample: TelemetrySample, now: number | undefined, isFresh?: FreshnessJudge): boolean {
  if (isFresh) return !isFresh(sample);
  if (now === undefined) return false;
  const capturedAt = Date.parse(sample.captured_at);
  return !Number.isFinite(capturedAt) || now - capturedAt > resolveLiveFreshness(sample).staleAfterMs;
}

/**
 * Category of one latest value. `equipmentSilent` means no channel of the same equipment has a fresh value: the
 * device (or its link) is silent, which is shown as "disconnected" rather than as many independent stale channels.
 * Archived channels need the registry lifecycle state and are not derived from telemetry.
 */
export function channelStatusCategory(
  sample: Pick<TelemetrySample, "quality" | "alarm"> & Partial<TelemetrySample>,
  now?: number,
  equipmentSilent = false,
  isFresh?: FreshnessJudge,
): ChannelStatusCategory {
  if (sample.alarm !== null) return "out_of_limits";
  switch (sample.quality) {
    case "valid":
      if (
        (now !== undefined || isFresh !== undefined) &&
        sample.captured_at !== undefined &&
        isStale(sample as TelemetrySample, now, isFresh)
      ) {
        return equipmentSilent ? "disconnected" : "stale";
      }
      return "active";
    case "sensor_error":
      return "sensor_error";
    case "communication_error":
      return "communication_error";
    default:
      return "unknown";
  }
}

function emptyCounts(): ChannelStatusCounts {
  return {
    active: 0,
    out_of_limits: 0,
    disconnected: 0,
    communication_error: 0,
    sensor_error: 0,
    stale: 0,
    unknown: 0,
  };
}

/** Counts per category; without `now` freshness is not judged (quality and alarm only). */
export function channelStatusCounts(
  samples: readonly TelemetrySample[],
  now?: number,
  isFresh?: FreshnessJudge,
): ChannelStatusCounts {
  const counts = emptyCounts();
  const judged = now !== undefined || isFresh !== undefined;
  const silent = judged ? silentEquipment(samples, now, isFresh) : new Set<string>();
  for (const sample of samples) {
    const equipmentSilent = silent.has(`${sample.node_id}:${sample.equipment_id}`);
    counts[channelStatusCategory(sample, now, equipmentSilent, isFresh)] += 1;
  }
  return counts;
}

function silentEquipment(
  samples: readonly TelemetrySample[],
  now: number | undefined,
  isFresh?: FreshnessJudge,
): Set<string> {
  const fresh = new Set<string>();
  const seen = new Set<string>();
  for (const sample of samples) {
    const key = `${sample.node_id}:${sample.equipment_id}`;
    seen.add(key);
    if (!isStale(sample, now, isFresh)) fresh.add(key);
  }
  return new Set([...seen].filter((key) => !fresh.has(key)));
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

function inventoryState(status: DashboardTelemetryStatus, issueCount: number): TelemetryInventoryState {
  if (status === "offline" || status === "error") return "offline";
  if (status !== "live" || issueCount > 0) return "warning";
  return "online";
}

function uniqueChannels(samples: readonly TelemetrySample[]): number {
  return new Set(samples.map((sample) => `${sample.equipment_id}:${sample.channel_id}`)).size;
}

export function deriveTelemetryInventory(
  samples: readonly TelemetrySample[],
  status: DashboardTelemetryStatus,
  now?: number,
  isFresh?: FreshnessJudge,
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

  // Valid/issue counts follow the categories, so a stale value is never counted as a correct current one.
  const summarize = (group: readonly TelemetrySample[]) => {
    const statusCounts = channelStatusCounts(group, now, isFresh);
    return { statusCounts, validCount: statusCounts.active, issueCount: group.length - statusCounts.active };
  };

  const equipment = [...byEquipment.values()]
    .map<TelemetryEquipmentInventory>((equipmentSamples) => ({
      equipmentId: equipmentSamples[0]?.equipment_id ?? "unknown-equipment",
      nodeId: equipmentSamples[0]?.node_id ?? "unknown-node",
      channelCount: new Set(equipmentSamples.map((sample) => sample.channel_id)).size,
      ...summarize(equipmentSamples),
      lastCapturedAt: newest(equipmentSamples),
    }))
    .sort((left, right) => left.equipmentId.localeCompare(right.equipmentId));

  const nodes = [...byNode.entries()]
    .map<TelemetryNodeInventory>(([nodeId, nodeSamples]) => {
      const summary = summarize(nodeSamples);
      return {
        nodeId,
        state: inventoryState(status, summary.issueCount),
        equipmentCount: new Set(nodeSamples.map((sample) => sample.equipment_id)).size,
        channelCount: uniqueChannels(nodeSamples),
        ...summary,
        lastCapturedAt: newest(nodeSamples),
      };
    })
    .sort((left, right) => left.nodeId.localeCompare(right.nodeId));

  return { nodes, equipment };
}
