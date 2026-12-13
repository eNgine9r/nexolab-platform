import { AlertTriangle, Ban, CircleDashed, Clock3, ShieldAlert, Siren, Unplug, WifiOff } from "lucide-react";
import type { LucideIcon } from "lucide-react";

import type { RefrigerationSensor, SensorStatus } from "@/data/refrigeration";
import {
  MARKER_STATE_LABELS,
  compactSensorLabel,
  formatMarkerValue,
  markerState,
  type MarkerState,
  type MarkerStateKind,
} from "@/features/refrigeration/compact-sensor-label";

const STATUS_STATE: Record<SensorStatus, MarkerStateKind> = {
  normal: "live",
  warning: "warning",
  alarm: "alarm",
  "no-data": "no-data",
};

/**
 * #2273: the marker's state from its reading. Sensors built from live channels carry the telemetry quality; older
 * callers only have the coarse status, which keeps its meaning.
 */
export function sensorMarkerState(
  sensor: Pick<RefrigerationSensor, "temperatureC" | "status" | "quality">,
): MarkerState {
  if (sensor.quality !== undefined)
    return markerState({ value: sensor.temperatureC, quality: sensor.quality });
  const kind = STATUS_STATE[sensor.status];
  return { kind, label: MARKER_STATE_LABELS[kind] };
}

const STATE_ICON: Partial<Record<MarkerStateKind, LucideIcon>> = {
  warning: AlertTriangle,
  alarm: Siren,
  unverified: ShieldAlert,
  stale: Clock3,
  offline: WifiOff,
  fault: Ban,
  planned: Unplug,
  "no-data": CircleDashed,
};

/** The full, spoken description of a marker: name, value and state (never colour alone). */
export function sensorMarkerDescription(sensor: RefrigerationSensor): string {
  const state = sensorMarkerState(sensor);
  const value = formatMarkerValue(sensor.temperatureC, sensor.unit);
  return `${sensor.label.trim() || sensor.id}: ${value === "—" ? "немає значення" : value}, ${state.label.toLowerCase()}`;
}

/**
 * #2273 (SL-01): the two lines of a scheme marker — the compact name and the current value, the value first in weight.
 * A state other than «Актуально» also shows an icon, so it does not depend on colour.
 */
export function SensorMarkerContent({ sensor }: { sensor: RefrigerationSensor }) {
  const state = sensorMarkerState(sensor);
  const Icon = STATE_ICON[state.kind];
  return (
    <>
      <span className="block max-w-[9ch] truncate text-[7px] leading-tight font-semibold tracking-wide opacity-90">
        {compactSensorLabel(sensor.label) || sensor.id}
      </span>
      <span className="flex items-center justify-center gap-0.5 text-[10px] leading-tight font-bold whitespace-nowrap tabular-nums">
        {Icon ? <Icon aria-hidden="true" className="h-2 w-2 shrink-0" strokeWidth={2.5} /> : null}
        {formatMarkerValue(sensor.temperatureC, sensor.unit)}
      </span>
    </>
  );
}
