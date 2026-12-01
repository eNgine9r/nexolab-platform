"use client";

import { LineChart } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";

import { LiveTelemetryExplorer } from "@/components/live/live-telemetry-explorer";
import { readStoredChartDensity, storeChartDensity, type ChartDensityMode } from "@/features/charts/density";
import { cabinetSeriesKeys } from "@/features/refrigeration/cabinet-series";
import type { SensorBinding } from "@/features/refrigeration/equipment-lifecycle-repository";
import { useLiveTelemetry } from "@/hooks/use-live-telemetry";

/**
 * #1955 (pilot monitoring): history of the cabinet's sensors in the shared chart system — ChartShell with
 * ChartSeriesLegend, interval presets, zoom, hide/solo, statistics and CSV export — without requiring a controller.
 * It is the Live Data explorer with the cabinet's series preselected; no separate chart implementation.
 */
export function CabinetSensorCharts({
  organizationId,
  bindings,
}: {
  organizationId?: string;
  bindings: readonly SensorBinding[];
}) {
  const [density, setDensity] = useState<ChartDensityMode>(() => readStoredChartDensity("live"));
  const telemetry = useLiveTelemetry({
    enabled: true,
    organizationId: organizationId ?? null,
    initialSelectedKeys: [],
    initialRange: "24h",
    densityMode: density,
  });
  const openBindings = useMemo(() => bindings.filter((binding) => binding.unboundAt === null), [bindings]);
  const keys = useMemo(
    () => cabinetSeriesKeys(openBindings, telemetry.samples),
    [openBindings, telemetry.samples],
  );
  const keysStamp = keys.join("\n");
  const appliedStamp = useRef<string | null>(null);
  const { setSelectedKeys } = telemetry;

  useEffect(() => {
    // select the cabinet's series once they are known; later the operator may change the selection freely
    if (!keysStamp || appliedStamp.current === keysStamp) return;
    appliedStamp.current = keysStamp;
    setSelectedKeys(keysStamp.split("\n"));
  }, [keysStamp, setSelectedKeys]);

  if (openBindings.length === 0) {
    return (
      <section className="panel p-5 text-xs text-slate-400">
        <p className="flex items-center gap-2 text-sm font-semibold text-white">
          <LineChart className="h-4 w-4 text-cyan-300" />
          Графіки датчиків
        </p>
        <p className="mt-2">
          Додайте датчики на вкладці «Огляд», щоб бачити їхні графіки, статистику та експорт.
        </p>
      </section>
    );
  }

  return (
    <LiveTelemetryExplorer
      telemetry={telemetry}
      organizationId={organizationId}
      density={density}
      onDensityChange={(next) => {
        setDensity(next);
        storeChartDensity("live", next);
      }}
    />
  );
}
