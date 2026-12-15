import { createServer } from "node:http";
import { createPrivateKey, createPublicKey } from "node:crypto";
import { closeSync, constants, fstatSync, openSync, readFileSync } from "node:fs";
import { isAbsolute } from "node:path";
import { pathToFileURL } from "node:url";
import { relayApp, relaySocket } from "./app-relay.mjs";
import { deviceRoute, requestDeviceCookie } from "./device-cookie.mjs";
import { entries } from "./entry.mjs";
import { createActivity, keepReturn, keptReturn, returnTarget } from "./gate-activity.mjs";
import { createGoogleVerifier, signAssertion } from "./verified-google.mjs";

const ORIGIN = "https://nexolab-edge-01.tail7f9b04.ts.net";
const COOKIE = "__Host-nexolab_gateway";
const allowedCookie = /^__Host-nexolab_gateway(?:_\d+|_csrf(?:_[a-zA-Z0-9_-]+)?)?$/;
const EXCHANGE = "/api/v1/auth/google/session";
const REFRESH = "/api/v1/auth/local/refresh";
const LOGOUT = "/api/v1/auth/local/logout";
const SESSION = "/api/v1/auth/session";
const HANDOFF = "/login/google";
const CALLBACK = "/oauth2/callback";
const LIVE = "/api/v1/telemetry/live";
const RESTORE = "/api/v1/auth/device/restore";

function readProtected(path, secret = false) {
  if (!isAbsolute(path)) throw Error("Invalid file path");
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = fstatSync(fd);
    if (
      !stat.isFile() ||
      ![0, process.getuid()].includes(stat.uid) ||
      stat.mode & (secret ? 0o077 : 0o022) ||
      stat.size > 65536
    )
      throw Error("Unsafe file");
    return readFileSync(fd, "utf8");
  } finally {
    closeSync(fd);
  }
}

export function readBindings(path, key) {
  const { public_key: pem, bindings } = JSON.parse(readProtected(path));
  if (
    typeof pem !== "string" ||
    !bindings ||
    Array.isArray(bindings) ||
    typeof bindings !== "object" ||
    !createPublicKey(key).equals(createPublicKey(pem))
  )
    throw Error("Invalid trust");
  const accounts = new Map(Object.entries(bindings));
  if (!accounts.size || accounts.size > 256 || new Set(accounts.values()).size !== accounts.size)
    throw Error("Invalid bindings");
  for (const [subject, id] of accounts) {
    if (
      !/^[0-9]{1,255}$/.test(subject) ||
      typeof id !== "string" ||
      !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id)
    )
      throw Error("Invalid binding");
  }
  return accounts;
}

function address(req, origin) {
  if (
    req.headersDistinct.host?.length !== 1 ||
    req.headers.host !== new URL(origin).host ||
    !req.url.startsWith("/") ||
    req.url.includes("#")
  )
    return null;
  const path = req.url.split("?")[0];
  // The proxy and the application must agree on which route gets an assertion.
  if (path.includes("//") || path.includes("\\") || /%(?:2e|2f|5c|25|00|3f|23)/i.test(path)) return null;
  const url = new URL(req.url, origin);
  if (
    url.origin !== origin ||
    url.pathname !== path ||
    (path.includes("%") && decodeURIComponent(path).startsWith("/api/v1/auth/"))
  )
    return null;
  return path;
}

function sameOrigin(req, origin) {
  const site = req.headers["sec-fetch-site"];
  return req.headers.origin === origin && (!site || site === "same-origin");
}

