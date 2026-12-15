// @vitest-environment node
import { test } from "vitest";
import { strict as assert } from "node:assert";
import { generateKeyPairSync, verify, randomUUID } from "node:crypto";
import { createServer, request } from "node:http";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createActivity } from "./gate-activity.mjs";
import { createGateway, readBindings } from "./google-gateway.mjs";

const origin = "https://lab.invalid";
const host = new URL(origin).host;
const account = randomUUID();
const clientId = "oidc-client";
const { publicKey, privateKey: key } = generateKeyPairSync("ed25519");
const sub = "125890";
const activity = createActivity(Buffer.alloc(32, 7));
// `gate` is the identity proxy's session. A browser in use also carries the gateway's activity marker.
const gate = "__Host-nexolab_gateway=testing";
const cookie = gate + "; " + activity.issue(sub).split(";")[0];
const attributes = "; Path=/; Secure; HttpOnly; SameSite=Lax";
const headers = { cookie, origin, "x-nexolab-sso": "1", "sec-fetch-site": "same-origin" };
const handoff = "/api/v1/auth/google/session";
function authorize(sub) {
  return "Bearer header." + Buffer.from(JSON.stringify({ sub })).toString("base64url") + ".signature";
}
async function listen(t, server) {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.onTestFinished(() => server.close());
  return server.address().port;
}
async function fixture(t, overrides = {}, applicationCookies = "private=never", statuses = {}) {
  const upstream = [];
  const proxy = [];
  const port = await listen(
    t,
    createServer((req, res) => {
      upstream.push({ path: req.url, headers: req.headers });
      res
        .writeHead(statuses[req.url] ?? (req.url === "/api/v1/auth/session" ? 401 : 200), {
          "set-cookie": applicationCookies,
          authorization: "Bearer internal",
        })
        .end("upstream");
    }),
  );
  const target = "http://127.0.0.1:" + port;
  const gateway = createGateway({
    clientId,
    key,
    activity,
    origin,
    api: target,
    dashboard: target,
    bindings: () => new Map([[sub, account]]),
    verify: async (token) => {
      assert.equal(token, "signed.identity.token");
      return sub;
    },
    fetchProxy: async (url, options) => {
      proxy.push({ url, headers: options.headers });
      if (url.endsWith("/oauth2/start?rd=%2Flogin%2Fgoogle"))
        return new Response(null, {
          status: 302,
          headers: {
            "set-cookie": "__Host-nexolab_gateway_csrf=test" + attributes,
            location:
              "https://accounts.google.com/o/oauth2/v2/auth?client_id=" +
              clientId +
              "&prompt=select_account&redirect_uri=" +
              encodeURIComponent(origin + "/oauth2/callback"),
          },
        });
      if (url.endsWith("/oauth2/callback?state=opaque"))
        return new Response(null, {
          status: 302,
          headers: { "set-cookie": gate + attributes, location: "/login/google" },
        });
      assert.equal(url, "http://127.0.0.1:4180/oauth2/auth");
      return new Response(null, { status: 202, headers: { authorization: "Bearer signed.identity.token" } });
    },
    ...overrides,
  });
  const local = await listen(t, gateway);
  function hit(path = "/", input = {}, method = "GET", body = "") {
    return new Promise((resolve, reject) => {
      const req = request(
        { hostname: "127.0.0.1", port: local, path, method, headers: { host, ...input } },
        (res) => {
          let data = "";
          res.setEncoding("utf8");
          res.on("data", (chunk) => (data += chunk));
          res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, data }));
        },
      );
      req.on("error", reject);
      req.end(body);
    });
  }
  return { upstream, proxy, hit, port: local };
}

