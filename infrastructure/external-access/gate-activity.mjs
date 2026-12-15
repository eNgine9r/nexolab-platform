// #2505: how long a Google gate session may sit idle is the gateway's own rule, not a property of the
// identity proxy's cookie. A signed marker records recent use by one verified person. Without it the
// gateway serves only the application shell and one request: a remembered browser proving itself to
// Telemetry Service. So a longer proxy session helps a remembered browser and nobody else.
//
// The marker is not a credential. It never replaces the Google session, the allowlist or the binding,
// and it carries no identity: it is an HMAC over the verified subject and an expiry.

import { createHmac, timingSafeEqual } from "node:crypto";

export const ACTIVITY_COOKIE = "__Host-nexolab_recent";
export const IDLE_SECONDS = 2 * 60 * 60;
const RENEW_AFTER_SECONDS = 5 * 60;
const ATTRIBUTES = "; Path=/; Secure; HttpOnly; SameSite=Lax";
const VALUE = /^v1\.([1-9][0-9]{9})\.([A-Za-z0-9_-]{43})$/;

/** `secret` is private key material of the gateway. `now` returns milliseconds. */
export function createActivity(secret, now = Date.now) {
  if (!Buffer.isBuffer(secret) || secret.length < 32) throw Error("Invalid activity key");
  const key = createHmac("sha256", secret).update("nexolab-gate-activity-v1").digest();
  const seal = (subject, expires) =>
    createHmac("sha256", key).update(`${subject}.${expires}`).digest("base64url");

  return Object.freeze({
    /** "current", "renew" (valid, but issued over five minutes ago) or null. */
    check(header, subject) {
      if (typeof header !== "string" || typeof subject !== "string" || !subject) return null;
      const found = header
        .split(";")
        .map((item) => item.trim())
        .filter((item) => item.startsWith(ACTIVITY_COOKIE + "="));
      if (found.length !== 1) return null;
      const match = VALUE.exec(found[0].slice(ACTIVITY_COOKIE.length + 1));
      if (!match) return null;
      const expires = Number(match[1]);
      const given = Buffer.from(match[2]);
      const expected = Buffer.from(seal(subject, expires));
      if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
      const left = expires - Math.floor(now() / 1000);
      if (left <= 0 || left > IDLE_SECONDS) return null;
      return left < IDLE_SECONDS - RENEW_AFTER_SECONDS ? "renew" : "current";
    },
    /** A Set-Cookie line that starts a new idle period for this person. */
    issue(subject) {
      if (typeof subject !== "string" || !subject) throw Error("Invalid subject");
      const expires = Math.floor(now() / 1000) + IDLE_SECONDS;
      return `${ACTIVITY_COOKIE}=v1.${expires}.${seal(subject, expires)}; Max-Age=${IDLE_SECONDS}${ATTRIBUTES}`;
    },
    clear: `${ACTIVITY_COOKIE}=; Max-Age=0${ATTRIBUTES}`,
  });
}

// The page a signed-out navigation was going to. Google returns to one fixed address, so the gateway
// keeps the target itself for a few minutes and hands it to the application as a path to re-check.
export const RETURN_COOKIE = "__Host-nexolab_return";
const RETURN_SECONDS = 10 * 60;
const RETURN_LIMIT = 1024;
const OUTSIDE = /^\/(?:login|api|_next|oauth2|auth)(?:\/|$)/i;

/** A path inside this site that a person can be sent back to, or null. */
export function returnTarget(value, origin) {
  if (
    typeof value !== "string" ||
    value.length > RETURN_LIMIT ||
    !value.startsWith("/") ||
    value.startsWith("//") ||
    value.includes("\\") ||
    value.includes("#") ||
    /[\u0000- \u007f-\u009f]/.test(value)
  )
    return null;
  const path = value.split("?")[0];
  if (path === "/" || path.includes("//") || /%(?:2e|2f|5c|25|00|3f|23)/i.test(path) || OUTSIDE.test(path))
    return null;
  try {
    const url = new URL(value, origin);
    if (url.origin !== origin || url.pathname !== path || url.username || url.password) return null;
    return url.pathname + url.search;
  } catch {
    return null;
  }
}

/** Set-Cookie line that keeps the target, or clears a stale one when there is nothing to keep. */
export function keepReturn(target) {
  return target
    ? `${RETURN_COOKIE}=${Buffer.from(target).toString("base64url")}; Max-Age=${RETURN_SECONDS}${ATTRIBUTES}`
    : `${RETURN_COOKIE}=; Max-Age=0${ATTRIBUTES}`;
}

/** The kept target from a Cookie header, validated again, or null. */
export function keptReturn(header, origin) {
  if (typeof header !== "string") return null;
  const found = header
    .split(";")
    .map((item) => item.trim())
    .filter((item) => item.startsWith(RETURN_COOKIE + "="));
  if (found.length !== 1) return null;
  const value = found[0].slice(RETURN_COOKIE.length + 1);
  if (!/^[A-Za-z0-9_-]{2,1400}$/.test(value)) return null;
  return returnTarget(Buffer.from(value, "base64url").toString("utf8"), origin);
}
