"use client";

import { Plug, Unlink } from "lucide-react";
import { useEffect, useMemo, useState } from "react";

import { formatOperationalTimestamp } from "@/features/display-time/format";
import { isLiveSampleFresh, resolveLiveFreshness } from "@/features/live/freshness";
import {
  EnergyMeterLinksUnsupportedError,
  type CabinetEnergyMeter,
  type EnergyMeterBindingRepository,
} from "@/features/refrigeration/energy-meter-binding-repository";
import {
  energyMeterCandidates,
  energyMeterLabel,
  loadEnergyMeterCandidateSamples,
  loadEnergyMeterReadings,
} from "@/features/refrigeration/energy-meter-candidates";
import { useDisplayTimeZone } from "@/hooks/use-display-time-zone";
import type { TelemetryAdapter, TelemetrySample } from "@/lib/telemetry/types";

type Readings = Record<string, { power: TelemetrySample | null; energy: TelemetrySample | null }>;
type ListState =
  | { equipmentId: string; phase: "ready"; meters: CabinetEnergyMeter[] }
  | { equipmentId: string; phase: "unsupported" | "error" };

const REFRESH_MS = 10_000;

/**
 * #1994 (pilot monitoring): the energy meters of a cabinet on its Overview — current power and accumulated energy,
 * link a meter that already reports, unlink (history kept). Hidden when the server does not offer meter links.
 */
