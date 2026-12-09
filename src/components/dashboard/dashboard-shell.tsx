"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { ChevronRight, Settings2 } from "lucide-react";

import { readCameraInventory } from "@/features/cameras/domain";
import { hasPermission } from "@/features/security/security-session";
import { useDashboardSecurity } from "@/hooks/use-dashboard-security";
import { useDashboardTelemetry } from "@/hooks/use-dashboard-telemetry";
import { useDisplayTimeZone } from "@/hooks/use-display-time-zone";
import { useXjp60dSensorManagement } from "@/hooks/use-xjp60d-sensor-management";
import { useMonitoredTemperatureChannels } from "@/hooks/use-monitored-temperature-channels";

import { AlarmsPanel } from "./alarms-panel";
import { KpiCard } from "./kpi-card";
import { LabMap } from "./lab-map";
import { LiveInventoryPanel } from "./live-inventory-panel";
import { OverviewDeviations, OverviewSensorSummary } from "./overview-sensor-list";
import { useOverviewSensorGroups } from "./use-overview-sensor-groups";
import { operatorDisplayNames } from "@/features/charts/operator-names";
import { useOperatorNameSources } from "@/features/charts/use-operator-names";
import { NodesPanel } from "./nodes-panel";
import { OverviewSecondaryWorkspace } from "./overview-secondary-workspace";
import { OverviewWorkspaceLayout } from "./overview-workspace-layout";
import { Panel } from "./panel";
import { SecurityGate } from "./security-gate";
import { TemperatureVisibilityDialog } from "./temperature-visibility-dialog";
import { activeSessionsKpi, SessionsPanel, useActiveSessionCounts } from "./sessions-panel";
import { canSeePlatformDestination, Sidebar } from "./sidebar";
import { isHealthyTelemetryStatus, TelemetryStatusBar } from "./telemetry-status-bar";
import { TemperatureChart } from "./temperature-chart";
import { Topbar } from "./topbar";
import {
  filterOverviewTemperatureDiagnostics,
  overviewTemperatureChannelFilter,
  useOverviewTemperatureVisibility,
} from "./use-overview-temperature-visibility";

function PanelAction({ label, href }: { label: string; href: string }) {
  return (
    <Link
      href={href}
      className="inline-flex min-h-9 items-center gap-1 rounded-lg border border-white/10 bg-white/[0.03] px-3 py-1.5 text-xs font-medium text-slate-300 transition hover:border-cyan-300/30 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-400"
    >
      {label}
      <ChevronRight className="h-3 w-3" />
    </Link>
  );
}

