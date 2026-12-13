import { metricLabel } from "@/features/charts/operator-names";
import { displayUnit } from "@/features/charts/units";

import type { AlertInstance, AlertTransition } from "./types";

/**
 * #2128 (UI redesign, pass 3): the operator's words for an alert. A row says why the alert exists
 * («Температура 9,4 °C — вище межі 8 °C») and the history says what happened and who did it, instead of
 * machine event names and unit codes.
 */
const numberFormat = new Intl.NumberFormat("uk-UA", { maximumFractionDigits: 3 });

/** A reading with its screen unit («9,4 °C»); «—» when the alert carries no number. */
export function alertValueText(value: number | null, unit?: unknown): string {
  if (value === null) return "—";
  const formatted = numberFormat.format(value);
  const label = typeof unit === "string" ? displayUnit(unit.trim()) : "";
  return label ? `${formatted} ${label}` : formatted;
}

/** Why the alert was raised: the quantity, the reading and the side of the limit it crossed. */
export function alertReasonText(
  alert: Pick<AlertInstance, "metric" | "trigger_value" | "trigger_threshold" | "context">,
): string {
  const quantity = metricLabel(alert.metric);
  const { trigger_value: value, trigger_threshold: limit } = alert;
  if (value === null) return quantity;
  const reading = `${quantity} ${alertValueText(value, alert.context.unit)}`;
  if (limit === null) return reading;
  const side = value > limit ? "вище межі" : value < limit ? "нижче межі" : "на межі";
  return `${reading} — ${side} ${alertValueText(limit, alert.context.unit)}`;
}

const TRANSITION_LABELS: Readonly<Record<string, string>> = {
  triggered: "Тривога спрацювала",
  acknowledged: "Підтверджено оператором",
  resolved: "Параметр повернувся в норму",
  closed: "Закрито оператором",
};

/** What happened, in words; an event the API may add later is shown as it is rather than hidden. */
export function alertTransitionLabel(eventType: string): string {
  return TRANSITION_LABELS[eventType.replace(/^alert_/, "")] ?? eventType;
}

/** Who did it: «автоматично» for the alert engine, otherwise the account that acted. */
export function alertActorLabel(transition: Pick<AlertTransition, "actor_id" | "actor_source">): string {
  const automatic =
    transition.actor_source === "system" ||
    transition.actor_source === "rule" ||
    transition.actor_id === "system" ||
    transition.actor_id === "nexolab-alert-engine";
  return automatic ? "автоматично" : transition.actor_id;
}

/**
 * #2158 (acceptance A6): why the list of alerts did not load, in operator words. The client's own messages are
 * English and technical («Alerts API request failed.»); they stay available as `technical` for a tooltip.
 * A reason the server itself gave (for example a refused permission) is already written for the reader and is kept.
 */
export function alertLoadFailureText(error: Error): { text: string; technical: string | null } {
  const code = (error as { code?: unknown }).code;
  const status = (error as { status?: unknown }).status;
  const technical = error.message || null;
  if (code === "network") {
    return { text: "Немає зв’язку із сервером тривог. Список не оновлюється.", technical };
  }
  if (code === "timeout") return { text: "Сервер тривог не відповів вчасно.", technical };
  if (code === "aborted") return { text: "Запит до сервера тривог перервано.", technical };
  if (code === "contract") return { text: "Сервер тривог відповів у неочікуваному форматі.", technical };
  if (typeof status === "number") {
    // the client's fallback when the server gave no reason of its own
    if (error.message === `Alerts API returned HTTP ${status}.`) {
      return { text: `Сервер тривог відповів помилкою (HTTP ${status}).`, technical };
    }
    return { text: error.message, technical: null };
  }
  return { text: "Не вдалося отримати тривоги.", technical };
}
