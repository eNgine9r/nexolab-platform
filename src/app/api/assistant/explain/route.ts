import { NextResponse, type NextRequest } from "next/server";

import { EXPLAIN_ROUTE_TIMEOUT_MS } from "@/features/assistant/orchestration/explain-contract";
import { runtimeBaseUrl, validateExplainBody } from "@/features/assistant/runtime/runtime-status";

import { authorizeAssistant } from "../authorize";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const MAX_BODY_BYTES = 64 * 1024;
const MAX_TEXT = 4_000;

function reply(status: number, body: Record<string, unknown>): NextResponse {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

/**
 * #2442 (AI-04/11): forwards one explain request — the fixed instructions, the operator's bounded question and at most
 * 40 bounded fact lines Fast Mode already computed — to the local runtime over loopback. No tool, credential, plan or
 * raw telemetry goes to the model; the browser shows the text only after its numbers pass `checkExplanation`.
 */
export async function POST(request: NextRequest): Promise<NextResponse> {
  const rejected = await authorizeAssistant(request);
  if (rejected) return rejected;
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (declared > MAX_BODY_BYTES) return reply(413, { error: "too_large" });
  const text = await request.text();
  if (!text || new TextEncoder().encode(text).length > MAX_BODY_BYTES)
    return reply(413, { error: "too_large" });
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return reply(400, { error: "invalid_request" });
  }
  const explain = validateExplainBody(parsed);
  if (!explain) return reply(400, { error: "invalid_request" });

  let base: URL;
  try {
    base = runtimeBaseUrl(process.env.NEXOLAB_AI_RUNTIME_BASE_URL);
  } catch {
    return reply(503, { error: "runtime_misconfigured" });
  }
  let response: Response;
  try {
    response = await fetch(new URL("/v1/explain", base), {
      method: "POST",
      headers: { Accept: "application/json", "Content-Type": "application/json" },
      body: JSON.stringify(explain),
      cache: "no-store",
      // the operator's «Зупинити» closes this request too; the runtime then stops loading or generating (#2455 review).
      // The wait covers a cold start and a full generation.
      signal: AbortSignal.any([request.signal, AbortSignal.timeout(EXPLAIN_ROUTE_TIMEOUT_MS)]),
    });
  } catch {
    return reply(503, { error: "runtime_unavailable" });
  }
  const body = (await response.json().catch(() => null)) as Record<string, unknown> | null;
  if (response.ok && typeof body?.text === "string")
    return reply(200, { text: body.text.slice(0, MAX_TEXT) });
  const code = typeof body?.error === "string" ? body.error.slice(0, 40) : "runtime_error";
  const reasons = Array.isArray(body?.reasons)
    ? body.reasons
        .filter((reason): reason is string => typeof reason === "string")
        .map((reason) => reason.slice(0, 200))
    : [];
  return reply(response.ok ? 502 : response.status >= 400 && response.status < 600 ? response.status : 502, {
    error: code,
    ...(reasons.length ? { reasons: reasons.slice(0, 10) } : {}),
  });
}
