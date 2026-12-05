"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { CalendarDays, ChevronDown, Clock3, LoaderCircle, TriangleAlert } from "lucide-react";

import { valueWithUnit } from "@/features/charts/units";
import {
  formatEnergyConsumptionWindow,
  resolveEnergyConsumptionWindow,
  type EnergyConsumptionCustomRange,
  type EnergyConsumptionPreset,
  type EnergyConsumptionResult,
  type EnergyConsumptionWindow,
} from "@/features/energy/energy-consumption";
import type { EnergyConsumptionTotalEntry } from "@/features/energy/energy-consumption-total";
import type { EnergyConsumptionLoader } from "@/features/energy/use-energy-consumption";
import type { CommissionedEnergyMeter } from "@/features/energy/energy-commissioned-meters";
import type { TelemetrySample } from "@/lib/telemetry/types";

const ENERGY_CONSUMPTION_SETTLE_DELAY_MS = 600;

const PRESETS: Array<{ value: Exclude<EnergyConsumptionPreset, "custom">; label: string }> = [
  { value: "today", label: "Сьогодні" },
  { value: "yesterday", label: "Вчора" },
  { value: "last24h", label: "Останні 24 години" },
  { value: "last7d", label: "Останні 7 днів" },
  { value: "last30d", label: "30 днів" },
  { value: "month", label: "Цей місяць" },
];

type ConsumptionView =
  { status: "loading"; result: null } | { status: "ready"; result: EnergyConsumptionResult };

type ConsumptionLoadState = {
  requestKey: string;
  result: EnergyConsumptionResult;
  /** The client's own message of a failed load; shown in the tooltip only (#2165). */
  technical?: string;
};

function toLocalInputValue(value: Date): string {
  const pad = (part: number) => String(part).padStart(2, "0");
  return `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())}T${pad(value.getHours())}:${pad(value.getMinutes())}`;
}

function defaultCustomRange(now: Date): EnergyConsumptionCustomRange {
  return {
    fromLocal: toLocalInputValue(new Date(now.getTime() - 24 * 60 * 60 * 1000)),
    toLocal: toLocalInputValue(now),
  };
}

/**
 * #2123: one consumption period for every meter on the page, so two «спожито» figures always refer to the same
 * time.
 */
export interface EnergyConsumptionPeriod {
  preset: EnergyConsumptionPreset;
  customRange: EnergyConsumptionCustomRange;
}

export function defaultEnergyConsumptionPeriod(now: Date = new Date()): EnergyConsumptionPeriod {
  return { preset: "last24h", customRange: defaultCustomRange(now) };
}

export function formatConsumption(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return "—";
  return valueWithUnit(
    new Intl.NumberFormat("uk-UA", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value),
    "kWh",
  );
}

/** `short` is the reason in two words for the one-line row; `helper` is the full sentence. */
function statusCopy(view: ConsumptionView): { value: string; helper: string; short: string; tone: string } {
  if (view.status === "loading") {
    return { value: "—", helper: "", short: "", tone: "text-slate-400" };
  }
  const result = view.result;
  if (result.status === "ready") {
    return { value: formatConsumption(result.valueKwh), helper: "", short: "", tone: "text-slate-400" };
  }
  if (result.status === "discontinuity") {
    return {
      value: "—",
      helper: result.message ?? "Виявлено розрив лічильника (скидання або заміна). Значення не вигадується.",
      short: "розрив показів",
      tone: "text-amber-200",
    };
  }
  return {
    value: "—",
    helper: result.message ?? "Недостатньо підтверджених даних для вибраного періоду.",
    short: result.status === "error" ? "помилка" : "мало даних",
    tone: result.status === "error" ? "text-red-200" : "text-slate-400",
  };
}

