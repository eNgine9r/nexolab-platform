/**
 * #2278 (AI-01): typed, read-only engineering tools of NEXOLAB AI Lite (ADR 0012).
 *
 * Each tool validates its parameters, reads existing NEXOLAB endpoints through `createReadOnlyFetch` with the
 * signed-in user's credentials, and returns structured values with provenance. Numbers are never produced by a
 * language model: every value here comes from an API response. A missing source is `unavailable` with a reason.
 */
import { compactSensorLabel } from "@/features/refrigeration/compact-sensor-label";
import { cabinetSeriesBounds, cabinetSeriesKeys } from "@/features/refrigeration/cabinet-series";
import { calculateCompressorRuntimeDuty } from "@/features/refrigeration/compressor-runtime";
import { HttpRefrigerationControllerBindingRepository } from "@/features/refrigeration/controller-binding-repository";
import {
  EnergyMeterLinksUnsupportedError,
  HttpEnergyMeterBindingRepository,
} from "@/features/refrigeration/energy-meter-binding-repository";
import type { CommissionedEnergyMeter } from "@/features/energy/energy-commissioned-meters";
import {
  assessCounterContinuity,
  deriveEnergyConsumption,
  ENERGY_CONSUMPTION_ANCHOR_TOLERANCE_MS,
  ENERGY_CONSUMPTION_METRIC,
  energyCheckpoints,
} from "@/features/energy/energy-consumption";
import { selectEnergyBoundarySample } from "@/features/energy/energy-consumption-cache";
import { EMBRACO_METRICS } from "@/features/refrigeration/controller-monitoring";
import {
  DERIVED_THERMODYNAMIC_METRICS,
  HttpRefrigerationThermodynamicsRepository,
  type DerivedThermodynamicMetric,
  type DerivedThermodynamicValue,
} from "@/features/refrigeration/thermodynamics-repository";
import { HttpEquipmentLifecycleRepository } from "@/features/refrigeration/equipment-lifecycle-repository";
import { HttpRefrigerationEquipmentRepository } from "@/features/refrigeration/equipment-repository";
import {
  CHANNEL_TELEMETRY_LABELS,
  channelTelemetryLabel,
  channelWithCurrentReading,
} from "@/features/refrigeration/sensor-configuration";
import {
  HttpRefrigerationStructuralSnapshotRepository,
  clearStructuralSnapshotScope,
  type StructuralChannel,
} from "@/features/refrigeration/structural-snapshot-repository";
import { AlertApiClient } from "@/lib/alerts/api-client";
import { loadTelemetryHistorySlices, TelemetryHistoryVolumeError } from "@/lib/telemetry/history";
import {
  isAggregateUnsupported,
  type HistoryAggregateSeries,
  type HistorySeriesKey,
} from "@/lib/telemetry/history-aggregate";
import { TelemetryRestClient } from "@/lib/telemetry/rest-client";
import type { TelemetrySample } from "@/lib/telemetry/types";

import { defrostEndState, summarizeDefrost } from "./defrost-cycles";
import { rawStatisticsSeries } from "./raw-statistics";
import { validatePredicate, type ValuePredicate } from "../fast-mode/value-predicate";

import { countSamples, type SampleCount } from "./sample-counts";
import {
  AssistantToolError,
  createReadOnlyFetch,
  isRawHistoryMetric,
  type AssistantCredentials,
} from "./read-only-fetch";
import { MAX_RANGE_DAYS, resolveTimeRange, type ResolvedTimeRange } from "./time-range";
import { seriesPoints, type SeriesPoint } from "./series-points";

export const TOOL_ALGORITHM_VERSION = "assistant-tools/v1";

export type ToolStatus = "available" | "unavailable";

export type Provenance = {
  source: string;
  period?: { from: string; to: string; label: string };
  /** The sensor joined this equipment inside the period; its statistics start here (#2278 review). */
  boundToEquipmentSince?: string | null;
  recordCount?: number;
  coveragePercent?: number | null;
  gapCount?: number;
  gapTotalSeconds?: number;
  quality?: string;
  algorithm: string;
  kind: "measured" | "calculated" | "estimated";
};

export type SensorSummary = {
  channelId: string;
  label: string;
  compactLabel: string;
  metric: string;
  unit: string;
  value: number | null;
  quality: string;
  capturedAt: string | null;
  fresh: boolean;
};

export type SeriesStatistics = {
  channelId: string;
  label: string;
  compactLabel: string;
  metric: string;
  unit: string | null;
  minimum: number | null;
  maximum: number | null;
  /** Mean of the valid samples (not time-weighted), as the chart statistics define it. */
  average: number | null;
  validCount: number;
  invalidCount: number;
  provenance: Provenance;
  /** #2285 (AI-08): the series identity and its chart points from the same aggregate (see series-points.ts). */
  nodeId?: string;
  equipmentId?: string;
  series?: SeriesPoint[];
  /** How the aggregate returned the series: its readings themselves (`raw`) or bucket extrema (`aggregate`). */
  seriesMode?: "raw" | "aggregate";
  /** #2440: the measurement count of the series (`count_temperature_samples` only). */
  counts?: SampleCount;
};

export type ToolContext = {
  apiBaseUrl: string;
  credentials: AssistantCredentials;
  fetchImpl?: typeof fetch;
  now?: () => Date;
  signal?: AbortSignal;
};

type Clients = {
  /** Status of the last response, for clients that report a failure without it. */
  lastStatus: () => number;
  equipment: HttpRefrigerationEquipmentRepository;
  snapshots: HttpRefrigerationStructuralSnapshotRepository;
  /** Read only: the guarded fetch refuses every method of it except the binding history GET. */
  lifecycle: HttpEquipmentLifecycleRepository;
  telemetry: TelemetryRestClient;
  alerts: AlertApiClient;
  /** #2283 (AI-06): read only; the guarded fetch refuses its bind (PUT). */
  controllers: HttpRefrigerationControllerBindingRepository;
  /** #2283 (AI-06): circuits and their derived values, read only. */
  thermodynamics: HttpRefrigerationThermodynamicsRepository;
  /** #2283 (AI-06): the cabinet's linked energy meters, read only; the guarded fetch refuses bind and unbind. */
  energyMeters: HttpEnergyMeterBindingRepository;
  dispose: () => void;
};

/** The request's own signal and the tool context's, combined: either one aborts the read. */
function withContextSignal(
  init: RequestInit | undefined,
  signal: AbortSignal | undefined,
): RequestInit | undefined {
  const own = init?.signal ?? undefined;
  if (!signal || own === signal) return init;
  if (!own) return { ...init, signal };
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (own.aborted || signal.aborted) controller.abort();
  else {
    own.addEventListener("abort", abort, { once: true });
    signal.addEventListener("abort", abort, { once: true });
  }
  return { ...init, signal: controller.signal };
}

let scopeCounter = 0;

