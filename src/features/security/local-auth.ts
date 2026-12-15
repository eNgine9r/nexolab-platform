import {
  getSecurityCredentials,
  GOOGLE_HANDOFF_KEY,
  notifySecurityCredentialsInvalidated,
  notifySecurityCredentialsUpdated,
  SELECTED_ORGANIZATION_KEY,
  setSecurityCredentials,
  type SecurityCredentialProvider,
  type SecurityCredentialSnapshot,
} from "./security-session";

const ACCESS_TOKEN_KEY = "nexolab.local-auth.access-token";
const REFRESH_TOKEN_KEY = "nexolab.local-auth.refresh-token";
const ACCESS_EXPIRES_AT_KEY = "nexolab.local-auth.access-expires-at";
const SUBJECT_KEY = "nexolab.local-auth.subject";
const SESSION_ID_KEY = "nexolab.local-auth.session-id";
const LOGGED_OUT_SESSION_IDS_KEY = "nexolab.local-auth.logged-out-session-ids";
const PEER_ADOPTION_BLOCKED_KEY = "nexolab.local-auth.peer-adoption-blocked";
const BROWSER_SESSION_BINDING_KEY = "nexolab.local-auth.browser-session-binding";
// #2505: never a secret. The restore secret itself lives only in an HttpOnly cookie that script cannot read.
// The hint only says that this browser profile was remembered, for whom and until when, so that an ordinary
// browser does not ask the server to restore a session it never had.
const DEVICE_TRUST_HINT_KEY = "nexolab.local-auth.device-trust";
const SIGN_OUT_PENDING_KEY = "nexolab.local-auth.sign-out-pending";
const SIGN_OUT_NOTICE_KEY = "nexolab.local-auth.sign-out-notice";
const DEVICE_OFFER_DECLINED_KEY = "nexolab.local-auth.device-offer-declined";
const REFRESH_SKEW_MS = 30_000;
const PEER_SESSION_WAIT_MS = 150;
const PEER_SESSION_LATE_WAIT_MS = 500;
const AUTH_REQUEST_TIMEOUT_MS = 10_000;
const REFRESH_LOCK_NAME = "nexolab.local-auth.refresh";
const SESSION_CHANNEL_NAME = "nexolab.local-auth.session";

/** Why the browser was not remembered although the operator asked for it. */
export type DeviceTrustNotice = "storage_blocked" | "insecure_origin" | "disabled" | "unavailable";

export type LocalAuthResult =
  { ok: true; deviceTrustNotice?: DeviceTrustNotice } | { ok: false; status: number | null };

export type DeviceTrustPolicy = { enabled: boolean; trustDays: number };

/** What the last attempt to restore a remembered browser means for the page that waits for a session. */
export type LocalSessionRestoreState = "idle" | "offline" | "forbidden";

export type GoogleSessionResult =
  { ok: true } | { ok: false; reason: "expired" | "forbidden" | "unavailable" | "disabled" | "limited" };

type LocalTokenPayload = {
  access_token: string;
  refresh_token: string;
  subject: string;
  session_id: string;
  expires_in: number;
  refresh_expires_in: number;
  device_trust: DeviceTrustPayload | null;
};

type DeviceTrustPayload =
  { status: "active"; expiresAt: number } | { status: "unavailable"; reason: string | null };

type DeviceTrustHint = { subject: string; expiresAt: number };

type RestoreAttempt =
  | { outcome: "restored"; pair: LocalTokenPayload }
  | { outcome: "skipped" | "invalid" | "forbidden" | "offline" };

type TokenPairRequestResult =
  { ok: true; value: LocalTokenPayload } | { ok: false; status: number | null; terminal: boolean };

type BrowserTokenSnapshot = {
  accessToken: string;
  refreshToken: string;
  subject: string;
  sessionId: string;
  expiresAt: number;
};

type BrowserSessionBinding = {
  subject: string;
  sessionId: string;
};

type LocalAuthChannelMessage =
  | ({ type: "session-request"; requestId: string } & BrowserSessionBinding)
  | ({ type: "session-response"; requestId: string } & BrowserTokenSnapshot)
  | ({ type: "session-update" } & BrowserTokenSnapshot)
  | { type: "session-clear"; refreshToken?: string; sessionId?: string };

type LockManagerLike = {
  request<T>(name: string, callback: () => Promise<T>): Promise<T>;
};

type PendingPeerRequest = {
  resolve: (value: boolean) => void;
  candidate: BrowserTokenSnapshot | null;
  expectedSubject: string;
  expectedSessionId: string;
  settled: boolean;
  timer: number;
};

let channel: BroadcastChannel | null = null;
let refreshPromise: Promise<SecurityCredentialSnapshot> | null = null;
let restoreState: LocalSessionRestoreState = "idle";
let signOutPendingInMemory = false;
// The server has already said that this browser is not remembered. Without readable storage there is
// no hint to clear, so the answer is kept for the life of the tab instead of being asked again.
let restoreRefused = false;
const pendingPeerRequests = new Map<string, PendingPeerRequest>();

// #2102: one provider per (API, organization). The route-persistent telemetry client shares its WebSocket, request
// de-duplication and cache by provider identity; a new provider per call opened a new socket per hook.
const localCredentialProviders = new Map<string, SecurityCredentialProvider>();

export function createLocalCredentialProvider(
  apiBaseUrl: string,
  organizationId: string | null,
): SecurityCredentialProvider {
  const normalizedBaseUrl = normalizeBaseUrl(apiBaseUrl);
  const cacheKey = `${normalizedBaseUrl}\u0000${organizationId ?? ""}`;
  const cached = localCredentialProviders.get(cacheKey);
  if (cached) return cached;
  const provider = createUncachedLocalCredentialProvider(normalizedBaseUrl, organizationId);
  localCredentialProviders.set(cacheKey, provider);
  return provider;
}

