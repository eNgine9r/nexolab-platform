import type { TelemetrySample } from "@/lib/telemetry/types";

export const MAX_JOURNAL_BYTES = 256 * 1024;
export const DOORS = [1, 2, 3, 4, 5] as const;
export const STAND_NODE = /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/;
export function standFilter(organization: string) {
  if (!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(organization)) invalid();
  return { equipment_id: "iso23953-stand-" + organization, metric: "door_command" };
}
export type StandZone = "UTC" | "Europe/Kyiv";
export type DoorCommand = { id: string; door: number; at: number; open: boolean };
export type DoorJournal = {
  events: DoorCommand[];
  counters?: number[];
  limited: boolean;
};

function invalid(): never {
  throw new Error("Некоректний журнал стенда. Перевірте формат і повторіть копіювання cycles.json.");
}

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) invalid();
  return value as Record<string, unknown>;
}

// The kiosk writes wall times without offset in two formats. Resolve via round trip,
// rejecting skipped and repeated hours instead of choosing a DST fold for the operator.
function wallClock(zone: StandZone) {
  const clock = new Intl.DateTimeFormat("sv-SE", {
    timeZone: zone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });
  return (value: unknown) => {
    if (typeof value !== "string") invalid();
    const iso = value.replace(/^(\d{2})\/(\d{2})\/(\d{2}) (\d{2}:\d{2}:\d{2})$/, "20$3-$2-$1T$4");
    if (!/^20\d\d-\d\d-\d\dT\d\d:\d\d:\d\d$/.test(iso)) invalid();
    const base = Date.parse(iso + "Z");
    if (!Number.isFinite(base) || new Date(base).toISOString().slice(0, 19) !== iso) invalid();
    if (zone === "UTC") return base;
    const candidates = [2, 3]
      .map((offset) => base - offset * 3_600_000)
      .filter((at) => clock.format(at).replace(" ", "T") === iso);
    if (candidates.length !== 1)
      throw new Error("Час події неоднозначний або не існує в Києві. Перевірте годинник стенда.");
    return candidates[0];
  };
}

function doorNumber(value: unknown) {
  if (typeof value !== "string" || !/^door[1-5]$/.test(value)) invalid();
  return Number(value.slice(-1));
}

export function parseDoorJournal(text: string, zone: StandZone): DoorJournal {
  if (new TextEncoder().encode(text).length > MAX_JOURNAL_BYTES) invalid();
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    invalid();
  }
  const payload = record(raw);
  if (Object.keys(payload).length !== 2) invalid();
  const { cycles, events } = payload;
  const counts = record(cycles);
  if (!Array.isArray(events) || events.length > 1000) invalid();
  if (Object.keys(counts).some((key) => !/^door[1-6]$/.test(key))) invalid();
  if (Object.values(counts).some((n) => typeof n !== "number" || !Number.isSafeInteger(n) || n < 0))
    invalid();
  // Slot 6 is a light output in the kiosk, never a door.
  const counters = DOORS.map((door) => {
    const count = counts["door" + door];
    if (typeof count !== "number") invalid();
    return count;
  });
  const parseTime = wallClock(zone);
  return {
    counters,
    limited: events.length === 300 || events.length === 1000,
    events: events
      .map((item, index) => {
        const row = record(item);
        if (Object.keys(row).length !== 3) invalid();
        const { timestamp, door, action } = row;
        if (action !== "open" && action !== "close") invalid();
        return {
          id: String(index),
          door: doorNumber(door),
          at: parseTime(timestamp),
          open: action === "open",
        };
      })
      .sort((a, b) => a.at - b.at),
  };
}

export function standCommand(sample: TelemetrySample, node: string, organization: string): DoorCommand {
  const filter = standFilter(organization);
  const at = Date.parse(sample.captured_at);
  if (
    sample.node_id !== node ||
    sample.source !== "iso23953-journal" ||
    sample.equipment_id !== filter.equipment_id ||
    sample.metric !== filter.metric ||
    sample.quality !== "valid" ||
    sample.unit !== "state" ||
    (sample.value !== 0 && sample.value !== 1) ||
    !Number.isFinite(at) ||
    !/(Z|[+-]\d\d:\d\d)$/.test(sample.captured_at)
  )
    invalid();
  return { id: sample.event_id, door: doorNumber(sample.channel_id), at, open: sample.value === 1 };
}

// Nearest recorded values only, without interpolating gaps or treating estimated values as measurements.
export function nearbyTemperatures(
  samples: readonly TelemetrySample[],
  at: number,
  range?: { fromMs: number; toMs: number },
) {
  const closest = new Map<string, { sample: TelemetrySample; delta: number }>();
  for (const sample of samples) {
    if (
      !sample.metric.startsWith("temperature") ||
      !["degC", "°C", "C"].includes(sample.unit) ||
      sample.quality !== "valid" ||
      !Number.isFinite(sample.value)
    )
      continue;
    const measured = Date.parse(sample.captured_at);
    if (range && (measured < range.fromMs || measured >= range.toMs)) continue;
    const delta = measured - at;
    if (!Number.isFinite(delta) || Math.abs(delta) > 30_000) continue;
    const key = JSON.stringify([sample.node_id, sample.equipment_id, sample.channel_id, sample.metric]);
    const previous = closest.get(key);
    if (!previous || Math.abs(delta) < Math.abs(previous.delta)) closest.set(key, { sample, delta });
  }
  return [...closest.values()];
}
