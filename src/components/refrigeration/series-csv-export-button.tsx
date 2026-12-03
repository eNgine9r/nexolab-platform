"use client";

import { Download } from "lucide-react";
import { useState } from "react";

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
import { TelemetryHistoryVolumeError, type TelemetryHistoryWindow } from "@/lib/telemetry/history";
import { getTelemetryRuntimeConfig } from "@/lib/telemetry/runtime-config";
import type { TelemetrySample } from "@/lib/telemetry/types";

/**
 * #1965/#2038: CSV of the RAW measurements of the series on a chart for the interval the operator sees (selected
 * period or zoom), each series from its own start (a sensor joined a cabinet, a device was linked). Shared by the
 * cabinet charts and the cabinet comparison, so both export the same way.
 */
export function SeriesCsvExportButton({
  organizationId,
  samples,
  selectedKeys,
  historyWindow,
  visibleDomain,
  labelFor,
  bounds,
  fileName,
}: {
  organizationId?: string;
  samples: readonly TelemetrySample[];
  selectedKeys: readonly string[];
  historyWindow: TelemetryHistoryWindow | null | undefined;
  visibleDomain: { fromMs: number; toMs: number } | null;
  labelFor: (sample: TelemetrySample) => string;
  bounds: ReadonlyMap<string, number>;
  fileName: string;
}) {
  const [exporting, setExporting] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const exportCsv = async () => {
    const window = visibleDomain
      ? { from: new Date(visibleDomain.fromMs), to: new Date(visibleDomain.toMs) }
      : historyWindow;
    const selected = new Set(selectedKeys);
    const series = samples
      .filter((sample) => selected.has(liveChannelKey(sample)))
      .map((identity) => ({
        identity,
        label: labelFor(identity),
        fromMs: bounds.get(liveChannelKey(identity)),
      }));
    if (!window || series.length === 0) {
      setMessage("Оберіть хоча б один датчик і період, щоб експортувати дані.");
      return;
    }
    setExporting(true);
    setMessage(null);
    try {
      const credentials = createRuntimeCredentialProvider(organizationId ?? null);
      const adapter = createTelemetryAdapter(getTelemetryRuntimeConfig(), {
        rest: { fetch: createAuthenticatedFetch(fetch.bind(globalThis), credentials) },
        websocket: { credentials },
      });
      const rows = await loadCabinetExportRows(adapter, series, window);
      triggerBrowserBlobDownload({
        blob: new Blob([buildCabinetCsv(rows)], { type: "text/csv;charset=utf-8" }),
        filename: cabinetCsvFilename(fileName, window),
      });
      setMessage(`Експортовано вимірювань: ${rows.length}.`);
    } catch (error) {
      setMessage(
        error instanceof TelemetryHistoryVolumeError
          ? "Забагато вимірювань для одного файлу. Оберіть коротший період або менше датчиків."
          : "Не вдалося експортувати дані. Спробуйте ще раз.",
      );
    } finally {
      setExporting(false);
    }
  };

  return (
    <>
      {message ? (
        <p role="status" className="text-[11px] text-slate-400">
          {message}
        </p>
      ) : null}
      <button
        type="button"
        className="secondary-button gap-2"
        onClick={() => void exportCsv()}
        disabled={exporting || selectedKeys.length === 0}
      >
        <Download className="h-4 w-4" />
        {exporting ? "Експорт…" : "Експорт CSV"}
      </button>
    </>
  );
}
