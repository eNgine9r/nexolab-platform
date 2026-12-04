import {
  autoDeviceName,
  uniqueSeriesNames,
  type OperatorNameSources,
} from "@/features/charts/operator-names";
import { isLiveSampleFresh, resolveLiveFreshness } from "@/features/live/freshness";
import { liveChannelKey } from "@/features/live/live-telemetry";
import type { TelemetryAlarm, TelemetrySample } from "@/lib/telemetry/types";

import { overviewTileSamples } from "./overview-tiles";

/**
 * #2113 (UI redesign, pass 1): the Overview lists sensors as rows grouped by cabinet instead of equal tiles. A row
 * answers three questions without a click — which object, what reading with its unit, and how fresh it is — and
 * links straight to the 24-hour history of that sensor.
 *
 * Quality, freshness and the process alarm are separate facts: a row never says «Норма» (there is no rule behind
 * it), a failed reading is never shown as a current number, and an alarm always has its words next to the sign.
 */
export type OverviewSensorKind = "current" | "stale" | "sensor_error" | "communication_error" | "unknown";

export interface OverviewSensorRow {
  /** Series key, equal to `liveChannelKey` of its samples. */
  key: string;
  nodeId: string;
  channelId: string;
  /** Operator name, unique inside its group. */
  name: string;
  /** Technical identity, for the tooltip only. */
  technical: string;
  kind: OverviewSensorKind;
  /** The reading; null when the newest poll is not a measurement. A stale reading keeps its value. */
  value: number | null;
  unit: string;
  capturedAtMs: number | null;
  alarm: TelemetryAlarm | null;
  /** A failed poll or a process alarm: the row needs attention. */
  problem: boolean;
  /** For a failed poll: the newest valid reading from the loaded history, when there is one. */
  lastValid: { value: number; atMs: number } | null;
  /** The 24-hour history of this sensor. */
  href: string;
}

export interface OverviewSensorGroup {
  id: string;
  name: string;
  /** The cabinet page, or null for a device that is not placed on a cabinet. */
  href: string | null;
  cabinetId: string | null;
  problem: boolean;
  rows: OverviewSensorRow[];
}

export interface OverviewSensorOptions {
  sources?: OperatorNameSources;
  /** `${nodeId}/${channelId}` → the cabinet the sensor is placed on. */
  cabinets?: Readonly<Record<string, { id: string; name: string }>>;
  /** Newest valid reading of a series in the loaded history window. */
  lastValidFor?: (key: string) => { value: number; atMs: number } | null;
}

const collator = new Intl.Collator("uk-UA", { numeric: true });

function kindOf(sample: TelemetrySample, now: number): OverviewSensorKind {
  if (sample.quality === "sensor_error" || sample.quality === "communication_error") return sample.quality;
  if (sample.quality !== "valid" || sample.value === null) return "unknown";
  return isLiveSampleFresh(sample, now, resolveLiveFreshness(sample)) ? "current" : "stale";
}

/** The 24-hour history of one cabinet sensor: the cabinet's «Графіки» with this series and period chosen. */
export function cabinetSensorHistoryHref(cabinetId: string, seriesKey: string): string {
  const query = new URLSearchParams({ tab: "graphs", range: "24h", returnTo: "/" });
  query.append("compare", seriesKey);
  return `/refrigeration/${encodeURIComponent(cabinetId)}?${query.toString()}`;
}

/** The 24-hour history of a sensor that is not placed on a cabinet: «Графіки» with this series chosen. */
export function looseSensorHistoryHref(seriesKey: string): string {
  const query = new URLSearchParams({ workspace: "explorer", range: "24h" });
  query.append("compare", seriesKey);
  return `/live?${query.toString()}`;
}