function createUncachedLocalCredentialProvider(
  normalizedBaseUrl: string,
  organizationId: string | null,
): SecurityCredentialProvider {
  return async (): Promise<SecurityCredentialSnapshot> => {
    if (typeof window === "undefined") {
      return { accessToken: null, organizationId };
    }

    ensureSessionChannel();
    const current = getSecurityCredentials();
    const resolvedOrganizationId = current.organizationId ?? organizationId;

    if (!readBrowserTokenSnapshot()) {
      await requestPeerSession();
    }

    const peerOrganizationId = reconcileOrganization(resolvedOrganizationId, current.organizationId);
    const fresh = currentBrowserCredentialSnapshot(peerOrganizationId);
    if (fresh) return fresh;

    if (!window.sessionStorage.getItem(REFRESH_TOKEN_KEY) && !canRestoreFromDevice(normalizedBaseUrl)) {
      const snapshot = {
        accessToken: null,
        organizationId: peerOrganizationId,
      };
      setSecurityCredentials(snapshot);
      return snapshot;
    }

    // One refresh or one device restore per browser profile at a time: the Web Lock serializes tabs,
    // and the shared promise serializes callers inside this tab.
    const activeRefresh =
      refreshPromise ??
      withRefreshLock(() =>
        refreshCredentialSnapshot(
          normalizedBaseUrl,
          peerOrganizationId,
          getSecurityCredentials().organizationId,
        ),
      );
    refreshPromise = activeRefresh;
    try {
      return await activeRefresh;
    } finally {
      if (refreshPromise === activeRefresh) {
        refreshPromise = null;
      }
    }
  };
}

export async function signInWithLocalPassword(
  apiBaseUrl: string,
  username: string,
  password: string,
  options: { rememberDevice?: boolean } = {},
): Promise<LocalAuthResult> {
  ensureSessionChannel();
  const normalizedBaseUrl = normalizeBaseUrl(apiBaseUrl);
  const remember = options.rememberDevice === true;
  const supported = deviceTrustSupported(normalizedBaseUrl);
  const result = await requestTokenPair(normalizedBaseUrl + "/api/v1/auth/local/login", {
    username: username.trim(),
    password,
    // The server decides. The flag is omitted where the browser could not keep a Secure cookie anyway.
    ...(remember && supported ? { remember_device: true } : {}),
  });
  if (!result.ok) {
    clearLocalAuthStorage();
    return { ok: false, status: result.status };
  }
  activateLocalSession(result.value, getSecurityCredentials().organizationId);
  clearSignOutNotice();
  const previous = readDeviceTrustHint();
  if (
    supported &&
    previous !== "unknown" &&
    previous &&
    previous.subject !== result.value.subject &&
    result.value.device_trust?.status !== "active"
  ) {
    // Another operator signed in on a browser that was remembered for someone else, and did not
    // ask to be remembered. The cookie still belongs to the previous operator: end that trust, so
    // the next visit does not silently open the previous operator's account.
    await requestDeviceRoute(normalizedBaseUrl, "/api/v1/auth/device/forget", {});
    clearDeviceTrustHint();
  }
  if (!remember) return { ok: true };
  if (!supported) return { ok: true, deviceTrustNotice: "insecure_origin" };
  const notice = await settleDeviceTrust(normalizedBaseUrl, result.value);
  return notice ? { ok: true, deviceTrustNotice: notice } : { ok: true };
}

/** Whether this page can hold the device cookie at all: same-origin API over HTTPS. */
export function deviceTrustSupported(apiBaseUrl: string | null): boolean {
  if (typeof window === "undefined" || !apiBaseUrl) return false;
  try {
    return window.location.protocol === "https:" && normalizeBaseUrl(apiBaseUrl) === window.location.origin;
  } catch {
    return false;
  }
}

/** Server policy for the sign-in form. Null when it cannot be read: the choice is then not offered. */
export async function loadDeviceTrustPolicy(
  apiBaseUrl: string | null,
  signal?: AbortSignal,
): Promise<DeviceTrustPolicy | null> {
  if (typeof window === "undefined" || !apiBaseUrl) return null;
  try {
    const response = await fetch(normalizeBaseUrl(apiBaseUrl) + "/api/v1/auth/device/policy", {
      method: "GET",
      credentials: "same-origin",
      redirect: "error",
      cache: "no-store",
      headers: { Accept: "application/json" },
      signal,
    });
    if (!response.ok) return null;
    const record = asRecord(await readJson(response));
    const trustDays = record?.trust_days;
    if (!record || typeof record.enabled !== "boolean" || typeof trustDays !== "number") return null;
    return { enabled: record.enabled && trustDays >= 1, trustDays: Math.floor(trustDays) };
  } catch {
    return null;
  }
}

/**
 * Remember this browser for the session that an explicit sign-in has just created. Used by the Google
 * handoff, where there is no password form to carry the choice, and by «Мої пристрої».
 */
export async function rememberThisDevice(apiBaseUrl: string | null): Promise<DeviceTrustNotice | null> {
  if (typeof window === "undefined" || !apiBaseUrl) return "unavailable";
  const normalizedBaseUrl = normalizeBaseUrl(apiBaseUrl);
  if (!deviceTrustSupported(normalizedBaseUrl)) return "insecure_origin";
  const snapshot = readBrowserTokenSnapshot();
  if (!snapshot) return "unavailable";
  // Both tokens: the server remembers a browser only for whoever holds the whole session.
  const response = await requestDeviceRoute(normalizedBaseUrl, "/api/v1/auth/device/remember", {
    accessToken: snapshot.accessToken,
    body: { refresh_token: snapshot.refreshToken },
  });
  if (!response || response.status !== 200) return "unavailable";
  const trust = parseDeviceTrust(response.body);
  if (!trust) return "unavailable";
  return settleDeviceTrust(normalizedBaseUrl, { ...tokenPayloadOf(snapshot), device_trust: trust });
}

export function getLocalSessionRestoreState(): LocalSessionRestoreState {
  return restoreState;
}

/** True while a sign-out on this browser has not been confirmed by the server. */
export function isSignOutUnconfirmed(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.sessionStorage.getItem(SIGN_OUT_NOTICE_KEY) === "1" || isRestoreBlocked();
  } catch {
    return isRestoreBlocked();
  }
}

/**
 * Finish a sign-out that the server did not confirm: ask it again to drop this browser's trust.
 * Automatic restore stays blocked until this succeeds or the operator signs in again.
 */
export async function settlePendingSignOut(apiBaseUrl: string | null): Promise<boolean> {
  if (typeof window === "undefined" || !apiBaseUrl) return false;
  if (!isSignOutUnconfirmed()) return true;
  const normalizedBaseUrl = normalizeBaseUrl(apiBaseUrl);
  if (!deviceTrustSupported(normalizedBaseUrl)) return false;
  const response = await requestDeviceRoute(normalizedBaseUrl, "/api/v1/auth/device/forget", {});
  if (!response || response.status !== 204) return false;
  clearDeviceTrustHint();
  unblockRestore();
  clearSignOutNotice();
  return true;
}

