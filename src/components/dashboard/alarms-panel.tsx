"use client";

import { startVisiblePolling } from "@/lib/visible-polling";
import { formatOperationalTimestamp } from "@/features/display-time/format";
import { useDisplayTimeZone } from "@/hooks/use-display-time-zone";

import Link from "next/link";
import { useEffect } from "react";
import { AlertTriangle, BellRing, CheckCircle2, Info, LoaderCircle, RefreshCw, Timer } from "lucide-react";

import { alarms } from "@/data/dashboard";
import { useOverviewAlertsReadModel } from "@/features/overview/use-overview-alerts-read-model";
import { autoChannelName, autoDeviceName } from "@/features/charts/operator-names";
import { displayUnit } from "@/features/charts/units";
// #2036/#1845: operator wording of the alert state (never the raw API value), shared with the alerts page
import { ALERT_STATE_LABELS } from "@/lib/alerts/labels";
import { alertLoadFailureText } from "@/lib/alerts/operator-copy";
import type { AlertInstance, AlertSeverity } from "@/lib/alerts/types";
import type { TelemetrySample } from "@/lib/telemetry/types";

const severityStyles = {
  critical: {
    border: "border-red-400/20",
    bg: "bg-red-500/[0.055]",
    icon: "text-red-400",
    value: "text-red-400",
    component: BellRing,
  },
  warning: {
    border: "border-amber-300/18",
    bg: "bg-amber-400/[0.045]",
    icon: "text-amber-300",
    value: "text-amber-300",
    component: AlertTriangle,
  },
  info: {
    border: "border-blue-300/15",
    bg: "bg-blue-500/[0.045]",
    icon: "text-cyan-300",
    value: "text-cyan-300",
    component: Info,
  },
} as const;

function visualSeverity(severity: AlertSeverity): keyof typeof severityStyles {
  if (severity === "critical" || severity === "alarm") return "critical";
  if (severity === "warning" || severity === "system") return "warning";
  return "info";
}

function alertTitle(alert: AlertInstance): string {
  if (alert.severity === "critical") return "Критична тривога";
  if (alert.severity === "alarm") return "Аварійне відхилення";
  if (alert.severity === "warning") return "Попередження";
  if (alert.severity === "system") return "Системна тривога";
  return "Інформаційна подія";
}

function alertValue(alert: AlertInstance): string {
  if (alert.trigger_value === null) return "—";
  const unit = typeof alert.context.unit === "string" ? displayUnit(alert.context.unit) : "";
  return `${new Intl.NumberFormat("uk-UA", {
    maximumFractionDigits: 3,
  }).format(alert.trigger_value)}${unit ? ` ${unit}` : ""}`;
}

