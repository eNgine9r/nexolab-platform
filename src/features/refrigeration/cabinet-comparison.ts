import { sensorLabel } from "@/features/charts/operator-names";
import { LIVE_SELECTION_LIMIT, liveChannelKey } from "@/features/live/live-telemetry";
import { normalizeTelemetryMetric } from "@/lib/telemetry/temperature-channel";
import type { TelemetrySample } from "@/lib/telemetry/types";

import { cabinetSeriesBounds, cabinetSeriesKeys } from "./cabinet-series";
import type { SensorBinding } from "./equipment-lifecycle-repository";

/** #1950 item 6: temperatures of several cabinets on one chart. More cabinets than this make the chart unreadable. */
export const MAX_COMPARED_CABINETS = 8;
export const COMPARED_CABINET_PARAM = "cabinet";

export type ComparedCabinet = {
  id: string;
  name: string;
  bindings: readonly Pick<SensorBinding, "nodeId" | "channelId" | "label" | "unboundAt" | "boundAt">[];
};

export type CabinetComparisonSeries = {
  /** Live series keys of the cabinets' temperature sensors, sorted; at most the chart's series limit. */
  keys: string[];
  /** All temperature series of the selected cabinets, including those over the chart's limit. */
  totalSeries: number;
  /** Legend names «Вітрина · датчик», keyed by `node/channel` as the shared chart expects. */
  displayNames: Record<string, string>;
  /** Each series starts when its sensor was added to its cabinet (no readings from an earlier cabinet). */
  bounds: Map<string, number>;
  /** Ids of the cabinets that contribute at least one temperature series to the chart. */
  cabinetsWithSeries: Set<string>;
};

/** The cabinet ids in the URL, without duplicates or blanks, at most {@link MAX_COMPARED_CABINETS}. */
export function parseComparedCabinetIds(params: URLSearchParams): string[] {
  const ids: string[] = [];
  for (const raw of params.getAll(COMPARED_CABINET_PARAM)) {
    const id = raw.trim();
    if (id && !ids.includes(id)) ids.push(id);
    if (ids.length === MAX_COMPARED_CABINETS) break;
  }
  return ids;
}

export function toggleComparedCabinet(ids: readonly string[], id: string): string[] {
  if (ids.includes(id)) return ids.filter((item) => item !== id);
  return ids.length >= MAX_COMPARED_CABINETS ? [...ids] : [...ids, id];
}

export function isTemperatureSample(sample: Pick<TelemetrySample, "metric">): boolean {
  const metric = normalizeTelemetryMetric(sample.metric);
  return metric === "temperature" || metric.startsWith("temperature_");
}

/**
 * The temperature series of the selected cabinets. A cabinet's sensors are its open bindings; a binding becomes a
 * series only when the latest-sample catalog knows it (as on the cabinet page), and only temperature metrics count.
 */
export function cabinetComparisonSeries(
  cabinets: readonly ComparedCabinet[],
  catalog: readonly TelemetrySample[],
  limit = LIVE_SELECTION_LIMIT,
): CabinetComparisonSeries {
  const temperatureCatalog = catalog.filter(isTemperatureSample);
  const displayNames: Record<string, string> = {};
  const bounds = new Map<string, number>();
  const perCabinet: { id: string; keys: string[] }[] = [];
  const seen = new Set<string>();
  for (const cabinet of cabinets) {
    const cabinetKeys: string[] = [];
    for (const binding of cabinet.bindings) {
      if (binding.unboundAt !== null) continue;
      const bindingKeys = cabinetSeriesKeys([binding], temperatureCatalog);
      for (const key of bindingKeys) {
        if (seen.has(key)) continue;
        seen.add(key);
        cabinetKeys.push(key);
      }
      for (const sample of temperatureCatalog) {
        if (bindingKeys.includes(liveChannelKey(sample))) {
          // #1852: a label still equal to the channel ID shows the short automatic name
          const label = sensorLabel(binding.label, { channelId: sample.channel_id, metric: sample.metric });
          displayNames[`${sample.node_id}/${sample.channel_id}`] = `${cabinet.name} · ${label}`;
        }
      }
      // #2089: the cabinet's binding history keeps a renamed sensor's series start
      for (const [key, boundAt] of cabinetSeriesBounds(
        [binding, ...cabinet.bindings.filter((item) => item.unboundAt !== null)],
        temperatureCatalog,
      )) {
        bounds.set(key, Math.max(bounds.get(key) ?? Number.NEGATIVE_INFINITY, boundAt));
      }
    }
    if (cabinetKeys.length) perCabinet.push({ id: cabinet.id, keys: cabinetKeys });
  }
  // #1982 review: the chart shows a limited number of lines; share them across cabinets so none disappears
  const keys: string[] = [];
  const cabinetsWithSeries = new Set<string>();
  for (let index = 0; keys.length < limit; index += 1) {
    let added = false;
    for (const cabinet of perCabinet) {
      const key = cabinet.keys[index];
      if (key === undefined || keys.length >= limit) continue;
      keys.push(key);
      cabinetsWithSeries.add(cabinet.id);
      added = true;
    }
    if (!added) break;
  }
  return { keys: keys.sort(), totalSeries: seen.size, displayNames, bounds, cabinetsWithSeries };
}

