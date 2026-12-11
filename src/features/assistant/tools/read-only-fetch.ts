/**
 * #2278 (AI-01): the only way the assistant's tools reach NEXOLAB data.
 *
 * Every request is a GET to an allow-listed Telemetry API path on the configured origin, made with the signed-in
 * user's own credentials. Anything else is refused before it leaves the process, whatever code asks for it, so a
 * reused repository can never be turned into a write path. The API still enforces permissions on every call.
 */

export class AssistantToolError extends Error {
  constructor(
    readonly code:
      | "forbidden_request"
      | "unauthenticated"
      | "denied"
      | "not_found"
      | "invalid_parameters"
      | "unavailable"
      | "upstream_error",
    message: string,
  ) {
    super(message);
    this.name = "AssistantToolError";
  }
}

/** Read paths the assistant may use (ADR 0012, `docs/architecture/ai-lite-tools.md`). */
const READ_PATHS: readonly RegExp[] = [
  /^\/api\/v1\/equipment$/,
  /^\/api\/v1\/equipment\/[^/]+$/,
  /^\/api\/v1\/equipment\/[^/]+\/structural-snapshot$/,
  /^\/api\/v1\/equipment\/[^/]+\/sensor-bindings$/,
  /^\/api\/v1\/telemetry\/latest$/,
  /^\/api\/v1\/telemetry\/history\/aggregate$/,
  /^\/api\/v1\/alerts$/,
];

export type AssistantCredentials = {
  /** `Authorization` header of the user's request (`Bearer …`). */
  authorization: string | null;
  /** `X-Organization-ID` of the user's request. */
  organizationId: string | null;
};

export function isAllowedAssistantPath(pathname: string): boolean {
  return READ_PATHS.some((pattern) => pattern.test(pathname));
}

export function createReadOnlyFetch(options: {
  apiBaseUrl: string;
  credentials: AssistantCredentials;
  fetchImpl?: typeof fetch;
}): typeof fetch {
  const base = new URL(options.apiBaseUrl);
  const fetchImpl = options.fetchImpl ?? fetch.bind(globalThis);
  return async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const request = input instanceof Request ? input : null;
    const url = new URL(request ? request.url : input instanceof URL ? input.href : String(input), base);
    const method = (init?.method ?? request?.method ?? "GET").toUpperCase();
    if (method !== "GET" || url.origin !== base.origin || !isAllowedAssistantPath(url.pathname)) {
      throw new AssistantToolError(
        "forbidden_request",
        `The assistant may not request ${method} ${url.pathname}`,
      );
    }
    if (init?.body != null)
      throw new AssistantToolError("forbidden_request", "The assistant sends no request body");
    const headers = new Headers({ Accept: "application/json" });
    if (options.credentials.authorization) headers.set("Authorization", options.credentials.authorization);
    if (options.credentials.organizationId)
      headers.set("X-Organization-ID", options.credentials.organizationId);
    // 401/403 travel back as responses: every reused client reports the status, and the tool maps it
    return fetchImpl(url, { method: "GET", headers, signal: init?.signal, cache: "no-store" });
  };
}
