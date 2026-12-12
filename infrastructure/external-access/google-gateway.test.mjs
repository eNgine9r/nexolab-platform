// @vitest-environment node
import { test } from "vitest";
import { strict as assert } from "node:assert";
import { generateKeyPairSync, verify, randomUUID } from "node:crypto";
import { createServer, request } from "node:http";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createGateway, readBindings } from "./google-gateway.mjs";

const origin = "https://lab.invalid";
const host = new URL(origin).host;
const account = randomUUID();
const clientId = "oidc-client";
const { publicKey, privateKey: key } = generateKeyPairSync("ed25519");
const sub = "125890";
const cookie = "__Host-nexolab_gateway=testing";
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
async function fixture(t, overrides = {}) {
  const upstream = [];
  const proxy = [];
  const port = await listen(
    t,
    createServer((req, res) => {
      upstream.push({ path: req.url, headers: req.headers });
      res
        .writeHead(req.url === "/api/v1/auth/session" ? 401 : 200, {
          "set-cookie": "private=never",
          authorization: "Bearer internal",
        })
        .end("upstream");
    }),
  );
  const target = "http://127.0.0.1:" + port;
  const gateway = createGateway({
    clientId,
    key,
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
          headers: { "set-cookie": cookie + attributes, location: "/login/google" },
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
  return { upstream, proxy, hit };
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
  assert.deepEqual(callback.headers["set-cookie"], [cookie + attributes]);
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
    assert.equal(proxy.at(-1).headers.cookie, cookie);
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
