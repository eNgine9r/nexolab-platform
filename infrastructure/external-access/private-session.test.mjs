// @vitest-environment node
import assert from "node:assert/strict";
import { generateKeyPairSync, randomBytes, randomUUID, sign } from "node:crypto";
import { onTestFinished, test, vi } from "vitest";
import { prepareSupervisedOwner } from "./private-session.mjs";

const origin = "https://nexolab-edge-01.tail7f9b04.ts.net";
const proxy = "http://127.0.0.1:4180/oauth2/";
const callback = origin + "/oauth2/callback";
const start = proxy + "start?rd=%2Flogin%2Fgoogle";
const auth = proxy + "auth";
const csrf = "__Host-nexolab_gateway_csrf=" + randomBytes(32).toString("hex");
const session = "__Host-nexolab_gateway=" + randomBytes(32).toString("hex");
const flags = "; Path=/; Secure; HttpOnly; SameSite=Lax";
const expired = "Expires=Thu, 01 Jan 1970 00:00:00 GMT";
const parts = ["__Host-nexolab_gateway_0=first", "__Host-nexolab_gateway_1=second"];
const clientId = "fixture.apps.googleusercontent.com";
const allowedEmail = "owner@example.invalid";
const accountId = randomUUID(),
  organizationId = randomUUID();
const sub = "123456789123";
const { publicKey } = generateKeyPairSync("ed25519");
const issuer = generateKeyPairSync("rsa", { modulusLength: 2048 });
const kid = "test-issuer";
const jwk = { ...issuer.publicKey.export({ format: "jwk" }), use: "sig", alg: "RS256", kid };
const encode = (x) => Buffer.from(JSON.stringify(x)).toString("base64url");

function proof(iat, subject) {
  const payload = encode({
    iss: "https://accounts.google.com",
    aud: clientId,
    sub: subject,
    email: allowedEmail,
    email_verified: true,
    iat,
    exp: iat + 3600,
  });
  const data = encode({ kid, alg: "RS256" }) + "." + payload;
  return (
    "Bearer " + data + "." + sign("RSA-SHA256", Buffer.from(data), issuer.privateKey).toString("base64url")
  );
}

function fixture(fault) {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
  const logs = ["log", "error", "warn", "info", "debug"].map((method) =>
    vi.spyOn(console, method).mockImplementation(() => {}),
  );
  onTestFinished(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });
  const row = {
    id: accountId,
    subject: accountId,
    provider: "nexolab-local",
    organizationId,
    accountActive: true,
    identityActive: true,
    unlocked: true,
    organizationActive: true,
    membershipActive: true,
    administrator: true,
  };
  const options = {
    accountId,
    organizationId,
    allowedEmail,
    clientId,
    publicKey,
    readLocal: vi.fn(async () => ({ rows: [row], gatewayAbsent: true, telemetryAbsent: true })),
    confirmOwner: vi.fn(async () => true),
  };
  const state = randomBytes(32).toString("hex");
  const query = "?state=" + state + "&code=synthetic-private-authorization-code";
  const google = new URL("https://accounts.google.com/o/oauth2/auth");
  google.search = new URLSearchParams({
    state,
    response_type: "code",
    client_id: clientId,
    redirect_uri: callback,
    prompt: "select_account",
    access_type: fault === "online" ? "online" : "offline",
    scope: "openid email profile",
  }).toString();
  const calls = [];
  const host = {
    profileRevision: vi.fn(async () => {
      if (fault === "missing attestation") return null;
      if (fault === "late drift" && options.confirmOwner.mock.calls.length) return "c".repeat(64);
      return fault === "drift" && calls.length === 3 ? "b".repeat(64) : "a".repeat(64);
    }),
    openGoogle: vi.fn(async (url, signal) => {
      assert.equal(String(url), google.href);
      assert.ok(signal instanceof AbortSignal);
      if (fault === "timeout") return new Promise(() => {});
      if (fault === "host error") throw Error(session + query);
      if (fault === "wrong state") return callback + query.replace(state, "f".repeat(64));
      if (fault === "duplicate code") return callback + query + "&code=second";
      if (fault === "duplicate state") return callback + query + "&state=" + state;
      if (fault === "mixed result") return callback + query + "&error=access_denied";
      if (fault === "other origin") return "https://other.invalid/oauth2/callback" + query;
      return callback + query;
    }),
  };
  const first = Math.floor(Date.now() / 1000);
  vi.stubGlobal("fetch", async (url, init) => {
    const target = String(url);
    const headers = new Headers(init.headers);
    if (target === "https://www.googleapis.com/oauth2/v3/certs") {
      assert.ok(!headers.has("cookie") && !headers.has("authorization"));
      return Response.json({ keys: [jwk] });
    }
    calls.push([target, headers.get("cookie") || ""]);
    assert.equal(init.redirect, "manual");
    assert.ok(!headers.has("authorization"));
    const response = new Headers();
    if (target === start) {
      response.set("location", fault === "provider redirect" ? "https://other.invalid/" : google.href);
      if (fault !== "missing csrf") response.append("set-cookie", csrf + flags);
      return new Response(null, { status: 302, headers: response });
    }
    if (target === proxy + "callback" + query) {
      response.set("location", fault === "callback redirect" ? "https://other.invalid/" : "/login/google");
      if (["split", "repacked", "missing part"].includes(fault)) {
        const clear = fault === "split" ? expired : "Max-Age=0";
        response.append("set-cookie", "__Host-nexolab_gateway_csrf=" + flags + "; " + clear);
        response.append("set-cookie", parts[0] + flags);
        response.append(
          "set-cookie",
          (fault === "missing part" ? parts[1].replace("_1=", "_2=") : parts[1]) + flags,
        );
      } else if (fault === "expired") {
        response.append("set-cookie", session + flags + "; " + expired);
      } else if (fault !== "missing cookie") {
        response.append("set-cookie", "__Host-nexolab_gateway_csrf=" + flags + "; Max-Age=0");
        response.append("set-cookie", session + (fault === "unsafe" ? "" : flags));
      }
      if (fault === "duplicate cookie") response.append("set-cookie", session + "other" + flags);
      return new Response(null, { status: 302, headers: response });
    }
    assert.equal(target, auth);
    const renewed = calls.length === 4;
    if (renewed && fault === "repacked") {
      response.append("set-cookie", parts[0] + "sec" + flags);
      response.append("set-cookie", parts[1].replace("second", "ond") + flags);
    } else if (renewed && fault !== "no rotation") {
      const rotated = fault === "unchanged" ? session : session + "new";
      response.append("set-cookie", rotated + flags + (fault === "domain" ? "; Domain=invalid" : ""));
    }
    const iat = fault === "same iat" ? first : Math.floor(Date.now() / 1000);
    const bearer = proof(iat, renewed && fault === "other user" ? "9876543210" : sub);
    response.set("authorization", fault === "bad signature" ? bearer + "AA" : bearer);
    return new Response(null, { status: fault === "auth redirect" ? 302 : 202, headers: response });
  });
  const attempt = prepareSupervisedOwner(options, host);
  return { attempt, calls, host, options, logs, query };
}