function activateLocalSession(pair: LocalTokenPayload, organizationId: string | null): void {
  allowPeerAdoption();
  writeBrowserSessionBinding({
    subject: pair.subject,
    sessionId: pair.session_id,
  });
  storeTokenPair(pair, true);
  setSecurityCredentials({ accessToken: pair.access_token, organizationId });
}

// Only the dedicated handoff page calls this. The gateway supplies the identity.
export async function exchangeGoogleSession(
  apiBaseUrl: string | null,
  signal: AbortSignal,
): Promise<GoogleSessionResult> {
  if (typeof window === "undefined" || apiBaseUrl !== window.location.origin) {
    return { ok: false, reason: "disabled" };
  }
  if (signal.aborted) return { ok: false, reason: "unavailable" };
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal.addEventListener("abort", abort, { once: true });
  const timeout = globalThis.setTimeout(abort, AUTH_REQUEST_TIMEOUT_MS);
  try {
    const previousBinding = readBrowserSessionBinding();
    // #2505: Google has just admitted this person. On a browser they asked to remember, continue with
    // that trust instead of a second, unlinked session. The server restores it only for the same
    // verified person; for anyone else it refuses, and the ordinary exchange below decides.
    if (canRestoreFromDevice(window.location.origin)) {
      const attempt = await requestDeviceRestore(window.location.origin);
      if (controller.signal.aborted) return { ok: false, reason: "unavailable" };
      if (attempt.outcome === "restored") {
        adoptHandoffSession(attempt.pair, previousBinding);
        noteDeviceTrust(attempt.pair);
        notifySecurityCredentialsUpdated();
        return { ok: true };
      }
      if (attempt.outcome === "invalid") clearDeviceTrustHint();
    }
    const response = await fetch("/api/v1/auth/google/session", {
      method: "POST",
      mode: "same-origin",
      credentials: "same-origin",
      redirect: "error",
      cache: "no-store",
      referrerPolicy: "origin",
      headers: { Accept: "application/json", "X-Nexolab-SSO": "1" },
      signal: controller.signal,
    });
    const pair = response.ok ? parseTokenPair(await readJson(response)) : null;
    if (controller.signal.aborted) return { ok: false, reason: "unavailable" };
    if (response.status === 404) return { ok: false, reason: "disabled" };
    if (!response.ok && ![401, 403, 429].includes(response.status)) {
      return { ok: false, reason: "unavailable" };
    }

    if (!response.ok || !pair) {
      // A different Google account may have been selected. Never fall back to
      // the previous operator or organization, or log other tabs out on failure.
      blockPeerAdoption();
      if (previousBinding) clearBrowserSessionBinding(previousBinding.sessionId);
      clearLocalAuthStorage();
      setSecurityCredentials({ accessToken: null, organizationId: null });
      if (response.status === 401) return { ok: false, reason: "expired" };
      if (response.status === 403) return { ok: false, reason: "forbidden" };
      if (response.status === 429) return { ok: false, reason: "limited" };
      return { ok: false, reason: "unavailable" };
    }

    adoptHandoffSession(pair, previousBinding);
    const remembered = readDeviceTrustHint();
    if (remembered !== "unknown" && remembered && remembered.subject !== pair.subject) {
      // Another person signed in on this browser. The previous operator's trust ends here, and it ends
      // before anything can be remembered for the new one.
      await requestDeviceRoute(window.location.origin, "/api/v1/auth/device/forget", {});
      clearDeviceTrustHint();
    }
    notifySecurityCredentialsUpdated();
    return { ok: true };
  } catch {
    return { ok: false, reason: "unavailable" };
  } finally {
    globalThis.clearTimeout(timeout);
    signal.removeEventListener("abort", abort);
  }
}

/** Replace whatever this tab held with the session that the gateway handoff has just produced. */
function adoptHandoffSession(pair: LocalTokenPayload, previousBinding: BrowserSessionBinding | null): void {
  // A different Google account may have been selected. Never keep the
  // previous operator's tokens, binding or organization.
  blockPeerAdoption();
  if (previousBinding) clearBrowserSessionBinding(previousBinding.sessionId);
  clearLocalAuthStorage();
  setSecurityCredentials({ accessToken: null, organizationId: null });
  // A direct OAuth return also needs the loop guard. The dashboard releases
  // it once the local session and organization have been verified.
  window.sessionStorage.setItem(GOOGLE_HANDOFF_KEY, "1");
  try {
    window.localStorage.removeItem(SELECTED_ORGANIZATION_KEY);
  } catch {
    // Persistent preferences are optional. The new session stays tab-local.
  }
  activateLocalSession(pair, null);
  clearSignOutNotice();
}

/**
 * The policy to offer after a sign-in that has no form of its own (Google), or null when there is
 * nothing to offer: no HTTPS, policy off, this browser already remembered, or the offer declined
 * before. The question is asked once, not at every visit.
 */
export async function deviceTrustOffer(apiBaseUrl: string | null): Promise<DeviceTrustPolicy | null> {
  if (!deviceTrustSupported(apiBaseUrl) || isRestoreBlocked()) return null;
  const hint = readDeviceTrustHint();
  if (hint === "unknown" || hint) return null;
  try {
    if (window.localStorage.getItem(DEVICE_OFFER_DECLINED_KEY) === "1") return null;
  } catch {
    return null;
  }
  const policy = await loadDeviceTrustPolicy(apiBaseUrl);
  return policy?.enabled ? policy : null;
}

/** Remember that the operator chose not to be remembered here, so the question is not repeated. */
export function declineDeviceTrustOffer(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(DEVICE_OFFER_DECLINED_KEY, "1");
  } catch {
    // Without storage the question may come back; it never remembers by itself.
  }
}

