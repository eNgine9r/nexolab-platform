/**
 * #2505: the operator's own sessions and remembered browsers. Every call carries the bearer access
 * token; the server shows and changes only the caller's own rows. Nothing here reads the device cookie.
 */
export type DeviceEntryKind = "device" | "session";

export type DeviceEntry = {
  kind: DeviceEntryKind;
  id: string;
  browser: string | null;
  platform: string | null;
  current: boolean;
  status: "active" | "remembered";
  lastActiveAt: string;
  trustedUntil: string | null;
};

export type DeviceList = {
  trustEnabled: boolean;
  trustDays: number;
  currentRemembered: boolean;
  rememberAvailable: boolean;
  rememberUnavailableReason: string | null;
  items: DeviceEntry[];
};

export type DeviceFailure = "unauthenticated" | "not_found" | "offline";

export type DeviceResult<T> = { ok: true; value: T } | { ok: false; reason: DeviceFailure };

const REQUEST_TIMEOUT_MS = 10_000;
const ENTRIES_PATH = "/api/v1/auth/device/entries";

export function loadDeviceList(
  apiBaseUrl: string,
  fetchImpl: typeof fetch,
): Promise<DeviceResult<DeviceList>> {
  return request(apiBaseUrl, fetchImpl, "GET", ENTRIES_PATH, null, parseDeviceList);
}

/** `current` tells the caller that it has just ended its own browser and must leave the page. */
export function revokeDeviceEntry(
  apiBaseUrl: string,
  fetchImpl: typeof fetch,
  entry: Pick<DeviceEntry, "kind" | "id">,
): Promise<DeviceResult<{ current: boolean }>> {
  return request(
    apiBaseUrl,
    fetchImpl,
    "POST",
    `${ENTRIES_PATH}/revoke`,
    { kind: entry.kind, id: entry.id },
    (body) => {
      const record = asRecord(body);
      return record?.revoked === true ? { current: record.current === true } : null;
    },
  );
}

export function revokeOtherDevices(
  apiBaseUrl: string,
  fetchImpl: typeof fetch,
): Promise<DeviceResult<{ ended: number }>> {
  return request(apiBaseUrl, fetchImpl, "POST", `${ENTRIES_PATH}/revoke-others`, {}, (body) => {
    const record = asRecord(body);
    const devices = record?.revoked_devices;
    const sessions = record?.revoked_sessions;
    return typeof devices === "number" && typeof sessions === "number" ? { ended: devices + sessions } : null;
  });
}

async function request<T>(
  apiBaseUrl: string,
  fetchImpl: typeof fetch,
  method: "GET" | "POST",
  path: string,
  body: Record<string, string> | null,
  parse: (body: unknown) => T | null,
): Promise<DeviceResult<T>> {
  const controller = new AbortController();
  const timeout = globalThis.setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const response = await fetchImpl(apiBaseUrl.replace(/\/$/, "") + path, {
      method,
      credentials: "same-origin",
      redirect: "error",
      cache: "no-store",
      headers: {
        Accept: "application/json",
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
      signal: controller.signal,
    });
    if (response.status === 401) return { ok: false, reason: "unauthenticated" };
    if (response.status === 404) return { ok: false, reason: "not_found" };
    if (!response.ok) return { ok: false, reason: "offline" };
    const value = parse(await response.json().catch(() => null));
    return value === null ? { ok: false, reason: "offline" } : { ok: true, value };
  } catch {
    return { ok: false, reason: "offline" };
  } finally {
    globalThis.clearTimeout(timeout);
  }
}

function parseDeviceList(body: unknown): DeviceList | null {
  const root = asRecord(body);
  const policy = asRecord(root?.policy);
  const current = asRecord(root?.current);
  if (!root || !policy || !current || !Array.isArray(root.items)) return null;
  const items: DeviceEntry[] = [];
  for (const item of root.items) {
    const record = asRecord(item);
    const id = readString(record?.id);
    const lastActiveAt = readString(record?.last_active_at);
    if (!record || !id || !lastActiveAt || (record.kind !== "device" && record.kind !== "session")) {
      return null;
    }
    items.push({
      kind: record.kind,
      id,
      browser: readString(record.browser),
      platform: readString(record.platform),
      current: record.current === true,
      status: record.status === "remembered" ? "remembered" : "active",
      lastActiveAt,
      trustedUntil: readString(record.trusted_until),
    });
  }
  // This browser first, then the most recently used.
  items.sort((left, right) => Number(right.current) - Number(left.current));
  return {
    trustEnabled: policy.enabled === true,
    trustDays: typeof policy.trust_days === "number" ? Math.floor(policy.trust_days) : 0,
    currentRemembered: readString(current.device_id) !== null,
    rememberAvailable: current.remember_available === true,
    rememberUnavailableReason: readString(current.remember_unavailable_reason),
    items,
  };
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function readString(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}