test("signed-out page is standalone, explicit and contains no session diagnostics", async (t) => {
  const { hit, proxy, upstream } = await fixture(t);
  for (const path of ["/", "/login?returnTo=elsewhere"]) {
    const result = await hit(path);
    assert.equal(result.status, 200);
    assert.match(result.data, /Продовжити через Google/);
    assert.doesNotMatch(
      result.data,
      /<script|\bsrc=|<input|Bearer|AUTHENTICATION_REQUIRED|Session API|<!--TITLE-->/i,
    );
    assert.match(result.data, /action="\/auth\/google\/start" method="post"/);
    assert.match(result.headers["content-security-policy"], /frame-ancestors 'none'/);
    assert.equal(result.headers.location, undefined);
  }
  for (const path of ["/api/v1/auth/session", "/api/device-agent/xjp60d", "/_next/static/chunk.js"]) {
    const result = await hit(path, {
      "x-nexolab-google-assertion": "untrusted",
      authorization: authorize(account),
    });
    assert.equal(result.status, 401);
    assert.equal(result.headers.location, undefined);
    assert.match(result.headers["content-type"], /json/);
  }
  assert.equal(proxy.length + upstream.length, 0);
});
test("all public entry states keep motion optional, decorative and separate from sign-in", async (t) => {
  for (const status of [200, 401, 403, 503]) {
    const { hit } = await fixture(t, { fetchProxy: async () => new Response(null, { status }) });
    const result = await hit("/", status === 200 ? {} : { cookie });
    assert.equal(result.status, status);
    assert.match(result.data, /@media \(prefers-reduced-motion: no-preference\)/);
    assert.match(result.data, /animation-play-state: paused/);
    assert.match(result.data, /<details class="motion">/);
    assert.match(result.data, /Призупинити анімацію/);
    assert.match(result.data, /Відновити анімацію/);
    assert.match(result.data, /<div class="signal" aria-hidden="true">/);
    assert.doesNotMatch(result.data, /<script|<video|<canvas|<!--NEAR-->|<!--FAR-->/i);
    assert.equal(result.data.match(/<form /g)?.length, 1);
    assert.match(result.headers["content-security-policy"], /default-src 'none'/);
  }
});

test("refresh distinguishes outer expiry from a revoked local token", async (t) => {
  const { hit, upstream } = await fixture(t);
  const response = await hit("/api/v1/auth/local/refresh", { origin }, "POST", "{}");
  assert.equal(response.status, 401);
  assert.deepEqual(JSON.parse(response.data), { detail: { code: "google_expired" } });
  assert.equal(upstream.length, 0);
});

