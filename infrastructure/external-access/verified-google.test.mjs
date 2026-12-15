// @vitest-environment node
import assert from "node:assert/strict";
import { generateKeyPairSync, sign, verify } from "node:crypto";
import { test, vi } from "vitest";
import { createGoogleVerifier, signAssertion } from "./verified-google.mjs";

const clientId = "123-fixture.apps.googleusercontent.com";
const sub = "012345678901234567890";
const kid = "fake-google-key";
const rsa = generateKeyPairSync("rsa", { modulusLength: 2048 });
const jwk = { ...rsa.publicKey.export({ format: "jwk" }), kid, use: "sig", alg: "RS256" };
const invalid = { code: "google_invalid", message: "google_invalid" };
const unavailable = { code: "google_unavailable", message: "google_unavailable" };

function encode(value) {
  return Buffer.from(JSON.stringify(value)).toString("base64url");
}

function fixture(overrides = {}, header = {}) {
  const now = Math.floor(Date.now() / 1000);
  const data =
    encode({ typ: "JWT", alg: "RS256", kid, ...header }) +
    "." +
    encode({
      iss: "https://accounts.google.com",
      aud: clientId,
      azp: clientId,
      sub,
      email: "test@example.invalid",
      email_verified: true,
      iat: now,
      exp: now + 3600,
      ...overrides,
    });
  return data + "." + sign("RSA-SHA256", Buffer.from(data), rsa.privateKey).toString("base64url");
}

function response(keys = [jwk], cache = "public, max-age=3600", age = 0) {
  return Response.json({ keys }, { headers: { "cache-control": cache, age: String(age) } });
}

function verifier(fetchKeys) {
  return createGoogleVerifier({ clientId, fetchKeys });
}

test("only a verified stable Google subject reaches the caller and the key request is fixed", async () => {
  let calls = 0;
  const check = verifier(async (url, options) => {
    ++calls;
    assert.equal(url, "https://www.googleapis.com/oauth2/v3/certs");
    assert.equal(options.redirect, "error");
    assert.equal(options.credentials, "omit");
    assert.ok(options.signal instanceof AbortSignal);
    assert.equal(options.headers, undefined);
    return response();
  });
  const result = await Promise.all([
    check(fixture()),
    check(fixture({ iss: "accounts.google.com", azp: undefined }, { typ: undefined })),
  ]);
  assert.deepEqual(result, [sub, sub]);
  assert.equal(calls, 1);
  assert.equal(await check(fixture({ email: "changed@example.invalid" })), sub);
  assert.equal(calls, 1);
});

test("malformed tokens, headers and claims are rejected without key requests or leaked details", async () => {
  let calls = 0;
  const check = verifier(async () => {
    calls++;
    return response();
  });
  const now = Math.floor(Date.now() / 1000);
  const valid = fixture();
  for (const token of [
    null,
    3,
    "",
    "a.b.c",
    "Bearer " + valid,
    valid + ".",
    valid + "=",
    valid + " ".repeat(16385),
    encode("not an object") + ".e30.YQ",
    "_w.e30.YQ",
    "e30.e30.",
    ...[
      { alg: "none" },
      { alg: "HS256" },
      { typ: "at+jwt" },
      { kid: undefined },
      { kid: 19 },
      { kid: "x".repeat(129) },
      { kid: "../bad" },
      { kid: "" },
      { jku: "https://example.invalid/keys" },
      { crit: ["id"] },
      { jwk },
    ].map((header) => fixture({}, header)),
    ...[
      { iss: "https://accounts.google.com/" },
      { iss: "https://example.invalid" },
      { iss: undefined },
      { aud: "other" },
      { aud: [clientId] },
      { azp: "other" },
      { azp: null },
      { sub: 123 },
      { sub: "" },
      { sub: "user@example.invalid" },
      { sub: "0".repeat(256) },
      { email: "" },
      { email: undefined },
      { email_verified: false },
      { email_verified: "true" },
      { email_verified: undefined },
      { iat: now + 90 },
      { iat: undefined },
      { exp: now },
      { exp: now + 4000 },
      { exp: "never" },
      { exp: now + 10, iat: now + 11 },
      { nbf: now + 60 },
      { nbf: null },
    ].map((claims) => fixture(claims)),
  ])
    await assert.rejects(check(token), invalid);
  assert.equal(calls, 0);
  for (const bad of ["", " ", null, ["a"], "x".repeat(257)]) {
    assert.throws(() => createGoogleVerifier({ clientId: bad }), invalid);
  }
});

test("a modified signature, changed subject and unknown kid never authorize a caller", async () => {
  let calls = 0;
  const check = verifier(async () => {
    calls++;
    return response();
  });
  const [header, payload, signature] = fixture().split(".");
  const other = fixture({ sub: "12345" }).split(".")[1];
  await assert.rejects(check([header, other, signature].join(".")), invalid);
  await assert.rejects(check([header, payload, "d3Jvbmc"].join(".")), invalid);
  for (let i = 0; i < 10; i++) await assert.rejects(check(fixture({}, { kid: "new" + i })), invalid);
  assert.equal(calls, 1);
});

