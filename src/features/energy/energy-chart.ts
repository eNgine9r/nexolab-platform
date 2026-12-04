import {
  chartSeriesKey,
  type ChartContinuityBreak,
  type ChartFreshnessState,
  type ChartPoint,
  type ChartSegment,
  type ChartSeries,
  type ChartSeriesIdentity,
  type ChartXDomain,
} from "@/features/charts/domain";
import {
  historicalSeriesFreshness,
  newestSampleValidity,
  resolveSeriesFreshness,
  withInvalidNewestSample,
  type SeriesFreshness,
} from "@/features/charts/series-freshness";
import type { EnergyCadenceAuthority } from "@/features/energy/energy-cadence-authority";
import {
  energyHistorySourceEventId,
  isEnergyHistorySegmentStart,
} from "@/features/energy/energy-history-segment";
import {
  ENERGY_METERS,
  ENERGY_METRICS,
  energyMeterOrder,
  isEnergySample,
  resolveEnergyMeter,
  type EnergyMetricId,
  type EnergyMeter,
} from "@/features/energy/energy-telemetry";
import {
  energyMeterIdentity,
  type CommissionedEnergyMeter,
} from "@/features/energy/energy-commissioned-meters";
import { energySeriesSelectionKey, type EnergySeriesSelection } from "./energy-series-selection";
import type { EnergyTelemetryModel } from "@/hooks/use-energy-telemetry";
import type { TelemetrySample } from "@/lib/telemetry/types";

const METER_COLORS: Record<number, string> = {
  1: "#14b8a6",
  200: "#38bdf8",
  201: "#22c55e",
  202: "#a78bfa",
  203: "#f59e0b",
};

function scopedColor(identity: string, metricIndex: number): string {
  let hash = 0;
  for (const char of identity) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return `hsl(${(hash + metricIndex * 137.508) % 360} 75% 65%)`;
}

export interface EnergyChartScene {
  series: ChartSeries[];
  xDomain: ChartXDomain;
}

function freshness(status: EnergyTelemetryModel["status"]): ChartFreshnessState {
  if (status === "live") return "live";
  if (status === "stale") return "stale";
  if (status === "connecting") return "connecting";
  if (status === "reconnecting") return "reconnecting";
  return "offline";
}

const ENERGY_DEFAULT_STALE_AFTER_MS = 30_000;

/**
 * Per-series freshness (#1677): the series' OWN newest sample decides, with the stale threshold the page
 * status already uses (cadence authority per meter, else 30 s). A newest sample without a valid
 * measurement is `invalid`; page connectivity states always win.
 */
function energySeriesFreshness(
  page: ChartFreshnessState,
  group: { meter: { unitId: number }; samples: readonly TelemetrySample[] },
  authority: EnergyCadenceAuthority | null,
  now: number,
): SeriesFreshness {
  let newest: TelemetrySample | null = null;
  for (const sample of group.samples) {
    if (newest === null || Date.parse(sample.captured_at) >= Date.parse(newest.captured_at)) newest = sample;
  }
  if (newest === null) return { freshness: withInvalidNewestSample(page, null) };
  const timestampMs = Date.parse(newest.captured_at);
  return resolveSeriesFreshness({
    page,
    latest: {
      timestampMs,
      valid: newest.quality === "valid" && newest.value !== null && Number.isFinite(newest.value),
    },
    staleAfterMs:
      authority?.maximumSourceGapMs(group.meter.unitId, timestampMs, now) ?? ENERGY_DEFAULT_STALE_AFTER_MS,
    now,
  });
}

function fallbackDomain(samples: readonly TelemetrySample[]): ChartXDomain {
  const timestamps = samples.map((sample) => Date.parse(sample.captured_at)).filter(Number.isFinite);
  const now = Date.now();
  if (timestamps.length === 0) return { fromMs: now - 60 * 60_000, toMs: now };
  const fromMs = Math.min(...timestamps);
  const toMs = Math.max(...timestamps);
  return { fromMs, toMs: toMs > fromMs ? toMs : fromMs + 1 };
}

function resolvedDomain(
  samples: readonly TelemetrySample[],
  window: EnergyTelemetryModel["historyWindow"],
): ChartXDomain {
  const fromMs = window ? Date.parse(window.from) : Number.NaN;
  const toMs = window ? Date.parse(window.to) : Number.NaN;
  if (Number.isFinite(fromMs) && Number.isFinite(toMs) && toMs > fromMs) {
    return { fromMs, toMs };
  }
  return fallbackDomain(samples);
}