function clients(context: ToolContext): Clients {
  const guarded = createReadOnlyFetch({
    apiBaseUrl: context.apiBaseUrl,
    credentials: context.credentials,
    fetchImpl: context.fetchImpl,
  });
  let lastStatus = 0;
  const fetchImpl: typeof fetch = async (input, init) => {
    // #2284 review: every read of a request stops with it, including clients that take no signal of their own
    const response = await guarded(input, withContextSignal(init, context.signal));
    lastStatus = response.status;
    return response;
  };
  // a scope of its own: nothing read for one user is served to another from the shared snapshot cache
  scopeCounter += 1;
  const scope = `assistant:${Date.now().toString(36)}:${scopeCounter}`;
  return {
    lastStatus: () => lastStatus,
    equipment: new HttpRefrigerationEquipmentRepository({ apiBaseUrl: context.apiBaseUrl, fetchImpl }),
    snapshots: new HttpRefrigerationStructuralSnapshotRepository({
      apiBaseUrl: context.apiBaseUrl,
      scope,
      fetchImpl,
    }),
    lifecycle: new HttpEquipmentLifecycleRepository({ apiBaseUrl: context.apiBaseUrl, fetchImpl }),
    telemetry: new TelemetryRestClient(context.apiBaseUrl, { fetch: fetchImpl, timeoutMs: 10_000 }),
    alerts: new AlertApiClient(context.apiBaseUrl, { fetch: fetchImpl, timeoutMs: 10_000 }),
    controllers: new HttpRefrigerationControllerBindingRepository(context.apiBaseUrl, fetchImpl),
    thermodynamics: new HttpRefrigerationThermodynamicsRepository(context.apiBaseUrl, fetchImpl),
    energyMeters: new HttpEnergyMeterBindingRepository(context.apiBaseUrl, fetchImpl),
    dispose: () => clearStructuralSnapshotScope(scope),
  };
}

async function withClients<T>(context: ToolContext, run: (api: Clients) => Promise<T>): Promise<T> {
  const api = clients(context);
  try {
    return await run(api);
  } catch (error) {
    throw toolError(error, api.lastStatus());
  } finally {
    api.dispose();
  }
}

/** The reused clients wrap fetch failures; the assistant's own refusal or a 401/403 stays visible as such. */
function toolError(error: unknown, lastStatus = 0): AssistantToolError {
  let current: unknown = error;
  for (let depth = 0; depth < 4 && current; depth += 1) {
    if (current instanceof AssistantToolError) return current;
    current = current instanceof Error ? current.cause : undefined;
  }
  const reported = (error as { status?: unknown } | null)?.status;
  const status = typeof reported === "number" ? reported : lastStatus;
  if (status === 404)
    return new AssistantToolError("not_found", "The requested equipment or data does not exist");
  if (status === 401) return new AssistantToolError("unauthenticated", "Sign in again to use the assistant");
  if (status === 403) return new AssistantToolError("denied", "No permission for this data");
  return new AssistantToolError("upstream_error", error instanceof Error ? error.message : "Request failed");
}

function requireEquipmentId(params: Record<string, unknown>): string {
  const value = params.equipmentId;
  if (typeof value !== "string" || !/^[A-Za-z0-9._:-]{1,64}$/.test(value)) {
    throw new AssistantToolError("invalid_parameters", "equipmentId is required");
  }
  return value;
}

function optionalMetric(params: Record<string, unknown>): string | null {
  const value = params.metric;
  if (value === undefined || value === null) return null;
  if (typeof value !== "string" || !/^[a-z0-9_.]{1,64}$/.test(value)) {
    throw new AssistantToolError("invalid_parameters", "metric is a lowercase metric id");
  }
  return value;
}

function optionalChannels(params: Record<string, unknown>): Set<string> | null {
  const value = params.channelIds;
  if (value === undefined || value === null) return null;
  if (
    !Array.isArray(value) ||
    value.length === 0 ||
    value.length > 24 ||
    value.some((item) => typeof item !== "string")
  ) {
    throw new AssistantToolError("invalid_parameters", "channelIds is 1–24 channel ids");
  }
  return new Set(value as string[]);
}

function matchesMetric(metric: string, wanted: string | null): boolean {
  if (!wanted) return true;
  return metric === wanted || metric.startsWith(`${wanted}.`);
}

/** `list_equipment`: the equipment the user may see. */
export async function listEquipment(context: ToolContext) {
  return withClients(context, async (api) => {
    const items = await api.equipment.list();
    return {
      status: "available" as ToolStatus,
      items: items.map((item) => ({
        id: item.id,
        code: item.code,
        name: item.name,
        location: item.location,
      })),
      provenance: {
        source: "GET /api/v1/equipment",
        algorithm: TOOL_ALGORITHM_VERSION,
        kind: "measured" as const,
      },
    };
  });
}

/**
 * #2278 review: a value is current only when the scheme would show it as current. With a validity deadline the
 * deadline decides; without one the value must be known, of good quality and captured within the live window
 * (the same rules as the scheme, `channelWithCurrentReading` and `channelTelemetryLabel`). Stale telemetry is never
 * presented as live (AGENTS.md).
 */
function currentReading(channel: StructuralChannel, now: number): { value: number | null; quality: string } {
  if (channel.sampleState !== "known" || channel.latestValue === null) {
    return { value: null, quality: channel.sampleState === "stale" ? "stale" : channel.quality };
  }
  const checked = channelWithCurrentReading(channel, now);
  if (checked.latestValue === null) return { value: null, quality: "stale" };
  if (channel.sampleValidUntil != null) return { value: checked.latestValue, quality: checked.quality };
  return channelTelemetryLabel(checked, now) === CHANNEL_TELEMETRY_LABELS.live
    ? { value: checked.latestValue, quality: checked.quality }
    : { value: null, quality: "stale" };
}

async function sensorsOf(
  api: Clients,
  equipmentId: string,
  now: number,
): Promise<{ sensors: SensorSummary[]; nodeOf: Map<string, string> }> {
  const snapshot = await api.snapshots.get(equipmentId);
  const channels = new Map(snapshot.channels.map((channel) => [channel.channelId, channel]));
  const nodeOf = new Map<string, string>();
  const sensors = snapshot.bindings
    .filter((binding) => binding.unboundAt === null)
    .map((binding): SensorSummary => {
      nodeOf.set(binding.channelId, binding.nodeId);
      const channel = channels.get(binding.channelId);
      const label = binding.label.trim() || binding.channelId;
      const reading = channel ? currentReading(channel, now) : { value: null, quality: "no-data" };
      return {
        channelId: binding.channelId,
        label,
        compactLabel: compactSensorLabel(label),
        metric: channel?.metric ?? "unknown",
        unit: channel?.unit ?? "",
        value: reading.value,
        quality: reading.quality,
        capturedAt: channel?.capturedAt ?? null,
        fresh: reading.value !== null,
      };
    });
  return { sensors, nodeOf };
}

/** `history/aggregate` accepts at most this many series in one request. */
const AGGREGATE_SERIES_LIMIT = 24;
/**
 * #2283 (AI-06): raw readings read for statistics on a backend without the aggregated history, every series of one
 * answer together (a quarter of the raw-history page's own bound); a larger read is refused with «choose a shorter
 * period», never truncated.
 */
export const RAW_STATISTICS_MAX_ROWS = 125_000;

/** The Telemetry API pages its latest-sample catalog; at most this many pages are read for one answer. */
const CATALOG_PAGE_SIZE = 1000;
const CATALOG_MAX_PAGES = 50;

