import { autoChannelName, metricLabel, sensorLabel, unitLabel } from "@/features/charts/operator-names";

import type { AvailableSensor, SensorBinding } from "./equipment-lifecycle-repository";
import { boundElsewhereReason, isInactiveLegacyChannel } from "./sensor-picker";
import {
  addChannelToConfiguration,
  CHANNEL_TELEMETRY_LABELS,
  channelTelemetryLabel,
  removeConfiguredSensor,
  updateConfiguredSensor,
  type StagedSensorConfiguration,
} from "./sensor-configuration";

/**
 * #1954 (pilot monitoring, #1950): the cabinet's sensors as an operator sees them — name, current value, last
 * measurement and an honest state — and the changes an operator makes without the layout editor. Changes go through
 * the same sensor configuration as the Схема editor (default positions), so both views stay consistent; telemetry
 * and its history are keyed by channel and never change when a sensor is renamed.
 */

export type CabinetSensorState = "live" | "stale" | "offline" | "no_data" | "fault";

export interface CabinetSensorRow {
  channelId: string;
  slotKey: string;
  label: string;
  metricLabel: string;
  value: number | null;
  unit: string;
  capturedAt: string | null;
  /** When the sensor was placed on this cabinet (a just-added sensor is not silent). */
  boundAt: string | null;
  state: CabinetSensorState;
}

export const CABINET_SENSOR_STATE_LABELS: Readonly<Record<CabinetSensorState, string>> = {
  live: "Актуально",
  stale: "Дані застаріли",
  offline: "Немає зв’язку",
  no_data: "Немає даних",
  fault: "Помилка датчика",
};

// #1852 (WP E): one label map for the whole application
export { metricLabel, unitLabel };

export function cabinetSensorState(channel: AvailableSensor | undefined, now: number): CabinetSensorState {
  if (!channel) return "no_data";
  const label = channelTelemetryLabel(channel, now);
  if (label === CHANNEL_TELEMETRY_LABELS.live) return "live";
  if (label === CHANNEL_TELEMETRY_LABELS.stale) return "stale";
  if (label === CHANNEL_TELEMETRY_LABELS.offline) return "offline";
  if (label === CHANNEL_TELEMETRY_LABELS.fault) return "fault";
  return "no_data";
}

export function cabinetSensorRows(
  bindings: readonly SensorBinding[],
  channels: readonly AvailableSensor[],
  now: number,
): CabinetSensorRow[] {
  const channelById = new Map(channels.map((channel) => [channel.channelId, channel]));
  return bindings
    .filter((binding) => binding.unboundAt === null)
    .map((binding) => {
      const channel = channelById.get(binding.channelId);
      const state = cabinetSensorState(channel, now);
      return {
        channelId: binding.channelId,
        slotKey: binding.slotKey,
        // #1852: a label still equal to the channel ID shows the short automatic name
        label: sensorLabel(binding.label, { channelId: binding.channelId, metric: channel?.metric ?? "" }),
        metricLabel: metricLabel(channel?.metric ?? ""),
        // a stale or missing reading is never shown as a current value
        value: state === "live" ? (channel?.latestValue ?? null) : null,
        unit: unitLabel(channel?.unit ?? ""),
        capturedAt: channel?.capturedAt ?? null,
        boundAt: binding.boundAt,
        state,
      };
    })
    .sort((left, right) => left.label.localeCompare(right.label, "uk-UA", { numeric: true }));
}

export interface AddableChannel {
  channel: AvailableSensor;
  /** Why it cannot be added (used on another cabinet), or null. */
  conflict: string | null;
  title: string;
}

export function addableChannels(
  channels: readonly AvailableSensor[],
  bindings: readonly SensorBinding[],
  equipmentId: string,
  equipmentNames?: ReadonlyMap<string, string>,
): AddableChannel[] {
  const bound = new Set(bindings.filter((binding) => binding.unboundAt === null).map((b) => b.channelId));
  return channels
    .filter((channel) => !bound.has(channel.channelId) && channel.selectable !== false)
    .map((channel) => ({
      channel,
      // #1962: explained by the other cabinet's name; never moved silently
      conflict: boundElsewhereReason(channel, equipmentId, equipmentNames),
      title: channelTitle(channel),
    }))
    .sort(
      (left, right) =>
        left.title.localeCompare(right.title, "uk-UA", { numeric: true }) ||
        left.channel.channelId.localeCompare(right.channel.channelId, "uk-UA", { numeric: true }),
    );
}

/** #1963: connected instruments first; silent legacy catalog channels only on request. */
export function addableChannelGroups(
  options: readonly AddableChannel[],
  now: number,
): { current: AddableChannel[]; inactive: AddableChannel[] } {
  const current: AddableChannel[] = [];
  const inactive: AddableChannel[] = [];
  for (const option of options)
    (isInactiveLegacyChannel(option.channel, now) ? inactive : current).push(option);
  return { current, inactive };
}

/** #1852: the operator's name of a channel offered for a cabinet; the channel ID is shown only as a detail. */
export function channelTitle(channel: AvailableSensor): string {
  const name =
    channel.displayName?.trim() || channel.controllerLabel?.trim() || channel.inventoryNumber?.trim();
  return name || autoChannelName(channel);
}

export type CabinetSensorChange =
  | { kind: "add"; channels: readonly AvailableSensor[] }
  | { kind: "rename"; channelId: string; label: string }
  | { kind: "remove"; channelId: string }
  /** #1989: take several sensors off the cabinet at once (their measurement history stays). */
  | { kind: "remove-many"; channelIds: readonly string[] };

export function applyCabinetSensorChange(
  current: readonly StagedSensorConfiguration[],
  change: CabinetSensorChange,
  options: { totalSlots: number; equipmentId: string },
): StagedSensorConfiguration[] {
  if (change.kind === "add") {
    return change.channels.reduce<StagedSensorConfiguration[]>(
      (next, channel) => {
        const added = addChannelToConfiguration(next, channel, options.totalSlots, options.equipmentId);
        // a friendly controller/display name is a better first label than the channel id
        const friendly = channel.displayName?.trim() || channel.controllerLabel?.trim();
        return friendly && !channel.inventoryNumber?.trim()
          ? updateConfiguredSensor(added, channel.channelId, { label: friendly.slice(0, 64) })
          : added;
      },
      [...current],
    );
  }
  if (change.kind === "rename") {
    const label = change.label.trim();
    if (!label) throw new Error("Назва датчика не може бути порожньою.");
    if ([...label].length > 128) throw new Error("Назва датчика — не більше 128 символів.");
    return updateConfiguredSensor(current, change.channelId, { label, automaticLabelSource: undefined });
  }
  if (change.kind === "remove-many") {
    return change.channelIds.reduce<StagedSensorConfiguration[]>(
      (next, channelId) => removeConfiguredSensor(next, channelId),
      [...current],
    );
  }
  return removeConfiguredSensor(current, change.channelId);
}

/** #1989: a bound sensor without a record for a day belongs to replaced or disconnected equipment. */
export const CABINET_SENSOR_SILENT_AFTER_MS = 24 * 60 * 60 * 1000;

export function silentCabinetSensors(rows: readonly CabinetSensorRow[], now: number): CabinetSensorRow[] {
  return rows.filter((row) => {
    if (row.state === "live") return false;
    // a sensor added less than a day ago is never offered for removal as silent for a day
    const times = [row.capturedAt, row.boundAt]
      .map((value) => (value ? Date.parse(value) : Number.NaN))
      .filter(Number.isFinite);
    return times.length === 0 || now - Math.max(...times) > CABINET_SENSOR_SILENT_AFTER_MS;
  });
}