test("only same-origin POST starts OAuth; callback and switch use a fixed location", async (t) => {
  const { hit, proxy } = await fixture(t);
  const url = "/auth/google/start";
  assert.equal((await hit(url)).status, 405);
  assert.equal((await hit(url, { origin: "https://different.invalid" }, "POST")).status, 403);
  assert.equal((await hit(url, { origin, "sec-fetch-site": "cross-site" }, "POST")).status, 403);
  assert.equal(proxy.length, 0);
  const start = await hit(url, { origin }, "POST");
  assert.equal(start.status, 303);
  assert.equal(new URL(start.headers.location).host, "accounts.google.com");
  assert.ok(start.headers["set-cookie"].some((s) => s.includes("_csrf=test")));
  const callback = await hit("/oauth2/callback?state=opaque", {
    cookie: "__Host-nexolab_gateway_csrf=test; other=ignored",
  });
  assert.equal(callback.status, 303);
  assert.equal(callback.headers.location, "/login/google");
  assert.equal(proxy[1].headers.cookie, "__Host-nexolab_gateway_csrf=test");
  // The new session, the start of its idle period, and nothing left of an earlier return address.
  const issued = callback.headers["set-cookie"];
  assert.equal(issued.length, 3);
  assert.equal(issued[0], gate + attributes);
  assert.equal(activity.check(issued[1].split(";")[0], sub), "current");
  assert.match(issued[1], /; Max-Age=7200; Path=\/; Secure; HttpOnly; SameSite=Lax$/);
  assert.equal(issued[2], "__Host-nexolab_return=; Max-Age=0" + attributes);
  const retry = await hit(
    "/auth/google/switch",
    { origin, cookie: cookie + "; __Host-nexolab_gateway_1=chunk" },
    "POST",
  );
  assert.equal(retry.status, 303);
  assert.ok(retry.headers["set-cookie"].some((s) => s.includes("_1=; Max-Age=0")));
  assert.equal(proxy.at(-1).headers.cookie, "");
});
test("no alternate auth routes, open returns, or handoff without a same-origin marker", async (t) => {
  const { hit, upstream } = await fixture(t, {
    fetchProxy: async () =>
      new Response(null, { status: 302, headers: { location: "https://elsewhere.invalid" } }),
  });
  for (const path of ["/oauth2/callback", "/auth/google/start"]) {
    const result = await hit(path, headers, path === "/oauth2/callback" ? "GET" : "POST");
    assert.equal(result.status, 503);
    assert.equal(result.headers.location, undefined);
  }
  for (const path of [
    "/oauth2/userinfo",
    "/oauth2/auth",
    "/oauth2/start",
    "/api/v1/auth/local/login",
    "/api/v1/auth/local/login/",
    "/api/v1/%61uth/local/login",
    "/api/v1/a/../auth/local/login",
    "//outside.invalid",
  ]) {
    assert.ok((await hit(path, headers, "POST")).status >= 400);
  }
  assert.equal((await hit("/", { host: "other.invalid" })).status, 400);
  assert.equal(upstream.length, 0);
});
test("a denied account, expired session, missing ID token and outage have distinct safe recovery", async (t) => {
  for (const [overrides, code, copy] of [
    [{ bindings: () => new Map() }, 403, /Вибрати інший акаунт/],
    [{ fetchProxy: async () => new Response(null, { status: 403 }) }, 403, /Доступ обмежено/],
    [
      {
        verify: async () => {
          throw { code: "google_invalid" };
        },
      },
      401,
      /Сеанс завершено/,
    ],
    [{ fetchProxy: async () => new Response(null, { status: 202 }) }, 503, /Спробувати ще раз/],
    [
      {
        fetchProxy: async () => {
          throw Error("private failure");
        },
      },
      503,
      /Спробувати ще раз/,
    ],
  ]) {
    const { hit, upstream } = await fixture(t, overrides);
    const root = await hit("/", headers);
    assert.equal(root.status, code);
    assert.match(root.data, copy);
    assert.doesNotMatch(root.data, /private failure|signed.identity.token/);
    const api = await hit(handoff, headers, "POST");
    assert.equal(api.status, code);
    assert.equal(api.headers.location, undefined);
    assert.equal(upstream.length, 0);
  }
});
test("only the verified subject can exchange, refresh, or send an authenticated request", async (t) => {
  const { hit, upstream, proxy } = await fixture(t);
  for (const [path, h, body] of [
    [handoff, { origin, cookie }, ""],
    [handoff, headers, "{}"],
    [handoff + "?q=x", headers, ""],
    [handoff, { cookie }, ""],
  ]) {
    assert.equal((await hit(path, h, "POST", body)).status, 403);
  }
  assert.equal(upstream.length, 0);
  for (const [path, purpose] of [
    [handoff, "session"],
    ["/api/v1/auth/local/refresh", "refresh"],
  ]) {
    const response = await hit(
      path,
      { ...headers, cookie: cookie + "; private=ignored", "x-nexolab-google-assertion": "forged" },
      "POST",
    );
    assert.equal(response.status, 200);
    assert.equal(response.headers.authorization, undefined);
    assert.equal(response.headers["set-cookie"], undefined);
    assert.equal(proxy.at(-1).headers.cookie, gate);
    const sent = upstream.at(-1).headers;
    assert.equal(sent.cookie, undefined);
    const [h, c, s] = sent["x-nexolab-google-assertion"].split(".");
    assert.ok(verify(null, Buffer.from(h + "." + c), publicKey, Buffer.from(s, "base64url")));
    const claims = JSON.parse(Buffer.from(c, "base64url"));
    assert.equal(claims.sub, sub);
    assert.equal(claims.aud, "urn:nexolab:google-" + purpose);
  }
  assert.equal(
    (await hit("/api/v1/dashboard", { cookie, authorization: authorize(randomUUID()) })).status,
    401,
  );
  assert.equal(upstream.length, 2);
  assert.equal((await hit("/api/v1/dashboard", { cookie, authorization: authorize(account) })).status, 200);
  const hint = await hit("/api/v1/auth/session", { cookie });
  assert.equal(hint.headers["x-nexolab-sso"], "required");
  const logout = await hit("/api/v1/auth/local/logout", headers, "POST");
  assert.ok(logout.headers["set-cookie"].some((line) => line.includes("Max-Age=0")));
});