export async function signOutLocal(apiBaseUrl: string): Promise<void> {
  if (typeof window === "undefined") return;

  let logoutSessionId = readBrowserTokenSnapshot()?.sessionId ?? null;
  let remembered = false;
  let requested = false;
  let confirmed = false;
  try {
    const normalizedBaseUrl = normalizeBaseUrl(apiBaseUrl);
    remembered = deviceTrustSupported(normalizedBaseUrl) && readDeviceTrustHint() !== null;
    if (refreshPromise) {
      await refreshPromise.catch(() => undefined);
    }
    await withRefreshLock(async () => {
      if (ensureSessionChannel()) {
        await requestPeerSession();
      }
      const current = readBrowserTokenSnapshot();
      logoutSessionId ??= current?.sessionId ?? null;
      const refreshToken = current?.refreshToken ?? null;
      if (refreshToken) {
        requested = true;
        confirmed = await requestLogout(normalizedBaseUrl, refreshToken);
      } else if (remembered) {
        // The short session is gone but the browser is still remembered: the cookie ends its own trust.
        requested = true;
        const response = await requestDeviceRoute(normalizedBaseUrl, "/api/v1/auth/device/forget", {});
        confirmed = response?.status === 204;
      }
    });
  } finally {
    // «Вийти» removes the trust on this browser. If the server has not confirmed it, the cookie may
    // still be valid there: automatic restore stays off until the revocation is confirmed.
    clearDeviceTrustHint();
    if (confirmed) {
      unblockRestore();
      clearSignOutNotice();
    } else if (requested || remembered) {
      if (remembered) blockRestore();
      setSignOutNotice();
    }
    restoreState = "idle";
    if (logoutSessionId) {
      markLoggedOutSession(logoutSessionId);
      clearBrowserSessionBinding(logoutSessionId);
    }
    blockPeerAdoption();
    clearLocalAuthStorage();
    broadcastMessage({
      type: "session-clear",
      ...(logoutSessionId ? { sessionId: logoutSessionId } : {}),
    });
    setSecurityCredentials({ accessToken: null, organizationId: null });
  }
}

export function clearLocalAuthStorage(): void {
  if (typeof window === "undefined") return;
  window.sessionStorage.removeItem(ACCESS_TOKEN_KEY);
  window.sessionStorage.removeItem(REFRESH_TOKEN_KEY);
  window.sessionStorage.removeItem(ACCESS_EXPIRES_AT_KEY);
  window.sessionStorage.removeItem(SUBJECT_KEY);
  window.sessionStorage.removeItem(SESSION_ID_KEY);
}

async function refreshCredentialSnapshot(
  normalizedBaseUrl: string,
  resolvedOrganizationId: string | null,
  organizationAtStart: string | null,
): Promise<SecurityCredentialSnapshot> {
  if (ensureSessionChannel()) {
    await requestPeerSession();
  }

  let effectiveOrganizationId = reconcileOrganization(resolvedOrganizationId, organizationAtStart);
  const peerFresh = currentBrowserCredentialSnapshot(effectiveOrganizationId);
  if (peerFresh) return peerFresh;

  const refreshToken = window.sessionStorage.getItem(REFRESH_TOKEN_KEY);
  if (!refreshToken) {
    // A closed browser leaves no tab state. A remembered browser gets a new short session here,
    // while the caller is still showing its loading state.
    const restored = await restoreRememberedSession(normalizedBaseUrl, effectiveOrganizationId, null);
    if (restored) return restored;
    const snapshot = {
      accessToken: null,
      organizationId: effectiveOrganizationId,
    };
    setSecurityCredentials(snapshot);
    return snapshot;
  }

  let refreshed = await requestTokenPair(normalizedBaseUrl + "/api/v1/auth/local/refresh", {
    refresh_token: refreshToken,
  });
  if (!refreshed.ok && !refreshed.terminal) {
    refreshed = await requestTokenPair(normalizedBaseUrl + "/api/v1/auth/local/refresh", {
      refresh_token: refreshToken,
    });
  }

  if (window.sessionStorage.getItem(REFRESH_TOKEN_KEY) !== refreshToken) {
    return currentCredentialSnapshot(getSecurityCredentials().organizationId);
  }

  effectiveOrganizationId = reconcileOrganization(effectiveOrganizationId, organizationAtStart);

  if (!refreshed.ok) {
    if (refreshed.terminal) {
      if (ensureSessionChannel()) {
        await requestPeerSession();
      }
      if (window.sessionStorage.getItem(REFRESH_TOKEN_KEY) !== refreshToken) {
        return currentCredentialSnapshot(getSecurityCredentials().organizationId);
      }
      const rejectedSnapshot = readBrowserTokenSnapshot();
      // The short session has ended on the server (for example after a night with the lid closed).
      // A remembered browser continues with a new one; everything else falls through to one sign-in.
      const restored = await restoreRememberedSession(
        normalizedBaseUrl,
        effectiveOrganizationId,
        rejectedSnapshot,
      );
      if (restored) return restored;
      if (rejectedSnapshot?.sessionId) {
        markLoggedOutSession(rejectedSnapshot.sessionId);
        clearBrowserSessionBinding(rejectedSnapshot.sessionId);
      }
      blockPeerAdoption();
      clearLocalAuthStorage();
      broadcastMessage({
        type: "session-clear",
        refreshToken,
        ...(rejectedSnapshot?.sessionId ? { sessionId: rejectedSnapshot.sessionId } : {}),
      });
      const snapshot = {
        accessToken: null,
        organizationId: effectiveOrganizationId,
      };
      setSecurityCredentials(snapshot);
      notifySecurityCredentialsInvalidated();
      return snapshot;
    }
    return currentCredentialSnapshot(effectiveOrganizationId);
  }

  storeTokenPair(refreshed.value, true);
  const snapshot = {
    accessToken: refreshed.value.access_token,
    organizationId: effectiveOrganizationId,
  };
  setSecurityCredentials(snapshot);
  return snapshot;
}

async function withRefreshLock<T>(callback: () => Promise<T>): Promise<T> {
  if (typeof navigator === "undefined") return callback();
  const locks = (navigator as Navigator & { locks?: LockManagerLike }).locks;
  return locks ? locks.request(REFRESH_LOCK_NAME, callback) : callback();
}

async function requestPeerSession(): Promise<boolean> {
  if (isPeerAdoptionBlocked()) return false;
  const activeChannel = ensureSessionChannel();
  if (!activeChannel) return false;

  const current = readBrowserTokenSnapshot();
  const binding = current
    ? { subject: current.subject, sessionId: current.sessionId }
    : readBrowserSessionBinding();
  if (!binding) return false;

  const requestId =
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID()
      : String(Date.now()) + "-" + Math.random().toString(16).slice(2);

  return new Promise<boolean>((resolve) => {
    const pending: PendingPeerRequest = {
      resolve,
      candidate: null,
      expectedSubject: binding.subject,
      expectedSessionId: binding.sessionId,
      settled: false,
      timer: 0,
    };
    pending.timer = window.setTimeout(() => {
      if (pending.candidate) {
        finalizePendingPeerRequest(requestId);
        return;
      }

      pending.settled = true;
      resolve(false);
      pending.timer = window.setTimeout(() => {
        finalizePendingPeerRequest(requestId);
      }, PEER_SESSION_LATE_WAIT_MS);
    }, PEER_SESSION_WAIT_MS);
    pendingPeerRequests.set(requestId, pending);
    activeChannel.postMessage({
      type: "session-request",
      requestId,
      ...binding,
    } satisfies LocalAuthChannelMessage);
  });
}

