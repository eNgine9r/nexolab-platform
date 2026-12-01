import type { RefrigerationEquipmentCreateInput } from "./equipment-repository";

/**
 * #1953 (pilot monitoring, #1950): a cabinet is created with only its name. The deployed backend still requires
 * code, location, manufacturer, model, serial number and temperature class, so blank fields are stored as an
 * explicit «Не вказано» and the code is generated — nothing invented, and every value can be edited later.
 */
export const NOT_SPECIFIED = "Не вказано";

const REQUIRED_DETAIL_FIELDS = [
  "location",
  "manufacturer",
  "model",
  "serialNumber",
  "temperatureClass",
] as const;

export function generateEquipmentCode(existingCodes: Iterable<string>, nowMs: number): string {
  const taken = new Set([...existingCodes].map((code) => code.toLocaleUpperCase("uk-UA")));
  const base = `ВТ-${nowMs.toString(36).toUpperCase()}`;
  let candidate = base;
  for (let suffix = 2; taken.has(candidate.toLocaleUpperCase("uk-UA")); suffix += 1)
    candidate = `${base}-${suffix}`;
  return candidate;
}

export function completeEquipmentInput(
  input: RefrigerationEquipmentCreateInput,
  options: { existingCodes: Iterable<string>; nowMs: number },
): RefrigerationEquipmentCreateInput {
  const completed: RefrigerationEquipmentCreateInput = { ...input, name: input.name.trim() };
  if (!completed.code.trim()) completed.code = generateEquipmentCode(options.existingCodes, options.nowMs);
  for (const field of REQUIRED_DETAIL_FIELDS) {
    if (!completed[field].trim()) completed[field] = NOT_SPECIFIED;
  }
  if (!completed.type.trim()) completed.type = "Холодильна вітрина";
  return completed;
}

/** The sensor source is preselected when exactly one active one exists (the usual pilot installation). */
export function defaultSensorSource(options: readonly { nodeId: string; state: string }[]): string {
  const active = options.filter((option) => option.state === "active");
  return active.length === 1 ? active[0].nodeId : "";
}

/** Shows «Не вказано» values as empty inputs so the user is not asked to delete placeholder text. */
export function editableDetailValue(value: string): string {
  return value === NOT_SPECIFIED ? "" : value;
}