function cookies(req) {
  return (req.headers.cookie ?? "")
    .split(";")
    .map((v) => v.trim())
    .filter((v) => allowedCookie.test(v.split("=")[0]) && v.includes("="));
}
function addCookies(res, lines) {
  res.setHeader("set-cookie", [res.getHeader("set-cookie") ?? [], lines].flat());
}
function clearSession(config, res, items) {
  const names = new Set([COOKIE, ...items.map((c) => c.split("=")[0])]);
  addCookies(res, [
    ...Array.from(names, (name) => name + "=; Max-Age=0; Path=/; Secure; HttpOnly; SameSite=Lax"),
    config.activity.clear,
  ]);
}
// A signed-out navigation remembers where it was going. Sign-in pages name the page in `returnTo`.
function noteReturn(config, req, res, path) {
  let wanted = req.url;
  if (path === "/login" || path === "/login/" || path === HANDOFF) {
    const named = new URL(req.url, config.origin).searchParams.getAll("returnTo");
    wanted = named.length === 1 ? named[0] : "/";
  }
  addCookies(res, keepReturn(returnTarget(wanted, config.origin)));
}
function applyCookies(res, reply) {
  const valid = reply.headers
    .getSetCookie()
    .filter(
      (cookie) =>
        allowedCookie.test(cookie.split("=")[0]) &&
        /;\s*secure(?:;|$)/i.test(cookie) &&
        /;\s*httponly(?:;|$)/i.test(cookie) &&
        /;\s*path=\/(?:;|$)/i.test(cookie) &&
        /;\s*samesite=lax(?:;|$)/i.test(cookie) &&
        !/;\s*domain=/i.test(cookie),
    );
  if (valid.length) addCookies(res, valid);
  return valid;
}

function landing(res, name, status = 200) {
  res
    .writeHead(status, {
      "content-type": "text/html; charset=utf-8",
      "content-security-policy":
        "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'self' https://accounts.google.com",
      "x-frame-options": "DENY",
      "referrer-policy": "same-origin",
    })
    .end(entries[name]);
}
function fail(res, status, html = false) {
  const state = status === 403 ? "denied" : status === 401 ? "expired" : "unavailable";
  if (html) return landing(res, state, status);
  res
    .writeHead(status, { "content-type": "application/json" })
    .end(JSON.stringify({ detail: { code: "google_" + state } }));
}
function redirect(res, target) {
  res.writeHead(303, { location: target, "referrer-policy": "no-referrer" }).end();
}

// Browser input is never accepted as a Google credential. Only the internal
// auth_request response may supply a Google ID token, independently verified.
async function oauth(config, path, items) {
  const host = new URL(config.origin).host;
  const reply = await config.fetchProxy("http://127.0.0.1:4180" + path, {
    redirect: "manual",
    signal: AbortSignal.timeout(10000),
    headers: { host, "x-forwarded-host": host, "x-forwarded-proto": "https", cookie: items.join("; ") },
  });
  await reply.body?.cancel();
  return reply;
}

async function identity(config, items, res) {
  if (!items.some((item) => /^__Host-nexolab_gateway(?:_\d+)?=.+/.test(item))) return { status: 401 };
  const reply = await oauth(config, "/oauth2/auth", items);
  if (reply.status !== 202) return { status: [401, 403].includes(reply.status) ? reply.status : 503 };
  const token = /^Bearer ([A-Za-z0-9._-]+)$/i.exec(reply.headers.get("authorization") ?? "")?.[1];
  if (!token) return { status: 503 };
  try {
    const sub = await config.verify(token);
    const account = config.bindings().get(sub);
    if (!account) return { status: 403 };
    if (res) applyCookies(res, reply);
    return { sub, account };
  } catch (error) {
    return { status: error?.code === "google_invalid" ? 401 : 503 };
  }
}