test("one supervised login and the same private cookie after refresh produce an owner proposal", async () => {
  const { attempt, calls, host, options, logs, query } = fixture();
  await vi.advanceTimersByTimeAsync(900999);
  assert.deepEqual(calls, [
    [start, ""],
    [proxy + "callback" + query, csrf],
    [auth, session],
  ]);
  assert.equal(options.confirmOwner.mock.calls.length, 0);
  await vi.advanceTimersByTimeAsync(1);
  const proposal = await attempt;
  assert.deepEqual(proposal.bindings, { [sub]: accountId });
  assert.deepEqual(Object.keys(proposal).sort(), ["bindings", "public_key"]);
  assert.equal(calls.length, 4);
  assert.deepEqual(calls[3], [auth, session]);
  assert.equal(host.openGoogle.mock.calls.length, 1);
  assert.ok(host.profileRevision.mock.calls.length >= 4);
  assert.equal(options.confirmOwner.mock.calls.length, 1);
  assert.ok(logs.every((log) => !log.mock.calls.length));
});

test("a split session survives CSRF clearance and is presented intact for both reads", async () => {
  const { attempt, calls } = fixture("split");
  const [proposal] = await Promise.all([attempt, vi.advanceTimersByTimeAsync(901000)]);
  assert.deepEqual(proposal.bindings, { [sub]: accountId });
  assert.deepEqual(calls.slice(2), Array(2).fill([auth, parts.join("; ")]));
});

test("a stalled supervised browser is cancelled without redeeming a callback", async () => {
  const { attempt, calls, host } = fixture("timeout");
  const denial = assert.rejects(attempt, { message: "private_session_refused" });
  await vi.advanceTimersByTimeAsync(299999);
  const signal = host.openGoogle.mock.calls[0][1];
  assert.equal(signal.aborted, false);
  await vi.advanceTimersByTimeAsync(1);
  await denial;
  assert.equal(signal.aborted, true);
  assert.equal(calls.length, 1);
});

test.each([
  ["missing attestation", 0],
  ["provider redirect", 1],
  ["online", 1],
  ["missing csrf", 1],
  ["host error", 1],
  ["wrong state", 1],
  ["other origin", 1],
  ["duplicate code", 1],
  ["duplicate state", 1],
  ["mixed result", 1],
  ["callback redirect", 2],
  ["missing cookie", 2],
  ["missing part", 2],
  ["expired", 2],
  ["duplicate cookie", 2],
  ["unsafe", 2],
  ["auth redirect", 3],
  ["bad signature", 3],
  ["drift", 3],
  ["no rotation", 4],
  ["unchanged", 4],
  ["repacked", 4],
  ["late drift", 4],
  ["domain", 4],
  ["same iat", 4],
  ["other user", 4],
])("refuses %s without retries or private output", async (fault, count) => {
  const { attempt, calls, options, host, logs } = fixture(fault);
  const denial = assert.rejects(attempt, (error) => {
    assert.equal(error.message, "private_session_refused");
    assert.equal(error.cause, undefined);
    return true;
  });
  await Promise.all([denial, vi.advanceTimersByTimeAsync(901000)]);
  assert.equal(calls.length, count);
  assert.ok(host.openGoogle.mock.calls.length <= 1);
  assert.equal(options.confirmOwner.mock.calls.length, fault === "late drift" ? 1 : 0);
  assert.ok(logs.every((log) => !log.mock.calls.length));
});
