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
  // #2283 (AI-06): which compressor controller is bound to the cabinet, and since when
  /^\/api\/v1\/equipment\/[^/]+\/controller-binding$/,
  // #2283 (AI-06): which energy meters are linked to the cabinet, and since when
  /^\/api\/v1\/equipment\/[^/]+\/energy-meters$/,
  // #2283 (AI-06): the cabinet's refrigeration circuits and their derived values at one moment (ADR 0010)
  /^\/api\/v1\/refrigeration\/circuits$/,
  /^\/api\/v1\/refrigeration\/circuits\/[^/]+\/derived$/,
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

/**
 * #2283 (AI-06, Product Owner decision 2026-12-12): raw history only for the metrics an engineering calculation needs,
 * of one controller (node and equipment named), over at most 31 days, one bounded page at a time. The readings stay
 * inside the tool that computes the result; a language model never receives them.
 */
export const RAW_HISTORY_PATH = "/api/v1/telemetry/history";
export const RAW_HISTORY_METRICS: ReadonlySet<string> = new Set([
  "compressor.speed",
  // #2283 (AI-06): the controller's reported state, for defrost cycles from confirmed states only
  "refrigeration.control_state",
  // #2283 (AI-06): a linked meter's cumulative energy counter, read at the period's edges and checkpoints only
  "electrical.energy.active",
]);
/**
 * #2283 (AI-06): a backend without the aggregated history API (#1811, e.g. the deployed 75ceb465) has statistics only
 * from raw readings; temperatures and pressures of one device may then be read raw, under the same bounds.
 */
export const RAW_HISTORY_METRIC_FAMILIES: readonly string[] = ["temperature", "pressure"];

export function isRawHistoryMetric(metric: string): boolean {
  return (
    RAW_HISTORY_METRICS.has(metric) ||
    RAW_HISTORY_METRIC_FAMILIES.some((family) => metric === family || metric.startsWith(`${family}.`))
  );
}

export const RAW_HISTORY_MAX_DAYS = 31;
export const RAW_HISTORY_MAX_PAGE = 1000;
const RAW_HISTORY_KEYS: ReadonlySet<string> = new Set([
  "node_id",
  "equipment_id",
  // #2283 (AI-06): optional; it only narrows the read to one series (statistics without aggregated history)
  "channel_id",
  "metric",
  "from",
  "to",
  "snapshot_at",
  "limit",
  "offset",
]);
const RAW_HISTORY_REQUIRED = ["node_id", "equipment_id", "metric", "from", "to"] as const;

export function isAllowedRawHistoryRequest(url: URL): boolean {
  if (url.pathname !== RAW_HISTORY_PATH) return false;
  const params = url.searchParams;
  const keys = [...params.keys()];
  // one value per key and nothing outside the list: no quality or alarm filters, no second metric or channel
  if (keys.some((key) => !RAW_HISTORY_KEYS.has(key) || params.getAll(key).length !== 1)) return false;
  if (params.has("channel_id") && !params.get("channel_id")) return false;
  if (RAW_HISTORY_REQUIRED.some((key) => !params.get(key))) return false;
  if (!isRawHistoryMetric(params.get("metric") as string)) return false;
  const from = Date.parse(params.get("from") as string);
  const to = Date.parse(params.get("to") as string);
  if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from) return false;
  if (to - from > RAW_HISTORY_MAX_DAYS * 24 * 3_600_000) return false;
  const limit = params.get("limit");
  if (limit !== null && !(/^[1-9]\d{0,3}$/.test(limit) && Number(limit) <= RAW_HISTORY_MAX_PAGE))
    return false;
  const offset = params.get("offset");
  // the history loader pages by time; an offset beyond the first page is never needed
  return offset === null || offset === "0";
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
    if (
      method !== "GET" ||
      url.origin !== base.origin ||
      !(isAllowedAssistantPath(url.pathname) || isAllowedRawHistoryRequest(url))
    ) {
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
