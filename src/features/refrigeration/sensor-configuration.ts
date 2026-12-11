import { autoChannelName } from "@/features/charts/operator-names";
import type { RefrigerationSensor, SensorSide, SensorStatus } from "@/data/refrigeration";
import type { MeasurementChannel } from "@/features/refrigeration/climate-catalog-repository";
import type {
  AvailableSensor,
  SensorBinding,
  SensorConfigurationItem,
} from "@/features/refrigeration/equipment-lifecycle-repository";
import type { LayoutPlacement, NormalizedPoint } from "@/features/refrigeration/layout-editor";

export type StagedSensorConfiguration = RefrigerationSensor & {
  slotKey: string;
  metric: string;
  unit: string;
  automaticLabelSource?: "channel_id_fallback" | "physical_inventory";
};

export const MAX_SENSOR_SLOT_CAPACITY = 48;
const GOOD_TELEMETRY_QUALITIES = new Set(["good", "ok", "valid"]);

export function buildStagedSensorConfiguration(
  bindings: readonly SensorBinding[],
  channels: readonly AvailableSensor[],
  placements: readonly LayoutPlacement[],
): StagedSensorConfiguration[] {
  const channelById = new Map(channels.map((channel) => [channel.channelId, channel]));
  const placementById = new Map(placements.map((placement) => [placement.sensorId, placement]));

  return bindings
    .filter((binding) => binding.unboundAt === null)
    .map((binding) => {
      const channel = channelById.get(binding.channelId);
      const placement =
        placementById.get(binding.channelId) ??
        defaultPlacement(binding.side, binding.shelf, binding.position);
      return {
        id: binding.channelId,
        slotKey: binding.slotKey,
        label: binding.label,
        automaticLabelSource: automaticLabelSourceForBinding(binding, channel),
        name: sensorName(channel, binding.channelId),
        side: binding.side,
        shelf: binding.shelf,
        position: binding.position,
        x: placement.x,
        y: placement.y,
        temperatureC: channel?.latestValue ?? null,
        status: statusFromQuality(channel),
        quality: channel ? channel.quality : null,
        updatedAt: channel?.capturedAt ?? binding.boundAt,
        trend:
          channel?.latestValue === null || channel?.latestValue === undefined ? [] : [channel.latestValue],
        metric: channel?.metric ?? "temperature",
        unit: channel?.unit ?? "degC",
      };
    })
    .sort(compareStagedSensors);
}

export function addChannelToConfiguration(
  current: readonly StagedSensorConfiguration[],
  channel: AvailableSensor,
  totalSlots: number,
  equipmentId?: string,
): StagedSensorConfiguration[] {
  if (current.some((sensor) => sensor.id === channel.channelId)) return [...current];
  const conflict = channelPlacementConflict(channel, equipmentId);
  if (conflict) throw new Error(conflict);
  const slot = firstAvailableSlot(current, totalSlots);
  if (!slot) throw new Error("Усі доступні позиції датчиків уже зайняті.");
  const placement = defaultPlacement(slot.side, slot.shelf, slot.position);
  const sensor: StagedSensorConfiguration = {
    id: channel.channelId,
    slotKey: slot.slotKey,
    label: defaultMarkerLabel(channel),
    automaticLabelSource: channel.inventoryNumber?.trim() ? "physical_inventory" : "channel_id_fallback",
    name: sensorName(channel, channel.channelId),
    side: slot.side,
    shelf: slot.shelf,
    position: slot.position,
    x: placement.x,
    y: placement.y,
    temperatureC: channel.latestValue,
    status: statusFromQuality(channel),
    quality: channel.quality,
    updatedAt: channel.capturedAt,
    trend: channel.latestValue === null ? [] : [channel.latestValue],
    metric: channel.metric,
    unit: channel.unit,
  };
  return [...current, sensor].sort(compareStagedSensors);
}

export function replaceConfiguredChannel(
  current: readonly StagedSensorConfiguration[],
  sensorId: string,
  channel: AvailableSensor,
  equipmentId?: string,
): StagedSensorConfiguration[] {
  if (channel.channelId !== sensorId && current.some((sensor) => sensor.id === channel.channelId)) {
    throw new Error("Цей датчик уже використовується на схемі.");
  }
  const conflict = channelPlacementConflict(channel, equipmentId);
  if (channel.channelId !== sensorId && conflict) throw new Error(conflict);
  return current
    .map((sensor) => {
      if (sensor.id !== sensorId) return sensor;
      return {
        ...sensor,
        id: channel.channelId,
        automaticLabelSource: undefined,
        name: sensorName(channel, channel.channelId),
        temperatureC: channel.latestValue,
        status: statusFromQuality(channel),
        quality: channel.quality,
        updatedAt: channel.capturedAt,
        trend: channel.latestValue === null ? [] : [channel.latestValue],
        metric: channel.metric,
        unit: channel.unit,
      };
    })
    .sort(compareStagedSensors);
}

