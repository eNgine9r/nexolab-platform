import { valueWithUnit } from "@/features/charts/units";
import { formatOperationalTimestamp } from "@/features/display-time/format";
import type { CommissionedEnergyMeter } from "@/features/energy/energy-commissioned-meters";
import type { TelemetrySample } from "@/lib/telemetry/types";

export const ENERGY_METERS = [
  {
    label: "W1",
    unitId: 200,
    equipmentId: "LE01MP-200",
    family: "le01mp",
    modelLabel: "F&F LE-01MP",
  },
  {
    label: "W2",
    unitId: 201,
    equipmentId: "LE01MP-201",
    family: "le01mp",
    modelLabel: "F&F LE-01MP",
  },
  {
    label: "W3",
    unitId: 202,
    equipmentId: "LE01MP-202",
    family: "le01mp",
    modelLabel: "F&F LE-01MP",
  },
  {
    label: "W4",
    unitId: 203,
    equipmentId: "LE01MP-203",
    family: "le01mp",
    modelLabel: "F&F LE-01MP",
  },
  {
    label: "SDM120M",
    unitId: 1,
    equipmentId: "SDM120M-1",
    family: "sdm120",
    modelLabel: "Eastron · SDM120M",
  },
] as const;

export const ENERGY_METRICS = [
  {
    id: "electrical.power.active",
    label: "Активна потужність",
    shortLabel: "P",
    expectedUnit: "W",
    digits: 0,
  },
  {
    id: "electrical.energy.active",
    label: "Накопичена активна енергія",
    shortLabel: "EΣ",
    expectedUnit: "kWh",
    digits: 2,
  },
  {
    id: "electrical.voltage",
    label: "Напруга",
    shortLabel: "U",
    expectedUnit: "V",
    digits: 1,
  },
  {
    id: "electrical.current",
    label: "Струм",
    shortLabel: "I",
    expectedUnit: "A",
    digits: 1,
  },
  {
    id: "electrical.frequency",
    label: "Частота",
    shortLabel: "f",
    expectedUnit: "Hz",
    digits: 1,
  },
  {
    id: "electrical.power.reactive",
    label: "Реактивна потужність",
    shortLabel: "Q",
    expectedUnit: "var",
    digits: 0,
  },
  {
    id: "electrical.power.apparent",
    label: "Повна потужність",
    shortLabel: "S",
    expectedUnit: "VA",
    digits: 0,
  },
  {
    id: "electrical.power_factor",
    label: "Коефіцієнт потужності",
    shortLabel: "PF",
    expectedUnit: "ratio",
    digits: 3,
  },
  {
    id: "temperature.internal",
    label: "Температура лічильника",
    shortLabel: "T",
    expectedUnit: "degC",
    digits: 0,
  },
] as const;

export type EnergyMetricId = (typeof ENERGY_METRICS)[number]["id"];
export type LegacyEnergyMeter = (typeof ENERGY_METERS)[number];
export type EnergyMeter = LegacyEnergyMeter | CommissionedEnergyMeter;
export type EnergySampleState =
  "live" | "stale" | "sensor_error" | "communication_error" | "unknown" | "empty";

const METRIC_ORDER = new Map<string, number>(ENERGY_METRICS.map((metric, index) => [metric.id, index]));

function canonicalUnit(unit: string): string {
  const normalized = unit.trim().toLowerCase();
  if (normalized === "°c" || normalized === "degc") return "degc";
  return normalized;
}

function energyMetricDefinition(metric: string) {
  return ENERGY_METRICS.find((definition) => definition.id === metric) ?? null;
}

function hasExpectedEnergyUnit(sample: TelemetrySample): boolean {
  const definition = energyMetricDefinition(sample.metric);
  return definition !== null && canonicalUnit(sample.unit) === canonicalUnit(definition.expectedUnit);
}

function meterByUnitId(unitId: number): LegacyEnergyMeter | null {
  return ENERGY_METERS.find((meter) => meter.unitId === unitId) ?? null;
}

export function resolveEnergyMeter(sample: TelemetrySample): LegacyEnergyMeter | null;
export function resolveEnergyMeter(
  sample: TelemetrySample,
  meters: readonly CommissionedEnergyMeter[],
): EnergyMeter | null;
export function resolveEnergyMeter(
  sample: TelemetrySample,
  meters: readonly CommissionedEnergyMeter[] = [],
): EnergyMeter | null {
  const scoped = meters.find(
    (meter) => meter.nodeId === sample.node_id && meter.equipmentId === sample.equipment_id,
  );
  if (scoped) return scoped;
  const normalizedEquipmentId = sample.equipment_id.trim().toUpperCase();
  const exact = ENERGY_METERS.find((meter) => meter.equipmentId.toUpperCase() === normalizedEquipmentId);
  if (exact) return exact;
  if (/^(?:LE01MP|SDM120M)-\d+$/.test(normalizedEquipmentId) || normalizedEquipmentId.startsWith("SDM120M:"))
    return null;

  // Compatibility fallback for older LE-01MP telemetry that may have lost the
  // equipment id but retained the canonical Unit-prefixed channel identity.
  const channelMatch = sample.channel_id.match(/^(20[0-3])(?:-|$)/);
  if (!channelMatch) return null;
  const meter = meterByUnitId(Number(channelMatch[1]));
  return meter?.family === "le01mp" ? meter : null;
}

