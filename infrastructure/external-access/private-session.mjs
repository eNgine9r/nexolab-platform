// Private operator process only. No HTTP listener, browser cookie import or binding writer.
import { prepareOwnerBinding } from "./owner-enrollment.mjs";
import { prepareColleagueBinding } from "./team-enrollment.mjs";

const origin = "https://nexolab-edge-01.tail7f9b04.ts.net";
const callback = origin + "/oauth2/callback";
const proxy = "http://127.0.0.1:4180/oauth2/";
const cookieName = "__Host-nexolab_gateway";
const csrfName = cookieName + "_csrf";
const refreshWait = 901_000; // The restrictive proxy profile refreshes after 15 minutes.
const loginTimeout = 300_000;

function requireValid(condition) {
  if (!condition) throw Error("private_session_refused");
}

function field(url, key) {
  const values = url.searchParams.getAll(key);
  requireValid(values.length === 1 && values[0].length > 0);
  return values[0];
}

function beginURL(response, clientId) {
  requireValid([302, 303].includes(response.status));
  const url = new URL(response.headers.get("location"));
  requireValid(
    url.origin === "https://accounts.google.com" &&
      ["/o/oauth2/auth", "/o/oauth2/v2/auth"].includes(url.pathname) &&
      !url.username &&
      !url.password &&
      !url.hash &&
      field(url, "client_id") === clientId &&
      field(url, "redirect_uri") === callback &&
      field(url, "response_type") === "code" &&
      field(url, "prompt") === "select_account" &&
      field(url, "scope").split(" ").sort().join(" ") === "email openid profile" &&
      field(url, "access_type") === "offline" &&
      /^[A-Za-z0-9_:/-]{32,2048}$/.test(field(url, "state")),
  );
  const expected = new Set([
    "client_id",
    "redirect_uri",
    "response_type",
    "prompt",
    "scope",
    "access_type",
    "state",
  ]);
  for (const key of url.searchParams.keys()) requireValid(expected.has(key));
  return url;
}

async function returnPath(host, url) {
  const controller = new AbortController();
  let timer;
  try {
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(Error("expired"));
      }, loginTimeout);
    });
    const raw = await Promise.race([host.openGoogle(url.href, controller.signal), timeout]);
    requireValid(
      typeof raw === "string" && raw.length <= 8192 && raw.startsWith(callback + "?") && !/[#\s\\]/.test(raw),
    );
    const result = new URL(raw);
    const state = field(result, "state");
    const code = field(result, "code");
    requireValid(state === field(url, "state") && /^[A-Za-z0-9_./~+-]{1,4096}$/.test(code));
    // Only send the matched pair to the proxy. Other provider metadata cannot select an account.
    const allowed = new Set(["state", "code", "scope", "authuser", "hd", "prompt", "iss"]);
    for (const key of result.searchParams.keys()) {
      requireValid(allowed.has(key) && result.searchParams.getAll(key).length === 1);
    }
    if (result.searchParams.has("iss")) requireValid(field(result, "iss") === "https://accounts.google.com");
    return "callback?" + new URLSearchParams({ state, code }).toString();
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
}

