"use client";

import { autoChannelName, type OperatorNameSources } from "@/features/charts/operator-names";
import { historyPeriodOptions } from "@/features/charts/time-ranges";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { LoaderCircle, RotateCcw, Thermometer } from "lucide-react";

import { OverviewChartPanel } from "@/components/dashboard/overview-chart-panel";
import { OverviewSensorList, OverviewSensorSummary } from "@/components/dashboard/overview-sensor-list";
import { chartSeries } from "@/data/dashboard";
import type { ChartXDomain } from "@/features/charts/domain";
import { DashboardIntervalStatistics } from "@/components/live-dashboards/dashboard-interval-statistics";
import {
  overviewColumnStatisticsRows,
  overviewStatisticsRows,
} from "@/features/dashboard/overview-statistics";
import {
  overviewRecentTimestamps,
  overviewSeriesStatistics,
  overviewViewportDetail,
  type OverviewHistoryStore,
} from "@/features/dashboard/overview-history";
import { chartPointBudget } from "@/features/charts/point-budget";
import type { IntervalStatistics } from "@/features/charts/interval-statistics";
import { CADENCE_OBSERVATION_LIMIT } from "@/features/live/freshness";
import { mergeViewportDetail } from "@/features/live/live-aggregate-history";
import { liveChannelKey } from "@/features/live/live-telemetry";
import { useDisplayTimeZone } from "@/hooks/use-display-time-zone";
import { DashboardAlertEvents } from "@/components/live-dashboards/dashboard-alert-events";
import { annotateChartGroups } from "@/features/charts/alert-events";
import { useDashboardAlertEvents } from "@/features/live-dashboards/use-dashboard-alert-events";
import { applyFreshnessClock } from "@/features/charts/series-freshness";
import {
  buildOverviewChartBase,
  overviewChartGroupsForDomain,
  overviewResetDomain,
} from "@/features/dashboard/overview-chart";
import { CustomHistoryRangeForm } from "@/components/charts/custom-history-range-form";
import {
  CUSTOM_HISTORY_FIXED_NOTICE,
  CUSTOM_HISTORY_RANGE_LABEL,
  customHistoryRangeKey,
  formatCustomHistoryWindow,
} from "@/features/charts/custom-history-range";
import type {
  DashboardHistoryPreset,
  DashboardHistoryRange,
  DashboardHistoryStatus,
} from "@/hooks/use-dashboard-telemetry";
import type { Xjp60dTargetDiagnostic } from "@/hooks/use-xjp60d-sensor-management";
import type { DashboardTelemetryStatus } from "@/lib/telemetry/dashboard-state";
import {
  useOverviewSensorGroups,
  type OverviewSensorGroupsState,
} from "@/components/dashboard/use-overview-sensor-groups";
import type { TelemetrySample } from "@/lib/telemetry/types";

const ranges: Array<{ value: DashboardHistoryPreset; label: string }> = historyPeriodOptions([
  "1h",
  "6h",
  "24h",
  "7d",
] as const);

const rangeButtonClass = (active: boolean) =>
  `min-h-9 rounded-lg px-3 py-1.5 text-xs font-medium ${
    active ? "bg-blue-600 text-white" : "text-slate-300 hover:bg-white/[0.06]"
  }`;

function compareChannels(left: string, right: string): number {
  const [leftUnit = 0, leftInput = 0] = left.split("-").map(Number);
  const [rightUnit = 0, rightInput = 0] = right.split("-").map(Number);
  return leftUnit - rightUnit || leftInput - rightInput || left.localeCompare(right);
}