async function begin(config, res, items) {
  clearSession(config, res, items);
  const reply = await oauth(config, "/oauth2/start?rd=" + encodeURIComponent(HANDOFF), []);
  if ([302, 303].includes(reply.status)) {
    const target = new URL(reply.headers.get("location"));
    if (
      target.origin === "https://accounts.google.com" &&
      !target.username &&
      !target.password &&
      target.searchParams.get("redirect_uri") === config.origin + CALLBACK &&
      target.searchParams.get("client_id") === config.clientId &&
      target.searchParams.get("prompt")?.split(" ").includes("select_account")
    ) {
      applyCookies(res, reply);
      return redirect(res, target.href);
    }
  }
  return fail(res, 503, true);
}
async function complete(config, req, res, items) {
  const reply = await oauth(config, req.url, items);
  if ([302, 303].includes(reply.status) && reply.headers.has("location")) {
    const destination = new URL(reply.headers.get("location"), config.origin);
    if (destination.href === config.origin + HANDOFF) {
      // Google has just verified this person: their idle period starts now.
      const session = applyCookies(res, reply).map((line) => line.split(";")[0]);
      const user = await identity(config, session);
      if (user.sub) addCookies(res, config.activity.issue(user.sub));
      // Back to the page the person was opening. The application checks the path again.
      const target = keptReturn(req.headers.cookie, config.origin);
      addCookies(res, keepReturn(null));
      return redirect(res, target ? HANDOFF + "?returnTo=" + encodeURIComponent(target) : HANDOFF);
    }
  }
  clearSession(config, res, items);
  return fail(res, [401, 403].includes(reply.status) ? 403 : reply.status === 400 ? 401 : 503, true);
}

// Reject a stale tab belonging to a different operator. This is a deny-only
// check. The service still validates the actual JWT, session and permissions.
function hasMatchingSubject(req, account) {
  if (!req.headersDistinct.authorization) return true;
  if (req.headersDistinct.authorization.length !== 1) return false;
  const payload = /^Bearer [\w-]+\.([\w-]+)\.[\w-]+$/i.exec(req.headers.authorization)?.[1];
  if (!payload) return false;
  try {
    return JSON.parse(Buffer.from(payload, "base64url").toString()).sub === account;
  } catch {
    return false;
  }
}

async function handle(config, req, res) {
  res.setHeader("cache-control", "private, no-store");
  res.setHeader("x-content-type-options", "nosniff");
  const path = address(req, config.origin);
  if (!path) return fail(res, 400);
  const read = req.method === "GET" || req.method === "HEAD";
  if (!read && !sameOrigin(req, config.origin)) return fail(res, 403);
  const items = cookies(req);
  if (path.startsWith("/auth/google/")) {
    if (req.method !== "POST" || req.url !== path) return fail(res, 405);
    if (path === "/auth/google/retry") return redirect(res, "/");
    if (path === "/auth/google/start" || path === "/auth/google/switch") return begin(config, res, items);
    return fail(res, 404);
  }
  if (path === CALLBACK && req.method === "GET") return complete(config, req, res, items);
  if (
    path.startsWith("/oauth2") ||
    path === "/api/v1/auth/local/login" ||
    path === "/api/v1/auth/local/login/"
  )
    return fail(res, 404);
  if (read && (path === "/login" || path === "/login/")) {
    noteReturn(config, req, res, path);
    return landing(res, "start");
  }
  const html =
    read &&
    !path.startsWith("/api/") &&
    !path.startsWith("/_next/") &&
    (path === "/" || path === HANDOFF || req.headers.accept?.includes("text/html"));
  if (path === LOGOUT && req.method === "POST") clearSession(config, res, items);
  const user = await identity(config, items, path === LOGOUT ? null : res);
  if (user.status) {
    if (user.status === 401 && html) noteReturn(config, req, res, path);
    if (user.status === 401 && html && path === "/" && !items.length) return landing(res, "start");
    if (user.status === 401) clearSession(config, res, items);
    return fail(res, user.status, html);
  }
  // #2505: two idle hours end the gate session for everything that carries data, however long the
  // identity proxy keeps its own cookie. What still passes is the application shell, sign-out, and a
  // remembered browser proving itself to the service. Only that proof starts a new idle period.
  let proving = false;
  if (path !== LOGOUT) {
    const recent = config.activity.check(req.headers.cookie, user.sub);
    if (recent === "renew") addCookies(res, config.activity.issue(user.sub));
    if (!recent) {
      proving =
        req.method === "POST" && req.url === RESTORE && requestDeviceCookie(req.headers.cookie) !== undefined;
      if (!proving && !(read && !path.startsWith("/api/"))) {
        if (path === SESSION) res.setHeader("x-nexolab-sso", "required");
        return fail(res, 401);
      }
    }
  }
  if (path.startsWith("/api/v1/auth/") && path.endsWith("/")) return fail(res, 404);
  let assertion;
  // #2505: a remembered browser is restored only for the person Google has just verified. Every
  // state-changing device route carries that proof; sign-out needs none.
  const device = deviceRoute(path);
  if (device && path !== LOGOUT && !read) {
    if (req.method !== "POST" || req.url !== path) return fail(res, 403);
    assertion = signAssertion(config.key, user.sub, "urn:nexolab:google-device");
  }
  if (path === EXCHANGE || path === REFRESH) {
    if (
      req.method !== "POST" ||
      req.url !== path ||
      (path === EXCHANGE &&
        (req.headers["x-nexolab-sso"] !== "1" ||
          req.headers["transfer-encoding"] ||
          Number(req.headers["content-length"] ?? 0) !== 0))
    )
      return fail(res, 403);
    assertion = signAssertion(
      config.key,
      user.sub,
      path === EXCHANGE ? "urn:nexolab:google-session" : "urn:nexolab:google-refresh",
    );
  }
  if (!hasMatchingSubject(req, user.account)) {
    if (path === SESSION) res.setHeader("x-nexolab-sso", "required");
    return fail(res, 401);
  }
  return relayApp(req, res, {
    upstream: path.startsWith("/api/v1/") ? config.api : config.dashboard,
    origin: config.origin,
    assertion,
    sessionHint: path === SESSION,
    deviceCookie: device,
    reply: proving
      ? (status) => status === 200 && addCookies(res, config.activity.issue(user.sub))
      : undefined,
  });
}