export function CabinetEnergyMeters({
  equipmentId,
  cabinetNodeId,
  repository,
  telemetry,
  canManage,
}: {
  equipmentId: string;
  cabinetNodeId?: string | null;
  repository: EnergyMeterBindingRepository | null;
  telemetry: TelemetryAdapter | null;
  canManage: boolean;
}) {
  const displayTimeZone = useDisplayTimeZone();
  const [list, setList] = useState<ListState | null>(null);
  const [readings, setReadings] = useState<Readings>({});
  const [now, setNow] = useState(() => Date.now());
  const [candidates, setCandidates] = useState<TelemetrySample[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!repository) return;
    const controller = new AbortController();
    void repository.list(equipmentId, controller.signal).then(
      (meters) => setList({ equipmentId, phase: "ready", meters }),
      (cause: unknown) => {
        if (controller.signal.aborted) return;
        setList({
          equipmentId,
          phase: cause instanceof EnergyMeterLinksUnsupportedError ? "unsupported" : "error",
        });
      },
    );
    return () => controller.abort();
  }, [equipmentId, repository]);

  const meters = useMemo(
    () => (list?.equipmentId === equipmentId && list.phase === "ready" ? list.meters : []),
    [equipmentId, list],
  );

  useEffect(() => {
    if (!telemetry || meters.length === 0) return;
    let active = true;
    const refresh = () => {
      void Promise.all(
        meters.map((meter) =>
          loadEnergyMeterReadings(telemetry, meter).then((value) => [meter.id, value] as const),
        ),
      ).then(
        (entries) => {
          if (!active) return;
          setReadings(Object.fromEntries(entries));
          setNow(Date.now());
        },
        () => {
          if (active) setNow(Date.now());
        },
      );
    };
    refresh();
    const tick = window.setInterval(refresh, REFRESH_MS);
    return () => {
      active = false;
      window.clearInterval(tick);
    };
  }, [meters, telemetry]);

  if (!repository || list?.equipmentId !== equipmentId || list.phase === "unsupported") return null;
  // #2031: no empty panel for a viewer who cannot link a meter
  if (!canManage && list.phase === "ready" && list.meters.length === 0) return null;

  const openPicker = async () => {
    if (!telemetry) return;
    setError(null);
    try {
      setCandidates(await loadEnergyMeterCandidateSamples(telemetry, { cabinetNodeId }));
      setNow(Date.now());
    } catch {
      setError("Не вдалося отримати список підключених лічильників.");
    }
  };

  const link = async (nodeId: string, meterEquipmentId: string, label: string) => {
    setBusy(true);
    setError(null);
    try {
      const linked = await repository.bind(equipmentId, { nodeId, meterEquipmentId, label });
      setList({ equipmentId, phase: "ready", meters: [...meters, linked] });
      setCandidates(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Не вдалося прив’язати лічильник.");
    } finally {
      setBusy(false);
    }
  };

  const unlink = async (meter: CabinetEnergyMeter) => {
    setBusy(true);
    setError(null);
    try {
      await repository.unbind(equipmentId, meter.id);
      setList({ equipmentId, phase: "ready", meters: meters.filter((item) => item.id !== meter.id) });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Не вдалося відв’язати лічильник.");
    } finally {
      setBusy(false);
    }
  };

  const options =
    candidates === null ? [] : energyMeterCandidates(candidates, meters, { cabinetNodeId, now });
  // a stale reading is never shown as current
  const currentValue = (sample: TelemetrySample | null): number | null =>
    sample !== null &&
    sample.quality === "valid" &&
    sample.value !== null &&
    Number.isFinite(sample.value) &&
    isLiveSampleFresh(sample, now, resolveLiveFreshness(sample))
      ? sample.value
      : null;

  return (
    <section className="panel p-4 sm:p-5" aria-label="Електролічильники вітрини">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-sm font-semibold text-white">
          <Plug className="h-4 w-4 text-cyan-300" />
          Електролічильники
        </h2>
        {canManage && telemetry && candidates === null ? (
          <button
            type="button"
            className="secondary-button"
            disabled={busy}
            onClick={() => void openPicker()}
          >
            Прив’язати лічильник
          </button>
        ) : null}
      </div>
      {list.phase === "error" ? (
        <p role="alert" className="mt-2 text-xs text-rose-300">
          Не вдалося отримати електролічильники вітрини.
        </p>
      ) : null}
      {list.phase === "ready" && meters.length === 0 && candidates === null ? (
        <p className="mt-2 text-xs text-slate-400">До вітрини не прив’язано жодного лічильника.</p>
      ) : null}
      <ul className="mt-3 grid gap-2">
        {meters.map((meter) => {
          const reading = readings[meter.id];
          const power = reading?.power ?? null;
          const energy = reading?.energy ?? null;
          const powerValue = currentValue(power);
          const energyValue = currentValue(energy);
          return (
            <li
              key={meter.id}
              className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-xl border border-white/10 bg-white/[0.03] p-3 text-xs"
            >
              <div className="min-w-0">
                <p className="font-semibold text-white">{meter.label}</p>
                <p className="truncate text-slate-400">{energyMeterLabel(meter.meterEquipmentId)}</p>
              </div>
              <div className="text-right">
                <p className={powerValue !== null ? "text-white" : "text-slate-400"}>
                  {powerValue !== null ? `✓ ${Math.round(powerValue)} Вт` : "⚠ немає свіжих даних"}
                </p>
                <p className="text-slate-400">
                  {energyValue !== null ? `${energyValue.toFixed(2).replace(".", ",")} кВт·год` : "—"}
                  {power ? ` · ${formatOperationalTimestamp(power.captured_at, displayTimeZone)}` : ""}
                </p>
              </div>
              {canManage ? (
                <button
                  type="button"
                  className="secondary-button gap-1"
                  disabled={busy}
                  onClick={() => {
                    // #2100: history stays; the meter only leaves this cabinet
                    if (
                      !window.confirm(
                        `Відв’язати «${meter.label}» від вітрини? Історія вимірювань збережеться.`,
                      )
                    )
                      return;
                    void unlink(meter);
                  }}
                  aria-label={`Відв’язати ${meter.label}`}
                >
                  <Unlink className="h-3.5 w-3.5" />
                  Відв’язати
                </button>
              ) : null}
            </li>
          );
        })}
      </ul>
      {candidates !== null ? (
        <div className="mt-3 grid gap-2 rounded-xl border border-cyan-300/15 bg-cyan-400/[0.04] p-3 text-xs">
          {options.length === 0 ? (
            <p className="text-slate-400">
              Немає лічильників, що надсилають дані й ще не прив’язані до вітрини.
            </p>
          ) : (
            options.map((option) => (
              <div
                key={`${option.nodeId}/${option.meterEquipmentId}`}
                className="flex items-center justify-between gap-2"
              >
                <span className="min-w-0 truncate text-slate-200">
                  {option.label}
                  {new Set(options.map((item) => item.nodeId)).size > 1 ? ` · вузол ${option.nodeId}` : ""}
                </span>
                <button
                  type="button"
                  className="primary-button"
                  disabled={busy}
                  onClick={() => void link(option.nodeId, option.meterEquipmentId, option.label)}
                >
                  Прив’язати
                </button>
              </div>
            ))
          )}
          <button
            type="button"
            className="justify-self-start text-slate-400 hover:text-slate-200"
            onClick={() => setCandidates(null)}
          >
            Закрити
          </button>
        </div>
      ) : null}
      {error ? (
        <p role="alert" className="mt-2 text-xs text-rose-300">
          {error}
        </p>
      ) : null}
      <p className="mt-2 text-[11px] text-slate-500">Відв’язування не видаляє вимірювань лічильника.</p>
    </section>
  );
}
