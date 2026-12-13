"use client";

import { Bot, LineChart } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";

import {
  LiveTelemetryExplorer,
  baseHistoryRange,
  canonicalRangeFromParams,
} from "@/components/live/live-telemetry-explorer";
import { assistantEnabled } from "@/features/assistant/client/assistant-availability";
import { readStoredChartDensity, storeChartDensity, type ChartDensityMode } from "@/features/charts/density";
import {
  boundTelemetryToCabinet,
  cabinetSeriesBounds,
  cabinetSeriesKeys,
} from "@/features/refrigeration/cabinet-series";
import { sensorLabel } from "@/features/charts/operator-names";
import type { SensorBinding } from "@/features/refrigeration/equipment-lifecycle-repository";
import { useLiveTelemetry } from "@/hooks/use-live-telemetry";

import { SeriesCsvExportButton } from "./series-csv-export-button";

const CABINET_SEARCH_PARAMS = ["returnTo", "tab", "mode"] as const;

/**
 * #1955 (pilot monitoring): history of the cabinet's sensors in the shared chart system — ChartShell with
 * ChartSeriesLegend, interval presets, zoom, hide/solo, statistics and CSV export — without requiring a controller.
 * It is the Live Data explorer with the cabinet's series preselected; no separate chart implementation.
 */
export function CabinetSensorCharts({
  organizationId,
  bindings,
  cabinetName = "Вітрина",
  equipmentId,
}: {
  organizationId?: string;
  bindings: readonly SensorBinding[];
  cabinetName?: string;
  /** #1982: links to the comparison page with this cabinet preselected. */
  equipmentId?: string;
}) {
  // #1965 review: export the interval the operator sees (selected period or zoom), not the backing history window
  const [visibleDomain, setVisibleDomain] = useState<{ fromMs: number; toMs: number } | null>(null);
  const [density, setDensity] = useState<ChartDensityMode>(() => readStoredChartDensity("live"));
  const searchParams = useSearchParams();
  // an explicit selection in the URL (after a tab switch, reload or shared link) wins over the cabinet default
  const [urlSelection] = useState(() => [...new Set(searchParams.getAll("compare"))]);
  const [initialRange] = useState(() =>
    baseHistoryRange(canonicalRangeFromParams(new URLSearchParams(searchParams.toString()))),
  );
  const telemetry = useLiveTelemetry({
    enabled: true,
    organizationId: organizationId ?? null,
    initialSelectedKeys: urlSelection,
    // the same range the explorer restores from the URL, so a 7-day or custom view loads its whole period
    initialRange,
    densityMode: density,
  });
  const openBindings = useMemo(() => bindings.filter((binding) => binding.unboundAt === null), [bindings]);
  const keys = useMemo(
    () => cabinetSeriesKeys(openBindings, telemetry.samples),
    [openBindings, telemetry.samples],
  );
  const bounds = useMemo(
    // #2089: all bindings (with history when provided) so a renamed sensor keeps its earlier readings
    () => cabinetSeriesBounds(bindings, telemetry.samples),
    [bindings, telemetry.samples],
  );
  const boundedTelemetry = useMemo(() => boundTelemetryToCabinet(telemetry, bounds), [bounds, telemetry]);
  // #2036: the legend uses the cabinet's own sensor names (as the Огляд and the CSV export do), one titled chart
  const sensorNames = useMemo(
    () =>
      Object.fromEntries(
        openBindings
          // #1852: a label still equal to the channel ID is not a name; the chart's short automatic name is used
          .filter((binding) => binding.label.trim() && binding.label.trim() !== binding.channelId)
          .map((binding) => [`${binding.nodeId}/${binding.channelId}`, binding.label.trim()]),
      ),
    [openBindings],
  );
  const keysStamp = keys.join("\n");
  const appliedStamp = useRef<string | null>(urlSelection.length > 0 ? "url" : null);
  const { setSelectedKeys } = telemetry;

  useEffect(() => {
    // select the cabinet's series once they are known; later the operator may change the selection freely
    if (!keysStamp || appliedStamp.current === keysStamp || appliedStamp.current === "url") return;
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

  // #1852: the stored label; a label still equal to the channel ID is resolved with the series' own metric
  const exportLabels = new Map(
    openBindings.map((binding) => [`${binding.nodeId}|${binding.channelId}`, binding.label]),
  );

  return (
    <div className="grid min-w-0 gap-2 [&>*]:min-w-0">
      <div className="flex flex-wrap items-center justify-end gap-2">
        {equipmentId ? (
          <div className="mr-auto flex flex-wrap gap-2">
            <Link
              href={`/refrigeration/compare?cabinet=${encodeURIComponent(equipmentId)}`}
              // #2159: the short word on a phone lets the link share a row with the export button
              aria-label="Порівняти з іншими вітринами"
              className="secondary-button gap-2"
            >
              <LineChart className="h-4 w-4" />
              <span className="sm:hidden">Порівняти</span>
              <span className="max-sm:hidden">Порівняти з іншими вітринами</span>
            </Link>
            {/* #2284 (AI-07): the read-only assistant with this cabinet selected; its page re-checks access */}
            {/* #2288: only when the build turns the assistant on */}
            {assistantEnabled() ? (
              <Link
                href={`/assistant?equipment=${encodeURIComponent(equipmentId)}`}
                aria-label="Запитати AI про цю вітрину"
                className="secondary-button gap-2"
              >
                <Bot className="h-4 w-4" aria-hidden="true" />
                Запитати AI
              </Link>
            ) : null}
          </div>
        ) : null}
        {/* #1965: raw measurements of the selected cabinet series for the chosen period */}
        <SeriesCsvExportButton
          organizationId={organizationId}
          samples={telemetry.samples}
          selectedKeys={telemetry.selectedKeys}
          historyWindow={telemetry.historyWindow}
          visibleDomain={visibleDomain}
          labelFor={(identity) =>
            sensorLabel(exportLabels.get(`${identity.node_id}|${identity.channel_id}`), {
              channelId: identity.channel_id,
              metric: identity.metric,
            })
          }
          bounds={bounds}
          fileName={cabinetName}
        />
      </div>
      <LiveTelemetryExplorer
        telemetry={boundedTelemetry}
        embedded
        selectableKeys={keys}
        seriesDisplayNames={sensorNames}
        combinedChartTitle="Датчики вітрини"
        organizationId={organizationId}
        // keep the cabinet page's own navigation (catalog return link, opened tab) in the URL
        preserveSearchParams={CABINET_SEARCH_PARAMS}
        onVisibleDomainChange={setVisibleDomain}
        density={density}
        onDensityChange={(next) => {
          setDensity(next);
          storeChartDensity("live", next);
        }}
      />
    </div>
  );
}