/** #2278 review: the complete latest-series catalog, following `next_offset`; a partial catalog is an error. */
async function latestCatalog(api: Clients, signal: AbortSignal | undefined): Promise<TelemetrySample[]> {
  const items: TelemetrySample[] = [];
  let offset: number | null = 0;
  for (let page = 0; offset !== null; page += 1) {
    if (page >= CATALOG_MAX_PAGES) {
      throw new AssistantToolError("unavailable", "The telemetry series catalog is too large to read");
    }
    const response = await api.telemetry.latest({ limit: CATALOG_PAGE_SIZE, offset }, signal);
    items.push(...(response.items as TelemetrySample[]));
    offset = response.next_offset;
  }
  return items;
}

/** `list_sensors` / `get_current_readings`: bound sensors of one piece of equipment with their current reading. */
export async function getCurrentReadings(context: ToolContext, params: Record<string, unknown>) {
  const equipmentId = requireEquipmentId(params);
  const metric = optionalMetric(params);
  return withClients(context, async (api) => {
    const { sensors } = await sensorsOf(api, equipmentId, (context.now?.() ?? new Date()).getTime());
    const items = sensors.filter((sensor) => matchesMetric(sensor.metric, metric));
    return {
      status: (items.length ? "available" : "unavailable") as ToolStatus,
      reason: items.length ? undefined : "no bound sensor of this kind on the equipment",
      equipmentId,
      items,
      provenance: {
        source: `GET /api/v1/equipment/${equipmentId}/structural-snapshot`,
        algorithm: TOOL_ALGORITHM_VERSION,
        kind: "measured" as const,
      },
    };
  });
}

function coveragePercent(series: HistoryAggregateSeries, range: ResolvedTimeRange): number | null {
  const statistics = series.statistics;
  if (!statistics || statistics.first_valid_ms === null || statistics.last_valid_ms === null) return null;
  const from = range.from.getTime();
  const to = range.to.getTime();
  const covered = Math.max(
    0,
    Math.min(statistics.last_valid_ms, to) - Math.max(statistics.first_valid_ms, from),
  );
  const observed = Math.max(0, covered - statistics.gap_total_ms);
  return Math.round((observed / (to - from)) * 1000) / 10;
}

/**
 * #2447 review: a condition in °C is applied only to the readings stored in °C. A unit change inside the period
 * (a reading in °F or K before one in °C) leaves those rows out of the count, named as excluded.
 */
function celsiusCount(
  key: HistorySeriesKey,
  samples: readonly TelemetrySample[],
  range: ResolvedTimeRange,
  predicate: ValuePredicate | null,
): { counts: SampleCount; countedSeries: HistoryAggregateSeries } {
  const period = { fromMs: range.from.getTime(), toMs: range.to.getTime() };
  const all = rawStatisticsSeries(key, samples, period);
  const celsius = rawStatisticsSeries(
    key,
    samples.filter((sample) => sample.unit === "degC"),
    period,
  );
  return {
    counts: {
      ...countSamples(celsius.raw, predicate),
      otherUnitRecords: all.raw.length - celsius.raw.length,
    },
    // #2447 review: the coverage of a count is that of the readings it counted, never of rows in another unit
    countedSeries: celsius,
  };
}

/**
 * #2440 (AI-06): a measurement count reads the raw readings of each series (never the aggregate, whose buckets hold no
 * single readings) and counts them with `countSamples`; the option is internal, a tool parameter cannot switch it on.
 */
type StatisticsOptions = { count?: { predicate: ValuePredicate | null } };

/**
 * `get_temperature_statistics`, `get_pressure_statistics`, `get_data_quality`: whole-window statistics of the bound
 * sensors from the original rows (server-side, never from chart points).
 */