export function energyMeterSupportsMetric(meter: EnergyMeter, metric: string): boolean {
  return meter.family !== "sdm120" || metric !== "temperature.internal";
}

export function energyMeterOrder(unitId: number): number {
  const index = ENERGY_METERS.findIndex((meter) => meter.unitId === unitId);
  return index === -1 ? Number.MAX_SAFE_INTEGER : index;
}

export function isEnergySample(
  sample: TelemetrySample,
  meters: readonly CommissionedEnergyMeter[] = [],
): boolean {
  const meter = resolveEnergyMeter(sample, meters);
  return meter !== null && energyMeterSupportsMetric(meter, sample.metric) && hasExpectedEnergyUnit(sample);
}

export function selectLatestEnergySamples(
  samples: readonly TelemetrySample[],
  meters: readonly CommissionedEnergyMeter[] = [],
): TelemetrySample[] {
  const latest = new Map<string, TelemetrySample>();

  for (const sample of samples) {
    const meter = resolveEnergyMeter(sample, meters);
    if (!meter || !energyMeterSupportsMetric(meter, sample.metric) || !hasExpectedEnergyUnit(sample)) {
      continue;
    }
    // A Unit ID and even a legacy equipment ID can exist on more than one node.
    // Keep node identity in the latest-sample key to prevent cross-node replacement.
    const key = JSON.stringify([sample.node_id, meter.equipmentId, sample.metric]);
    const current = latest.get(key);
    if (!current || Date.parse(current.captured_at) <= Date.parse(sample.captured_at)) {
      latest.set(key, sample);
    }
  }

  return [...latest.values()].sort((left, right) => {
    const leftMeter = resolveEnergyMeter(left, meters)?.unitId ?? Number.MAX_SAFE_INTEGER;
    const rightMeter = resolveEnergyMeter(right, meters)?.unitId ?? Number.MAX_SAFE_INTEGER;
    return (
      energyMeterOrder(leftMeter) - energyMeterOrder(rightMeter) ||
      (METRIC_ORDER.get(left.metric) ?? Number.MAX_SAFE_INTEGER) -
        (METRIC_ORDER.get(right.metric) ?? Number.MAX_SAFE_INTEGER)
    );
  });
}

/** Select only the explicit node and equipment identity, never a matching Unit alone. */
export function findEnergySampleForMeter(
  samples: readonly TelemetrySample[],
  nodeId: string,
  meter: EnergyMeter,
  metric: EnergyMetricId,
  meters: readonly CommissionedEnergyMeter[] = [],
): TelemetrySample | null {
  if ("nodeId" in meter && meter.nodeId !== nodeId) return null;
  return (
    selectLatestEnergySamples(samples, meters).find(
      (sample) =>
        sample.node_id === nodeId &&
        sample.metric === metric &&
        resolveEnergyMeter(sample, meters)?.equipmentId === meter.equipmentId,
    ) ?? null
  );
}

export function findEnergySample(
  samples: readonly TelemetrySample[],
  unitId: number,
  metric: EnergyMetricId,
): TelemetrySample | null {
  return (
    selectLatestEnergySamples(samples).find(
      (sample) => resolveEnergyMeter(sample)?.unitId === unitId && sample.metric === metric,
    ) ?? null
  );
}

export function energySampleState(
  sample: TelemetrySample | null,
  now: number = Date.now(),
  staleAfterMs = 30_000,
): EnergySampleState {
  if (!sample) return "empty";
  if (sample.quality === "sensor_error") return "sensor_error";
  if (sample.quality === "communication_error") return "communication_error";
  if (sample.quality === "unknown") return "unknown";
  const capturedAt = Date.parse(sample.captured_at);
  if (!Number.isFinite(capturedAt) || now - capturedAt > staleAfterMs) return "stale";
  return "live";
}

export function formatEnergyValue(sample: TelemetrySample | null): string {
  if (!sample || sample.quality !== "valid" || sample.value === null || !hasExpectedEnergyUnit(sample)) {
    return "—";
  }
  const definition = energyMetricDefinition(sample.metric);
  const digits = definition?.digits ?? 2;
  const value = new Intl.NumberFormat("uk-UA", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(sample.value);
  // #2121: the screen unit («Вт», «кВт·год»); the power factor is a bare number
  return valueWithUnit(value, definition?.expectedUnit ?? sample.unit);
}

export function formatCapturedAt(sample: TelemetrySample | null, displayTimeZone = "UTC"): string {
  if (!sample) return "Даних ще немає";
  const capturedAt = Date.parse(sample.captured_at);
  if (!Number.isFinite(capturedAt)) return "Некоректний час";
  return formatOperationalTimestamp(capturedAt, displayTimeZone);
}
