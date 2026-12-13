"use client";

import { historyPeriodOptions } from "@/features/charts/time-ranges";
import { formatRelativeAge } from "@/features/display-time/relative-age";
import { useDisplayTimeZone } from "@/hooks/use-display-time-zone";

import { useCallback, useMemo, useState } from "react";
import {
  AlertTriangle,
  Check,
  Clock3,
  Download,
  Gauge,
  LoaderCircle,
  RotateCcw,
  ShieldAlert,
  WifiOff,
  Zap,
} from "lucide-react";

import {
  defaultEnergyConsumptionPeriod,
  EnergyConsumptionPeriodSelect,
  EnergyConsumptionValue,
  formatConsumption,
  type EnergyConsumptionPeriod,
} from "@/components/energy/energy-consumption-panel";
import {
  energyConsumptionTotal,
  type EnergyConsumptionTotal,
  type EnergyConsumptionTotalEntry,
} from "@/features/energy/energy-consumption-total";
import { EnergyParameterDialog } from "@/components/energy/energy-parameter-dialog";
import { EnergyExportDialog } from "@/components/energy/energy-export-dialog";
import { energyExportScreenPeriod } from "@/features/energy/energy-export-screen-period";
import type { EnergyExportController } from "@/features/energy/use-energy-export";
import { ChartDensityControl } from "@/components/charts/chart-density-control";
import type { ChartDensityMode } from "@/features/charts/density";
import { EnergyHistoryChart } from "@/components/energy/energy-history-chart";
import {
  ENERGY_METERS,
  ENERGY_METRICS,
  energyMeterSupportsMetric,
  energySampleState,
  findEnergySample,
  findEnergySampleForMeter,
  formatCapturedAt,
  formatEnergyValue,
  resolveEnergyMeter,
  type EnergySampleState,
} from "@/features/energy/energy-telemetry";
import {
  energyMeterIdentity,
  type CommissionedEnergyMeter,
} from "@/features/energy/energy-commissioned-meters";
import {
  energyMetricCaption,
  energySeriesForMeters,
  energySeriesSelectionKey,
  normalizeEnergySeriesSelection,
  type EnergySeriesSelection,
} from "@/features/energy/energy-series-selection";
import type { EnergyConsumptionLoader } from "@/features/energy/use-energy-consumption";
import {
  ENERGY_NODE_ID,
  type EnergyHistoryPreset,
  type EnergyTelemetryModel,
} from "@/hooks/use-energy-telemetry";
import { CustomHistoryRangeForm } from "@/components/charts/custom-history-range-form";
import {
  CUSTOM_HISTORY_FIXED_NOTICE,
  CUSTOM_HISTORY_RANGE_LABEL,
  formatCustomHistoryWindow,
} from "@/features/charts/custom-history-range";
import type { TelemetrySample } from "@/lib/telemetry/types";

const HISTORY_RANGES: Array<{ value: EnergyHistoryPreset; label: string }> = historyPeriodOptions([
  "1h",
  "6h",
  "24h",
  "7d",
] as const);

const OPERATOR_ENERGY_METRICS = ENERGY_METRICS.filter((metric) => metric.id !== "electrical.energy.active");
const EMPTY_COMMISSIONED_METERS: readonly CommissionedEnergyMeter[] = [];

const STATE_COPY: Record<EnergySampleState, { label: string; className: string }> = {
  live: {
    label: "Актуально",
    className: "border-emerald-300/20 bg-emerald-400/10 text-emerald-300",
  },
  stale: {
    label: "Застарілі дані",
    className: "border-amber-300/20 bg-amber-400/10 text-amber-200",
  },
  sensor_error: {
    label: "Помилка вимірювання",
    className: "border-red-300/20 bg-red-400/10 text-red-200",
  },
  communication_error: {
    label: "Немає зв’язку",
    className: "border-red-300/20 bg-red-400/10 text-red-200",
  },
  unknown: {
    label: "Невідома якість",
    className: "border-slate-300/15 bg-slate-400/10 text-slate-300",
  },
  empty: {
    label: "Немає даних",
    className: "border-slate-300/10 bg-slate-400/5 text-slate-500",
  },
};

function statusLabel(status: EnergyTelemetryModel["status"]): string {
  switch (status) {
    case "live":
      return "Онлайн";
    case "connecting":
      return "Підключення";
    case "reconnecting":
      return "Відновлення зв’язку";
    case "stale":
      return "Дані застаріли";
    case "offline":
      return "Немає зв’язку";
    case "unauthorized":
      return "Потрібна авторизація";
    case "forbidden":
      return "Доступ заборонено";
    case "configuration_error":
      return "Помилка конфігурації";
    case "error":
      return "Помилка телеметрії";
    case "demo":
      return "Демонстраційні дані вимкнено";
  }
}

function statusTone(status: EnergyTelemetryModel["status"]): string {
  if (status === "live") return "border-emerald-300/20 bg-emerald-400/10 text-emerald-300";
  if (status === "connecting" || status === "reconnecting") {
    return "border-cyan-300/20 bg-cyan-400/10 text-cyan-200";
  }
  if (status === "stale") return "border-amber-300/20 bg-amber-400/10 text-amber-200";
  return "border-red-300/20 bg-red-400/10 text-red-200";
}

function ageCopy(ageMs: number | null): string {
  if (ageMs === null) return "Останній пакет відсутній";
  return `Оновлено ${formatRelativeAge(ageMs)}`;
}