function buildSegments(identity: ChartSeriesIdentity, samples: readonly TelemetrySample[]): ChartSegment[] {
  const seriesKey = chartSeriesKey(identity);
  const ordered = [...samples].sort(
    (left, right) =>
      Date.parse(left.captured_at) - Date.parse(right.captured_at) ||
      energyHistorySourceEventId(left.event_id).localeCompare(energyHistorySourceEventId(right.event_id)),
  );
  const segments: ChartSegment[] = [];
  let points: ChartPoint[] = [];
  let activeBreak: ChartContinuityBreak | undefined;
  let pendingBreak: ChartContinuityBreak | undefined;

  const flush = () => {
    if (points.length === 0) return;
    const first = points[0];
    segments.push({
      id: `${seriesKey}:segment:${segments.length}:${first.timestampMs}`,
      seriesKey,
      points,
      ...(activeBreak ? { precedingBreak: activeBreak } : {}),
    });
    points = [];
    activeBreak = undefined;
  };

  for (const sample of ordered) {
    const timestampMs = Date.parse(sample.captured_at);
    if (!Number.isFinite(timestampMs)) continue;
    const sourceEventId = energyHistorySourceEventId(sample.event_id);

    if (isEnergyHistorySegmentStart(sample.event_id)) {
      flush();
      pendingBreak = { reason: "explicit_gap", atMs: timestampMs, sourceEventId };
    }

    if (sample.quality !== "valid" || sample.value === null || !Number.isFinite(sample.value)) {
      flush();
      pendingBreak = { reason: "invalid_quality", atMs: timestampMs, sourceEventId };
      continue;
    }

    if (points.length === 0 && pendingBreak) {
      activeBreak = pendingBreak;
      pendingBreak = undefined;
    }
    points.push({
      id: sourceEventId,
      timestampMs,
      value: sample.value,
      quality: sample.quality,
      sourceEventId,
      ...(activeBreak && points.length === 0 ? { pinReasons: ["segment_boundary"] as const } : {}),
    });
  }
  flush();
  return segments;
}

type EnergySeriesGroup = {
  meter: EnergyMeter;
  metric: (typeof ENERGY_METRICS)[number];
  nodeId: string;
  channelId: string;
};

/** Qualifiers tried in order when two series would otherwise carry the same name. */
const NAME_QUALIFIERS: ReadonlyArray<(group: EnergySeriesGroup) => string | null> = [
  // #1852: the same short bus suffix the meter row shows
  (group) => ("busId" in group.meter ? `шина …${group.meter.busId.slice(-4)}` : null),
  (group) => group.meter.equipmentId,
  (group) => group.nodeId,
  (group) => group.channelId,
];

/**
 * #2126: a series is named by meter and quantity («W1 · Активна потужність»). Equipment and channel IDs are
 * technical detail; they join the name only when two series would otherwise be indistinguishable.
 */
export function energySeriesNames(groups: readonly EnergySeriesGroup[]): string[] {
  let names = groups.map((group) => `${group.meter.label} · ${group.metric.label}`);
  for (const qualifier of NAME_QUALIFIERS) {
    const counts = new Map<string, number>();
    for (const name of names) counts.set(name, (counts.get(name) ?? 0) + 1);
    if ([...counts.values()].every((count) => count === 1)) break;
    names = names.map((name, index) => {
      const extra = (counts.get(name) ?? 0) > 1 ? qualifier(groups[index]) : null;
      return extra ? `${name} · ${extra}` : name;
    });
  }
  return names;
}