export function overviewSensorGroups(
  samples: readonly TelemetrySample[],
  now: number,
  options: OverviewSensorOptions = {},
): OverviewSensorGroup[] {
  const { sources = {}, cabinets = {}, lastValidFor } = options;
  const byGroup = new Map<string, { name: string; cabinetId: string | null; samples: TelemetrySample[] }>();
  for (const sample of overviewTileSamples(samples, now)) {
    const cabinet = cabinets[`${sample.node_id}/${sample.channel_id}`];
    const id = cabinet ? `cabinet:${cabinet.id}` : `device:${sample.node_id}/${sample.equipment_id}`;
    const entry = byGroup.get(id) ?? {
      name: cabinet
        ? cabinet.name
        : sources.equipmentNames?.[sample.equipment_id]?.trim() || autoDeviceName(sample.equipment_id),
      cabinetId: cabinet?.id ?? null,
      samples: [],
    };
    entry.samples.push(sample);
    byGroup.set(id, entry);
  }

  const groups = [...byGroup].map(([id, entry]): OverviewSensorGroup => {
    // the group already names the cabinet or device, so a qualifier is added only for equal names inside it
    const names = uniqueSeriesNames(
      entry.samples.map((sample) => ({
        key: liveChannelKey(sample),
        identity: {
          nodeId: sample.node_id,
          equipmentId: sample.equipment_id,
          channelId: sample.channel_id,
          metric: sample.metric,
        },
      })),
      sources,
    );
    const rows = entry.samples
      .map((sample): OverviewSensorRow => {
        const key = liveChannelKey(sample);
        const kind = kindOf(sample, now);
        const failed = kind === "sensor_error" || kind === "communication_error" || kind === "unknown";
        const capturedAtMs = Date.parse(sample.captured_at);
        const named = names.get(key);
        return {
          key,
          nodeId: sample.node_id,
          channelId: sample.channel_id,
          name: named?.label ?? sample.channel_id,
          technical: named?.technical ?? `${sample.equipment_id} · ${sample.channel_id} · ${sample.metric}`,
          kind,
          value: failed ? null : sample.value,
          unit: sample.unit,
          capturedAtMs: Number.isFinite(capturedAtMs) ? capturedAtMs : null,
          alarm: sample.alarm,
          problem: failed || sample.alarm !== null,
          lastValid: failed ? (lastValidFor?.(key) ?? null) : null,
          href: entry.cabinetId
            ? cabinetSensorHistoryHref(entry.cabinetId, key)
            : looseSensorHistoryHref(key),
        };
      })
      .sort(
        (left, right) => collator.compare(left.name, right.name) || collator.compare(left.key, right.key),
      );
    return {
      id,
      name: entry.name,
      cabinetId: entry.cabinetId,
      href: entry.cabinetId ? `/refrigeration/${encodeURIComponent(entry.cabinetId)}?returnTo=%2F` : null,
      problem: rows.some((row) => row.problem),
      rows,
    };
  });

  // a group that needs attention comes first; cabinets come before devices that are not placed on one
  return groups.sort(
    (left, right) =>
      Number(right.problem) - Number(left.problem) ||
      Number(right.cabinetId !== null) - Number(left.cabinetId !== null) ||
      collator.compare(left.name, right.name) ||
      collator.compare(left.id, right.id),
  );
}

const ALARM_LABELS: Readonly<Record<TelemetryAlarm, string>> = { high: "Вище межі", low: "Нижче межі" };

function ageLabel(ageMs: number): string {
  const minutes = Math.max(1, Math.round(ageMs / 60_000));
  if (minutes < 60) return `${minutes} хв тому`;
  return `${Math.round(minutes / 60)} год тому`;
}

/** The state in operator words. Freshness and alarm are both named when both apply. */
export function overviewSensorStateLabel(row: OverviewSensorRow, now: number): string {
  if (row.kind === "sensor_error") return "Помилка датчика";
  if (row.kind === "communication_error") return "Немає зв’язку";
  if (row.kind === "unknown") return "Якість невідома";
  const alarm = row.alarm ? ALARM_LABELS[row.alarm] : null;
  if (row.kind === "stale") {
    const age = row.capturedAtMs === null ? "" : ` · ${ageLabel(now - row.capturedAtMs)}`;
    return alarm ? `${alarm} · застаріло${age}` : `Застаріло${age}`;
  }
  return alarm ?? "Актуально";
}

/** Totals for the summary line above the list. */
export function overviewSensorSummary(groups: readonly OverviewSensorGroup[]): {
  total: number;
  current: number;
  stale: number;
  failed: number;
  alarms: number;
} {
  const rows = groups.flatMap((group) => group.rows);
  return {
    total: rows.length,
    current: rows.filter((row) => row.kind === "current").length,
    stale: rows.filter((row) => row.kind === "stale").length,
    failed: rows.filter((row) => row.kind !== "current" && row.kind !== "stale").length,
    alarms: rows.filter((row) => row.alarm !== null).length,
  };
}