function alertTime(alert: AlertInstance, displayTimeZone: string): string {
  return formatOperationalTimestamp(new Date(alert.triggered_at), displayTimeZone, {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

export function AlarmsPanel({
  mode = "demo",
  organizationId = null,
  equipmentNames,
  channelNames,
  sensorDeviations = 0,
}: {
  mode?: "demo" | "live";
  organizationId?: string | null;
  samples?: TelemetrySample[];
  /** #2113: how many sensor deviations the page lists above this panel's journal events. */
  sensorDeviations?: number;
  /** #2036: operator names (commissioned registry) instead of technical ids. */
  equipmentNames?: Readonly<Record<string, string>>;
  channelNames?: Readonly<Record<string, string>>;
}) {
  const displayTimeZone = useDisplayTimeZone();
  const alertsModel = useOverviewAlertsReadModel({ enabled: mode === "live", organizationId });
  const liveAlerts = alertsModel.value ?? [];

  useEffect(() => {
    if (mode !== "live") return;
    // #1804: paused in a hidden tab
    return startVisiblePolling(alertsModel.retry, 5_000);
  }, [alertsModel.retry, mode]);

  if (mode === "live") {
    if (alertsModel.status === "loading" && alertsModel.value === null) {
      return (
        <div className="grid min-h-48 place-items-center p-5 text-center">
          <div>
            <LoaderCircle className="mx-auto h-5 w-5 animate-spin text-cyan-300" />
            <p className="mt-3 text-[10px] text-slate-500">Завантаження тривог…</p>
          </div>
        </div>
      );
    }

    if (alertsModel.error && alertsModel.value === null) {
      return (
        <div className="flex min-h-48 flex-col items-center justify-center p-5 text-center">
          <span className="grid h-10 w-10 place-items-center rounded-xl border border-amber-300/15 bg-amber-400/[0.05] text-amber-300">
            <AlertTriangle className="h-4 w-4" />
          </span>
          <p className="mt-3 text-[11px] font-medium text-slate-200">Сервіс тривог недоступний</p>
          {/* #2158: operator words; the client's own (English) message stays in the tooltip */}
          <p
            className="mt-1 max-w-60 text-[9px] leading-5 text-slate-500"
            title={alertLoadFailureText(alertsModel.error).technical ?? undefined}
          >
            {alertLoadFailureText(alertsModel.error).text}
          </p>
          <button className="secondary-button mt-3" onClick={alertsModel.retry}>
            <RefreshCw className="h-3.5 w-3.5" />
            Повторити
          </button>
        </div>
      );
    }

    if (liveAlerts.length === 0) {
      const unverified = Boolean(alertsModel.error) || alertsModel.freshness !== "fresh";
      const EmptyIcon = unverified ? AlertTriangle : CheckCircle2;
      return (
        <div className="p-3 sm:p-4">
          <div
            role="status"
            className={
              unverified
                ? "flex items-center gap-3 rounded-xl border border-amber-300/20 bg-amber-400/[0.045] px-3 py-3"
                : "flex items-center gap-3 rounded-xl border border-emerald-300/10 bg-emerald-400/[0.035] px-3 py-3"
            }
          >
            <span
              className={
                unverified
                  ? "grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-amber-400/[0.08] text-amber-300"
                  : "grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-emerald-400/[0.07] text-emerald-300"
              }
            >
              <EmptyIcon className="h-4 w-4" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <p className="text-xs font-semibold text-slate-100">
                {unverified
                  ? "Стан подій не підтверджено"
                  : sensorDeviations > 0
                    ? "У журналі тривог відкритих подій немає"
                    : "Відкритих подій немає"}
              </p>
              <p className="mt-1 text-xs leading-5 text-slate-400">
                {unverified
                  ? "Не вдалося оновити журнал тривог; останній отриманий список був порожнім."
                  : sensorDeviations > 0
                    ? "Відхилення датчиків показано вище: їх видно одразу, ще до спрацювання правила тривоги."
                    : "У журналі немає активних або підтверджених подій. Відхилення телеметрії показані окремо."}
              </p>
            </div>
          </div>
          {unverified ? (
            <button type="button" className="secondary-button mt-3" onClick={alertsModel.retry}>
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              Повторити
            </button>
          ) : null}
        </div>
      );
    }

    return (
      <div className="space-y-2 p-3 sm:p-4">
        {alertsModel.error ? (
          <div className="rounded-xl border border-amber-300/15 bg-amber-400/[0.045] px-3 py-2 text-[9px] text-amber-200">
            Оновлення не вдалося; показано останні отримані дані.
          </div>
        ) : null}
        {liveAlerts.map((alert) => {
          const style = severityStyles[visualSeverity(alert.severity)];
          const Icon = style.component;
          return (
            <Link
              key={alert.id}
              href="/alerts"
              className={`flex w-full items-start gap-3 rounded-xl border p-3 text-left transition hover:translate-x-0.5 ${style.border} ${style.bg}`}
            >
              <div
                className={`mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-black/10 ${style.icon}`}
              >
                <Icon className="h-4 w-4" strokeWidth={1.8} />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-start justify-between gap-2">
                  <h3 className={`text-xs font-semibold ${style.icon}`}>{alertTitle(alert)}</h3>
                  <span className={`shrink-0 text-xs font-semibold ${style.value}`}>{alertValue(alert)}</span>
                </div>
                <p
                  className="mt-1 truncate text-[11px] text-slate-400"
                  title={`${alert.equipment_id} · ${alert.channel_id} · ${alert.metric}`}
                >
                  {equipmentNames?.[alert.equipment_id] ?? autoDeviceName(alert.equipment_id)} ·{" "}
                  {channelNames?.[`${alert.node_id}/${alert.channel_id}`] ??
                    autoChannelName({ channelId: alert.channel_id, metric: alert.metric })}
                </p>
                <p className="mt-1.5 flex items-center gap-1 text-[11px] text-slate-400">
                  <Timer className="h-3 w-3" />
                  {alertTime(alert, displayTimeZone)} · {ALERT_STATE_LABELS[alert.state] ?? alert.state}
                </p>
              </div>
            </Link>
          );
        })}
      </div>
    );
  }

  return (
    <div className="space-y-2 p-3 sm:p-4">
      {alarms.map((alarm) => {
        const style = severityStyles[alarm.severity];
        const Icon = style.component;
        return (
          <button
            key={`${alarm.title}-${alarm.time}`}
            className={`flex w-full items-start gap-3 rounded-xl border p-3 text-left transition hover:translate-x-0.5 ${style.border} ${style.bg}`}
          >
            <div
              className={`mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-black/10 ${style.icon}`}
            >
              <Icon className="h-4 w-4" strokeWidth={1.8} />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-start justify-between gap-2">
                <h3 className={`text-[10px] font-semibold ${style.icon}`}>{alarm.title}</h3>
                <span className={`shrink-0 text-[9px] font-semibold ${style.value}`}>{alarm.value}</span>
              </div>
              <p className="mt-1 truncate text-[9px] text-slate-500">{alarm.source}</p>
              <p className="mt-1.5 flex items-center gap-1 text-[8px] text-slate-600">
                <Timer className="h-2.5 w-2.5" />
                {alarm.time}
              </p>
            </div>
          </button>
        );
      })}
    </div>
  );
}
