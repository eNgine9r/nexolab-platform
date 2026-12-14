"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useMemo, useState } from "react";
import { ChevronRight, Settings2 } from "lucide-react";

import { readCameraInventory } from "@/features/cameras/domain";
import { hasPermission } from "@/features/security/security-session";
import { useDashboardSecurity } from "@/hooks/use-dashboard-security";
import { useDashboardTelemetry } from "@/hooks/use-dashboard-telemetry";
import { useDisplayTimeZone } from "@/hooks/use-display-time-zone";
import { useReturnFocusToOpener } from "@/hooks/use-return-focus-to-opener";
import { useXjp60dSensorManagement } from "@/hooks/use-xjp60d-sensor-management";
import { useMonitoredTemperatureChannels } from "@/hooks/use-monitored-temperature-channels";

import { AlarmsPanel } from "./alarms-panel";
import { KpiCard } from "./kpi-card";
import { LabMap } from "./lab-map";
import { LiveInventoryPanel } from "./live-inventory-panel";
import { OverviewDeviations, OverviewSensorSummary } from "./overview-sensor-list";
import { useOverviewSensorGroups, usePausedAlarmChannels } from "./use-overview-sensor-groups";
import { operatorDisplayNames } from "@/features/charts/operator-names";
import { useCommissionedEnergyMeters } from "@/features/energy/use-commissioned-energy-meters";
import { useOperatorNameSources } from "@/features/charts/use-operator-names";
import { NodesPanel } from "./nodes-panel";
import { CamerasPanel } from "./cameras-panel";
import {
  OverviewAttentionSignal,
  OverviewCustomizeButton,
  OverviewEditorPanel,
  OverviewEditorSaveBar,
  OverviewEmptyLayout,
} from "./overview-layout-editor";
import { OverviewModuleGrid, useWideOverview } from "./overview-module-grid";
import { Panel } from "./panel";
import { SecurityGate } from "./security-gate";
import { TemperatureVisibilityDialog } from "./temperature-visibility-dialog";
import { activeSessionsKpi, SessionsPanel, useActiveSessionCounts } from "./sessions-panel";
import { canSeePlatformDestination, Sidebar } from "./sidebar";
import { isHealthyTelemetryStatus, TelemetryStatusBar, telemetryStatusTitle } from "./telemetry-status-bar";
import { OverviewHistoryBody, OverviewSensorsBody, TemperatureChart } from "./temperature-chart";
import { Topbar } from "./topbar";
import { useOverviewLayout } from "./use-overview-layout";
import {
  filterOverviewTemperatureDiagnostics,
  overviewTemperatureChannelFilter,
  useOverviewTemperatureVisibility,
} from "./use-overview-temperature-visibility";
import {
  addOverviewModule,
  OVERVIEW_DEFAULT_DEVIATION_LIMIT,
  OVERVIEW_MODULE_TYPES,
  type OverviewModuleEntry,
  type OverviewModuleType,
} from "@/features/dashboard/overview-layout";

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
  // the keyboard user returns to the control that opened the dialog, also after the layout moved that control
  const temperatureVisibilityFocus = useReturnFocusToOpener<HTMLButtonElement>(
    temperatureVisibilityOpen,
    useCallback(() => setTemperatureVisibilityOpen(false), []),
  );
  // #2224: the cabinet shown on the chart is kept by the page, so moving the chart module does not reset it
  const [chartGroupId, setChartGroupId] = useState("all");
  const [catalogOpen, setCatalogOpen] = useState(false);
  const [focusModule, setFocusModule] = useState<{ type: OverviewModuleType; nonce: number } | null>(null);
  const security = useDashboardSecurity();
  const securityReady = security.mode === "demo" || security.state === "ready";
  const organizationId = security.membership?.organizationId ?? null;
  const cameraInventory = readCameraInventory();
  const live = security.mode === "live";
  const canSeeAlerts = canSeePlatformDestination(security, "/alerts");
  const canSeeNodes = canSeePlatformDestination(security, "/nodes");
  const canSeeCameras = canSeePlatformDestination(security, "/cameras") && cameraInventory.items.length > 0;
  // #2224: the module types this user may have on the Overview; the same checks the page already made
  const availableKey = OVERVIEW_MODULE_TYPES.filter((type) => {
    if (type === "history") return live;
    if (type === "attention") return canSeeAlerts;
    if (type === "infrastructure") return canSeeNodes;
    if (type === "cameras") return canSeeCameras;
    return true;
  }).join(",");
  const availableModules = useMemo(
    () => new Set(availableKey.split(",").filter(Boolean) as OverviewModuleType[]),
    [availableKey],
  );
  // the personal layout: nothing is read before the live session and the organisation are confirmed
  const layout = useOverviewLayout({
    identity: {
      mode: security.mode,
      organizationId: securityReady ? organizationId : null,
      identityId: securityReady ? (security.session?.identity.id ?? null) : null,
    },
    available: availableModules,
  });
  const wide = useWideOverview();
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
  const energyInventory = useCommissionedEnergyMeters(
    live && securityReady && Boolean(security.membership?.permissions.includes("telemetry.read")),
    organizationId,
    security.session?.identity.id ?? null,
  );
  // #1852: one naming system on the Overview (tiles, chart legend, alerts and inventory)
  const nameSources = useOperatorNameSources(organizationId, security.mode === "live" && securityReady);
  // #2239: a cabinet declared «Поза роботою» keeps its readings and faults; only its high/low flags are paused
  const pausedChannels = usePausedAlarmChannels(nameSources.cabinets);
  const telemetry = useDashboardTelemetry({
    enabled: securityReady,
    organizationId,
    commissionedMeters: energyInventory.meters,
    temperatureChannelIds: overviewChannelFilter,
    // #2224: the saved period of the chart module (never the draft: editing must not reload the history)
    defaultHistoryRange: layout.savedModules.find((entry) => entry.type === "history")?.settings.defaultRange,
    pausedAlarmChannels: pausedChannels,
  });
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

  const liveSamples = telemetry.view?.samples ?? [];
  const canCreateSession =
    security.mode === "demo" ||
    Boolean(
      security.session &&
      security.membership &&
      hasPermission(security.session, security.membership.organizationId, "sessions.manage"),
    );

  // #2113: a healthy stream is one status line in its module; any other state is the full-width bar with its
  // explanation above everything. #2224: that bar belongs to the page, so it is there whatever the layout.
  const rejectedFutureSamples = telemetry.view?.rejectedFutureSamples ?? 0;
  const streamHealthy = isHealthyTelemetryStatus({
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
  const targetDiagnostics = monitoringRegistryUnavailable
    ? (monitoring.configuration?.target_diagnostics ?? [])
    : filterOverviewTemperatureDiagnostics(
        monitoring.configuration?.target_diagnostics ?? [],
        temperatureVisibility.visibleChannelIds,
      );
  const allMonitoredChannelsHidden =
    temperatureVisibility.loaded &&
    monitored.channelIds.length > 0 &&
    temperatureVisibility.visibleChannelIds.length === 0;
  const sensorDeviations =
    telemetry.mode === "live"
      ? sensorGroups.groups.reduce(
          (count, group) => count + group.rows.filter((row) => row.problem).length,
          0,
        )
      : 0;

  const renderModule = (entry: OverviewModuleEntry) => {
    switch (entry.type) {
      case "sensors":
        return (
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
                    ref={temperatureVisibilityFocus.openerRef}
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
            {telemetry.mode === "live" ? (
              <div className="p-3 sm:p-4">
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
                <OverviewSensorsBody
                  sensorGroups={sensorGroups}
                  targetDiagnostics={targetDiagnostics}
                  allMonitoredChannelsHidden={allMonitoredChannelsHidden}
                />
              </div>
            ) : (
              <TemperatureChart mode="demo" />
            )}
          </Panel>
        );
      case "history":
        return allMonitoredChannelsHidden ? (
          <section className="panel min-w-0 p-4" aria-label="Історія температур">
            <p className="rounded-xl border border-dashed border-white/[0.07] px-4 py-6 text-center text-xs text-slate-400">
              Усі температурні канали приховані на Огляді, тому графік порожній. Увімкніть канали в модулі
              «Вітрини й датчики»; збір даних триває.
            </p>
          </section>
        ) : (
          <OverviewHistoryBody
            standalone
            status={telemetry.status}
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
            channelNames={channelNames}
            sensorGroups={sensorGroups}
            chartGroupId={chartGroupId}
            onChartGroupChange={setChartGroupId}
          />
        );
      case "telemetry":
        return streamHealthy ? (
          statusBar
        ) : (
          <p
            data-testid="overview-telemetry-reference"
            className="rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2 text-xs text-slate-300"
          >
            <span className="font-semibold text-slate-100">{telemetryStatusTitle(telemetry.status)}.</span>{" "}
            Поки потік вимірювань не в нормі, його стан і пояснення показано рядком угорі сторінки.
          </p>
        );
      case "attention":
        return (
          <Panel
            title={telemetry.mode === "live" ? "Потребує уваги" : "Тривоги · demo"}
            action={<PanelAction label="Всі тривоги" href="/alerts" />}
            className="min-w-0"
          >
            {/* #2113: deviations of the measurements first, then the events of the alert journal */}
            {telemetry.mode === "live" ? (
              <OverviewDeviations
                groups={sensorGroups.groups}
                now={sensorGroups.now}
                timeZone={displayTimeZone}
                limit={entry.settings.deviationLimit ?? OVERVIEW_DEFAULT_DEVIATION_LIMIT}
              />
            ) : null}
            <AlarmsPanel
              mode={telemetry.mode}
              organizationId={organizationId}
              samples={liveSamples}
              equipmentNames={equipmentNames}
              channelNames={channelNames}
              sensorDeviations={sensorDeviations}
            />
          </Panel>
        );
      case "infrastructure":
        return (
          <Panel
            title={telemetry.mode === "live" ? "Стан інфраструктури" : "Вузли системи · demo"}
            action={<PanelAction label="Всі вузли" href="/nodes" />}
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
        );
      case "summary":
        return (
          // #2113: summaries follow the working area; they no longer push the list and the chart down
          <section aria-label="Ключові показники" data-testid="overview-summary-cards">
            <div className="mb-3 flex items-center justify-between px-0.5">
              <h2 className="text-xs font-semibold tracking-[0.08em] text-slate-300 uppercase">Зведення</h2>
              <span className="text-[11px] text-slate-500">Поточний стан</span>
            </div>
            <div
              className={
                entry.size === "full" || !wide
                  ? "grid grid-cols-2 gap-2.5 md:grid-cols-3 xl:grid-cols-6 xl:gap-3"
                  : entry.size === "two_thirds"
                    ? "grid grid-cols-2 gap-2.5 md:grid-cols-3"
                    : "grid grid-cols-2 gap-2.5"
              }
            >
              {kpis.map((item) => (
                <KpiCard key={item.label} item={item} variant="overview" />
              ))}
            </div>
          </section>
        );
      case "sessions":
        return (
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
        );
      case "layouts":
        return (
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
        );
      case "cameras":
        return (
          <Panel
            title="Камери"
            action={<PanelAction label="Всі камери" href="/cameras" />}
            className="min-w-0"
          >
            <CamerasPanel inventory={cameraInventory} />
          </Panel>
        );
    }
  };

  const attentionPlaced = layout.modules.some((entry) => entry.type === "attention");
  // A stream that is not healthy is the page's own signal line above everything. The module would only repeat
  // it, so in view mode it gives its place away; in the edit state it stays as a card that can be arranged.
  const shownModules =
    layout.editing || streamHealthy
      ? layout.modules
      : layout.modules.filter((entry) => entry.type !== "telemetry");
  const addModule = (type: OverviewModuleType) => {
    layout.change((current) => addOverviewModule(current, type));
    setCatalogOpen(false);
    setFocusModule((current) => ({ type, nonce: (current?.nonce ?? 0) + 1 }));
  };
  const undoRemove = () => {
    const removed = layout.removed;
    layout.undoRemove();
    if (removed) setFocusModule((current) => ({ type: removed.type, nonce: (current?.nonce ?? 0) + 1 }));
  };

  return (
    <div className="min-h-screen bg-[#07111f] text-slate-100">
      <Sidebar security={security} open={sidebarOpen} onClose={() => setSidebarOpen(false)} />
      <div className="platform-content min-h-screen">
        <Topbar
          showAlerts={security.mode === "demo" ? true : undefined}
          title="Огляд"
          onMenuOpen={() => setSidebarOpen(true)}
          // #2113: «Нова сесія» lives in the sessions panel; the top bar keeps the page's own context
          showCreateSession={false}
          // #2224: the page's own action sits in the existing header row — no extra row above the list
          pageAction={
            <OverviewCustomizeButton
              onClick={layout.startEditing}
              disabled={!layout.ready || layout.editing}
            />
          }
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

            {/* #2224: the signals of the page itself — they do not depend on the personal layout */}
            {streamHealthy ? null : <div className="mb-4">{statusBar}</div>}
            {telemetry.mode === "live" && layout.ready && !attentionPlaced ? (
              <OverviewAttentionSignal
                groups={sensorGroups.groups}
                now={sensorGroups.now}
                timeZone={displayTimeZone}
                canSeeAlerts={canSeeAlerts}
                organizationId={organizationId}
                live={security.mode === "live" && securityReady}
              />
            ) : null}

            {layout.editing ? (
              <OverviewEditorPanel
                editor={layout}
                available={availableModules}
                catalogOpen={catalogOpen}
                onCatalogOpenChange={setCatalogOpen}
                onAdd={addModule}
                onUndoRemove={undoRemove}
              />
            ) : null}

            {layout.ready && layout.modules.length === 0 ? (
              <OverviewEmptyLayout
                onAdd={() => {
                  if (!layout.editing) layout.startEditing();
                  setCatalogOpen(true);
                }}
                onRestoreDefault={layout.restoreDefault}
              />
            ) : null}

            <OverviewModuleGrid
              modules={shownModules}
              editing={layout.editing}
              wide={wide}
              renderModule={renderModule}
              onChange={layout.change}
              onRemove={layout.remove}
              focusModule={focusModule}
            />

            {layout.editing ? (
              <>
                {/* room for the fixed bar, so the last module is never under it */}
                <div className="h-24" aria-hidden="true" />
                <OverviewEditorSaveBar editor={layout} onDone={() => setCatalogOpen(false)} />
              </>
            ) : null}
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
        onClose={temperatureVisibilityFocus.close}
      />
    </div>
  );
}
