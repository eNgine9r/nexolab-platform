/**
 * #2192: a refusal of the server in «Додати прилад» and in the connection wizard, in the operator's words —
 * what happened and what to do. The server's own sentence stays on the error for diagnostics.
 */
const AGENT_UNREACHABLE =
  "Вузол зчитування недоступний. Перевірте, що він увімкнений і в мережі, та повторіть спробу.";
const AGENT_UNEXPECTED =
  "Вузол зчитування відповів неочікувано. Повторіть спробу; якщо не допоможе, зверніться до інженера.";
const AGENT_UNHEALTHY = "Вузол зчитування зараз працює з помилками. Зверніться до інженера.";
const REFRESH_AND_REPEAT = "Запит не прийнято. Оновіть сторінку й повторіть дію.";
const CHECK_FIRST = "Спершу перевірте зв’язок із приладом: попередньої перевірки немає або вона застаріла.";

const BY_CODE: Readonly<Record<string, string>> = {
  commissioning_session_version_conflict:
    "Запис приладу вже змінено в іншому вікні. Оновіть сторінку, щоб побачити актуальні дані.",
  commissioning_version_required: REFRESH_AND_REPEAT,
  commissioning_session_not_found: "Запис приладу не знайдено. Можливо, його вже скасували.",
  commissioning_profile_not_found: "Система не підтримує цю модель приладу.",
  commissioning_lifecycle_conflict:
    "Для цього запису така дія зараз недоступна. Оновіть сторінку, щоб побачити його стан.",
  commissioning_equipment_reference_invalid:
    "Вибрана вітрина недоступна. Оберіть іншу або додайте прилад без вітрини.",
  // the server uses one code for an address already taken on the adapter and for a cabinet that already has
  // an active instrument
  commissioning_activation_conflict:
    "Інший активний прилад уже використовує цю адресу на цьому адаптері або цю вітрину. Оберіть іншу адресу чи вітрину.",
  commissioning_activation_not_found: "Зчитування для цього приладу ще не вмикали.",
  commissioning_preflight_not_found: CHECK_FIRST,
  commissioning_preflight_stale: CHECK_FIRST,
  commissioning_preflight_in_progress: "Перевірка зв’язку ще триває. Дочекайтеся її завершення.",
  commissioning_idempotency_key_required: REFRESH_AND_REPEAT,
  commissioning_idempotency_key_reused: REFRESH_AND_REPEAT,
  commissioning_preflight_idempotency_key_required: REFRESH_AND_REPEAT,
  commissioning_activation_idempotency_key_required: REFRESH_AND_REPEAT,
  commissioning_connections_unavailable: AGENT_UNREACHABLE,
  commissioning_preflight_unavailable: AGENT_UNREACHABLE,
  commissioning_activation_unavailable: AGENT_UNREACHABLE,
  search_unavailable: AGENT_UNREACHABLE,
  device_agent_unavailable: AGENT_UNREACHABLE,
  device_agent_rejected: AGENT_UNEXPECTED,
  device_agent_response_invalid: AGENT_UNEXPECTED,
  device_agent_response_too_large: AGENT_UNEXPECTED,
  device_agent_health_invalid: AGENT_UNEXPECTED,
  search_rejected: AGENT_UNEXPECTED,
  search_response_invalid: AGENT_UNEXPECTED,
  search_busy: "Шина зайнята іншою операцією. Зачекайте кілька секунд і повторіть.",
  device_agent_not_healthy: AGENT_UNHEALTHY,
  device_agent_workers_unhealthy: AGENT_UNHEALTHY,
  device_agent_targets_missing: AGENT_UNHEALTHY,
  device_agent_mqtt_disconnected:
    "Вузол зчитування не передає дані на сервер. Перевірте його зв’язок і повторіть спробу.",
  activation_telemetry_timeout:
    "Зчитування ввімкнено, але перший вимір не надійшов вчасно. Перевірте прилад і повторіть перевірку.",
};

export const COMMISSIONING_CONNECTION_FAILED =
  "Не вдалося з’єднатися із сервером. Перевірте мережу й повторіть спробу.";
export const COMMISSIONING_INVALID_RESPONSE = "Сервер повернув неочікувану відповідь. Повторіть спробу.";

/** The operator text for a refusal: by its code, else by the kind of refusal the HTTP status names. */
export function commissioningErrorText(
  code: string | null | undefined,
  status: number | null | undefined,
): string {
  // an own entry only: a code such as «toString» must not find something on the prototype
  const known = code && Object.hasOwn(BY_CODE, code) ? BY_CODE[code] : undefined;
  if (known) return known;
  if (status === 401) return "Сеанс завершено. Увійдіть знову.";
  if (status === 403) return "У вас немає права на цю дію.";
  if (status === 404) return "Запис не знайдено. Оновіть сторінку.";
  if (status === 409) return "Дію відхилено: дані вже змінилися. Оновіть сторінку й повторіть.";
  if (status === 422) return "Сервер не прийняв введені дані. Перевірте поля й повторіть.";
  if (status !== null && status !== undefined && status >= 500)
    return "Сервер не зміг виконати дію. Повторіть спробу трохи згодом.";
  return "Дію не виконано. Повторіть спробу.";
}

/** #2201: the state of switching monitoring on, in the operator's words instead of the internal code. */
const ACTIVATION_STATE: Readonly<Record<string, string>> = {
  draft: "ще не перевірено",
  ready_for_preflight: "готово до перевірки",
  verified: "перевірено, моніторинг ще не ввімкнено",
  pending_activation: "вмикається…",
  active: "моніторинг увімкнено",
  activation_failed: "увімкнути не вдалося",
  rolled_back: "увімкнення скасовано, попередній стан відновлено",
  recovery_required: "потрібне відновлення — зверніться до адміністратора",
  blocked: "заблоковано",
  unsupported: "модель не підтримується",
  cancelled: "скасовано",
};

export function activationStateText(state: string): string {
  return Object.hasOwn(ACTIVATION_STATE, state) ? ACTIVATION_STATE[state] : "невідомий стан";
}

const BINDING_KIND: Readonly<Record<string, string>> = {
  refrigeration_controller: "контролер вітрини",
  commissioning_target: "обладнання з реєстру",
  standalone_instrument: "автономний прилад",
};

export function bindingKindText(kind: string): string {
  return Object.hasOwn(BINDING_KIND, kind) ? BINDING_KIND[kind] : "інше";
}