function HistoryChart({
  samples,
  historyStore = null,
  historyVersion = 0,
  range,
  status,
  telemetryStatus,
  historyWindow,
  error,
  onRangeChange,
  onApplyCustomRange,
  onRetry,
  channelNames,
  title = "Історія температур",
  scope = null,
  scopeKey = "all",
  standalone = false,
}: {
  samples: TelemetrySample[];
  channelNames?: Readonly<Record<string, string>>;
  /** #2113: names the cabinet when the chart shows one cabinet. */
  title?: string;
  /** #2113: the «all sensors / one cabinet» choice, shown in the chart's own header row. */
  scope?: ReactNode;
  /** Identifies that choice: hide, solo, cursor and zoom belong to one set of series and reset with it. */
  scopeKey?: string;
  /** #2224: the chart is a module of its own (a panel), not a section under the sensor list. */
  standalone?: boolean;
  /** RAW history columns (P0 charts); without them `samples` are RAW samples (session views, tests). */
  historyStore?: OverviewHistoryStore | null;
  historyVersion?: number;
  range: DashboardHistoryRange;
  status: DashboardHistoryStatus;
  telemetryStatus: DashboardTelemetryStatus;
  historyWindow: { from: string; to: string } | null;
  error: Error | null;
  onRangeChange: (range: DashboardHistoryPreset) => void;
  onApplyCustomRange?: (fromMs: number | null, toMs: number | null) => void;
  onRetry: () => void;
}) {
  const historical = range === "custom";
  const [customOpen, setCustomOpen] = useState(false);
  const [hiddenSeriesKeys, setHiddenSeriesKeys] = useState<Set<string>>(() => new Set());
  const [soloSeriesKey, setSoloSeriesKey] = useState<string | null>(null);
  const [sharedCursorMs, setSharedCursorMs] = useState<number | null>(null);
  const [viewportDomain, setViewportDomain] = useState<ChartXDomain | null>(null);
  const historyViewKey = `${scopeKey}:${range}:${historyWindow?.from ?? "pending"}:${historyWindow?.to ?? "pending"}`;
  const resetDomain = useMemo(
    () => overviewResetDomain(range, historyWindow, samples),
    [historyWindow, range, samples],
  );
  const effectiveDomain = viewportDomain ?? resetDomain;
  const displayTimeZone = useDisplayTimeZone();
  const [clockMs, setClockMs] = useState(() => Date.now());
  useEffect(() => {
    const timer = globalThis.setInterval(() => setClockMs(Date.now()), 5_000);
    return () => globalThis.clearInterval(timer);
  }, []);
  // P0 charts: with RAW history columns, a committed zoom/pan shows the original measurements of the
  // visible window (±50 %) merged into the display history; only channels shown on the chart.
  const rawSource = useMemo(
    () =>
      historyStore
        ? {
            latestFor: (key: string) => historyStore.latest.get(key),
            recentTimestampsFor: (key: string) =>
              overviewRecentTimestamps(historyStore.columns[key], CADENCE_OBSERVATION_LIMIT),
          }
        : undefined,
    // historyVersion: the store is mutated in place by live samples.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [historyStore, historyVersion],
  );
  const displayedSamples = useMemo(() => {
    if (!historyStore || !viewportDomain) return samples;
    const shown = new Set(samples.map(liveChannelKey));
    const detail = overviewViewportDetail(historyStore, viewportDomain, chartPointBudget("overview"));
    const detailSamples = detail.samples.filter((sample) => shown.has(liveChannelKey(sample)));
    // Only channels with detail points are replaced: a failure-only series (no drawable point)
    // keeps its representative poll instead of vanishing from the chart and statistics (review).
    const detailed = new Set(detailSamples.map(liveChannelKey));
    return [...mergeViewportDetail(samples, { ...detail, channels: detailed, samples: detailSamples })];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [historyStore, historyVersion, samples, viewportDomain]);
  // #1827: series are built once per display change; a zoom/pan only rebuilds the reduced points.
  const chartBase = useMemo(
    () =>
      buildOverviewChartBase({
        samples: displayedSamples,
        status: telemetryStatus,
        hiddenSeriesKeys,
        soloSeriesKey,
        historical,
        rawSource,
        displayNames: channelNames,
      }),
    [channelNames, displayedSamples, hiddenSeriesKeys, historical, rawSource, soloSeriesKey, telemetryStatus],
  );
  const builtGroups = useMemo(
    () => overviewChartGroupsForDomain(chartBase, effectiveDomain),
    [chartBase, effectiveDomain],
  );
  // The clock only flips silent series to stale; it never rebuilds scenes.
  const alertEvents = useDashboardAlertEvents({
    enabled: samples.length > 0,
    rangeKey:
      historical && historyWindow ? `overview:${customHistoryRangeKey(historyWindow)}` : `overview:${range}`,
  });
  // A fixed period ends at its own `to`: open alerts extend to the end of the shown window, not to now.
  const fixedWindowEndMs = historical && historyWindow ? Date.parse(historyWindow.to) : Number.NaN;
  const annotationNowMs = Number.isFinite(fixedWindowEndMs) ? fixedWindowEndMs : clockMs;
  const annotatedGroups = useMemo(
    () => annotateChartGroups(builtGroups, alertEvents.alerts, annotationNowMs),
    [alertEvents.alerts, builtGroups, annotationNowMs],
  );
  const groups = useMemo(() => applyFreshnessClock(annotatedGroups, clockMs), [annotatedGroups, clockMs]);
  // Exact statistics: from the RAW columns (cached per range and content) or the RAW samples; never
  // recomputed per render or cursor move.
  const [statisticsCache] = useState(() => new Map<string, IntervalStatistics | null>());
  const statisticsRows = useMemo(
    () =>
      historyStore
        ? overviewColumnStatisticsRows(
            groups,
            (key, fromMs, toMs) => overviewSeriesStatistics(historyStore, statisticsCache, key, fromMs, toMs),
            effectiveDomain,
          )
        : overviewStatisticsRows(groups, samples, effectiveDomain),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [effectiveDomain, groups, historyStore, historyVersion, samples, statisticsCache],
  );
  const seriesCount = groups.reduce((count, group) => count + group.scene.series.length, 0);
  const renderedPointCount = groups.reduce(
    (count, group) =>
      count +
      group.scene.series.reduce(
        (seriesTotal, series) =>
          seriesTotal +
          series.segments.reduce((segmentTotal, segment) => segmentTotal + segment.points.length, 0),
        0,
      ),
    0,
  );
  const rangeLabel =
    historical && historyWindow
      ? formatCustomHistoryWindow(historyWindow, displayTimeZone)
      : (ranges.find((item) => item.value === range)?.label ?? range);

  useEffect(() => {
    void Promise.resolve().then(() => {
      setHiddenSeriesKeys(new Set());
      setSoloSeriesKey(null);
      setSharedCursorMs(null);
      setViewportDomain(null);
    });
  }, [historyViewKey]);

  const toggleSeries = (seriesKey: string) => {
    setSoloSeriesKey(null);
    setHiddenSeriesKeys((current) => {
      const next = new Set(current);
      if (next.has(seriesKey)) next.delete(seriesKey);
      else next.add(seriesKey);
      return next;
    });
  };

  const soloSeries = (seriesKey: string) => {
    setSoloSeriesKey((current) => (current === seriesKey ? null : seriesKey));
  };

  return (
    <section
      className={
        standalone ? "panel p-3 sm:p-4" : "mt-3 rounded-2xl border border-white/[0.055] bg-[#071a35]/60 p-3"
      }
      aria-label={standalone ? "Історія температур" : undefined}
      data-testid="overview-history-chart-system"
    >
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <p className="min-w-0 text-sm font-semibold text-slate-100">
          <span>{title}</span>
          <span className="ml-2 text-xs font-normal text-slate-400">
            {samples.length} записів · {seriesCount} каналів
          </span>
        </p>
        {scope}
        {/* text-xs on the group: the global `button { font: inherit }` rule makes buttons take the parent's size */}
        <div className="flex flex-wrap gap-1 rounded-xl border border-white/[0.06] p-1 text-xs">
          {ranges.map((item) => (
            <button
              key={item.value}
              type="button"
              onClick={() => {
                setCustomOpen(false);
                onRangeChange(item.value);
              }}
              aria-pressed={range === item.value}
              className={rangeButtonClass(range === item.value)}
            >
              {item.label}
            </button>
          ))}
          {onApplyCustomRange ? (
            <button
              type="button"
              onClick={() => setCustomOpen(true)}
              aria-pressed={historical}
              className={rangeButtonClass(historical)}
            >
              {CUSTOM_HISTORY_RANGE_LABEL}
            </button>
          ) : null}
        </div>
      </div>

      {customOpen && onApplyCustomRange ? (
        <CustomHistoryRangeForm
          testId="overview-custom-range-form"
          initialWindow={historyWindow}
          onApply={(fromMs, toMs) => {
            onApplyCustomRange(fromMs, toMs);
            setCustomOpen(false);
          }}
          onCancel={() => setCustomOpen(false)}
        />
      ) : null}
      {historical ? (
        <p className="mt-2 text-xs text-slate-400" data-testid="overview-custom-range-notice">
          {historyWindow ? `${formatCustomHistoryWindow(historyWindow, displayTimeZone)} · ` : null}
          {CUSTOM_HISTORY_FIXED_NOTICE}
        </p>
      ) : null}

      {status === "loading" ? (
        <p className="mt-4 inline-flex items-center gap-2 text-xs text-cyan-200">
          <LoaderCircle className="h-4 w-4 animate-spin" /> Завантаження історії…
        </p>
      ) : status === "error" ? (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-300/15 p-3 text-xs text-amber-100">
          {/* #2158: operator words on the screen; the client's own (English) message stays in the tooltip */}
          <span title={error?.message}>Не вдалося завантажити історію. Повторіть спробу.</span>
          <button
            type="button"
            onClick={onRetry}
            aria-label="Повторити завантаження історії"
            className="inline-flex min-h-9 min-w-9 items-center justify-center rounded-lg border border-amber-300/15"
          >
            <RotateCcw className="h-4 w-4" />
          </button>
        </div>
      ) : renderedPointCount === 0 ? (
        <p className="mt-4 text-xs text-slate-400">Немає валідної температурної історії.</p>
      ) : (
        <div className="mt-3 grid min-w-0 gap-3">
          {groups.map((group) => (
            <OverviewChartPanel
              key={group.id}
              group={group}
              rangeLabel={rangeLabel}
              sharedCursorMs={sharedCursorMs}
              resetDomain={resetDomain}
              onSharedCursorChange={setSharedCursorMs}
              onXDomainChange={setViewportDomain}
              onResetView={() => setViewportDomain(null)}
              onToggleSeries={toggleSeries}
              onSoloSeries={soloSeries}
              onShowAllSeries={() => {
                setHiddenSeriesKeys(new Set());
                setSoloSeriesKey(null);
              }}
            />
          ))}
          <DashboardAlertEvents
            events={groups.flatMap((group) => group.scene.events ?? [])}
            status={alertEvents.status}
            message={alertEvents.message}
            displayTimeZone={displayTimeZone}
          />
          <DashboardIntervalStatistics
            rows={statisticsRows}
            fromMs={effectiveDomain.fromMs}
            toMs={effectiveDomain.toMs}
            isViewport={viewportDomain !== null}
            displayTimeZone={displayTimeZone}
          />
        </div>
      )}
    </section>
  );
}

/**
 * #2224: the sensor list on its own — the body of the «Вітрини й датчики» module. It shares its rows with the
 * chart and with «Потребує уваги», and works without either of them on the page.
 */
export function OverviewSensorsBody({
  sensorGroups,
  targetDiagnostics,
  allMonitoredChannelsHidden,
}: {
  /** #2113: the rows, computed once by the page. */
  sensorGroups: OverviewSensorGroupsState;
  targetDiagnostics: readonly Xjp60dTargetDiagnostic[];
  allMonitoredChannelsHidden: boolean;
}) {
  const displayTimeZone = useDisplayTimeZone();
  const { groups, now } = sensorGroups;
  const visibleChannels = new Set(groups.flatMap((group) => group.rows.map((row) => row.channelId)));
  const pending = targetDiagnostics
    .filter((item) => item.state === "initializing" && !visibleChannels.has(item.channel_id))
    .sort((left, right) => compareChannels(left.channel_id, right.channel_id))
    .map((item) => ({
      key: item.target_id,
      // #1852: a short automatic name, never the raw channel ID
      name: autoChannelName({ channelId: item.channel_id, metric: "temperature" }),
      technical: item.channel_id,
    }));

  if (allMonitoredChannelsHidden) {
    return (
      <div className="grid min-h-24 place-items-center rounded-xl border border-dashed border-white/[0.07] px-4 text-center">
        <div>
          <Thermometer className="mx-auto h-4 w-4 text-slate-600" />
          <p className="mt-1.5 text-xs text-slate-400">Усі температурні канали приховані на Огляді.</p>
          <p className="mt-0.5 text-[11px] text-slate-600">Безперервний збір даних продовжується.</p>
        </div>
      </div>
    );
  }
  if (groups.length === 0 && pending.length === 0) {
    return (
      <div className="grid min-h-24 place-items-center rounded-xl border border-dashed border-white/[0.07] px-4 text-center">
        <div>
          <Thermometer className="mx-auto h-4 w-4 text-slate-600" />
          <p className="mt-1.5 text-xs text-slate-400">Датчиків температури ще немає.</p>
          <p className="mt-0.5 text-[11px] text-slate-600">
            Додайте датчики кнопкою налаштування в заголовку панелі.
          </p>
        </div>
      </div>
    );
  }
  return (
    <>
      {/* on a phone the summary is its own line (the panel header has no room for it) */}
      <div className="mb-2 sm:hidden">
        <OverviewSensorSummary groups={groups} />
      </div>
      <OverviewSensorList groups={groups} pending={pending} now={now} timeZone={displayTimeZone} />
    </>
  );
}

type OverviewHistoryBodyProps = {
  status: DashboardTelemetryStatus;
  historySamples: TelemetrySample[];
  historyStore?: OverviewHistoryStore | null;
  historyVersion?: number;
  historyRange: DashboardHistoryRange;
  historyStatus: DashboardHistoryStatus;
  historyWindow: { from: string; to: string } | null;
  historyError: Error | null;
  onHistoryRangeChange: (range: DashboardHistoryPreset) => void;
  onHistoryCustomRange?: (fromMs: number | null, toMs: number | null) => void;
  onHistoryRetry: () => void;
  channelNames?: Readonly<Record<string, string>>;
  sensorGroups: OverviewSensorGroupsState;
  /** #2113: the cabinet (or device) the chart shows; «all» for every sensor. Kept by the page. */
  chartGroupId: string;
  onChartGroupChange: (groupId: string) => void;
  /** #2224: rendered as a module of its own. */
  standalone?: boolean;
};

/**
 * #2224: the temperature chart on its own — the body of the «Історія температур» module. The group and the
 * period are kept by the page, so the chart can be moved, resized or shown without the list.
 */
export function OverviewHistoryBody({
  status,
  historySamples,
  historyStore = null,
  historyVersion = 0,
  historyRange,
  historyStatus,
  historyWindow,
  historyError,
  onHistoryRangeChange,
  onHistoryCustomRange,
  onHistoryRetry,
  channelNames,
  sensorGroups,
  chartGroupId,
  onChartGroupChange,
  standalone = false,
}: OverviewHistoryBodyProps) {
  const { groups } = sensorGroups;
  // #2113: the chart follows the operator's choice — one cabinet (or device) or all sensors
  const chartGroup = groups.find((group) => group.id === chartGroupId) ?? null;
  const chartSamples = useMemo(() => {
    if (!chartGroup) return historySamples;
    const keys = new Set(chartGroup.rows.map((row) => row.key));
    return historySamples.filter((sample) => keys.has(liveChannelKey(sample)));
  }, [chartGroup, historySamples]);

  return (
    <HistoryChart
      samples={chartSamples}
      scope={
        groups.length > 1 ? (
          <label className="flex min-w-0 items-center gap-2 text-xs text-slate-400">
            <span className="shrink-0">На графіку</span>
            <select
              id="overview-chart-scope"
              data-testid="overview-chart-scope"
              value={chartGroup?.id ?? "all"}
              onChange={(event) => onChartGroupChange(event.target.value)}
              className="min-h-9 max-w-[16rem] min-w-0 rounded-lg border border-white/10 bg-[#071a35] px-2 text-xs text-slate-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-400"
            >
              <option value="all">Усі датчики</option>
              {groups.map((group) => (
                <option key={group.id} value={group.id}>
                  {group.name}
                </option>
              ))}
            </select>
          </label>
        ) : null
      }
      scopeKey={chartGroup?.id ?? "all"}
      standalone={standalone}
      title={chartGroup ? `${chartGroup.name} · історія температур` : undefined}
      historyStore={historyStore}
      historyVersion={historyVersion}
      range={historyRange}
      status={historyStatus}
      telemetryStatus={status}
      historyWindow={historyWindow}
      error={historyError}
      onRangeChange={onHistoryRangeChange}
      onApplyCustomRange={onHistoryCustomRange}
      onRetry={onHistoryRetry}
      channelNames={channelNames}
    />
  );
}

function LiveTemperatureGrid({
  targetDiagnostics,
  allMonitoredChannelsHidden,
  ...history
}: Omit<OverviewHistoryBodyProps, "chartGroupId" | "onChartGroupChange" | "standalone"> & {
  targetDiagnostics: Xjp60dTargetDiagnostic[];
  allMonitoredChannelsHidden: boolean;
}) {
  const [chartGroupId, setChartGroupId] = useState<string>("all");
  return (
    <div className="p-3 sm:p-4">
      <OverviewSensorsBody
        sensorGroups={history.sensorGroups}
        targetDiagnostics={targetDiagnostics}
        allMonitoredChannelsHidden={allMonitoredChannelsHidden}
      />
      {!allMonitoredChannelsHidden ? (
        <OverviewHistoryBody {...history} chartGroupId={chartGroupId} onChartGroupChange={setChartGroupId} />
      ) : null}
    </div>
  );
}

type LiveGridProps = Parameters<typeof LiveTemperatureGrid>[0];

/** Used without a page around it (tests, embedded views): computes the rows itself. */
function StandaloneLiveTemperatureGrid({
  samples,
  nameSources,
  ...grid
}: Omit<LiveGridProps, "sensorGroups"> & { samples: TelemetrySample[]; nameSources?: OperatorNameSources }) {
  const sensorGroups = useOverviewSensorGroups({
    samples,
    nameSources,
    channelNames: grid.channelNames,
    historyStore: grid.historyStore,
    historyVersion: grid.historyVersion,
  });
  return <LiveTemperatureGrid {...grid} sensorGroups={sensorGroups} />;
}

export function TemperatureChart({
  mode = "demo",
  status = "demo",
  samples = [],
  historySamples = [],
  historyStore = null,
  historyVersion = 0,
  historyRange = "24h",
  historyStatus = "idle",
  historyWindow = null,
  historyError = null,
  onHistoryRangeChange = () => undefined,
  onHistoryCustomRange,
  onHistoryRetry = () => undefined,
  targetDiagnostics = [],
  allMonitoredChannelsHidden = false,
  channelNames,
  nameSources,
  sensorGroups,
}: {
  mode?: "demo" | "live";
  status?: DashboardTelemetryStatus;
  samples?: TelemetrySample[];
  historySamples?: TelemetrySample[];
  historyStore?: OverviewHistoryStore | null;
  historyVersion?: number;
  historyRange?: DashboardHistoryRange;
  historyStatus?: DashboardHistoryStatus;
  historyWindow?: { from: string; to: string } | null;
  historyError?: Error | null;
  onHistoryRangeChange?: (range: DashboardHistoryPreset) => void;
  onHistoryCustomRange?: (fromMs: number | null, toMs: number | null) => void;
  onHistoryRetry?: () => void;
  targetDiagnostics?: Xjp60dTargetDiagnostic[];
  allMonitoredChannelsHidden?: boolean;
  /** Operator names of channels keyed `node/channel` (commissioned names). */
  channelNames?: Readonly<Record<string, string>>;
  /** #2113: name sources and cabinet membership for the sensor list (used when `sensorGroups` is not given). */
  nameSources?: OperatorNameSources;
  /** #2113: the rows already computed by the page, shared with its summary and «Потребує уваги». */
  sensorGroups?: OverviewSensorGroupsState;
}) {
  if (mode === "live") {
    const grid = {
      status,
      historySamples,
      historyStore,
      historyVersion,
      historyRange,
      historyStatus,
      historyWindow,
      historyError,
      onHistoryRangeChange,
      onHistoryCustomRange,
      onHistoryRetry,
      targetDiagnostics,
      allMonitoredChannelsHidden,
      channelNames,
    };
    return sensorGroups ? (
      <LiveTemperatureGrid {...grid} sensorGroups={sensorGroups} />
    ) : (
      <StandaloneLiveTemperatureGrid {...grid} samples={samples} nameSources={nameSources} />
    );
  }

  return (
    <div className="grid grid-cols-2 gap-2 p-4 sm:grid-cols-4">
      {chartSeries.map((series) => (
        <article key={series.id} className="rounded-xl border border-white/[0.055] p-3">
          <p className="text-[9px] text-slate-500">{series.id}</p>
          <p className="mt-1.5 text-lg text-slate-100">{series.value}</p>
        </article>
      ))}
    </div>
  );
}