test("#2505 the device cookie travels only on device routes, never to the provider, with a device assertion", async (t) => {
  const device = "__Host-nexolab_device=v1.0f8fad5b-d9cb-469f-a165-70867728950e." + "s".repeat(64);
  const rotated =
    "__Host-nexolab_device=v1.0f8fad5b-d9cb-469f-a165-70867728950e." +
    "r".repeat(64) +
    "; Max-Age=2591000; Path=/; Secure; HttpOnly; SameSite=Strict";
  const { hit, upstream, proxy } = await fixture(t, {}, [
    "private=never",
    rotated,
    rotated + "; Domain=lab.invalid",
  ]);
  const browser = { ...headers, cookie: cookie + "; " + device + "; private=ignored" };

  for (const path of ["/api/v1/auth/device/restore", "/api/v1/auth/device/remember"]) {
    const response = await hit(path, { ...browser, "x-nexolab-google-assertion": "forged" }, "POST", "{}");
    assert.equal(response.status, 200);
    assert.deepEqual(response.headers["set-cookie"], [rotated]);
    // The identity provider sees its own cookie only. The application sees the device cookie only.
    assert.equal(proxy.at(-1).headers.cookie, gate);
    const sent = upstream.at(-1).headers;
    assert.equal(sent.cookie, device);
    const [h, c, s] = sent["x-nexolab-google-assertion"].split(".");
    assert.ok(verify(null, Buffer.from(h + "." + c), publicKey, Buffer.from(s, "base64url")));
    const claims = JSON.parse(Buffer.from(c, "base64url"));
    assert.equal(claims.sub, sub);
    assert.equal(claims.aud, "urn:nexolab:google-device");
  }

  // Reading the policy or the list changes nothing and needs no proof of the person.
  const listed = await hit("/api/v1/auth/device/entries", { cookie: browser.cookie });
  assert.equal(listed.status, 200);
  assert.equal(upstream.at(-1).headers["x-nexolab-google-assertion"], undefined);
  assert.equal(upstream.at(-1).headers.cookie, device);

  // Sign-out clears the gateway session and lets the application clear its own cookie.
  const logout = await hit("/api/v1/auth/local/logout", browser, "POST", "{}");
  assert.equal(upstream.at(-1).headers.cookie, device);
  assert.equal(upstream.at(-1).headers["x-nexolab-google-assertion"], undefined);
  assert.ok(
    logout.headers["set-cookie"].some((line) => line.startsWith(gate.split("=")[0] + "=; Max-Age=0")),
  );
  assert.ok(logout.headers["set-cookie"].includes(rotated));
  assert.ok(logout.headers["set-cookie"].every((line) => !line.includes("Domain=")));

  // No other route carries the cookie in either direction: not the API, not the dashboard, not refresh.
  const before = upstream.length;
  for (const [path, method] of [
    ["/api/v1/dashboard", "GET"],
    ["/api/v1/auth/session", "GET"],
    ["/api/v1/auth/local/refresh", "POST"],
    ["/api/v1/auth/devices", "GET"],
    ["/api/v1/auth/device", "GET"],
    ["/live", "GET"],
  ]) {
    const response = await hit(path, browser, method, method === "POST" ? "{}" : "");
    assert.equal(upstream.at(-1).headers.cookie, undefined, path);
    assert.equal(response.headers["set-cookie"], undefined, path);
  }
  assert.equal(upstream.length, before + 6);

  // A device route is exact: no query, no cross-site caller, no missing gateway session.
  const count = upstream.length;
  assert.equal((await hit("/api/v1/auth/device/restore?next=x", browser, "POST", "{}")).status, 403);
  assert.equal(
    (await hit("/api/v1/auth/device/restore", { ...browser, origin: "https://other.invalid" }, "POST"))
      .status,
    403,
  );
  assert.equal(
    (await hit("/api/v1/auth/device/restore", { ...browser, "sec-fetch-site": "same-site" }, "POST")).status,
    403,
  );
  assert.equal(
    (await hit("/api/v1/auth/device/restore", { ...headers, cookie: device }, "POST")).status,
    401,
  );
  assert.equal(upstream.length, count);
});

