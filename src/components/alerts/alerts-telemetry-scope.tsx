"use client";

import { useMemo, useState } from "react";
import { AlertTriangle, ChevronDown, RefreshCw, SlidersHorizontal } from "lucide-react";

import { SecurityGate } from "@/components/dashboard/security-gate";
import { TelemetryPointSelector } from "@/components/telemetry-selection/telemetry-point-selector";
import {
  buildAlertTelemetrySelectionModel,
  commitAlertTelemetryScope,
} from "@/lib/alerts/telemetry-selection";
import { useOperatorNameSources } from "@/features/charts/use-operator-names";
import { useDashboardSecurity } from "@/hooks/use-dashboard-security";
import { useLiveDashboardInventory } from "@/hooks/use-live-dashboard-inventory";

import { AlertsWorkspace } from "./alerts-workspace";

export function AlertsTelemetryScope() {
  const security = useDashboardSecurity();
  const securityReady = security.mode === "demo" || security.state === "ready";
  const organizationId = security.mode === "live" ? (security.membership?.organizationId ?? null) : null;
  const inventory = useLiveDashboardInventory({
    enabled: securityReady,
    organizationId,
  });
  const model = useMemo(() => buildAlertTelemetrySelectionModel(inventory.items), [inventory.items]);
  // #1852: the same operator names as the live terminal and Overview
  const nameSources = useOperatorNameSources(organizationId, security.mode === "live" && securityReady);
  const [telemetryPoints, setTelemetryPoints] = useState<string[] | undefined>(undefined);
  const [committedSelection, setCommittedSelection] = useState<string[] | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const selectorValue = telemetryPoints === undefined ? model.allPointKeys : (committedSelection ?? []);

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

  // #2128: the list of alerts comes first; the sensor filter is one line until the operator opens it
  const selector = (
    <details className="panel group" data-testid="alerts-sensor-filter">
      <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 px-4 py-2 text-sm text-slate-200 [&::-webkit-details-marker]:hidden">
        <span className="flex min-w-0 items-center gap-2">
          <SlidersHorizontal className="h-4 w-4 shrink-0 text-cyan-300" aria-hidden="true" />
          Фільтр за датчиками
          <span className="text-xs text-slate-400">
            · {telemetryPoints === undefined ? "усі датчики" : `обрано датчиків: ${telemetryPoints.length}`}
          </span>
        </span>
        <ChevronDown className="h-4 w-4 shrink-0 transition group-open:rotate-180" aria-hidden="true" />
      </summary>
      <section className="border-t border-white/[0.055] p-4" data-testid="alerts-telemetry-scope">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <h2 className="text-sm font-semibold text-white">Тривоги яких датчиків показувати</h2>
            <p className="mt-1 max-w-3xl text-xs leading-5 text-slate-400">
              Показує тривоги лише вибраних датчиків. Правила тривог і опитування приладів не змінюються.
            </p>
          </div>
          <button type="button" className="secondary-button" onClick={inventory.retry}>
            <RefreshCw className={`h-4 w-4 ${inventory.status === "loading" ? "animate-spin" : ""}`} />
            Оновити список датчиків
          </button>
        </div>

        {notice ? (
          <p
            className="mt-3 rounded-xl border border-cyan-300/10 bg-cyan-400/[0.05] px-3 py-2 text-xs text-cyan-100"
            role="status"
          >
            {notice}
          </p>
        ) : null}

        {inventory.status === "loading" || inventory.status === "idle" ? (
          <div className="mt-4 grid min-h-28 place-items-center rounded-2xl border border-white/[0.06] bg-white/[0.02] text-xs text-slate-400">
            <span className="inline-flex items-center gap-2">
              <RefreshCw className="h-4 w-4 animate-spin text-cyan-300" />
              Завантаження списку датчиків…
            </span>
          </div>
        ) : null}

        {inventory.status === "error" ? (
          <div
            className="mt-4 flex items-start gap-2 rounded-2xl border border-amber-300/15 bg-amber-400/[0.05] p-4 text-xs text-amber-100"
            role="alert"
          >
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <div>
              <p className="font-semibold">Список датчиків недоступний.</p>
              <p className="mt-1 text-amber-100/70">
                {inventory.error?.message ?? "Вибір датчиків тимчасово недоступний."} Перелік тривог показує
                попередній вибір датчиків.
              </p>
            </div>
          </div>
        ) : null}

        {inventory.status === "ready" && model.hierarchy.leafCount === 0 ? (
          <div className="mt-4 rounded-2xl border border-dashed border-white/[0.08] p-4 text-center text-xs text-slate-400">
            Немає доступних датчиків. Перелік тривог показує попередній вибір.
          </div>
        ) : null}

        {inventory.status === "ready" && model.hierarchy.leafCount > 0 ? (
          <div className="mt-4">
            <TelemetryPointSelector
              hierarchy={model.hierarchy}
              value={selectorValue}
              title="Датчики"
              onConfirm={(selected) => {
                const result = commitAlertTelemetryScope(model.hierarchy, selected);
                if (!result.ok) {
                  setNotice(result.message);
                  return;
                }
                setTelemetryPoints(result.telemetryPoints);
                setCommittedSelection(result.selectedKeys);
                setNotice(
                  result.telemetryPoints === undefined
                    ? "Показано тривоги всіх датчиків."
                    : `Показано тривоги вибраних датчиків: ${result.telemetryPoints.length}.`,
                );
              }}
              onCancel={() => setNotice("Зміни вибору скасовано.")}
            />
          </div>
        ) : null}
      </section>
    </details>
  );

  return (
    <AlertsWorkspace
      telemetryPoints={telemetryPoints}
      telemetrySelector={selector}
      nameSources={nameSources}
    />
  );
}