export function updateConfiguredSensor(
  current: readonly StagedSensorConfiguration[],
  sensorId: string,
  patch: Partial<
    Pick<StagedSensorConfiguration, "label" | "side" | "shelf" | "position" | "automaticLabelSource">
  >,
): StagedSensorConfiguration[] {
  return current
    .map((sensor) => {
      if (sensor.id !== sensorId) return sensor;
      const side = patch.side ?? sensor.side;
      const shelf = patch.shelf ?? sensor.shelf;
      const position = patch.position ?? sensor.position;
      const slotKey = slotKeyFor(side, shelf, position);
      const conflict = current.some(
        (candidate) => candidate.id !== sensorId && candidate.slotKey === slotKey,
      );
      if (conflict) throw new Error("Вибрана позиція вже зайнята іншим датчиком.");
      const labelPatched = Object.prototype.hasOwnProperty.call(patch, "label");
      return {
        ...sensor,
        ...patch,
        automaticLabelSource: labelPatched
          ? Object.prototype.hasOwnProperty.call(patch, "automaticLabelSource")
            ? patch.automaticLabelSource
            : undefined
          : sensor.automaticLabelSource,
        side,
        shelf,
        position,
        slotKey,
      };
    })
    .sort(compareStagedSensors);
}

export function removeConfiguredSensor(
  current: readonly StagedSensorConfiguration[],
  sensorId: string,
): StagedSensorConfiguration[] {
  return current.filter((sensor) => sensor.id !== sensorId);
}

export function restoreRemovedConfiguredSensor(
  current: readonly StagedSensorConfiguration[],
  removed: StagedSensorConfiguration,
  totalSlots: number,
  channels: readonly AvailableSensor[],
  equipmentId: string,
): StagedSensorConfiguration[] {
  if (current.some((sensor) => sensor.id === removed.id)) {
    throw new Error("Цей канал уже є на схемі. Перевірте поточні маркери.");
  }
  if (current.length >= sensorSlotCapacity(totalSlots)) {
    throw new Error("На схемі немає вільного місця для відновлення маркера.");
  }
  const channel = channels.find((candidate) => candidate.channelId === removed.id);
  if (channel && channelPlacementConflict(channel, equipmentId)) {
    throw new Error("Канал уже прив’язаний до іншого обладнання. Маркер не відновлено.");
  }
  const conflict = current.some(
    (sensor) =>
      sensor.slotKey === removed.slotKey ||
      (sensor.side === removed.side &&
        sensor.shelf === removed.shelf &&
        sensor.position === removed.position),
  );
  if (conflict) throw new Error("Вибрана позиція вже зайнята іншим датчиком.");
  return [...current, removed].sort(compareStagedSensors);
}

export function moveConfiguredSensor(
  current: readonly StagedSensorConfiguration[],
  sensorId: string,
  x: number,
  y: number,
): StagedSensorConfiguration[] {
  return current.map((sensor) =>
    sensor.id === sensorId ? { ...sensor, x: clampCoordinate(x), y: clampCoordinate(y) } : sensor,
  );
}

export function configurationPayload(
  configuration: readonly StagedSensorConfiguration[],
): SensorConfigurationItem[] {
  return configuration.map((sensor) => ({
    slotKey: sensor.slotKey,
    channelId: sensor.id,
    label: sensor.label.trim(),
    side: sensor.side,
    shelf: sensor.shelf,
    position: sensor.position,
    x: sensor.x,
    y: sensor.y,
  }));
}

export function configurationsEqual(
  first: readonly StagedSensorConfiguration[],
  second: readonly StagedSensorConfiguration[],
): boolean {
  if (first.length !== second.length) return false;
  const secondById = new Map(second.map((sensor) => [sensor.id, sensor]));
  return first.every((sensor) => {
    const candidate = secondById.get(sensor.id);
    return Boolean(
      candidate &&
      candidate.slotKey === sensor.slotKey &&
      candidate.label === sensor.label &&
      candidate.side === sensor.side &&
      candidate.shelf === sensor.shelf &&
      candidate.position === sensor.position &&
      Math.abs(candidate.x - sensor.x) < 0.000001 &&
      Math.abs(candidate.y - sensor.y) < 0.000001,
    );
  });
}

