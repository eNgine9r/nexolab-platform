import { chartSeriesKey, type ChartSeries, type ChartSeriesIdentity } from "./domain";

export type ChartPhysicalQuantity =
  | "temperature"
  | "humidity"
  | "pressure"
  | "voltage"
  | "current"
  | "active_power"
  | "frequency"
  | "power_factor"
  | "cumulative_energy"
  | "unknown";

export interface ChartUnitGroup {
  id: string;
  nativeUnit: string;
  physicalQuantity: ChartPhysicalQuantity;
  series: readonly ChartSeriesIdentity[];
}

export interface ApprovedChartUnitConversionContract {
  id: string;
  fromNativeUnit: string;
  toNativeUnit: string;
  factor: number;
  offset: number;
  approved: true;
}

export const MAX_CHART_Y_AXES = 5;
export const CHART_Y_AXIS_OFFSET_PX = 56;

export interface ChartYAxis {
  id: string;
  nativeUnit: string;
  physicalQuantity: ChartPhysicalQuantity;
  order: number;
  position: "left" | "right";
  offset: number;
  seriesKeys: readonly string[];
}

export interface ChartYAxisModel {
  allAxes: readonly ChartYAxis[];
  visibleAxes: readonly ChartYAxis[];
  axisIdBySeriesKey: ReadonlyMap<string, string>;
}

const UNIT_QUANTITIES: Readonly<Record<string, ChartPhysicalQuantity>> = {
  "°C": "temperature",
  "°F": "temperature",
  "%RH": "humidity",
  Pa: "pressure",
  kPa: "pressure",
  bar: "pressure",
  V: "voltage",
  A: "current",
  W: "active_power",
  kW: "active_power",
  Hz: "frequency",
  PF: "power_factor",
  kWh: "cumulative_energy",
  Wh: "cumulative_energy",
};

/**
 * #2121: one unit vocabulary on screen. Chart axes, the legend, the cursor read-out, statistics and names use the
 * same words. CSV/XLSX files and API contracts keep the machine codes; identities and axis grouping never change.
 */
const DISPLAY_UNITS: Readonly<Record<string, string>> = {
  degC: "°C",
  degF: "°F",
  W: "Вт",
  kW: "кВт",
  Wh: "Вт·год",
  kWh: "кВт·год",
  V: "В",
  mV: "мВ",
  A: "А",
  mA: "мА",
  uA: "мкА",
  Hz: "Гц",
  var: "вар",
  kvar: "квар",
  VA: "ВА",
  kVA: "кВА",
  bar: "бар",
  kPa: "кПа",
  Pa: "Па",
  rpm: "об/хв",
  bitfield: "біти",
  percent: "%",
};

/** The power factor has no unit: its value is a bare number and its axis is captioned with the sign. */
const DIMENSIONLESS_AXIS_LABELS: Readonly<Record<string, string>> = { ratio: "cos φ", PF: "cos φ" };

/** Presentation label for a telemetry unit code (identity and data are never changed). Never empty. */
export function displayUnit(nativeUnit: string): string {
  return DISPLAY_UNITS[nativeUnit] ?? nativeUnit;
}

/** The unit printed after a value: empty for a dimensionless quantity, so no «ratio» follows the number. */
export function valueUnitLabel(nativeUnit: string): string {
  return nativeUnit in DIMENSIONLESS_AXIS_LABELS ? "" : displayUnit(nativeUnit);
}

/** Caption of a value axis: the unit, or «cos φ» for the power factor. */
export function axisUnitLabel(nativeUnit: string): string {
  return DIMENSIONLESS_AXIS_LABELS[nativeUnit] ?? displayUnit(nativeUnit);
}

/** A formatted value with its unit; a dimensionless value stays a bare number. */
export function valueWithUnit(value: string, nativeUnit: string): string {
  const unit = valueUnitLabel(nativeUnit);
  return unit ? `${value} ${unit}` : value;
}