// Keep only cookies issued by the fixed loopback proxy. A split session must have exactly
// one coherent set of consecutively numbered parts, never a mixture with a base cookie.
function issuedCookies(response, wantCsrf) {
  const jar = new Map();
  const seen = new Set();
  const lines = response.headers.getSetCookie();
  requireValid(lines.length > 0 && lines.length <= 5);
  for (const line of lines) {
    const [pair, ...attributes] = line.split(/;\s*/);
    const name = pair.split("=")[0];
    requireValid(!seen.has(name));
    seen.add(name);
    const flags = new Map();
    for (const attribute of attributes) {
      const [flag, ...rest] = attribute.split("=");
      const key = flag.toLowerCase();
      requireValid(!flags.has(key));
      flags.set(key, rest.join("="));
    }
    requireValid(
      flags.get("secure") === "" &&
        flags.get("httponly") === "" &&
        flags.get("path") === "/" &&
        flags.get("samesite")?.toLowerCase() === "lax" &&
        !flags.has("domain"),
    );
    const expiry = flags.has("expires") ? Date.parse(flags.get("expires")) : Infinity;
    const deleted = flags.has("max-age") ? flags.get("max-age") === "0" : expiry <= Date.now();
    // The completed callback can also clear its CSRF cookie.
    if (!wantCsrf && name === csrfName && pair === csrfName + "=" && deleted) continue;
    requireValid(expiry > Date.now());
    requireValid(!flags.has("max-age") || /^[1-9][0-9]*$/.test(flags.get("max-age")));
    requireValid(pair.length <= 4096 && /^[a-zA-Z0-9_-]+=[a-zA-Z0-9_.=|+/-]+$/.test(pair));
    jar.set(name, pair);
  }
  requireValid(jar.size > 0 && jar.size <= 4);
  const base = wantCsrf ? csrfName : cookieName;
  if (jar.size === 1) {
    requireValid(jar.has(base));
    return jar.get(base);
  }
  requireValid(!wantCsrf);
  const parts = Array.from({ length: jar.size }, (_, i) => jar.get(base + "_" + i));
  requireValid(parts.every(Boolean));
  return parts.join("; ");
}

function sessionValue(header) {
  // Cookie chunk boundaries are a transport detail, not evidence of rotation.
  return header
    .split("; ")
    .map((part) => part.slice(part.indexOf("=") + 1))
    .join("");
}

async function supervise(prepare, options, host) {
  let session = null;
  try {
    const revision = await host.profileRevision();
    requireValid(typeof revision === "string" && /^[a-f0-9]{64}$/.test(revision));
    const unchanged = async () => requireValid((await host.profileRevision()) === revision);
    const clientId = options.clientId;
    async function request(path, cookie) {
      await unchanged();
      const headers = { "x-forwarded-host": new URL(origin).host, "x-forwarded-proto": "https" };
      if (cookie) headers.cookie = cookie;
      const reply = await fetch(proxy + path, {
        headers,
        redirect: "manual",
        credentials: "omit",
        cache: "no-store",
        signal: AbortSignal.timeout(10000),
      });
      await reply.body?.cancel();
      requireValid(!reply.redirected && (!reply.url || reply.url === proxy + path));
      return reply;
    }
    let phase = "fresh";
    async function privateAuth(wanted) {
      requireValid(wanted === phase);
      phase = null;
      if (wanted === "fresh") {
        const start = await request("start?rd=%2Flogin%2Fgoogle");
        const csrf = issuedCookies(start, true);
        const path = await returnPath(host, beginURL(start, clientId));
        const exchange = await request(path, csrf);
        requireValid(
          [302, 303].includes(exchange.status) &&
            ["/login/google", origin + "/login/google"].includes(exchange.headers.get("location")),
        );
        session = issuedCookies(exchange, false);
        const fresh = await request("auth", session);
        requireValid(fresh.status === 202 && fresh.headers.getSetCookie().length === 0);
        phase = "renewed";
        return fresh;
      }
      requireValid(wanted === "renewed" && session);
      await new Promise((resolve) => setTimeout(resolve, refreshWait));
      const renewed = await request("auth", session);
      requireValid(
        renewed.status === 202 && sessionValue(issuedCookies(renewed, false)) !== sessionValue(session),
      );
      session = null;
      await unchanged();
      return renewed;
    }
    const proposal = await prepare({
      ...options,
      clientId,
      privateAuth,
      confirmOwner: async () => {
        await unchanged();
        return options.confirmOwner();
      },
    });
    await unchanged();
    return proposal;
  } catch {
    // Adapter exceptions and proxy responses may contain private authorization material.
    throw Error("private_session_refused");
  } finally {
    session = null;
  }
}

export const prepareSupervisedOwner = (options, host) => supervise(prepareOwnerBinding, options, host);
export const prepareSupervisedColleague = (options, host) =>
  supervise(prepareColleagueBinding, options, host);