export function attachPhysicalSensorInventory(
  channels: readonly AvailableSensor[],
  catalogChannels: readonly MeasurementChannel[],
): AvailableSensor[] {
  const inventoryByChannel = new Map(
    catalogChannels.map((channel) => [
      channel.channelId,
      channel.physicalSensors.length === 1 ? (channel.physicalSensors[0]?.inventoryNumber ?? null) : null,
    ]),
  );
  return channels.map((channel) => ({
    ...channel,
    inventoryNumber: inventoryByChannel.get(channel.channelId) ?? channel.inventoryNumber ?? null,
  }));
}

export function refreshStagedSensorChannelMetadata(
  current: readonly StagedSensorConfiguration[],
  channels: readonly AvailableSensor[],
): StagedSensorConfiguration[] {
  const channelById = new Map(channels.map((channel) => [channel.channelId, channel]));
  return current.map((sensor) => {
    const channel = channelById.get(sensor.id);
    if (!channel) return sensor;
    const inventoryNumber = channel.inventoryNumber?.trim();
    const promoteFallbackLabel =
      sensor.automaticLabelSource === "channel_id_fallback" &&
      sensor.label === sensor.id &&
      Boolean(inventoryNumber);
    const reconstructPhysicalInventorySource =
      sensor.automaticLabelSource === undefined &&
      Boolean(inventoryNumber) &&
      sensor.label === inventoryNumber;
    return {
      ...sensor,
      label: promoteFallbackLabel ? inventoryNumber! : sensor.label,
      automaticLabelSource:
        promoteFallbackLabel || reconstructPhysicalInventorySource
          ? "physical_inventory"
          : sensor.automaticLabelSource,
      name: sensorName(channel, sensor.id),
      temperatureC: channel.latestValue,
      status: statusFromQuality(channel),
      quality: channel.quality,
      updatedAt: channel.capturedAt,
      trend: channel.latestValue === null ? [] : [channel.latestValue],
      metric: channel.metric,
      unit: channel.unit,
    };
  });
}

export function sensorSlotCapacity(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return MAX_SENSOR_SLOT_CAPACITY;
  return Math.min(MAX_SENSOR_SLOT_CAPACITY, Math.max(1, Math.trunc(value)));
}

export function availableSensorSnapPoints(
  current: readonly StagedSensorConfiguration[],
  totalSlots: number,
): NormalizedPoint[] {
  const usedSlots = new Set(current.map((sensor) => sensor.slotKey));
  const occupiedPoints = current.map(({ x, y }) => ({ x, y }));
  const points: NormalizedPoint[] = [];

  for (let index = 0; index < sensorSlotCapacity(totalSlots); index += 1) {
    const slot = slotForIndex(index);
    if (usedSlots.has(slot.slotKey)) continue;
    const placement = defaultPlacement(slot.side, slot.shelf, slot.position);
    const point = { x: placement.x, y: placement.y };
    if (occupiedPoints.some((occupied) => pointsEqual(occupied, point))) continue;
    points.push(point);
  }

  return points;
}

export function unusedClimateChamberChannels(
  channels: readonly AvailableSensor[],
  configuration: readonly StagedSensorConfiguration[],
): AvailableSensor[] {
  const used = new Set(configuration.map((sensor) => sensor.id));
  return channels.filter((channel) => !used.has(channel.channelId));
}

export function selectableReplacementChannels(
  channels: readonly AvailableSensor[],
  configuration: readonly StagedSensorConfiguration[],
  sensorId: string,
): AvailableSensor[] {
  const usedByOther = new Set(
    configuration.filter((sensor) => sensor.id !== sensorId).map((sensor) => sensor.id),
  );
  return channels.filter((channel) => !usedByOther.has(channel.channelId));
}

export function channelPlacementConflict(channel: AvailableSensor, equipmentId?: string): string | null {
  if (!channel.isBound || channel.boundEquipmentId === equipmentId) return null;
  const target = channel.boundEquipmentId ?? "іншому обладнанні";
  const slot = channel.boundSlotKey ? ` · позиція ${channel.boundSlotKey}` : "";
  return `Канал ${channel.channelId} уже розміщений на ${target}${slot}.`;
}

/** #2031: operator wording of a channel's telemetry state; consumers compare against these constants. */
export const CHANNEL_TELEMETRY_LABELS = {
  live: "Актуально",
  stale: "Дані застаріли",
  offline: "Немає зв’язку",
  fault: "Помилка датчика",
  planned: "Запланований",
  noData: "Немає даних",
} as const;