export async function getStatistics(
  context: ToolContext,
  params: Record<string, unknown>,
  options: StatisticsOptions = {},
) {
  const equipmentId = requireEquipmentId(params);
  const metric = optionalMetric(params);
  const wantedChannels = optionalChannels(params);
  const range = resolveTimeRange(params.timeRange, context.now?.() ?? new Date());
  const counting = options.count;
  return withClients(context, async (api) => {
    const { sensors, nodeOf } = await sensorsOf(api, equipmentId, range.to.getTime());
    // #2278 review: the snapshot may not know a legacy sensor's metric ("unknown"); such a sensor is kept until its
    // series in the telemetry catalog says what it measures (the series filter below applies the metric)
    const chosen = sensors.filter(
      (sensor) =>
        (sensor.metric === "unknown" || matchesMetric(sensor.metric, metric)) &&
        (!wantedChannels || wantedChannels.has(sensor.channelId)),
    );
    if (!chosen.length) {
      return {
        status: "unavailable" as ToolStatus,
        reason: "no bound sensor of this kind",
        equipmentId,
        items: [],
      };
    }
    const catalog = await latestCatalog(api, context.signal);
    const keys = cabinetSeriesKeys(
      chosen.map((sensor) => ({
        nodeId: nodeOf.get(sensor.channelId) ?? "",
        channelId: sensor.channelId,
        unboundAt: null,
      })),
      catalog,
    );
    // a catalog key is node|equipment|channel|metric|unit (liveChannelKey); the API addresses the first four
    const series = keys
      .map((catalogKey) => {
        const [node_id, equipment_id, channel_id, seriesMetric] = catalogKey
          .split("|")
          .map((part) => decodeURIComponent(part));
        const key: HistorySeriesKey = { node_id, equipment_id, channel_id, metric: seriesMetric };
        return { catalogKey, key };
      })
      .filter(({ key }) => matchesMetric(key.metric, metric));
    if (!series.length) {
      return {
        status: "unavailable" as ToolStatus,
        reason: "no stored telemetry series for these sensors",
        equipmentId,
        items: [],
      };
    }
    // #2278 review: a sensor that came from another cabinet brings no earlier readings into this one. Each series
    // starts at the beginning of its uninterrupted binding here (same rule as the cabinet charts, #1955/#2089).
    // The binding history (closed bindings too) tells a rename in place from a move between cabinets.
    const chosenChannels = new Set(chosen.map((sensor) => sensor.channelId));
    const history = await api.lifecycle.listBindings(equipmentId, true);
    const bounds = cabinetSeriesBounds(
      history.filter((binding) => chosenChannels.has(binding.channelId)),
      catalog,
    );
    const groups = new Map<number, HistorySeriesKey[]>();
    const joinedLater: string[] = [];
    const requested = new Set<string>();
    for (const { catalogKey, key } of series) {
      // two units of one series (a unit change) are one API series
      const apiKey = [key.node_id, key.equipment_id, key.channel_id, key.metric].join("\u0000");
      if (requested.has(apiKey)) continue;
      requested.add(apiKey);
      const bound = bounds.get(catalogKey);
      const fromMs = Math.max(range.from.getTime(), bound ?? Number.NEGATIVE_INFINITY);
      if (fromMs >= range.to.getTime()) {
        joinedLater.push(key.channel_id);
        continue;
      }
      groups.set(fromMs, [...(groups.get(fromMs) ?? []), key]);
    }
    const answered: {
      item: HistoryAggregateSeries;
      range: ResolvedTimeRange;
      boundedSince: string | null;
      fromMs: number;
      bucketMs: number;
      toMs: number;
      counts?: SampleCount;
      countedSeries?: HistoryAggregateSeries;
    }[] = [];
    // #2283 (AI-06): set once the backend answers that it has no aggregated history; every group then reads raw
    // #2440: a measurement count always reads raw
    let rawOnly = counting !== undefined;
    let rawRows = 0;
    let rawTooLarge = false;
    const notReadRaw: string[] = [];
    const readRaw = async (group: HistorySeriesKey[], seriesRange: ResolvedTimeRange) => {
      notReadRaw.push(...group.filter((key) => !isRawHistoryMetric(key.metric)).map((key) => key.channel_id));
      // #2283: one series per raw read (the server filters by channel), so only the asked series' rows travel
      for (const key of group.filter((entry) => isRawHistoryMetric(entry.metric))) {
        if (rawTooLarge) return;
        const samples: TelemetrySample[] = [];
        try {
          await loadTelemetryHistorySlices(
            api.telemetry as unknown as Parameters<typeof loadTelemetryHistorySlices>[0],
            {
              node_id: key.node_id,
              equipment_id: key.equipment_id,
              channel_id: key.channel_id,
              metric: key.metric,
            },
            // #2423 review: the raw API excludes `to`, the aggregate includes it; one millisecond more, then filtered
            { from: seriesRange.from, to: new Date(seriesRange.to.getTime() + 1) },
            { signal: context.signal, maxRows: Math.max(1, RAW_STATISTICS_MAX_ROWS - rawRows) },
            (rows) => {
              for (const row of rows) samples.push(row as unknown as TelemetrySample);
            },
          );
        } catch (error) {
          if (!(error instanceof TelemetryHistoryVolumeError)) throw error;
          rawTooLarge = true;
          return;
        }
        rawRows += samples.length;
        const item = rawStatisticsSeries(key, samples, {
          fromMs: seriesRange.from.getTime(),
          toMs: seriesRange.to.getTime(),
        });
        answered.push({
          item,
          range: seriesRange,
          boundedSince:
            seriesRange.from.getTime() > range.from.getTime() ? seriesRange.from.toISOString() : null,
          fromMs: seriesRange.from.getTime(),
          bucketMs: 0,
          toMs: seriesRange.to.getTime(),
          ...(counting ? celsiusCount(key, samples, seriesRange, counting.predicate) : {}),
        });
      }
    };
    for (const [fromMs, group] of [...groups.entries()].sort(([a], [b]) => a - b)) {
      const bounded = fromMs > range.from.getTime();
      const seriesRange: ResolvedTimeRange = bounded
        ? {
            from: new Date(fromMs),
            to: range.to,
            label: `${range.label}, з ${new Date(fromMs).toISOString()}`,
          }
        : range;
      if (rawOnly) {
        await readRaw(group, seriesRange);
        continue;
      }
      // #2278 review: the API takes at most 24 series per request; a scheme may bind 48, none is dropped
      for (let start = 0; start < group.length; start += AGGREGATE_SERIES_LIMIT) {
        let response;
        try {
          response = await api.telemetry.historyAggregate(
            {
              from: seriesRange.from,
              to: seriesRange.to,
              series: group.slice(start, start + AGGREGATE_SERIES_LIMIT),
              buckets: 60,
              statistics: true,
            },
            context.signal,
          );
        } catch (error) {
          if (!isAggregateUnsupported(error) || start > 0) throw error;
          rawOnly = true;
          break;
        }
        for (const item of response.series) {
          answered.push({
            item,
            range: seriesRange,
            boundedSince: bounded ? seriesRange.from.toISOString() : null,
            fromMs: response.fromMs,
            bucketMs: response.bucketMs,
            toMs: response.toMs,
          });
        }
      }
      if (rawOnly) await readRaw(group, seriesRange);
    }
    const byChannel = new Map(chosen.map((sensor) => [sensor.channelId, sensor]));
    const items: SeriesStatistics[] = answered.map(
      ({ item, range: seriesRange, boundedSince, fromMs, bucketMs, toMs, counts, countedSeries }) => {
        const sensor = byChannel.get(item.channel_id);
        const statistics = item.statistics;
        const label = sensor?.label ?? item.channel_id;
        return {
          channelId: item.channel_id,
          label,
          compactLabel: compactSensorLabel(label),
          metric: item.metric,
          // #2447 review: a count counts the readings stored in °C only; its unit is theirs, never that of a later
          // reading in another unit
          unit: counts ? "degC" : item.unit,
          minimum: statistics?.minimum ?? null,
          maximum: statistics?.maximum ?? null,
          average:
            statistics && statistics.valid_count > 0 ? statistics.valid_sum / statistics.valid_count : null,
          validCount: statistics?.valid_count ?? item.validCount,
          invalidCount: statistics?.invalid_count ?? item.count - item.validCount,
          nodeId: item.node_id,
          equipmentId: item.equipment_id,
          series: seriesPoints(item, fromMs, bucketMs, toMs),
          seriesMode: item.mode,
          ...(counts ? { counts } : {}),
          provenance: {
            source:
              item.mode === "raw" && rawOnly
                ? "GET /api/v1/telemetry/history (raw readings; this server has no aggregated history)"
                : "GET /api/v1/telemetry/history/aggregate",
            period: {
              from: seriesRange.from.toISOString(),
              to: seriesRange.to.toISOString(),
              label: seriesRange.label,
            },
            boundToEquipmentSince: boundedSince,
            recordCount: item.count,
            coveragePercent: coveragePercent(countedSeries ?? item, seriesRange),
            gapCount: statistics?.gap_count ?? 0,
            gapTotalSeconds: Math.round((statistics?.gap_total_ms ?? 0) / 1000),
            algorithm: TOOL_ALGORITHM_VERSION,
            kind: "measured" as const,
          },
        };
      },
    );
    if (rawTooLarge) {
      return {
        status: "unavailable" as ToolStatus,
        reason: "too many readings in the period for one answer; choose a shorter period",
        equipmentId,
        items: [],
        joinedAfterPeriod: joinedLater,
      };
    }
    // #2423 review: on a server without aggregated history, the series not read (other than temperatures and
    // pressures) are named in the answer, never dropped silently, and «not readable» is not «no readings»
    const notRead = [...new Set(notReadRaw)].map((channelId) =>
      compactSensorLabel(byChannel.get(channelId)?.label ?? channelId),
    );
    // #2278 review: an entry with no readings is not an answer; it stays in `items` for data-quality reporting
    const measured = items.some((item) => item.validCount > 0);
    return {
      status: (measured ? "available" : "unavailable") as ToolStatus,
      reason: measured
        ? undefined
        : joinedLater.length && !items.length
          ? "the sensors were bound to this equipment after the period"
          : notRead.length && !items.length
            ? "this server has no aggregated history, and these sensors are not read raw"
            : "no stored readings in the period",
      equipmentId,
      items,
      joinedAfterPeriod: joinedLater,
      ...(notRead.length ? { notReadOnThisServer: notRead } : {}),
    };
  });
}

/**
 * `count_temperature_samples` (#2440, AI-06): how many valid temperature readings each bound sensor stored in the
 * period, and how many of them satisfy an optional value condition, from the raw readings with the server's identity
 * and time rules (`sample-counts.ts`). Bounded like the statistics: one series per raw read, at most 125 000 readings
 * per answer, refused beyond that; never an estimate from a nominal reading interval.
 */
export async function countTemperatureSamples(context: ToolContext, params: Record<string, unknown>) {
  const predicate = validatePredicate(params.predicate ?? null);
  if (predicate === undefined) {
    throw new AssistantToolError("invalid_parameters", "Invalid condition");
  }
  const { predicate: _condition, ...rest } = params;
  void _condition;
  return getStatistics(context, { ...rest, metric: "temperature" }, { count: { predicate } });
}