function cadenceAwareEnergySampleState(
  sample: TelemetrySample | null,
  unitId: number,
  cadenceAuthority: EnergyTelemetryModel["cadenceAuthority"],
  busId?: string,
  now = Date.now(),
): EnergySampleState {
  const capturedAt = sample === null ? Number.NaN : Date.parse(sample.captured_at);
  const staleAfterMs =
    Number.isFinite(capturedAt) && cadenceAuthority !== null
      ? busId
        ? cadenceAuthority.maximumSourceGapFor(busId, unitId, capturedAt, now)
        : cadenceAuthority.maximumSourceGapMs(unitId, capturedAt, now)
      : null;
  return energySampleState(sample, now, staleAfterMs ?? undefined);
}

/**
 * #2123: one grid for the column captions and every meter row on a wide screen, so five meters take five lines
 * and the comparison chart starts in the first window. Below `xl` a row is a compact block and each value keeps
 * its own caption.
 */
const METER_ROW_GRID =
  "xl:grid-cols-[minmax(8.5rem,1.2fr)_9rem_minmax(5.5rem,1.5fr)_5rem_8rem_4.75rem_4rem_3.5rem_3.75rem]";

const METER_COLUMNS = [
  "Лічильник",
  "Стан",
  "Час виміру",
  "Потужність",
  "Спожито",
  "Напруга",
  "Струм",
  "cos φ",
] as const;

function legacyConsumptionKey(unitId: number): string {
  return `unit:${unitId}`;
}

/**
 * #2165 (#1927): the consumption of all meters for the page period. A number only when every meter has a confirmed
 * figure for the same stretch of time; otherwise «—» with the reason — a partial or mixed sum is never shown as the
 * total.
 */
const TOTAL_REASONS = {
  incomplete: "Суму не показано: споживання за цей період відоме не для всіх лічильників.",
  different_periods:
    "Суму не показано: споживання лічильників пораховано за різні проміжки часу. Вони зрівняються, коли кожен лічильник передасть новий показ.",
} as const;

function MeterTotalRow({ total }: { total: EnergyConsumptionTotal }) {
  if (total.state === "empty" || total.meters < 2) return null;
  return (
    <div
      data-testid="energy-meter-total"
      data-state={total.state}
      className={`grid min-w-0 grid-cols-2 items-center gap-x-2 rounded-xl border border-white/[0.07] bg-white/[0.025] px-3 py-2 text-sm md:col-span-2 xl:col-span-1 xl:rounded-lg xl:py-0.5 ${METER_ROW_GRID}`}
    >
      <p className="min-w-0 font-semibold text-white xl:col-span-4">
        Разом <span className="font-normal text-slate-400">· лічильників: {total.meters}</span>
      </p>
      <p
        className="flex min-w-0 flex-wrap items-center justify-end gap-x-1.5 font-semibold text-white tabular-nums xl:col-span-5 xl:justify-start"
        title={
          total.state === "incomplete" || total.state === "different_periods"
            ? TOTAL_REASONS[total.state]
            : undefined
        }
      >
        {total.state === "complete" ? (
          formatConsumption(total.totalKwh)
        ) : total.state === "loading" ? (
          <>
            — <span className="text-xs font-normal text-slate-400">рахується</span>
          </>
        ) : total.state === "different_periods" ? (
          <>
            — <span className="text-xs font-normal text-amber-200">різні проміжки часу</span>
          </>
        ) : (
          <>
            —{" "}
            <span className="text-xs font-normal text-amber-200">
              є дані для {total.withFigure} із {total.meters}
            </span>
          </>
        )}
      </p>
    </div>
  );
}

