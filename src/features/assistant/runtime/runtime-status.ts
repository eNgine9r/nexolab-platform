import {
  EXPLAIN_INSTRUCTIONS,
  MAX_FACT_LENGTH,
  MAX_FACTS,
  MAX_QUESTION_LENGTH,
  type ExplainRequest,
} from "../orchestration/explain-contract";

/**
 * #2442 (AI-04/11): the truthful state of the local language model, as the same-origin route reads it from the AI
 * runtime (`docs/operations/ai-runtime`). «ready» means an accepted model file (its SHA-256 pinned after AI-03/AI-10
 * acceptance) can start now under the Resource Governor — never merely that a service answers. Fast Engineering Mode
 * answers and computes in every state.
 */

export type AssistantRuntimeState = "absent" | "no_model" | "ready" | "busy" | "refused" | "error";

export type AssistantRuntimeStatus = {
  state: AssistantRuntimeState;
  runtimeVersion: string | null;
  engine: string | null;
  model: { file: string; sha256: string; sizeBytes: number; accepted: boolean } | null;
  /** Why the model cannot serve now (governor refusals, a disabled model server, a digest that is not accepted). */
  reasons: string[];
  checkedAt: string;
};

const SHA256 = /^[0-9a-f]{64}$/u;
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/u;
const CONTROL_ALL = new RegExp(CONTROL.source, "gu");

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function shortText(value: unknown, max = 200): string | null {
  return typeof value === "string" && value.length > 0 ? value.slice(0, max).replace(CONTROL_ALL, " ") : null;
}

/** The runtime's `/status` body (or null when it did not answer) as the assistant states it. */
export function toRuntimeStatus(raw: unknown, now: Date = new Date()): AssistantRuntimeStatus {
  const checkedAt = now.toISOString();
  if (raw === null || raw === undefined) {
    return { state: "absent", runtimeVersion: null, engine: null, model: null, reasons: [], checkedAt };
  }
  const body = record(raw);
  if (!body || typeof body.model_configured !== "boolean") {
    return {
      state: "error",
      runtimeVersion: null,
      engine: null,
      model: null,
      reasons: ["the AI runtime answered in an unknown format"],
      checkedAt,
    };
  }
  const identity = record(body.model);
  const model =
    identity &&
    typeof identity.file === "string" &&
    typeof identity.sha256 === "string" &&
    SHA256.test(identity.sha256) &&
    typeof identity.size_bytes === "number" &&
    typeof identity.accepted === "boolean"
      ? {
          file: identity.file.slice(0, 120),
          sha256: identity.sha256,
          sizeBytes: identity.size_bytes,
          accepted: identity.accepted,
        }
      : null;
  const base = {
    runtimeVersion: shortText(body.runtime_version, 60),
    engine: shortText(body.engine, 60),
    model,
    checkedAt,
  };
  if (!body.model_configured) return { ...base, state: "no_model", reasons: [] };
  const disabled = shortText(body.disabled);
  if (disabled) return { ...base, state: "refused", reasons: [disabled] };
  // a model without a verified identity, or not the accepted one, never counts as ready
  if (!model || !model.accepted) {
    return { ...base, state: "refused", reasons: ["the configured model is not the accepted one"] };
  }
  if (body.busy === true) return { ...base, state: "busy", reasons: [] };
  const refusals = Array.isArray(body.refusals)
    ? body.refusals.map((reason) => shortText(reason)).filter((reason): reason is string => reason !== null)
    : null;
  if (refusals === null) {
    return { ...base, state: "error", reasons: ["the AI runtime did not report its resource checks"] };
  }
  if (refusals.length) return { ...base, state: "refused", reasons: refusals.slice(0, 10) };
  return { ...base, state: "ready", reasons: [] };
}

/**
 * An explain request from the browser, checked before it is forwarded: the fixed instructions of its language only,
 * a bounded question and at most 40 bounded fact lines, nothing else. Returns the checked copy or null.
 */
export function validateExplainBody(value: unknown): ExplainRequest | null {
  const body = record(value);
  if (!body || Object.getPrototypeOf(body) !== Object.prototype) return null;
  if (Object.keys(body).some((key) => !["lang", "instructions", "question", "facts"].includes(key)))
    return null;
  const lang = body.lang;
  if (lang !== "uk" && lang !== "en") return null;
  if (body.instructions !== EXPLAIN_INSTRUCTIONS[lang]) return null;
  const question = body.question;
  if (typeof question !== "string" || !question.trim() || question.length > MAX_QUESTION_LENGTH) return null;
  if (CONTROL.test(question)) return null;
  const facts = body.facts;
  if (!Array.isArray(facts) || facts.length === 0 || facts.length > MAX_FACTS) return null;
  for (const fact of facts) {
    if (typeof fact !== "string" || !fact.trim() || fact.length > MAX_FACT_LENGTH || CONTROL.test(fact)) {
      return null;
    }
  }
  return { lang, instructions: EXPLAIN_INSTRUCTIONS[lang], question, facts: [...(facts as string[])] };
}

/** The runtime's address: loopback HTTP only; a public, LAN or HTTPS address is a configuration error. */
export function runtimeBaseUrl(configured: string | undefined): URL {
  const url = new URL(configured?.trim() || "http://127.0.0.1:8095");
  if (url.protocol !== "http:" || !["127.0.0.1", "localhost", "[::1]", "::1"].includes(url.hostname)) {
    throw new Error("The AI runtime must be reached over loopback HTTP");
  }
  url.pathname = "/";
  url.search = "";
  url.hash = "";
  return url;
}
