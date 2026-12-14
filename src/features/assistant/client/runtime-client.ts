import type { Explainer, ExplainRequest } from "../orchestration/orchestrate";
import type { AssistantRuntimeStatus } from "../runtime/runtime-status";

/**
 * #2442 (AI-04/11): the browser side of the local model. Both calls go to the same-origin routes with the user's own
 * session; the browser never calls the runtime's loopback ports. The explainer only phrases facts Fast Mode already
 * computed, and the orchestrator shows its text only after `checkExplanation` passes.
 */

/** The user's credentials for one request (the same provider the read-only tools use). */
export type RuntimeHeaders = () => Promise<Record<string, string>>;

export const RUNTIME_STATUS_PATH = "/api/assistant/runtime";
export const EXPLAIN_PATH = "/api/assistant/explain";

function unknownStatus(reason: string): AssistantRuntimeStatus {
  return {
    state: "error",
    runtimeVersion: null,
    engine: null,
    model: null,
    reasons: [reason],
    checkedAt: new Date().toISOString(),
  };
}

/** The model's state for this user, or an «error» state that says why it could not be read. */
export async function readAssistantRuntime(
  headers: RuntimeHeaders,
  signal?: AbortSignal,
  fetchImpl: typeof fetch = fetch,
): Promise<AssistantRuntimeStatus> {
  let response: Response;
  try {
    response = await fetchImpl(RUNTIME_STATUS_PATH, {
      method: "GET",
      headers: { Accept: "application/json", ...(await headers()) },
      credentials: "same-origin",
      cache: "no-store",
      signal,
    });
  } catch {
    return unknownStatus("the assistant route did not answer");
  }
  if (!response.ok) {
    return unknownStatus(
      response.status === 401 || response.status === 403
        ? "no access to the model status"
        : `the assistant route answered ${response.status}`,
    );
  }
  const body = (await response.json().catch(() => null)) as AssistantRuntimeStatus | null;
  const states = ["absent", "no_model", "ready", "busy", "refused", "error"];
  return body && states.includes(body.state) ? body : unknownStatus("the model status could not be read");
}

/** One signal that aborts when any of them does (the orchestrator's timeout, the operator's «Зупинити»). */
function eitherSignal(first: AbortSignal, second?: AbortSignal): AbortSignal {
  if (!second) return first;
  if (typeof AbortSignal.any === "function") return AbortSignal.any([first, second]);
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (first.aborted || second.aborted) abort();
  first.addEventListener("abort", abort, { once: true });
  second.addEventListener("abort", abort, { once: true });
  return controller.signal;
}

/**
 * An explainer that sends the bounded request to the same-origin route; any failure falls back to the facts.
 * `cancel` is the dialogue's own signal (#2455 review): «Зупинити» or «Новий діалог» ends the request at once, and the
 * runtime stops generating instead of keeping its single slot busy.
 */
export function createRuntimeExplainer(
  headers: RuntimeHeaders,
  fetchImpl: typeof fetch = fetch,
  cancel?: AbortSignal,
): Explainer {
  return {
    id: "nexolab-ai-runtime",
    async explain(request: ExplainRequest, timeoutSignal: AbortSignal): Promise<unknown> {
      const signal = eitherSignal(timeoutSignal, cancel);
      const response = await fetchImpl(EXPLAIN_PATH, {
        method: "POST",
        headers: { Accept: "application/json", "Content-Type": "application/json", ...(await headers()) },
        body: JSON.stringify(request),
        credentials: "same-origin",
        cache: "no-store",
        signal,
      });
      const body = (await response.json().catch(() => null)) as { text?: unknown; error?: unknown } | null;
      if (!response.ok || typeof body?.text !== "string") {
        throw new Error(typeof body?.error === "string" ? body.error : `explain answered ${response.status}`);
      }
      return body.text;
    },
  };
}

/** The status line of the assistant, in the operator's words. */
export function runtimeStatusText(status: AssistantRuntimeStatus | null): string {
  if (!status) {
    return "Стан локальної моделі перевіряється з першим запитанням. Відповідає швидкий режим, без мовної моделі.";
  }
  const fast = "Відповіді й числа формує швидкий режим за даними NEXOLAB, без мовної моделі.";
  switch (status.state) {
    case "absent":
      return `Локальна модель не підключена: служба AI на цій установці не відповідає. ${fast}`;
    case "no_model":
      return `Служба AI працює без моделі: жодну модель не прийнято для цієї установки. ${fast}`;
    case "busy":
      return `Локальна модель зараз зайнята іншим запитом. ${fast}`;
    case "refused":
      return `Локальна модель зараз не відповідає${status.reasons.length ? `: ${status.reasons.join("; ")}` : ""}. ${fast}`;
    case "error":
      return `Стан локальної моделі невідомий${status.reasons.length ? `: ${status.reasons.join("; ")}` : ""}. ${fast}`;
    case "ready": {
      const model = status.model;
      const identity = model ? `${model.file}, SHA-256 ${model.sha256.slice(0, 12)}…` : "модель";
      const engine = [status.engine, status.runtimeVersion].filter(Boolean).join(", ");
      return `Локальна модель готова (${identity}${engine ? `; ${engine}` : ""}). Вона лише пояснює факти, які швидкий режим уже порахував і перевірив; числа завжди з інструментів.`;
    }
  }
}