function MeterRow({
  unitId,
  scopedMeter,
  selected,
  lastSelected,
  samples,
  cadenceAuthority,
  consumption,
  period,
  consumptionKey,
  onConsumption,
  onToggle,
  onSelectOnly,
}: {
  unitId: number;
  scopedMeter?: CommissionedEnergyMeter;
  selected: boolean;
  lastSelected: boolean;
  samples: readonly TelemetrySample[];
  cadenceAuthority: EnergyTelemetryModel["cadenceAuthority"];
  consumption: EnergyConsumptionLoader;
  period: EnergyConsumptionPeriod;
  /** #2165: this meter's key in the page total. */
  consumptionKey: string;
  onConsumption: (key: string, entry: EnergyConsumptionTotalEntry | null) => void;
  onToggle: () => void;
  onSelectOnly: () => void;
}) {
  const displayTimeZone = useDisplayTimeZone();
  const reportConsumption = useCallback(
    (entry: EnergyConsumptionTotalEntry | null) => onConsumption(consumptionKey, entry),
    [consumptionKey, onConsumption],
  );
  const meter = scopedMeter ?? ENERGY_METERS.find((item) => item.unitId === unitId)!;
  const accessibleLabel = scopedMeter ? `${meter.label} · ${scopedMeter.busId}` : meter.label;
  const find = (metric: (typeof ENERGY_METRICS)[number]["id"]) =>
    scopedMeter
      ? findEnergySampleForMeter(samples, scopedMeter.nodeId, scopedMeter, metric, [scopedMeter])
      : findEnergySample(samples, unitId, metric);
  const power = find("electrical.power.active");
  const cumulativeEnergy = find("electrical.energy.active");
  const voltage = find("electrical.voltage");
  const current = find("electrical.current");
  const powerFactor = find("electrical.power_factor");
  const descriptionId = `energy-meter-${encodeURIComponent(scopedMeter ? energyMeterIdentity(scopedMeter.nodeId, scopedMeter.equipmentId) : meter.equipmentId)}-selection-note`;
  const state = cadenceAwareEnergySampleState(
    power ?? voltage ?? current ?? powerFactor ?? cumulativeEnergy,
    unitId,
    cadenceAuthority,
    scopedMeter?.busId,
  );
  const stateCopy = STATE_COPY[state];
  const caption = "text-[11px] text-slate-400 xl:sr-only";
  // #1852: a short bus suffix tells two meters at the same address apart; full IDs stay in the tooltip
  const address = `адреса ${meter.unitId}${scopedMeter ? ` · шина …${scopedMeter.busId.slice(-4)}` : ""}`;

  return (
    <article
      data-testid="energy-meter-row"
      data-selected={selected}
      className={`grid min-w-0 grid-cols-2 items-start gap-x-2 gap-y-2 rounded-xl border px-3 py-2.5 text-sm transition xl:items-center xl:rounded-lg xl:py-0.5 ${METER_ROW_GRID} ${
        selected
          ? "border-cyan-300/30 bg-cyan-400/[0.06]"
          : "border-white/[0.065] bg-[#091d39]/80 hover:border-white/15"
      }`}
    >
      <button
        type="button"
        onClick={onToggle}
        disabled={lastSelected}
        aria-describedby={lastSelected ? descriptionId : undefined}
        aria-pressed={selected}
        aria-label={`${selected ? "Виключити" : "Додати"} лічильник ${accessibleLabel} з порівняння`}
        title={
          scopedMeter
            ? `${meter.modelLabel} · ${address} · ${scopedMeter.nodeId} · ${scopedMeter.busId}`
            : `${meter.modelLabel} · ${address}`
        }
        className="flex min-h-10 min-w-0 items-center gap-2 rounded-lg text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-300 disabled:cursor-not-allowed xl:min-h-8"
      >
        <span
          aria-hidden="true"
          className={`grid h-4 w-4 shrink-0 place-items-center rounded border ${
            selected ? "border-cyan-300 bg-cyan-400/20 text-cyan-200" : "border-slate-500 text-transparent"
          }`}
        >
          <Check className="h-3 w-3" />
        </span>
        <div className="min-w-0">
          <h2 className="truncate text-sm font-semibold text-white">{meter.label}</h2>
          {/* in the one-line row the model and address stay in the tooltip, so the name is never cut by them */}
          <p className="text-[11px] leading-4 break-words text-slate-400 xl:hidden">
            <span>{meter.modelLabel}</span> · {address}
          </p>
        </div>
      </button>

      <div className="min-w-0 justify-self-end text-right xl:justify-self-start xl:text-left">
        <span className={`inline-block rounded-full border px-2 py-0.5 text-[11px] ${stateCopy.className}`}>
          {stateCopy.label}
        </span>
      </div>

      <p className="order-last col-span-2 text-[11px] leading-4 break-words text-slate-400 xl:order-none xl:col-span-1">
        <span className="xl:sr-only">Час виміру: </span>
        {formatCapturedAt(power ?? cumulativeEnergy ?? voltage ?? current ?? powerFactor, displayTimeZone)}
      </p>

      <div className="min-w-0">
        <p className={caption}>Потужність</p>
        <p className="text-base font-semibold text-white tabular-nums">{formatEnergyValue(power)}</p>
      </div>

      <div className="min-w-0">
        <p className={caption}>Спожито за період</p>
        <EnergyConsumptionValue
          unitId={unitId}
          meter={scopedMeter}
          currentCumulative={cumulativeEnergy}
          loader={consumption}
          period={period}
          onResult={reportConsumption}
        />
      </div>

      <div className="col-span-2 flex min-w-0 items-end gap-2 xl:contents">
        <dl className="grid min-w-0 flex-1 grid-cols-3 gap-2 xl:contents">
          <div className="min-w-0">
            <dt className={caption}>Напруга</dt>
            <dd className="text-slate-200 tabular-nums">{formatEnergyValue(voltage)}</dd>
          </div>
          <div className="min-w-0">
            <dt className={caption}>Струм</dt>
            <dd className="text-slate-200 tabular-nums">{formatEnergyValue(current)}</dd>
          </div>
          <div className="min-w-0">
            <dt className={caption}>cos φ</dt>
            <dd className="text-slate-200 tabular-nums">{formatEnergyValue(powerFactor)}</dd>
          </div>
        </dl>
        <div className="shrink-0 text-xs xl:justify-self-end">
          <button
            type="button"
            onClick={onSelectOnly}
            aria-label={`Показати лише лічильник ${accessibleLabel}`}
            title="Показати на графіку лише цей лічильник"
            className="min-h-10 rounded-lg border border-cyan-300/20 px-2.5 text-cyan-200 hover:border-cyan-300/40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-300 xl:min-h-7"
          >
            Лише
          </button>
        </div>
      </div>

      {lastSelected ? (
        <p id={descriptionId} className="col-span-full text-[11px] leading-4 text-slate-300">
          Для порівняння потрібен хоча б один лічильник. Додайте інший, щоб виключити цей.
        </p>
      ) : null}
    </article>
  );
}