function ensureSessionChannel(): BroadcastChannel | null {
  if (typeof window === "undefined" || typeof BroadcastChannel === "undefined") {
    return null;
  }
  if (channel) return channel;

  channel = new BroadcastChannel(SESSION_CHANNEL_NAME);
  channel.addEventListener("message", (event: MessageEvent<unknown>) => {
    const message = parseChannelMessage(event.data);
    if (!message) return;

    if (message.type === "session-request") {
      const snapshot = readBrowserTokenSnapshot();
      if (snapshot && snapshot.subject === message.subject && snapshot.sessionId === message.sessionId) {
        channel?.postMessage({
          type: "session-response",
          requestId: message.requestId,
          ...snapshot,
        } satisfies LocalAuthChannelMessage);
      }
      return;
    }

    if (message.type === "session-clear") {
      const current = readBrowserTokenSnapshot();
      if (message.sessionId) {
        markLoggedOutSession(message.sessionId);
        clearBrowserSessionBinding(message.sessionId);
      }
      if (!current) return;
      if (message.sessionId && current.sessionId !== message.sessionId) return;
      if (message.refreshToken && current.refreshToken !== message.refreshToken) return;
      markLoggedOutSession(current.sessionId);
      blockPeerAdoption();
      clearLocalAuthStorage();
      setSecurityCredentials({
        accessToken: null,
        organizationId: getSecurityCredentials().organizationId,
      });
      notifySecurityCredentialsInvalidated();
      return;
    }

    if (message.type === "session-response") {
      const pending = pendingPeerRequests.get(message.requestId);
      if (pending) {
        recordPendingPeerResponse(pending, message);
        return;
      }

      const binding = readBrowserSessionBinding();
      if (!binding || binding.subject !== message.subject || binding.sessionId !== message.sessionId) {
        return;
      }

      const current = readBrowserTokenSnapshot();
      const accepted = adoptBrowserTokenSnapshot(message);
      if (accepted && browserTokenSnapshotChanged(current, message)) {
        notifySecurityCredentialsUpdated();
      }
      return;
    }

    const current = readBrowserTokenSnapshot();
    if (!current) return;
    const accepted = adoptBrowserTokenSnapshot(message);
    if (accepted && browserTokenSnapshotChanged(current, message)) {
      notifySecurityCredentialsUpdated();
    }
  });
  return channel;
}

function recordPendingPeerResponse(pending: PendingPeerRequest, snapshot: BrowserTokenSnapshot): void {
  if (snapshot.subject !== pending.expectedSubject || snapshot.sessionId !== pending.expectedSessionId) {
    return;
  }

  const current = readBrowserTokenSnapshot();
  if (current && (current.subject !== snapshot.subject || current.sessionId !== snapshot.sessionId)) {
    return;
  }

  const candidate = pending.candidate;
  if (!candidate || snapshot.expiresAt > candidate.expiresAt) {
    pending.candidate = snapshot;
  }
}

function finalizePendingPeerRequest(requestId: string): boolean {
  const pending = pendingPeerRequests.get(requestId);
  if (!pending) return false;

  window.clearTimeout(pending.timer);
  pendingPeerRequests.delete(requestId);

  if (!pending.candidate) {
    if (!pending.settled) pending.resolve(false);
    return false;
  }

  const previous = readBrowserTokenSnapshot();
  const accepted = adoptBrowserTokenSnapshot(pending.candidate);
  if (!pending.settled) {
    pending.resolve(accepted);
  } else if (accepted && browserTokenSnapshotChanged(previous, pending.candidate)) {
    notifySecurityCredentialsUpdated();
  }
  return accepted;
}

function browserTokenSnapshotChanged(
  previous: BrowserTokenSnapshot | null,
  next: BrowserTokenSnapshot,
): boolean {
  return (
    !previous ||
    previous.accessToken !== next.accessToken ||
    previous.refreshToken !== next.refreshToken ||
    previous.subject !== next.subject ||
    previous.sessionId !== next.sessionId ||
    previous.expiresAt !== next.expiresAt
  );
}

function broadcastMessage(message: LocalAuthChannelMessage): void {
  ensureSessionChannel()?.postMessage(message);
}

function storeTokenPair(payload: LocalTokenPayload, broadcast: boolean): void {
  if (typeof window === "undefined") return;
  const snapshot = {
    accessToken: payload.access_token,
    refreshToken: payload.refresh_token,
    subject: payload.subject,
    sessionId: payload.session_id,
    expiresAt: Date.now() + payload.expires_in * 1_000,
  };
  writeBrowserTokenSnapshot(snapshot);
  if (broadcast) {
    broadcastMessage({ type: "session-update", ...snapshot });
  }
}

function adoptBrowserTokenSnapshot(snapshot: BrowserTokenSnapshot): boolean {
  if (isPeerAdoptionBlocked() || isLoggedOutSession(snapshot.sessionId)) return false;
  const current = readBrowserTokenSnapshot();
  if (current && (current.subject !== snapshot.subject || current.sessionId !== snapshot.sessionId)) {
    return false;
  }
  if (!current) {
    const binding = readBrowserSessionBinding();
    if (!binding || binding.subject !== snapshot.subject || binding.sessionId !== snapshot.sessionId) {
      return false;
    }
  }
  if (current && current.expiresAt > snapshot.expiresAt) return false;
  writeBrowserTokenSnapshot(snapshot);
  const credentials = getSecurityCredentials();
  setSecurityCredentials({
    accessToken: snapshot.accessToken,
    organizationId: credentials.organizationId,
  });
  return true;
}

function writeBrowserTokenSnapshot(snapshot: BrowserTokenSnapshot): void {
  window.sessionStorage.setItem(ACCESS_TOKEN_KEY, snapshot.accessToken);
  window.sessionStorage.setItem(REFRESH_TOKEN_KEY, snapshot.refreshToken);
  window.sessionStorage.setItem(ACCESS_EXPIRES_AT_KEY, String(snapshot.expiresAt));
  window.sessionStorage.setItem(SUBJECT_KEY, snapshot.subject);
  window.sessionStorage.setItem(SESSION_ID_KEY, snapshot.sessionId);
}

