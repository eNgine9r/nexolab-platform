// Run only inside the protected operator process. No HTTP route, writes or role changes.
import { KeyObject } from "node:crypto";
import { checkSelectedAccount, observePair } from "./owner-enrollment.mjs";

const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const subject = /^[0-9]{1,255}$/;
const named = /^[a-z0-9_.+%-]+@[a-z0-9.-]+\.[a-z]{2,}$/;

// One statement for a consistent database snapshot. The external session may
// access multiple organizations, so check the candidate's other memberships too.
const pairQuery = `
 SELECT a.id, i.subject, i.provider, o.id AS "organizationId",
        a.is_active AS "accountActive", i.is_active AS "identityActive",
        (a.locked_until IS NULL OR a.locked_until <= CURRENT_TIMESTAMP) AS unlocked,
        m.is_active AS "membershipActive", o.is_active AS "organizationActive",
        EXISTS (SELECT 1 FROM security_membership_roles r
                WHERE r.membership_id=m.id) AS "hasRoles",
        EXISTS (SELECT 1 FROM security_membership_roles r
                WHERE r.membership_id=m.id AND r.role='administrator') AS administrator,
        EXISTS (SELECT 1 FROM security_organization_memberships a2
                JOIN security_membership_roles r ON r.membership_id=a2.id
                WHERE a2.identity_id=i.id AND a2.is_active AND r.role='administrator')
                AS "anyAdministrator"
   FROM security_local_accounts a
   JOIN security_identities i ON i.id=a.identity_id
   JOIN security_organization_memberships m ON m.identity_id=i.id
   JOIN security_organizations o ON o.id=m.organization_id
  WHERE a.id IN ($1,$2) AND o.id=$3`;

function insist(ok) {
  if (!ok) throw Error("team_enrollment_refused");
}

function roster(emails) {
  insist(Array.isArray(emails) && emails.length >= 2 && emails.length <= 100);
  for (const email of emails) {
    insist(typeof email === "string" && email.length <= 254 && named.test(email));
  }
  insist(new Set(emails).size === emails.length);
  return JSON.stringify([...emails].sort());
}

// Only accept the exact serialization produced by the enrollment procedure.
// Round-tripping also rejects duplicate or escaped keys lost by JSON.parse.
function checkViews(snapshot, pem) {
  const raw = snapshot.gatewayTrust;
  insist(typeof raw === "string" && Buffer.byteLength(raw) <= 65536 && raw === snapshot.telemetryTrust);
  const { bindings } = JSON.parse(raw);
  insist(bindings && typeof bindings === "object" && !Array.isArray(bindings));
  insist(raw === JSON.stringify({ public_key: pem, bindings }));
  const entries = Object.entries(bindings);
  const ids = new Set();
  for (const [sub, id] of entries) {
    insist(subject.test(sub) && typeof id === "string" && uuid.test(id) && !ids.has(id));
    ids.add(id);
  }
  return { raw, bindings, ids };
}

export async function prepareColleagueBinding(options) {
  try {
    const {
      accountId,
      organizationId,
      ownerAccountId,
      ownerSubject,
      ownerEmail,
      allowedEmail,
      approvedEmails,
      publicKey,
      clientId,
      privateAuth,
      queryPair,
      readViews,
      confirmOwner,
    } = options;
    for (const id of [accountId, organizationId, ownerAccountId])
      insist(typeof id === "string" && uuid.test(id));
    insist(accountId !== ownerAccountId && typeof ownerSubject === "string" && subject.test(ownerSubject));
    const approved = roster(approvedEmails);
    insist(
      ownerEmail !== allowedEmail &&
        approvedEmails.includes(ownerEmail) &&
        approvedEmails.includes(allowedEmail),
    );
    insist(
      publicKey instanceof KeyObject &&
        publicKey.type === "public" &&
        publicKey.asymmetricKeyType === "ed25519",
    );
    const pem = publicKey.export({ format: "pem", type: "spki" });

    async function views() {
      const snapshot = await readViews();
      insist(roster(snapshot.activeEmails) === approved && roster(approvedEmails) === approved);
      const { raw, bindings, ids } = checkViews(snapshot, pem);
      insist(Object.hasOwn(bindings, ownerSubject) && bindings[ownerSubject] === ownerAccountId);
      insist(!ids.has(accountId) && ids.size < approvedEmails.length);
      return { raw, bindings };
    }

    async function current() {
      const snapshot = await views();
      const rows = await queryPair(pairQuery, [ownerAccountId, accountId, organizationId]);
      insist(Array.isArray(rows) && rows.length === 2);
      const selected = (id) => ({ rows: rows.filter((row) => row.id === id) });
      checkSelectedAccount(selected(ownerAccountId), ownerAccountId, organizationId, true);
      const colleague = selected(accountId);
      checkSelectedAccount(colleague, accountId, organizationId, false);
      insist(colleague.rows[0].anyAdministrator === false);
      insist((await views()).raw === snapshot.raw);
      return snapshot;
    }

    const before = await current();
    const proof = await observePair(clientId, privateAuth, allowedEmail);
    insist(!Object.hasOwn(before.bindings, proof.subject));
    insist((await confirmOwner()) === true);
    insist((await current()).raw === before.raw);
    proof.checkTime();
    return Object.freeze({
      public_key: pem,
      bindings: Object.freeze({ ...before.bindings, [proof.subject]: accountId }),
    });
  } catch {
    throw Error("team_enrollment_refused");
  }
}