function HistoryPanel({
  telemetry,
  selectedUnitIds,
  selectedMeterKeys,
  meters,
  includeLegacy,
  selectedPairs,
  visibilityRevision,
  onApplyPairs,
  onExport,
  density,
  onDensityChange,
}: {
  telemetry: EnergyTelemetryModel;
  selectedUnitIds: readonly number[];
  selectedMeterKeys: readonly string[];
  meters: readonly CommissionedEnergyMeter[];
  includeLegacy: boolean;
  selectedPairs: readonly EnergySeriesSelection[];
  visibilityRevision: number;
  onApplyPairs: (pairs: EnergySeriesSelection[]) => void;
  onExport?: () => void;
  density?: ChartDensityMode;
  onDensityChange?: (mode: ChartDensityMode) => void;
}) {
  const [selectorOpen, setSelectorOpen] = useState(false);
  const [customOpen, setCustomOpen] = useState(false);
  const displayTimeZone = useDisplayTimeZone();
  const customSelected = telemetry.historyRange === "custom";
  const rangeButtonClass = (active: boolean) =>
    `min-h-10 rounded-lg border px-2.5 transition xl:min-h-9 ${active ? "border-blue-400/35 bg-blue-500/15 text-blue-200" : "border-white/[0.07] text-slate-400 hover:text-slate-200"}`;
  const visiblePairs = selectedPairs.filter((pair) =>
    pair.meterKey
      ? selectedMeterKeys.includes(pair.meterKey) &&
        meters.some((meter) => energyMeterIdentity(meter.nodeId, meter.equipmentId) === pair.meterKey)
      : selectedUnitIds.includes(pair.unitId),
  );
  const validPairKeys = useMemo(() => {
    const keys = new Set<string>();
    for (const sample of telemetry.historySamples) {
      const meter = resolveEnergyMeter(sample, meters);
      if (meter && sample.quality === "valid" && sample.value !== null && Number.isFinite(sample.value)) {
        keys.add(
          energySeriesSelectionKey({
            unitId: meter.unitId,
            metric: sample.metric as EnergySeriesSelection["metric"],
            ...("nodeId" in meter ? { meterKey: energyMeterIdentity(meter.nodeId, meter.equipmentId) } : {}),
          }),
        );
      }
    }
    return keys;
  }, [telemetry.historySamples, meters]);
  const missingPairs = visiblePairs.filter((pair) => !validPairKeys.has(energySeriesSelectionKey(pair)));
  const hasSelectedHistory = missingPairs.length < visiblePairs.length;
  const pairMeter = (pair: EnergySeriesSelection) =>
    pair.meterKey
      ? meters.find((meter) => energyMeterIdentity(meter.nodeId, meter.equipmentId) === pair.meterKey)
      : ENERGY_METERS.find((meter) => meter.unitId === pair.unitId);
  const pairLabel = (pair: EnergySeriesSelection) =>
    `${pairMeter(pair)?.label ?? "Лічильник недоступний"} · ${ENERGY_METRICS.find((metric) => metric.id === pair.metric)?.label}`;

  return (
    <section className="min-w-0 rounded-2xl border border-white/[0.065] bg-[#091d39]/80 p-3 sm:p-4">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 xl:flex-nowrap">
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-0.5">
          <h2 className="text-base font-semibold text-white">Порівняння лічильників</h2>
          <p className="text-xs text-slate-400">
            {selectedUnitIds.length + selectedMeterKeys.length} вибрано · {visiblePairs.length} серій ·{" "}
            {telemetry.historySamples.length} точок для відображення
          </p>
        </div>
        <div className="flex min-w-0 flex-wrap items-center gap-2 text-xs xl:shrink-0">
          {onExport ? (
            <button
              type="button"
              onClick={onExport}
              className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-cyan-300/25 bg-cyan-400/10 px-3 text-cyan-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-300 xl:min-h-9"
            >
              <Download className="h-4 w-4" />
              Експорт даних
            </button>
          ) : null}
          <button
            type="button"
            onClick={() => setSelectorOpen(true)}
            className="min-h-10 rounded-lg border border-cyan-300/25 bg-cyan-400/10 px-3 text-cyan-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-300 xl:min-h-9"
          >
            + Додати параметр
          </button>
          <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Період історії">
            {HISTORY_RANGES.map((range) => (
              <button
                key={range.value}
                type="button"
                onClick={() => {
                  setCustomOpen(false);
                  telemetry.setHistoryRange(range.value);
                }}
                aria-pressed={telemetry.historyRange === range.value}
                className={rangeButtonClass(telemetry.historyRange === range.value)}
              >
                {range.label}
              </button>
            ))}
            <button
              type="button"
              onClick={() => setCustomOpen(true)}
              aria-pressed={customSelected}
              className={rangeButtonClass(customSelected)}
            >
              {CUSTOM_HISTORY_RANGE_LABEL}
            </button>
          </div>
        </div>
      </div>
      {customOpen ? (
        <CustomHistoryRangeForm
          testId="energy-custom-range-form"
          initialWindow={telemetry.historyWindow}
          onApply={(fromMs, toMs) => {
            telemetry.applyCustomHistoryRange(fromMs, toMs);
            setCustomOpen(false);
          }}
          onCancel={() => setCustomOpen(false)}
        />
      ) : null}
      {customSelected ? (
        <p className="mt-3 text-xs text-slate-400" data-testid="energy-custom-range-notice">
          {telemetry.historyWindow
            ? `${formatCustomHistoryWindow(telemetry.historyWindow, displayTimeZone)} · `
            : null}
          {CUSTOM_HISTORY_FIXED_NOTICE}
        </p>
      ) : null}
      {telemetry.historyStatus === "loading" ? (
        <p role="status" className="mt-2 flex items-center gap-2 text-xs text-slate-400">
          <LoaderCircle className="h-4 w-4 animate-spin text-cyan-300" />
          Завантаження історії…
        </p>
      ) : null}
      {telemetry.historyError ? (
        <div
          role="alert"
          className="mt-4 rounded-xl border border-amber-300/20 bg-amber-400/[0.04] p-3 text-xs text-amber-100"
        >
          <p>{telemetry.historyError.message}</p>
          <button
            type="button"
            onClick={telemetry.retryHistory}
            className="mt-3 min-h-10 rounded-xl border border-amber-300/20 px-3 text-xs"
          >
            Повторити завантаження історії
          </button>
        </div>
      ) : null}
      {visiblePairs.length === 0 ? (
        <p className="mt-5 rounded-xl border border-dashed border-white/10 p-5 text-sm text-slate-400">
          Додайте параметри для порівняння.
        </p>
      ) : null}
      {visiblePairs.length > 0 &&
      !hasSelectedHistory &&
      telemetry.historyStatus !== "loading" &&
      telemetry.historyStatus !== "error" ? (
        <p className="mt-5 rounded-xl border border-dashed border-white/10 p-5 text-sm text-slate-400">
          Збереженої історії для вибраних параметрів немає.
        </p>
      ) : null}
      {hasSelectedHistory && missingPairs.length > 0 && telemetry.historyStatus !== "loading" ? (
        <p className="mt-3 text-xs text-slate-400">
          Немає валідних вимірювань: {missingPairs.map(pairLabel).join(", ")}.
        </p>
      ) : null}
      {visiblePairs.length > 0 ? (
        <div className={`mt-2 ${hasSelectedHistory ? "" : "hidden"}`}>
          <EnergyHistoryChart
            telemetry={telemetry}
            selectedUnitIds={selectedUnitIds}
            selectedMeterKeys={selectedMeterKeys}
            meters={meters}
            selectedPairs={selectedPairs}
            visibilityRevision={visibilityRevision}
            compact
          />
        </div>
      ) : null}
      {/* #2123: the legend already names the plotted series, so the removable parameter list sits under the plot */}
      <div
        className="mt-3 flex flex-wrap items-center gap-1.5 text-xs"
        aria-label="Вибрані параметри графіка"
      >
        {visiblePairs.length > 0 ? <span className="text-slate-400">Параметри на графіку:</span> : null}
        {visiblePairs.map((pair) => {
          const meter = pairMeter(pair)!;
          return (
            <button
              key={energySeriesSelectionKey(pair)}
              type="button"
              aria-label={`Прибрати ${pairLabel(pair)}`}
              onClick={() =>
                onApplyPairs(
                  selectedPairs.filter(
                    (item) => energySeriesSelectionKey(item) !== energySeriesSelectionKey(pair),
                  ),
                )
              }
              className="min-h-9 max-w-full rounded-lg border border-white/10 px-2.5 text-slate-300 hover:border-white/25 focus-visible:outline-2 focus-visible:outline-cyan-300"
            >
              {meter.label} · {energyMetricCaption(pair.metric)} <span aria-hidden="true">×</span>
            </button>
          );
        })}
      </div>
      {/* #2123: the detail setting is secondary, so it sits under the plot */}
      {hasSelectedHistory && density !== undefined && onDensityChange && telemetry.densityResolution ? (
        <div className="mt-3">
          <ChartDensityControl
            mode={density}
            resolution={telemetry.densityResolution}
            onChange={onDensityChange}
            displayedPoints={null}
            availableMeasurements={null}
          />
        </div>
      ) : null}
      {selectorOpen ? (
        <EnergyParameterDialog
          selected={selectedPairs}
          meters={meters}
          includeLegacy={includeLegacy}
          onApply={onApplyPairs}
          onClose={() => setSelectorOpen(false)}
        />
      ) : null}
    </section>
  );
}