function readBrowserTokenSnapshot(): BrowserTokenSnapshot | null {
  if (typeof window === "undefined") return null;
  const accessToken = window.sessionStorage.getItem(ACCESS_TOKEN_KEY);
  const refreshToken = window.sessionStorage.getItem(REFRESH_TOKEN_KEY);
  const expiresAt = readExpiresAt();
  if (!accessToken || !refreshToken || expiresAt <= 0) return null;

  const accessIdentity = readAccessTokenIdentity(accessToken);
  const subject = window.sessionStorage.getItem(SUBJECT_KEY) ?? accessIdentity?.subject ?? null;
  const sessionId = window.sessionStorage.getItem(SESSION_ID_KEY) ?? accessIdentity?.sessionId ?? null;
  if (!subject || !sessionId) return null;
  if (isLoggedOutSession(sessionId)) {
    clearLocalAuthStorage();
    return null;
  }
  window.sessionStorage.setItem(SUBJECT_KEY, subject);
  window.sessionStorage.setItem(SESSION_ID_KEY, sessionId);
  return { accessToken, refreshToken, subject, sessionId, expiresAt };
}

function currentBrowserCredentialSnapshot(organizationId: string | null): SecurityCredentialSnapshot | null {
  const snapshot = readBrowserTokenSnapshot();
  if (!snapshot || snapshot.expiresAt <= Date.now() + REFRESH_SKEW_MS) {
    return null;
  }
  const credentials = {
    accessToken: snapshot.accessToken,
    organizationId,
  };
  setSecurityCredentials(credentials);
  return credentials;
}

function reconcileOrganization(
  fallbackOrganizationId: string | null,
  organizationAtStart: string | null,
): string | null {
  const latestOrganizationId = getSecurityCredentials().organizationId;
  return latestOrganizationId === organizationAtStart ? fallbackOrganizationId : latestOrganizationId;
}

async function requestTokenPair(
  url: string,
  payload: Record<string, string | boolean>,
): Promise<TokenPairRequestResult> {
  const controller = new AbortController();
  const timeout = globalThis.setTimeout(() => controller.abort(), AUTH_REQUEST_TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      method: "POST",
      credentials: "same-origin",
      redirect: "error",
      cache: "no-store",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    const body = await readJson(response);
    if (!response.ok) {
      // Expiry of the optional outer gate does not revoke a local refresh token.
      const gateExpired =
        response.status === 401 && asRecord(asRecord(body)?.detail)?.code === "google_expired";
      return {
        ok: false,
        status: response.status,
        terminal:
          !gateExpired &&
          response.status >= 400 &&
          response.status < 500 &&
          response.status !== 408 &&
          response.status !== 429,
      };
    }
    const tokenPair = parseTokenPair(body);
    return tokenPair
      ? { ok: true, value: tokenPair }
      : {
          ok: false,
          status: null,
          terminal: true,
        };
  } catch {
    return {
      ok: false,
      status: null,
      terminal: false,
    };
  } finally {
    globalThis.clearTimeout(timeout);
  }
}

/** True only when the server answered that the session, and any trust behind it, is revoked. */
async function requestLogout(normalizedBaseUrl: string, refreshToken: string): Promise<boolean> {
  const controller = new AbortController();
  const timeout = globalThis.setTimeout(() => controller.abort(), AUTH_REQUEST_TIMEOUT_MS);
  try {
    const response = await fetch(normalizedBaseUrl + "/api/v1/auth/local/logout", {
      method: "POST",
      credentials: "same-origin",
      redirect: "error",
      cache: "no-store",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ refresh_token: refreshToken }),
      signal: controller.signal,
    });
    return response.status === 204;
  } catch {
    // Browser state still clears. The backend also accepts the immediately prior
    // deterministic refresh generation for bounded logout recovery.
    return false;
  } finally {
    globalThis.clearTimeout(timeout);
  }
}

/**
 * Whether asking the server to restore a session can make sense in this tab. Without the hint an
 * ordinary browser never calls the restore route; when storage cannot be read at all the cookie may
 * still exist, so one attempt is allowed.
 */
function canRestoreFromDevice(normalizedBaseUrl: string): boolean {
  if (!deviceTrustSupported(normalizedBaseUrl) || isRestoreBlocked()) return false;
  const hint = readDeviceTrustHint();
  if (hint === "unknown") return !restoreRefused;
  if (!hint) return false;
  if (hint.expiresAt <= Date.now()) {
    // Past the absolute limit the server refuses the cookie. A new explicit choice is needed.
    clearDeviceTrustHint();
    return false;
  }
  return true;
}

/**
 * Continue on a remembered browser. `ended` is the session this tab held and the server has just
 * rejected, or null on a cold start. The caller holds the cross-tab refresh lock.
 */
async function restoreRememberedSession(
  normalizedBaseUrl: string,
  organizationId: string | null,
  ended: BrowserTokenSnapshot | null,
): Promise<SecurityCredentialSnapshot | null> {
  if (!canRestoreFromDevice(normalizedBaseUrl)) {
    restoreState = "idle";
    return null;
  }
  if (ended) {
    // A sibling tab that woke first has already restored: adopt its session instead of opening another.
    const binding = readBrowserSessionBinding();
    if (binding && binding.subject === ended.subject && binding.sessionId !== ended.sessionId) {
      clearLocalAuthStorage();
      if (await requestPeerSession()) {
        const adopted = currentBrowserCredentialSnapshot(organizationId);
        if (adopted) {
          restoreState = "idle";
          notifySecurityCredentialsUpdated();
          return adopted;
        }
      }
    }
  }
  const attempt = await requestDeviceRestore(normalizedBaseUrl);
  if (attempt.outcome !== "restored") {
    restoreState =
      attempt.outcome === "offline" ? "offline" : attempt.outcome === "forbidden" ? "forbidden" : "idle";
    if (attempt.outcome === "invalid") {
      clearDeviceTrustHint();
      restoreRefused = true;
    }
    return null;
  }
  restoreState = "idle";
  if (ended) markLoggedOutSession(ended.sessionId);
  activateLocalSession(attempt.pair, organizationId);
  noteDeviceTrust(attempt.pair);
  // A page that kept running on the ended session re-verifies access and reopens its one live stream.
  if (ended) notifySecurityCredentialsUpdated();
  return { accessToken: attempt.pair.access_token, organizationId };
}

