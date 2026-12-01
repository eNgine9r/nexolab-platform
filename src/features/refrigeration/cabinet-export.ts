import { liveChannelKey } from "@/features/live/live-telemetry";
import { loadCompleteTelemetryHistoryForSeries, type TelemetryHistoryWindow } from "@/lib/telemetry/history";
import type { TelemetryAdapter, TelemetrySample } from "@/lib/telemetry/types";

/**
 * #1965 (pilot monitoring): CSV of the RAW measurements of a cabinet's selected series for the chosen period.
 * The chart shows points reduced to a budget; an export must not, so it reads the raw history with the same bounded
 * loader the exact statistics use. Each series starts when its sensor was added to the cabinet.
 */
export const CABINET_EXPORT_MAX_ROWS = 200_000;

export interface CabinetExportSeries {
  identity: TelemetrySample;
  label: string;
  /** Measurements before this time belong to an earlier placement (#1955). */
  fromMs?: number;
}

export async function loadCabinetExportRows(
  adapter: TelemetryAdapter,
  series: readonly CabinetExportSeries[],
  window: TelemetryHistoryWindow,
  signal?: AbortSignal,
): Promise<{ label: string; sample: TelemetrySample }[]> {
  // each series is requested only from the time its sensor joined the cabinet, so earlier placements never count
  // against the row budget; series grouped by that start share one bounded load
  const groups = new Map<number, CabinetExportSeries[]>();
  for (const item of series) {
    const fromMs = Math.max(window.from.getTime(), item.fromMs ?? Number.NEGATIVE_INFINITY);
    if (fromMs >= window.to.getTime()) continue;
    groups.set(fromMs, [...(groups.get(fromMs) ?? []), item]);
  }
  const rows: { label: string; sample: TelemetrySample }[] = [];
  for (const [fromMs, members] of [...groups].sort(([left], [right]) => left - right)) {
    const remaining = CABINET_EXPORT_MAX_ROWS - rows.length;
    const loaded = await loadCompleteTelemetryHistoryForSeries(
      adapter,
      members.map(({ identity }) => ({
        node_id: identity.node_id,
        equipment_id: identity.equipment_id,
        channel_id: identity.channel_id,
        metric: identity.metric,
      })),
      { from: new Date(fromMs), to: window.to },
      { signal, maxRows: remaining },
      (result, index) => {
        const { label, identity } = members[index];
        const key = liveChannelKey(identity);
        return result.samples
          .filter((sample) => liveChannelKey(sample) === key && Date.parse(sample.captured_at) >= fromMs)
          .map((sample) => ({ label, sample }));
      },
    );
    // appended one by one: spreading a 150k-row group into push() exceeds the engine's argument limit
    for (const group of loaded) for (const row of group) rows.push(row);
  }
  return rows.sort(
    (left, right) =>
      Date.parse(left.sample.captured_at) - Date.parse(right.sample.captured_at) ||
      left.label.localeCompare(right.label, "uk-UA"),
  );
}

const HEADER = ["Час (UTC)", "Датчик", "Канал", "Показник", "Значення", "Одиниця", "Якість"];

/** A text cell starting like a formula (=, +, -, @) is prefixed so spreadsheets show it as text; numbers stay. */
function formulaNeutralized(text: string): string {
  if (!/^[=+\-@\t\r]/.test(text)) return text;
  if (/^[+-]?(?:\d+(?:[.,]\d*)?|[.,]\d+)(?:[eE][+-]?\d+)?$/.test(text)) return text;
  return `'${text}`;
}

function cell(value: string | number | null | undefined): string {
  const text = formulaNeutralized(value === null || value === undefined ? "" : String(value));
  return /[";\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

/** Semicolon-separated with a BOM, so spreadsheet programs with a Ukrainian locale open it directly. */
export function buildCabinetCsv(rows: readonly { label: string; sample: TelemetrySample }[]): string {
  const lines = [HEADER.join(";")];
  for (const { label, sample } of rows) {
    lines.push(
      [
        new Date(sample.captured_at).toISOString(),
        label,
        sample.channel_id,
        sample.metric,
        sample.value === null || sample.value === undefined ? "" : String(sample.value).replace(".", ","),
        sample.unit,
        sample.quality,
      ]
        .map(cell)
        .join(";"),
    );
  }
  return `﻿${lines.join("\r\n")}\r\n`;
}

export function cabinetCsvFilename(cabinetName: string, window: TelemetryHistoryWindow): string {
  const safe = cabinetName.replace(/[^\p{L}\p{N}._-]+/gu, "-").replace(/^-+|-+$/g, "") || "vitryna";
  const stamp = (date: Date) => date.toISOString().slice(0, 16).replace(/[:T]/g, "-");
  return `${safe}_${stamp(window.from)}_${stamp(window.to)}.csv`;
}
