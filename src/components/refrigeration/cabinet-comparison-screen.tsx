"use client";

import { ArrowLeft, Check, LineChart } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";

import { Sidebar } from "@/components/dashboard/sidebar";
import {
  LiveTelemetryExplorer,
  baseHistoryRange,
  canonicalRangeFromParams,
} from "@/components/live/live-telemetry-explorer";
import type { RefrigerationEquipment } from "@/data/refrigeration";
import { readStoredChartDensity, storeChartDensity, type ChartDensityMode } from "@/features/charts/density";
import { LIVE_SELECTION_LIMIT } from "@/features/live/live-telemetry";
import {
  COMPARED_CABINET_PARAM,
  COMPARISON_METRICS,
  COMPARISON_METRIC_LABELS,
  COMPARISON_METRIC_TITLES,
  MAX_COMPARED_CABINETS,
  cabinetComparisonSeries,
  cabinetDeviceSeries,
  parseComparedCabinetIds,
  toggleComparedCabinet,
  type ComparedCabinet,
  type ComparedDevice,
  type ComparisonMetric,
} from "@/features/refrigeration/cabinet-comparison";
import { EMBRACO_METRICS } from "@/features/refrigeration/controller-monitoring";
import { ENERGY_POWER_METRIC } from "@/features/refrigeration/energy-meter-candidates";
import { boundTelemetryToCabinet } from "@/features/refrigeration/cabinet-series";
import type { SensorBinding } from "@/features/refrigeration/equipment-lifecycle-repository";
import { createRefrigerationEquipmentRuntime } from "@/features/refrigeration/equipment-repository-runtime";
import { useLiveTelemetry } from "@/hooks/use-live-telemetry";

import { RefrigerationAccountTopbar, useRefrigerationAccount } from "./refrigeration-security-boundary";
import { SeriesCsvExportButton } from "./series-csv-export-button";

const COMPARISON_SEARCH_PARAMS = [COMPARED_CABINET_PARAM] as const;
const NO_CABINETS: RefrigerationEquipment[] = [];

/**
 * #1982 (#1950 item 6): temperatures of several cabinets on one chart. The operator ticks cabinets; the temperature
 * sensors bound to them appear in the shared chart system (legend, periods, zoom, hide/solo, statistics), each named
 * «Вітрина · датчик» and starting when its sensor was added to that cabinet. The selection lives in the URL.
 */