/** The one period selector of the page: presets and a custom range. */
export function EnergyConsumptionPeriodSelect({
  period,
  onChange,
}: {
  period: EnergyConsumptionPeriod;
  onChange: (period: EnergyConsumptionPeriod) => void;
}) {
  const detailsRef = useRef<HTMLDetailsElement>(null);
  const initialNow = useMemo(() => new Date(), []);
  const [customDraft, setCustomDraft] = useState<EnergyConsumptionCustomRange>(period.customRange);
  const [customOpen, setCustomOpen] = useState(false);
  const [customError, setCustomError] = useState<string | null>(null);
  const periodWindow =
    resolveEnergyConsumptionWindow(
      period.preset,
      initialNow,
      period.preset === "custom" ? period.customRange : undefined,
    ) ?? resolveEnergyConsumptionWindow("last24h", initialNow)!;

  const close = () => {
    setCustomOpen(false);
    setCustomError(null);
    detailsRef.current?.removeAttribute("open");
  };

  const applyCustom = () => {
    if (!resolveEnergyConsumptionWindow("custom", new Date(), customDraft)) {
      setCustomError("Вкажіть коректний початок і кінець: початок має бути раніше завершення.");
      return;
    }
    onChange({ preset: "custom", customRange: customDraft });
    close();
  };

  return (
    <div className="relative z-20 min-w-0 text-xs" data-testid="energy-consumption-period">
      <details ref={detailsRef} className="group">
        <summary className="flex min-h-9 cursor-pointer list-none items-center gap-1.5 rounded-lg border border-cyan-300/20 bg-[#07182f] px-2.5 text-xs text-cyan-100 transition hover:border-cyan-300/40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-300 [&::-webkit-details-marker]:hidden">
          <span className="text-slate-400">Період споживання:</span>
          <span className="max-w-[14rem] truncate">
            {formatEnergyConsumptionWindow(period.preset, periodWindow)}
          </span>
          <ChevronDown className="h-3.5 w-3.5 shrink-0 transition group-open:rotate-180" />
        </summary>
        <div className="absolute top-[calc(100%+6px)] left-0 w-[250px] max-w-[calc(100vw-3rem)] rounded-2xl border border-white/10 bg-[#07182f] p-2 shadow-2xl shadow-black/45">
          {PRESETS.map((option) => (
            <button
              key={option.value}
              type="button"
              onClick={() => {
                onChange({ ...period, preset: option.value });
                close();
              }}
              className={`flex min-h-9 w-full items-center gap-2 rounded-xl px-3 py-2 text-left transition hover:bg-white/[0.05] ${
                period.preset === option.value ? "bg-cyan-400/[0.07] text-cyan-100" : "text-slate-300"
              }`}
            >
              {option.value === "last24h" ? (
                <Clock3 className="h-3.5 w-3.5 text-slate-500" />
              ) : (
                <CalendarDays className="h-3.5 w-3.5 text-slate-500" />
              )}
              {option.label}
            </button>
          ))}
          <div className="my-1 border-t border-white/[0.07]" />
          <button
            type="button"
            onClick={() => {
              setCustomDraft(period.customRange);
              setCustomOpen(true);
              setCustomError(null);
            }}
            className={`flex min-h-9 w-full items-center gap-2 rounded-xl px-3 py-2 text-left transition hover:bg-white/[0.05] ${
              period.preset === "custom" ? "bg-cyan-400/[0.07] text-cyan-100" : "text-slate-300"
            }`}
          >
            <CalendarDays className="h-3.5 w-3.5 text-slate-500" />
            Власний період…
          </button>

          {customOpen ? (
            <div className="mt-2 rounded-xl border border-cyan-300/10 bg-cyan-400/[0.025] p-3">
              <label className="grid gap-1 text-[11px] text-slate-400">
                Від
                <input
                  type="datetime-local"
                  value={customDraft.fromLocal}
                  onChange={(event) =>
                    setCustomDraft((current) => ({ ...current, fromLocal: event.target.value }))
                  }
                  className="min-w-0 rounded-lg border border-white/10 bg-[#06142a] px-2 py-1.5 text-slate-200 outline-none focus:border-cyan-300/35"
                />
              </label>
              <label className="mt-2 grid gap-1 text-[11px] text-slate-400">
                До
                <input
                  type="datetime-local"
                  value={customDraft.toLocal}
                  onChange={(event) =>
                    setCustomDraft((current) => ({ ...current, toLocal: event.target.value }))
                  }
                  className="min-w-0 rounded-lg border border-white/10 bg-[#06142a] px-2 py-1.5 text-slate-200 outline-none focus:border-cyan-300/35"
                />
              </label>
              {customError ? <p className="mt-2 text-[11px] leading-4 text-red-200">{customError}</p> : null}
              <div className="mt-3 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setCustomOpen(false);
                    setCustomError(null);
                  }}
                  className="min-h-9 rounded-lg px-2.5 text-slate-300 hover:bg-white/[0.04]"
                >
                  Скасувати
                </button>
                <button
                  type="button"
                  onClick={applyCustom}
                  className="min-h-9 rounded-lg border border-cyan-300/20 bg-cyan-400/10 px-2.5 font-medium text-cyan-100 hover:bg-cyan-400/15"
                >
                  Застосувати
                </button>
              </div>
            </div>
          ) : null}
        </div>
      </details>
    </div>
  );
}

/**
 * Consumption of one meter for the page period: the difference of two counter readings. A period without enough
 * confirmed readings, or with a counter reset or replacement, shows «—» with its reason, never a number.
 */
