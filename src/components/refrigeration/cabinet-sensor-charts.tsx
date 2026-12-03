"use client";

import { Download, LineChart } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";

import {
  LiveTelemetryExplorer,
  baseHistoryRange,
  canonicalRangeFromParams,
} from "@/components/live/live-telemetry-explorer";
import { readStoredChartDensity, storeChartDensity, type ChartDensityMode } from "@/features/charts/density";
import { liveChannelKey } from "@/features/live/live-telemetry";
import { triggerBrowserBlobDownload } from "@/features/live-dashboards/browser-download";
import {
  buildCabinetCsv,
  cabinetCsvFilename,
  loadCabinetExportRows,
} from "@/features/refrigeration/cabinet-export";
import { createAuthenticatedFetch } from "@/features/security/security-session";
import { createRuntimeCredentialProvider } from "@/features/security/supabase-auth";
import { createTelemetryAdapter } from "@/lib/telemetry/create-adapter";
import { TelemetryHistoryVolumeError } from "@/lib/telemetry/history";
import { getTelemetryRuntimeConfig } from "@/lib/telemetry/runtime-config";
import {
  boundTelemetryToCabinet,
  cabinetSeriesBounds,
  cabinetSeriesKeys,
} from "@/features/refrigeration/cabinet-series";
import type { SensorBinding } from "@/features/refrigeration/equipment-lifecycle-repository";
import { useLiveTelemetry } from "@/hooks/use-live-telemetry";

const CABINET_SEARCH_PARAMS = ["returnTo", "tab", "mode"] as const;

/**
 * #1955 (pilot monitoring): history of the cabinet's sensors in the shared chart system — ChartShell with
 * ChartSeriesLegend, interval presets, zoom, hide/solo, statistics and CSV export — without requiring a controller.
 * It is the Live Data explorer with the cabinet's series preselected; no separate chart implementation.
 */
export function CabinetSensorCharts({
  organizationId,
  bindings,
  cabinetName = "vitryna",
  equipmentId,
}: {
  organizationId?: string;
  bindings: readonly SensorBinding[];
  cabinetName?: string;
  /** #1982: links to the comparison page with this cabinet preselected. */
  equipmentId?: string;
}) {
  const [exporting, setExporting] = useState(false);
  const [exportMessage, setExportMessage] = useState<string | null>(null);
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
    () => cabinetSeriesBounds(openBindings, telemetry.samples),
    [openBindings, telemetry.samples],
  );
  const boundedTelemetry = useMemo(() => boundTelemetryToCabinet(telemetry, bounds), [bounds, telemetry]);
  // #2036: the legend uses the cabinet's own sensor names (as the Огляд and the CSV export do), one titled chart
  const sensorNames = useMemo(
    () =>
      Object.fromEntries(
        openBindings
          .filter((binding) => binding.label.trim())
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

  // #1965: raw measurements of the selected cabinet series for the chosen period (the chart shows reduced points)
  const exportCsv = async () => {
    const window = visibleDomain
      ? { from: new Date(visibleDomain.fromMs), to: new Date(visibleDomain.toMs) }
      : telemetry.historyWindow;
    const selected = new Set(telemetry.selectedKeys);
    const labels = new Map(
      openBindings.map((binding) => [`${binding.nodeId}|${binding.channelId}`, binding.label]),
    );
    const series = telemetry.samples
      .filter((sample) => selected.has(liveChannelKey(sample)))
      .map((identity) => ({
        identity,
        label: labels.get(`${identity.node_id}|${identity.channel_id}`) ?? identity.channel_id,
        fromMs: bounds.get(liveChannelKey(identity)),
      }));
    if (!window || series.length === 0) {
      setExportMessage("Оберіть хоча б один датчик і період, щоб експортувати дані.");
      return;
    }
    setExporting(true);
    setExportMessage(null);
    try {
      const credentials = createRuntimeCredentialProvider(organizationId ?? null);
      const adapter = createTelemetryAdapter(getTelemetryRuntimeConfig(), {
        rest: { fetch: createAuthenticatedFetch(fetch.bind(globalThis), credentials) },
        websocket: { credentials },
      });
      const rows = await loadCabinetExportRows(adapter, series, window);
      triggerBrowserBlobDownload({
        blob: new Blob([buildCabinetCsv(rows)], { type: "text/csv;charset=utf-8" }),
        filename: cabinetCsvFilename(cabinetName, window),
      });
      setExportMessage(`Експортовано вимірювань: ${rows.length}.`);
    } catch (error) {
      setExportMessage(
        error instanceof TelemetryHistoryVolumeError
          ? "Забагато вимірювань для одного файлу. Оберіть коротший період або менше датчиків."
          : "Не вдалося експортувати дані. Спробуйте ще раз.",
      );
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="grid min-w-0 gap-2 [&>*]:min-w-0">
      <div className="flex flex-wrap items-center justify-end gap-2">
        {equipmentId ? (
          <Link
            href={`/refrigeration/compare?cabinet=${encodeURIComponent(equipmentId)}`}
            className="secondary-button mr-auto gap-2"
          >
            <LineChart className="h-4 w-4" />
            Порівняти з іншими вітринами
          </Link>
        ) : null}
        {exportMessage ? (
          <p role="status" className="text-[11px] text-slate-400">
            {exportMessage}
          </p>
        ) : null}
        <button
          type="button"
          className="secondary-button gap-2"
          onClick={() => void exportCsv()}
          disabled={exporting || telemetry.selectedKeys.length === 0}
        >
          <Download className="h-4 w-4" />
          {exporting ? "Експорт…" : "Експорт CSV"}
        </button>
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