/** `compare_periods`: the same statistics for two periods, same series and method on both sides. */
export async function comparePeriods(context: ToolContext, params: Record<string, unknown>) {
  const first = await getStatistics(context, { ...params, timeRange: params.firstRange });
  const second = await getStatistics(context, { ...params, timeRange: params.secondRange });
  return {
    status: first.status === "available" && second.status === "available" ? "available" : "unavailable",
    first,
    second,
  };
}

/** `get_active_alerts` / `get_alert_history`: the alert journal as the Alerts screen reads it. */
export async function getAlerts(context: ToolContext, params: Record<string, unknown>) {
  const state = params.state;
  if (
    state !== undefined &&
    state !== "active" &&
    state !== "acknowledged" &&
    state !== "resolved" &&
    state !== "closed"
  ) {
    throw new AssistantToolError("invalid_parameters", "state is active, acknowledged, resolved or closed");
  }
  const limit =
    typeof params.limit === "number" && Number.isInteger(params.limit)
      ? Math.min(Math.max(params.limit, 1), 100)
      : 50;
  return withClients(context, async (api) => {
    const page = await api.alerts.listAlerts(
      { state: state as "active" | undefined, limit, offset: 0 },
      context.signal,
    );
    return {
      status: "available" as ToolStatus,
      items: page.items,
      total: page.count,
      provenance: {
        source: "GET /api/v1/alerts",
        algorithm: TOOL_ALGORITHM_VERSION,
        kind: "measured" as const,
      },
    };
  });
}

/**
 * #2283 (AI-06): the raw readings one answer may read: the per-metric budget of the controller screen (its 500 000-row
 * budget shared by eight metrics), so an answer never loads more than that screen does.
 */
export const COMPRESSOR_RUNTIME_MAX_ROWS = 62_500;

export type CompressorRuntimeResult = {
  status: ToolStatus;
  reason?: string;
  equipmentId: string;
  /** Kwork = tON / tValid, % of the time with valid compressor speed readings. */
  dutyPercent: number | null;
  /** tValid as a share of the period the controller was bound to this equipment. */
  coveragePercent: number | null;
  runningSeconds: number | null;
  observedSeconds: number | null;
  requestedSeconds: number | null;
  continuityBreaks: number | null;
  startCount: number | null;
  provenance: Provenance;
};

/**
 * `get_compressor_runtime` (#2283, AI-06): the compressor duty Kwork = tON / tValid of the cabinet's bound controller,
 * computed here by the algorithm of the controller screen (`compressor-runtime.ts`), with its coverage, continuity
 * breaks and starts. The raw speed readings are read through the guarded transport for this one metric of this one
 * controller, since the controller was bound and within 31 days, under a row budget; they never leave this function.
 */
export async function getCompressorRuntime(
  context: ToolContext,
  params: Record<string, unknown>,
): Promise<CompressorRuntimeResult> {
  const equipmentId = requireEquipmentId(params);
  const range = resolveTimeRange(params.timeRange, context.now?.() ?? new Date());
  const period = { from: range.from.toISOString(), to: range.to.toISOString(), label: range.label };
  const empty = (reason: string, boundToEquipmentSince: string | null = null): CompressorRuntimeResult => ({
    status: "unavailable",
    reason,
    equipmentId,
    dutyPercent: null,
    coveragePercent: null,
    runningSeconds: null,
    observedSeconds: null,
    requestedSeconds: null,
    continuityBreaks: null,
    startCount: null,
    provenance: {
      source: "GET /api/v1/equipment/{id}/controller-binding",
      period,
      boundToEquipmentSince,
      algorithm: TOOL_ALGORITHM_VERSION,
      kind: "calculated",
    },
  });
  return withClients(context, async (api) => {
    const binding = await api.controllers.get(equipmentId, context.signal);
    if (!binding) return empty("no compressor controller is bound to this equipment");
    // the same controller may have served another cabinet before: nothing before its binding counts here
    const boundAtMs = Date.parse(binding.boundAt);
    if (!Number.isFinite(boundAtMs)) return empty("the controller binding has no valid time");
    const fromMs = Math.max(range.from.getTime(), boundAtMs);
    const since = fromMs > range.from.getTime() ? new Date(fromMs).toISOString() : null;
    if (fromMs >= range.to.getTime())
      return empty("the controller was bound to this equipment after the period");
    const analysed = { from: new Date(fromMs), to: range.to };
    const samples: { capturedAt: string; value: number | null; quality: string; eventId: string }[] = [];
    try {
      await loadTelemetryHistorySlices(
        // the loader reads pages through `history` only; the client is the guarded one of this tool
        api.telemetry as unknown as Parameters<typeof loadTelemetryHistorySlices>[0],
        {
          node_id: binding.nodeId,
          equipment_id: binding.controllerEquipmentId,
          metric: EMBRACO_METRICS.compressorSpeed,
        },
        analysed,
        { signal: context.signal, maxRows: COMPRESSOR_RUNTIME_MAX_ROWS },
        (rows) => {
          for (const row of rows) {
            samples.push({
              capturedAt: row.captured_at,
              value: row.value,
              quality: row.quality,
              eventId: row.event_id,
            });
          }
        },
      );
    } catch (error) {
      if (error instanceof TelemetryHistoryVolumeError) {
        return empty("too many readings in the period for one answer; choose a shorter period", since);
      }
      throw error;
    }
    const duty = calculateCompressorRuntimeDuty(samples, {
      from: analysed.from.toISOString(),
      to: analysed.to.toISOString(),
    });
    const seconds = (ms: number) => Math.round(ms / 1000);
    return {
      status: duty.status,
      reason: duty.status === "available" ? undefined : "no valid compressor speed readings in the period",
      equipmentId,
      dutyPercent: duty.dutyPercent,
      coveragePercent: duty.coveragePercent,
      runningSeconds: seconds(duty.runningMs),
      observedSeconds: seconds(duty.observedMs),
      requestedSeconds: seconds(duty.requestedMs),
      continuityBreaks: duty.continuityBreaks,
      startCount: duty.startCount,
      provenance: {
        source: "GET /api/v1/telemetry/history (compressor.speed of the bound controller)",
        period,
        boundToEquipmentSince: since,
        recordCount: samples.length,
        coveragePercent: duty.coveragePercent,
        gapCount: duty.continuityBreaks,
        algorithm: `${TOOL_ALGORITHM_VERSION}+compressor-runtime`,
        kind: "calculated",
      },
    };
  });
}

export type EnergyMeterConsumption = {
  label: string;
  meterEquipmentId: string;
  nodeId: string;
  /** `ready`: a counter difference; `discontinuity`: a reset or a replaced meter inside the period; never a guess. */
  status: "ready" | "unavailable" | "discontinuity";
  kwh: number | null;
  /** The part of the period the meter was linked to the cabinet. */
  from: string;
  to: string;
  reason: string | null;
};

export type EnergyConsumptionResult = {
  status: ToolStatus;
  reason?: string;
  equipmentId: string;
  /**
   * The meters linked to the cabinet NOW, each with a counter difference for the whole asked period. The server lists
   * only current links, so a meter unlinked since then is not included: this is never called the cabinet's total.
   */
  totalKwh: number | null;
  scope: "currently_linked_meters";
  meters: EnergyMeterConsumption[];
  provenance: Provenance;
};