export function EnergyConsumptionValue({
  unitId,
  meter,
  currentCumulative,
  loader,
  period,
  onResult,
}: {
  unitId: number;
  meter?: CommissionedEnergyMeter;
  currentCumulative: TelemetrySample | null;
  loader: EnergyConsumptionLoader;
  period: EnergyConsumptionPeriod;
  /**
   * #2165: the figure for the page total with the stretch of time it was computed for; `null` while it is being
   * computed. Must be a stable function.
   */
  onResult?: (entry: EnergyConsumptionTotalEntry | null) => void;
}) {
  const initialNow = useMemo(() => new Date(), []);
  const { preset, customRange } = period;
  const [loadState, setLoadState] = useState<ConsumptionLoadState | null>(null);
  const refreshKey = currentCumulative?.event_id ?? null;

  const periodWindow = useMemo<EnergyConsumptionWindow | null>(() => {
    const referenceNow = refreshKey ? new Date() : initialNow;
    return resolveEnergyConsumptionWindow(
      preset,
      referenceNow,
      preset === "custom" ? customRange : undefined,
    );
  }, [customRange, initialNow, preset, refreshKey]);

  const requestKey = useMemo(() => {
    if (!periodWindow) return `invalid:${meter?.nodeId ?? ""}:${meter?.equipmentId ?? unitId}:${preset}`;
    return [
      unitId,
      meter?.nodeId ?? "",
      meter?.equipmentId ?? "",
      preset,
      periodWindow.from.toISOString(),
      periodWindow.to.toISOString(),
      currentCumulative?.event_id ?? "history",
    ].join(":");
  }, [currentCumulative?.event_id, preset, unitId, meter?.nodeId, meter?.equipmentId, periodWindow]);

  useEffect(() => {
    if (!periodWindow || !loader.enabled) return;

    const controller = new AbortController();
    const timer = globalThis.setTimeout(() => {
      void loader
        .load(meter ?? unitId, periodWindow, currentCumulative, controller.signal)
        .then((result) => {
          if (!controller.signal.aborted) setLoadState({ requestKey, result });
        })
        .catch((error: unknown) => {
          if (controller.signal.aborted) return;
          setLoadState({
            requestKey,
            result: {
              status: "error",
              valueKwh: null,
              startSample: null,
              endSample: null,
              // #2165: operator words; the client's own message is English and technical
              message: "Не вдалося завантажити споживання. Значення не показано.",
            },
            technical: error instanceof Error ? error.message : undefined,
          });
        });
    }, ENERGY_CONSUMPTION_SETTLE_DELAY_MS);

    return () => {
      globalThis.clearTimeout(timer);
      controller.abort();
    };
  }, [currentCumulative, loader, requestKey, unitId, meter, periodWindow]);

  const view = useMemo<ConsumptionView>(() => {
    if (!periodWindow || !loader.enabled) {
      return {
        status: "ready",
        result: {
          status: "error",
          valueKwh: null,
          startSample: null,
          endSample: null,
          message: "Споживання недоступне: немає зв’язку з локальним сервером.",
        },
      };
    }
    if (!loadState || loadState.requestKey !== requestKey) {
      return { status: "loading", result: null };
    }
    return { status: "ready", result: loadState.result };
  }, [loadState, loader.enabled, requestKey, periodWindow]);

  const reported = useMemo<EnergyConsumptionTotalEntry | null>(
    () =>
      view.status === "ready"
        ? {
            result: view.result,
            fromMs: periodWindow ? periodWindow.from.getTime() : Number.NaN,
            toMs: periodWindow ? periodWindow.to.getTime() : Number.NaN,
          }
        : null,
    [periodWindow, view],
  );
  useEffect(() => {
    onResult?.(reported);
  }, [onResult, reported]);

  const copy = statusCopy(view);
  const warning = view.status === "ready" && view.result.status === "discontinuity";
  const technical = loadState?.requestKey === requestKey ? loadState.technical : undefined;
  const tooltip = [copy.helper, technical].filter(Boolean).join(" · ");

  return (
    <div
      className="min-w-0"
      data-testid="energy-consumption-value"
      data-state={view.status === "loading" ? "loading" : view.result.status}
    >
      <p
        className="flex items-center gap-1.5 text-base font-semibold text-white tabular-nums xl:text-sm"
        title={tooltip || undefined}
      >
        {view.status === "loading" ? (
          <>
            <LoaderCircle className="h-4 w-4 shrink-0 animate-spin text-cyan-300" aria-hidden="true" />
            <span className="sr-only">Обчислюємо за показами лічильника…</span>
          </>
        ) : null}
        {warning ? <TriangleAlert className="h-4 w-4 shrink-0 text-amber-300" aria-hidden="true" /> : null}
        {copy.value}
        {/* the one-line row has room for two words; the full reason is in the tooltip and below `xl` */}
        {copy.short ? (
          <span className={`hidden text-xs font-normal xl:inline ${copy.tone}`} aria-hidden="true">
            {copy.short}
          </span>
        ) : null}
      </p>
      {copy.helper ? (
        <p className={`mt-0.5 line-clamp-2 text-[11px] leading-4 xl:sr-only ${copy.tone}`}>{copy.helper}</p>
      ) : null}
    </div>
  );
}
