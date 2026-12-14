"use client";

import { chartProfile } from "@/features/charts/chart-profile";
import { fromZonedInputValue, toZonedInputValue } from "@/features/display-time/zoned-input";
import { formatOperationalTimestamp } from "@/features/display-time/format";
import { useDisplayTimeZone } from "@/hooks/use-display-time-zone";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  Clock3,
  FilterX,
  Pause,
  Play,
  Radio,
  RefreshCw,
  Search,
  Signal,
  SlidersHorizontal,
  WifiOff,
} from "lucide-react";

import { ChartDensityControl } from "@/components/charts/chart-density-control";
import { CustomHistoryRangeForm } from "@/components/charts/custom-history-range-form";
import type { ChartDensityMode } from "@/features/charts/density";
import { DashboardAlertEvents } from "@/components/live-dashboards/dashboard-alert-events";
import { annotateChartGroups } from "@/features/charts/alert-events";
import { useDashboardAlertEvents } from "@/features/live-dashboards/use-dashboard-alert-events";
import { LiveChannelPicker } from "@/components/live/live-channel-picker";
import { LiveChartPanel } from "@/components/live/live-chart-panel";
import {
  autoDeviceName,
  metricLabel,
  operatorDisplayNames,
  seriesOperatorName,
  uniqueDeviceNames,
  unitLabel,
} from "@/features/charts/operator-names";
import { useOperatorNameSources } from "@/features/charts/use-operator-names";
import { DashboardIntervalStatistics } from "@/components/live-dashboards/dashboard-interval-statistics";
import { buildLiveStatisticsRows } from "@/features/live/live-interval-statistics";
import {
  CANONICAL_CHART_TIME_RANGES,
  chartSeriesKey,
  type CanonicalChartTimeRangeId,
  type ChartXDomain,
} from "@/features/charts";
import { formatFreshnessBasis, liveFreshnessFor } from "@/features/live/freshness";
import { buildLiveChartGroups, liveSampleChartIdentity } from "@/features/live/live-chart";
import {
  LIVE_SELECTION_LIMIT,
  defaultLiveTelemetryFilters,
  filterLiveTelemetry,
  liveChannelKey,
  liveTelemetryFilterOptions,
  liveTelemetryState,
  selectedLiveSamples,
  toggleLiveSelection,
  type LiveAlarmFilter,
  type LiveTelemetryFilters,
  type LiveTelemetryState,
} from "@/features/live/live-telemetry";
import type { LiveHistoryRange, LiveTelemetryModel, LiveTelemetryStatus } from "@/hooks/use-live-telemetry";
import type { TelemetryQuality, TelemetrySample } from "@/lib/telemetry/types";
import { describeHistoryLoadError } from "@/lib/telemetry/history";
import { mergeViewportDetail } from "@/features/live/live-aggregate-history";
import { useAssistantPageContext } from "@/features/assistant/context/page-context-store";

const QUALITY_VALUES: TelemetryQuality[] = ["valid", "sensor_error", "communication_error", "unknown"];
const QUALITY_FILTER_LABELS: Readonly<Record<string, string>> = {
  valid: "Норма",
  sensor_error: "Помилка датчика",
  communication_error: "Помилка зв’язку",
  unknown: "Невідомо",
};
const ALARM_FILTER_LABELS: Readonly<Record<string, string>> = {
  active: "Є тривога",
  none: "Без тривоги",
  low: "Нижче межі",
  high: "Вище межі",
};
const ALARM_VALUES: LiveAlarmFilter[] = ["all", "active", "none", "low", "high"];
const CUSTOM_MAX_MS = 7 * 24 * 60 * 60_000;

function queryValue(value: string | null, allowed?: readonly string[]): string {
  if (!value) return "all";
  return !allowed || allowed.includes(value) ? value : "all";
}

function filtersFromParams(searchParams: URLSearchParams): LiveTelemetryFilters {
  return {
    ...defaultLiveTelemetryFilters(),
    search: searchParams.get("search") ?? "",
    nodeId: queryValue(searchParams.get("node")),
    equipmentId: queryValue(searchParams.get("equipment")),
    channelId: queryValue(searchParams.get("channel")),
    metric: queryValue(searchParams.get("metric")),
    quality: queryValue(searchParams.get("quality"), ["all", ...QUALITY_VALUES]) as "all" | TelemetryQuality,
    alarm: queryValue(searchParams.get("alarm"), ALARM_VALUES) as LiveAlarmFilter,
  };
}

function hostSearchParams(
  current: { getAll(name: string): string[] },
  preserved: readonly string[] | undefined,
): URLSearchParams {
  const params = new URLSearchParams();
  for (const name of preserved ?? []) for (const value of current.getAll(name)) params.append(name, value);
  return params;
}

export function canonicalRangeFromParams(searchParams: URLSearchParams): CanonicalChartTimeRangeId {
  const value = searchParams.get("range") as CanonicalChartTimeRangeId | null;
  return CANONICAL_CHART_TIME_RANGES.some((range) => range.id === value) ? value! : "live";
}

export function baseHistoryRange(range: CanonicalChartTimeRangeId): LiveHistoryRange {
  if (range === "6h") return "6h";
  if (range === "24h") return "24h";
  if (range === "7d" || range === "custom") return "7d";
  return "1h";
}

function rangeDuration(range: CanonicalChartTimeRangeId): number | null {
  return CANONICAL_CHART_TIME_RANGES.find((item) => item.id === range)?.durationMs ?? null;
}

function stateCopy(state: LiveTelemetryState): string {
  if (state === "live") return "Актуально";
  if (state === "stale") return "Застарілі дані";
  if (state === "sensor_error") return "Помилка датчика";
  if (state === "communication_error") return "Помилка зв’язку";
  return "Невідомий стан";
}

function stateClasses(state: LiveTelemetryState): string {
  if (state === "live") return "border-emerald-300/20 bg-emerald-400/10 text-emerald-200";
  if (state === "stale") return "border-amber-300/20 bg-amber-400/10 text-amber-100";
  if (state === "sensor_error" || state === "communication_error") {
    return "border-red-300/20 bg-red-400/10 text-red-200";
  }
  return "border-slate-400/20 bg-slate-400/10 text-slate-300";
}

function formatValue(sample: TelemetrySample): string {
  // #2097: a reading flagged as a sensor or communication error is not a measurement
  if (sample.quality === "sensor_error" || sample.quality === "communication_error") return "—";
  if (sample.value === null || !Number.isFinite(sample.value)) return "—";
  if (sample.source === "waveshare-analog-input-8ch-b-v3" && ["uA", "mV"].includes(sample.unit)) {
    const unit = sample.unit === "uA" ? "мА" : "В";
    return `${new Intl.NumberFormat("uk-UA", { maximumFractionDigits: 3 }).format(sample.value / 1000)} ${unit}`;
  }
  const absolute = Math.abs(sample.value);
  const digits = absolute >= 100 ? 0 : absolute >= 10 ? 1 : 2;
  return `${new Intl.NumberFormat("uk-UA", { maximumFractionDigits: digits }).format(sample.value)} ${unitLabel(sample.unit)}`;
}

function analogInputMode(sample: TelemetrySample): string | null {
  if (sample.source !== "waveshare-analog-input-8ch-b-v3" || sample.quality === "communication_error")
    return null;
  const modes: Record<number, string> = { 0: "0–10 В", 1: "2–10 В", 2: "0–20 мА", 3: "4–20 мА", 4: "ADC" };
  return typeof sample.raw_status === "number" ? (modes[sample.raw_status] ?? null) : null;
}