/**
 * `get_energy_consumption` (#2283, AI-06): the energy a cabinet consumed, only from the cumulative counters of the
 * meters linked to it (`GET /api/v1/equipment/{id}/energy-meters`, migration 0044), with the energy page's own method:
 * the counter difference between valid readings at the period's edges (within 5 minutes of each edge), and readings at
 * up to six checkpoints inside it, so a reset or a replaced meter makes the result «discontinuity», never a wrong
 * number. A meter linked inside the period counts from its link. Nothing is estimated from power.
 */
export async function getEnergyConsumption(
  context: ToolContext,
  params: Record<string, unknown>,
): Promise<EnergyConsumptionResult> {
  const equipmentId = requireEquipmentId(params);
  const range = resolveTimeRange(params.timeRange, context.now?.() ?? new Date());
  const period = { from: range.from.toISOString(), to: range.to.toISOString(), label: range.label };
  const provenance = {
    source: "GET /api/v1/equipment/{id}/energy-meters",
    period,
    algorithm: TOOL_ALGORITHM_VERSION,
    kind: "measured" as const,
  };
  const empty = (reason: string, meters: EnergyMeterConsumption[] = []): EnergyConsumptionResult => ({
    status: "unavailable",
    reason,
    equipmentId,
    totalKwh: null,
    scope: "currently_linked_meters",
    meters,
    provenance,
  });
  return withClients(context, async (api) => {
    let links;
    try {
      links = await api.energyMeters.list(equipmentId, context.signal);
    } catch (error) {
      if (error instanceof EnergyMeterLinksUnsupportedError) {
        return empty(
          "this server does not offer cabinet energy meters yet; they arrive with the backend update",
        );
      }
      throw error;
    }
    if (!links.length) return empty("no energy meter is linked to this equipment");
    const tolerance = ENERGY_CONSUMPTION_ANCHOR_TOLERANCE_MS;
    const meters: EnergyMeterConsumption[] = [];
    for (const link of links) {
      const boundAtMs = Date.parse(link.boundAt);
      const fromMs = Math.max(range.from.getTime(), Number.isFinite(boundAtMs) ? boundAtMs : Infinity);
      const base = { label: link.label, meterEquipmentId: link.meterEquipmentId, nodeId: link.nodeId };
      if (!Number.isFinite(fromMs) || fromMs >= range.to.getTime()) {
        meters.push({
          ...base,
          status: "unavailable",
          kwh: null,
          from: period.from,
          to: period.to,
          reason: "linked after the period",
        });
        continue;
      }
      const window = { from: new Date(fromMs), to: range.to };
      const meter: CommissionedEnergyMeter = {
        nodeId: link.nodeId,
        busId: "",
        unitId: 0,
        equipmentId: link.meterEquipmentId,
        label: link.label,
        modelLabel: "",
        family: "sdm120",
      };
      // one bounded page around each edge or checkpoint, of this one meter's counter
      const reading = async (at: Date) => {
        const response = await api.telemetry.history(
          {
            node_id: link.nodeId,
            equipment_id: link.meterEquipmentId,
            metric: ENERGY_CONSUMPTION_METRIC,
            from: new Date(at.getTime() - tolerance),
            to: new Date(at.getTime() + 1),
            limit: 200,
            offset: 0,
          },
          context.signal,
        );
        return selectEnergyBoundarySample(response.items, meter, at, tolerance, link.nodeId);
      };
      const [start, end] = await Promise.all([reading(window.from), reading(window.to)]);
      let result = deriveEnergyConsumption(start, end, meter);
      if (result.status === "ready") {
        const interior = await Promise.all(energyCheckpoints(window.from, window.to).map(reading));
        const broken = assessCounterContinuity([start, ...interior, end]);
        if (broken) result = { ...result, ...broken, valueKwh: null };
      }
      meters.push({
        ...base,
        status:
          result.status === "ready"
            ? "ready"
            : result.status === "discontinuity"
              ? "discontinuity"
              : "unavailable",
        kwh: result.status === "ready" ? result.valueKwh : null,
        from: window.from.toISOString(),
        to: window.to.toISOString(),
        reason:
          result.status === "ready"
            ? null
            : result.status === "discontinuity"
              ? "the counter fell or jumped inside the period (a reset or a replaced meter)"
              : "no valid counter reading within 5 minutes of an edge of the period",
      });
    }
    const ready = meters.filter((item) => item.status === "ready");
    if (!ready.length) return empty("no meter has valid counter readings for this period", meters);
    const whole =
      ready.length === meters.length &&
      meters.every((item) => item.from === period.from && item.to === period.to);
    return {
      status: "available",
      equipmentId,
      totalKwh: whole
        ? Math.round(ready.reduce((sum, item) => sum + (item.kwh ?? 0), 0) * 1000) / 1000
        : null,
      scope: "currently_linked_meters",
      meters,
      provenance,
    };
  });
}

export type DefrostCyclesResult = {
  status: ToolStatus;
  reason?: string;
  equipmentId: string;
  /** Maximal contiguous defrost runs reported by the controller in the period. */
  runCount: number | null;
  /** Runs seen to begin after a reported non-defrost state. */
  confirmedStarts: number | null;
  /** Runs at the start of the period or after a data gap: their beginning was not seen. */
  unconfirmedRuns: number | null;
  defrostSeconds: number | null;
  /** Runs with a measured duration; the longest and average are over these only. */
  measuredRuns: number | null;
  longestRunSeconds: number | null;
  averageRunSeconds: number | null;
  /** The state at the end of the period from the newest valid observation near it; «unknown» when there is none. */
  endState: "defrost" | "not_defrost" | "unknown" | null;
  /** Time with a known controller state, as a share of the analysed period. */
  coveragePercent: number | null;
  knownSeconds: number | null;
  provenance: Provenance;
};

/**
 * `get_defrost_cycles` (#2283, AI-06): the defrost cycles of the cabinet's bound controller, only from the state the
 * controller reported (`refrigeration.control_state`, code 3 = defrost, as the controller screen's timeline). Nothing
 * is inferred from temperatures: without a valid state the answer is unavailable. The raw states are read through the
 * guarded transport for this one metric of this one controller, since its binding and within 31 days, under the same
 * row budget as the compressor duty; they never leave this function.
 */
