"use client";

import { startVisiblePolling } from "@/lib/visible-polling";
import { formatOperationalTimestamp } from "@/features/display-time/format";
import { useDisplayTimeZone } from "@/hooks/use-display-time-zone";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  Clock3,
  LineChart,
  LoaderCircle,
  RefreshCw,
  Search,
  ShieldAlert,
  WifiOff,
} from "lucide-react";

import { metricLabel, seriesOperatorName, type OperatorNameSources } from "@/features/charts/operator-names";
import { invalidateOverviewAlertsReadModel } from "@/features/overview/use-overview-alerts-read-model";
import {
  createAlertApiClient,
  createAlertIdempotencyKey,
  type AlertListQuery,
} from "@/lib/alerts/api-client";
import { alertHistoryLink } from "@/lib/alerts/history-link";
import { ALERT_SEVERITY_LABELS, ALERT_STATE_LABELS } from "@/lib/alerts/labels";
import {
  alertActorLabel,
  alertLoadFailureText,
  alertReasonText,
  alertTransitionLabel,
  alertValueText,
} from "@/lib/alerts/operator-copy";
import type { AlertInstance, AlertSeverity, AlertState, AlertTransition } from "@/lib/alerts/types";
import { useAssistantPageContext } from "@/features/assistant/context/page-context-store";

const STATE_FILTERS: Array<{ value: "all" | AlertState; label: string }> = [
  { value: "all", label: "Усі" },
  { value: "active", label: "Активні" },
  { value: "acknowledged", label: "Підтверджені" },
  { value: "resolved", label: "Відновлені" },
  { value: "closed", label: "Закриті" },
];

const SEVERITY_FILTERS: Array<{ value: "all" | AlertSeverity; label: string }> = [
  { value: "all", label: "Усі рівні" },
  { value: "critical", label: "Критичні" },
  { value: "alarm", label: "Аварії" },
  { value: "warning", label: "Попередження" },
  { value: "system", label: "Системні" },
  { value: "information", label: "Інформація" },
];

// #1845: one wording for every page
const STATE_LABELS = ALERT_STATE_LABELS;
const SEVERITY_LABELS = ALERT_SEVERITY_LABELS;

function severityClass(severity: AlertSeverity): string {
  if (severity === "critical") return "border-red-300/25 bg-red-400/[0.08] text-red-200";
  if (severity === "alarm") return "border-orange-300/25 bg-orange-400/[0.08] text-orange-200";
  if (severity === "warning") return "border-amber-300/25 bg-amber-400/[0.08] text-amber-200";
  if (severity === "system") return "border-violet-300/25 bg-violet-400/[0.08] text-violet-200";
  return "border-cyan-300/20 bg-cyan-400/[0.07] text-cyan-200";
}

function stateClass(state: AlertState): string {
  if (state === "active") return "border-red-300/20 bg-red-400/[0.06] text-red-200";
  if (state === "acknowledged") return "border-blue-300/20 bg-blue-400/[0.06] text-blue-200";
  if (state === "resolved") return "border-emerald-300/20 bg-emerald-400/[0.06] text-emerald-200";
  return "border-slate-300/15 bg-slate-400/[0.05] text-slate-300";
}

function formatDate(value: string, displayTimeZone: string): string {
  return formatOperationalTimestamp(new Date(value), displayTimeZone, {
    dateStyle: "medium",
    timeStyle: "medium",
  });
}

function durationLabel(alert: AlertInstance, now: number): string {
  const start = new Date(alert.triggered_at).getTime();
  const end = alert.closed_at
    ? new Date(alert.closed_at).getTime()
    : alert.resolved_at
      ? new Date(alert.resolved_at).getTime()
      : now;
  const seconds = Math.max(0, Math.floor((end - start) / 1000));
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const remainder = seconds % 60;
  if (hours > 0) return `${hours} год ${minutes} хв`;
  if (minutes > 0) return `${minutes} хв ${remainder} с`;
  return `${remainder} с`;
}

/** #1852: the operator's sensor and device names of an alert; technical IDs stay in the tooltip. */
function alertSource(alert: AlertInstance, sources: OperatorNameSources | undefined) {
  const named = seriesOperatorName(
    {
      nodeId: alert.node_id,
      equipmentId: alert.equipment_id,
      channelId: alert.channel_id,
      metric: alert.metric,
    },
    sources,
  );
  // the same order as the Overview alarms panel (#2036): device, then sensor
  return { label: `${named.device} · ${named.name}`, technical: named.technical };
}