function formatTimestamp(value: string, displayTimeZone: string): string {
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed)) return "Невідомий час";
  return formatOperationalTimestamp(parsed, displayTimeZone, {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

function toLocalInput(timestampMs: number, displayTimeZone: string): string {
  return toZonedInputValue(timestampMs, displayTimeZone);
}

function fromLocalInput(value: string, displayTimeZone: string): number | null {
  return fromZonedInputValue(value, displayTimeZone);
}

function statusMessage(status: LiveTelemetryStatus): {
  title: string;
  detail: string;
  tone: string;
  icon: typeof Activity;
} {
  if (status === "live") {
    return {
      title: "Живий потік підключено",
      detail: "Поточні значення оновлюються в реальному часі.",
      tone: "border-emerald-300/15 bg-emerald-400/[0.06] text-emerald-100",
      icon: Radio,
    };
  }
  if (status === "connecting") {
    return {
      title: "Підключення до телеметрії",
      detail: "Встановлюється захищене з’єднання, потім завантажуються поточні значення.",
      tone: "border-cyan-300/15 bg-cyan-400/[0.06] text-cyan-100",
      icon: Signal,
    };
  }
  if (status === "reconnecting") {
    return {
      title: "Відновлення з’єднання",
      detail: "Останні значення збережено; нові події тимчасово не надходять.",
      tone: "border-amber-300/15 bg-amber-400/[0.06] text-amber-100",
      icon: RefreshCw,
    };
  }
  if (status === "stale") {
    return {
      title: "Телеметрія застаріла",
      detail: "Останні значення видно, але вони не позначаються як актуальні.",
      tone: "border-amber-300/15 bg-amber-400/[0.06] text-amber-100",
      icon: Clock3,
    };
  }
  if (status === "offline") {
    return {
      title: "Немає зв’язку з потоком даних",
      detail: "Значення не оновлюються, доки зв’язок не відновиться.",
      tone: "border-slate-300/15 bg-slate-400/[0.06] text-slate-200",
      icon: WifiOff,
    };
  }
  return {
    title: status === "forbidden" ? "Доступ заборонено" : "Помилка телеметрії",
    detail:
      "Значення не оновлюються. Зверніться до адміністратора: потрібно перевірити доступ і службу збору даних.",
    tone: "border-red-300/15 bg-red-400/[0.06] text-red-100",
    icon: AlertTriangle,
  };
}

function FilterSelect({
  label,
  value,
  values,
  onChange,
  labelFor,
}: {
  label: string;
  value: string;
  values: readonly string[];
  onChange: (value: string) => void;
  /** #1852: operator wording for an option; the value (identity) stays the technical one. */
  labelFor?: (value: string) => string;
}) {
  return (
    <label className="grid gap-1.5 text-xs font-medium text-slate-400">
      {label}
      <select
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="h-10 min-w-0 rounded-xl border border-white/10 bg-[#081a32] px-3 text-sm text-slate-100 transition outline-none focus:border-cyan-300/50 focus:ring-2 focus:ring-cyan-400/10"
      >
        <option value="all">Усі</option>
        {values.map((item) => (
          <option key={item} value={item}>
            {labelFor ? labelFor(item) : item}
          </option>
        ))}
      </select>
    </label>
  );
}

function deriveResetDomain(
  range: CanonicalChartTimeRangeId,
  historyToMs: number,
  customFromMs: number | null,
  customToMs: number | null,
): ChartXDomain {
  if (range === "custom" && customFromMs !== null && customToMs !== null && customFromMs < customToMs) {
    return { fromMs: customFromMs, toMs: customToMs };
  }
  const durationMs = rangeDuration(range) ?? 15 * 60_000;
  return { fromMs: historyToMs - durationMs, toMs: historyToMs };
}

const COMBINED_CHART_GROUP = "combined";

/**
 * The conditions of the explorer live in the address, but changing one is not a navigation: the page and its
 * data stay the same. A router navigation per change asked the server for the same page again, and several of
 * them at once (the address is normalised while the operator already types) made the router fall back to a full
 * page load, which dropped what was typed. The History API keeps `useSearchParams` in step without that.
 */
function writeConditionsToAddress(url: string): void {
  window.history.replaceState(null, "", url);
}

export function LiveTelemetryExplorer({
  telemetry,
  organizationId,
  density,
  onDensityChange,
  preserveSearchParams,
  onVisibleDomainChange,
  seriesDisplayNames,
  combinedChartTitle,
  embedded = false,
  selectableKeys,
}: {
  telemetry: LiveTelemetryModel;
  organizationId?: string;
  /** Chart detail control (#1620); rendered only when both props are supplied. */
  density?: ChartDensityMode;
  onDensityChange?: (mode: ChartDensityMode) => void;
  /** #1955: query parameters of a host page that embeds the explorer and must survive its URL updates. */
  preserveSearchParams?: readonly string[];
  /** #1965: the interval the operator is looking at (selected period or zoom), for exports of a host page. */
  onVisibleDomainChange?: (domain: ChartXDomain) => void;
  /** #1950: series names of a host page (e.g. «Вітрина · датчик»), keyed `node/channel`; they win over defaults. */
  seriesDisplayNames?: Readonly<Record<string, string>>;
  /** #1982: draw series of different equipment on one chart with this title (e.g. a cabinet comparison). */
  combinedChartTitle?: string;
  /**
   * #2023: inside a cabinet or the cabinet comparison only the chart, periods, statistics and connection status are
   * shown — no global counters, filters, all-device picker or table of every channel of every cabinet.
   */
  embedded?: boolean;
  /**
   * #2025 review: in embedded mode, the series the operator may put on the chart (e.g. every sensor of the cabinet).
   * A compact picker limited to them replaces the global one, so a cabinet with more sensors than the selection limit
   * can still chart, compare and export any of them.
   */
  selectableKeys?: readonly string[];
}) {
  const displayTimeZone = useDisplayTimeZone();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [filters, setFilters] = useState<LiveTelemetryFilters>(() =>
    filtersFromParams(new URLSearchParams(searchParams.toString())),
  );
  const [advancedFiltersOpen, setAdvancedFiltersOpen] = useState(() =>
    [
      filters.nodeId,
      filters.equipmentId,
      filters.channelId,
      filters.metric,
      filters.quality,
      filters.alarm,
    ].some((value) => value !== "all"),
  );
  const [range, setRange] = useState<CanonicalChartTimeRangeId>(() =>
    canonicalRangeFromParams(new URLSearchParams(searchParams.toString())),
  );
  const [initialTo] = useState(() => Date.now());
  const [customFrom, setCustomFrom] = useState(
    () => searchParams.get("from") ?? toLocalInput(initialTo - 60 * 60_000, displayTimeZone),
  );
  const [customTo, setCustomTo] = useState(
    () => searchParams.get("to") ?? toLocalInput(initialTo, displayTimeZone),
  );
  const [selectionMessage, setSelectionMessage] = useState<string | null>(null);
  const [hiddenSeriesKeys, setHiddenSeriesKeys] = useState<Set<string>>(() => new Set());
  const [soloSeriesKey, setSoloSeriesKey] = useState<string | null>(null);
  const [sharedCursorMs, setSharedCursorMs] = useState<number | null>(null);
  const [viewportDomain, setViewportDomain] = useState<ChartXDomain | null>(null);
  const [liveFollow, setLiveFollow] = useState(range === "live");
  const lastUrlRef = useRef("");
  const channelSearchRef = useRef<HTMLInputElement>(null);
  const periodRowRef = useRef<HTMLDivElement>(null);
  // #1852: one naming system — the user's cabinet names, commissioned names, then short automatic names
  const nameSources = useOperatorNameSources(organizationId);
  const commissionedNames = useMemo(() => {
    const names = operatorDisplayNames(telemetry.samples, nameSources);
    return seriesDisplayNames ? { ...names, ...seriesDisplayNames } : names;
  }, [nameSources, seriesDisplayNames, telemetry.samples]);
  const deviceName = useCallback(
    (equipmentId: string) => nameSources.equipmentNames?.[equipmentId]?.trim() || autoDeviceName(equipmentId),
    [nameSources.equipmentNames],
  );
  const channelOptionNames = useMemo(() => {
    const names = new Map<string, string>();
    for (const sample of telemetry.samples) {
      if (!names.has(sample.channel_id)) {
        names.set(
          sample.channel_id,
          commissionedNames[sample.node_id + "/" + sample.channel_id] ?? sample.channel_id,
        );
      }
    }
    return names;
  }, [commissionedNames, telemetry.samples]);

  const filtered = useMemo(
    () => filterLiveTelemetry(telemetry.samples, filters, commissionedNames, nameSources.equipmentNames),
    [commissionedNames, filters, nameSources.equipmentNames, telemetry.samples],
  );
  const options = useMemo(() => liveTelemetryFilterOptions(telemetry.samples), [telemetry.samples]);
  // #2099 review: equal device names in the filter are told apart by address
  const deviceOptionNames = useMemo(
    () => uniqueDeviceNames(options.equipmentIds, nameSources),
    [nameSources, options.equipmentIds],
  );
  const scope = useMemo(() => (selectableKeys ? new Set(selectableKeys) : null), [selectableKeys]);
  const scopedSamples = useMemo(
    () => (scope ? telemetry.samples.filter((sample) => scope.has(liveChannelKey(sample))) : []),
    [scope, telemetry.samples],
  );
  const activeAdvancedFilterCount = [
    filters.nodeId,
    filters.equipmentId,
    filters.channelId,
    filters.metric,
    filters.quality,
    filters.alarm,
  ].filter((value) => value !== "all").length;
  const activeConditionCount = activeAdvancedFilterCount + (filters.search.trim() ? 1 : 0);
  const selected = useMemo(
    () => selectedLiveSamples(telemetry.selectedKeys, telemetry.samples),
    [telemetry.samples, telemetry.selectedKeys],
  );
  const availableKeys = useMemo(() => new Set(telemetry.samples.map(liveChannelKey)), [telemetry.samples]);
  const status = statusMessage(telemetry.status);
  const StatusIcon = status.icon;
  const historyToMs = telemetry.historyWindow?.to.getTime() ?? initialTo;
  const customFromMs = fromLocalInput(customFrom, displayTimeZone);
  const customToMs = fromLocalInput(customTo, displayTimeZone);
  const resetDomain = useMemo(
    () => deriveResetDomain(range, historyToMs, customFromMs, customToMs),
    [customFromMs, customToMs, historyToMs, range],
  );
  const effectiveDomain = liveFollow && range === "live" ? resetDomain : (viewportDomain ?? resetDomain);
  // #2441: the period the chart shows is the assistant's period on this page; a live view that keeps moving has none
  const assistantRange =
    !(liveFollow && range === "live") &&
    Number.isFinite(effectiveDomain.fromMs) &&
    Number.isFinite(effectiveDomain.toMs) &&
    effectiveDomain.fromMs < effectiveDomain.toMs
      ? {
          from: new Date(effectiveDomain.fromMs).toISOString(),
          to: new Date(effectiveDomain.toMs).toISOString(),
          timeZone: displayTimeZone,
        }
      : null;
  // #2453 review: a device selected on the chart (a telemetry controller, not a cabinet) is stated as the page's
  // device; the panel says the assistant cannot scope a question by it yet, and nothing is substituted for it
  const assistantDevice =
    filters.equipmentId !== "all" ? deviceName(filters.equipmentId).slice(0, 100) : null;
  useAssistantPageContext({
    ...(assistantRange ? { range: assistantRange } : {}),
    filters: {
      ...(assistantRange ? {} : { workspace: "live" }),
      ...(assistantDevice ? { device: assistantDevice } : {}),
    },
  });
  useEffect(() => {
    onVisibleDomainChange?.({ fromMs: effectiveDomain.fromMs, toMs: effectiveDomain.toMs });
  }, [effectiveDomain.fromMs, effectiveDomain.toMs, onVisibleDomainChange]);
  // #1813: once a zoom/pan is committed, load detailed measurements for the visible window (raw
  // columns: instant; aggregated backend: one cancellable request). Full range: coarse points.
  // #1824: detail and statistics wait for the complete window (raw columns are filled at the end).
  const historyComplete = telemetry.historyStatus === "ready";
  const historyProgress = telemetry.historyStatus === "loading" ? (telemetry.historyProgress ?? null) : null;
  const detailDomain = !historyComplete || (liveFollow && range === "live") ? null : viewportDomain;
  const setDetailViewport = telemetry.setDetailViewport;
  useEffect(() => {
    setDetailViewport?.(detailDomain);
  }, [detailDomain, setDetailViewport, telemetry.historySnapshotAt]);
  const displayHistory = useMemo(
    () => mergeViewportDetail(telemetry.historySamples, telemetry.viewportDetail ?? null),
    [telemetry.historySamples, telemetry.viewportDetail],
  );
  const latestByKey = useMemo(
    () => Object.fromEntries(telemetry.samples.map((sample) => [liveChannelKey(sample), sample])),
    [telemetry.samples],
  );
  // #1867: groups depend on the data, not on the visible window; a zoom only swaps the window
  // into the existing scenes instead of rebuilding every series.
  const baseGroups = useMemo(
    () =>
      chartProfile("live.buildGroups", () =>
        buildLiveChartGroups({
          selectedIdentities: selected,
          historySamples: displayHistory,
          status: telemetry.status,
          xDomain: resetDomain,
          hiddenSeriesKeys,
          soloSeriesKey,
          displayNames: commissionedNames,
          latestSamples: latestByKey,
          cadenceObservations: telemetry.cadenceObservations,
          now: telemetry.clock,
          combineEquipmentAs: combinedChartTitle ? COMBINED_CHART_GROUP : undefined,
        }),
      ),
    [
      combinedChartTitle,
      commissionedNames,
      hiddenSeriesKeys,
      latestByKey,
      resetDomain,
      selected,
      soloSeriesKey,
      telemetry.cadenceObservations,
      telemetry.clock,
      displayHistory,
      telemetry.status,
    ],
  );
  const groups = useMemo(
    () =>
      effectiveDomain === resetDomain
        ? baseGroups
        : baseGroups.map((group) => ({ ...group, scene: { ...group.scene, xDomain: effectiveDomain } })),
    [baseGroups, effectiveDomain, resetDomain],
  );
  const alertEvents = useDashboardAlertEvents({
    enabled: selected.length > 0,
    rangeKey: `live:${range}:${customFrom}:${customTo}`,
  });
  const annotatedGroups = useMemo(
    () => annotateChartGroups(groups, alertEvents.alerts, telemetry.clock ?? 0),
    [alertEvents.alerts, groups, telemetry.clock],
  );
  const statisticsRows = useMemo(
    () =>
      historyComplete
        ? chartProfile("live.statisticsRows", () =>
            buildLiveStatisticsRows(groups, selected, effectiveDomain, telemetry.intervalStatistics),
          )
        : [],
    // historySamples changes whenever raw history or live tail is recorded, so stats stay current.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      effectiveDomain,
      groups,
      historyComplete,
      selected,
      telemetry.intervalStatistics,
      telemetry.historySamples,
    ],
  );
  // Exact statistics always state the exact range they were computed for (#1813: a sliding live
  // window in aggregate mode is refreshed at most every 30 s).
  const statisticsRange = useMemo(() => {
    const computed = statisticsRows.find((row) => row.statistics !== null)?.statistics;
    return computed ? { fromMs: computed.fromMs, toMs: computed.toMs } : effectiveDomain;
  }, [effectiveDomain, statisticsRows]);
  const densityCounts = useMemo(() => {
    if (!historyComplete) return { displayed: null, available: null };
    const fullRows = buildLiveStatisticsRows(groups, selected, resetDomain, telemetry.intervalStatistics);
    if (fullRows.length === 0 || fullRows.some((row) => row.statistics === null)) {
      return { displayed: null, available: null };
    }
    const displayed = groups.reduce(
      (total, group) =>
        total +
        group.scene.series
          .filter((entry) => entry.visible)
          .reduce(
            (sum, entry) =>
              sum + entry.segments.reduce((points, segment) => points + segment.points.length, 0),
            0,
          ),
      0,
    );
    return {
      displayed,
      available: fullRows.reduce((total, row) => total + (row.statistics?.validCount ?? 0), 0),
    };
    // historySamples changes whenever raw history or live tail is recorded.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    groups,
    historyComplete,
    resetDomain,
    selected,
    telemetry.intervalStatistics,
    telemetry.historySamples,
  ]);
  const rangeLabel = CANONICAL_CHART_TIME_RANGES.find((item) => item.id === range)?.label ?? range;

  const syncUrl = (
    nextFilters: LiveTelemetryFilters,
    nextSelected: readonly string[],
    nextRange: CanonicalChartTimeRangeId,
    nextCustomFrom = customFrom,
    nextCustomTo = customTo,
  ) => {
    const params = hostSearchParams(searchParams, preserveSearchParams);
    params.set("workspace", "explorer");
    if (nextFilters.search.trim()) params.set("search", nextFilters.search.trim());
    if (nextFilters.nodeId !== "all") params.set("node", nextFilters.nodeId);
    if (nextFilters.equipmentId !== "all") params.set("equipment", nextFilters.equipmentId);
    if (nextFilters.channelId !== "all") params.set("channel", nextFilters.channelId);
    if (nextFilters.metric !== "all") params.set("metric", nextFilters.metric);
    if (nextFilters.quality !== "all") params.set("quality", nextFilters.quality);
    if (nextFilters.alarm !== "all") params.set("alarm", nextFilters.alarm);
    for (const key of nextSelected) params.append("compare", key);
    if (nextRange !== "live") params.set("range", nextRange);
    if (nextRange === "custom") {
      params.set("from", nextCustomFrom);
      params.set("to", nextCustomTo);
    }
    const nextUrl = `${pathname}?${params.toString()}`;
    lastUrlRef.current = nextUrl;
    writeConditionsToAddress(nextUrl);
  };

  const updateFilters = (patch: Partial<LiveTelemetryFilters>) => {
    const next = { ...filters, ...patch };
    setFilters(next);
    syncUrl(next, telemetry.selectedKeys, range);
  };

  // #2159: on a phone the periods are one row that scrolls sideways; the chosen one is brought into view inside
  // that row. Only the row moves — the page stays where the operator left it.
  useEffect(() => {
    const row = periodRowRef.current;
    const chosen = row?.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (!row || !chosen) return;
    const rowBox = row.getBoundingClientRect();
    const chosenBox = chosen.getBoundingClientRect();
    if (chosenBox.left >= rowBox.left && chosenBox.right <= rowBox.right) return;
    const left = chosenBox.left - rowBox.left + row.scrollLeft - (rowBox.width - chosenBox.width) / 2;
    row.scrollTo?.({ left: Math.max(0, left) });
  }, [range]);

  const selectRange = (nextRange: CanonicalChartTimeRangeId) => {
    if (nextRange === "custom") {
      setRange(nextRange);
      telemetry.setHistoryRange("7d");
      setLiveFollow(false);
      setViewportDomain(null);
      syncUrl(filters, telemetry.selectedKeys, nextRange);
      return;
    }
    setRange(nextRange);
    telemetry.setHistoryRange(baseHistoryRange(nextRange));
    setViewportDomain(null);
    setLiveFollow(nextRange === "live");
    syncUrl(filters, telemetry.selectedKeys, nextRange);
  };

  // #2054: the same «Власний період» form as on Огляд and Енергія; an invalid period throws the operator message
  const applyCustomRange = (fromMs: number | null, toMs: number | null) => {
    if (fromMs === null || toMs === null || fromMs >= toMs) {
      throw new Error("Вкажіть коректний початок і кінець інтервалу.");
    }
    if (toMs - fromMs > CUSTOM_MAX_MS) {
      throw new Error("Власний період не може бути довшим за 7 днів.");
    }
    const historyNowMs = telemetry.historyWindow?.to.getTime() ?? initialTo;
    if (toMs > historyNowMs + 30_000 || fromMs < historyNowMs - CUSTOM_MAX_MS - 60_000) {
      throw new Error("Власний період має бути в межах останніх 7 днів.");
    }
    const nextFrom = toLocalInput(fromMs, displayTimeZone);
    const nextTo = toLocalInput(toMs, displayTimeZone);
    setCustomFrom(nextFrom);
    setCustomTo(nextTo);
    setRange("custom");
    telemetry.setHistoryRange("7d");
    setLiveFollow(false);
    setViewportDomain({ fromMs, toMs });
    syncUrl(filters, telemetry.selectedKeys, "custom", nextFrom, nextTo);
  };

  useEffect(() => {
    const selectedChartKeys = new Set(
      selected.map((sample) => chartSeriesKey(liveSampleChartIdentity(sample))),
    );
    if (soloSeriesKey && !selectedChartKeys.has(soloSeriesKey)) {
      void Promise.resolve().then(() => setSoloSeriesKey(null));
    }
  }, [selected, soloSeriesKey]);

  useEffect(() => {
    const params = hostSearchParams(searchParams, preserveSearchParams);
    params.set("workspace", "explorer");
    if (filters.search.trim()) params.set("search", filters.search.trim());
    if (filters.nodeId !== "all") params.set("node", filters.nodeId);
    if (filters.equipmentId !== "all") params.set("equipment", filters.equipmentId);
    if (filters.channelId !== "all") params.set("channel", filters.channelId);
    if (filters.metric !== "all") params.set("metric", filters.metric);
    if (filters.quality !== "all") params.set("quality", filters.quality);
    if (filters.alarm !== "all") params.set("alarm", filters.alarm);
    for (const key of telemetry.selectedKeys) params.append("compare", key);
    if (range !== "live") params.set("range", range);
    if (range === "custom") {
      params.set("from", customFrom);
      params.set("to", customTo);
    }
    const expected = `${pathname}?${params.toString()}`;
    if (expected === lastUrlRef.current) return;
    lastUrlRef.current = expected;
    writeConditionsToAddress(expected);
  }, [
    customFrom,
    customTo,
    filters,
    pathname,
    preserveSearchParams,
    range,
    searchParams,
    telemetry.selectedKeys,
  ]);

  const compactStatus = embedded && telemetry.status === "live";
  const densityControl =
    historyComplete && density !== undefined && onDensityChange && telemetry.densityResolution ? (
      <ChartDensityControl
        mode={density}
        resolution={telemetry.densityResolution}
        onChange={onDensityChange}
        displayedPoints={densityCounts.displayed}
        availableMeasurements={densityCounts.available}
      />
    ) : null;

  return (
    <div className={embedded ? "min-w-0 space-y-2" : "min-w-0 space-y-4 sm:space-y-5"}>
      {embedded ? null : (
        <section className="overflow-hidden rounded-3xl border border-cyan-300/10 bg-[#091a31]/95 p-4 shadow-2xl shadow-black/20 sm:p-5 xl:p-6">
          <div className="flex flex-col gap-5 xl:flex-row xl:items-start xl:justify-between">
            <div className="max-w-3xl">
              <h1 className="flex items-center gap-2 text-2xl font-semibold tracking-tight text-white sm:text-3xl">
                <Activity className="h-6 w-6 text-cyan-300" aria-hidden="true" />
                Графіки
              </h1>
              <p className="mt-2 max-w-2xl text-sm leading-6 text-slate-400">
                Поточні значення та історія датчиків. Перегляд графіків не впливає на опитування приладів.
              </p>
            </div>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 xl:min-w-[520px]">
              {[
                ["Доступно каналів", telemetry.samples.length],
                ["Знайдено", filtered.length],
                ["Обрано", `${telemetry.selectedKeys.length} / ${LIVE_SELECTION_LIMIT}`],
                ["Графіків", groups.length],
              ].map(([label, value]) => (
                <div key={label} className="rounded-2xl border border-white/[0.08] bg-white/[0.025] p-3">
                  <p className="text-xs text-slate-500">{label}</p>
                  <p className="mt-1 text-xl font-semibold text-white">{value}</p>
                </div>
              ))}
            </div>
          </div>
        </section>
      )}

      {/* #2119: in a cabinet (embedded) a healthy stream is one line, so the curve stays in the first window */}
      <section
        data-testid="live-stream-status"
        className={`flex border ${status.tone} ${
          compactStatus
            ? "items-center gap-2 rounded-xl px-3 py-1.5"
            : "flex-col gap-3 rounded-2xl p-4 sm:flex-row sm:items-center sm:justify-between"
        }`}
      >
        <div className={`flex gap-3 ${compactStatus ? "items-center" : "items-start"}`}>
          <StatusIcon
            className={compactStatus ? "h-4 w-4 shrink-0" : "mt-0.5 h-5 w-5 shrink-0"}
            aria-hidden="true"
          />
          <div>
            <p className={compactStatus ? "text-xs font-semibold" : "text-sm font-semibold"}>
              {status.title}
            </p>
            {compactStatus ? null : <p className="mt-0.5 text-xs opacity-75">{status.detail}</p>}
          </div>
        </div>
        {telemetry.status !== "live" ? (
          <button
            type="button"
            onClick={telemetry.retry}
            className="inline-flex h-9 items-center justify-center gap-2 rounded-xl border border-current/20 px-3 text-xs font-medium hover:bg-white/5 focus-visible:ring-2 focus-visible:ring-cyan-300"
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            Повторити
          </button>
        ) : null}
      </section>

      <section
        data-testid="live-primary-chart"
        aria-labelledby="live-primary-chart-title"
        className={`min-w-0 rounded-3xl border border-cyan-300/15 bg-[#091a31]/95 shadow-xl shadow-black/10 ${
          embedded ? "p-3" : "p-4 sm:p-5"
        }`}
      >
        <div
          className={
            embedded
              ? "flex flex-wrap items-center justify-between gap-x-4 gap-y-2"
              : "flex flex-col gap-4 xl:flex-row xl:items-start xl:justify-between"
          }
        >
          <div>
            <h2
              id="live-primary-chart-title"
              className={embedded ? "text-sm font-semibold text-white" : "text-lg font-semibold text-white"}
            >
              Історія вимірювань
            </h2>
            {embedded ? null : (
              <p className="mt-1 max-w-2xl text-xs leading-5 text-slate-500">
                Порівнюйте до {LIVE_SELECTION_LIMIT} датчиків. Різні одиниці показуються на окремих шкалах.
              </p>
            )}
          </div>
          {/* text-xs on the group: the global `button { font: inherit }` rule makes buttons take the parent's size.
              #2159: below 640 px the periods are one row that scrolls sideways, so the plot keeps the height. */}
          <div
            ref={periodRowRef}
            role="group"
            aria-label="Період графіка"
            data-testid="live-period-row"
            className={`flex items-center text-xs max-sm:w-full max-sm:overflow-x-auto max-sm:p-0.5 sm:flex-wrap ${embedded ? "gap-1" : "gap-2"}`}
          >
            {CANONICAL_CHART_TIME_RANGES.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => selectRange(item.id)}
                // #2113: the chosen period is announced, not only coloured
                aria-pressed={range === item.id}
                className={`min-h-10 shrink-0 rounded-xl border px-3 text-xs font-medium whitespace-nowrap transition focus-visible:ring-2 focus-visible:ring-cyan-300 ${range === item.id ? "border-cyan-300/40 bg-cyan-400/10 text-cyan-100" : "border-white/10 text-slate-400 hover:text-white"}`}
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>

        {embedded ? null : (
          <div
            data-testid="live-selected-context"
            aria-live="polite"
            className="mt-4 flex min-w-0 flex-wrap items-center gap-2 rounded-2xl border border-cyan-300/10 bg-cyan-400/[0.035] p-3"
          >
            <span className="mr-1 text-xs font-semibold tracking-wide text-cyan-200 uppercase">
              Обрані датчики
            </span>
            {selected.length === 0 ? (
              <span className="text-xs text-slate-400">Жодного каналу не обрано</span>
            ) : (
              <>
                {selected.slice(0, 6).map((sample) => {
                  const name =
                    commissionedNames[sample.node_id + "/" + sample.channel_id] ??
                    seriesOperatorName({
                      nodeId: sample.node_id,
                      equipmentId: sample.equipment_id,
                      channelId: sample.channel_id,
                      metric: sample.metric,
                    }).name;
                  return (
                    <span
                      key={liveChannelKey(sample)}
                      className="max-w-full rounded-lg border border-white/[0.08] bg-[#06142a]/70 px-2.5 py-1 text-xs text-slate-300"
                      title={`${deviceName(sample.equipment_id)} · ${sample.equipment_id} · ${sample.channel_id} · ${sample.metric}`}
                    >
                      {name} · {unitLabel(sample.unit)}
                    </span>
                  );
                })}
                {selected.length > 6 ? (
                  <span className="text-xs text-slate-500">+{selected.length - 6} каналів</span>
                ) : null}
              </>
            )}
            <button
              type="button"
              onClick={() => channelSearchRef.current?.focus()}
              className="ml-auto inline-flex min-h-11 items-center gap-2 rounded-xl border border-cyan-300/25 bg-cyan-400/10 px-3 text-xs font-medium text-cyan-100 focus-visible:ring-2 focus-visible:ring-cyan-300"
            >
              <Search className="h-4 w-4" aria-hidden="true" />
              {selected.length === 0 ? "Обрати датчики" : "Змінити датчики"}
            </button>
          </div>
        )}

        {range === "custom" ? (
          <CustomHistoryRangeForm
            key={`${customFrom}|${customTo}`}
            testId="live-custom-range"
            initialWindow={
              customFromMs !== null && customToMs !== null
                ? { from: new Date(customFromMs).toISOString(), to: new Date(customToMs).toISOString() }
                : null
            }
            onApply={applyCustomRange}
            onCancel={() => selectRange("1h")}
          />
        ) : null}

        <div
          data-testid="live-follow-state"
          className={
            embedded
              ? "mt-2 flex flex-wrap items-center justify-between gap-2 text-xs"
              : "mt-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-white/[0.07] bg-[#081a32]/50 p-3"
          }
        >
          <div className="flex items-center gap-2 text-xs text-slate-300">
            {liveFollow && range === "live" ? (
              <Play className="h-4 w-4 text-emerald-300" aria-hidden="true" />
            ) : range !== "live" && viewportDomain === null ? (
              <Clock3 className="h-4 w-4 text-cyan-300" aria-hidden="true" />
            ) : (
              <Pause className="h-4 w-4 text-amber-300" aria-hidden="true" />
            )}
            <span>
              {liveFollow && range === "live"
                ? "Стеження наживо"
                : range !== "live" && viewportDomain === null
                  ? "Ковзний період"
                  : "Призупинений перегляд"}
            </span>
          </div>
          <div className="flex flex-wrap gap-2">
            {liveFollow && range === "live" ? (
              <button
                type="button"
                onClick={() => {
                  setViewportDomain(resetDomain);
                  setLiveFollow(false);
                }}
                className="min-h-10 rounded-xl border border-white/10 px-3 text-xs text-slate-200 focus-visible:ring-2 focus-visible:ring-cyan-300"
              >
                Призупинити перегляд
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setRange("live");
                  telemetry.setHistoryRange("1h");
                  setViewportDomain(null);
                  setLiveFollow(true);
                  syncUrl(filters, telemetry.selectedKeys, "live");
                }}
                className="min-h-10 rounded-xl border border-cyan-300/30 bg-cyan-400/10 px-3 text-xs font-medium text-cyan-100 focus-visible:ring-2 focus-visible:ring-cyan-300"
              >
                Повернутися до поточних даних
              </button>
            )}
          </div>
        </div>

        {selected.length === 0 ? (
          <div className="mt-5 grid min-h-44 place-items-center rounded-2xl border border-dashed border-white/10 bg-[#081a32]/50 p-8 text-center">
            <div>
              <Activity className="mx-auto h-8 w-8 text-slate-600" aria-hidden="true" />
              <p className="mt-3 text-sm font-medium text-slate-200">Оберіть датчики для графіка</p>
              <p className="mt-1 text-xs text-slate-500">
                {embedded
                  ? scope && scopedSamples.length > 0
                    ? "Позначте датчики в списку «Датчики на графіку» вище."
                    : "Для обраних вітрин ще немає даних для цього графіка."
                  : "Натисніть «Обрати датчики», знайдіть потрібні канали та позначте їх для порівняння. Історію завантажимо після вибору."}
              </p>
            </div>
          </div>
        ) : telemetry.historyStatus === "loading" &&
          // #1824: stay on the placeholder until a loaded channel has drawable points; an empty first
          // channel must not report the whole selection as empty while others still load.
          !(historyProgress && historyProgress.loaded > 0 && telemetry.historySamples.length > 0) ? (
          <div
            role="status"
            aria-live="polite"
            className="mt-5 grid min-h-44 place-items-center rounded-2xl border border-white/[0.07] bg-[#081a32]/50 p-8 text-sm text-slate-400"
          >
            <span>
              Завантаження історії…
              {historyProgress
                ? ` Завантажено каналів: ${historyProgress.loaded} з ${historyProgress.total}.`
                : null}
            </span>
          </div>
        ) : telemetry.historyStatus === "error" ? (
          <div className="mt-5 flex min-h-44 flex-col items-center justify-center rounded-2xl border border-red-300/15 bg-red-400/[0.04] p-8 text-center">
            <AlertTriangle className="h-8 w-8 text-red-300" aria-hidden="true" />
            <p className="mt-3 text-sm font-medium text-red-100">Не вдалося завантажити історію</p>
            <p className="mt-1 max-w-xl text-xs text-red-200/60">
              {describeHistoryLoadError(telemetry.historyError)}
            </p>
            <button
              type="button"
              onClick={telemetry.retryHistory}
              className="mt-4 inline-flex h-9 items-center gap-2 rounded-xl border border-red-200/20 px-3 text-xs text-red-100 hover:bg-red-400/10 focus-visible:ring-2 focus-visible:ring-red-300"
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" /> Повторити завантаження історії
            </button>
          </div>
        ) : telemetry.historyWindow && telemetry.historySamples.length > 0 && groups.length > 0 ? (
          <div
            className="mt-5 min-w-0 space-y-4"
            data-testid="live-chart-workspace"
            data-history-source={telemetry.historySource ?? "raw"}
            data-history-progress={
              historyProgress ? `${historyProgress.loaded}/${historyProgress.total}` : "complete"
            }
            data-viewport-detail={
              telemetry.viewportDetail ? `${telemetry.viewportDetail.samples.length}` : "none"
            }
          >
            {historyProgress ? (
              <p
                role="status"
                aria-live="polite"
                data-testid="live-history-progress"
                className="rounded-xl border border-cyan-300/20 bg-cyan-400/[0.06] px-3 py-2 text-xs text-cyan-100"
              >
                Завантаження історії… Завантажено каналів: {historyProgress.loaded} з {historyProgress.total}.
                Статистика з&apos;явиться після завантаження всіх каналів.
              </p>
            ) : null}
            {embedded ? null : densityControl}
            {annotatedGroups.map((group) => (
              <LiveChartPanel
                key={group.id}
                group={group}
                equipmentName={combinedChartTitle ?? deviceName(group.equipmentId)}
                compact={embedded}
                rangeLabel={rangeLabel}
                sharedCursorMs={sharedCursorMs}
                resetDomain={resetDomain}
                onSharedCursorChange={setSharedCursorMs}
                onXDomainChange={(domain) => {
                  setViewportDomain(domain);
                  setLiveFollow(false);
                  // #1867: detail for the new window in the same React update as the window, so a
                  // zoom step costs one chart render instead of a window render plus a rebuild.
                  if (historyComplete) telemetry.setDetailViewport?.(domain);
                }}
                onResetView={() => {
                  setViewportDomain(null);
                  if (range === "live") setLiveFollow(true);
                }}
                onToggleSeries={(seriesKey) => {
                  setSoloSeriesKey(null);
                  setHiddenSeriesKeys((current) => {
                    const next = new Set(current);
                    if (next.has(seriesKey)) next.delete(seriesKey);
                    else next.add(seriesKey);
                    return next;
                  });
                }}
                onShowAllSeries={() => {
                  setHiddenSeriesKeys(new Set());
                  setSoloSeriesKey(null);
                }}
                onSoloSeries={(seriesKey) => {
                  setSoloSeriesKey((current) => (current === seriesKey ? null : seriesKey));
                }}
              />
            ))}
            {/* #2119: in a cabinet the detail control follows the plot instead of pushing it down */}
            {embedded ? densityControl : null}
            <DashboardAlertEvents
              events={annotatedGroups.flatMap((group) => group.scene.events ?? [])}
              status={alertEvents.status}
              message={alertEvents.message}
              displayTimeZone={displayTimeZone}
            />
            {historyComplete ? (
              <DashboardIntervalStatistics
                rows={statisticsRows}
                fromMs={statisticsRange.fromMs}
                toMs={statisticsRange.toMs}
                isViewport={viewportDomain !== null && !(liveFollow && range === "live")}
                displayTimeZone={displayTimeZone}
              />
            ) : null}
            {telemetry.rejectedFutureSamples > 0 ? (
              // A data-quality problem stays visible to the operator, in plain words.
              <p
                role="status"
                data-testid="live-rejected-future-samples"
                className="rounded-xl border border-amber-300/30 bg-amber-300/[0.06] px-3 py-2 text-xs text-amber-100"
              >
                Відхилено вимірювань з часом у майбутньому: {telemetry.rejectedFutureSamples}. Перевірте
                годинник приладу або вузла.
              </p>
            ) : null}
            <details className="text-xs text-slate-500" data-testid="live-technical-details">
              <summary className="cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-cyan-300">
                Технічні дані
              </summary>
              <dl className="mt-2 grid gap-1 sm:grid-cols-2">
                <div>
                  <dt className="inline">Час знімка історії: </dt>
                  <dd className="inline">{telemetry.historySnapshotAt ?? "—"}</dd>
                </div>
                <div>
                  <dt className="inline">Відхилено майбутніх вимірювань: </dt>
                  <dd className="inline">{telemetry.rejectedFutureSamples}</dd>
                </div>
              </dl>
            </details>
          </div>
        ) : (
          <div className="mt-5 grid min-h-44 place-items-center rounded-2xl border border-dashed border-white/10 bg-[#081a32]/50 p-8 text-center text-sm text-slate-400">
            У вибраному інтервалі немає збережених вимірювань.
          </div>
        )}
      </section>

      {embedded ? null : (
        <section
          data-testid="live-filter-panel"
          aria-labelledby="live-filter-panel-title"
          className="min-w-0 rounded-2xl border border-white/[0.08] bg-[#091a31]/90 p-3 sm:p-4"
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 id="live-filter-panel-title" className="text-base font-semibold text-white">
                Пошук і фільтри
              </h2>
              <p className="mt-1 text-xs leading-5 text-slate-400">
                Знайдіть канал за назвою або ID. Усі умови зберігаються в URL.
              </p>
              <p role="status" aria-live="polite" className="mt-1 text-xs text-cyan-200">
                Активних умов: {activeConditionCount} · Обрано для графіка: {telemetry.selectedKeys.length} /{" "}
                {LIVE_SELECTION_LIMIT}
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                const next = defaultLiveTelemetryFilters();
                setFilters(next);
                syncUrl(next, telemetry.selectedKeys, range);
              }}
              className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-white/10 px-3 text-xs font-medium text-slate-200 hover:border-cyan-300/30 hover:text-white focus-visible:ring-2 focus-visible:ring-cyan-300"
            >
              <FilterX className="h-4 w-4" aria-hidden="true" />
              Очистити
            </button>
          </div>
          <div className="mt-3 flex min-w-0 flex-col gap-3 sm:flex-row sm:items-end">
            <label className="min-w-0 flex-1 text-xs font-medium text-slate-300">
              Пошук
              <span className="relative mt-1.5 block">
                <Search
                  className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-500"
                  aria-hidden="true"
                />
                <input
                  ref={channelSearchRef}
                  value={filters.search}
                  onChange={(event) => updateFilters({ search: event.target.value })}
                  placeholder="Назва датчика, прилад або технічний ID"
                  className="h-10 w-full rounded-xl border border-white/10 bg-[#081a32] pr-3 pl-10 text-sm text-white outline-none placeholder:text-slate-500 focus:border-cyan-300/50 focus:ring-2 focus:ring-cyan-400/10"
                />
              </span>
            </label>
            <button
              type="button"
              aria-expanded={advancedFiltersOpen}
              aria-controls="live-advanced-filter-fields"
              onClick={() => setAdvancedFiltersOpen((open) => !open)}
              className="inline-flex min-h-10 shrink-0 items-center justify-center gap-2 rounded-xl border border-white/10 bg-white/[0.025] px-3 text-xs font-medium text-slate-200 hover:border-cyan-300/30 hover:text-white focus-visible:ring-2 focus-visible:ring-cyan-300"
            >
              <SlidersHorizontal className="h-4 w-4 text-cyan-300" aria-hidden="true" />
              Додаткові фільтри
              {activeAdvancedFilterCount > 0 ? (
                <span className="rounded-full bg-cyan-400/15 px-1.5 py-0.5 text-[11px] text-cyan-100">
                  {activeAdvancedFilterCount}
                </span>
              ) : null}
              <ChevronDown
                className={advancedFiltersOpen ? "h-4 w-4 rotate-180" : "h-4 w-4"}
                aria-hidden="true"
              />
            </button>
          </div>
          <div
            id="live-advanced-filter-fields"
            hidden={!advancedFiltersOpen}
            className={
              advancedFiltersOpen
                ? "mt-3 grid gap-3 border-t border-white/[0.06] pt-3 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-6"
                : "hidden"
            }
          >
            <FilterSelect
              label="Вузол"
              value={filters.nodeId}
              values={options.nodeIds}
              onChange={(nodeId) => updateFilters({ nodeId })}
            />
            <FilterSelect
              label="Прилад"
              value={filters.equipmentId}
              values={options.equipmentIds}
              onChange={(equipmentId) => updateFilters({ equipmentId })}
              labelFor={(equipmentId) => deviceOptionNames.get(equipmentId) ?? deviceName(equipmentId)}
            />
            <FilterSelect
              label="Датчик"
              value={filters.channelId}
              values={options.channelIds}
              onChange={(channelId) => updateFilters({ channelId })}
              labelFor={(channelId) => channelOptionNames.get(channelId) ?? channelId}
            />
            <FilterSelect
              label="Показник"
              value={filters.metric}
              values={options.metrics}
              onChange={(metric) => updateFilters({ metric })}
              labelFor={metricLabel}
            />
            <FilterSelect
              label="Якість"
              value={filters.quality}
              values={QUALITY_VALUES}
              onChange={(quality) => updateFilters({ quality: quality as "all" | TelemetryQuality })}
              labelFor={(quality) => QUALITY_FILTER_LABELS[quality] ?? quality}
            />
            <FilterSelect
              label="Тривога"
              value={filters.alarm}
              values={["active", "none", "low", "high"]}
              onChange={(alarm) => updateFilters({ alarm: alarm as LiveAlarmFilter })}
              labelFor={(alarm) => ALARM_FILTER_LABELS[alarm] ?? alarm}
            />
          </div>
        </section>
      )}

      {embedded && scope && scopedSamples.length > 0 ? (
        <details
          data-testid="embedded-sensor-selection"
          className="min-w-0 rounded-2xl border border-white/[0.08] bg-[#091a31]/90 px-4 py-3"
        >
          <summary className="cursor-pointer text-sm font-medium text-slate-200">
            Датчики на графіку: {telemetry.selectedKeys.filter((key) => scope.has(key)).length} із{" "}
            {scopedSamples.length}
          </summary>
          <div className="mt-3">
            <LiveChannelPicker
              samples={scopedSamples}
              now={telemetry.clock}
              selectedKeys={telemetry.selectedKeys}
              names={commissionedNames}
              onChange={(keys) => {
                setSelectionMessage(null);
                telemetry.setSelectedKeys(keys);
                syncUrl(filters, keys, range);
              }}
            />
          </div>
        </details>
      ) : null}

      {embedded ? null : (
        <LiveChannelPicker
          samples={filtered}
          now={telemetry.clock}
          selectedKeys={telemetry.selectedKeys}
          names={commissionedNames}
          onChange={(keys) => {
            setSelectionMessage(null);
            telemetry.setSelectedKeys(keys);
            syncUrl(filters, keys, range);
          }}
        />
      )}

      {embedded ? null : (
        <section
          data-testid="live-inventory-panel"
          aria-labelledby="live-inventory-panel-title"
          className="min-w-0 overflow-hidden rounded-3xl border border-white/[0.08] bg-[#091a31]/90"
        >
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.07] px-4 py-4 sm:px-5">
            <div>
              <h2 id="live-inventory-panel-title" className="text-base font-semibold text-white">
                Останні показники
              </h2>
              <p className="mt-1 text-xs text-slate-500">
                {filtered.length} каналів відповідають поточному запиту
              </p>
            </div>
            {selectionMessage ? (
              <p className="text-xs font-medium text-amber-200" role="status">
                {selectionMessage}
              </p>
            ) : null}
          </div>
          {telemetry.status === "connecting" && telemetry.samples.length === 0 ? (
            <div
              data-testid="live-inventory-loading"
              className="grid min-h-48 place-items-center p-8 text-center text-sm text-slate-400"
            >
              Завантаження каналів…
            </div>
          ) : filtered.length === 0 ? (
            <div className="grid min-h-48 place-items-center p-8 text-center">
              <div>
                <Signal className="mx-auto h-8 w-8 text-slate-600" aria-hidden="true" />
                <p className="mt-3 text-sm font-medium text-slate-200">Каналів не знайдено</p>
                <p className="mt-1 text-xs text-slate-500">
                  Змініть фільтри або перевірте надходження телеметрії.
                </p>
              </div>
            </div>
          ) : (
            <div className="max-w-full lg:overflow-x-auto">
              <table
                role="table"
                aria-label="Останні показники каналів"
                className="block w-full text-left text-sm lg:table xl:min-w-[960px]"
              >
                <thead
                  role="rowgroup"
                  className="sr-only bg-white/[0.025] text-xs tracking-wide text-slate-500 uppercase lg:not-sr-only lg:table-header-group"
                >
                  <tr>
                    <th scope="col" className="w-16 px-4 py-3">
                      Порівняти
                    </th>
                    <th scope="col" className="hidden px-3 py-3 lg:table-cell">
                      Обладнання
                    </th>
                    <th scope="col" className="hidden px-3 py-3 lg:table-cell">
                      Канал
                    </th>
                    <th scope="col" className="hidden px-3 py-3 lg:table-cell">
                      Показник
                    </th>
                    <th scope="col" className="px-3 py-3">
                      Значення
                    </th>
                    <th scope="col" className="px-3 py-3">
                      Стан
                    </th>
                    <th scope="col" className="px-3 py-3">
                      Тривога
                    </th>
                    <th scope="col" className="px-3 py-3">
                      Час вимірювання
                    </th>
                    <th scope="col" className="lg:hidden">
                      Деталі каналу
                    </th>
                  </tr>
                </thead>
                <tbody role="rowgroup" className="block divide-y divide-white/[0.055] lg:table-row-group">
                  {filtered.map((sample) => {
                    const key = liveChannelKey(sample);
                    const sensorName =
                      commissionedNames[sample.node_id + "/" + sample.channel_id] ??
                      seriesOperatorName({
                        nodeId: sample.node_id,
                        equipmentId: sample.equipment_id,
                        channelId: sample.channel_id,
                        metric: sample.metric,
                      }).name;
                    const device = deviceName(sample.equipment_id);
                    const selectedNow = telemetry.selectedKeys.includes(key);
                    const freshness = liveFreshnessFor(sample, key, telemetry.cadenceObservations);
                    const state = liveTelemetryState(sample, undefined, freshness.staleAfterMs);
                    return (
                      <tr
                        role="row"
                        key={key}
                        data-testid="live-channel-row"
                        className="grid grid-cols-[2.75rem_minmax(0,1fr)] gap-y-2 px-3 py-4 text-slate-300 hover:bg-white/[0.02] lg:table-row lg:p-0"
                      >
                        <td
                          role="cell"
                          className="row-span-5 flex items-start justify-center pt-1 lg:table-cell lg:px-4 lg:py-3"
                        >
                          <label className="flex min-h-11 w-11 cursor-pointer justify-center lg:min-h-0 lg:w-auto">
                            <input
                              type="checkbox"
                              checked={selectedNow}
                              aria-label={`Порівнювати ${sensorName} · ${device}`}
                              onChange={() => {
                                const result = toggleLiveSelection(
                                  telemetry.selectedKeys,
                                  key,
                                  availableKeys,
                                );
                                if (!result.changed) {
                                  setSelectionMessage(
                                    result.reason === "limit"
                                      ? `Можна порівнювати не більше ${LIVE_SELECTION_LIMIT} каналів.`
                                      : "Канал більше недоступний.",
                                  );
                                  return;
                                }
                                setSelectionMessage(null);
                                telemetry.setSelectedKeys(result.selected);
                                syncUrl(filters, result.selected, range);
                              }}
                              className="h-5 w-5 accent-cyan-400 lg:h-4 lg:w-4"
                            />
                          </label>
                        </td>
                        <td
                          role="cell"
                          className="hidden px-3 py-3 text-xs lg:table-cell"
                          title={`${sample.node_id} · ${sample.equipment_id}`}
                        >
                          {device}
                        </td>
                        <td
                          role="cell"
                          className="hidden px-3 py-3 text-xs lg:table-cell"
                          title={sample.channel_id}
                        >
                          {sensorName}
                        </td>
                        <td
                          role="cell"
                          className="hidden px-3 py-3 text-xs lg:table-cell"
                          title={sample.metric}
                        >
                          {metricLabel(sample.metric)}
                        </td>
                        <td
                          role="cell"
                          className="col-start-2 row-start-1 min-w-0 font-medium text-white lg:px-3 lg:py-3"
                        >
                          <span className="mb-1 block text-xs [overflow-wrap:anywhere] text-slate-300 lg:hidden">
                            {sensorName} · {device}
                          </span>
                          <span className="[overflow-wrap:anywhere]">{formatValue(sample)}</span>
                          {analogInputMode(sample) ? (
                            <span className="mt-1 block text-xs text-slate-400">
                              Останній режим: {analogInputMode(sample)}
                            </span>
                          ) : null}
                        </td>
                        <td role="cell" className="col-start-2 row-start-2 min-w-0 lg:px-3 lg:py-3">
                          <span
                            data-testid="live-channel-state"
                            data-freshness-basis={freshness.basis}
                            title={formatFreshnessBasis(freshness)}
                            className={`inline-flex rounded-lg border px-2 py-1 text-xs ${stateClasses(state)}`}
                          >
                            {stateCopy(state)}
                            <span className="sr-only"> · {formatFreshnessBasis(freshness)}</span>
                          </span>
                        </td>
                        <td role="cell" className="col-start-2 row-start-3 min-w-0 lg:px-3 lg:py-3">
                          {sample.alarm ? (
                            <span className="inline-flex items-center gap-1 rounded-lg border border-red-300/20 bg-red-400/10 px-2 py-1 text-xs text-red-200">
                              <AlertTriangle className="h-3 w-3" aria-hidden="true" />{" "}
                              {sample.alarm === "high" ? "Вище межі" : "Нижче межі"}
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-xs text-slate-500">
                              <CheckCircle2 className="h-3 w-3" aria-hidden="true" /> Без тривог
                            </span>
                          )}
                        </td>
                        <td
                          role="cell"
                          className="col-start-2 row-start-4 min-w-0 text-xs text-slate-400 lg:px-3 lg:py-3"
                        >
                          <span className="lg:hidden">Виміряно: </span>
                          <time dateTime={sample.captured_at}>
                            {formatTimestamp(sample.captured_at, displayTimeZone)}
                          </time>
                        </td>
                        <td role="cell" className="col-start-2 row-start-5 min-w-0 text-xs lg:hidden">
                          <details className="[overflow-wrap:anywhere]">
                            <summary className="min-h-11 w-fit cursor-pointer rounded py-3 text-cyan-200 focus-visible:outline-2 focus-visible:outline-cyan-300">
                              Деталі каналу
                            </summary>
                            <dl className="grid gap-1 py-2 text-slate-400">
                              <div>
                                <dt className="inline">Вузол: </dt>
                                <dd className="inline">{sample.node_id}</dd>
                              </div>
                              <div>
                                <dt className="inline">Обладнання: </dt>
                                <dd className="inline">{sample.equipment_id}</dd>
                              </div>
                              <div>
                                <dt className="inline">Канал: </dt>
                                <dd className="inline">{sample.channel_id}</dd>
                              </div>
                              <div>
                                <dt className="inline">Показник: </dt>
                                <dd className="inline">{sample.metric}</dd>
                              </div>
                            </dl>
                          </details>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