test("reject malformed, ambiguous, duplicate and oversized key sets", async () => {
  const valid = fixture();
  for (const keys of [
    {},
    [],
    [null],
    [jwk, jwk],
    [jwk, { ...jwk, n: "" }],
    Array.from({ length: 17 }, (_, i) => ({ ...jwk, kid: i ? "kid" + i : kid })),
    ...[
      { kid: "bad key" },
      { kty: "EC" },
      { use: "enc" },
      { alg: "RS512" },
      { n: "?" },
      { n: Buffer.alloc(128, 1).toString("base64url") },
      { n: Buffer.alloc(256, 1).toString("base64url") },
      { e: "Aw" },
    ].map((bad) => [{ ...jwk, ...bad }]),
  ])
    await assert.rejects(verifier(async () => response(keys))(valid), unavailable);
  for (const fetchKeys of [
    async () => {
      throw new Error("do not reveal test@example.invalid");
    },
    async () => new Response("invalid-json"),
    async () => new Response("{}", { status: 503 }),
    async () => new Response("{}", { status: 302 }),
    async () => new Response(JSON.stringify({ keys: [jwk] }), { headers: { "content-length": "65537" } }),
    async () => new Response(" ".repeat(65536) + JSON.stringify({ keys: [jwk] })),
  ])
    await assert.rejects(verifier(fetchKeys)(valid), unavailable);
});

test("cache respects age, expiry and no-store and never falls back to stale keys", async (t) => {
  vi.useFakeTimers({ toFake: ["Date"] });
  t.onTestFinished(() => vi.useRealTimers());
  let calls = 0;
  const check = verifier(async () => {
    ++calls;
    if (calls === 1) return response([jwk], "public,max-age=100", 90);
    if (calls === 2) throw new Error("offline");
    return response([jwk], "max-age=100,no-store");
  });
  assert.equal(await check(fixture()), sub);
  vi.advanceTimersByTime(9000);
  assert.equal(await check(fixture()), sub);
  assert.equal(calls, 1);
  vi.advanceTimersByTime(1000);
  await assert.rejects(check(fixture()), unavailable);
  assert.equal(await check(fixture()), sub);
  assert.equal(await check(fixture()), sub);
  assert.equal(calls, 4);
});

test("key rotation refresh is coalesced and token validity is rechecked after awaiting keys", async (t) => {
  vi.useFakeTimers({ toFake: ["Date"] });
  t.onTestFinished(() => vi.useRealTimers());
  let calls = 0;
  const check = verifier(async () => {
    ++calls;
    return response([calls === 1 ? jwk : { ...jwk, kid: "rotated" }]);
  });
  await check(fixture());
  vi.advanceTimersByTime(30_000);
  const token = fixture({}, { kid: "rotated" });
  assert.deepEqual(await Promise.all([check(token), check(token)]), [sub, sub]);
  await assert.rejects(check(fixture()), invalid);
  assert.equal(calls, 2);
  const delayed = verifier(async () => {
    vi.advanceTimersByTime(2000);
    return response();
  });
  await assert.rejects(delayed(fixture({ exp: Math.floor(Date.now() / 1000) + 1 })), invalid);
});

test("the local Ed25519 assertion is single-purpose, short-lived and contains no email or ID token", () => {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const ids = new Set();
  for (const aud of [
    "urn:nexolab:google-session",
    "urn:nexolab:google-refresh",
    "urn:nexolab:google-socket",
    "urn:nexolab:google-device",
  ]) {
    const start = Math.floor(Date.now() / 1000);
    const [header, payload, signature] = signAssertion(privateKey, sub, aud).split(".");
    assert.ok(
      verify(null, Buffer.from(header + "." + payload), publicKey, Buffer.from(signature, "base64url")),
    );
    assert.deepEqual(JSON.parse(Buffer.from(header, "base64url")), { alg: "EdDSA", typ: "JWT" });
    const claims = JSON.parse(Buffer.from(payload, "base64url"));
    const { jti, iat } = claims;
    assert.ok(iat >= start && iat <= Math.floor(Date.now() / 1000));
    assert.match(jti, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    ids.add(jti);
    assert.deepEqual(claims, { iss: "urn:nexolab:google-gateway", aud, sub, jti, iat, exp: iat + 30 });
    assert.throws(() => signAssertion(publicKey, sub, aud), invalid);
    assert.throws(() => signAssertion(rsa.privateKey, sub, aud), invalid);
    assert.throws(() => signAssertion(privateKey, "invalid", aud), invalid);
  }
  assert.equal(ids.size, 4);
  assert.throws(() => signAssertion(privateKey, sub, "other"), invalid);
});
