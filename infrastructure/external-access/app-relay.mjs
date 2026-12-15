import { request } from "node:http";
import { pipeline } from "node:stream";
import { requestDeviceCookie, responseDeviceCookies } from "./device-cookie.mjs";

// Only relay the application's end-to-end headers. Never copy browser cookies,
// identity, proxy or internal middleware headers over the loopback boundary.
// The single exception is the remembered-browser cookie (#2505), and only when
// the caller marks the route as one that owns it (`deviceCookie`).
const REQUEST = new Set([
  "accept",
  "accept-encoding",
  "accept-language",
  "authorization",
  "cache-control",
  "content-encoding",
  "content-length",
  "content-type",
  "idempotency-key",
  "if-match",
  "if-modified-since",
  "if-none-match",
  "if-range",
  "if-unmodified-since",
  "origin",
  "pragma",
  "range",
  "user-agent",
  "x-audit-reason",
  "x-organization-id",
  "x-request-id",
  "sec-fetch-dest",
  "sec-fetch-mode",
  "sec-fetch-site",
  "sec-fetch-user",
  "rsc",
  "next-action",
  "next-router-prefetch",
  "next-router-segment-prefetch",
  "next-router-state-tree",
  "next-url",
  "next-hmr-refresh",
  "x-nextjs-data",
]);
const RESPONSE = new Set([
  "accept-ranges",
  "allow",
  "cache-control",
  "content-disposition",
  "content-encoding",
  "content-language",
  "content-length",
  "content-range",
  "content-security-policy",
  "content-security-policy-report-only",
  "content-type",
  "cross-origin-embedder-policy",
  "cross-origin-opener-policy",
  "cross-origin-resource-policy",
  "etag",
  "expires",
  "idempotent-replay",
  "last-modified",
  "link",
  "location",
  "permissions-policy",
  "pragma",
  "referrer-policy",
  "retry-after",
  "strict-transport-security",
  "vary",
  "x-content-sha256",
  "x-content-type-options",
  "x-frame-options",
  "x-manifest-sha256",
  "x-request-id",
  "x-action-redirect",
  "x-action-revalidated",
  "x-nextjs-cache",
  "x-nextjs-postponed",
  "x-nextjs-prerender",
  "x-nextjs-stale-time",
]);
const WS_REQUEST = new Set([
  "origin",
  "authorization",
  "user-agent",
  "sec-websocket-extensions",
  "sec-websocket-key",
  "sec-websocket-protocol",
  "sec-websocket-version",
]);
const WS_RESPONSE = new Set(["sec-websocket-accept", "sec-websocket-extensions", "sec-websocket-protocol"]);

function filter(headers, allowed) {
  const hop = new Set(
    (headers.connection ?? "")
      .toLowerCase()
      .split(",")
      .map((name) => name.trim()),
  );
  return Object.fromEntries(Object.entries(headers).filter(([name]) => allowed.has(name) && !hop.has(name)));
}

function options(req, { upstream, origin, assertion, deviceCookie }, websocket = false) {
  const target = new URL(upstream);
  const site = new URL(origin);
  if (
    target.protocol !== "http:" ||
    !["127.0.0.1", "[::1]", "localhost"].includes(target.hostname) ||
    target.username ||
    target.password ||
    target.pathname !== "/" ||
    target.search ||
    target.hash ||
    site.protocol !== "https:" ||
    site.username ||
    site.password ||
    !req.url.startsWith("/") ||
    req.url.startsWith("//")
  )
    throw new Error("Invalid relay destination");

  const headers = filter(req.headers, websocket ? WS_REQUEST : REQUEST);
  const device = !websocket && deviceCookie === true ? requestDeviceCookie(req.headers.cookie) : undefined;
  if (device) headers.cookie = device;
  headers.host = site.host;
  headers["x-forwarded-host"] = site.host;
  headers["x-forwarded-proto"] = "https";
  if (assertion) headers["x-nexolab-google-assertion"] = assertion;
  if (websocket) {
    headers.connection = "Upgrade";
    headers.upgrade = "websocket";
  }
  return {
    hostname: target.hostname === "[::1]" ? "::1" : "127.0.0.1",
    port: target.port || 80,
    path: req.url,
    method: req.method,
    headers,
    agent: false,
  };
}

