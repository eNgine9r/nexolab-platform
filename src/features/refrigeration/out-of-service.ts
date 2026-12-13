/**
 * #2239: the operator-declared «Поза роботою» window of one refrigeration cabinet.
 *
 * The server stores one UTC deadline per cabinet. While it is in the future, the Overview leaves the cabinet's
 * «Вище межі» / «Нижче межі» flags out of the attention list, the banner and the KPI; readings, history and
 * sensor or connection faults stay as they are. Every surface uses these functions, so they cannot disagree.
 */

/** The server refuses a longer window; the form names the same limit. */
export const OUT_OF_SERVICE_MAX_DAYS = 30;

const HOUR_MS = 60 * 60 * 1000;
const MAX_WINDOW_MS = OUT_OF_SERVICE_MAX_DAYS * 24 * HOUR_MS;

export type OutOfServiceState =
  /** The server did not send the field: an older backend that cannot store the window. */
  | { kind: "unsupported" }
  /** No window is declared, or the declared one has ended. */
  | { kind: "inactive" }
  | { kind: "active"; untilMs: number };

export const OUT_OF_SERVICE_PRESETS: readonly { hours: number; label: string }[] = [
  { hours: 1, label: "1 година" },
  { hours: 4, label: "4 години" },
  { hours: 8, label: "8 годин" },
  { hours: 24, label: "24 години" },
];

/** The deadline in milliseconds, or null when it is absent or unreadable. */
export function outOfServiceUntilMs(value: string | null | undefined): number | null {
  if (typeof value !== "string" || !value.trim()) return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

/** True only while a readable deadline lies in the future. An unreadable value never pauses a flag. */
export function isOutOfService(value: string | null | undefined, nowMs: number): boolean {
  const untilMs = outOfServiceUntilMs(value);
  return untilMs !== null && untilMs > nowMs;
}

export function outOfServiceState(
  equipment: { outOfServiceUntil?: string | null },
  nowMs: number,
): OutOfServiceState {
  if (equipment.outOfServiceUntil === undefined) return { kind: "unsupported" };
  const untilMs = outOfServiceUntilMs(equipment.outOfServiceUntil);
  return untilMs !== null && untilMs > nowMs ? { kind: "active", untilMs } : { kind: "inactive" };
}

export type OutOfServiceDeadlineProblem = "invalid" | "past" | "too_far";

/** Why a chosen deadline cannot be sent, in the same terms as the server's refusals; null when it can. */
export function outOfServiceDeadlineProblem(
  untilMs: number | null,
  nowMs: number,
): OutOfServiceDeadlineProblem | null {
  if (untilMs === null || !Number.isFinite(untilMs)) return "invalid";
  if (untilMs <= nowMs) return "past";
  if (untilMs > nowMs + MAX_WINDOW_MS) return "too_far";
  return null;
}

export function outOfServiceDeadlineProblemText(problem: OutOfServiceDeadlineProblem): string {
  if (problem === "past") return "Час завершення має бути в майбутньому.";
  if (problem === "too_far") return `Режим можна ввімкнути щонайбільше на ${OUT_OF_SERVICE_MAX_DAYS} днів.`;
  return "Вкажіть дату й час завершення.";
}

/** The UTC deadline for «на N годин від зараз», as the server expects it. */
export function outOfServiceDeadlineAfterHours(nowMs: number, hours: number): string {
  return new Date(nowMs + hours * HOUR_MS).toISOString();
}

/**
 * «до 14:30» when the window ends today, «до 12.12, 14:30» otherwise. The time zone is the browser's unless one
 * is given (tests).
 */
export function formatOutOfServiceUntil(untilMs: number, nowMs: number, timeZone?: string): string {
  const day = new Intl.DateTimeFormat("uk-UA", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    timeZone,
  });
  const time = new Intl.DateTimeFormat("uk-UA", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone,
  });
  const sameDay = day.format(untilMs) === day.format(nowMs);
  if (sameDay) return `до ${time.format(untilMs)}`;
  const short = new Intl.DateTimeFormat("uk-UA", { day: "2-digit", month: "2-digit", timeZone });
  return `до ${short.format(untilMs)}, ${time.format(untilMs)}`;
}

/** An operator sentence for a refused or failed request, by the server's error code. */
export function outOfServiceErrorText(code: string | undefined, status: number | null | undefined): string {
  if (code === "equipment_version_conflict")
    return "Паспорт вітрини щойно змінив хтось інший. Оновлено дані — повторіть дію.";
  if (code === "equipment_out_of_service_window_invalid")
    return `Сервер не прийняв час завершення: він має бути в майбутньому і не далі ніж за ${OUT_OF_SERVICE_MAX_DAYS} днів.`;
  if (code === "equipment_lifecycle_conflict")
    return "Вітрину виведено з експлуатації, вона доступна лише для перегляду.";
  if (code === "permission_denied" || status === 403)
    return "Недостатньо прав: режим змінює користувач із правом керування обладнанням.";
  if (code === "equipment_not_found") return "Вітрину не знайдено. Оновіть сторінку.";
  if (status === 404 || status === 405) return "Сервер цієї версії ще не підтримує режим «Поза роботою».";
  if (code === "request_failed" && (status === null || status === undefined))
    return "Немає з’єднання із сервером. Режим не змінено — повторіть дію.";
  return "Режим не змінено. Повторіть дію.";
}
