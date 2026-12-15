// @vitest-environment jsdom
// @vitest-environment-options {"url":"https://lab.example.test/live?range=24h#temperature"}

/**
 * #2505: a remembered browser. The page is served over HTTPS from the origin that also serves the API,
 * which is the only place where the HttpOnly device cookie can exist. The cookie itself never reaches
 * script, so these tests check what script does around it: when it asks the server to restore, what
 * it keeps in Web Storage, and how it reacts to each answer.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const API = "https://lab.example.test";
const ORGANIZATION_ID = "11111111-1111-1111-1111-111111111111";
const HINT_KEY = "nexolab.local-auth.device-trust";
const BINDING_KEY = "nexolab.local-auth.browser-session-binding";
const PENDING_KEY = "nexolab.local-auth.sign-out-pending";
const DECLINED_KEY = "nexolab.local-auth.device-offer-declined";
const LOGIN = "/api/v1/auth/local/login";
const REFRESH = "/api/v1/auth/local/refresh";
const LOGOUT = "/api/v1/auth/local/logout";
const EXCHANGE = "/api/v1/auth/google/session";
const POLICY = "/api/v1/auth/device/policy";
const RESTORE = "/api/v1/auth/device/restore";
const REMEMBER = "/api/v1/auth/device/remember";
const CONFIRM = "/api/v1/auth/device/confirm";
const FORGET = "/api/v1/auth/device/forget";
const DAY_MS = 86_400_000;

type Call = { path: string; init: RequestInit | undefined };
type Reply = () => Response | Promise<Response>;

let calls: Call[] = [];

function serve(routes: Record<string, Reply | Reply[]>) {
  calls = [];
  const queues = new Map(
    Object.entries(routes).map(([path, reply]) => [path, Array.isArray(reply) ? [...reply] : reply]),
  );
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = new URL(String(input), window.location.origin).pathname;
    calls.push({ path, init });
    const reply = queues.get(path);
    if (!reply) throw new Error(`unexpected request to ${path}`);
    if (!Array.isArray(reply)) return reply();
    const next = reply.shift();
    if (!next) throw new Error(`too many requests to ${path}`);
    return next();
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function paths(): string[] {
  return calls.map((call) => call.path);
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

function denied(status: number, code: string): Reply {
  return () => json({ detail: { code, message: "internal" } }, status);
}

function trust(daysLeft = 30) {
  return { status: "active", expires_at: new Date(Date.now() + daysLeft * DAY_MS).toISOString() };
}

function tokens(
  access: string,
  refresh: string,
  options: { session?: string; subject?: string; deviceTrust?: unknown; expiresIn?: number } = {},
): Reply {
  return () =>
    json({
      token_type: "Bearer",
      access_token: access,
      refresh_token: refresh,
      subject: options.subject ?? "subject-1",
      session_id: options.session ?? "session-1",
      expires_in: options.expiresIn ?? 300,
      refresh_expires_in: 28_800,
      ...(options.deviceTrust ? { device_trust: options.deviceTrust } : {}),
    });
}

async function load() {
  vi.resetModules();
  const auth = await import("./local-auth");
  const session = await import("./security-session");
  session.setSecurityCredentials({ accessToken: null, organizationId: ORGANIZATION_ID });
  return { auth, session };
}

function rememberedHint(subject = "subject-1", daysLeft = 20): void {
  window.localStorage.setItem(
    HINT_KEY,
    JSON.stringify({ subject, expiresAt: Date.now() + daysLeft * DAY_MS }),
  );
}

function tabSession(expiresInMs: number, sessionId = "session-1"): void {
  window.sessionStorage.setItem("nexolab.local-auth.access-token", "access-old");
  window.sessionStorage.setItem("nexolab.local-auth.refresh-token", "refresh-old");
  window.sessionStorage.setItem("nexolab.local-auth.access-expires-at", String(Date.now() + expiresInMs));
  window.sessionStorage.setItem("nexolab.local-auth.subject", "subject-1");
  window.sessionStorage.setItem("nexolab.local-auth.session-id", sessionId);
  window.localStorage.setItem(BINDING_KEY, JSON.stringify({ subject: "subject-1", sessionId }));
}

function header(call: Call | undefined, name: string): string | null {
  return new Headers(call?.init?.headers).get(name);
}

beforeEach(() => {
  vi.stubGlobal("BroadcastChannel", undefined);
  vi.stubGlobal("navigator", { locks: undefined });
  window.sessionStorage.clear();
  window.localStorage.clear();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  window.sessionStorage.clear();
  window.localStorage.clear();
});

describe("choosing to remember this browser", () => {
  it("sends the choice, checks that the cookie was kept and stores only a non-secret hint", async () => {
    const { auth } = await load();
    const granted = trust();
    serve({
      [LOGIN]: tokens("access-1", "refresh-1", { deviceTrust: granted }),
      [CONFIRM]: () => json({ stored: true }),
    });

    const result = await auth.signInWithLocalPassword(API, "operator", "valid-password", {
      rememberDevice: true,
    });

    expect(result).toEqual({ ok: true });
    expect(paths()).toEqual([LOGIN, CONFIRM]);
    expect(JSON.parse(String(calls[0].init?.body))).toEqual({
      username: "operator",
      password: "valid-password",
      remember_device: true,
    });
    expect(calls[0].init?.credentials).toBe("same-origin");
    expect(header(calls[1], "Authorization")).toBe("Bearer access-1");
    expect(Object.keys(window.localStorage).sort()).toEqual([BINDING_KEY, HINT_KEY].sort());
    expect(JSON.parse(window.localStorage.getItem(HINT_KEY) ?? "null")).toEqual({
      subject: "subject-1",
      expiresAt: Date.parse(granted.expires_at),
    });
    // Nothing that grants access is ever persistent, and the cookie is invisible to script.
    expect(JSON.stringify({ ...window.localStorage })).not.toMatch(/access-1|refresh-1/);
    expect(document.cookie).toBe("");
  });

  it("does not ask the server to remember unless the operator chose it", async () => {
    const { auth } = await load();
    serve({ [LOGIN]: tokens("access-1", "refresh-1") });

    expect(await auth.signInWithLocalPassword(API, "operator", "valid-password")).toEqual({ ok: true });

    expect(paths()).toEqual([LOGIN]);
    expect(JSON.parse(String(calls[0].init?.body))).toEqual({
      username: "operator",
      password: "valid-password",
    });
    expect(window.localStorage.getItem(HINT_KEY)).toBeNull();
  });

  it.each([
    ["the browser dropped the cookie", trust(), { stored: false }, "storage_blocked"],
    ["the server policy is off", { status: "unavailable", reason: "disabled" }, null, "disabled"],
    [
      "the server saw a plain address",
      { status: "unavailable", reason: "insecure_origin" },
      null,
      "insecure_origin",
    ],
    ["the server gave no reason", null, null, "unavailable"],
  ] as const)("explains that %s and keeps no hint", async (_case, deviceTrust, confirmation, notice) => {
    const { auth } = await load();
    serve({
      [LOGIN]: tokens("access-1", "refresh-1", { deviceTrust }),
      [CONFIRM]: () => json(confirmation),
    });

    const result = await auth.signInWithLocalPassword(API, "operator", "valid-password", {
      rememberDevice: true,
    });

    expect(result).toEqual({ ok: true, deviceTrustNotice: notice });
    expect(window.localStorage.getItem(HINT_KEY)).toBeNull();
    // The sign-in itself stands.
    expect(window.sessionStorage.getItem("nexolab.local-auth.access-token")).toBe("access-1");
  });

  it("ends the previous operator's trust when someone else signs in here without asking to be remembered", async () => {
    const { auth } = await load();
    rememberedHint("subject-1");
    serve({
      [LOGIN]: tokens("access-2", "refresh-2", { session: "session-2", subject: "subject-2" }),
      [FORGET]: () => new Response(null, { status: 204 }),
    });

    expect(await auth.signInWithLocalPassword(API, "engineer", "valid-password")).toEqual({ ok: true });

    expect(paths()).toEqual([LOGIN, FORGET]);
    expect(calls[1].init?.credentials).toBe("same-origin");
    expect(window.localStorage.getItem(HINT_KEY)).toBeNull();

    // The same operator signing in again keeps their own remembered browser.
    rememberedHint("subject-2");
    serve({ [LOGIN]: tokens("access-3", "refresh-3", { session: "session-3", subject: "subject-2" }) });
    await auth.signInWithLocalPassword(API, "engineer", "valid-password");
    expect(paths()).toEqual([LOGIN]);
    expect(JSON.parse(window.localStorage.getItem(HINT_KEY) ?? "null").subject).toBe("subject-2");

    // A new remembered sign-in replaces the cookie on the server: nothing must be forgotten after it.
    rememberedHint("subject-1");
    serve({
      [LOGIN]: tokens("access-4", "refresh-4", {
        session: "session-4",
        subject: "subject-2",
        deviceTrust: trust(),
      }),
      [CONFIRM]: () => json({ stored: true }),
    });
    await auth.signInWithLocalPassword(API, "engineer", "valid-password", { rememberDevice: true });
    expect(paths()).toEqual([LOGIN, CONFIRM]);
    expect(JSON.parse(window.localStorage.getItem(HINT_KEY) ?? "null").subject).toBe("subject-2");
  });

  it("remembers after a sign-in that had no form, with the session's own token", async () => {
    const { auth } = await load();
    tabSession(300_000);
    serve({ [REMEMBER]: () => json(trust()), [CONFIRM]: () => json({ stored: true }) });

    expect(await auth.rememberThisDevice(API)).toBeNull();

    expect(paths()).toEqual([REMEMBER, CONFIRM]);
    expect(header(calls[0], "Authorization")).toBe("Bearer access-old");
    // The whole session is the proof, not the short access token alone.
    expect(JSON.parse(String(calls[0].init?.body))).toEqual({ refresh_token: "refresh-old" });
    expect(calls[1].init?.body).toBe("{}");
    expect(JSON.parse(window.localStorage.getItem(HINT_KEY) ?? "null").subject).toBe("subject-1");

    serve({ [REMEMBER]: () => json({ status: "unavailable", reason: "sign_in_too_old" }) });
    window.localStorage.removeItem(HINT_KEY);
    expect(await auth.rememberThisDevice(API)).toBe("unavailable");
    expect(window.localStorage.getItem(HINT_KEY)).toBeNull();
  });

  it("offers the choice once after a formless sign-in and never to a remembered browser", async () => {
    const { auth } = await load();
    serve({ [POLICY]: () => json({ enabled: true, trust_days: 30 }) });
    expect(await auth.deviceTrustOffer(API)).toEqual({ enabled: true, trustDays: 30 });

    auth.declineDeviceTrustOffer();
    expect(window.localStorage.getItem(DECLINED_KEY)).toBe("1");
    expect(await auth.deviceTrustOffer(API)).toBeNull();

    window.localStorage.removeItem(DECLINED_KEY);
    rememberedHint();
    expect(await auth.deviceTrustOffer(API)).toBeNull();
    expect(paths()).toEqual([POLICY]);

    window.localStorage.clear();
    serve({ [POLICY]: () => json({ enabled: false, trust_days: 0 }) });
    expect(await auth.deviceTrustOffer(API)).toBeNull();
    serve({ [POLICY]: denied(503, "unavailable") });
    expect(await auth.loadDeviceTrustPolicy(API)).toBeNull();
  });
});

describe("opening the graph again after the browser was closed", () => {
  it("shows why a sign-in was asked for before: a closed browser leaves the tab nothing to continue with", async () => {
    const { auth } = await load();
    const fetchMock = serve({});

    const credentials = await auth.createLocalCredentialProvider(API, ORGANIZATION_ID)();

    expect(credentials).toEqual({ accessToken: null, organizationId: ORGANIZATION_ID });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(auth.getLocalSessionRestoreState()).toBe("idle");
  });

  it("continues on a remembered browser with one cookie-only request and no sign-in", async () => {
    const { auth, session } = await load();
    rememberedHint("subject-1", 20);
    const next = trust(20);
    serve({ [RESTORE]: tokens("access-2", "refresh-2", { session: "session-2", deviceTrust: next }) });
    const updated = vi.fn();
    window.addEventListener(session.SECURITY_CREDENTIALS_UPDATED_EVENT, updated);

    const provider = auth.createLocalCredentialProvider(API, ORGANIZATION_ID);
    const [first, second, third] = await Promise.all([provider(), provider(), provider()]);

    window.removeEventListener(session.SECURITY_CREDENTIALS_UPDATED_EVENT, updated);
    expect(first).toEqual({ accessToken: "access-2", organizationId: ORGANIZATION_ID });
    expect(second).toEqual(first);
    expect(third).toEqual(first);
    // One restore for the whole tab, sent with the cookie only: no bearer token, no identifier.
    expect(paths()).toEqual([RESTORE]);
    expect(calls[0].init?.method).toBe("POST");
    expect(calls[0].init?.credentials).toBe("same-origin");
    expect(calls[0].init?.body).toBe("{}");
    expect(header(calls[0], "Authorization")).toBeNull();
    expect(JSON.parse(window.localStorage.getItem(BINDING_KEY) ?? "null")).toEqual({
      subject: "subject-1",
      sessionId: "session-2",
    });
    // The absolute limit comes from the server and is not extended by the visit.
    expect(JSON.parse(window.localStorage.getItem(HINT_KEY) ?? "null").expiresAt).toBe(
      Date.parse(next.expires_at),
    );
    // A page that is still loading needs no extra event: it is waiting for this very answer.
    expect(updated).not.toHaveBeenCalled();
    // The address and its graph parameters are untouched: nothing navigated.
    expect(window.location.href).toBe("https://lab.example.test/live?range=24h#temperature");
  });

  it("serializes the restore with other tabs through the shared refresh lock", async () => {
    const { auth } = await load();
    rememberedHint();
    const order: string[] = [];
    vi.stubGlobal("navigator", {
      locks: {
        request: vi.fn(async (name: string, callback: () => Promise<unknown>) => {
          order.push(`lock:${name}`);
          try {
            return await callback();
          } finally {
            order.push("unlock");
          }
        }),
      },
    });
    serve({
      [RESTORE]: () => {
        order.push("restore");
        return tokens("access-2", "refresh-2", { session: "session-2", deviceTrust: trust() })();
      },
    });

    await auth.createLocalCredentialProvider(API, ORGANIZATION_ID)();

    expect(order).toEqual(["lock:nexolab.local-auth.refresh", "restore", "unlock"]);
  });

  it.each([
    ["the server no longer trusts this browser", denied(401, "device_trust_invalid"), "idle", false],
    ["only the outer gateway session expired", denied(401, "google_expired"), "idle", true],
    ["the account lost its rights", denied(403, "local_account_access_denied"), "forbidden", true],
    ["Google no longer binds this person", denied(403, "google_access_denied"), "forbidden", true],
    ["a proxy hid the address", denied(403, "device_origin_rejected"), "idle", true],
    ["the server is failing", denied(503, "unavailable"), "offline", true],
    ["attempts are throttled", denied(429, "device_trust_limited"), "offline", true],
    [
      "the network is down",
      () => {
        throw new TypeError("Failed to fetch");
      },
      "offline",
      true,
    ],
  ] as const)(
    "when %s it reports %s and never erases on a transient failure",
    async (_case, reply, state, kept) => {
      const { auth, session } = await load();
      rememberedHint();
      serve({ [RESTORE]: reply });
      const invalidated = vi.fn();
      window.addEventListener(session.SECURITY_CREDENTIALS_INVALIDATED_EVENT, invalidated);

      const credentials = await auth.createLocalCredentialProvider(API, ORGANIZATION_ID)();

      window.removeEventListener(session.SECURITY_CREDENTIALS_INVALIDATED_EVENT, invalidated);
      expect(credentials.accessToken).toBeNull();
      expect(auth.getLocalSessionRestoreState()).toBe(state);
      expect(window.localStorage.getItem(HINT_KEY) !== null).toBe(kept);
      expect(invalidated).not.toHaveBeenCalled();
    },
  );

  it("recovers by itself once the connection is back", async () => {
    const { auth } = await load();
    rememberedHint();
    serve({
      [RESTORE]: [
        denied(503, "unavailable"),
        tokens("access-2", "refresh-2", { session: "session-2", deviceTrust: trust() }),
      ],
    });
    const provider = auth.createLocalCredentialProvider(API, ORGANIZATION_ID);

    expect((await provider()).accessToken).toBeNull();
    expect(auth.getLocalSessionRestoreState()).toBe("offline");
    expect((await provider()).accessToken).toBe("access-2");
    expect(auth.getLocalSessionRestoreState()).toBe("idle");
  });

  it("asks only once when storage cannot be read and the server knows no such browser", async () => {
    const { auth } = await load();
    // jsdom keeps Storage methods on the prototype. Only the persistent store is blocked here.
    const readItem = Storage.prototype.getItem;
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(function (this: Storage, key: string) {
      if (this === window.localStorage) throw new DOMException("Storage is blocked", "SecurityError");
      return readItem.call(this, key);
    });
    serve({ [RESTORE]: denied(401, "device_trust_invalid") });
    const provider = auth.createLocalCredentialProvider(API, ORGANIZATION_ID);

    expect((await provider()).accessToken).toBeNull();
    expect((await provider()).accessToken).toBeNull();
    expect((await provider()).accessToken).toBeNull();

    // The cookie may exist although the hint cannot be read, so one question is right. Three are not.
    expect(paths()).toEqual([RESTORE]);
  });

  it("stops asking once the absolute limit has passed", async () => {
    const { auth } = await load();
    rememberedHint("subject-1", -1);
    const fetchMock = serve({});

    const credentials = await auth.createLocalCredentialProvider(API, ORGANIZATION_ID)();

    expect(credentials.accessToken).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(window.localStorage.getItem(HINT_KEY)).toBeNull();
  });
});

describe("a tab that stayed open past the end of its short session", () => {
  it("continues with a new session, tells the page to reopen its stream and keeps the old one dead", async () => {
    const { auth, session } = await load();
    tabSession(-1_000);
    rememberedHint();
    serve({
      [REFRESH]: denied(401, "invalid_local_refresh_token"),
      [RESTORE]: tokens("access-2", "refresh-2", { session: "session-2", deviceTrust: trust() }),
    });
    const updated = vi.fn();
    const invalidated = vi.fn();
    window.addEventListener(session.SECURITY_CREDENTIALS_UPDATED_EVENT, updated);
    window.addEventListener(session.SECURITY_CREDENTIALS_INVALIDATED_EVENT, invalidated);

    const credentials = await auth.createLocalCredentialProvider(API, ORGANIZATION_ID)();

    window.removeEventListener(session.SECURITY_CREDENTIALS_UPDATED_EVENT, updated);
    window.removeEventListener(session.SECURITY_CREDENTIALS_INVALIDATED_EVENT, invalidated);
    expect(credentials).toEqual({ accessToken: "access-2", organizationId: ORGANIZATION_ID });
    expect(paths()).toEqual([REFRESH, RESTORE]);
    expect(updated).toHaveBeenCalledOnce();
    expect(invalidated).not.toHaveBeenCalled();
    expect(window.sessionStorage.getItem("nexolab.local-auth.session-id")).toBe("session-2");
    expect(window.sessionStorage.getItem("nexolab.local-auth.logged-out-session-ids")).toContain("session-1");
  });

  it("asks for one sign-in when the browser is no longer trusted either", async () => {
    const { auth, session } = await load();
    tabSession(-1_000);
    rememberedHint();
    serve({
      [REFRESH]: denied(401, "invalid_local_refresh_token"),
      [RESTORE]: denied(401, "device_trust_invalid"),
    });
    const invalidated = vi.fn();
    window.addEventListener(session.SECURITY_CREDENTIALS_INVALIDATED_EVENT, invalidated);

    const provider = auth.createLocalCredentialProvider(API, ORGANIZATION_ID);
    const credentials = await provider();
    const again = await provider();

    window.removeEventListener(session.SECURITY_CREDENTIALS_INVALIDATED_EVENT, invalidated);
    expect(credentials.accessToken).toBeNull();
    expect(again.accessToken).toBeNull();
    expect(invalidated).toHaveBeenCalledOnce();
    // No loop: the second look makes no request at all.
    expect(paths()).toEqual([REFRESH, RESTORE]);
    expect(window.localStorage.getItem(HINT_KEY)).toBeNull();
    expect(auth.getLocalSessionRestoreState()).toBe("idle");
  });

  it("keeps everything when a refresh merely times out or the server faults", async () => {
    const { auth, session } = await load();
    tabSession(-1_000);
    rememberedHint();
    serve({ [REFRESH]: [denied(503, "unavailable"), denied(503, "unavailable")] });
    const invalidated = vi.fn();
    window.addEventListener(session.SECURITY_CREDENTIALS_INVALIDATED_EVENT, invalidated);

    await auth.createLocalCredentialProvider(API, ORGANIZATION_ID)();

    window.removeEventListener(session.SECURITY_CREDENTIALS_INVALIDATED_EVENT, invalidated);
    expect(invalidated).not.toHaveBeenCalled();
    expect(window.sessionStorage.getItem("nexolab.local-auth.refresh-token")).toBe("refresh-old");
    expect(window.localStorage.getItem(HINT_KEY)).not.toBeNull();
    expect(paths()).toEqual([REFRESH, REFRESH]);
  });
});

describe("signing out on a remembered browser", () => {
  it("removes the trust and allows no silent return when the server confirms", async () => {
    const { auth } = await load();
    tabSession(300_000);
    rememberedHint();
    serve({ [LOGOUT]: () => new Response(null, { status: 204 }) });

    await auth.signOutLocal(API);

    expect(paths()).toEqual([LOGOUT]);
    expect(calls[0].init?.credentials).toBe("same-origin");
    expect(window.localStorage.getItem(HINT_KEY)).toBeNull();
    expect(window.localStorage.getItem(PENDING_KEY)).toBeNull();
    expect(auth.isSignOutUnconfirmed()).toBe(false);
    const fetchMock = serve({});
    expect((await auth.createLocalCredentialProvider(API, ORGANIZATION_ID)()).accessToken).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("blocks automatic restore until the server confirms the revocation", async () => {
    const { auth } = await load();
    tabSession(300_000);
    rememberedHint();
    serve({
      [LOGOUT]: () => {
        throw new TypeError("Failed to fetch");
      },
    });

    await auth.signOutLocal(API);

    expect(auth.isSignOutUnconfirmed()).toBe(true);
    expect(window.localStorage.getItem(PENDING_KEY)).toBe("1");
    expect(window.sessionStorage.getItem("nexolab.local-auth.refresh-token")).toBeNull();

    // Even if this profile still looks remembered, nothing is restored behind the operator's back:
    // not in this tab, and not in a new one after the browser restarts.
    rememberedHint();
    let fetchMock = serve({});
    expect((await auth.createLocalCredentialProvider(API, ORGANIZATION_ID)()).accessToken).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
    window.sessionStorage.clear();
    const restarted = await load();
    fetchMock = serve({});
    expect(
      (await restarted.auth.createLocalCredentialProvider(API, ORGANIZATION_ID)()).accessToken,
    ).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(restarted.auth.isSignOutUnconfirmed()).toBe(true);

    // Still no answer: the block stays.
    serve({ [FORGET]: denied(503, "unavailable") });
    expect(await restarted.auth.settlePendingSignOut(API)).toBe(false);
    expect(restarted.auth.isSignOutUnconfirmed()).toBe(true);

    serve({ [FORGET]: () => new Response(null, { status: 204 }) });
    expect(await restarted.auth.settlePendingSignOut(API)).toBe(true);
    expect(paths()).toEqual([FORGET]);
    expect(calls[0].init?.credentials).toBe("same-origin");
    expect(restarted.auth.isSignOutUnconfirmed()).toBe(false);
    expect(window.localStorage.getItem(PENDING_KEY)).toBeNull();
    expect(window.localStorage.getItem(HINT_KEY)).toBeNull();
  });

  it("ends the trust through the cookie when the short session is already gone", async () => {
    const { auth } = await load();
    rememberedHint();
    serve({ [FORGET]: () => new Response(null, { status: 204 }) });

    await auth.signOutLocal(API);

    expect(paths()).toEqual([FORGET]);
    expect(window.localStorage.getItem(HINT_KEY)).toBeNull();
    expect(auth.isSignOutUnconfirmed()).toBe(false);
  });
});

describe("Google sign-in on a remembered browser", () => {
  it("continues with the remembered trust instead of opening a second session", async () => {
    const { auth } = await load();
    rememberedHint();
    serve({ [RESTORE]: tokens("access-2", "refresh-2", { session: "session-2", deviceTrust: trust() }) });

    const result = await auth.exchangeGoogleSession(API, new AbortController().signal);

    expect(result).toEqual({ ok: true });
    expect(paths()).toEqual([RESTORE]);
    expect(window.sessionStorage.getItem("nexolab.local-auth.session-id")).toBe("session-2");
  });

  it("falls back to the exchange for another person and drops the stale hint", async () => {
    const { auth } = await load();
    rememberedHint("subject-1");
    serve({
      [RESTORE]: denied(401, "device_trust_invalid"),
      [EXCHANGE]: tokens("access-3", "refresh-3", { session: "session-3", subject: "subject-2" }),
    });

    const result = await auth.exchangeGoogleSession(API, new AbortController().signal);

    expect(result).toEqual({ ok: true });
    expect(paths()).toEqual([RESTORE, EXCHANGE]);
    expect(window.localStorage.getItem(HINT_KEY)).toBeNull();
    expect(window.sessionStorage.getItem("nexolab.local-auth.subject")).toBe("subject-2");
  });

  it("ends the previous person's trust before anything can be remembered for the next one", async () => {
    const { auth } = await load();
    rememberedHint("subject-1");
    serve({
      [RESTORE]: denied(503, "unavailable"),
      [EXCHANGE]: tokens("access-3", "refresh-3", { session: "session-3", subject: "subject-2" }),
      [FORGET]: () => new Response(null, { status: 204 }),
    });

    expect(await auth.exchangeGoogleSession(API, new AbortController().signal)).toEqual({ ok: true });

    expect(paths()).toEqual([RESTORE, EXCHANGE, FORGET]);
    expect(window.localStorage.getItem(HINT_KEY)).toBeNull();
  });
});
