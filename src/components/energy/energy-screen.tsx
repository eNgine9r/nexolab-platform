"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, Gauge, LogIn, RotateCcw } from "lucide-react";

import { LoginReturnLink } from "@/components/security/login-return-link";
import { SecurityGate } from "@/components/dashboard/security-gate";
import { Sidebar } from "@/components/dashboard/sidebar";
import { Topbar } from "@/components/dashboard/topbar";
import { readStoredChartDensity, storeChartDensity, type ChartDensityMode } from "@/features/charts/density";
import { clearRetainedEnergyHistory } from "@/features/energy/energy-history-retention";
import { resolveEnergyMeter } from "@/features/energy/energy-telemetry";
import { useEnergyConsumption } from "@/features/energy/use-energy-consumption";
import { useEnergyExport } from "@/features/energy/use-energy-export";
import { useCommissionedEnergyMeters } from "@/features/energy/use-commissioned-energy-meters";
import { isSeriesReporting } from "@/features/telemetry/series-activity";
import { useDashboardSecurity } from "@/hooks/use-dashboard-security";
import { ENERGY_NODE_ID, useEnergyTelemetry } from "@/hooks/use-energy-telemetry";
import { useAssistantPageContext } from "@/features/assistant/context/page-context-store";

import { EnergyWorkspace } from "./energy-workspace";

function EnergyModeGate({ title, message, retry }: { title: string; message: string; retry?: () => void }) {
  return (
    <main className="grid min-h-screen place-items-center bg-[#06142a] p-4 text-slate-100">
      <section className="w-full max-w-lg rounded-3xl border border-cyan-400/15 bg-[#091a31]/95 p-6 shadow-2xl shadow-black/30">
        <div className="flex items-start gap-3">
          <div className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl border border-cyan-300/20 bg-cyan-400/10">
            <Gauge className="h-6 w-6 text-cyan-300" />
          </div>
          <div>
            <p className="text-xs tracking-[0.2em] text-cyan-300 uppercase">NEXOLAB</p>
            <h1 className="mt-1 text-xl font-semibold text-white">{title}</h1>
          </div>
        </div>
        <p className="mt-5 text-sm leading-6 text-slate-400">{message}</p>
        <div className="mt-6 flex flex-wrap gap-3">
          <Link
            href="/"
            className="inline-flex items-center gap-2 rounded-xl border border-white/10 px-4 py-2.5 text-sm text-slate-200 hover:border-cyan-300/30"
          >
            Повернутися до огляду
          </Link>
          {retry ? (
            <button
              type="button"
              onClick={retry}
              className="inline-flex items-center gap-2 rounded-xl bg-blue-500 px-4 py-2.5 text-sm font-medium text-white hover:bg-blue-400"
            >
              <RotateCcw className="h-4 w-4" />
              Повторити
            </button>
          ) : null}
        </div>
      </section>
    </main>
  );
}

