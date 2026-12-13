import type { AssistantReply } from "../orchestration/orchestrate";

/**
 * #2284 (AI-07): what the «AI Асистент» page shows, without React: suggested questions the user may ask, period
 * choices, and the labels of a reply. The page reads data only; nothing here acts on equipment.
 */

export type AssistantPermission = "telemetry.read" | "dashboard.read" | "alerts.read";

export type SuggestedQuestion = { text: string; requires: readonly AssistantPermission[] };

/** Questions Fast Mode answers; each is shown only when the user holds every permission it needs. */
export const SUGGESTED_QUESTIONS: readonly SuggestedQuestion[] = [
  { text: "Яка зараз температура на всіх датчиках?", requires: ["telemetry.read", "dashboard.read"] },
  {
    text: "Яка максимальна температура за останні 24 години?",
    requires: ["telemetry.read", "dashboard.read"],
  },
  { text: "Чи є пропуски даних за добу?", requires: ["telemetry.read", "dashboard.read"] },
  { text: "Порівняй температуру сьогодні з учорашньою", requires: ["telemetry.read", "dashboard.read"] },
  { text: "Проаналізуй температуру за останні 24 години", requires: ["telemetry.read", "dashboard.read"] },
  { text: "Які зараз активні тривоги?", requires: ["alerts.read"] },
];

export function suggestedQuestions(permissions: readonly string[]): string[] {
  return SUGGESTED_QUESTIONS.filter((item) =>
    item.requires.every((permission) => permissions.includes(permission)),
  ).map((item) => item.text);
}

export type PeriodChoice = { id: string; label: string; phrase: string };

/** Period chips add their words to the question, so the operator sees exactly what is asked. */
export const PERIOD_CHOICES: readonly PeriodChoice[] = [
  { id: "1h", label: "1 година", phrase: "за останню годину" },
  { id: "24h", label: "24 години", phrase: "за останні 24 години" },
  { id: "today", label: "Сьогодні", phrase: "сьогодні" },
  { id: "yesterday", label: "Вчора", phrase: "вчора" },
  { id: "7d", label: "7 днів", phrase: "за останні 7 днів" },
];

/** The question with the period's words added once at the end (before a final question mark). */
export function withPeriod(question: string, choice: PeriodChoice): string {
  const text = question.trim();
  if (!text) return choice.phrase;
  if (text.toLowerCase().includes(choice.phrase)) return text;
  const mark = /[?？]$/u.test(text) ? "?" : "";
  return `${text.replace(/[?？]$/u, "").trimEnd()} ${choice.phrase}${mark}`;
}

export const MAX_QUESTION_LENGTH = 500;

/**
 * #2284 review: the equipment the question parser knows, one entry per name with every code as an alias. Same-named
 * cabinets are one name to the parser (so naming it is not «two pieces of equipment»); their identity is settled by
 * the selected id or by a code in the question.
 */
export function parserEquipment(
  equipment: readonly { name: string; code: string | null }[],
): { name: string; aliases: string[] }[] {
  const byName = new Map<string, { name: string; aliases: string[] }>();
  for (const item of equipment) {
    const key = item.name.trim().toLowerCase();
    const entry = byName.get(key) ?? { name: item.name, aliases: [] };
    if (item.code && !entry.aliases.includes(item.code)) entry.aliases.push(item.code);
    byName.set(key, entry);
  }
  return [...byName.values()];
}

/**
 * #2284 review: the equipment a question names by its unique code («FIRSTCAB»), or null. Names are not unique, codes
 * are; a code in the question identifies its cabinet even when another one with the same name is selected.
 */
export function equipmentNamedByCode(
  question: string,
  equipment: readonly { id: string; code: string | null }[],
): string | null {
  const matches = equipmentNamedByCodes(question, equipment);
  return matches.length === 1 ? matches[0] : null;
}

/** Every piece of equipment the question names by its code (whole words, any case). */
export function equipmentNamedByCodes(
  question: string,
  equipment: readonly { id: string; code: string | null }[],
): string[] {
  const text = question.toLowerCase();
  return equipment
    .filter((item) => {
      const code = item.code?.trim().toLowerCase();
      if (!code) return false;
      const escaped = code.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
      return new RegExp(`(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])`, "u").test(text);
    })
    .map((item) => item.id);
}

