import { describe, expect, it } from "vitest";

import { EXPLAIN_INSTRUCTIONS } from "../orchestration/explain-contract";

import {
  createRuntimeExplainer,
  EXPLAIN_PATH,
  readAssistantRuntime,
  RUNTIME_STATUS_PATH,
  runtimeStatusText,
} from "./runtime-client";

const headers = async () => ({ Authorization: "Bearer viewer-token", "X-Organization-ID": "lab-a" });

function recorder(response: Response | Error) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetchImpl = (async (url: RequestInfo | URL, init: RequestInit = {}) => {
    calls.push({ url: String(url), init });
    if (response instanceof Error) throw response;
    return response;
  }) as typeof fetch;
  return { calls, fetchImpl };
}

const READY = {
  state: "ready",
  runtimeVersion: "nexolab-ai-runtime/2",
  engine: "llama.cpp llama-server",
  model: { file: "candidate.gguf", sha256: "a".repeat(64), sizeBytes: 1024, accepted: true },
  reasons: [],
  checkedAt: "2026-12-14T10:00:00.000Z",
};

describe("the browser side of the local model (#2442)", () => {
  it("reads the model state from the same-origin route with the user's own session", async () => {
    const { calls, fetchImpl } = recorder(Response.json(READY));
    const status = await readAssistantRuntime(headers, undefined, fetchImpl);
    expect(status.state).toBe("ready");
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(RUNTIME_STATUS_PATH);
    expect(calls[0].init.method).toBe("GET");
    expect(calls[0].init.headers).toMatchObject({ Authorization: "Bearer viewer-token" });
  });

  it("never reports a model as ready when the route fails or answers something else", async () => {
    for (const response of [
      new TypeError("offline"),
      new Response(null, { status: 403 }),
      new Response(null, { status: 500 }),
      Response.json({ state: "connected" }),
    ]) {
      const { fetchImpl } = recorder(response);
      expect((await readAssistantRuntime(headers, undefined, fetchImpl)).state).toBe("error");
    }
  });

  it("explains through the route and fails over to the facts on any refusal", async () => {
    const request = {
      lang: "uk" as const,
      instructions: EXPLAIN_INSTRUCTIONS.uk,
      question: "Проаналізуй",
      facts: ["115-1: 4.2 °C"],
    };
    const ok = recorder(Response.json({ text: "Температура 4.2 °C." }));
    const explainer = createRuntimeExplainer(headers, ok.fetchImpl);
    expect(await explainer.explain(request, new AbortController().signal)).toBe("Температура 4.2 °C.");
    expect(ok.calls[0].url).toBe(EXPLAIN_PATH);
    expect(ok.calls[0].init.method).toBe("POST");
    expect(JSON.parse(String(ok.calls[0].init.body))).toEqual(request);
    const refused = recorder(Response.json({ error: "refused", reasons: ["cpu"] }, { status: 503 }));
    let error: unknown = null;
    try {
      await createRuntimeExplainer(headers, refused.fetchImpl).explain(request, new AbortController().signal);
    } catch (caught) {
      error = caught;
    }
    expect((error as Error).message).toBe("refused");
  });

  it("ends the explain request when the dialogue is stopped (#2455 review)", async () => {
    const request = {
      lang: "uk" as const,
      instructions: EXPLAIN_INSTRUCTIONS.uk,
      question: "Проаналізуй",
      facts: ["115-1: 4.2 °C"],
    };
    const seen: AbortSignal[] = [];
    const fetchImpl = (async (_url: RequestInfo | URL, init: RequestInit = {}) => {
      seen.push(init.signal as AbortSignal);
      return Response.json({ text: "Температура 4.2 °C." });
    }) as typeof fetch;
    const dialogue = new AbortController();
    const timeout = new AbortController();
    await createRuntimeExplainer(headers, fetchImpl, dialogue.signal).explain(request, timeout.signal);
    expect(seen[0].aborted).toBe(false);
    dialogue.abort();
    expect(seen[0].aborted).toBe(true);
    // the orchestrator's own timeout still ends it too
    const other = new AbortController();
    await createRuntimeExplainer(headers, fetchImpl, new AbortController().signal).explain(
      request,
      other.signal,
    );
    other.abort();
    expect(seen[1].aborted).toBe(true);
  });

  it("states every model state truthfully, never «ready» without an accepted model", () => {
    expect(runtimeStatusText(null)).toContain("швидкий режим");
    expect(runtimeStatusText({ ...READY, state: "absent", model: null })).toContain("не підключена");
    expect(runtimeStatusText({ ...READY, state: "no_model", model: null })).toContain("без моделі");
    expect(runtimeStatusText({ ...READY, state: "refused", reasons: ["memory"] })).toContain(
      "не відповідає: memory",
    );
    expect(runtimeStatusText({ ...READY, state: "busy" })).toContain("зайнята");
    expect(runtimeStatusText(READY as never)).toContain("candidate.gguf, SHA-256 aaaaaaaaaaaa…");
    expect(runtimeStatusText(READY as never)).toContain("числа завжди з інструментів");
    // every state without a ready model says the answers come without a language model
    for (const state of ["absent", "no_model", "busy", "refused", "error"] as const) {
      expect(runtimeStatusText({ ...READY, state, model: null })).toContain("без мовної моделі");
    }
    expect(runtimeStatusText(READY as never)).not.toContain("без мовної моделі");
  });
});