async function requestDeviceRestore(normalizedBaseUrl: string): Promise<RestoreAttempt> {
  const response = await requestDeviceRoute(normalizedBaseUrl, "/api/v1/auth/device/restore", {});
  if (!response) return { outcome: "offline" };
  if (response.status === 200) {
    const pair = parseTokenPair(response.body);
    return pair ? { outcome: "restored", pair } : { outcome: "offline" };
  }
  const code = readString(asRecord(asRecord(response.body)?.detail)?.code);
  if (response.status === 401) {
    // Only the server's verdict on the cookie itself ends the trust. An expired outer gateway
    // session or a rejected gateway assertion says nothing about this browser.
    return { outcome: code === "device_trust_invalid" ? "invalid" : "skipped" };
  }
  if (response.status === 403) {
    return { outcome: code === "device_origin_rejected" ? "skipped" : "forbidden" };
  }
  // Timeouts, 429 and 5xx never erase what the browser holds.
  return { outcome: "offline" };
}

async function requestDeviceRoute(
  normalizedBaseUrl: string,
  path: string,
  options: { accessToken?: string; body?: Record<string, string> },
): Promise<{ status: number; body: unknown } | null> {
  const controller = new AbortController();
  const timeout = globalThis.setTimeout(() => controller.abort(), AUTH_REQUEST_TIMEOUT_MS);
  try {
    const response = await fetch(normalizedBaseUrl + path, {
      method: "POST",
      credentials: "same-origin",
      redirect: "error",
      cache: "no-store",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
        ...(options.accessToken ? { Authorization: `Bearer ${options.accessToken}` } : {}),
      },
      body: JSON.stringify(options.body ?? {}),
      signal: controller.signal,
    });
    return { status: response.status, body: await readJson(response) };
  } catch {
    return null;
  } finally {
    globalThis.clearTimeout(timeout);
  }
}

/**
 * After the server reports active trust, check that the browser really kept the cookie. A browser
 * that blocks it would otherwise look remembered and still ask for a sign-in next time.
 */
async function settleDeviceTrust(
  normalizedBaseUrl: string,
  pair: LocalTokenPayload,
): Promise<DeviceTrustNotice | null> {
  const trust = pair.device_trust;
  if (!trust || trust.status !== "active") {
    const reason = trust?.status === "unavailable" ? trust.reason : null;
    if (reason === "already_remembered") return null;
    return reason === "insecure_origin" || reason === "disabled" ? reason : "unavailable";
  }
  const confirmation = await requestDeviceRoute(normalizedBaseUrl, "/api/v1/auth/device/confirm", {
    accessToken: pair.access_token,
  });
  if (confirmation?.status === 200 && asRecord(confirmation.body)?.stored === false) {
    clearDeviceTrustHint();
    return "storage_blocked";
  }
  // An unanswered check is not proof of a blocked cookie: the next restore will tell.
  noteDeviceTrust(pair);
  unblockRestore();
  return null;
}

function noteDeviceTrust(pair: LocalTokenPayload): void {
  if (pair.device_trust?.status !== "active") return;
  restoreRefused = false;
  writeDeviceTrustHint({ subject: pair.subject, expiresAt: pair.device_trust.expiresAt });
}

function tokenPayloadOf(snapshot: BrowserTokenSnapshot): LocalTokenPayload {
  return {
    access_token: snapshot.accessToken,
    refresh_token: snapshot.refreshToken,
    subject: snapshot.subject,
    session_id: snapshot.sessionId,
    expires_in: Math.max(1, Math.round((snapshot.expiresAt - Date.now()) / 1_000)),
    refresh_expires_in: 1,
    device_trust: null,
  };
}

function parseDeviceTrust(value: unknown): DeviceTrustPayload | null {
  const record = asRecord(value);
  if (!record) return null;
  if (record.status === "active") {
    const expiresAt = Date.parse(readString(record.expires_at) ?? "");
    return Number.isFinite(expiresAt) ? { status: "active", expiresAt } : null;
  }
  return record.status === "unavailable"
    ? { status: "unavailable", reason: readString(record.reason) }
    : null;
}

function readDeviceTrustHint(): DeviceTrustHint | null | "unknown" {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(DEVICE_TRUST_HINT_KEY);
    if (!raw) return null;
    const value = asRecord(JSON.parse(raw) as unknown);
    const subject = value ? readString(value.subject) : null;
    const expiresAt = value?.expiresAt;
    return subject && typeof expiresAt === "number" && Number.isFinite(expiresAt)
      ? { subject, expiresAt }
      : null;
  } catch {
    return "unknown";
  }
}

function writeDeviceTrustHint(hint: DeviceTrustHint): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(DEVICE_TRUST_HINT_KEY, JSON.stringify(hint));
  } catch {
    // Without the hint this browser simply asks the server once per cold start.
  }
}

function clearDeviceTrustHint(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(DEVICE_TRUST_HINT_KEY);
  } catch {
    // Nothing secret is kept here, and the server still decides every restore.
  }
}

function blockRestore(): void {
  signOutPendingInMemory = true;
  try {
    window.localStorage.setItem(SIGN_OUT_PENDING_KEY, "1");
  } catch {
    // The in-memory flag still protects this tab.
  }
}

function unblockRestore(): void {
  signOutPendingInMemory = false;
  try {
    window.localStorage.removeItem(SIGN_OUT_PENDING_KEY);
  } catch {
    // Storage policy failures leave restore blocked, which is the safe side.
  }
}

function isRestoreBlocked(): boolean {
  if (signOutPendingInMemory) return true;
  if (typeof window === "undefined") return false;
  try {
    return window.localStorage.getItem(SIGN_OUT_PENDING_KEY) === "1";
  } catch {
    return false;
  }
}

function setSignOutNotice(): void {
  try {
    window.sessionStorage.setItem(SIGN_OUT_NOTICE_KEY, "1");
  } catch {
    // The notice is advisory. Restore blocking does not depend on it.
  }
}

function clearSignOutNotice(): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.removeItem(SIGN_OUT_NOTICE_KEY);
  } catch {
    // See setSignOutNotice.
  }
}

function currentCredentialSnapshot(organizationId: string | null): SecurityCredentialSnapshot {
  const snapshot = {
    accessToken: window.sessionStorage.getItem(ACCESS_TOKEN_KEY),
    organizationId,
  };
  setSecurityCredentials(snapshot);
  return snapshot;
}

function readExpiresAt(): number {
  if (typeof window === "undefined") return 0;
  const value = Number(window.sessionStorage.getItem(ACCESS_EXPIRES_AT_KEY));
  return Number.isFinite(value) && value > 0 ? value : 0;
}

