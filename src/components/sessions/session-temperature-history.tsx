"use client";

import { useEffect, useMemo, useState } from "react";

import { usePlatformAccount } from "@/components/dashboard/platform-account-boundary";
import type { LaboratorySession } from "@/lib/sessions/types";
import { DoorStandPanel } from "./door-stand-panel";
import { DashboardIntervalStatistics } from "@/components/live-dashboards/dashboard-interval-statistics";
import { overviewStatisticsRows } from "@/features/dashboard/overview-statistics";
import { useDisplayTimeZone } from "@/hooks/use-display-time-zone";
import { OverviewChartPanel } from "@/components/dashboard/overview-chart-panel";
import type { ChartXDomain } from "@/features/charts/domain";
import { buildOverviewChartGroups } from "@/features/dashboard/overview-chart";
import { sessionChartDomain, type SessionHistoryWindow } from "@/components/sessions/session-chart-domain";
import { isLiveSampleFresh, resolveLiveFreshness } from "@/features/live/freshness";
import type { TelemetrySample } from "@/lib/telemetry/types";

/**
 * Real session temperature history on the canonical chart system.
 * Replaces the previous TemperatureChart call that fell back to hard-coded demo tiles
 * (chart audit 2026-11-21): session evidence must never show fabricated values.
 */
export function SessionTemperatureHistory({
  samples,
  session,
  now,
  historyWindow,
  snapshot = false,
}: {
  samples: readonly TelemetrySample[];
  session?: Pick<LaboratorySession, "id" | "organization_id" | "state">;
  /** Requested history window; becomes the x domain so silent edges stay visible. */
  historyWindow?: SessionHistoryWindow | null;
  now?: number;
  /** Manual /doors snapshots keep the journal and temperature on the same fixed interval. */
  snapshot?: boolean;
}) {
  const [hiddenSeriesKeys, setHiddenSeriesKeys] = useState<Set<string>>(() => new Set());
  const [soloSeriesKey, setSoloSeriesKey] = useState<string | null>(null);
  const [sharedCursorMs, setSharedCursorMs] = useState<number | null>(null);
  const [viewportDomain, setViewportDomain] = useState<ChartXDomain | null>(null);
  const displayTimeZone = useDisplayTimeZone();
  const security = usePlatformAccount()?.security;
  const [clock, setClock] = useState(() => Date.now());
  useEffect(() => {
    if (snapshot) return;
    const timer = globalThis.setInterval(() => setClock(Date.now()), 30_000);
    return () => globalThis.clearInterval(timer);
  }, [snapshot]);
  const effectiveNow = now ?? clock;

  const resetDomain = useMemo<ChartXDomain | null>(
    () =>
      sessionChartDomain(
        samples.map((sample) => Date.parse(sample.captured_at)),
        historyWindow,
      ),
    [samples, historyWindow],
  );

  // A session history is evidence, not a live view: it is "live" only while its newest sample is fresh.
  const status = useMemo(() => {
    const newest = samples.reduce<TelemetrySample | null>(
      (best, sample) =>
        !best || Date.parse(sample.captured_at) > Date.parse(best.captured_at) ? sample : best,
      null,
    );
    return newest && isLiveSampleFresh(newest, effectiveNow, resolveLiveFreshness(newest)) ? "live" : "stale";
  }, [effectiveNow, samples]);

  const groups = useMemo(
    () =>
      resetDomain
        ? buildOverviewChartGroups({
            samples,
            status,
            historical: snapshot,
            xDomain: viewportDomain ?? resetDomain,
            hiddenSeriesKeys,
            soloSeriesKey,
          })
        : [],
    [hiddenSeriesKeys, resetDomain, samples, snapshot, soloSeriesKey, status, viewportDomain],
  );

  const stand =
    session &&
    historyWindow &&
    security?.state === "ready" &&
    security.mode === "live" &&
    security.session &&
    security.membership?.organizationId === session.organization_id &&
    security.membership?.permissions?.includes("telemetry.read") ? (
      <DoorStandPanel
        key={JSON.stringify([security.session.identity.id, session.organization_id, session.id])}
        organization={session.organization_id}
        embedded={snapshot}
        ongoing={!snapshot && (session.state === "running" || session.state === "paused")}
        range={historyWindow}
        viewport={viewportDomain}
        onZoom={setViewportDomain}
        displayZone={displayTimeZone}
        samples={samples}
      />
    ) : null;

  if (!resetDomain || groups.length === 0) {
    return (
      <div className="space-y-3 p-3">
        {snapshot && stand}
        <p className="p-4 text-xs text-slate-400" data-testid="session-temperature-history-empty">
          Для цієї сесії ще немає збережених вимірювань температури.
        </p>
        {!snapshot && stand}
      </div>
    );
  }

  return (
    <div className="space-y-3 p-3" data-testid="session-temperature-history">
      {snapshot && stand}
      {groups.map((group) => (
        <OverviewChartPanel
          key={group.id}
          group={group}
          rangeLabel="Період сесії"
          sharedCursorMs={sharedCursorMs}
          resetDomain={resetDomain}
          onSharedCursorChange={setSharedCursorMs}
          onXDomainChange={setViewportDomain}
          onResetView={() => setViewportDomain(null)}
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
          onSoloSeries={(seriesKey) =>
            setSoloSeriesKey((current) => (current === seriesKey ? null : seriesKey))
          }
        />
      ))}
      {!snapshot && stand}
      <DashboardIntervalStatistics
        rows={overviewStatisticsRows(groups, samples, viewportDomain ?? resetDomain)}
        fromMs={(viewportDomain ?? resetDomain).fromMs}
        toMs={(viewportDomain ?? resetDomain).toMs}
        isViewport={viewportDomain !== null}
        displayTimeZone={displayTimeZone}
      />
    </div>
  );
}
