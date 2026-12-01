import type { AvailableSensor } from "./equipment-lifecycle-repository";
import { channelTelemetryLabel } from "./sensor-configuration";

/**
 * #1962/#1963 (pilot monitoring): one rule for every sensor picker (cabinet panel and scheme editor).
 * Connected instruments come first. A legacy catalog channel (an old numbered KK1/KK2 probe, no commissioned
 * controller) without a reading for a day is listed as inactive and hidden by default — never deleted, never
 * treated as permanently retired, and one click away. A commissioned instrument that is offline stays a current
 * choice with its honest state, because it is a real device that may come back.
 */
export interface PartitionedChannels {
  current: AvailableSensor[];
  inactive: AvailableSensor[];
}

/** A legacy channel silent for longer than this is old inventory, not a short outage. */
export const INACTIVE_LEGACY_AFTER_MS = 24 * 60 * 60 * 1000;

export function isInactiveLegacyChannel(channel: AvailableSensor, now: number): boolean {
  if (channel.controllerLabel?.trim()) return false;
  if (channelTelemetryLabel(channel, now) === "Live") return false;
  const capturedAt = Date.parse(channel.capturedAt);
  // no reading at all, or nothing for a day: hidden by default (still listed on request, never deleted)
  return (
    channel.latestValue === null ||
    !Number.isFinite(capturedAt) ||
    now - capturedAt > INACTIVE_LEGACY_AFTER_MS
  );
}

export function partitionPickerChannels(
  channels: readonly AvailableSensor[],
  now: number,
): PartitionedChannels {
  const current: AvailableSensor[] = [];
  const inactive: AvailableSensor[] = [];
  for (const channel of channels) (isInactiveLegacyChannel(channel, now) ? inactive : current).push(channel);
  return { current, inactive };
}

/** Why a sensor cannot be added here, naming the other cabinet when its name is known. */
export function boundElsewhereReason(
  channel: Pick<AvailableSensor, "isBound" | "boundEquipmentId">,
  equipmentId: string,
  equipmentNames?: ReadonlyMap<string, string>,
): string | null {
  if (!channel.isBound || !channel.boundEquipmentId || channel.boundEquipmentId === equipmentId) return null;
  const name = equipmentNames?.get(channel.boundEquipmentId);
  return name
    ? `Уже використовується на вітрині «${name}». Спершу приберіть його звідти.`
    : "Уже використовується на іншій вітрині. Спершу приберіть його звідти.";
}
