import type { FastPlan } from "../fast-mode/parse-query";

import { validatePlan } from "./plan-schema";

/**
 * #2282 (AI-05): the bounded conversation context. Only plans are kept, never the operator's text or a generated
 * answer, so a follow-up («а за останню годину?», «порівняй з попередньою добою») changes the previous plan and nothing
 * else carries over. The context travels with the browser; it is restored through `validatePlan`, capped and expired.
 */

export const MAX_TURNS = 6;
export const CONTEXT_TTL_MS = 30 * 60_000;

export type ConversationTurn = { plan: FastPlan; at: string };
export type ConversationState = { version: 1; turns: ConversationTurn[] };

/** Plans a follow-up may build on; refusals, clarifications and unavailable answers start nothing. */
const REMEMBERED_INTENTS_EXCLUDED: ReadonlySet<FastPlan["intent"]> = new Set([
  "forbidden",
  "clarify",
  "unavailable_or_invalid",
]);

export function emptyConversation(): ConversationState {
  return { version: 1, turns: [] };
}

/** Restores an untrusted context: invalid, future and expired turns are dropped, and at most `MAX_TURNS` are kept. */
export function restoreConversation(value: unknown, now: Date): ConversationState {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return emptyConversation();
  const record = value as Record<string, unknown>;
  if (record.version !== 1 || !Array.isArray(record.turns)) return emptyConversation();
  const turns: ConversationTurn[] = [];
  for (const turn of record.turns.slice(-MAX_TURNS)) {
    if (typeof turn !== "object" || turn === null || Array.isArray(turn)) continue;
    const { plan: rawPlan, at } = turn as Record<string, unknown>;
    if (typeof at !== "string") continue;
    const time = Date.parse(at);
    if (!Number.isFinite(time) || time > now.getTime() || now.getTime() - time > CONTEXT_TTL_MS) continue;
    const plan = validatePlan(rawPlan);
    if (!plan || REMEMBERED_INTENTS_EXCLUDED.has(plan.intent)) continue;
    turns.push({ plan, at: new Date(time).toISOString() });
  }
  return { version: 1, turns };
}

/** The plan a follow-up builds on, or null. */
export function previousPlan(state: ConversationState): FastPlan | null {
  return state.turns.at(-1)?.plan ?? null;
}

/** Adds the plan of an answered question; refusals and clarifications leave the context as it was. */
export function rememberTurn(state: ConversationState, plan: FastPlan, now: Date): ConversationState {
  if (REMEMBERED_INTENTS_EXCLUDED.has(plan.intent)) return state;
  return { version: 1, turns: [...state.turns, { plan, at: now.toISOString() }].slice(-MAX_TURNS) };
}
