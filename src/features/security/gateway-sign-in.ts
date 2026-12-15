/**
 * #2505: an entry gateway in front of the application may end its own sign-in while a page is open.
 * Some gateways then answer every request, API calls included, with a redirect to their sign-in.
 * A script cannot follow that redirect, so the page would see only a failed request and report a
 * lost connection for ever. A redirect is an answer, though, and it is told apart here.
 */
const RESTART_KEY = "nexolab.gateway-sign-in.restarted";
const RESTART_INTERVAL_MS = 5 * 60 * 1000;
const PROBE_TIMEOUT_MS = 5000;

/** True only when the server itself answered a same-origin request with a redirect. */
export async function gatewayAsksForSignIn(apiBaseUrl: string | null): Promise<boolean> {
  if (typeof window === "undefined" || !apiBaseUrl) return false;
  let origin: string;
  try {
    origin = new URL(apiBaseUrl, window.location.origin).origin;
  } catch {
    return false;
  }
  if (origin !== window.location.origin) return false;
  // A browser that knows it is offline has no answer to tell apart.
  if (typeof navigator !== "undefined" && navigator.onLine === false) return false;
  const controller = new AbortController();
  const timeout = globalThis.setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS);
  try {
    // The policy route is public inside the application and changes nothing.
    const response = await fetch(origin + "/api/v1/auth/device/policy", {
      method: "GET",
      credentials: "same-origin",
      redirect: "manual",
      cache: "no-store",
      headers: { Accept: "application/json" },
      signal: controller.signal,
    });
    return response.type === "opaqueredirect";
  } catch {
    return false;
  } finally {
    globalThis.clearTimeout(timeout);
  }
}

/**
 * Load the same address once, so that the gateway can run its sign-in and come back to this page
 * and chart. At most once in five minutes for a tab: a gateway that keeps redirecting gets a button,
 * never a loop.
 */
export function restartThroughGatewayOnce(now: number = Date.now()): boolean {
  try {
    const storage = window.sessionStorage;
    const last = Number(storage.getItem(RESTART_KEY) ?? "0");
    if (Number.isFinite(last) && last > 0 && now >= last && now - last < RESTART_INTERVAL_MS) return false;
    const mark = String(now);
    storage.setItem(RESTART_KEY, mark);
    if (storage.getItem(RESTART_KEY) !== mark) return false;
    window.location.reload();
    return true;
  } catch {
    // Without tab storage a repeat cannot be ruled out, so the operator decides.
    return false;
  }
}

/** The operator's own request to continue. */
export function restartThroughGateway(): void {
  window.location.reload();
}
