import type { LaboratorySession } from "./types";

export type DoorReview = {
  debug_10x: boolean;
  start_local: string;
  light_delay_minutes: number | null;
};

export type DoorTemplateValues = {
  mode: "MT" | "LT";
  door_count: number;
  test_duration_hours: number;
  door_open_time_sec: number;
  door_close_time_sec: number;
};
export type DoorProgram = DoorTemplateValues & { review?: DoorReview };

export const DEFAULT_PROGRAM: DoorTemplateValues = {
  mode: "LT",
  door_count: 3,
  test_duration_hours: 12,
  door_open_time_sec: 0.5,
  door_close_time_sec: 0.5,
};

const keys = Object.keys(DEFAULT_PROGRAM) as (keyof DoorTemplateValues)[];
const whole = (n: unknown, min: number, max: number) =>
  typeof n === "number" && Number.isInteger(n) && n >= min && n <= max;
const travel = (n: unknown) => typeof n === "number" && whole(n * 10, 0, 600);

// The stand compares naive local minutes. Find the offsets on either side of
// a potential clock change and accept only one round trip through Kyiv time.
export function standStart(value: string): number | null {
  if (!/^20\d\d-\d\d-\d\dT\d\d:\d\d$/.test(value)) return null;
  const local = Date.parse(value + ":00Z");
  if (!Number.isFinite(local) || new Date(local).toISOString().slice(0, 16) !== value) return null;
  try {
    const clock = new Intl.DateTimeFormat("en-GB", {
      timeZone: "Europe/Kyiv",
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    });
    const wallTime = (instant: number) => {
      const parts = Object.fromEntries(clock.formatToParts(instant).map((p) => [p.type, Number(p.value)]));
      return Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute);
    };
    const day = 86_400_000;
    const offsets = new Set([local - day, local + day].map((at) => wallTime(at) - at));
    const matches = Array.from(offsets, (offset) => local - offset).filter((at) => wallTime(at) === local);
    return matches.length === 1 ? matches[0] : null;
  } catch {
    return null;
  }
}

function isReview(value: unknown): value is DoorReview {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.keys(value).length !== 3 ||
    !["debug_10x", "start_local", "light_delay_minutes"].every((key) => Object.hasOwn(value, key))
  )
    return false;
  const {
    debug_10x: debug,
    start_local: start,
    light_delay_minutes: delay,
  } = value as Record<string, unknown>;
  return (
    typeof debug === "boolean" &&
    typeof start === "string" &&
    (start === "" || standStart(start) !== null) &&
    (delay === null || whole(delay, 0, 4379)) &&
    (debug || start !== "" || delay !== null)
  );
}

export function isDoorProgram(value: unknown): value is DoorProgram {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const p = value as Record<string, unknown>;
  const extra = Object.hasOwn(p, "review");
  return (
    Object.keys(p).length === keys.length + Number(extra) &&
    keys.every((key) => Object.hasOwn(p, key)) &&
    (!extra || isReview(p.review)) &&
    (p.mode === "MT" || p.mode === "LT") &&
    whole(p.door_count, 1, 5) &&
    whole(p.test_duration_hours, 1, 168) &&
    travel(p.door_open_time_sec) &&
    travel(p.door_close_time_sec)
  );
}

export function isDoorTemplate(value: unknown): value is DoorTemplateValues {
  return isDoorProgram(value) && !Object.hasOwn(value, "review");
}

export function startStillValid(program: DoorProgram, now: number) {
  const start = program.review?.start_local;
  return !start || (standStart(start) ?? -1) > now;
}

export function sameProgram(a: DoorProgram | null, b: DoorProgram | null) {
  return (
    a === b ||
    Boolean(
      a &&
      b &&
      keys.every((key) => a[key] === b[key]) &&
      a.review?.debug_10x === b.review?.debug_10x &&
      a.review?.start_local === b.review?.start_local &&
      a.review?.light_delay_minutes === b.review?.light_delay_minutes,
    )
  );
}

// null = no configured programme. undefined = malformed response, never turn it into defaults.
export function savedProgram(session: LaboratorySession): DoorProgram | null | undefined {
  const data = session.metadata_payload;
  if (!data || typeof data !== "object" || Array.isArray(data)) return undefined;
  if (!Object.hasOwn(data, "iso23953_door_program")) return null;
  const program = data.iso23953_door_program;
  return isDoorProgram(program) ? program : undefined;
}

export function canPrepareProgram(session: LaboratorySession) {
  return (
    (session.state === "draft" || session.state === "ready") &&
    Number.isSafeInteger(session.lock_version) &&
    session.lock_version >= 1
  );
}

// Mirror the sequential loop at d7f21ce. Hold starts after opening travel.
// Startup consumes part of the selected duration and the last cycle may be truncated.
export function doorTiming(program: DoorProgram) {
  const scale = program.review?.debug_10x ? 10 : 1;
  const hold = program.mode === "MT" ? 15 : 6;
  const nominal = program.mode === "MT" ? 360 : 600;
  const action = hold + program.door_open_time_sec + program.door_close_time_sec;
  const count = program.door_count;
  const period = Math.round((count * action + Math.max(0, nominal - action)) * 10) / (10 * scale);
  return {
    hold: hold / scale,
    nominal: nominal / scale,
    period,
    startupMinutes: (count * 3 + 5) / scale,
    spacing: period / count,
  };
}