function parseChannelMessage(value: unknown): LocalAuthChannelMessage | null {
  const record = asRecord(value);
  const type = record ? readString(record.type) : null;
  if (type === "session-clear") {
    const refreshToken = readString(record?.refreshToken);
    const sessionId = readString(record?.sessionId);
    return {
      type,
      ...(refreshToken ? { refreshToken } : {}),
      ...(sessionId ? { sessionId } : {}),
    };
  }
  if (type === "session-request") {
    const requestId = readString(record?.requestId);
    const subject = readString(record?.subject);
    const sessionId = readString(record?.sessionId);
    return requestId && subject && sessionId ? { type, requestId, subject, sessionId } : null;
  }
  if (type !== "session-response" && type !== "session-update") return null;

  const accessToken = readString(record?.accessToken);
  const refreshToken = readString(record?.refreshToken);
  const expiresAt = record?.expiresAt;
  if (
    !accessToken ||
    !refreshToken ||
    typeof expiresAt !== "number" ||
    !Number.isFinite(expiresAt) ||
    expiresAt <= 0
  ) {
    return null;
  }
  const accessIdentity = readAccessTokenIdentity(accessToken);
  const subject = readString(record?.subject) ?? accessIdentity?.subject ?? null;
  const sessionId = readString(record?.sessionId) ?? accessIdentity?.sessionId ?? null;
  if (!subject || !sessionId) return null;
  if (type === "session-response") {
    const requestId = readString(record?.requestId);
    return requestId ? { type, requestId, accessToken, refreshToken, subject, sessionId, expiresAt } : null;
  }
  return { type, accessToken, refreshToken, subject, sessionId, expiresAt };
}

function parseTokenPair(value: unknown): LocalTokenPayload | null {
  const record = asRecord(value);
  if (!record) return null;
  const accessToken = readString(record.access_token);
  const refreshToken = readString(record.refresh_token);
  const accessIdentity = readAccessTokenIdentity(accessToken);
  const subject = readString(record.subject) ?? accessIdentity?.subject ?? null;
  const sessionId = readString(record.session_id) ?? accessIdentity?.sessionId ?? null;
  const expiresIn = readPositiveInteger(record.expires_in);
  const refreshExpiresIn = readPositiveInteger(record.refresh_expires_in);
  if (!accessToken || !refreshToken || !subject || !sessionId || !expiresIn || !refreshExpiresIn) {
    return null;
  }
  return {
    access_token: accessToken,
    refresh_token: refreshToken,
    subject,
    session_id: sessionId,
    expires_in: expiresIn,
    refresh_expires_in: refreshExpiresIn,
    device_trust: parseDeviceTrust(record.device_trust),
  };
}

type AccessTokenIdentity = {
  subject: string;
  sessionId: string;
};

function readAccessTokenIdentity(accessToken: string | null): AccessTokenIdentity | null {
  if (!accessToken) return null;
  const parts = accessToken.split(".");
  if (parts.length !== 3 || typeof atob !== "function") return null;
  try {
    const encoded = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const padded = encoded.padEnd(Math.ceil(encoded.length / 4) * 4, "=");
    const payload = asRecord(JSON.parse(atob(padded)) as unknown);
    const subject = payload ? readString(payload.sub) : null;
    const sessionId = payload ? readString(payload.sid) : null;
    return subject && sessionId ? { subject, sessionId } : null;
  } catch {
    return null;
  }
}

function readLoggedOutSessionIds(): string[] {
  if (typeof window === "undefined") return [];
  const raw = window.sessionStorage.getItem(LOGGED_OUT_SESSION_IDS_KEY);
  if (!raw) return [];
  try {
    const value = JSON.parse(raw) as unknown;
    return Array.isArray(value)
      ? value.filter((item): item is string => typeof item === "string" && Boolean(item.trim()))
      : [];
  } catch {
    return [];
  }
}

function markLoggedOutSession(sessionId: string): void {
  if (typeof window === "undefined" || !sessionId.trim()) return;
  const next = [sessionId, ...readLoggedOutSessionIds().filter((item) => item !== sessionId)].slice(0, 8);
  window.sessionStorage.setItem(LOGGED_OUT_SESSION_IDS_KEY, JSON.stringify(next));
}

function isLoggedOutSession(sessionId: string): boolean {
  return readLoggedOutSessionIds().includes(sessionId);
}

function readBrowserSessionBinding(): BrowserSessionBinding | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(BROWSER_SESSION_BINDING_KEY);
    if (!raw) return null;
    const value = asRecord(JSON.parse(raw) as unknown);
    const subject = value ? readString(value.subject) : null;
    const sessionId = value ? readString(value.sessionId) : null;
    return subject && sessionId ? { subject, sessionId } : null;
  } catch {
    return null;
  }
}

function writeBrowserSessionBinding(binding: BrowserSessionBinding): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(BROWSER_SESSION_BINDING_KEY, JSON.stringify(binding));
  } catch {
    // The binding is non-secret and optional. Same-tab authentication continues
    // from sessionStorage when persistent browser storage is unavailable.
  }
}

function clearBrowserSessionBinding(sessionId: string): void {
  if (typeof window === "undefined") return;
  const binding = readBrowserSessionBinding();
  if (binding?.sessionId !== sessionId) return;
  try {
    window.localStorage.removeItem(BROWSER_SESSION_BINDING_KEY);
  } catch {
    // Storage policy failures cannot restore browser credentials because tokens
    // remain in sessionStorage and the local session is revoked server-side.
  }
}

function blockPeerAdoption(): void {
  if (typeof window === "undefined") return;
  window.sessionStorage.setItem(PEER_ADOPTION_BLOCKED_KEY, "1");
}

function allowPeerAdoption(): void {
  if (typeof window === "undefined") return;
  window.sessionStorage.removeItem(PEER_ADOPTION_BLOCKED_KEY);
}

function isPeerAdoptionBlocked(): boolean {
  return typeof window !== "undefined" && window.sessionStorage.getItem(PEER_ADOPTION_BLOCKED_KEY) === "1";
}

async function readJson(response: Response): Promise<unknown> {
  const text = await response.text();
  if (!text) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

function normalizeBaseUrl(value: string): string {
  const parsed = new URL(value);
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("NEXOLAB API URL must use HTTP or HTTPS.");
  }
  parsed.hash = "";
  parsed.search = "";
  return parsed.toString().replace(/\/$/, "");
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function readString(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function readPositiveInteger(value: unknown): number | null {
  return typeof value === "number" && Number.isInteger(value) && value > 0 ? value : null;
}
