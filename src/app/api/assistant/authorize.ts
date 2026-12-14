import { NextResponse, type NextRequest } from "next/server";

import { ASSISTANT_PERMISSIONS } from "@/features/assistant/client/assistant-availability";
import { getServerTelemetryApiBaseUrl } from "@/lib/security/server-telemetry-api-origin";

type SessionMembership = { organization_id?: unknown; permissions?: unknown };

function forwardedHeaders(request: NextRequest): Headers {
  const headers = new Headers({ Accept: "application/json" });
  for (const name of ["authorization", "x-organization-id", "cookie", "user-agent"]) {
    const value = request.headers.get(name);
    if (value) headers.set(name, value);
  }
  return headers;
}

function denied(status: 401 | 403 | 503, code: string, message: string): NextResponse {
  return NextResponse.json(
    { detail: { code, message } },
    { status, headers: { "Cache-Control": "no-store" } },
  );
}

/**
 * #2442 (AI-04/11): the assistant's server routes act only for a signed-in user whose membership in the requested
 * organization grants every assistant permission (`dashboard.read`, `telemetry.read`). The session is checked by the
 * Telemetry API itself on every request, as for the Device Agent routes; nothing is cached. Returns a response to
 * send instead, or null to continue.
 */
export async function authorizeAssistant(request: NextRequest): Promise<NextResponse | null> {
  let response: Response;
  try {
    response = await fetch(new URL("/api/v1/auth/session", getServerTelemetryApiBaseUrl()), {
      method: "GET",
      headers: forwardedHeaders(request),
      cache: "no-store",
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    return denied(503, "security_session_unavailable", "Не вдалося перевірити права доступу.");
  }
  if (!response.ok) {
    return response.status === 401
      ? denied(401, "authentication_required", "Потрібна автентифікація оператора.")
      : denied(403, "access_denied", "Недостатньо прав для AI Асистента.");
  }
  const payload = (await response.json().catch(() => null)) as { memberships?: unknown } | null;
  const memberships = Array.isArray(payload?.memberships) ? (payload.memberships as SessionMembership[]) : [];
  const requested = request.headers.get("x-organization-id")?.trim() || null;
  const membership = requested
    ? memberships.find((item) => item.organization_id === requested)
    : memberships.length === 1
      ? memberships[0]
      : undefined;
  const granted = membership && Array.isArray(membership.permissions) ? membership.permissions : [];
  if (!membership || !ASSISTANT_PERMISSIONS.every((permission) => granted.includes(permission))) {
    return denied(403, "access_denied", "Недостатньо прав для AI Асистента.");
  }
  return null;
}
