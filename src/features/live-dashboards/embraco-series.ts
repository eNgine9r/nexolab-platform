import {
  autoChannelName,
  uniqueSeriesNames,
  type OperatorNameSources,
  type SeriesIdentity,
} from "@/features/charts/operator-names";
import { operatorEmbracoCelsius } from "@/features/refrigeration/embraco-operator-scale";
import type { TelemetrySample } from "@/lib/telemetry/types";

import type { LiveDashboardItem } from "./types";

/**
 * Only the actual observed Embraco Unit 2 channels at edge-01.
 * This is presentation logic, not an approved hardware temperature calibration.
 */
const OPERATOR_EMBRACO_SERIES = {
  "2-cabinet-temperature": {
    metric: "temperature.cabinet",
    name: "Температура в об’ємі",
    unit: "°C",
  },
  "2-evaporator-temperature": {
    metric: "temperature.evaporator",
    name: "Датчик відтайки",
    unit: "°C",
  },
  "2-compressor-speed": {
    metric: "compressor.speed",
    name: "Обороти компресора",
    unit: "rpm",
  },
} as const;

type OperatorSeriesChannel = keyof typeof OPERATOR_EMBRACO_SERIES;

/** The fields that identify a saved or draft series (a draft item has no id, position or registry row yet). */
type SeriesItemIdentity = {
  channel_ref_id?: string | null;
  node_id?: string | null;
  equipment_id?: string | null;
  channel_id: string;
  metric: string;
};

function configuredOperatorSeries(item: SeriesItemIdentity) {
  if (
    (item.channel_ref_id ?? null) !== null ||
    item.node_id !== "edge-01" ||
    item.equipment_id !== "EMBRACO-2" ||
    !Object.hasOwn(OPERATOR_EMBRACO_SERIES, item.channel_id)
  ) {
    return null;
  }
  const config = OPERATOR_EMBRACO_SERIES[item.channel_id as OperatorSeriesChannel];
  return config.metric === item.metric ? config : null;
}

/** #1852: the operator's short name of one saved series (no technical channel ID in the label). */
export function savedDashboardSeriesLabel(item: SeriesItemIdentity): string {
  return (
    configuredOperatorSeries(item)?.name ??
    autoChannelName({ channelId: item.channel_id, metric: item.metric })
  );
}

/** #1852: the technical identity of a saved series, for tooltips and details only. */
export function savedDashboardSeriesTechnical(
  item: Pick<LiveDashboardItem, "equipment_id" | "channel_id" | "metric">,
): string {
  return [item.equipment_id, item.channel_id, item.metric].filter(Boolean).join(" · ");
}

/**
 * #1852: one name per saved series shown together — the user's cabinet name, then the commissioned name, then the
 * automatic short name; equal names get the device (then channel, then node) as a qualifier. Keyed by item id.
 *
 * #2107 review: a registered item (`channel_ref_id`) is stored without node and equipment, so they are taken from
 * the series' own telemetry; without them no user or commissioned name could be found.
 */
export function savedDashboardSeriesNames(
  series: readonly {
    item: LiveDashboardItem;
    latest?: Pick<TelemetrySample, "node_id" | "equipment_id"> | null;
    history?: readonly Pick<TelemetrySample, "node_id" | "equipment_id">[];
  }[],
  sources: OperatorNameSources = {},
): Map<string, string> {
  const names = new Map<string, string>();
  const entries: { key: string; identity: SeriesIdentity }[] = [];
  // #2107 review: the configured Embraco names are only a fallback below the user's and the commissioned names,
  // and take part in the collision check like every other name
  const configuredNames: Record<string, string> = {};
  for (const { item, latest, history } of series) {
    const observed = latest ?? history?.[0] ?? null;
    const identity = {
      nodeId: item.node_id ?? observed?.node_id ?? "",
      equipmentId: item.equipment_id ?? observed?.equipment_id ?? "",
      channelId: item.channel_id,
      metric: item.metric,
    };
    const configured = configuredOperatorSeries(item);
    if (configured) configuredNames[`${identity.nodeId}/${identity.channelId}`] = configured.name;
    entries.push({ key: item.id, identity });
  }
  const withConfigured: OperatorNameSources = {
    ...sources,
    commissionedNames: { ...configuredNames, ...sources.commissionedNames },
  };
  for (const [key, name] of uniqueSeriesNames(entries, withConfigured)) names.set(key, name.label);
  return names;
}

/** Keep existing channel-cell identity for non-Embraco saved dashboards. */
export function savedDashboardChannelLabel(item: LiveDashboardItem): string {
  return configuredOperatorSeries(item)?.name ?? item.channel_id;
}

export function savedDashboardSeriesUnit(item: LiveDashboardItem): string {
  return configuredOperatorSeries(item)?.unit ?? item.native_unit;
}

export function isOperatorEmbracoTemperature(item: LiveDashboardItem): boolean {
  const config = configuredOperatorSeries(item);
  return config !== null && config.unit === "°C";
}

export interface DisplayedSample {
  value: number;
  unit: string;
  /** Source telemetry remains unknown/null; conversion must not overwrite it. */
  operatorDerived: boolean;
}

export function savedDashboardDisplaySample(
  item: LiveDashboardItem,
  sample: TelemetrySample | null,
): DisplayedSample | null {
  if (!sample) return null;
  const config = configuredOperatorSeries(item);
  if (config) {
    if (
      sample.node_id !== item.node_id ||
      sample.equipment_id !== item.equipment_id ||
      sample.channel_id !== item.channel_id ||
      sample.metric !== item.metric
    ) {
      return null;
    }
    if (config.unit === "°C") {
      const scaled = operatorEmbracoCelsius(sample);
      if (scaled !== null) return { value: scaled, unit: "°C", operatorDerived: true };
    }
  }
  if (sample.quality !== "valid" || sample.value === null || !Number.isFinite(sample.value)) return null;
  return { value: sample.value, unit: config?.unit ?? sample.unit, operatorDerived: false };
}