test("#2505 two idle hours end the gate session for everything but the shell and a remembered browser", async (t) => {
  const device = "__Host-nexolab_device=v1.0f8fad5b-d9cb-469f-a165-70867728950e." + "s".repeat(64);
  const restore = "/api/v1/auth/device/restore";
  const { hit, upstream, port } = await fixture(t);
  // The identity proxy still accepts its own cookie, as it would with a longer session.
  const idle = { ...headers, cookie: gate };

  // The application shell holds no data and may load, so that the browser can prove itself.
  for (const path of ["/live?workspace=explorer&range=24h", "/_next/static/chunk.js"]) {
    assert.equal((await hit(path, { cookie: gate, accept: "text/html" })).status, 200, path);
  }
  const shell = upstream.length;
  for (const [path, method] of [
    ["/api/v1/dashboard", "GET"],
    ["/api/v1/auth/device/policy", "GET"],
    ["/api/v1/auth/device/entries", "GET"],
    ["/api/device-agent/xjp60d", "GET"],
    [handoff, "POST"],
    ["/api/v1/auth/local/refresh", "POST"],
    ["/api/v1/auth/device/remember", "POST"],
    [restore, "POST"],
    ["/settings", "POST"],
  ]) {
    const refused = await hit(path, idle, method);
    assert.equal(refused.status, 401, path);
    assert.deepEqual(JSON.parse(refused.data), { detail: { code: "google_expired" } });
    // A refusal is not a sign-out: the remembered browser's next request must still be heard.
    assert.equal(refused.headers["set-cookie"], undefined, path);
  }
  assert.equal((await hit("/api/v1/auth/session", idle)).headers["x-nexolab-sso"], "required");
  assert.equal(upstream.length, shell);

  // A marker for someone else, a forged one and an expired one count as no marker.
  const earlier = createActivity(Buffer.alloc(32, 7), () => Date.now() - 7_201_000);
  for (const marker of [
    activity.issue("999").split(";")[0],
    createActivity(Buffer.alloc(32, 8)).issue(sub).split(";")[0],
    earlier.issue(sub).split(";")[0],
    "__Host-nexolab_recent=v1.9999999999." + "A".repeat(43),
  ]) {
    assert.equal((await hit("/api/v1/dashboard", { cookie: gate + "; " + marker })).status, 401);
  }
  assert.equal(upstream.length, shell);

  // The remembered browser is heard, and only the service's yes starts a new idle period.
  const proven = await hit(restore, { ...idle, cookie: gate + "; " + device }, "POST", "{}");
  assert.equal(proven.status, 200);
  assert.equal(upstream.at(-1).headers.cookie, device);
  const marker = proven.headers["set-cookie"].find((line) => line.startsWith("__Host-nexolab_recent=v1."));
  assert.equal(activity.check(marker.split(";")[0], sub), "current");
  const awake = gate + "; " + marker.split(";")[0];
  assert.equal((await hit("/api/v1/dashboard", { cookie: awake })).status, 200);

  // In use, the marker is renewed at most every five minutes.
  const used = createActivity(Buffer.alloc(32, 7), () => Date.now() - 600_000)
    .issue(sub)
    .split(";")[0];
  const renewed = await hit("/api/v1/dashboard", { cookie: gate + "; " + used });
  assert.equal(renewed.status, 200);
  assert.equal(activity.check(renewed.headers["set-cookie"][0].split(";")[0], sub), "current");
  assert.equal((await hit("/api/v1/dashboard", { cookie: awake })).headers["set-cookie"], undefined);

  // The live stream follows the same rule.
  const socket = (cookies) =>
    new Promise((resolve, reject) => {
      const req = request({
        hostname: "127.0.0.1",
        port,
        path: "/api/v1/telemetry/live",
        headers: { host, origin, connection: "Upgrade", upgrade: "websocket", cookie: cookies },
      });
      req.on("response", (res) => resolve(res.statusCode));
      req.on("error", reject);
      req.end();
    });
  assert.equal(await socket(gate), 403);
  assert.equal(await socket(awake), 502);

  // Sign-out always works and ends the idle period too.
  const logout = await hit("/api/v1/auth/local/logout", idle, "POST", "{}");
  assert.equal(logout.status, 200);
  assert.ok(logout.headers["set-cookie"].includes("__Host-nexolab_recent=; Max-Age=0" + attributes));
});