export function CabinetComparisonScreen() {
  const account = useRefrigerationAccount();
  const organizationId = account?.security.membership?.organizationId;
  const runtime = useMemo(() => createRefrigerationEquipmentRuntime({ organizationId }), [organizationId]);
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const selectedIds = useMemo(
    () => parseComparedCabinetIds(new URLSearchParams(searchParams.toString())),
    [searchParams],
  );
  const [sidebarOpen, setSidebarOpen] = useState(false);
  // the list loaded for the current runtime; a different runtime means it is still loading
  const [cabinetList, setCabinetList] = useState<{
    runtime: unknown;
    items: RefrigerationEquipment[];
    error: string | null;
  }>({ runtime: null, items: [], error: null });
  const [bindingsById, setBindingsById] = useState<Record<string, SensorBinding[]>>({});
  const [failedIds, setFailedIds] = useState<string[]>([]);
  // #2036: controllers and energy meters linked to the selected cabinets (best effort; none when unavailable)
  const [devicesById, setDevicesById] = useState<
    Record<string, { controller: ComparedDevice[]; meters: ComparedDevice[] }>
  >({});
  const requestedDevices = useRef<{ runtime: unknown; ids: Set<string> }>({ runtime: null, ids: new Set() });
  const [metric, setMetric] = useState<ComparisonMetric>("temperature");
  const [visibleDomain, setVisibleDomain] = useState<{ fromMs: number; toMs: number } | null>(null);
  const requested = useRef<{ runtime: unknown; ids: Set<string> }>({ runtime: null, ids: new Set() });
  const [density, setDensity] = useState<ChartDensityMode>(() => readStoredChartDensity("live"));
  const [initialRange] = useState(() =>
    baseHistoryRange(canonicalRangeFromParams(new URLSearchParams(searchParams.toString()))),
  );
  const telemetry = useLiveTelemetry({
    enabled: true,
    organizationId: organizationId ?? null,
    initialRange,
    densityMode: density,
  });

  useEffect(() => {
    const repository = runtime.equipmentRepository;
    if (!repository) return;
    let active = true;
    void repository.list().then(
      (items) => {
        if (active)
          setCabinetList({
            runtime,
            items: items.filter((item) => item.lifecycleStatus !== "retired"),
            error: null,
          });
      },
      () => {
        if (active) setCabinetList({ runtime, items: [], error: "Не вдалося завантажити список вітрин." });
      },
    );
    return () => {
      active = false;
    };
  }, [runtime]);

  const cabinetsUnavailable = runtime.equipmentRepository === null;
  const cabinetsLoading = !cabinetsUnavailable && cabinetList.runtime !== runtime;
  const cabinets = cabinetsLoading ? NO_CABINETS : cabinetList.items;
  const cabinetsError = cabinetsUnavailable
    ? (runtime.error ?? "Список вітрин недоступний.")
    : cabinetsLoading
      ? null
      : cabinetList.error;

  useEffect(() => {
    const structural = runtime.structuralSnapshotRepository;
    const lifecycle = runtime.lifecycleRepository;
    if (!structural && !lifecycle) return;
    if (requested.current.runtime !== runtime) requested.current = { runtime, ids: new Set() };
    const pending = requested.current;
    for (const id of selectedIds) {
      if (pending.ids.has(id)) continue;
      pending.ids.add(id);
      // #2089: with history, so a renamed sensor's series keeps its earlier readings
      const request = lifecycle
        ? lifecycle.listBindings(id, true)
        : structural!.get(id).then((snapshot) => snapshot.bindings);
      void request.then(
        (bindings) => {
          if (requested.current !== pending) return;
          setBindingsById((current) => ({ ...current, [id]: bindings }));
          setFailedIds((current) => current.filter((item) => item !== id));
        },
        () => {
          if (requested.current !== pending) return;
          pending.ids.delete(id);
          setFailedIds((current) => (current.includes(id) ? current : [...current, id]));
        },
      );
    }
  }, [runtime, selectedIds]);

  useEffect(() => {
    const controllers = runtime.controllerBindingRepository;
    const meters = runtime.energyMeterBindingRepository ?? null;
    if (!controllers && !meters) return;
    if (requestedDevices.current.runtime !== runtime) requestedDevices.current = { runtime, ids: new Set() };
    const pending = requestedDevices.current;
    for (const id of selectedIds) {
      if (pending.ids.has(id)) continue;
      pending.ids.add(id);
      const controller = controllers
        ? controllers.get(id).then(
            (binding): ComparedDevice[] =>
              binding
                ? [
                    {
                      nodeId: binding.nodeId,
                      equipmentId: binding.controllerEquipmentId,
                      label: "Компресор",
                      boundAt: binding.boundAt,
                    },
                  ]
                : [],
            (): ComparedDevice[] => [],
          )
        : Promise.resolve<ComparedDevice[]>([]);
      const meterList = meters
        ? meters.list(id).then(
            (items): ComparedDevice[] =>
              items.map((item) => ({
                nodeId: item.nodeId,
                equipmentId: item.meterEquipmentId,
                label: item.label.trim() || "Лічильник",
                boundAt: item.boundAt,
              })),
            (): ComparedDevice[] => [],
          )
        : Promise.resolve<ComparedDevice[]>([]);
      void Promise.all([controller, meterList]).then(([controllerDevices, meterDevices]) => {
        if (requestedDevices.current !== pending) return;
        setDevicesById((current) => ({
          ...current,
          [id]: { controller: controllerDevices, meters: meterDevices },
        }));
      });
    }
  }, [runtime, selectedIds]);

  const names = useMemo(() => new Map(cabinets.map((cabinet) => [cabinet.id, cabinet.name])), [cabinets]);
  const compared = useMemo<ComparedCabinet[]>(
    () =>
      selectedIds.flatMap((id) => {
        const name = names.get(id);
        const bindings = bindingsById[id];
        return name !== undefined && bindings ? [{ id, name, bindings }] : [];
      }),
    [bindingsById, names, selectedIds],
  );
  const deviceCabinets = useMemo(
    () => (kind: "controller" | "meters") =>
      selectedIds.flatMap((id) => {
        const name = names.get(id);
        const devices = devicesById[id];
        return name !== undefined && devices ? [{ id, name, devices: devices[kind] }] : [];
      }),
    [devicesById, names, selectedIds],
  );
  const seriesByMetric = useMemo(
    () => ({
      temperature: cabinetComparisonSeries(compared, telemetry.samples),
      power: cabinetDeviceSeries(deviceCabinets("meters"), telemetry.samples, ENERGY_POWER_METRIC),
      compressor: cabinetDeviceSeries(
        deviceCabinets("controller"),
        telemetry.samples,
        EMBRACO_METRICS.compressorSpeed,
      ),
    }),
    [compared, deviceCabinets, telemetry.samples],
  );
  // a metric without any series for the chosen cabinets is not offered (temperature is always the default)
  const metrics = COMPARISON_METRICS.filter(
    (item) => item === "temperature" || seriesByMetric[item].totalSeries > 0,
  );
  const activeMetric: ComparisonMetric = metrics.includes(metric) ? metric : "temperature";
  const series = seriesByMetric[activeMetric];
  const boundedTelemetry = useMemo(
    () => boundTelemetryToCabinet(telemetry, series.bounds),
    [series.bounds, telemetry],
  );
  const keysStamp = series.keys.join("\n");
  const appliedStamp = useRef<string | null>(null);
  const { setSelectedKeys } = telemetry;

  useEffect(() => {
    // the chart follows the chosen cabinets; within them the operator hides or solos series in the legend
    if (appliedStamp.current === keysStamp) return;
    appliedStamp.current = keysStamp;
    setSelectedKeys(keysStamp ? keysStamp.split("\n") : []);
  }, [keysStamp, setSelectedKeys]);

  const toggle = (id: string) => {
    const next = toggleComparedCabinet(selectedIds, id);
    const params = new URLSearchParams(window.location.search);
    params.delete(COMPARED_CABINET_PARAM);
    for (const item of next) params.append(COMPARED_CABINET_PARAM, item);
    const query = params.toString();
    router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
  };

  const loadingSelected = selectedIds.some(
    (id) => names.has(id) && bindingsById[id] === undefined && !failedIds.includes(id),
  );
  const withoutTemperature =
    activeMetric === "temperature"
      ? compared.filter((cabinet) => !series.cabinetsWithSeries.has(cabinet.id))
      : [];
  const bindingsUnavailable = !runtime.structuralSnapshotRepository && !runtime.lifecycleRepository;

  return (
    <div className="min-h-screen bg-[#06142a] text-slate-100">
      <Sidebar
        security={account?.security}
        open={sidebarOpen}
        activeItem="Холодильне обладнання"
        onClose={() => setSidebarOpen(false)}
        onSelect={() => undefined}
      />
      <div className="platform-content min-h-screen">
        <RefrigerationAccountTopbar title="Порівняння вітрин" onMenuOpen={() => setSidebarOpen(true)} />
        <main className="p-4 xl:p-6">
          <div className="mx-auto grid max-w-[1800px] min-w-0 gap-4 [&>*]:min-w-0">
            <div>
              <Link
                href="/refrigeration"
                className="inline-flex items-center gap-2 text-xs text-cyan-300 hover:text-cyan-200"
              >
                <ArrowLeft className="h-4 w-4" />
                До списку вітрин
              </Link>
              <h1 className="mt-2 flex items-center gap-2 text-2xl font-semibold text-white">
                <LineChart className="h-5 w-5 text-cyan-300" />
                Порівняння вітрин
              </h1>
              <p className="mt-1 max-w-2xl text-sm text-slate-400">
                Оберіть до {MAX_COMPARED_CABINETS} вітрин: температури їхніх датчиків, а також потужність
                лічильників і роботу компресорів з’являться на одному графіку.
              </p>
            </div>

            <section className="panel p-4" aria-label="Вітрини для порівняння">
              {cabinetsLoading ? <p className="text-xs text-slate-400">Завантаження вітрин…</p> : null}
              {cabinetsError ? (
                <p role="alert" className="text-xs text-rose-300">
                  {cabinetsError}
                </p>
              ) : null}
              {!cabinetsLoading && !cabinetsError && cabinets.length === 0 ? (
                <p className="text-xs text-slate-400">
                  Ще немає вітрин. Створіть вітрину в списку обладнання.
                </p>
              ) : null}
              <ul className="flex flex-wrap gap-2">
                {cabinets.map((cabinet) => {
                  const checked = selectedIds.includes(cabinet.id);
                  const full = !checked && selectedIds.length >= MAX_COMPARED_CABINETS;
                  return (
                    <li key={cabinet.id} className="min-w-0">
                      <button
                        type="button"
                        aria-pressed={checked}
                        disabled={full}
                        onClick={() => toggle(cabinet.id)}
                        title={full ? `Можна порівняти не більше ${MAX_COMPARED_CABINETS} вітрин` : undefined}
                        className={`inline-flex max-w-full items-center gap-2 rounded-xl border px-3 py-2 text-sm transition disabled:opacity-40 ${
                          checked
                            ? "border-cyan-300/60 bg-cyan-400/15 text-white"
                            : "border-white/10 bg-white/[0.035] text-slate-300 hover:border-white/25"
                        }`}
                      >
                        <span
                          aria-hidden
                          className={`grid h-4 w-4 shrink-0 place-items-center rounded border ${
                            checked ? "border-cyan-300 bg-cyan-400 text-slate-950" : "border-slate-500"
                          }`}
                        >
                          {checked ? <Check className="h-3 w-3" /> : null}
                        </span>
                        <span className="truncate">{cabinet.name}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
              <div className="mt-3 grid gap-1 text-xs text-slate-400" role="status">
                {selectedIds.length === 0 && cabinets.length > 0 ? <p>Оберіть хоча б одну вітрину.</p> : null}
                {loadingSelected ? <p>Завантаження датчиків обраних вітрин…</p> : null}
                {bindingsUnavailable && selectedIds.length > 0 ? (
                  <p>Датчики вітрин недоступні в цьому режимі.</p>
                ) : null}
                {failedIds
                  .filter((id) => selectedIds.includes(id))
                  .map((id) => (
                    <p key={id} className="text-rose-300">
                      Не вдалося завантажити датчики вітрини «{names.get(id) ?? id}».
                    </p>
                  ))}
                {telemetry.samples.length > 0
                  ? withoutTemperature.map((cabinet) => (
                      <p key={cabinet.id}>
                        Вітрина «{cabinet.name}»: немає доданих датчиків температури з даними.
                      </p>
                    ))
                  : null}
                {series.totalSeries > series.keys.length ? (
                  <p className="text-amber-300">
                    ⚠ Показано {series.keys.length} з {series.totalSeries} ліній: графік вміщує до{" "}
                    {LIVE_SELECTION_LIMIT} ліній. Оберіть менше вітрин, щоб бачити всі.
                  </p>
                ) : null}
              </div>
              {metrics.length > 1 ? (
                <div className="mt-3 flex flex-wrap items-center gap-2" role="group" aria-label="Показник">
                  <span className="text-xs text-slate-400">Показник:</span>
                  {metrics.map((item) => (
                    <button
                      key={item}
                      type="button"
                      aria-pressed={activeMetric === item}
                      onClick={() => setMetric(item)}
                      className={`min-h-10 rounded-xl border px-3 py-1.5 text-xs transition ${
                        activeMetric === item
                          ? "border-cyan-300/60 bg-cyan-400/15 text-white"
                          : "border-white/10 bg-white/[0.035] text-slate-300 hover:border-white/25"
                      }`}
                    >
                      {COMPARISON_METRIC_LABELS[item]}
                    </button>
                  ))}
                </div>
              ) : null}
            </section>

            {/* #1982 review: mounted for every loaded selection, so telemetry errors and retry stay visible */}
            {compared.length > 0 ? (
              <div className="flex flex-wrap items-center justify-end gap-2">
                {/* #2038: the compared series as raw measurements, the same CSV as on a cabinet page */}
                <SeriesCsvExportButton
                  organizationId={organizationId}
                  samples={telemetry.samples}
                  selectedKeys={telemetry.selectedKeys}
                  historyWindow={telemetry.historyWindow}
                  visibleDomain={visibleDomain}
                  labelFor={(identity) =>
                    series.displayNames[`${identity.node_id}/${identity.channel_id}`] ?? identity.channel_id
                  }
                  bounds={series.bounds}
                  fileName="Порівняння-вітрин"
                />
              </div>
            ) : null}
            {compared.length > 0 ? (
              <LiveTelemetryExplorer
                telemetry={boundedTelemetry}
                embedded
                organizationId={organizationId}
                preserveSearchParams={COMPARISON_SEARCH_PARAMS}
                seriesDisplayNames={series.displayNames}
                combinedChartTitle={COMPARISON_METRIC_TITLES[activeMetric]}
                onVisibleDomainChange={setVisibleDomain}
                density={density}
                onDensityChange={(next) => {
                  setDensity(next);
                  storeChartDensity("live", next);
                }}
              />
            ) : null}
          </div>
        </main>
      </div>
    </div>
  );
}