export function AlertsWorkspace({
  telemetryPoints,
  telemetrySelector,
  nameSources,
}: {
  telemetryPoints?: readonly string[];
  telemetrySelector?: ReactNode;
  /** #1852: user and commissioned names; without them the automatic short names are shown. */
  nameSources?: OperatorNameSources;
}) {
  const displayTimeZone = useDisplayTimeZone();
  const [alerts, setAlerts] = useState<AlertInstance[]>([]);
  const [totalCount, setTotalCount] = useState(0);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  // #2092: the history belongs to one alert; another alert never shows it while its own loads
  const [transitionsFor, setTransitionsFor] = useState<{ alertId: string | null; items: AlertTransition[] }>({
    alertId: null,
    items: [],
  });
  const [stateFilter, setStateFilter] = useState<"all" | AlertState>("all");
  const [severityFilter, setSeverityFilter] = useState<"all" | AlertSeverity>("all");
  // #2441: the filters the alert list shows (data only, never instructions)
  useAssistantPageContext({
    filters: {
      ...(stateFilter !== "all" ? { state: stateFilter } : {}),
      ...(severityFilter !== "all" ? { severity: severityFilter } : {}),
    },
  });
  const [query, setQuery] = useState("");
  // #2092: the typed reason belongs to the alert it was typed for; a poll that changes the selection drops it
  const [reasonDraft, setReasonDraft] = useState<{ alertId: string | null; text: string }>({
    alertId: null,
    text: "",
  });
  const [loading, setLoading] = useState(true);
  const [detailLoading, setDetailLoading] = useState(false);
  const [mutating, setMutating] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const [actionError, setActionError] = useState<Error | null>(null);
  const [lastSuccessfulAt, setLastSuccessfulAt] = useState<number | null>(null);
  const [generation, setGeneration] = useState(0);
  const [now, setNow] = useState(() => Date.now());

  const selected = useMemo(() => alerts.find((item) => item.id === selectedId) ?? null, [alerts, selectedId]);
  const reason = reasonDraft.alertId === selectedId ? reasonDraft.text : "";
  // #2130: the chart of this sensor at the time of the event; recomputed once a minute, not on every clock tick.
  // The clock is the end of the current minute, so an event that ended seconds ago is inside the period.
  const linkMinute = Math.floor(now / 60_000);
  const historyLink = useMemo(
    () => (selected ? alertHistoryLink(selected, (linkMinute + 1) * 60_000, displayTimeZone) : null),
    [displayTimeZone, linkMinute, selected],
  );
  const transitions = transitionsFor.alertId === selectedId ? transitionsFor.items : [];

  const load = useCallback(
    async (signal: AbortSignal, quiet = false) => {
      if (!quiet) setLoading(true);
      try {
        const client = createAlertApiClient();
        const query: AlertListQuery = {
          state: stateFilter === "all" ? undefined : stateFilter,
          severity: severityFilter === "all" ? undefined : severityFilter,
          telemetryPoints,
          limit: 200,
        };
        const page = await client.listAlerts(query, signal);
        setAlerts(page.items);
        setTotalCount(page.count);
        setSelectedId((current) => {
          if (current && page.items.some((item) => item.id === current)) return current;
          return page.items[0]?.id ?? null;
        });
        setError(null);
        setLastSuccessfulAt(Date.now());
      } catch (nextError) {
        if (!signal.aborted) {
          setError(nextError instanceof Error ? nextError : new Error("Не вдалося завантажити тривоги."));
        }
      } finally {
        if (!signal.aborted && !quiet) setLoading(false);
      }
    },
    [severityFilter, stateFilter, telemetryPoints],
  );

  useEffect(() => {
    const controller = new AbortController();
    const initial = window.setTimeout(() => void load(controller.signal), 0);
    // #1804: never overlapping and paused in a hidden tab
    const stopPolling = startVisiblePolling(() => load(controller.signal, true), 5_000);
    return () => {
      controller.abort();
      window.clearTimeout(initial);
      stopPolling();
    };
  }, [generation, load]);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!selectedId) return;
    const controller = new AbortController();
    const initial = window.setTimeout(() => {
      setDetailLoading(true);
      void createAlertApiClient()
        .listTransitions(selectedId, controller.signal)
        .then((page) => {
          if (!controller.signal.aborted) setTransitionsFor({ alertId: selectedId, items: page.items });
        })
        .catch((nextError) => {
          if (!controller.signal.aborted) {
            setActionError(
              nextError instanceof Error ? nextError : new Error("Не вдалося завантажити історію тривоги."),
            );
          }
        })
        .finally(() => {
          if (!controller.signal.aborted) setDetailLoading(false);
        });
    }, 0);
    return () => {
      controller.abort();
      window.clearTimeout(initial);
    };
  }, [selectedId, selected?.lock_version]);

  const visibleAlerts = useMemo(() => {
    const normalized = query.trim().toLocaleLowerCase("uk-UA");
    if (!normalized) return alerts;
    return alerts.filter((alert) =>
      [
        alertSource(alert, nameSources).label,
        metricLabel(alert.metric),
        alert.node_id,
        alert.equipment_id,
        alert.channel_id,
        alert.metric,
        alert.session_id,
      ]
        .filter(Boolean)
        .some((value) => value?.toLocaleLowerCase("uk-UA").includes(normalized)),
    );
  }, [alerts, nameSources, query]);

  const stale = lastSuccessfulAt !== null && now - lastSuccessfulAt > 15_000;

  const refresh = () => {
    setLoading(true);
    setGeneration((value) => value + 1);
  };

  const runAction = async (action: "acknowledge" | "close") => {
    if (!selected) return;
    setMutating(true);
    setActionError(null);
    try {
      const client = createAlertApiClient();
      const response =
        action === "acknowledge"
          ? await client.acknowledge(selected.id, reason, createAlertIdempotencyKey(`ack:${selected.id}`))
          : await client.close(selected.id, reason, createAlertIdempotencyKey(`close:${selected.id}`));
      setAlerts((items) => items.map((item) => (item.id === response.alert.id ? response.alert : item)));
      // #2093 review: the operator may have opened another alert while this action ran; its history stays
      setTransitionsFor((current) =>
        current.alertId === response.alert.id
          ? {
              alertId: current.alertId,
              items: [
                response.transition,
                ...current.items.filter((item) => item.id !== response.transition.id),
              ],
            }
          : current,
      );
      setReasonDraft({ alertId: null, text: "" });
      setLastSuccessfulAt(Date.now());
      invalidateOverviewAlertsReadModel();
    } catch (nextError) {
      setActionError(nextError instanceof Error ? nextError : new Error("Операцію не виконано."));
    } finally {
      setMutating(false);
    }
  };

  const activeOnPage = alerts.filter((item) => item.state === "active").length;
  const acknowledgedOnPage = alerts.filter((item) => item.state === "acknowledged").length;
  const criticalOnPage = alerts.filter(
    (item) => item.severity === "critical" && item.state !== "closed",
  ).length;

  return (
    <div className="space-y-3" data-testid="alerts-workspace">
      {/* #2128: the top bar names the page; the list of alerts starts in the first window */}
      <h1 className="sr-only">Тривоги та події</h1>

      <section className="panel overflow-hidden">
        <div className="flex flex-col gap-2 border-b border-white/[0.055] px-4 py-3 xl:flex-row xl:items-center xl:justify-between">
          {/* on a phone the five states stay on one line and scroll inside their own strip */}
          <div
            className="flex scrollbar-thin gap-1.5 overflow-x-auto text-xs sm:flex-wrap sm:overflow-visible"
            role="group"
            aria-label="Фільтр за станом"
          >
            {STATE_FILTERS.map((item) => (
              <button
                key={item.value}
                aria-pressed={stateFilter === item.value}
                onClick={() => setStateFilter(item.value)}
                className={`min-h-10 shrink-0 rounded-lg border px-3 font-semibold transition ${
                  stateFilter === item.value
                    ? "border-blue-400/40 bg-blue-500/10 text-cyan-200"
                    : "border-white/[0.065] bg-white/[0.02] text-slate-400 hover:text-slate-200"
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>
          {/* `.form-input` is 100 % wide, so each field gets its width from a wrapper; the search stays visible */}
          <div className="flex min-w-0 items-center gap-2 text-sm">
            <div className="w-32 shrink-0 sm:w-44">
              <select
                aria-label="Фільтр рівня"
                value={severityFilter}
                onChange={(event) => setSeverityFilter(event.target.value as "all" | AlertSeverity)}
                className="form-input"
              >
                {SEVERITY_FILTERS.map((item) => (
                  <option key={item.value} value={item.value}>
                    {item.label}
                  </option>
                ))}
              </select>
            </div>
            <label className="relative min-w-0 flex-1 xl:w-64 xl:flex-none">
              <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-500" />
              <input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Обладнання, датчик…"
                aria-label="Пошук тривоги за обладнанням або датчиком"
                className="form-input pl-10"
                data-testid="alerts-search"
              />
            </label>
            <button
              className="icon-button inline-grid shrink-0"
              onClick={refresh}
              aria-label="Оновити тривоги"
            >
              <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
            </button>
          </div>
        </div>
        <p className="px-4 py-2 text-xs text-slate-400" data-testid="alerts-summary">
          Усього <b className="font-semibold text-slate-200">{totalCount}</b> · у переліку: активних{" "}
          <b className="font-semibold text-slate-200">{activeOnPage}</b>, підтверджених{" "}
          <b className="font-semibold text-slate-200">{acknowledgedOnPage}</b>, критичних незакритих{" "}
          <b className="font-semibold text-slate-200">{criticalOnPage}</b>
        </p>
      </section>

      {telemetrySelector}

      <section className="panel overflow-hidden">
        {stale ? (
          <div
            className="flex items-center gap-2 border-b border-amber-300/15 bg-amber-400/[0.045] px-4 py-2.5 text-xs text-amber-200"
            data-testid="alerts-stale-state"
          >
            <WifiOff className="h-4 w-4 shrink-0" />
            Дані не оновлювалися понад 15 секунд. Показано останні отримані тривоги.
          </div>
        ) : null}

        {error ? (
          <div
            className="m-4 rounded-2xl border border-amber-300/15 bg-amber-400/[0.045] p-4"
            data-testid="alerts-error"
          >
            <div className="flex items-start gap-3">
              <AlertTriangle className="mt-0.5 h-5 w-5 text-amber-300" />
              <div>
                <h2 className="text-sm font-semibold text-white">Сервіс тривог недоступний</h2>
                {/* #2158: operator words; the client's own (English) message stays in the tooltip */}
                <p
                  className="mt-1 text-xs leading-5 text-slate-400"
                  title={alertLoadFailureText(error).technical ?? undefined}
                >
                  {alertLoadFailureText(error).text}
                </p>
                <button className="secondary-button mt-3" onClick={refresh}>
                  Повторити
                </button>
              </div>
            </div>
          </div>
        ) : loading ? (
          <div className="grid min-h-60 place-items-center text-slate-400">
            <div className="text-center">
              <LoaderCircle className="mx-auto h-6 w-6 animate-spin text-cyan-300" />
              <p className="mt-3 text-xs">Завантаження тривог…</p>
            </div>
          </div>
        ) : visibleAlerts.length === 0 ? (
          <div className="grid min-h-60 place-items-center px-6 text-center" data-testid="alerts-empty-state">
            <div>
              <CheckCircle2 className="mx-auto h-9 w-9 text-emerald-400" />
              <h2 className="mt-3 text-sm font-semibold text-white">Тривог не знайдено</h2>
              <p className="mt-1 text-xs text-slate-400">За поточними фільтрами тривог немає.</p>
            </div>
          </div>
        ) : (
          <div className="grid min-h-[480px] xl:grid-cols-[minmax(360px,.9fr)_minmax(0,1.45fr)]">
            <div
              className="max-h-[760px] overflow-y-auto border-b border-white/[0.055] xl:border-r xl:border-b-0"
              data-testid="alerts-list"
            >
              {visibleAlerts.map((alert) => {
                const source = alertSource(alert, nameSources);
                return (
                  <button
                    key={alert.id}
                    type="button"
                    data-testid={`alert-row-${alert.id}`}
                    aria-pressed={selectedId === alert.id}
                    onClick={() => {
                      setSelectedId(alert.id);
                      setActionError(null);
                      setReasonDraft({ alertId: null, text: "" });
                    }}
                    className={`block w-full border-b border-white/[0.045] px-4 py-3 text-left text-sm transition ${
                      selectedId === alert.id ? "bg-blue-500/[0.07]" : "hover:bg-white/[0.025]"
                    }`}
                  >
                    <span className="flex flex-wrap items-center gap-1.5">
                      <span
                        className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold ${severityClass(alert.severity)}`}
                      >
                        {SEVERITY_LABELS[alert.severity]}
                      </span>
                      <span
                        className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold ${stateClass(alert.state)}`}
                      >
                        {STATE_LABELS[alert.state]}
                      </span>
                    </span>
                    <span
                      className="mt-1.5 block truncate text-sm font-semibold text-white"
                      title={source.technical}
                    >
                      {source.label}
                    </span>
                    <span className="mt-0.5 block text-sm text-slate-200">{alertReasonText(alert)}</span>
                    <span className="mt-1 flex items-center gap-1.5 text-xs text-slate-400">
                      <Clock3 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      Початок {formatDate(alert.triggered_at, displayTimeZone)} · триває{" "}
                      {durationLabel(alert, now)}
                    </span>
                  </button>
                );
              })}
            </div>

            {selected ? (
              <div className="p-4 sm:p-5" data-testid="alert-detail">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0">
                    <div className="flex flex-wrap gap-1.5">
                      <span
                        className={`rounded-full border px-2.5 py-0.5 text-xs font-semibold ${severityClass(selected.severity)}`}
                      >
                        {SEVERITY_LABELS[selected.severity]}
                      </span>
                      <span
                        className={`rounded-full border px-2.5 py-0.5 text-xs font-semibold ${stateClass(selected.state)}`}
                      >
                        {STATE_LABELS[selected.state]}
                      </span>
                    </div>
                    <h2 className="mt-2 text-lg font-semibold text-white">
                      {alertSource(selected, nameSources).label}
                    </h2>
                    <p className="mt-0.5 text-sm text-slate-200" data-testid="alert-reason">
                      {alertReasonText(selected)}
                    </p>
                    <p className="mt-1 text-xs text-slate-400">
                      Початок {formatDate(selected.triggered_at, displayTimeZone)}
                    </p>
                    {historyLink?.available ? (
                      <Link
                        href={historyLink.href}
                        className="secondary-button mt-3 inline-flex"
                        data-testid="alert-history-link"
                      >
                        <LineChart className="h-4 w-4" aria-hidden="true" />
                        Графік за час події
                        <span className="font-normal text-slate-400">· {historyLink.period}</span>
                      </Link>
                    ) : historyLink ? (
                      <p className="mt-3 text-xs text-slate-400" data-testid="alert-history-unavailable">
                        {historyLink.reason}
                      </p>
                    ) : null}
                  </div>
                  <div className="shrink-0 rounded-xl border border-white/[0.06] bg-white/[0.025] px-3 py-2 sm:text-right">
                    <p className="text-[11px] text-slate-400">Тривалість</p>
                    <p className="text-sm font-semibold text-white" data-testid="alert-duration">
                      {durationLabel(selected, now)}
                    </p>
                  </div>
                </div>

                <dl className="mt-4 grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
                  <DetailMetric
                    label="Значення спрацювання"
                    value={alertValueText(selected.trigger_value, selected.context.unit)}
                  />
                  <DetailMetric
                    label="Поріг спрацювання"
                    value={alertValueText(selected.trigger_threshold, selected.context.unit)}
                  />
                  <DetailMetric
                    label="Поріг зняття"
                    value={alertValueText(selected.clear_threshold, selected.context.unit)}
                  />
                  <DetailMetric
                    label="Найбільше відхилення"
                    value={alertValueText(selected.maximum_deviation, selected.context.unit)}
                  />
                </dl>

                {(selected.state === "active" || selected.state === "resolved") && (
                  <div className="mt-4 rounded-2xl border border-blue-300/10 bg-blue-400/[0.035] p-3 text-sm">
                    <label className="text-xs font-semibold text-slate-300">
                      {selected.state === "active" ? "Причина підтвердження" : "Причина закриття"}
                      <textarea
                        value={reason}
                        onChange={(event) =>
                          setReasonDraft({ alertId: selectedId, text: event.target.value })
                        }
                        placeholder={
                          selected.state === "active"
                            ? "Що перевірено оператором…"
                            : "Чому тривогу можна закрити…"
                        }
                        className="form-input mt-1.5 min-h-20 resize-y"
                      />
                    </label>
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      {selected.state === "active" ? (
                        <button
                          className="primary-button"
                          disabled={mutating || !reason.trim()}
                          onClick={() => void runAction("acknowledge")}
                          data-testid="acknowledge-alert"
                        >
                          {mutating ? (
                            <LoaderCircle className="h-4 w-4 animate-spin" />
                          ) : (
                            <ShieldAlert className="h-4 w-4" />
                          )}
                          Підтвердити тривогу
                        </button>
                      ) : (
                        <button
                          className="primary-button"
                          disabled={mutating || !reason.trim()}
                          onClick={() => void runAction("close")}
                          data-testid="close-alert"
                        >
                          {mutating ? (
                            <LoaderCircle className="h-4 w-4 animate-spin" />
                          ) : (
                            <CheckCircle2 className="h-4 w-4" />
                          )}
                          Закрити тривогу
                        </button>
                      )}
                      <span className="text-xs text-slate-400">
                        Дію буде записано від вашого облікового запису.
                      </span>
                    </div>
                  </div>
                )}

                {actionError ? (
                  <div
                    className="mt-3 flex items-start gap-2 rounded-2xl border border-red-300/15 bg-red-400/[0.045] p-3 text-xs text-red-200"
                    data-testid="alert-action-error"
                  >
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                    {actionError.message}
                  </div>
                ) : null}

                <div className="mt-5">
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-semibold text-white">Історія тривоги</h3>
                    {detailLoading ? <LoaderCircle className="h-4 w-4 animate-spin text-cyan-300" /> : null}
                  </div>
                  <ol className="mt-2 space-y-1.5" data-testid="alert-transitions">
                    {transitions.map((transition) => (
                      <li
                        key={transition.id}
                        className="rounded-xl border border-white/[0.055] bg-white/[0.02] px-3 py-2"
                        title={`${transition.event_type} · ${transition.previous_state ?? "—"} → ${transition.next_state} · ${transition.actor_id} · ${transition.actor_source}`}
                      >
                        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
                          <p className="text-sm font-semibold text-slate-100">
                            {alertTransitionLabel(transition.event_type)}
                          </p>
                          <p className="text-xs text-slate-400">
                            {formatDate(transition.occurred_at, displayTimeZone)} ·{" "}
                            {alertActorLabel(transition)}
                          </p>
                        </div>
                        {transition.reason ? (
                          <p className="mt-1 text-sm text-slate-300">{transition.reason}</p>
                        ) : null}
                      </li>
                    ))}
                  </ol>
                  {!detailLoading && transitions.length === 0 ? (
                    <p className="mt-2 rounded-xl border border-dashed border-white/[0.07] p-3 text-center text-xs text-slate-400">
                      Змін стану ще немає.
                    </p>
                  ) : null}
                </div>

                <details className="group mt-5 rounded-xl border border-white/[0.055]">
                  <summary className="flex min-h-10 cursor-pointer list-none items-center justify-between gap-2 px-3 text-xs text-slate-300 [&::-webkit-details-marker]:hidden">
                    Технічні дані
                    <ChevronDown className="h-4 w-4 transition group-open:rotate-180" aria-hidden="true" />
                  </summary>
                  <div className="grid gap-2 border-t border-white/[0.055] p-3 sm:grid-cols-2">
                    <p
                      className="font-mono text-xs break-all text-slate-300 sm:col-span-2"
                      data-testid="alert-technical-id"
                    >
                      {alertSource(selected, nameSources).technical}
                    </p>
                    <ContextRow label="Вузол" value={selected.node_id} />
                    <ContextRow label="Сесія" value={selected.session_id ?? "Без сесії"} />
                    <ContextRow label="Етап" value={selected.stage_id ?? "Без етапу"} />
                    <ContextRow label="Прив’язка" value={selected.binding_id ?? "Без прив’язки"} />
                    <ContextRow label="Організація" value={selected.organization_id} />
                    <ContextRow label="Версія правила" value={selected.rule_version_id} />
                  </div>
                </details>
              </div>
            ) : (
              <div className="grid min-h-60 place-items-center p-8 text-center">
                <div>
                  <ShieldAlert className="mx-auto h-8 w-8 text-slate-600" />
                  <p className="mt-3 text-xs text-slate-400">
                    Оберіть тривогу, щоб побачити подробиці та історію.
                  </p>
                </div>
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
}

function DetailMetric({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border border-white/[0.06] bg-white/[0.025] px-3 py-2">
      <dt className="text-[11px] text-slate-400">{label}</dt>
      <dd className="mt-0.5 text-base font-semibold text-white tabular-nums">{value}</dd>
    </div>
  );
}

function ContextRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex min-w-0 items-center justify-between gap-4 rounded-lg border border-white/[0.045] bg-slate-950/15 px-3 py-2">
      <span className="text-[11px] text-slate-400">{label}</span>
      <span className="truncate font-mono text-xs text-slate-300" title={value}>
        {value}
      </span>
    </div>
  );
}
