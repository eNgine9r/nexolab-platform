// Standalone, synthetic operator check. Run in its own Node process, never in a gateway.
import assert from "node:assert/strict";
import { generateKeyPairSync, randomUUID, sign } from "node:crypto";
import { pathToFileURL } from "node:url";
import { prepareOwnerBinding } from "./owner-enrollment.mjs";
import { prepareColleagueBinding } from "./team-enrollment.mjs";

const clientId = "rehearsal.invalid";
const encode = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
const refused = { message: "team_enrollment_refused" };

export function syntheticTeam() {
  const issuer = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const kid = "fixture";
  const jwk = { ...issuer.publicKey.export({ format: "jwk" }), alg: "RS256", use: "sig", kid };
  const { publicKey } = generateKeyPairSync("ed25519");
  const organizationId = randomUUID();
  const people = Array.from({ length: 6 }, (_, i) => ({
    sub: String(1000000 + i),
    email: "person" + i + "@example.invalid",
    id: randomUUID(),
  }));
  const [owner] = people;
  const approvedEmails = people.map((p) => p.email);
  const keys = async (url) => {
    assert.equal(url, "https://www.googleapis.com/oauth2/v3/certs");
    return Response.json({ keys: [jwk] });
  };

  function proof(person, phase) {
    const iat = Math.floor(Date.now() / 1000) + (phase === "renewed" ? 1 : 0);
    const claims = {
      iss: "https://accounts.google.com",
      aud: clientId,
      email: person.email,
      sub: person.sub,
      email_verified: true,
      iat,
      exp: iat + 3600,
    };
    const data = encode({ alg: "RS256", kid }) + "." + encode(claims);
    const token = data + "." + sign("RSA-SHA256", Buffer.from(data), issuer.privateKey).toString("base64url");
    return new Response(null, { status: 202, headers: { authorization: "Bearer " + token } });
  }

  function select(person, trust) {
    return {
      clientId,
      organizationId,
      publicKey,
      accountId: person.id,
      allowedEmail: person.email,
      ownerAccountId: owner.id,
      ownerSubject: owner.sub,
      ownerEmail: owner.email,
      approvedEmails: [...approvedEmails],
      confirmOwner: async () => true,
      privateAuth: async (phase) => proof(person, phase),
      readViews: async () => ({
        gatewayTrust: trust,
        telemetryTrust: trust,
        activeEmails: [...approvedEmails],
      }),
      async queryPair(sql, [ownerId, colleagueId, org]) {
        assert.match(sql, /a.id IN \(\$1,\$2\)/);
        return [ownerId, colleagueId].map((id) => rowFor(id, org));
      },
      readLocal: async (id, org) => ({
        rows: [rowFor(id, org)],
        gatewayAbsent: trust === undefined,
        telemetryAbsent: trust === undefined,
      }),
    };
    function rowFor(id, org) {
      assert.ok(people.some((p) => p.id === id) && org === organizationId);
      const row = {
        id,
        subject: id,
        provider: "nexolab-local",
        organizationId,
        accountActive: true,
        identityActive: true,
        unlocked: true,
        membershipActive: true,
        organizationActive: true,
        administrator: id === owner.id,
        hasRoles: true,
        anyAdministrator: id === owner.id,
      };
      return row;
    }
  }
  return { people, select, keys, proof };
}

export async function rehearse() {
  const { people, select, keys, proof } = syntheticTeam();
  const [owner, ...colleagues] = people;
  const original = globalThis.fetch;
  try {
    globalThis.fetch = keys;
    let candidate = await prepareOwnerBinding(select(owner));
    const expected = { [owner.sub]: owner.id };
    const pem = candidate.public_key;
    for (const person of colleagues) {
      const options = select(person, JSON.stringify(candidate));
      await assert.rejects(
        prepareColleagueBinding({ ...options, privateAuth: async (phase) => proof(owner, phase) }),
        refused,
      );
      const previous = candidate.bindings;
      candidate = await prepareColleagueBinding(options);
      assert.deepEqual(previous, expected);
      expected[person.sub] = person.id;
      assert.deepEqual(candidate, { public_key: pem, bindings: expected });
      assert.ok(Object.isFrozen(candidate) && Object.isFrozen(candidate.bindings));
      await assert.rejects(prepareColleagueBinding(select(person, JSON.stringify(candidate))), refused);
    }
    return Object.keys(candidate.bindings).length;
  } finally {
    globalThis.fetch = original;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    assert.equal(process.argv.length, 2);
    assert.equal(await rehearse(), 6);
    console.log("PASS synthetic team of six, isolation and duplicate refusal. No site enrollment.");
  } catch {
    console.error("FAIL synthetic team rehearsal");
    process.exitCode = 1;
  }
}
