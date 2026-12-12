// @vitest-environment node
import assert from "node:assert/strict";
import { generateKeyPairSync, randomUUID, sign } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, vi } from "vitest";
import { readBindings } from "./google-gateway.mjs";
import { prepareOwnerBinding } from "./owner-enrollment.mjs";

const issuer = generateKeyPairSync("rsa", { modulusLength: 2048 });
const kid = "test-only";
const jwk = { ...issuer.publicKey.export({ format: "jwk" }), alg: "RS256", use: "sig", kid };
const key = generateKeyPairSync("ed25519");
const accountId = randomUUID(),
  organizationId = randomUUID();
const clientId = "example-only",
  allowedEmail = "owner@example.invalid",
  sub = "12345678090";
const denied = { message: "owner_enrollment_refused" };
const encode = (x) => Buffer.from(JSON.stringify(x)).toString("base64url");

function signedReply(overrides = {}) {
  const iat = Math.floor(Date.now() / 1000);
  const data =
    encode({ kid, alg: "RS256" }) +
    "." +
    encode({
      iss: "https://accounts.google.com",
      aud: clientId,
      email: allowedEmail,
      email_verified: true,
      sub,
      iat,
      exp: iat + 3600,
      ...overrides,
    });
  const token = data + "." + sign("RSA-SHA256", Buffer.from(data), issuer.privateKey).toString("base64url");
  return new Response(null, { status: 202, headers: { authorization: "Bearer " + token } });
}

function fixture(t) {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.stubGlobal("fetch", async (url) => {
    assert.equal(url, "https://www.googleapis.com/oauth2/v3/certs");
    return Response.json({ keys: [jwk] });
  });
  t.onTestFinished(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });
  const row = {
    id: accountId,
    subject: accountId,
    provider: "nexolab-local",
    organizationId,
    accountActive: true,
    identityActive: true,
    organizationActive: true,
    membershipActive: true,
    unlocked: true,
    administrator: true,
  };
  const snapshot = { gatewayAbsent: true, telemetryAbsent: true, rows: [row] };
  const config = {
    accountId,
    organizationId,
    allowedEmail,
    clientId,
    publicKey: key.publicKey,
    readLocal: vi.fn(async () => snapshot),
    privateAuth: vi.fn(async (phase) => {
      if (phase === "renewed") vi.advanceTimersByTime(900000);
      return signedReply();
    }),
    confirmOwner: vi.fn(async () => true),
  };
  return { config, row, snapshot };
}

test("a fresh owner and a renewal produce only one proposed gateway-compatible association", async (t) => {
  const { config } = fixture(t);
  const result = await prepareOwnerBinding(config);
  assert.deepEqual(result.bindings, { [sub]: accountId });
  assert.ok(Object.isFrozen(result.bindings));
  assert.deepEqual(config.privateAuth.mock.calls, [["fresh"], ["renewed"]]);
  assert.deepEqual(config.readLocal.mock.calls, [
    [accountId, organizationId],
    [accountId, organizationId],
  ]);
  assert.equal(config.confirmOwner.mock.calls.length, 1);
  const folder = mkdtempSync(join(tmpdir(), "owner-trial-"));
  t.onTestFinished(() => rmSync(folder, { recursive: true, force: true }));
  const path = join(folder, "test-only.json");
  writeFileSync(path, JSON.stringify(result), { flag: "wx", mode: 0o600 });
  assert.deepEqual(readBindings(path, key.privateKey), new Map([[sub, accountId]]));
  assert.deepEqual(Object.keys(result), ["public_key", "bindings"]);
});

test("a role cannot select an identity and missing, locked, or changed accounts are denied", async (t) => {
  const { config, row, snapshot } = fixture(t);
  for (const change of [
    { id: randomUUID() },
    { subject: randomUUID() },
    { provider: "other" },
    { organizationId: randomUUID() },
    { accountActive: false },
    { identityActive: false },
    { organizationActive: false },
    { membershipActive: false },
    { unlocked: false },
    { administrator: false },
  ]) {
    await assert.rejects(
      prepareOwnerBinding({
        ...config,
        readLocal: async () => ({ ...snapshot, rows: [{ ...row, ...change }] }),
      }),
      denied,
    );
  }
  for (const change of [
    { rows: [] },
    { rows: [row, row] },
    { gatewayAbsent: false },
    { telemetryAbsent: false },
    { gatewayAbsent: undefined },
  ]) {
    await assert.rejects(
      prepareOwnerBinding({ ...config, readLocal: async () => ({ ...snapshot, ...change }) }),
      denied,
    );
  }
  for (const change of [
    { accountId: "administrator" },
    { accountId: allowedEmail },
    { publicKey: key.privateKey },
    { publicKey: issuer.publicKey },
  ]) {
    await assert.rejects(prepareOwnerBinding({ ...config, ...change }), denied);
  }
  assert.equal(config.privateAuth.mock.calls.length, 0);
  for (const change of [
    { rows: [] },
    { rows: [{ ...row, unlocked: false }] },
    { telemetryAbsent: false },
    { gatewayAbsent: false },
  ]) {
    config.readLocal.mockResolvedValueOnce(snapshot).mockResolvedValueOnce({ ...snapshot, ...change });
    await assert.rejects(prepareOwnerBinding(config), denied);
  }
});

test("refuse wrong Google identity, stale login, same proof twice and failures without disclosing details", async (t) => {
  const { config } = fixture(t);
  for (const overrides of [
    { email: "other@example.invalid" },
    { email_verified: false },
    { aud: "unapproved" },
    { iat: Math.floor(Date.now() / 1000) - 1 },
  ]) {
    const privateAuth = vi.fn(async () => signedReply(overrides));
    await assert.rejects(prepareOwnerBinding({ ...config, privateAuth }), denied);
    assert.deepEqual(privateAuth.mock.calls, [["fresh"]]);
  }
  await assert.rejects(prepareOwnerBinding(null), denied);
  await assert.rejects(
    prepareOwnerBinding({
      get allowedEmail() {
        throw Error(allowedEmail);
      },
    }),
    denied,
  );
  const repeated = signedReply();
  for (const privateAuth of [
    async () => repeated,
    async () => new Response(null, { status: 401 }),
    async () => new Response(null, { status: 202 }),
    async () => new Response(null, { status: 202, headers: { authorization: "Bearer invalid" } }),
    async () => {
      throw Error(allowedEmail);
    },
    async (phase) => {
      vi.advanceTimersByTime(10000);
      return signedReply(phase === "renewed" ? { sub: "998877" } : {});
    },
    async (phase) => {
      vi.advanceTimersByTime(12000);
      return signedReply(phase === "renewed" ? { email: "other@example.invalid" } : {});
    },
  ])
    await assert.rejects(prepareOwnerBinding({ ...config, privateAuth }), denied);
  assert.equal(config.confirmOwner.mock.calls.length, 0);
  for (const confirmOwner of [
    async () => false,
    async () => "true",
    async () => {
      vi.advanceTimersByTime(3600000);
      return true;
    },
  ]) {
    await assert.rejects(prepareOwnerBinding({ ...config, confirmOwner }), denied);
  }
});
