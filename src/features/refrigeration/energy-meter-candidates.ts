import { isSeriesReporting } from "@/features/telemetry/series-activity";
import type { TelemetryAdapter, TelemetrySample } from "@/lib/telemetry/types";

import type { CabinetEnergyMeter } from "./energy-meter-binding-repository";

export const ENERGY_POWER_METRIC = "electrical.power.active";
export const ENERGY_TOTAL_METRIC = "electrical.energy.active";

export type EnergyMeterCandidate = {
  nodeId: string;
  meterEquipmentId: string;
  label: string;
  lastSeenAt: string;
};

/** «SDM120M · адреса 1 (0ae9)» for a commissioned identity; the identity itself otherwise. */
export function energyMeterLabel(meterEquipmentId: string): string {
  const scoped = /^([A-Z0-9-]+):commissioning-([0-9a-f]{4})[0-9a-f]*:(\d+)$/i.exec(meterEquipmentId);
  if (scoped) return `${scoped[1]} · адреса ${scoped[3]} (${scoped[2]})`;
  const legacy = /^([A-Z0-9]+)-(\d+)$/i.exec(meterEquipmentId);
  return legacy ? `${legacy[1]} · адреса ${legacy[2]}` : meterEquipmentId;
}

/**
 * #1994: meters an operator can link to a cabinet — those reporting active power within a day, on the cabinet node
 * when it has one, not yet linked to this cabinet.
 */
export function energyMeterCandidates(
  samples: readonly TelemetrySample[],
  linked: readonly Pick<CabinetEnergyMeter, "nodeId" | "meterEquipmentId">[],
  options: { cabinetNodeId?: string | null; now: number },
): EnergyMeterCandidate[] {
  const taken = new Set(linked.map((meter) => `${meter.nodeId}\n${meter.meterEquipmentId}`));
  const byMeter = new Map<string, EnergyMeterCandidate>();
  for (const sample of samples) {
    if (sample.metric !== ENERGY_POWER_METRIC || !isSeriesReporting(sample, options.now)) continue;
    const nodeId = options.cabinetNodeId?.trim();
    if (nodeId && sample.node_id !== nodeId) continue;
    const key = `${sample.node_id}\n${sample.equipment_id}`;
    if (taken.has(key)) continue;
    const current = byMeter.get(key);
    if (current && Date.parse(current.lastSeenAt) >= Date.parse(sample.captured_at)) continue;
    byMeter.set(key, {
      nodeId: sample.node_id,
      meterEquipmentId: sample.equipment_id,
      label: energyMeterLabel(sample.equipment_id),
      lastSeenAt: sample.captured_at,
    });
  }
  return [...byMeter.values()].sort((left, right) => left.label.localeCompare(right.label, "uk-UA"));
}

export async function loadEnergyMeterCandidateSamples(
  adapter: Pick<TelemetryAdapter, "latest">,
  options: { cabinetNodeId?: string | null; signal?: AbortSignal } = {},
): Promise<TelemetrySample[]> {
  // #1996 review: filter by the cabinet node on the server and follow every page
  const nodeId = options.cabinetNodeId?.trim() || undefined;
  const samples: TelemetrySample[] = [];
  let offset: number | null = 0;
  for (let page = 0; page < 10 && offset !== null; page += 1) {
    const response = await adapter.latest(
      { metric: ENERGY_POWER_METRIC, limit: 200, offset, ...(nodeId ? { node_id: nodeId } : {}) },
      options.signal,
    );
    for (const item of response.items) samples.push(item);
    offset = response.next_offset;
  }
  return samples;
}

/** Latest power and accumulated energy of one linked meter. */
export async function loadEnergyMeterReadings(
  adapter: Pick<TelemetryAdapter, "latest">,
  meter: Pick<CabinetEnergyMeter, "nodeId" | "meterEquipmentId">,
  signal?: AbortSignal,
): Promise<{ power: TelemetrySample | null; energy: TelemetrySample | null }> {
  const response = await adapter.latest(
    { node_id: meter.nodeId, equipment_id: meter.meterEquipmentId, limit: 50 },
    signal,
  );
  const pick = (metric: string) =>
    response.items
      .filter((sample) => sample.metric === metric)
      .sort((left, right) => Date.parse(right.captured_at) - Date.parse(left.captured_at))[0] ?? null;
  return { power: pick(ENERGY_POWER_METRIC), energy: pick(ENERGY_TOTAL_METRIC) };
}
