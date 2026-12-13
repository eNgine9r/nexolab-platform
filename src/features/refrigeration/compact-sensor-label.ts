/**
 * #2273 (SL-01): presentation-only helpers for sensor markers on equipment schemes.
 *
 * The compact label is never an identity: the channel id, equipment id, bindings, history, alert rules and exports
 * keep using the stored identifiers. It is derived only from the operator's own name of the sensor (the stored
 * marker label or the physical sensor's inventory number) and **never** from a Modbus address or the address part of
 * a channel id — after an address move (#2261) the address no longer names the controller.
 */

/** «DIX-115-T01», «DIX115T1», «dix_115_t01», «DIX 115 T 1». */
const DIXELL_INVENTORY = /^\s*DIX[-_\s]?(\d{1,4})[-_\s]?T[-_\s]?(\d{1,2})\s*$/iu;

/** «К.115 · вхід 1», «K115 вхід 1», «К.115, вх. 1», «K.115 input 1», «К.115-1»; a separator is required. */
const DIXELL_MARKING =
  /^\s*[КK]\s*\.?\s*(\d{1,4})(?:\s*[·•,\-–—/]\s*|\s+)(?:(?:вхід|вх\.?|input|in|канал|ch\.?)\s*)?(?:№\s*)?(\d{1,2})\s*$/iu;

function positiveInteger(value: string): number | null {
  const number = Number.parseInt(value, 10);
  return Number.isSafeInteger(number) && number > 0 ? number : null;
}

/**
 * The compact form «115-1» of a Dixell sensor name, or `null` when the name carries no explicit controller
 * designation and input number.
 */
/** #2276: the Dixell controller number and input a confirmed designation names («DIX-115-T01» → 115, input 1). */
export function dixellReference(name: string): { controller: number; input: number } | null {
  const match = DIXELL_INVENTORY.exec(name) ?? DIXELL_MARKING.exec(name);
  if (!match) return null;
  const controller = positiveInteger(match[1]);
  const input = positiveInteger(match[2]);
  return controller === null || input === null ? null : { controller, input };
}

export function dixellCompactLabel(name: string): string | null {
  const reference = dixellReference(name);
  return reference ? `${reference.controller}-${reference.input}` : null;
}

/**
 * The label shown on a marker: the Dixell compact form when the operator's name carries one, otherwise that name
 * unchanged (other equipment keeps its own short or full name).
 */
export function compactSensorLabel(fullLabel: string): string {
  const label = fullLabel.trim();
  return dixellCompactLabel(label) ?? label;
}

export type MarkerStateKind =
  "live" | "warning" | "alarm" | "unverified" | "stale" | "offline" | "fault" | "planned" | "no-data";

export type MarkerState = { kind: MarkerStateKind; label: string };

/** Operator wording of each state; shared with the channel states of #2031 where they overlap. */
export const MARKER_STATE_LABELS: Record<MarkerStateKind, string> = {
  live: "Актуально",
  warning: "Попередження",
  alarm: "Тривога",
  unverified: "Недостовірне значення",
  stale: "Дані застаріли",
  offline: "Немає зв’язку",
  fault: "Помилка датчика",
  planned: "Не підключено",
  "no-data": "Немає даних",
};

/** The same good qualities as the channel states of #2031 (`sensor-configuration.ts`). */
const GOOD_QUALITIES = new Set(["good", "ok", "valid"]);

function state(kind: MarkerStateKind): MarkerState {
  return { kind, label: MARKER_STATE_LABELS[kind] };
}

/**
 * The state of one marker from its current reading. A missing value is never shown as 0: it is a state of its own.
 * The freshness decision itself stays where it is made (`channelWithCurrentReading` turns an expired reading into
 * `quality: "stale"` with no value); this function only names it.
 */
export function markerState(
  reading: { value: number | null; quality: string | null | undefined } | null,
): MarkerState {
  if (!reading) return state("no-data");
  const quality = (reading.quality ?? "").trim().toLowerCase();
  if (quality === "stale") return state("stale");
  if (reading.value === null) {
    if (quality.includes("offline") || quality.includes("communication")) return state("offline");
    if (quality.includes("sensor") || quality.includes("fault") || quality.includes("error"))
      return state("fault");
    if (quality.includes("planned") || quality.includes("disabled") || quality.includes("reserve")) {
      return state("planned");
    }
    return state("no-data");
  }
  if (quality.includes("alarm") || quality.includes("critical") || quality.includes("error"))
    return state("alarm");
  if (quality.includes("warning") || quality.includes("uncertain")) return state("warning");
  // only a recognised good quality is current; a value with another quality (for example `unknown` for an
  // out-of-range analog input) is shown, but never as «Актуально»
  return GOOD_QUALITIES.has(quality) ? state("live") : state("unverified");
}

const UNIT_SUFFIX: Record<string, string> = {
  degc: "°",
  "°c": "°",
  c: "°",
  percent: "%",
  "%": "%",
  "%rh": "%",
  bar: " бар",
  "bar(a)": " бар(а)",
  "bar(g)": " бар(н)",
  kpa: " кПа",
  pa: " Па",
  v: " В",
  a: " А",
  w: " Вт",
  kw: " кВт",
  kwh: " кВт·год",
  hz: " Гц",
};

/**
 * The value line of a marker: one decimal, the unit of the channel (temperature as «°»), «—» when there is no value.
 * Negative and three-digit values keep their sign and digits; nothing is truncated.
 */
export function formatMarkerValue(value: number | null, unit: string | null | undefined = "degC"): string {
  if (value === null || !Number.isFinite(value)) return "—";
  const key = (unit ?? "degC").trim().toLowerCase();
  const suffix = Object.hasOwn(UNIT_SUFFIX, key) ? UNIT_SUFFIX[key] : key ? ` ${unit!.trim()}` : "";
  const rounded = Math.abs(value) >= 1000 ? value.toFixed(0) : value.toFixed(1);
  // the same minus sign as everywhere else in the interface; «-0.0» is shown as «0.0»
  const text = Object.is(Number(rounded), -0) ? rounded.replace("-", "") : rounded;
  return `${text}${suffix}`;
}