export function EnergyScreen() {
  const router = useRouter();
  const security = useDashboardSecurity();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [selectedNodeId, setSelectedNodeId] = useState(ENERGY_NODE_ID);
  // #2441: the assistant panel on this page is about the selected meter node
  useAssistantPageContext({ nodeId: selectedNodeId });
  const securityReady = security.mode === "live" && security.state === "ready";
  const canReadTelemetry =
    securityReady && Boolean(security.membership?.permissions.includes("telemetry.read"));
  const organizationId = security.membership?.organizationId ?? null;
  const [density, setDensity] = useState<ChartDensityMode>(() => readStoredChartDensity("energy"));
  const securityScopeId = security.session?.identity.id ?? null;
  const inventory = useCommissionedEnergyMeters(canReadTelemetry, organizationId, securityScopeId);
  const nodes = useMemo(
    () => [
      ENERGY_NODE_ID,
      ...[
        ...new Set(inventory.meters.map((meter) => meter.nodeId).filter((id) => id !== ENERGY_NODE_ID)),
      ].sort(),
    ],
    [inventory.meters],
  );
  const activeNodeId = nodes.includes(selectedNodeId) ? selectedNodeId : ENERGY_NODE_ID;
  const meters = useMemo(
    () => inventory.meters.filter((meter) => meter.nodeId === activeNodeId),
    [inventory.meters, activeNodeId],
  );
  const telemetry = useEnergyTelemetry({
    enabled: canReadTelemetry,
    organizationId,
    securityScopeId,
    densityMode: density,
    commissionedMeters: meters,
    nodeId: activeNodeId,
  });
  // #1989: the built-in meters (W1–W4, SDM120M-1) are listed only while one of them still reports; the registry
  // report shows them silent since November, replaced by commissioned meters. Their history stays available.
  // #1989 review: an advancing clock, so meters leave the list when they cross the cutoff without a reload
  const [mountedAt, setClock] = useState(() => Date.now());
  useEffect(() => {
    const tick = window.setInterval(() => setClock(Date.now()), 60_000);
    return () => window.clearInterval(tick);
  }, []);
  const [showInactiveMeters, setShowInactiveMeters] = useState(false);
  // #1989 review: samples resolve to built-in meters the same way the energy views do (incl. older LE-01MP ids)
  const legacyReporting = useMemo(
    () =>
      telemetry.samples.some(
        (sample) =>
          sample.node_id === activeNodeId &&
          resolveEnergyMeter(sample) !== null &&
          isSeriesReporting(sample, mountedAt),
      ),
    [activeNodeId, mountedAt, telemetry.samples],
  );
  const legacyListed = activeNodeId === ENERGY_NODE_ID && (legacyReporting || showInactiveMeters);
  const consumption = useEnergyConsumption({
    enabled: canReadTelemetry,
    organizationId,
    securityScopeId,
    commissionedMeters: meters,
  });
  const exporter = useEnergyExport({
    enabled: canReadTelemetry,
    organizationId,
    securityScopeId: security.session?.identity.id ?? null,
    viewScopeId: activeNodeId,
  });

  if (security.mode === "demo") {
    return (
      <EnergyModeGate
        title="Енергомоніторинг доступний лише після входу в локальну систему"
        message="Сторінка навмисно не показує демонстраційні значення як реальні покази енерголічильників. Налаштуйте локальний Telemetry Service і NEXT_PUBLIC_NEXOLAB_DATA_MODE=live."
      />
    );
  }

  if (
    security.state === "loading" ||
    security.state === "unauthenticated" ||
    security.state === "forbidden" ||
    security.state === "error"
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

  if (!security.membership?.permissions.includes("telemetry.read")) {
    return (
      <main className="grid min-h-screen place-items-center bg-[#06142a] p-4 text-slate-100">
        <section className="w-full max-w-lg rounded-3xl border border-red-300/15 bg-[#091a31]/95 p-6">
          <div className="flex items-start gap-3">
            <AlertTriangle className="mt-1 h-6 w-6 shrink-0 text-red-300" />
            <div>
              <p className="text-xs tracking-[0.2em] text-red-300 uppercase">Доступ заборонено</p>
              <h1 className="mt-1 text-xl font-semibold text-white">Немає доступу до телеметрії</h1>
            </div>
          </div>
          <p className="mt-5 text-sm leading-6 text-slate-400">
            Ваш доступ в організації не включає перегляд телеметрії (`telemetry.read`). Енергетичні показники
            не завантажувалися.
          </p>
          <div className="mt-6 flex flex-wrap gap-3">
            <Link
              href="/"
              className="inline-flex items-center gap-2 rounded-xl border border-white/10 px-4 py-2.5 text-sm text-slate-200 hover:border-cyan-300/30"
            >
              До огляду
            </Link>
            <LoginReturnLink className="inline-flex items-center gap-2 rounded-xl bg-blue-500 px-4 py-2.5 text-sm font-medium text-white hover:bg-blue-400">
              <LogIn className="h-4 w-4" />
              Змінити користувача
            </LoginReturnLink>
          </div>
        </section>
      </main>
    );
  }

  return (
    <div className="min-h-screen bg-[#06142a] text-slate-100">
      <Sidebar
        security={security}
        open={sidebarOpen}
        activeItem="Енергомоніторинг"
        onClose={() => setSidebarOpen(false)}
        onSelect={() => undefined}
      />
      <div className="platform-content min-h-screen">
        <Topbar
          title="Енергомоніторинг"
          onMenuOpen={() => setSidebarOpen(true)}
          showCreateSession={false}
          securitySession={security.session}
          selectedMembership={security.membership}
          onOrganizationChange={security.selectOrganization}
          onSignOut={() => {
            clearRetainedEnergyHistory();
            void security.signOut().then(() => router.replace("/login"));
          }}
        />
        <main className="relative overflow-hidden p-3 sm:p-4 xl:p-5 2xl:p-6">
          <div className="pointer-events-none absolute -top-40 -right-24 h-[420px] w-[420px] rounded-full bg-blue-500/[0.07] blur-3xl" />
          <div className="pointer-events-none absolute bottom-0 left-1/4 h-[300px] w-[300px] rounded-full bg-cyan-400/[0.035] blur-3xl" />
          <div className="relative mx-auto max-w-[1800px]">
            {inventory.status === "error" ? (
              <p
                role="alert"
                className="mb-4 rounded-xl border border-amber-400/30 p-3 text-sm text-amber-100"
              >
                Не вдалося отримати список підключених лічильників. Перевірте доступ до обладнання та
                з’єднання.
              </p>
            ) : null}
            {nodes.length > 1 ? (
              <div className="mb-4 rounded-xl border border-cyan-400/20 p-3 text-sm text-slate-200">
                <label className="flex flex-wrap items-center gap-3">
                  Вузол моніторингу
                  <select
                    aria-label="Вузол моніторингу"
                    value={activeNodeId}
                    onChange={(event) => setSelectedNodeId(event.target.value)}
                    className="rounded-lg border border-white/15 bg-[#091d39] px-3 py-2 text-white"
                  >
                    {nodes.map((node) => (
                      <option key={node} value={node}>
                        {node}
                      </option>
                    ))}
                  </select>
                </label>
                <p className="mt-2 text-xs text-slate-400">
                  Одночасне порівняння приладів з різних вузлів поки недоступне.
                </p>
                {activeNodeId !== ENERGY_NODE_ID ? (
                  <p className="mt-1 text-xs text-slate-400">
                    Для іншого вузла покази старше 30 секунд позначаються застарілими, доки його частоту
                    опитування не підтверджено.
                  </p>
                ) : null}
              </div>
            ) : null}
            {activeNodeId === ENERGY_NODE_ID && !legacyReporting ? (
              <label className="mb-3 flex items-center gap-2 text-xs text-slate-400">
                <input
                  type="checkbox"
                  checked={showInactiveMeters}
                  onChange={(event) => setShowInactiveMeters(event.target.checked)}
                />
                Показати неактивні лічильники W1–W4 і SDM120M-1 (без даних понад добу; їхня історія доступна)
              </label>
            ) : null}
            <EnergyWorkspace
              // #1989 review: selections initialise once the meter inventory is known
              key={JSON.stringify([
                organizationId,
                securityScopeId,
                activeNodeId,
                legacyListed,
                inventory.status,
              ])}
              telemetry={telemetry}
              consumption={consumption}
              exporter={exporter}
              meters={meters}
              nodeId={activeNodeId}
              includeLegacy={legacyListed}
              density={density}
              onDensityChange={(next) => {
                setDensity(next);
                storeChartDensity("energy", next);
              }}
            />
          </div>
        </main>
      </div>
    </div>
  );
}
