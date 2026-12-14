import type { LaboratorySession } from "./types";

export type DoorProgram = {
  mode: "MT" | "LT";
  door_count: number;
  test_duration_hours: number;
  door_open_time_sec: number;
  door_close_time_sec: number;
};

export const DEFAULT_PROGRAM: DoorProgram = {
  mode: "LT",
  door_count: 3,
  test_duration_hours: 12,
  door_open_time_sec: 0.5,
  door_close_time_sec: 0.5,
};

const keys = Object.keys(DEFAULT_PROGRAM) as (keyof DoorProgram)[];
const whole = (n: unknown, min: number, max: number) =>
  typeof n === "number" && Number.isInteger(n) && n >= min && n <= max;
const travel = (n: unknown) => typeof n === "number" && whole(n * 10, 0, 600);

export function isDoorProgram(value: unknown): value is DoorProgram {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const p = value as Record<string, unknown>;
  return (
    Object.keys(p).length === keys.length &&
    keys.every((key) => Object.hasOwn(p, key)) &&
    (p.mode === "MT" || p.mode === "LT") &&
    whole(p.door_count, 1, 5) &&
    whole(p.test_duration_hours, 1, 168) &&
    travel(p.door_open_time_sec) &&
    travel(p.door_close_time_sec)
  );
}

export function sameProgram(a: DoorProgram | null, b: DoorProgram | null) {
  return a === b || Boolean(a && b && keys.every((key) => a[key] === b[key]));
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
  const hold = program.mode === "MT" ? 15 : 6;
  const nominal = program.mode === "MT" ? 360 : 600;
  const action = hold + program.door_open_time_sec + program.door_close_time_sec;
  const count = program.door_count;
  const period = Math.round((count * action + Math.max(0, nominal - action)) * 10) / 10;
  return { hold, nominal, period, startupMinutes: count * 3 + 5, spacing: period / count };
}