export async function getDefrostCycles(
  context: ToolContext,
  params: Record<string, unknown>,
): Promise<DefrostCyclesResult> {
  const equipmentId = requireEquipmentId(params);
  const range = resolveTimeRange(params.timeRange, context.now?.() ?? new Date());
  const period = { from: range.from.toISOString(), to: range.to.toISOString(), label: range.label };
  const empty = (reason: string, boundToEquipmentSince: string | null = null): DefrostCyclesResult => ({
    status: "unavailable",
    reason,
    equipmentId,
    runCount: null,
    confirmedStarts: null,
    unconfirmedRuns: null,
    defrostSeconds: null,
    measuredRuns: null,
    longestRunSeconds: null,
    averageRunSeconds: null,
    endState: null,
    coveragePercent: null,
    knownSeconds: null,
    provenance: {
      source: "GET /api/v1/equipment/{id}/controller-binding",
      period,
      boundToEquipmentSince,
      algorithm: TOOL_ALGORITHM_VERSION,
      kind: "measured",
    },
  });
  return withClients(context, async (api) => {
    const binding = await api.controllers.get(equipmentId, context.signal);
    if (!binding) return empty("no controller is bound to this equipment");
    const boundAtMs = Date.parse(binding.boundAt);
    if (!Number.isFinite(boundAtMs)) return empty("the controller binding has no valid time");
    const fromMs = Math.max(range.from.getTime(), boundAtMs);
    const since = fromMs > range.from.getTime() ? new Date(fromMs).toISOString() : null;
    if (fromMs >= range.to.getTime())
      return empty("the controller was bound to this equipment after the period");
    const analysed = { from: new Date(fromMs), to: range.to };
    const samples: TelemetrySample[] = [];
    try {
      await loadTelemetryHistorySlices(
        api.telemetry as unknown as Parameters<typeof loadTelemetryHistorySlices>[0],
        {
          node_id: binding.nodeId,
          equipment_id: binding.controllerEquipmentId,
          metric: EMBRACO_METRICS.controlState,
        },
        analysed,
        { signal: context.signal, maxRows: COMPRESSOR_RUNTIME_MAX_ROWS },
        (rows) => {
          for (const row of rows) samples.push(row as unknown as TelemetrySample);
        },
      );
    } catch (error) {
      if (error instanceof TelemetryHistoryVolumeError) {
        return empty("too many readings in the period for one answer; choose a shorter period", since);
      }
      throw error;
    }
    const summary = summarizeDefrost(samples, analysed);
    const requestedMs = analysed.to.getTime() - analysed.from.getTime();
    const seconds = (ms: number | null) => (ms === null ? null : Math.round(ms / 1000));
    const coverage = requestedMs > 0 ? Math.round((summary.knownMs / requestedMs) * 1000) / 10 : null;
    if (summary.status !== "available") return empty("no valid controller state in the period", since);
    return {
      status: "available",
      equipmentId,
      runCount: summary.runCount,
      confirmedStarts: summary.confirmedStarts,
      unconfirmedRuns: summary.unconfirmedRuns,
      defrostSeconds: seconds(summary.defrostMs),
      measuredRuns: summary.measuredRuns,
      longestRunSeconds: seconds(summary.longestRunMs),
      averageRunSeconds: seconds(summary.averageRunMs),
      endState: defrostEndState(samples, analysed.to.getTime()),
      coveragePercent: coverage,
      knownSeconds: seconds(summary.knownMs),
      provenance: {
        source: "GET /api/v1/telemetry/history (refrigeration.control_state of the bound controller)",
        period,
        boundToEquipmentSince: since,
        recordCount: samples.length,
        coveragePercent: coverage,
        algorithm: `${TOOL_ALGORITHM_VERSION}+defrost-cycles`,
        kind: "measured",
      },
    };
  });
}

/** At most this many circuits of one cabinet are read for one answer. */
const MAX_CIRCUITS = 8;

export type DerivedMetricResult = {
  metric: DerivedThermodynamicMetric;
  available: boolean;
  value: number | null;
  unit: "degC" | "K";
  reasonCodes: string[];
  effectiveAt: string | null;
};

export type RefrigerationMetricsResult = {
  status: ToolStatus;
  reason?: string;
  equipmentId: string;
  observationAt: string;
  items: { circuit: string; metrics: DerivedMetricResult[] }[];
  provenance: Provenance;
};

/**
 * `get_refrigeration_metrics` (#2283, AI-06): evaporation and condensation saturation temperatures, superheat and
 * subcooling of the cabinet's circuits at this moment, computed by the server's thermodynamic kernel (ADR 0010,
 * CoolProp) exactly as the cabinet screen shows them. Point in time only: a period is not computed here.
 */
export async function getRefrigerationMetrics(
  context: ToolContext,
  params: Record<string, unknown>,
): Promise<RefrigerationMetricsResult> {
  const equipmentId = requireEquipmentId(params);
  const observation = context.now?.() ?? new Date();
  const provenance: Provenance = {
    source: "GET /api/v1/refrigeration/circuits/{id}/derived",
    algorithm: `${TOOL_ALGORITHM_VERSION}+refrigeration-derived`,
    kind: "calculated",
  };
  return withClients(context, async (api) => {
    const circuits = (await api.thermodynamics.listForEquipment(equipmentId, context.signal)).slice(
      0,
      MAX_CIRCUITS,
    );
    if (!circuits.length) {
      return {
        status: "unavailable" as ToolStatus,
        reason: "no refrigeration circuit is configured for this equipment",
        equipmentId,
        observationAt: observation.toISOString(),
        items: [],
        provenance,
      };
    }
    const items = [];
    for (const circuit of circuits) {
      const snapshot = await api.thermodynamics.readDerived(circuit, observation, context.signal);
      items.push({
        circuit: circuit.displayName,
        metrics: snapshot.metrics.map((metric) => ({
          metric: metric.metric,
          available:
            metric.availability === "available" && metric.value !== null && Number.isFinite(metric.value),
          value: metric.availability === "available" ? metric.value : null,
          unit: metric.unit,
          reasonCodes: metric.reasonCodes,
          effectiveAt: metric.effectiveAt,
        })),
      });
    }
    const any = items.some((item) => item.metrics.some((metric) => metric.available));
    return {
      status: (any ? "available" : "unavailable") as ToolStatus,
      reason: any ? undefined : "no derived value is available at this moment",
      equipmentId,
      observationAt: observation.toISOString(),
      items,
      provenance,
    };
  });
}

/** #2283 (AI-06): at most this many moments of one circuit, and this many derived reads, for one answer. */
export const DERIVED_PERIOD_MAX_MOMENTS = 49;
export const DERIVED_PERIOD_MAX_READS = 98;
/**
 * Whole steps the moments are placed on (minutes, UTC); the smallest one that fits the limits is used. Whole days up
 * to the longest period follow, so that a 31-day period of a cabinet with many circuits still fits the read budget
 * (#2438 review).
 */
const DERIVED_PERIOD_STEPS_MINUTES: readonly number[] = [
  1,
  2,
  5,
  10,
  15,
  30,
  60,
  120,
  180,
  360,
  720,
  ...Array.from({ length: MAX_RANGE_DAYS }, (_, index) => (index + 1) * 1440),
];

/**
 * The moments of a period: every whole step (in UTC) from its start to its end, both included, with the smallest step
 * that keeps them within `limit`. Null when no whole step falls inside the period.
 */
export function derivedPeriodMoments(
  from: Date,
  to: Date,
  limit: number,
): { stepMinutes: number; moments: Date[] } | null {
  for (const stepMinutes of DERIVED_PERIOD_STEPS_MINUTES) {
    const step = stepMinutes * 60_000;
    const first = Math.ceil(from.getTime() / step) * step;
    if (first > to.getTime()) return null;
    const count = Math.floor((to.getTime() - first) / step) + 1;
    if (count <= limit) {
      return {
        stepMinutes,
        moments: Array.from({ length: count }, (_, index) => new Date(first + index * step)),
      };
    }
  }
  return null;
}

export type DerivedPeriodMetric = {
  metric: DerivedThermodynamicMetric;
  unit: "degC" | "K";
  minimum: number | null;
  /** When the inputs of the minimum were measured (the server's `effective_at`), or its moment. */
  minimumAt: string | null;
  maximum: number | null;
  maximumAt: string | null;
  /** Mean of the values at the moments that have one; the moments are evenly spaced. */
  average: number | null;
  availableMoments: number;
  moments: number;
  /** Why the other moments have no value (the server's first reason code), the most frequent first. */
  unavailableReasons: { code: string; count: number }[];
};

