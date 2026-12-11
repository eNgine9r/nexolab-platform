import {
  autoDeviceName,
  uniqueSeriesNames,
  type CabinetMembership,
  type OperatorNameSources,
} from "@/features/charts/operator-names";
import { isLiveSampleFresh, resolveLiveFreshness } from "@/features/live/freshness";
import { liveChannelKey } from "@/features/live/live-telemetry";
import { isOutOfService, outOfServiceUntilMs } from "@/features/refrigeration/out-of-service";
import { isTemperatureProbeSample } from "@/lib/telemetry/temperature-channel";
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
export type OverviewSensorKind =
  | "current"
  | "stale"
  | "sensor_error"
  | "communication_error"
  | "unknown"
  /** #2186: the sensor is placed on a cabinet, and the server has no measurement of it to show. */
  | "no_data";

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
  /** The process alarm shown for the row; null while the cabinet's «Поза роботою» window pauses it. */
  alarm: TelemetryAlarm | null;
  /**
   * #2239: the reading is above or below its limit, and the flag is left out because the cabinet is declared
   * «Поза роботою». The value, its time and any sensor or connection fault are shown as usual.
   */
  alarmPaused?: boolean;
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
  /** #2239: the end of the cabinet's active «Поза роботою» window, in milliseconds; null when none is active. */
  outOfServiceUntilMs?: number | null;
  rows: OverviewSensorRow[];
}

export interface OverviewSensorOptions {
  sources?: OperatorNameSources;
  /** `${nodeId}/${channelId}` → the cabinet the sensor is placed on. */
  cabinets?: Readonly<Record<string, CabinetMembership>>;
  /** Newest valid reading of a series in the loaded history window. */
  lastValidFor?: (key: string) => { value: number; atMs: number } | null;
  /**
   * #2186 (acceptance A6, a partial reply): give it once a reply of the server has arrived. Every sensor that
   * is placed on a cabinet and has no row then gets one that says no measurement came, instead of silently
   * missing from the list. Left out, nothing is added — so placed sensors do not flash as silent while the
   * page is still loading.
   */
  placed?: {
    /** Every sample of the last reply, of any kind and age. */
    known: readonly TelemetrySample[];
    /** The channels the Overview may show; null or absent means all. */
    allowedChannelIds?: ReadonlySet<string> | null;
    /** Channels that have their own «being connected» row. */
    connectingChannelIds?: ReadonlySet<string>;
  };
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

/** #2239: the end of the cabinet's «Поза роботою» window while it is active, else null. */
function activeOutOfServiceUntilMs(
  cabinet: { outOfServiceUntil?: string | null } | undefined,
  now: number,
): number | null {
  if (!cabinet || !isOutOfService(cabinet.outOfServiceUntil, now)) return null;
  return outOfServiceUntilMs(cabinet.outOfServiceUntil);
}

/**
 * #2239: `${nodeId}/${channelId}` of every sensor whose cabinet is declared «Поза роботою» at `now`. The KPI
 * counts raw samples, not rows, so it takes the same set and leaves the same flags out.
 */
export function pausedAlarmChannels(
  cabinets: OperatorNameSources["cabinets"] | undefined,
  now: number,
): ReadonlySet<string> {
  const paused = new Set<string>();
  for (const [channel, cabinet] of Object.entries(cabinets ?? {})) {
    if (isOutOfService(cabinet.outOfServiceUntil, now)) paused.add(channel);
  }
  return paused;
}

export function overviewSensorGroups(
  samples: readonly TelemetrySample[],
  now: number,
  options: OverviewSensorOptions = {},
): OverviewSensorGroup[] {
  const { sources = {}, cabinets = {}, lastValidFor, placed } = options;
  const byGroup = new Map<
    string,
    { name: string; cabinetId: string | null; pausedUntilMs: number | null; samples: TelemetrySample[] }
  >();
  const shown = overviewTileSamples(samples, now);
  for (const sample of shown) {
    const cabinet = cabinets[`${sample.node_id}/${sample.channel_id}`];
    const id = cabinet ? `cabinet:${cabinet.id}` : `device:${sample.node_id}/${sample.equipment_id}`;
    const entry = byGroup.get(id) ?? {
      name: cabinet
        ? cabinet.name
        : sources.equipmentNames?.[sample.equipment_id]?.trim() || autoDeviceName(sample.equipment_id),
      cabinetId: cabinet?.id ?? null,
      pausedUntilMs: activeOutOfServiceUntilMs(cabinet, now),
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
        const paused = entry.pausedUntilMs !== null;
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
          // #2239: only the high/low flag is paused; a failed poll stays a problem
          alarm: paused ? null : sample.alarm,
          ...(paused && sample.alarm !== null ? { alarmPaused: true } : {}),
          problem: failed || (!paused && sample.alarm !== null),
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
      ...(entry.pausedUntilMs !== null ? { outOfServiceUntilMs: entry.pausedUntilMs } : {}),
      rows,
    };
  });