test("#2505 the service's refusal of a remembered browser starts no idle period", async (t) => {
  const device = "__Host-nexolab_device=v1.0f8fad5b-d9cb-469f-a165-70867728950e." + "s".repeat(64);
  const restore = "/api/v1/auth/device/restore";
  const { hit } = await fixture(t, {}, "private=never", { [restore]: 401 });
  const refused = await hit(restore, { ...headers, cookie: gate + "; " + device }, "POST", "{}");
  assert.equal(refused.status, 401);
  assert.equal(refused.headers["set-cookie"], undefined);
  // Two device cookies are not a proof either.
  const twice = await hit(restore, { ...headers, cookie: [gate, device, device].join("; ") }, "POST", "{}");
  assert.deepEqual(JSON.parse(twice.data), { detail: { code: "google_expired" } });
});

test("#2505 a signed-out navigation comes back to its page after Google", async (t) => {
  const { hit } = await fixture(t);
  const kept = (target) => "__Host-nexolab_return=" + Buffer.from(target).toString("base64url");
  const chart = "/live?workspace=explorer&range=24h";
  const page = { accept: "text/html" };

  const expired = await hit(chart, page);
  assert.equal(expired.status, 401);
  assert.match(expired.data, /Сеанс завершено/);
  assert.ok(expired.headers["set-cookie"].includes(kept(chart) + "; Max-Age=600" + attributes));

  const callback = await hit("/oauth2/callback?state=opaque", {
    cookie: "__Host-nexolab_gateway_csrf=test; " + kept(chart),
  });
  assert.equal(callback.status, 303);
  assert.equal(callback.headers.location, "/login/google?returnTo=" + encodeURIComponent(chart));
  assert.ok(callback.headers["set-cookie"].includes("__Host-nexolab_return=; Max-Age=0" + attributes));

  // Sign-in pages name the page in `returnTo`. Anything that is not a page of this site is dropped.
  const named = await hit("/login?returnTo=" + encodeURIComponent("/reports?filter=done"));
  assert.ok(
    named.headers["set-cookie"].includes(kept("/reports?filter=done") + "; Max-Age=600" + attributes),
  );
  for (const path of [
    "/",
    "/login",
    "/login?returnTo=https%3A%2F%2Felsewhere.invalid%2Flive",
    "/login?returnTo=%2F%2Felsewhere.invalid",
    "/login?returnTo=%2Fapi%2Fv1%2Fauth%2Fsession",
    "/login?returnTo=%2Flogin%2Fgoogle",
    "/login?returnTo=%2Flive&returnTo=%2Freports",
    "/login/google?returnTo=%2Foauth2%2Fstart",
  ]) {
    const result = await hit(path, page);
    const lines = result.headers["set-cookie"];
    assert.ok(lines.includes("__Host-nexolab_return=; Max-Age=0" + attributes), path);
    assert.ok(!lines.some((line) => /^__Host-nexolab_return=[^;]/.test(line)), path);
  }

  // A forged or doubled cookie cannot choose the destination.
  for (const forged of [
    kept("//elsewhere.invalid/live"),
    kept("https://elsewhere.invalid/live"),
    kept("/api/v1/auth/session"),
    kept("/login"),
    kept("/live\\..\\x"),
    "__Host-nexolab_return=%2Flive",
    kept(chart) + "; " + kept("/reports"),
  ]) {
    const result = await hit("/oauth2/callback?state=opaque", {
      cookie: "__Host-nexolab_gateway_csrf=test; " + forged,
    });
    assert.equal(result.headers.location, "/login/google", forged);
  }
});

test("gateway refuses a different signing key or ambiguous operator mapping", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "google-gate-"));
  t.onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "bindings.json");
  function write(bindings) {
    writeFileSync(
      path,
      JSON.stringify({ public_key: publicKey.export({ format: "pem", type: "spki" }), bindings }),
      { mode: 0o600 },
    );
  }
  write({ [sub]: account });
  assert.equal(readBindings(path, key).get(sub), account);
  assert.throws(() => readBindings(path, generateKeyPairSync("ed25519").privateKey));
  write({ [sub]: account, 123: account });
  assert.throws(() => readBindings(path, key));
});