export function EnergyWorkspace({
  telemetry,
  consumption,
  exporter,
  density,
  onDensityChange,
  meters = EMPTY_COMMISSIONED_METERS,
  includeLegacy = true,
  nodeId = ENERGY_NODE_ID,
}: {
  telemetry: EnergyTelemetryModel;
  consumption: EnergyConsumptionLoader;
  exporter?: EnergyExportController;
  /** Chart detail (#1620); rendered only when both props and the resolved budget exist. */
  density?: ChartDensityMode;
  onDensityChange?: (mode: ChartDensityMode) => void;
  meters?: readonly CommissionedEnergyMeter[];
  includeLegacy?: boolean;
  nodeId?: string;
}) {
  const legacyMeters = includeLegacy ? ENERGY_METERS : [];
  const [exportOpen, setExportOpen] = useState(false);
  const [consumptionPeriod, setConsumptionPeriod] = useState<EnergyConsumptionPeriod>(() =>
    defaultEnergyConsumptionPeriod(),
  );
  // #2165: each row reports its figure for the page period; the total row adds them
  const [consumptionResults, setConsumptionResults] = useState<
    Readonly<Record<string, EnergyConsumptionTotalEntry | null>>
  >({});
  const reportConsumption = useCallback((key: string, entry: EnergyConsumptionTotalEntry | null) => {
    setConsumptionResults((current) =>
      key in current && current[key] === entry ? current : { ...current, [key]: entry },
    );
  }, []);
  const openExport = exporter
    ? () => {
        setExportOpen(true);
        void exporter.refreshCatalog();
        if (exporter.job) void exporter.refreshJob();
      }
    : undefined;
  const [selectedUnitIds, setSelectedUnitIds] = useState<number[]>(legacyMeters.map((meter) => meter.unitId));
  const [selectedScopedKeys, setSelectedScopedKeys] = useState<string[]>(() =>
    includeLegacy ? [] : meters.map((meter) => energyMeterIdentity(meter.nodeId, meter.equipmentId)),
  );
  const validMeterKeys = new Set(meters.map((meter) => energyMeterIdentity(meter.nodeId, meter.equipmentId)));
  const selectedMeterKeys = selectedScopedKeys.filter((key) => validMeterKeys.has(key));
  const visibleUnitIds =
    selectedUnitIds.length === 0 && selectedMeterKeys.length === 0 && legacyMeters.length > 0
      ? [legacyMeters[0].unitId]
      : selectedUnitIds;

  const [selectedPairs, setSelectedPairs] = useState<EnergySeriesSelection[]>(() =>
    normalizeEnergySeriesSelection(
      [
        ...energySeriesForMeters(
          legacyMeters.map((meter) => meter.unitId),
          telemetry.selectedMetrics,
        ),
        ...(includeLegacy
          ? []
          : meters.flatMap((meter) =>
              telemetry.selectedMetrics.map((metric) => ({
                unitId: meter.unitId,
                meterKey: energyMeterIdentity(meter.nodeId, meter.equipmentId),
                metric,
              })),
            )),
      ],
      meters,
    ),
  );
  const applyPairs = (pairs: EnergySeriesSelection[]) => {
    const next = normalizeEnergySeriesSelection(pairs, meters);
    const previousKeys = new Set(selectedPairs.map(energySeriesSelectionKey));
    setSelectedPairs(next);
    setVisibilityRevision((current) => current + 1);
    telemetry.setSelectedMetrics([...new Set(next.map((pair) => pair.metric))]);
    if (next.length > 0)
      setSelectedUnitIds((current) =>
        legacyMeters
          .filter(
            (meter) =>
              current.includes(meter.unitId) ||
              next.some(
                (pair) =>
                  !pair.meterKey &&
                  pair.unitId === meter.unitId &&
                  !previousKeys.has(energySeriesSelectionKey(pair)),
              ),
          )
          .map((meter) => meter.unitId),
      );
    setSelectedScopedKeys((current) => [
      ...new Set([
        ...current.filter((key) => validMeterKeys.has(key)),
        ...next
          .filter((pair) => pair.meterKey && !previousKeys.has(energySeriesSelectionKey(pair)))
          .map((pair) => pair.meterKey!),
      ]),
    ]);
  };
  const ensureMeterPairs = (unitId: number) =>
    setSelectedPairs((current) =>
      current.some((pair) => !pair.meterKey && pair.unitId === unitId)
        ? current
        : normalizeEnergySeriesSelection(
            [...current, ...energySeriesForMeters([unitId], telemetry.selectedMetrics)],
            meters,
          ),
    );

  const ensureScopedPairs = (meter: CommissionedEnergyMeter) => {
    const meterKey = energyMeterIdentity(meter.nodeId, meter.equipmentId);
    setSelectedPairs((current) =>
      current.some((pair) => pair.meterKey === meterKey)
        ? current
        : normalizeEnergySeriesSelection(
            [
              ...current,
              ...telemetry.selectedMetrics.map((metric) => ({ unitId: meter.unitId, meterKey, metric })),
            ],
            meters,
          ),
    );
  };

  const [visibilityRevision, setVisibilityRevision] = useState(0);

  const toggleMeter = (unitId: number) => {
    if (!visibleUnitIds.includes(unitId)) ensureMeterPairs(unitId);
    setSelectedUnitIds((current) => {
      const selectedCurrent =
        current.length === 0 && selectedMeterKeys.length === 0 ? visibleUnitIds : current;
      if (selectedCurrent.includes(unitId)) {
        return selectedCurrent.length === 1 && selectedMeterKeys.length === 0
          ? selectedCurrent
          : selectedCurrent.filter((item) => item !== unitId);
      }
      const selected = new Set([...selectedCurrent, unitId]);
      return legacyMeters.filter((meter) => selected.has(meter.unitId)).map((meter) => meter.unitId);
    });
  };

  const toggleScopedMeter = (meter: CommissionedEnergyMeter) => {
    const key = energyMeterIdentity(meter.nodeId, meter.equipmentId);
    if (!selectedMeterKeys.includes(key)) ensureScopedPairs(meter);
    setSelectedScopedKeys((current) =>
      selectedMeterKeys.includes(key)
        ? selectedMeterKeys.length === 1 && visibleUnitIds.length === 0
          ? current
          : current.filter((item) => item !== key)
        : [...current.filter((item) => validMeterKeys.has(item)), key],
    );
  };

  return (
    <div className="space-y-3">
      {/* the top bar already names the page */}
      <h1 className="sr-only">Енергомоніторинг</h1>
      <section
        className="rounded-2xl border border-white/[0.065] bg-[#091d39]/45 p-2 sm:p-3"
        aria-label="Лічильники електроенергії"
      >
        <header className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-1 pb-2 xl:flex-nowrap">
          <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
            <p className="text-sm font-semibold text-white">
              Лічильники{" "}
              <span className="font-normal text-slate-400">
                · на графіку {visibleUnitIds.length + selectedMeterKeys.length} з{" "}
                {legacyMeters.length + meters.length}
              </span>
            </p>
            <span className={`rounded-full border px-2.5 py-0.5 text-xs ${statusTone(telemetry.status)}`}>
              {statusLabel(telemetry.status)}
            </span>
            <span className="inline-flex items-center gap-1.5 text-xs text-slate-400">
              <Clock3 className="h-3.5 w-3.5" aria-hidden="true" />
              {ageCopy(telemetry.ageMs)}
            </span>
          </div>

          <div className="flex min-w-0 flex-wrap items-center gap-2 text-xs xl:shrink-0">
            <EnergyConsumptionPeriodSelect period={consumptionPeriod} onChange={setConsumptionPeriod} />
            {openExport ? (
              <button
                type="button"
                onClick={openExport}
                className="inline-flex min-h-9 items-center gap-2 rounded-lg border border-blue-400/30 bg-blue-500 px-3 font-medium text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-300"
              >
                <Download className="h-4 w-4" aria-hidden="true" />
                Експорт даних
                {exporter?.job && ["queued", "running"].includes(exporter.job.status) ? (
                  <span className="text-blue-100">· готується</span>
                ) : exporter?.job?.status === "ready" ? (
                  <span className="text-blue-100">· файл готовий</span>
                ) : null}
              </button>
            ) : null}
            <button
              type="button"
              onClick={telemetry.retry}
              aria-label="Повторно підключити енерготелеметрію"
              title="Повторно підключити"
              className="grid h-9 w-9 place-items-center rounded-lg border border-white/[0.08] text-slate-400 transition hover:border-cyan-300/25 hover:text-cyan-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-300"
            >
              <RotateCcw className="h-4 w-4" />
            </button>
          </div>
        </header>
        <div
          aria-hidden="true"
          className={`hidden gap-x-2 border border-transparent px-3 pb-1 text-[11px] text-slate-400 xl:grid ${METER_ROW_GRID}`}
        >
          {METER_COLUMNS.map((column) => (
            <span key={column}>{column}</span>
          ))}
        </div>
        <div className="grid gap-2 md:grid-cols-2 xl:grid-cols-1 xl:gap-1">
          {legacyMeters.map((meter) => (
            <MeterRow
              key={meter.unitId}
              unitId={meter.unitId}
              selected={visibleUnitIds.includes(meter.unitId)}
              lastSelected={
                visibleUnitIds.length === 1 &&
                selectedMeterKeys.length === 0 &&
                visibleUnitIds[0] === meter.unitId
              }
              samples={telemetry.samples}
              cadenceAuthority={telemetry.cadenceAuthority}
              consumption={consumption}
              period={consumptionPeriod}
              consumptionKey={legacyConsumptionKey(meter.unitId)}
              onConsumption={reportConsumption}
              onToggle={() => toggleMeter(meter.unitId)}
              onSelectOnly={() => {
                ensureMeterPairs(meter.unitId);
                setSelectedUnitIds([meter.unitId]);
                setSelectedScopedKeys([]);
                setVisibilityRevision((current) => current + 1);
              }}
            />
          ))}
          {meters.map((meter) => {
            const key = energyMeterIdentity(meter.nodeId, meter.equipmentId);
            return (
              <MeterRow
                key={key}
                unitId={meter.unitId}
                scopedMeter={meter}
                selected={selectedMeterKeys.includes(key)}
                lastSelected={
                  visibleUnitIds.length === 0 &&
                  selectedMeterKeys.length === 1 &&
                  selectedMeterKeys[0] === key
                }
                samples={telemetry.samples}
                cadenceAuthority={telemetry.cadenceAuthority}
                consumption={consumption}
                period={consumptionPeriod}
                consumptionKey={key}
                onConsumption={reportConsumption}
                onToggle={() => toggleScopedMeter(meter)}
                onSelectOnly={() => {
                  ensureScopedPairs(meter);
                  setSelectedUnitIds([]);
                  setSelectedScopedKeys([key]);
                  setVisibilityRevision((current) => current + 1);
                }}
              />
            );
          })}
          <MeterTotalRow
            total={energyConsumptionTotal(
              [
                ...legacyMeters.map((meter) => legacyConsumptionKey(meter.unitId)),
                ...meters.map((meter) => energyMeterIdentity(meter.nodeId, meter.equipmentId)),
              ].map((key) => consumptionResults[key] ?? null),
            )}
          />
        </div>
      </section>

      {telemetry.samples.length === 0 ? (
        <section className="rounded-2xl border border-dashed border-white/[0.09] bg-[#091d39]/45 p-5 text-center">
          {telemetry.status === "connecting" || telemetry.status === "reconnecting" ? (
            <LoaderCircle className="mx-auto h-7 w-7 animate-spin text-cyan-300" />
          ) : telemetry.status === "offline" ? (
            <WifiOff className="mx-auto h-7 w-7 text-amber-300" />
          ) : (
            <Gauge className="mx-auto h-7 w-7 text-slate-600" />
          )}
          <h2 className="mt-3 text-sm font-semibold text-white">Дані лічильників ще не отримані</h2>
          <p className="mx-auto mt-2 max-w-xl text-xs leading-5 text-slate-400">
            Перевірте живлення лічильників і зв’язок вузла збору даних із сервером. Демонстраційні значення
            замість показів не показуються.
          </p>
        </section>
      ) : null}

      <HistoryPanel
        telemetry={telemetry}
        selectedUnitIds={visibleUnitIds}
        selectedMeterKeys={selectedMeterKeys}
        meters={meters}
        includeLegacy={includeLegacy}
        visibilityRevision={visibilityRevision}
        selectedPairs={selectedPairs}
        onApplyPairs={applyPairs}
        density={density}
        onDensityChange={onDensityChange}
      />

      <section className="grid gap-3 xl:grid-cols-[1fr_360px]">
        <div className="overflow-hidden rounded-2xl border border-white/[0.065] bg-[#091d39]/80">
          <div className="border-b border-white/[0.055] px-4 py-3">
            <h2 className="text-base font-semibold text-white">Усі показники лічильників</h2>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-left text-xs">
              <thead className="border-b border-white/[0.055] text-slate-400">
                <tr>
                  <th className="px-4 py-3 font-medium">Показник</th>
                  {[...legacyMeters, ...meters].map((meter) => (
                    <th
                      key={
                        "nodeId" in meter
                          ? energyMeterIdentity(meter.nodeId, meter.equipmentId)
                          : meter.equipmentId
                      }
                      className="px-4 py-3 font-medium"
                    >
                      {meter.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {OPERATOR_ENERGY_METRICS.map((metric) => (
                  <tr key={metric.id} className="border-b border-white/[0.04] last:border-0">
                    <th className="px-4 py-3 font-medium text-slate-300">{metric.label}</th>
                    {[...legacyMeters, ...meters].map((meter) => {
                      const key =
                        "nodeId" in meter
                          ? energyMeterIdentity(meter.nodeId, meter.equipmentId)
                          : meter.equipmentId;
                      if (!energyMeterSupportsMetric(meter, metric.id)) {
                        return (
                          <td key={key} className="px-4 py-3">
                            <p className="font-medium text-slate-500">—</p>
                            <p className="mt-1 text-[11px] text-slate-400">Не підтримується</p>
                          </td>
                        );
                      }
                      const sample =
                        "nodeId" in meter
                          ? findEnergySampleForMeter(
                              telemetry.samples,
                              meter.nodeId,
                              meter,
                              metric.id,
                              meters,
                            )
                          : findEnergySample(telemetry.samples, meter.unitId, metric.id);
                      const sampleState = cadenceAwareEnergySampleState(
                        sample,
                        meter.unitId,
                        telemetry.cadenceAuthority,
                        "busId" in meter ? meter.busId : undefined,
                      );
                      return (
                        <td key={key} className="px-4 py-3">
                          <p className="font-medium text-slate-100">{formatEnergyValue(sample)}</p>
                          <p className="mt-1 text-[11px] text-slate-400">{STATE_COPY[sampleState].label}</p>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <aside className="rounded-2xl border border-emerald-300/15 bg-emerald-400/[0.035] p-5">
          <div className="flex items-start gap-3">
            <div className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-emerald-300/15 bg-emerald-400/10">
              <ShieldAlert className="h-5 w-5 text-emerald-300" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-white">Споживання з підтвердженого лічильника</h2>
            </div>
          </div>
          <p className="mt-3 text-xs leading-5 text-slate-300">
            Споживання за період — це різниця двох показів лічильника на початку й наприкінці періоду, а не
            розрахунок з потужності. Накопичений показ лічильника не змінюється.
          </p>
          <div className="mt-3 rounded-xl border border-amber-300/10 bg-amber-400/[0.03] p-3 text-xs leading-5 text-amber-100/80">
            Якщо показ лічильника зменшився або на межах періоду немає свіжих показів, споживання показано як
            недоступне, а не вигадане.
          </div>
        </aside>
      </section>

      {telemetry.error ? (
        <section className="flex items-start gap-3 rounded-2xl border border-red-300/15 bg-red-400/[0.035] p-4">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-red-300" />
          <div>
            <p className="text-sm font-medium text-red-100">Немає зв’язку з даними лічильників</p>
            {/* #2158: operator words first; the client's own message is English and technical */}
            <p className="mt-1 text-xs leading-5 text-red-100/80">
              Нові покази не надходять. Останні отримані значення залишаються на екрані й не вважаються
              актуальними.
            </p>
            <details
              className="mt-1 text-[11px] leading-4 text-red-100/70"
              data-testid="energy-error-technical"
            >
              <summary className="cursor-pointer">Технічні дані</summary>
              <p className="mt-0.5 break-words">{telemetry.error.message}</p>
            </details>
          </div>
        </section>
      ) : null}

      <footer className="flex items-center gap-2 px-1 text-[11px] text-slate-500">
        <Zap className="h-3.5 w-3.5" />
        Лише перегляд: NEXOLAB не змінює налаштувань лічильників і працює без інтернету
      </footer>
      {exportOpen && exporter ? (
        <EnergyExportDialog
          model={exporter}
          nodeId={nodeId}
          screenPeriod={energyExportScreenPeriod(telemetry.historyRange, telemetry.historyWindow)}
          defaults={selectedPairs.filter((pair) =>
            pair.meterKey ? selectedMeterKeys.includes(pair.meterKey) : visibleUnitIds.includes(pair.unitId),
          )}
          onClose={() => setExportOpen(false)}
        />
      ) : null}
    </div>
  );
}