/** #2036: what the comparison chart shows for the selected cabinets. */
export type ComparisonMetric = "temperature" | "power" | "compressor";

export const COMPARISON_METRICS: readonly ComparisonMetric[] = ["temperature", "power", "compressor"];

export const COMPARISON_METRIC_LABELS: Readonly<Record<ComparisonMetric, string>> = {
  temperature: "Температура",
  power: "Потужність",
  compressor: "Компресор",
};

export const COMPARISON_METRIC_TITLES: Readonly<Record<ComparisonMetric, string>> = {
  temperature: "Температури обраних вітрин",
  power: "Потужність обраних вітрин",
  compressor: "Швидкість компресорів обраних вітрин",
};

/** A device linked to a cabinet: its controller or an energy meter, with the time it was linked. */
export type ComparedDevice = { nodeId: string; equipmentId: string; label: string; boundAt: string };

export type ComparedCabinetDevices = { id: string; name: string; devices: readonly ComparedDevice[] };

/**
 * #2036: one metric of the devices linked to the selected cabinets (compressor speed of their controllers, active
 * power of their energy meters) on the comparison chart. Same rules as for temperatures: a series exists only when
 * the latest-sample catalog knows it, is named «Вітрина · прилад» and starts when the device was linked.
 */
export function cabinetDeviceSeries(
  cabinets: readonly ComparedCabinetDevices[],
  catalog: readonly TelemetrySample[],
  metric: string,
  limit = LIVE_SELECTION_LIMIT,
): CabinetComparisonSeries {
  const displayNames: Record<string, string> = {};
  const bounds = new Map<string, number>();
  const perCabinet: { id: string; keys: string[] }[] = [];
  const seen = new Set<string>();
  for (const cabinet of cabinets) {
    const cabinetKeys: string[] = [];
    for (const device of cabinet.devices) {
      const boundAt = Date.parse(device.boundAt);
      for (const sample of catalog) {
        if (
          sample.metric !== metric ||
          sample.node_id !== device.nodeId ||
          sample.equipment_id !== device.equipmentId
        )
          continue;
        const key = liveChannelKey(sample);
        if (seen.has(key)) continue;
        seen.add(key);
        cabinetKeys.push(key);
        displayNames[`${sample.node_id}/${sample.channel_id}`] = `${cabinet.name} · ${device.label}`;
        if (Number.isFinite(boundAt)) bounds.set(key, boundAt);
      }
    }
    if (cabinetKeys.length) perCabinet.push({ id: cabinet.id, keys: cabinetKeys });
  }
  const keys: string[] = [];
  const cabinetsWithSeries = new Set<string>();
  for (let index = 0; keys.length < limit; index += 1) {
    let added = false;
    for (const cabinet of perCabinet) {
      const key = cabinet.keys[index];
      if (key === undefined || keys.length >= limit) continue;
      keys.push(key);
      cabinetsWithSeries.add(cabinet.id);
      added = true;
    }
    if (!added) break;
  }
  return { keys: keys.sort(), totalSeries: seen.size, displayNames, bounds, cabinetsWithSeries };
}