export type RefrigerationMetricsPeriodResult = {
  status: ToolStatus;
  reason?: string;
  equipmentId: string;
  stepMinutes: number | null;
  firstMoment: string | null;
  lastMoment: string | null;
  items: { circuit: string; metrics: DerivedPeriodMetric[] }[];
  provenance: Provenance;
};

function derivedPeriodMetric(
  metric: DerivedThermodynamicMetric,
  values: { moment: Date; value: DerivedThermodynamicValue | undefined }[],
): DerivedPeriodMetric {
  let minimum: { value: number; at: string } | null = null;
  let maximum: { value: number; at: string } | null = null;
  let sum = 0;
  let available = 0;
  const reasons = new Map<string, number>();
  for (const { moment, value } of values) {
    if (value?.availability === "available" && value.value !== null && Number.isFinite(value.value)) {
      const at = value.effectiveAt ?? moment.toISOString();
      if (minimum === null || value.value < minimum.value) minimum = { value: value.value, at };
      if (maximum === null || value.value > maximum.value) maximum = { value: value.value, at };
      sum += value.value;
      available += 1;
    } else {
      const code = value?.reasonCodes[0] ?? "no_result";
      reasons.set(code, (reasons.get(code) ?? 0) + 1);
    }
  }
  return {
    metric,
    unit: metric === "refrigeration.superheat" || metric === "refrigeration.subcooling" ? "K" : "degC",
    minimum: minimum?.value ?? null,
    minimumAt: minimum?.at ?? null,
    maximum: maximum?.value ?? null,
    maximumAt: maximum?.at ?? null,
    average: available ? sum / available : null,
    availableMoments: available,
    moments: values.length,
    unavailableReasons: [...reasons.entries()]
      .sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0]))
      .map(([code, count]) => ({ code, count })),
  };
}

/**
 * `get_refrigeration_metrics_period` (#2283, AI-06): the minimum, maximum and average of the evaporation and
 * condensation saturation temperatures, superheat and subcooling of the cabinet's circuits over a period. The server's
 * thermodynamic kernel (ADR 0010, CoolProp) computes every value, at evenly spaced whole moments of the period, with
 * the bindings, calibration and checks valid at that moment — the same read as the present value, only at an earlier
 * time. Nothing is computed here but the extremes and the mean of those values; a change shorter than the step between
 * the moments is not seen, and the answer says so.
 */
export async function getRefrigerationMetricsPeriod(
  context: ToolContext,
  params: Record<string, unknown>,
): Promise<RefrigerationMetricsPeriodResult> {
  const equipmentId = requireEquipmentId(params);
  const range = resolveTimeRange(params.timeRange, context.now?.() ?? new Date());
  const provenance: Provenance = {
    source: "GET /api/v1/refrigeration/circuits/{id}/derived at evenly spaced moments",
    period: { from: range.from.toISOString(), to: range.to.toISOString(), label: range.label },
    algorithm: `${TOOL_ALGORITHM_VERSION}+refrigeration-derived-sampled`,
    kind: "calculated",
  };
  const empty = (reason: string): RefrigerationMetricsPeriodResult => ({
    status: "unavailable",
    reason,
    equipmentId,
    stepMinutes: null,
    firstMoment: null,
    lastMoment: null,
    items: [],
    provenance,
  });
  return withClients(context, async (api) => {
    const circuits = (await api.thermodynamics.listForEquipment(equipmentId, context.signal)).slice(
      0,
      MAX_CIRCUITS,
    );
    if (!circuits.length) return empty("no refrigeration circuit is configured for this equipment");
    const limit = Math.min(
      DERIVED_PERIOD_MAX_MOMENTS,
      Math.floor(DERIVED_PERIOD_MAX_READS / circuits.length),
    );
    const plan = derivedPeriodMoments(range.from, range.to, limit);
    if (!plan) return empty("the period is too short for a whole moment");
    const items = [];
    for (const circuit of circuits) {
      const byMetric = new Map<
        DerivedThermodynamicMetric,
        { moment: Date; value: DerivedThermodynamicValue | undefined }[]
      >(DERIVED_THERMODYNAMIC_METRICS.map((metric) => [metric, []]));
      // one read at a time: the load on the installation stays that of one operator opening the cabinet screen
      for (const moment of plan.moments) {
        const snapshot = await api.thermodynamics.readDerived(circuit, moment, context.signal);
        for (const metric of DERIVED_THERMODYNAMIC_METRICS) {
          byMetric.get(metric)?.push({
            moment,
            value: snapshot.metrics.find((entry) => entry.metric === metric),
          });
        }
      }
      items.push({
        circuit: circuit.displayName,
        metrics: DERIVED_THERMODYNAMIC_METRICS.map((metric) =>
          derivedPeriodMetric(metric, byMetric.get(metric) ?? []),
        ),
      });
    }
    const any = items.some((item) => item.metrics.some((metric) => metric.availableMoments > 0));
    return {
      status: (any ? "available" : "unavailable") as ToolStatus,
      reason: any ? undefined : "no derived value is available at any moment of the period",
      equipmentId,
      stepMinutes: plan.stepMinutes,
      firstMoment: plan.moments[0].toISOString(),
      lastMoment: plan.moments[plan.moments.length - 1].toISOString(),
      items,
      provenance,
    };
  });
}

/** The allow-list of tools; anything else is refused. Control of equipment does not exist here. */
export const ASSISTANT_TOOLS = {
  list_equipment: (context: ToolContext) => listEquipment(context),
  list_sensors: getCurrentReadings,
  get_current_readings: getCurrentReadings,
  count_temperature_samples: countTemperatureSamples,
  get_temperature_statistics: (context: ToolContext, params: Record<string, unknown>) =>
    getStatistics(context, { ...params, metric: params.metric ?? "temperature" }),
  get_pressure_statistics: (context: ToolContext, params: Record<string, unknown>) =>
    getStatistics(context, { ...params, metric: params.metric ?? "pressure" }),
  get_data_quality: getStatistics,
  compare_periods: comparePeriods,
  get_active_alerts: (context: ToolContext, params: Record<string, unknown>) =>
    getAlerts(context, { ...params, state: "active" }),
  get_alert_history: getAlerts,
  get_compressor_runtime: getCompressorRuntime,
  get_defrost_cycles: getDefrostCycles,
  get_energy_consumption: getEnergyConsumption,
  get_refrigeration_metrics: getRefrigerationMetrics,
  get_refrigeration_metrics_period: getRefrigerationMetricsPeriod,
} as const;

export type AssistantToolName = keyof typeof ASSISTANT_TOOLS;

export function isAssistantToolName(value: unknown): value is AssistantToolName {
  return typeof value === "string" && Object.hasOwn(ASSISTANT_TOOLS, value);
}

export async function runAssistantTool(name: unknown, context: ToolContext, params: unknown = {}) {
  if (!isAssistantToolName(name))
    throw new AssistantToolError("forbidden_request", "Unknown or forbidden tool");
  if (params === null || typeof params !== "object" || Array.isArray(params)) {
    throw new AssistantToolError("invalid_parameters", "Parameters are an object");
  }
  return ASSISTANT_TOOLS[name](context, params as Record<string, unknown>);
}
