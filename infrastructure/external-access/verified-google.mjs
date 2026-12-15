import { KeyObject, createPublicKey, randomUUID, sign, verify } from "node:crypto";

const GOOGLE_KEYS = "https://www.googleapis.com/oauth2/v3/certs";
const MAX_BYTES = 64 * 1024;
const MAX_AGE = 3600;
const KEY_ID = /^[A-Za-z0-9_-]{1,128}$/;
const SUBJECT = /^[0-9]{1,255}$/;
const ISSUERS = new Set(["accounts.google.com", "https://accounts.google.com"]);
const AUDIENCES = new Set([
  "urn:nexolab:google-session",
  "urn:nexolab:google-refresh",
  "urn:nexolab:google-socket",
  // #2505: remembering or restoring a browser for the person Google has just verified.
  "urn:nexolab:google-device",
]);
const utf8 = new TextDecoder("utf-8", { fatal: true });

function failure(code) {
  return Object.assign(new Error(code), { code });
}

function requireValid(condition) {
  if (!condition) throw failure("google_invalid");
}

function decode(part) {
  requireValid(typeof part === "string" && /^[a-zA-Z0-9_-]+$/.test(part));
  const bytes = Buffer.from(part, "base64url");
  requireValid(bytes.toString("base64url") === part);
  return bytes;
}

function parseObject(bytes) {
  const value = JSON.parse(utf8.decode(bytes));
  requireValid(value && typeof value === "object" && !Array.isArray(value));
  return value;
}

function parseToken(token, clientId) {
  requireValid(typeof token === "string" && token.length <= 16384);
  const parts = token.split(".");
  requireValid(parts.length === 3);
  const [header, payload, signature] = parts;
  const { alg, kid, typ, ...extensions } = parseObject(decode(header));
  requireValid(
    alg === "RS256" &&
      typeof kid === "string" &&
      KEY_ID.test(kid) &&
      (typ === undefined || typ === "JWT") &&
      Object.keys(extensions).length === 0,
  );
  const claims = parseObject(decode(payload));
  requireValid(
    ISSUERS.has(claims.iss) &&
      claims.aud === clientId &&
      (claims.azp === undefined || claims.azp === clientId) &&
      typeof claims.sub === "string" &&
      SUBJECT.test(claims.sub) &&
      claims.email_verified === true &&
      typeof claims.email === "string" &&
      /^[^\s@]+@[^\s@]+$/.test(claims.email),
  );
  return { kid, claims, data: Buffer.from(header + "." + payload), signature: decode(signature) };
}

function validateTime({ exp, iat, nbf }) {
  const now = Math.floor(Date.now() / 1000);
  requireValid(
    Number.isSafeInteger(exp) &&
      Number.isSafeInteger(iat) &&
      exp > now &&
      iat <= now + 30 &&
      exp > iat &&
      exp - iat <= 3900 &&
      (nbf === undefined || (Number.isSafeInteger(nbf) && nbf <= now + 30 && nbf < exp)),
  );
}

// Only use public signing keys from Google's fixed HTTPS endpoint. Never follow
// a redirect, a JWT header URL or an embedded key supplied by the caller.
async function readKeys(response) {
  const length = response.headers.get("content-length");
  if (response.status !== 200 || response.redirected || (length && !(Number(length) <= MAX_BYTES))) {
    await response.body?.cancel();
    throw failure("google_unavailable");
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.byteLength;
    requireValid(size <= MAX_BYTES);
    chunks.push(chunk);
  }
  const { keys } = parseObject(Buffer.concat(chunks));
  requireValid(Array.isArray(keys) && keys.length > 0 && keys.length <= 16);
  const result = new Map();
  for (const { kid, use, alg, kty, n, e } of keys) {
    requireValid(
      typeof kid === "string" &&
        KEY_ID.test(kid) &&
        !result.has(kid) &&
        kty === "RSA" &&
        use === "sig" &&
        alg === "RS256" &&
        e === "AQAB",
    );
    const modulus = decode(n);
    requireValid(modulus.length >= 256 && modulus.length <= 512 && modulus[0] !== 0);
    const key = createPublicKey({ format: "jwk", key: { kty, n, e } });
    requireValid(key.asymmetricKeyDetails.modulusLength >= 2048);
    result.set(kid, key);
  }
  return result;
}

function ttl(headers) {
  const control = headers.get("cache-control") ?? "";
  if (/\b(?:no-cache|no-store)\b/i.test(control)) return 0;
  const maxAge = /(?:^|,)\s*max-age=(\d+)\s*(?:,|$)/i.exec(control);
  const age = Number(headers.get("age"));
  if (!maxAge || !Number.isSafeInteger(age) || age < 0) return 0;
  return 1000 * Math.max(0, Math.min(MAX_AGE, Number(maxAge[1]) - age));
}

function googleKeyLookup(fetchKeys) {
  let keys = new Map();
  let expires = 0;
  let nextRefresh = 0;
  let pending;

  async function refresh() {
    try {
      const response = await fetchKeys(GOOGLE_KEYS, {
        redirect: "error",
        credentials: "omit",
        signal: AbortSignal.timeout(3500),
      });
      const fresh = await readKeys(response);
      expires = Date.now() + ttl(response.headers);
      keys = fresh;
      return fresh;
    } catch {
      // Do not propagate network errors, response bodies or parsing details.
      throw failure("google_unavailable");
    }
  }

  return async (kid) => {
    const now = Date.now();
    if (now < expires && keys.has(kid)) return keys.get(kid);
    // Coalesce misses and bound extra refreshes during key rotation. No stale
    // key may be used once the advertised cache lifetime has passed.
    if (!pending && (now >= expires || now >= nextRefresh)) {
      nextRefresh = now + 30_000;
      pending = refresh().finally(() => {
        pending = undefined;
      });
    }
    const candidates = pending ? await pending : keys;
    return candidates.get(kid);
  };
}

export function createGoogleVerifier({ clientId, fetchKeys = globalThis.fetch }) {
  requireValid(typeof clientId === "string" && /^[A-Za-z0-9._-]{1,256}$/.test(clientId));
  const lookup = googleKeyLookup(fetchKeys);
  return async function verifyGoogleIdToken(idToken) {
    try {
      const { kid, claims, data, signature } = parseToken(idToken, clientId);
      validateTime(claims);
      const key = await lookup(kid);
      requireValid(key && verify("RSA-SHA256", data, key, signature));
      validateTime(claims);
      return claims.sub;
    } catch (error) {
      if (error?.code === "google_unavailable") throw failure("google_unavailable");
      throw failure("google_invalid");
    }
  };
}

function encode(value) {
  return Buffer.from(JSON.stringify(value)).toString("base64url");
}

export function signAssertion(privateKey, sub, audience) {
  requireValid(
    privateKey instanceof KeyObject &&
      privateKey.type === "private" &&
      privateKey.asymmetricKeyType === "ed25519" &&
      typeof sub === "string" &&
      SUBJECT.test(sub) &&
      AUDIENCES.has(audience),
  );
  const iat = Math.floor(Date.now() / 1000);
  const header = encode({ alg: "EdDSA", typ: "JWT" });
  const payload = encode({
    iss: "urn:nexolab:google-gateway",
    aud: audience,
    sub,
    jti: randomUUID(),
    iat,
    exp: iat + 30,
  });
  const data = header + "." + payload;
  return data + "." + sign(null, Buffer.from(data), privateKey).toString("base64url");
}
