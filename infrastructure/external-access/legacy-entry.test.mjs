// @vitest-environment node
import { strict as assert } from "node:assert";
import { createServer } from "node:http";
import { test } from "vitest";
import { entries } from "./entry.mjs";
import { handleEntry } from "./legacy-entry.mjs";

async function fixture(t, access = "deny") {
  let host;
  const server = createServer((req, res) => {
    if (!handleEntry(req, res, host, access)) res.writeHead(418).end();
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.onTestFinished(() => server.close());
  host = "127.0.0.1:" + server.address().port;
  return (path, method = "GET", headers = {}) =>
    fetch("http://" + host + path, {
      method,
      redirect: "manual",
      headers: { origin: "https://" + host, ...headers },
    });
}

test("a denied root serves only the standalone page and never reflects query input", async (t) => {
  const get = await fixture(t);
  const page = await get("/?rd=https://untrusted.invalid");
  assert.equal(page.status, 200);
  assert.equal(page.headers.get("content-type"), "text/html; charset=utf-8");
  assert.match(page.headers.get("cache-control"), /no-store/);
  assert.equal(page.headers.get("referrer-policy"), "same-origin");
  assert.match(
    page.headers.get("content-security-policy"),
    /default-src 'none'.*frame-ancestors 'none'.*form-action 'self' https:\/\/accounts.google.com$/,
  );
  assert.equal(page.headers.has("set-cookie"), false);
  assert.equal(page.headers.has("location"), false);
  assert.equal(await page.text(), entries.start);
  assert.ok(entries.start.includes('<form action="/auth/google/start" method="post">'));
  const head = await get("/", "HEAD");
  assert.equal(head.status, 200);
  assert.equal(await head.text(), "");
});

test("start only redirects a same-origin POST to the fixed existing Google flow", async (t) => {
  const get = await fixture(t);
  const path = "/auth/google/start";
  const ok = await get(path, "POST", { "sec-fetch-site": "same-origin" });
  assert.equal(ok.status, 303);
  assert.equal(ok.headers.get("location"), "/oauth2/start?rd=%2F");
  assert.equal((await get(path)).status, 405);
  assert.equal((await get(path + "?rd=/other", "POST")).status, 403);
  for (const headers of [
    { origin: "" },
    { origin: "null" },
    { origin: "https://wrong.invalid" },
    { "sec-fetch-site": "cross-site" },
  ]) {
    const blocked = await get(path, "POST", headers);
    assert.equal(blocked.status, 403);
    assert.equal(blocked.headers.has("location"), false);
  }
  const active = await fixture(t, "allow");
  assert.equal((await active(path, "POST")).headers.get("location"), "/");
});

test("existing session, failure, API, socket, assets and callback paths remain with the original gate", async (t) => {
  for (const state of ["deny", "allow", "error", undefined]) {
    const request = await fixture(t, state ?? "unknown");
    for (const path of [
      "/api/v1/auth/session",
      "/login",
      "/oauth2/callback",
      "/oauth2/auth",
      "/_next/main.js",
      "/ws",
      "/auth/google/start/",
    ]) {
      assert.equal((await request(path)).status, 418);
    }
    assert.equal((await request("/", "POST")).status, 418);
    if (state !== "deny") assert.equal((await request("/")).status, 418);
    if (state !== "allow" && state !== "deny")
      assert.equal((await request("/auth/google/start", "POST")).status, 418);
  }
  assert.equal(
    handleEntry({ headers: { host: "other.invalid" }, url: "/", method: "GET" }, null, "lab.invalid", "deny"),
    false,
  );
});
