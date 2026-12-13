// @vitest-environment node
import assert from "node:assert/strict";
import { generateKeyPairSync, randomUUID } from "node:crypto";
import { test, vi } from "vitest";
import { prepareOwnerBinding } from "./owner-enrollment.mjs";
import { prepareColleagueBinding } from "./team-enrollment.mjs";
import { syntheticTeam, rehearse } from "./team-rehearsal.mjs";

const denied = { message: "team_enrollment_refused" };
async function fixture(t) {
  const { people, proof, keys, select } = syntheticTeam();
  const [owner, next, other] = people;
  vi.stubGlobal("fetch", keys);
  t.onTestFinished(() => vi.unstubAllGlobals());
  const initial = await prepareOwnerBinding(select(owner));
  const raw = JSON.stringify(initial);
  const options = select(next, raw);
  return { owner, next, other, proof, initial, raw, options, select };
}

test("append five colleagues without overwriting the owner or changing the key", async () => {
  assert.equal(await rehearse(), 6);
});

test("reject ambiguous lists, identity collisions and noncanonical trust before contacting the provider", async (t) => {
  const { owner, next, other, initial, raw, options, select } = await fixture(t);
  const privateAuth = vi.fn(options.privateAuth);
  const refuse = (change) =>
    assert.rejects(prepareColleagueBinding({ ...options, ...change, privateAuth }), denied);
  for (const change of [
    { ownerAccountId: other.id },
    { ownerSubject: other.sub },
    { accountId: owner.id },
    { ownerEmail: next.email },
    { allowedEmail: "not-approved@example.invalid" },
    { publicKey: generateKeyPairSync("ed25519").publicKey },
    { approvedEmails: [owner.email, next.email, next.email] },
    { approvedEmails: [owner.email, next.email, "*@example.invalid"] },
    { approvedEmails: [owner.email, next.email, " " + other.email] },
    {
      approvedEmails: [
        ...options.approvedEmails,
        ...Array.from({ length: 95 }, (_, i) => "too" + i + "@example.invalid"),
      ],
    },
  ])
    await refuse(change);
  for (const trust of [
    undefined,
    null,
    "",
    raw + " ",
    "x".repeat(65537),
    raw.replace('"bindings":', '"bindings":{},' + '"bindings":'),
    JSON.stringify({ ...initial, other: 1 }),
    ...[
      {},
      { [owner.sub]: other.id },
      { [other.sub]: owner.id },
      { ...initial.bindings, [other.sub]: owner.id },
      { ...initial.bindings, [other.sub]: next.id },
      { ...initial.bindings, broken: other.id },
      { ...initial.bindings, [other.sub]: "invalid" },
    ].map((bindings) => JSON.stringify({ ...initial, bindings })),
  ])
    await refuse(select(next, trust));
  assert.equal(privateAuth.mock.calls.length, 0);
});

test("refuse split views, missing roles, changed accounts and concurrent edits even after confirmation", async (t) => {
  const { owner, next, other, options, initial, select } = await fixture(t);
  const second = JSON.stringify({ ...initial, bindings: { ...initial.bindings, [other.sub]: other.id } });
  for (const change of [
    { id: owner.id, patch: { administrator: false } },
    { id: owner.id, patch: { unlocked: false } },
    { id: next.id, patch: { administrator: true } },
    { id: next.id, patch: { hasRoles: false } },
    { id: next.id, patch: { membershipActive: false } },
    { id: next.id, patch: { organizationId: randomUUID() } },
    { id: next.id, patch: { identityActive: false } },
    { id: next.id, patch: { subject: other.id } },
    { id: next.id, patch: { accountActive: false } },
    { id: next.id, patch: { unlocked: false } },
    { id: next.id, patch: { anyAdministrator: true } },
    { split: true },
    { roster: true },
    { id: next.id, missing: true },
    { changed: true },
  ]) {
    let confirmed = false;
    const queryPair = async (...args) => {
      const rows = await options.queryPair(...args);
      if (confirmed && change.missing) return rows.slice(0, 1);
      if (confirmed && change.patch)
        Object.assign(
          rows.find((row) => row.id === change.id),
          change.patch,
        );
      return rows;
    };
    const readViews = async () => {
      if (confirmed && change.changed) return select(next, second).readViews();
      const snapshot = await options.readViews();
      if (confirmed && change.split) snapshot.gatewayTrust = second;
      if (confirmed && change.roster) snapshot.activeEmails.pop();
      return snapshot;
    };
    await assert.rejects(
      prepareColleagueBinding({
        ...options,
        queryPair,
        readViews,
        confirmOwner: async () => (confirmed = true),
      }),
      denied,
    );
    assert.equal(confirmed, true);
  }
});

test("require fresh signed continuity and independent approval, suppress adapter errors", async (t) => {
  const { options, owner, next, other, proof } = await fixture(t);
  for (const change of [
    { privateAuth: async (phase) => proof({ ...next, sub: owner.sub }, phase) },
    { privateAuth: async (phase) => proof(phase === "fresh" ? next : { ...next, sub: other.sub }, phase) },
    {
      privateAuth: async (phase) => proof(phase === "fresh" ? next : { ...next, email: other.email }, phase),
    },
    { privateAuth: async () => new Response(null, { status: 401 }) },
    {
      queryPair: async () => {
        throw Error("confidential adapter detail");
      },
    },
    { confirmOwner: async () => false },
    {
      confirmOwner: async () => {
        options.approvedEmails.pop();
        return true;
      },
    },
  ])
    await assert.rejects(prepareColleagueBinding({ ...options, ...change }), denied);
});