export function DashboardShell() {
  const router = useRouter();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [temperatureVisibilityOpen, setTemperatureVisibilityOpen] = useState(false);
  const security = useDashboardSecurity();
  const securityReady = security.mode === "demo" || security.state === "ready";
  const organizationId = security.membership?.organizationId ?? null;
  const monitoring = useXjp60dSensorManagement({
    enabled: security.mode === "live" && securityReady,
    organizationId,
  });
  const monitored = useMonitoredTemperatureChannels({
    enabled: security.mode === "live" && securityReady,
    organizationId,
  });
  const temperatureVisibility = useOverviewTemperatureVisibility({
    enabled: security.mode === "live" && securityReady,
    organizationId,
    monitoredChannelIds: monitored.channelIds,
  });
  // When the monitoring registry cannot be read, an empty allow-list would hide every
  // real temperature sample and show "0 channels". Fall back to all commissioned
  // temperature probes and say so explicitly instead of silently hiding live data.
  const monitoringRegistryUnavailable = security.mode === "live" && monitored.error !== null;
  const overviewChannelFilter = overviewTemperatureChannelFilter({
    live: security.mode === "live",
    registryError: monitored.error,
    visibleChannelIds: temperatureVisibility.visibleChannelIds,
  });
  const telemetry = useDashboardTelemetry({
    enabled: securityReady,
    organizationId,
    temperatureChannelIds: overviewChannelFilter,
  });
  // #1852: one naming system on the Overview (tiles, chart legend, alerts and inventory)
  const nameSources = useOperatorNameSources(organizationId, security.mode === "live" && securityReady);
  const sessionCounts = useActiveSessionCounts({
    enabled: security.mode === "live" && securityReady,
    organizationId,
  });
  const kpis =
    telemetry.mode === "live"
      ? telemetry.kpis.map((item) =>
          item.icon === "session"
            ? activeSessionsKpi(item, sessionCounts.counts, sessionCounts.failed)
            : item,
        )
      : telemetry.kpis;

  // #1852: computed before any early return (rules of hooks)
  const viewSamples = telemetry.view?.samples;
  const channelNames = useMemo(
    () => operatorDisplayNames([...(viewSamples ?? []), ...telemetry.temperatures], nameSources),
    [nameSources, telemetry.temperatures, viewSamples],
  );
  const equipmentNames = nameSources.equipmentNames ?? {};
  // #2186 (acceptance A6, a partial reply): once a complete reply of the server has been received, a sensor that
  // is placed on a cabinet and allowed on the Overview keeps its row even when the reply holds no measurement of
  // it. The signal is the reply itself, not the connection state: an empty reply reads «offline», and a later
  // loss of the connection must not take the rows away. Keys, not arrays, are the dependencies, so an unchanged
  // filter does not rebuild the rows on every render.
  const replyArrived = telemetry.mode === "live" && telemetry.snapshotReceived === true;
  const allowedChannelKey =
    overviewChannelFilter === null ? null : [...new Set(overviewChannelFilter)].sort().join(",");
  const connectingChannelKey = (monitoring.configuration?.target_diagnostics ?? [])
    .filter((item) => item.state === "initializing")
    .map((item) => item.channel_id)
    .sort()
    .join(",");
  const placedSensors = useMemo(
    () =>
      replyArrived && viewSamples
        ? {
            known: viewSamples,
            allowedChannelIds:
              allowedChannelKey === null
                ? null
                : new Set(allowedChannelKey ? allowedChannelKey.split(",") : []),
            connectingChannelIds: new Set(connectingChannelKey ? connectingChannelKey.split(",") : []),
          }
        : undefined,
    [allowedChannelKey, connectingChannelKey, replyArrived, viewSamples],
  );
  // #2113: one set of sensor rows for the list, the summary in its header and «Потребує уваги»
  const sensorGroups = useOverviewSensorGroups({
    samples: telemetry.temperatures,
    nameSources,
    channelNames,
    historyStore: telemetry.historyStore,
    historyVersion: telemetry.historyVersion,
    placed: placedSensors,
  });
  const displayTimeZone = useDisplayTimeZone();

  if (
    security.mode === "live" &&
    (security.state === "loading" ||
      security.state === "unauthenticated" ||
      security.state === "forbidden" ||
      security.state === "error")
  ) {
    return (
      <SecurityGate
        state={security.state}
        error={security.error}
        errorCode={security.errorCode}
        diagnostics={security.diagnostics}
        onRetry={security.retry}
      />
    );
  }

  const cameraInventory = readCameraInventory();
  const liveSamples = telemetry.view?.samples ?? [];
  const canCreateSession =
    security.mode === "demo" ||
    Boolean(
      security.session &&
      security.membership &&
      hasPermission(security.session, security.membership.organizationId, "sessions.manage"),
    );

  // #2113: a healthy stream is one status line beside the list (wide screens) so the list and the chart start
  // at the top of the first window; any other state keeps the full-width bar with its explanation above them
  const rejectedFutureSamples = telemetry.view?.rejectedFutureSamples ?? 0;
  const statusBesideList = isHealthyTelemetryStatus({
    mode: telemetry.mode,
    status: telemetry.status,
    error: telemetry.error,
    rejectedFutureSamples,
  });
  const statusBar = (
    <TelemetryStatusBar
      mode={telemetry.mode}
      status={telemetry.status}
      lastCapturedAt={telemetry.view?.lastCapturedAt ?? null}
      ageMs={telemetry.view?.ageMs ?? null}
      rejectedFutureSamples={telemetry.view?.rejectedFutureSamples ?? 0}
      error={telemetry.error}
      onRetry={telemetry.retry}
    />
  );

  return (
    <div className="min-h-screen bg-[#07111f] text-slate-100">
      <Sidebar security={security} open={sidebarOpen} onClose={() => setSidebarOpen(false)} />
      <div className="min-h-screen lg:pl-[264px]">
        <Topbar
          showAlerts={security.mode === "demo" ? true : undefined}
          title="Огляд"
          onMenuOpen={() => setSidebarOpen(true)}
          // #2113: «Нова сесія» lives in the sessions panel; the top bar keeps the page's own context
          showCreateSession={false}
          securitySession={security.session}
          selectedMembership={security.membership}
          onOrganizationChange={security.selectOrganization}
          onSignOut={() => {
            void security.signOut().then(() => router.replace("/login"));
          }}
        />
        <main className="overview-shell relative overflow-hidden px-3 py-5 sm:px-5 lg:px-6 lg:py-6 2xl:px-8">
          <div
            className="pointer-events-none absolute -top-48 right-0 h-[480px] w-[650px] rounded-full bg-cyan-500/[0.045] blur-[110px]"
            aria-hidden="true"
          />
          <div
            className="pointer-events-none absolute top-72 -left-64 h-[420px] w-[420px] rounded-full bg-indigo-500/[0.04] blur-[110px]"
            aria-hidden="true"
          />
          <div className="relative mx-auto max-w-[1680px]">
            {/* #2113: the top bar names the page; no second header row pushes the list and the chart down */}
            <h1 className="sr-only">Огляд лабораторії</h1>

            {statusBesideList ? null : statusBar}

            <OverviewWorkspaceLayout
              status={statusBesideList ? statusBar : undefined}
              primary={
                <Panel
                  title={telemetry.mode === "live" ? "Вітрини й датчики" : "Температури · демонстрація"}
                  action={
                    telemetry.mode === "live" ? (
                      <span className="flex min-w-0 flex-wrap items-center justify-end gap-x-3 gap-y-1">
                        <span className="hidden sm:block">
                          <OverviewSensorSummary groups={sensorGroups.groups} />
                        </span>
                        <button
                          type="button"
                          onClick={() => setTemperatureVisibilityOpen(true)}
                          disabled={monitored.isLoading || monitoring.isLoading}
                          aria-label="Налаштувати датчики на графіку Огляду"
                          title="Налаштувати відображення на Огляді"
                          className="grid h-9 w-9 place-items-center rounded-lg border border-white/10 bg-white/[0.035] text-slate-300 transition hover:border-cyan-300/30 hover:text-cyan-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-400 disabled:cursor-wait disabled:opacity-45"
                        >
                          <Settings2 className="h-3.5 w-3.5" />
                        </button>
                      </span>
                    ) : undefined
                  }
                  className="min-w-0"
                >
                  {monitoringRegistryUnavailable ? (
                    <p
                      role="status"
                      data-testid="overview-monitoring-registry-unavailable"
                      className="mb-3 rounded-lg border border-amber-300/25 bg-amber-400/[0.06] px-3 py-2 text-xs text-amber-100"
                    >
                      ⚠ Реєстр моніторингу недоступний ({monitored.error}). Показано всі температурні канали
                      XJP60D без фільтра відображення.
                    </p>
                  ) : null}
                  <TemperatureChart
                    mode={telemetry.mode}
                    status={telemetry.status}
                    samples={telemetry.temperatures}
                    historySamples={telemetry.historySamples}
                    historyStore={telemetry.historyStore}
                    historyVersion={telemetry.historyVersion}
                    historyRange={telemetry.historyRange}
                    historyStatus={telemetry.historyStatus}
                    historyWindow={telemetry.historyWindow}
                    historyError={telemetry.historyError}
                    onHistoryRangeChange={telemetry.setHistoryRange}
                    onHistoryCustomRange={telemetry.applyCustomHistoryRange}
                    onHistoryRetry={telemetry.retryHistory}
                    targetDiagnostics={
                      monitoringRegistryUnavailable
                        ? (monitoring.configuration?.target_diagnostics ?? [])
                        : filterOverviewTemperatureDiagnostics(
                            monitoring.configuration?.target_diagnostics ?? [],
                            temperatureVisibility.visibleChannelIds,
                          )
                    }
                    allMonitoredChannelsHidden={
                      temperatureVisibility.loaded &&
                      monitored.channelIds.length > 0 &&
                      temperatureVisibility.visibleChannelIds.length === 0
                    }
                    channelNames={channelNames}
                    sensorGroups={sensorGroups}
                  />
                </Panel>
              }
              attention={
                canSeePlatformDestination(security, "/alerts") ? (
                  <Panel
                    title={telemetry.mode === "live" ? "Потребує уваги" : "Тривоги · demo"}
                    action={
                      canSeePlatformDestination(security, "/alerts") ? (
                        <PanelAction label="Всі тривоги" href="/alerts" />
                      ) : null
                    }
                    className="min-w-0"
                  >
                    {/* #2113: deviations of the measurements first, then the events of the alert journal */}
                    {telemetry.mode === "live" ? (
                      <OverviewDeviations
                        groups={sensorGroups.groups}
                        now={sensorGroups.now}
                        timeZone={displayTimeZone}
                      />
                    ) : null}
                    <AlarmsPanel
                      mode={telemetry.mode}
                      organizationId={organizationId}
                      samples={liveSamples}
                      equipmentNames={equipmentNames}
                      channelNames={channelNames}
                      sensorDeviations={
                        telemetry.mode === "live"
                          ? sensorGroups.groups.reduce(
                              (count, group) => count + group.rows.filter((row) => row.problem).length,
                              0,
                            )
                          : 0
                      }
                    />
                  </Panel>
                ) : null
              }
              supporting={
                canSeePlatformDestination(security, "/nodes") ? (
                  <Panel
                    title={telemetry.mode === "live" ? "Стан інфраструктури" : "Вузли системи · demo"}
                    action={
                      canSeePlatformDestination(security, "/nodes") ? (
                        <PanelAction label="Всі вузли" href="/nodes" />
                      ) : null
                    }
                    className="min-w-0"
                  >
                    {telemetry.mode === "live" ? (
                      <LiveInventoryPanel
                        samples={liveSamples}
                        status={telemetry.status}
                        freshSamples={telemetry.view?.freshSamples}
                        equipmentNames={equipmentNames}
                      />
                    ) : (
                      <NodesPanel />
                    )}
                  </Panel>
                ) : null
              }
            />

            {/* #2113: summaries follow the working area; they no longer push the list and the chart down */}
            <section className="mt-5" aria-label="Ключові показники" data-testid="overview-summary-cards">
              <div className="mb-3 flex items-center justify-between px-0.5">
                <h2 className="text-xs font-semibold tracking-[0.08em] text-slate-300 uppercase">Зведення</h2>
                <span className="text-[11px] text-slate-500">Поточний стан</span>
              </div>
              <div className="grid grid-cols-2 gap-2.5 md:grid-cols-3 xl:grid-cols-6 xl:gap-3">
                {kpis.map((item) => (
                  <KpiCard key={item.label} item={item} variant="overview" />
                ))}
              </div>
            </section>

            <OverviewSecondaryWorkspace
              cameraInventory={cameraInventory}
              showCameras={canSeePlatformDestination(security, "/cameras")}
              cameraAction={<PanelAction label="Всі камери" href="/cameras" />}
              sessions={
                <Panel
                  title="Активні лабораторні сесії"
                  action={
                    canSeePlatformDestination(security, "/sessions") ? (
                      <span className="flex flex-wrap items-center gap-2">
                        {canCreateSession ? <PanelAction label="Нова сесія" href="/sessions/new" /> : null}
                        <PanelAction label="Всі сесії" href="/sessions" />
                      </span>
                    ) : null
                  }
                >
                  <SessionsPanel organizationId={organizationId} />
                </Panel>
              }
              layouts={
                <Panel
                  title={security.mode === "demo" ? "Схема лабораторії · demo layout" : "Схеми обладнання"}
                  action={
                    canSeePlatformDestination(security, "/equipment-layouts") ? (
                      <PanelAction label="Всі схеми" href="/equipment-layouts" />
                    ) : null
                  }
                >
                  <LabMap mode={security.mode} enabled={securityReady} organizationId={organizationId} />
                </Panel>
              }
            />
          </div>
        </main>
      </div>

      <TemperatureVisibilityDialog
        key={`${organizationId ?? "unverified"}:${monitoring.configuration?.node_id ?? "unconfirmed"}`}
        organizationId={security.mode === "live" && securityReady ? organizationId : null}
        nodeId={monitoring.configuration?.node_id ?? null}
        open={temperatureVisibilityOpen}
        monitoredChannelIds={monitored.channelIds}
        visibleChannelIds={temperatureVisibility.visibleChannelIds}
        targetDiagnostics={monitoring.configuration?.target_diagnostics ?? []}
        monitoringError={monitored.error}
        onApply={temperatureVisibility.setVisibleChannelIds}
        onClose={() => setTemperatureVisibilityOpen(false)}
      />
    </div>
  );
}