async function upgrade(config, req, socket, head) {
  if (address(req, config.origin) === LIVE && sameOrigin(req, config.origin) && req.method === "GET") {
    const user = await identity(config, cookies(req));
    if (
      !user.status &&
      config.activity.check(req.headers.cookie, user.sub) &&
      hasMatchingSubject(req, user.account)
    ) {
      return relaySocket(req, socket, head, {
        upstream: config.api,
        origin: config.origin,
        assertion: signAssertion(config.key, user.sub, "urn:nexolab:google-socket"),
      });
    }
  }
  socket.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n");
}

export function createGateway(config) {
  const server = createServer((req, res) => {
    handle(config, req, res).catch(() => {
      if (res.headersSent) return res.destroy();
      fail(res, 503, !req.url.startsWith("/api/") && !req.url.startsWith("/_next/"));
    });
  });
  server.on("upgrade", (req, socket, head) => {
    socket.on("error", () => socket.destroy());
    upgrade(config, req, socket, head).catch(() => socket.destroy());
  });
  return server;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    const clientId = readProtected(process.env.NEXOLAB_GOOGLE_CLIENT_ID_FILE).trim();
    const key = createPrivateKey(readProtected(process.env.NEXOLAB_GOOGLE_SIGNING_KEY_FILE, true));
    if (key.asymmetricKeyType !== "ed25519") throw Error("Invalid key");
    const bindings = () => readBindings(process.env.AUTH_GOOGLE_BRIDGE_FILE, key);
    bindings();
    createGateway({
      key,
      activity: createActivity(key.export({ type: "pkcs8", format: "der" })),
      clientId,
      bindings,
      origin: ORIGIN,
      verify: createGoogleVerifier({ clientId }),
      api: "http://127.0.0.1:8082",
      dashboard: "http://127.0.0.1:3105",
      fetchProxy: globalThis.fetch,
    }).listen(18790, "127.0.0.1");
  } catch {
    console.error("Google gateway configuration unavailable");
    process.exitCode = 1;
  }
}
