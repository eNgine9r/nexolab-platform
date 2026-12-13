// Private, operator-run preflight only. Never wire this module to an HTTP route.
// No writes, login actions, session issuance or changes to the running gateway.
import { KeyObject } from "node:crypto";
import { createGoogleVerifier } from "./verified-google.mjs";

const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const seconds = () => Math.floor(Date.now() / 1000);

function requireProof(condition) {
  if (!condition) throw Error("owner_enrollment_refused");
}

// The adapter must read the selected account and both mount destinations from
// trusted operator context. Missing or ambiguous evidence is never an empty site.
async function eligible(readLocal, accountId, organizationId) {
  const snapshot = await readLocal(accountId, organizationId);
  requireProof(snapshot.gatewayAbsent === true && snapshot.telemetryAbsent === true);
  checkSelectedAccount(snapshot, accountId, organizationId, true);
}

export function checkSelectedAccount(snapshot, accountId, organizationId, administrator) {
  requireProof(typeof accountId === "string" && uuid.test(accountId));
  requireProof(typeof organizationId === "string" && uuid.test(organizationId));
  requireProof(typeof administrator === "boolean");
  requireProof(Array.isArray(snapshot.rows) && snapshot.rows.length === 1);
  const row = snapshot.rows[0];
  requireProof(
    row.id === accountId &&
      row.subject === accountId &&
      row.provider === "nexolab-local" &&
      row.organizationId === organizationId &&
      row.accountActive === true &&
      row.identityActive === true &&
      row.unlocked === true &&
      row.organizationActive === true &&
      row.membershipActive === true &&
      row.administrator === administrator &&
      (administrator || row.hasRoles === true),
  );
}

async function observe(response, verify, allowedEmail, started) {
  requireProof(response instanceof Response && response.status === 202 && !response.redirected);
  const token = /^Bearer ([A-Za-z0-9._-]+)$/i.exec(response.headers.get("authorization") ?? "")?.[1];
  requireProof(token);
  const subject = await verify(token);
  // Inspect the additional claims only after verifying these exact signed bytes.
  const { email, iat, exp } = JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString("utf8"));
  requireProof(email === allowedEmail && iat >= started);
  return { subject, iat, exp };
}

// Shared between the initial owner and the append-only colleague procedure.
// Each caller checks its own local policy before and after these observations.
export async function observePair(clientId, privateAuth, allowedEmail) {
  const verify = createGoogleVerifier({ clientId });
  const started = seconds();
  // The private host must establish interactive login and renewal of that
  // same session. Signed claims alone cannot establish these events.
  const first = await observe(await privateAuth("fresh"), verify, allowedEmail, started);
  const next = await observe(await privateAuth("renewed"), verify, allowedEmail, started);
  requireProof(next.subject === first.subject && next.iat > first.iat && seconds() < first.exp);
  return {
    subject: first.subject,
    checkTime() {
      const now = seconds();
      requireProof(now >= started && now < first.exp && now < next.exp);
    },
  };
}

// Only a trusted private host may supply callbacks. The operator must supervise
// both observations and affirm the pairing outside the browser. No IDs are read
// from the browser, UI form, query string, or caller-supplied identity headers.
export async function prepareOwnerBinding(options) {
  try {
    const {
      accountId,
      organizationId,
      publicKey,
      clientId,
      allowedEmail,
      readLocal,
      privateAuth,
      confirmOwner,
    } = options;
    requireProof(typeof accountId === "string" && uuid.test(accountId));
    requireProof(typeof organizationId === "string" && uuid.test(organizationId));
    requireProof(
      publicKey instanceof KeyObject &&
        publicKey.type === "public" &&
        publicKey.asymmetricKeyType === "ed25519",
    );
    requireProof(typeof allowedEmail === "string" && /^[^@\s]+@[^@\s]+$/.test(allowedEmail));
    await eligible(readLocal, accountId, organizationId);
    const proof = await observePair(clientId, privateAuth, allowedEmail);
    requireProof((await confirmOwner()) === true);
    await eligible(readLocal, accountId, organizationId);
    proof.checkTime();
    // A proposal for independent review. Never print or install this object.
    return Object.freeze({
      public_key: publicKey.export({ format: "pem", type: "spki" }),
      bindings: Object.freeze({ [proof.subject]: accountId }),
    });
  } catch {
    // Even operator adapter errors can include sensitive context.
    throw Error("owner_enrollment_refused");
  }
}