export function channelTelemetryLabel(channel: AvailableSensor, now = Date.now()): string {
  const quality = channel.quality.trim().toLowerCase();
  if (quality === "stale") return CHANNEL_TELEMETRY_LABELS.stale;
  if (channel.latestValue === null) {
    if (quality.includes("offline") || quality.includes("communication")) {
      return CHANNEL_TELEMETRY_LABELS.offline;
    }
    if (quality.includes("sensor") || quality.includes("fault") || quality.includes("error")) {
      return CHANNEL_TELEMETRY_LABELS.fault;
    }
    if (quality.includes("planned")) {
      return CHANNEL_TELEMETRY_LABELS.planned;
    }
    return CHANNEL_TELEMETRY_LABELS.noData;
  }
  if (!GOOD_TELEMETRY_QUALITIES.has(quality)) return CHANNEL_TELEMETRY_LABELS.stale;
  const capturedAt = Date.parse(channel.capturedAt);
  if (!Number.isFinite(capturedAt) || capturedAt > now + 30_000 || now - capturedAt > 30_000) {
    return CHANNEL_TELEMETRY_LABELS.stale;
  }
  return CHANNEL_TELEMETRY_LABELS.live;
}

export function channelWithCurrentReading(channel: AvailableSensor, now: number): AvailableSensor {
  if (channel.latestValue === null || channel.sampleValidUntil == null) return channel;
  if (channel.quality !== "stale" && Date.parse(channel.sampleValidUntil) > now) return channel;
  return { ...channel, latestValue: null, quality: "stale" };
}

function firstAvailableSlot(
  current: readonly StagedSensorConfiguration[],
  totalSlots: number,
): { slotKey: string; side: SensorSide; shelf: number; position: number } | null {
  const used = new Set(current.map((sensor) => sensor.slotKey));
  for (let index = 0; index < sensorSlotCapacity(totalSlots); index += 1) {
    const slot = slotForIndex(index);
    if (!used.has(slot.slotKey)) return slot;
  }
  return null;
}

function slotForIndex(index: number): {
  slotKey: string;
  side: SensorSide;
  shelf: number;
  position: number;
} {
  const side: SensorSide = index < 24 ? "front" : "rear";
  const localIndex = index % 24;
  const shelf = Math.floor(localIndex / 6) + 1;
  const position = (localIndex % 6) + 1;
  return { slotKey: slotKeyFor(side, shelf, position), side, shelf, position };
}

function slotKeyFor(side: SensorSide, shelf: number, position: number): string {
  const localIndex = (shelf - 1) * 6 + position;
  return `${side}-${String(localIndex).padStart(2, "0")}`;
}

function defaultPlacement(side: SensorSide, shelf: number, position: number): LayoutPlacement {
  const column = position - 1;
  const xBase = 0.17 + column * 0.13;
  const yBase = 0.21 + (shelf - 1) * 0.205;
  const rearOffset = side === "rear" ? 0.032 : -0.032;
  return {
    sensorId: "",
    x: Math.min(0.94, xBase + rearOffset),
    y: Math.min(0.91, yBase + (side === "rear" ? 0.055 : 0)),
  };
}

export function defaultMarkerLabel(channel: Pick<AvailableSensor, "channelId" | "inventoryNumber">): string {
  return channel.inventoryNumber?.trim() || channel.channelId;
}

function automaticLabelSourceForBinding(
  binding: SensorBinding,
  channel: AvailableSensor | undefined,
): StagedSensorConfiguration["automaticLabelSource"] {
  const inventoryNumber = channel?.inventoryNumber?.trim();
  if (inventoryNumber && binding.label === inventoryNumber) return "physical_inventory";
  if (binding.label === binding.channelId) return "channel_id_fallback";
  return undefined;
}

function sensorName(channel: AvailableSensor | undefined, channelId: string): string {
  // #1852: the short automatic name; the channel ID stays the sensor's identity
  return channel ? autoChannelName({ channelId, metric: channel.metric }) : channelId;
}

function statusFromQuality(channel: AvailableSensor | undefined): SensorStatus {
  if (!channel || channel.latestValue === null) return "no-data";
  const quality = channel.quality.toLowerCase();
  if (quality.includes("alarm") || quality.includes("error")) return "alarm";
  if (quality.includes("warning") || quality.includes("uncertain")) return "warning";
  return "normal";
}

function compareStagedSensors(first: StagedSensorConfiguration, second: StagedSensorConfiguration): number {
  return (
    first.side.localeCompare(second.side) ||
    first.shelf - second.shelf ||
    first.position - second.position ||
    first.id.localeCompare(second.id)
  );
}

function pointsEqual(first: NormalizedPoint, second: NormalizedPoint): boolean {
  return Math.abs(first.x - second.x) < 0.000001 && Math.abs(first.y - second.y) < 0.000001;
}

function clampCoordinate(value: number): number {
  return Math.min(1, Math.max(0, value));
}
