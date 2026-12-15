// #2505: the one application cookie that may cross the gateway, and only on the routes that own it.
// It holds the rotating secret of a remembered browser. The gateway never reads its value, never sends
// it to the identity provider or the dashboard, and passes a Set-Cookie for it back to the browser only
// when Telemetry Service kept every attribute that makes it host-only and unreadable by script.

export const DEVICE_COOKIE = "__Host-nexolab_device";
const MAX_AGE_LIMIT_SECONDS = 30 * 24 * 60 * 60;
const VALUE = /^v1\.[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\.[A-Za-z0-9_-]{43,128}$/;
const ROUTES = /^\/api\/v1\/auth\/(?:local\/logout|device\/[a-z]+(?:-[a-z]+)*(?:\/[a-z]+(?:-[a-z]+)*)?)$/;

/** Sign-out and the device namespace of Telemetry Service. Nothing else sees or sets the cookie. */
export function deviceRoute(path) {
  return typeof path === "string" && ROUTES.test(path);
}

/** The browser's device cookie as `name=value`, or undefined unless exactly one well-formed copy came. */
export function requestDeviceCookie(header) {
  if (typeof header !== "string") return undefined;
  const found = header
    .split(";")
    .map((item) => item.trim())
    .filter((item) => item.startsWith(DEVICE_COOKIE + "="));
  if (found.length !== 1) return undefined;
  return VALUE.test(found[0].slice(DEVICE_COOKIE.length + 1)) ? found[0] : undefined;
}

/** Only device cookies that stay host-only, Secure, HttpOnly, Strict and bounded reach the browser. */
export function responseDeviceCookies(lines) {
  return (Array.isArray(lines) ? lines : typeof lines === "string" ? [lines] : []).filter((line) => {
    const [pair, ...rest] = line.split(";").map((item) => item.trim());
    const separator = pair.indexOf("=");
    if (separator < 0 || pair.slice(0, separator) !== DEVICE_COOKIE) return false;
    const value = pair.slice(separator + 1);
    const attributes = new Map(
      rest.map((item) => {
        const [name, ...parts] = item.split("=");
        return [name.trim().toLowerCase(), parts.join("=").trim()];
      }),
    );
    if (attributes.size !== rest.length) return false;
    const maxAge = attributes.get("max-age") ?? "";
    return (
      [...attributes.keys()].sort().join() === "httponly,max-age,path,samesite,secure" &&
      attributes.get("path") === "/" &&
      attributes.get("samesite").toLowerCase() === "strict" &&
      /^(?:0|[1-9][0-9]{0,6})$/.test(maxAge) &&
      Number(maxAge) <= MAX_AGE_LIMIT_SECONDS &&
      // Clearing carries no value. Anything else must look like a device secret.
      (maxAge === "0" ? value === "" : VALUE.test(value))
    );
  });
}