  if (placed) {
    for (const silent of silentPlacedSensors(shown, cabinets, sources, placed, lastValidFor)) {
      let group = groups.find((item) => item.id === `cabinet:${silent.cabinet.id}`);
      if (!group) {
        group = {
          id: `cabinet:${silent.cabinet.id}`,
          name: silent.cabinet.name,
          cabinetId: silent.cabinet.id,
          href: `/refrigeration/${encodeURIComponent(silent.cabinet.id)}?returnTo=%2F`,
          problem: true,
          ...(isOutOfService(silent.cabinet.outOfServiceUntil, now)
            ? { outOfServiceUntilMs: activeOutOfServiceUntilMs(silent.cabinet, now) }
            : {}),
          rows: [],
        };
        groups.push(group);
      }
      group.problem = true;
      group.rows.push(silent.row);
      group.rows.sort(
        (left, right) => collator.compare(left.name, right.name) || collator.compare(left.key, right.key),
      );
    }
  }

  // a group that needs attention comes first; cabinets come before devices that are not placed on one
  return groups.sort(
    (left, right) =>
      Number(right.problem) - Number(left.problem) ||
      Number(right.cabinetId !== null) - Number(left.cabinetId !== null) ||
      collator.compare(left.name, right.name) ||
      collator.compare(left.id, right.id),
  );
}

/**
 * #2186: the sensors that are placed on a cabinet but have no row. A channel that reports something other than a
 * temperature is not one of them; a channel with an old temperature sample keeps the time and value of it.
 */
function silentPlacedSensors(
  shown: readonly TelemetrySample[],
  cabinets: Readonly<Record<string, CabinetMembership>>,
  sources: OperatorNameSources,
  placed: NonNullable<OverviewSensorOptions["placed"]>,
  lastValidFor: OverviewSensorOptions["lastValidFor"],
): { cabinet: CabinetMembership; row: OverviewSensorRow }[] {
  const channelKey = (sample: Pick<TelemetrySample, "node_id" | "channel_id">) =>
    `${sample.node_id}/${sample.channel_id}`;
  const withRow = new Set(shown.map(channelKey));
  const known = new Map<string, { reportsTemperature: boolean; newest: TelemetrySample | null }>();
  for (const sample of placed.known) {
    const key = channelKey(sample);
    const entry = known.get(key) ?? { reportsTemperature: false, newest: null };
    if (isTemperatureProbeSample(sample)) {
      entry.reportsTemperature = true;
      if (!entry.newest || Date.parse(sample.captured_at) > Date.parse(entry.newest.captured_at)) {
        entry.newest = sample;
      }
    }
    known.set(key, entry);
  }

  const result: { cabinet: CabinetMembership; row: OverviewSensorRow }[] = [];
  for (const [key, cabinet] of Object.entries(cabinets)) {
    if (withRow.has(key)) continue;
    const separator = key.indexOf("/");
    if (separator <= 0) continue;
    const nodeId = key.slice(0, separator);
    const channelId = key.slice(separator + 1);
    if (placed.allowedChannelIds && !placed.allowedChannelIds.has(channelId)) continue;
    if (placed.connectingChannelIds?.has(channelId)) continue;
    const entry = known.get(key);
    if (entry && !entry.reportsTemperature) continue;
    const last = entry?.newest ?? null;
    const lastAtMs = last ? Date.parse(last.captured_at) : Number.NaN;
    // A sensor that measured before keeps the key of its series, so its history stays with it in the cabinet's
    // chart and its row links to that series; a sensor that never measured has no series yet.
    const seriesKey = last ? liveChannelKey(last) : null;
    const query = new URLSearchParams({ tab: "graphs", range: "24h", returnTo: "/" });
    result.push({
      cabinet,
      row: {
        key: seriesKey ?? `placed:${key}`,
        nodeId,
        channelId,
        name: sources.userNames?.[key]?.trim() || channelId,
        technical: channelId,
        kind: "no_data",
        value: null,
        unit: last?.unit ?? "",
        capturedAtMs: Number.isFinite(lastAtMs) ? lastAtMs : null,
        alarm: null,
        problem: true,
        // the newest sample when it is a measurement; else, as for any failed poll, the newest valid reading
        // of the loaded history
        lastValid:
          last && last.quality === "valid" && last.value !== null && Number.isFinite(lastAtMs)
            ? { value: last.value, atMs: lastAtMs }
            : seriesKey
              ? (lastValidFor?.(seriesKey) ?? null)
              : null,
        href: seriesKey
          ? cabinetSensorHistoryHref(cabinet.id, seriesKey)
          : // no series to preselect: the cabinet's charts for the same period
            `/refrigeration/${encodeURIComponent(cabinet.id)}?${query.toString()}`,
      },
    });
  }
  return result;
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
  if (row.kind === "no_data") return "Немає вимірів";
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
