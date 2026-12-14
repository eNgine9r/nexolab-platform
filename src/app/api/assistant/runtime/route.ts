import { NextResponse, type NextRequest } from "next/server";

import { runtimeBaseUrl, toRuntimeStatus } from "@/features/assistant/runtime/runtime-status";

import { authorizeAssistant } from "../authorize";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * #2442 (AI-04/11): the truthful state of the local language model for a signed-in assistant user. The runtime is read
 * over loopback only; a runtime that does not answer is «absent», never «ready».
 */
export async function GET(request: NextRequest): Promise<NextResponse> {
  const rejected = await authorizeAssistant(request);
  if (rejected) return rejected;
  let raw: unknown = null;
  try {
    const response = await fetch(
      new URL("/status", runtimeBaseUrl(process.env.NEXOLAB_AI_RUNTIME_BASE_URL)),
      {
        method: "GET",
        headers: { Accept: "application/json" },
        cache: "no-store",
        signal: AbortSignal.timeout(3_000),
      },
    );
    raw = response.ok ? await response.json().catch(() => ({ unreadable: true })) : { unreadable: true };
  } catch (error) {
    if (error instanceof Error && error.message.includes("loopback")) {
      return NextResponse.json(
        { ...toRuntimeStatus({ unreadable: true }), reasons: ["the AI runtime address is not loopback"] },
        { headers: { "Cache-Control": "no-store" } },
      );
    }
    raw = null;
  }
  return NextResponse.json(toRuntimeStatus(raw), { headers: { "Cache-Control": "no-store" } });
}