/** #2284 review: an option label that tells same-named cabinets apart by their code («CoolesSlim · FIRSTCAB»). */
export function equipmentOptionLabel(
  item: { name: string; code: string | null },
  equipment: readonly { name: string }[],
): string {
  const key = item.name.trim().toLowerCase();
  const shared = equipment.filter((other) => other.name.trim().toLowerCase() === key).length > 1;
  return shared && item.code ? `${item.name} · ${item.code}` : item.name;
}

export type RememberedCabinet = { id: string; at: string; name: string | null };

/**
 * #2284 review: the cabinet a dialogue named by its code, after one answered question. A question naming a code
 * remembers that cabinet with its turn; a follow-up that stays on the same named equipment carries it to the new turn
 * (so the six-turn cap never drops it); anything else keeps it as it was, to expire with its turn.
 */
export function nextRememberedCabinet(
  remembered: RememberedCabinet | null,
  answer: {
    explicitId: string | null;
    rememberedId: string | null;
    moved: boolean;
    turn: { at: string; plan: { equipmentRef: string | null } } | undefined;
  },
): RememberedCabinet | null {
  const { explicitId, rememberedId, moved, turn } = answer;
  if (!moved || !turn) return remembered;
  const name = turn.plan.equipmentRef?.toLowerCase() ?? null;
  if (explicitId) return { id: explicitId, at: turn.at, name };
  if (
    rememberedId &&
    remembered &&
    remembered.id === rememberedId &&
    name !== null &&
    name === remembered.name
  ) {
    return { ...remembered, at: turn.at };
  }
  return remembered;
}

/**
 * The parser's equipment for one question: grouped by name, unless the question names several cabinets by code, so
 * «FIRSTCAB і SECONDCAB» stays two pieces of equipment (asked about) even when they share a name.
 */
export function parserEquipmentFor(
  question: string,
  equipment: readonly { id: string; name: string; code: string | null }[],
): { name: string; aliases: string[] }[] {
  if (equipmentNamedByCodes(question, equipment).length > 1) {
    return equipment.map((item) => ({ name: item.name, aliases: item.code ? [item.code] : [] }));
  }
  return parserEquipment(equipment);
}

export type ReplyTone = "ok" | "info" | "warning" | "blocked";

/** The state of a reply in words (never colour alone). */
export function replyStatus(reply: Pick<AssistantReply, "mode">): { label: string; tone: ReplyTone } {
  switch (reply.mode) {
    case "answer":
      return { label: "Відповідь", tone: "ok" };
    case "clarification":
      return { label: "Потрібне уточнення", tone: "info" };
    case "unavailable":
      return { label: "Немає даних", tone: "warning" };
    case "not_supported":
      return { label: "Не підтримується", tone: "warning" };
    case "refusal":
      return { label: "Відхилено", tone: "blocked" };
    default:
      return { label: "Потрібен аналіз", tone: "info" };
  }
}

/** Where the reply came from; a generated explanation is always named as such. */
export function replySource(reply: Pick<AssistantReply, "source" | "mode">): string | null {
  if (reply.mode !== "answer") return null;
  switch (reply.source) {
    case "model":
      return "Пояснення згенеровано локальною моделлю; числа звірено з фактами інструментів";
    case "facts":
      return "Факти з інструментів, без мовної моделі";
    default:
      return "Швидкий режим: відповідь за шаблоном з інструментів, без мовної моделі";
  }
}

/** The operator-facing message of a failed request; the technical cause stays out of the dialogue. */
export function failureMessage(code: string | undefined, aborted: boolean): string {
  if (aborted) return "Запит зупинено.";
  switch (code) {
    case "unauthenticated":
      return "Сесія завершилася. Увійдіть знову, щоб продовжити.";
    case "denied":
      return "Ваш доступ не дозволяє читати ці дані.";
    case "not_found":
      return "Такого обладнання чи датчика не знайдено.";
    case "invalid_parameters":
      return "Період чи параметри запиту не підходять. Уточніть запит.";
    default:
      return "Дані зараз недоступні. Спробуйте пізніше.";
  }
}
