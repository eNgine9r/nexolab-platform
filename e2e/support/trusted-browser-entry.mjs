#!/usr/bin/env node
// #2505 browser acceptance: one HTTPS address for the pages, the API and the live stream, the way an
// operator reaches the monitor on site. Requests reach the application exactly as the browser sent
// them, including Host and Origin. Certificate and state live only for this run.
//
// Three switches let a test stage what cannot be staged in a browser:
//   apiDown           the API answers 502, as during a restart of the service;
//   dropDeviceCookie  the remembered-browser cookie never reaches the browser, as when it refuses it;
//   olderService      the device routes do not exist, as on a service released before this feature.

import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import os from "node:os";
import path from "node:path";

const DEVICE_COOKIE = "__Host-nexolab_device";
const DEVICE_ROUTES = "/api/v1/auth/device/";
const RESTORE = DEVICE_ROUTES + "restore";

function required(name) {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is required`);
  return new URL(value);
}

const entry = required("NEXOLAB_LOCAL_AUTH_HTTPS_URL");
const api = required("NEXOLAB_LOCAL_AUTH_API_URL");
const web = required("NEXOLAB_LOCAL_AUTH_WEB_URL");
if (entry.protocol !== "https:" || entry.hostname !== "127.0.0.1") {
  throw new Error("The acceptance entry listens on https://127.0.0.1 only");
}

const directory = mkdtempSync(path.join(os.tmpdir(), "nexolab-https-entry-"));
const keyFile = path.join(directory, "key.pem");
const certificateFile = path.join(directory, "cert.pem");
execFileSync(
  "openssl",
  [
    "req",
    "-x509",
    "-newkey",
    "rsa:2048",
    "-nodes",
    "-days",
    "2",
    "-subj",
    "/CN=127.0.0.1",
    "-addext",
    "subjectAltName=IP:127.0.0.1",
    "-keyout",
    keyFile,
    "-out",
    certificateFile,
  ],
  { stdio: "ignore" },
);

const state = {
  apiDown: false,
  dropDeviceCookie: false,
  olderService: false,
  restoreRequests: 0,
  restoreWithCookie: 0,
  liveStreams: 0,
};

function json(response, status, body) {
  response
    .writeHead(status, { "content-type": "application/json", "cache-control": "no-store" })
    .end(JSON.stringify(body));
}

function control(request, response) {
  if (request.url === "/__entry/ready") return json(response, 200, { ready: true });
  if (request.url !== "/__entry/state") return json(response, 404, {});
  if (request.method === "GET") return json(response, 200, state);
  if (request.method !== "POST") return json(response, 405, {});
  let text = "";
  request.setEncoding("utf8");
  request.on("data", (chunk) => {
    text += chunk;
    if (text.length > 1024) request.destroy();
  });
  request.on("end", () => {
    try {
      const wanted = JSON.parse(text);
      for (const name of ["apiDown", "dropDeviceCookie", "olderService"]) {
        if (typeof wanted[name] === "boolean") state[name] = wanted[name];
      }
      json(response, 200, state);
    } catch {
      json(response, 400, {});
    }
  });
}

function forward(request, response, target) {
  const upstream = http.request(
    {
      hostname: target.hostname,
      port: target.port,
      path: request.url,
      method: request.method,
      headers: request.headers,
    },
    (reply) => {
      const headers = { ...reply.headers };
      if (state.dropDeviceCookie && headers["set-cookie"]) {
        const kept = headers["set-cookie"].filter((line) => !line.startsWith(DEVICE_COOKIE + "="));
        if (kept.length) headers["set-cookie"] = kept;
        else delete headers["set-cookie"];
      }
      response.writeHead(reply.statusCode ?? 502, headers);
      reply.pipe(response);
    },
  );
  upstream.on("error", () => {
    if (!response.headersSent) response.writeHead(502, { "cache-control": "no-store" });
    response.end();
  });
  request.pipe(upstream);
}

const server = https.createServer(
  { key: readFileSync(keyFile), cert: readFileSync(certificateFile) },
  (request, response) => {
    const url = request.url ?? "/";
    if (url.startsWith("/__entry/")) return control(request, response);
    if (!url.startsWith("/api/v1/")) return forward(request, response, web);
    if (url === RESTORE) {
      state.restoreRequests += 1;
      if ((request.headers.cookie ?? "").includes(DEVICE_COOKIE + "=")) state.restoreWithCookie += 1;
    }
    if (state.apiDown) {
      response.writeHead(502, { "cache-control": "no-store" }).end();
      return;
    }
    // What FastAPI answers for a route it does not have.
    if (state.olderService && url.startsWith(DEVICE_ROUTES))
      return json(response, 404, { detail: "Not Found" });
    forward(request, response, api);
  },
);

server.on("upgrade", (request, socket, head) => {
  const live = (request.url ?? "").startsWith("/api/v1/");
  if (live && state.apiDown) {
    socket.destroy();
    return;
  }
  const target = live ? api : web;
  const upstream = net.connect(Number(target.port), target.hostname, () => {
    if (live) state.liveStreams += 1;
    const lines = [`${request.method} ${request.url} HTTP/1.1`];
    for (let index = 0; index < request.rawHeaders.length; index += 2) {
      lines.push(`${request.rawHeaders[index]}: ${request.rawHeaders[index + 1]}`);
    }
    upstream.write(lines.join("\r\n") + "\r\n\r\n");
    if (head.length) upstream.write(head);
    socket.pipe(upstream);
    upstream.pipe(socket);
  });
  const close = () => {
    socket.destroy();
    upstream.destroy();
  };
  socket.on("error", close);
  upstream.on("error", close);
  socket.on("close", close);
  upstream.on("close", close);
});

server.listen(Number(entry.port), entry.hostname, () => {
  console.log(`HTTPS acceptance entry on ${entry.origin}`);
});
for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => {
    server.closeAllConnections();
    server.close(() => process.exit(0));
  });
}