export function buildEnergyChartScene({
  samples,
  selectedMetric,
  selectedMetrics,
  selectedPairs,
  selectedUnitIds,
  selectedMeterKeys,
  meters = [],
  status,
  historyWindow,
  cadenceAuthority = null,
  now,
  historical = false,
}: {
  samples: readonly TelemetrySample[];
  selectedMetric?: EnergyMetricId;
  selectedMetrics?: readonly EnergyMetricId[];
  selectedPairs?: readonly EnergySeriesSelection[];
  selectedUnitIds: readonly number[];
  selectedMeterKeys?: readonly string[];
  meters?: readonly CommissionedEnergyMeter[];
  status: EnergyTelemetryModel["status"];
  historyWindow: EnergyTelemetryModel["historyWindow"];
  /** Per-meter stale threshold owner (same rule as the page status); 30 s default without one. */
  cadenceAuthority?: EnergyCadenceAuthority | null;
  /** Evaluation clock (epoch ms); defaults to `Date.now()` at build. A clock overlay handles later ticks. */
  now?: number;
  /** A fixed custom period (#1683): series have no liveness and are labelled historical. */
  historical?: boolean;
}): EnergyChartScene {
  const metrics = new Set(selectedMetrics ?? [selectedMetric ?? ENERGY_METRICS[0].id]);
  const pairs = selectedPairs ? new Set(selectedPairs.map(energySeriesSelectionKey)) : null;
  const selected = new Set(selectedUnitIds);
  const selectedScoped = new Set(selectedMeterKeys ?? []);
  const groups = new Map<
    string,
    {
      meter: EnergyMeter;
      metric: (typeof ENERGY_METRICS)[number];
      nodeId: string;
      channelId: string;
      samples: TelemetrySample[];
    }
  >();
  for (const sample of samples) {
    if (!metrics.has(sample.metric as EnergyMetricId) || !isEnergySample(sample, meters)) continue;
    const meter = resolveEnergyMeter(sample, meters);
    const metric = ENERGY_METRICS.find((item) => item.id === sample.metric);
    if (!meter || !metric) continue;
    const scopedKey = "nodeId" in meter ? energyMeterIdentity(meter.nodeId, meter.equipmentId) : undefined;
    if (scopedKey ? !selectedScoped.has(scopedKey) : !selected.has(meter.unitId)) continue;
    if (
      pairs &&
      !pairs.has(energySeriesSelectionKey({ unitId: meter.unitId, metric: metric.id, meterKey: scopedKey }))
    )
      continue;
    const key = JSON.stringify([
      sample.node_id,
      meter.equipmentId,
      sample.channel_id,
      metric.id,
      metric.expectedUnit,
    ]);
    const group = groups.get(key) ?? {
      meter,
      metric,
      nodeId: sample.node_id,
      channelId: sample.channel_id,
      samples: [],
    };
    group.samples.push(sample);
    groups.set(key, group);
  }

  const chartFreshness = freshness(status);
  const ordered = [...groups.values()].sort(
    (left, right) =>
      energyMeterOrder(left.meter.unitId) - energyMeterOrder(right.meter.unitId) ||
      ENERGY_METRICS.indexOf(left.metric) - ENERGY_METRICS.indexOf(right.metric) ||
      left.nodeId.localeCompare(right.nodeId) ||
      left.meter.equipmentId.localeCompare(right.meter.equipmentId) ||
      left.channelId.localeCompare(right.channelId),
  );
  const names = energySeriesNames(ordered);
  const series = ordered
    .map((group, index) => {
      const identity: ChartSeriesIdentity = {
        nodeId: group.nodeId,
        equipmentId: group.meter.equipmentId,
        channelId: group.channelId,
        metric: group.metric.id,
        nativeUnit: group.metric.expectedUnit,
      };
      return {
        identity,
        name: names[index],
        technicalDetail: `${group.nodeId} · ${group.meter.equipmentId} · ${group.channelId}`,
        colorToken:
          "nodeId" in group.meter
            ? scopedColor(
                energyMeterIdentity(group.nodeId, group.meter.equipmentId),
                ENERGY_METRICS.indexOf(group.metric),
              )
            : group.metric.id === "electrical.power.active"
              ? (METER_COLORS[group.meter.unitId] ?? "#00C6E0")
              : `hsl(${((ENERGY_METRICS.indexOf(group.metric) * ENERGY_METERS.length + energyMeterOrder(group.meter.unitId)) * 137.508) % 360} 75% 65%)`,
        // #1868: measurement lines are solid; metrics are told apart by colour and legend.
        dashStyle: "solid" as const,
        markerShape: "circle" as const,
        ...(historical
          ? historicalSeriesFreshness(newestSampleValidity(group.samples))
          : energySeriesFreshness(chartFreshness, group, cadenceAuthority, now ?? Date.now())),
        segments: buildSegments(identity, group.samples),
        visible: true,
        semanticMode:
          group.metric.id === "electrical.energy.active"
            ? ("cumulative_counter" as const)
            : ("instantaneous" as const),
        displayPrecision: group.metric.digits,
      } satisfies ChartSeries;
    })
    .filter((item) => item.segments.some((segment) => segment.points.length > 0));

  return { series, xDomain: resolvedDomain(samples, historyWindow) };
}
