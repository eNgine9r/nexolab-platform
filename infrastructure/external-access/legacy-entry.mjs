import { entries } from "./entry.mjs";

const start = "/auth/google/start";
const headers = {
  "cache-control": "private, no-store",
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
  "referrer-policy": "same-origin",
  "content-security-policy":
    "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'self' https://accounts.google.com",
};

// Install immediately after the existing gateway's validateSession. The caller
// retains every authorization decision and handles all unconsumed requests.
export function handleEntry(req, res, host, access) {
  if (req.headers.host?.toLowerCase() !== host || !["allow", "deny"].includes(access)) return false;
  if (req.url === start || req.url.startsWith(start + "?")) {
    const site = req.headers["sec-fetch-site"];
    if (req.method !== "POST") {
      res.writeHead(405, { ...headers, allow: "POST" }).end();
    } else if (
      req.url !== start ||
      req.headers.origin !== "https://" + host ||
      (site && site !== "same-origin")
    ) {
      res.writeHead(403, headers).end();
    } else {
      // A session may already have been opened in another tab.
      res.writeHead(303, { ...headers, location: access === "allow" ? "/" : "/oauth2/start?rd=%2F" }).end();
    }
    return true;
  }
  if (
    access !== "deny" ||
    (req.url !== "/" && !req.url.startsWith("/?")) ||
    !["GET", "HEAD"].includes(req.method)
  )
    return false;
  res
    .writeHead(200, { ...headers, "content-type": "text/html; charset=utf-8" })
    .end(req.method === "HEAD" ? undefined : entries.start);
  return true;
}