/** Caller validates the route, session and CSRF before handing off the body. */
export function relayApp(req, res, config) {
  function unavailable() {
    if (res.destroyed || res.writableEnded) return;
    if (res.headersSent) return res.destroy();
    res.writeHead(502, { "cache-control": "no-store" }).end();
  }
  try {
    const outgoing = request(options(req, config), (reply) => {
      const headers = filter(reply.headers, RESPONSE);
      // Caller-set cookies and response policy take precedence over the app.
      for (const name of Object.keys(headers)) {
        if (res.hasHeader(name)) delete headers[name];
      }
      if (reply.statusCode === 401 && config.sessionHint === true) {
        headers["x-nexolab-sso"] = "required";
      }
      if (config.deviceCookie === true) {
        // Added to the caller's own cookies, never instead of them.
        const device = responseDeviceCookies(reply.headers["set-cookie"]);
        if (device.length) res.setHeader("set-cookie", [res.getHeader("set-cookie") ?? [], device].flat());
      }
      // The caller may add its own headers once the application's verdict is known.
      config.reply?.(reply.statusCode);
      res.writeHead(reply.statusCode, headers);
      pipeline(reply, res, () => {});
    });
    outgoing.setTimeout(150_000, () => outgoing.destroy(new Error("Idle upstream")));
    outgoing.on("error", unavailable);
    req.once("error", () => outgoing.destroy());
    res.once("close", () => outgoing.destroy());
    req.pipe(outgoing);
  } catch {
    unavailable();
  }
}

function rejectUpgrade(socket, status = 502) {
  if (!socket.writable || socket.writableEnded) return;
  const reason = status === 401 ? "Unauthorized" : status === 403 ? "Forbidden" : "Bad Gateway";
  socket.end(`HTTP/1.1 ${status} ${reason}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
}

/** Relay frames only after a successful, filtered WebSocket handshake. */
export function relaySocket(req, socket, head, config) {
  if (req.method !== "GET" || req.headers.upgrade?.toLowerCase() !== "websocket") {
    return rejectUpgrade(socket);
  }
  try {
    const outgoing = request(options(req, config, true));
    let peer;
    const close = () => {
      outgoing.destroy();
      peer?.destroy();
    };
    socket.on("error", close);
    socket.once("close", close);
    outgoing.setTimeout(15_000, () => outgoing.destroy(new Error("Handshake timeout")));
    outgoing.on("error", () => (peer ? socket.destroy() : rejectUpgrade(socket)));
    outgoing.on("response", (reply) => {
      const status = reply.statusCode;
      reply.destroy();
      rejectUpgrade(socket, status === 401 || status === 403 ? status : 502);
    });
    outgoing.on("upgrade", (reply, remote, first) => {
      if (
        socket.destroyed ||
        reply.statusCode !== 101 ||
        reply.headers.upgrade?.toLowerCase() !== "websocket"
      ) {
        remote.destroy();
        return rejectUpgrade(socket);
      }
      peer = remote;
      remote.on("error", () => socket.destroy());
      remote.once("close", () => socket.destroy());
      remote.setTimeout(0);
      const headers = filter(reply.headers, WS_RESPONSE);
      const lines = ["HTTP/1.1 101 Switching Protocols", "Connection: Upgrade", "Upgrade: websocket"];
      for (const [name, value] of Object.entries(headers)) lines.push(`${name}: ${value}`);
      socket.write(lines.join("\r\n") + "\r\n\r\n", "latin1");
      if (first.length) socket.write(first);
      if (head.length) remote.write(head);
      remote.pipe(socket);
      socket.pipe(remote);
    });
    outgoing.end();
  } catch {
    rejectUpgrade(socket);
  }
}