function quantity(identity: ChartSeriesIdentity): ChartPhysicalQuantity {
  const unitQuantity = UNIT_QUANTITIES[identity.nativeUnit];
  if (unitQuantity) return unitQuantity;
  const metric = identity.metric.toLowerCase();
  if (metric.includes("temperature")) return "temperature";
  if (metric.includes("humidity")) return "humidity";
  if (metric.includes("pressure")) return "pressure";
  if (metric.includes("voltage")) return "voltage";
  if (metric.includes("current")) return "current";
  if (metric.includes("frequency")) return "frequency";
  if (metric.includes("power_factor")) return "power_factor";
  if (metric.includes("energy")) return "cumulative_energy";
  if (metric.includes("power")) return "active_power";
  return "unknown";
}

function groupKey(identity: ChartSeriesIdentity): string {
  const physicalQuantity = quantity(identity);
  const conservativeMetric = physicalQuantity === "unknown" ? `:${identity.metric}` : "";
  return `${physicalQuantity}:${identity.nativeUnit}${conservativeMetric}`;
}

export function chartYAxisId(identity: ChartSeriesIdentity): string {
  return groupKey(identity);
}

export function groupCompatibleChartUnits(identities: readonly ChartSeriesIdentity[]): ChartUnitGroup[] {
  const groups = new Map<string, ChartSeriesIdentity[]>();
  for (const identity of identities) {
    const key = groupKey(identity);
    groups.set(key, [...(groups.get(key) ?? []), identity]);
  }
  return [...groups.entries()]
    .sort(([left], [right]) => left.localeCompare(right, "en"))
    .map(([id, series]) => ({
      id,
      nativeUnit: series[0].nativeUnit,
      physicalQuantity: quantity(series[0]),
      series: [...series].sort((left, right) => chartSeriesKey(left).localeCompare(chartSeriesKey(right))),
    }));
}

export function buildChartYAxisModel(series: readonly ChartSeries[]): ChartYAxisModel {
  const groups = groupCompatibleChartUnits(series.map((item) => item.identity));
  const visibleSeriesKeys = new Set(
    series.filter((item) => item.visible).map((item) => chartSeriesKey(item.identity)),
  );
  const axisIdBySeriesKey = new Map<string, string>();
  const allAxes = groups.map((group, order): ChartYAxis => {
    const seriesKeys = group.series.map(chartSeriesKey);
    for (const seriesKey of seriesKeys) axisIdBySeriesKey.set(seriesKey, group.id);
    return {
      id: group.id,
      nativeUnit: group.nativeUnit,
      physicalQuantity: group.physicalQuantity,
      order,
      position: order % 2 === 0 ? "left" : "right",
      offset: Math.floor(order / 2) * CHART_Y_AXIS_OFFSET_PX,
      seriesKeys,
    };
  });
  const visibleAxes = allAxes.filter((axis) => axis.seriesKeys.some((key) => visibleSeriesKeys.has(key)));
  if (visibleAxes.length > MAX_CHART_Y_AXES) {
    throw new Error(`Chart scene exceeds the ${MAX_CHART_Y_AXES}-axis readability limit`);
  }
  return { allAxes, visibleAxes, axisIdBySeriesKey };
}

export function partitionChartSeriesByAxisBudget(
  series: readonly ChartSeries[],
  maximumAxes = MAX_CHART_Y_AXES,
): ChartSeries[][] {
  if (!Number.isInteger(maximumAxes) || maximumAxes < 1) {
    throw new Error("Chart axis budget must be a positive integer");
  }
  const axisIdsInFirstOccurrenceOrder = [...new Set(series.map((item) => chartYAxisId(item.identity)))];
  if (axisIdsInFirstOccurrenceOrder.length <= maximumAxes) return [[...series]];

  const partitions: ChartSeries[][] = [];
  for (let start = 0; start < axisIdsInFirstOccurrenceOrder.length; start += maximumAxes) {
    const axisIds = new Set(axisIdsInFirstOccurrenceOrder.slice(start, start + maximumAxes));
    partitions.push(series.filter((item) => axisIds.has(chartYAxisId(item.identity))));
  }
  return partitions.filter((partition) => partition.length > 0);
}
