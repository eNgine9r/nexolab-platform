// @vitest-environment node
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer, request } from "node:http";
import { connect } from "node:net";
import { test } from "vitest";

import { relayApp, relaySocket } from "./app-relay.mjs";

const origin = "https://edge.example.test:9443";
const externalHeaders = {
  host: "client.invalid",
  cookie: "gateway=private",
  "x-forwarded-host": "client.invalid",
  "x-forwarded-proto": "http",
  "x-forwarded-for": "client.invalid",
  "x-real-ip": "client.invalid",
  forwarded: "for=client.invalid",
  "x-auth-request-user": "injected",
  "x-nexolab-google-assertion": "injected",
  "x-nexolab-sso": "injected",
  "x-actor-id": "injected",
  "x-goog-authenticated-user-id": "injected",
  "x-middleware-subrequest": "injected",
  "proxy-authorization": "injected",
  authorization: "Bearer local",
};

async function listen(t, server) {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.onTestFinished(() => {
    server.closeAllConnections();
    server.close();
  });
  return server.address().port;
}

async function gateway(t, upstream, config = {}) {
  const port = await listen(t, upstream);
  const options = { upstream: `http://127.0.0.1:${port}`, origin, ...config };
  const server = createServer((req, res) => {
    res.setHeader("set-cookie", ["gateway=keep; HttpOnly", "another=keep; HttpOnly"]);
    res.setHeader("cache-control", "no-store");
    relayApp(req, res, options);
  });
  server.on("upgrade", (req, socket, head) => relaySocket(req, socket, head, options));
  return listen(t, server);
}

function post(port, headers = {}, body = "") {
  return new Promise((resolve, reject) => {
    const req = request(
      {
        hostname: "127.0.0.1",
        port,
        agent: false,
        method: "POST",
        path: "/api/v1/example?q=a%2Fb",
        headers: { ...externalHeaders, ...headers },
      },
      (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("error", reject);
        res.on("end", () =>
          resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }),
        );
      },
    );
    req.on("error", reject);
    req.end(body);
  });
}

function checkForwarded(headers, assertion) {
  assert.equal(headers.host, "edge.example.test:9443");
  assert.equal(headers["x-forwarded-host"], headers.host);
  assert.equal(headers["x-forwarded-proto"], "https");
  assert.equal(headers.authorization, "Bearer local");
  assert.equal(headers["x-nexolab-google-assertion"], assertion);
  for (const name of Object.keys(externalHeaders)) {
    if (
      ![
        "host",
        "x-forwarded-host",
        "x-forwarded-proto",
        "authorization",
        "x-nexolab-google-assertion",
      ].includes(name)
    ) {
      assert.equal(headers[name], undefined, name);
    }
  }
}

test("pins origin and preserves local access, request body and dashboard headers", async (t) => {
  let inbound;
  const upstream = createServer((req, res) => {
    inbound = req;
    res.writeHead(201, {
      "set-cookie": "not-allowed=1",
      "x-nexolab-sso": "required",
      "x-nexolab-google-assertion": "private",
      "x-forwarded-for": "private",
      "x-auth-request-email": "private",
      "cache-control": "public",
      authorization: "private",
      "www-authenticate": "private",
      etag: '"version"',
      connection: "close, Link",
      link: "</excluded>",
      "content-type": "application/octet-stream",
    });
    req.pipe(res);
  });
  const port = await gateway(t, upstream, { assertion: "verified", sessionHint: true });
  const data = Buffer.from([0, 1, 2, 250, 0, 255]);
  const result = await post(
    port,
    {
      "x-organization-id": "lab",
      "x-audit-reason": "fixture",
      "idempotency-key": "once",
      "if-match": '"old"',
      rsc: "1",
      "next-router-state-tree": "state",
      connection: "close, Next-Url",
      "next-url": "/ignored",
    },
    data,
  );
  checkForwarded(inbound.headers, "verified");
  assert.equal(inbound.url, "/api/v1/example?q=a%2Fb");
  assert.equal(inbound.headers["x-organization-id"], "lab");
  assert.equal(inbound.headers["x-audit-reason"], "fixture");
  assert.equal(inbound.headers["idempotency-key"], "once");
  assert.equal(inbound.headers["if-match"], '"old"');
  assert.equal(inbound.headers.rsc, "1");
  assert.equal(inbound.headers["next-router-state-tree"], "state");
  assert.equal(inbound.headers["next-url"], undefined);
  assert.equal(result.status, 201);
  assert.deepEqual(result.body, data);
  assert.deepEqual(result.headers["set-cookie"], ["gateway=keep; HttpOnly", "another=keep; HttpOnly"]);
  assert.equal(result.headers["cache-control"], "no-store");
  assert.equal(result.headers.etag, '"version"');
  for (const name of [
    "link",
    "x-nexolab-sso",
    "x-nexolab-google-assertion",
    "x-forwarded-for",
    "x-auth-request-email",
    "authorization",
    "www-authenticate",
  ]) {
    assert.equal(result.headers[name], undefined);
  }
});

test("#2505 carries only the device cookie, only on a marked route, only with its exact attributes", async (t) => {
  const device = "__Host-nexolab_device=v1.0f8fad5b-d9cb-469f-a165-70867728950e." + "s".repeat(64);
  const strict = "; Max-Age=2591000; Path=/; Secure; HttpOnly; SameSite=Strict";
  const rotated = "__Host-nexolab_device=v1.0f8fad5b-d9cb-469f-a165-70867728950e." + "r".repeat(64) + strict;
  const cleared = "__Host-nexolab_device=; Max-Age=0; Path=/; Secure; HttpOnly; SameSite=Strict";
  let inbound;
  const application = (req, res) => {
    inbound = req;
    res.writeHead(200, {
      "set-cookie": [
        rotated,
        cleared,
        "application=never; Path=/; Secure; HttpOnly; SameSite=Strict",
        rotated + "; Domain=edge.example.test",
        rotated.replace("; Secure", ""),
        rotated.replace("; HttpOnly", ""),
        rotated.replace("SameSite=Strict", "SameSite=Lax"),
        rotated.replace("SameSite=Strict", "SameSite=None"),
        rotated.replace("Path=/", "Path=/api"),
        rotated.replace("Max-Age=2591000", "Max-Age=2592001"),
        rotated.replace("; Max-Age=2591000", ""),
        rotated.replace("; Max-Age=2591000", "; Expires=Wed, 01 Jan 2031 00:00:00 GMT"),
        rotated + "; Secure",
        rotated.replace("r".repeat(64), "short"),
        "__Host-nexolab_device=not-a-secret" + strict,
        "__Host-nexolab_device=kept; Max-Age=0; Path=/; Secure; HttpOnly; SameSite=Strict",
        "__Secure-nexolab_device=v1.0f8fad5b-d9cb-469f-a165-70867728950e." + "r".repeat(64) + strict,
      ],
    });
    res.end();
  };
  const marked = await gateway(t, createServer(application), { deviceCookie: true });

  const result = await post(marked, { cookie: "gateway=private; " + device + "; other=1" });

  // The secret reaches the application alone: no gateway session, no other cookie.
  assert.equal(inbound.headers.cookie, device);
  assert.deepEqual(result.headers["set-cookie"], [
    "gateway=keep; HttpOnly",
    "another=keep; HttpOnly",
    rotated,
    cleared,
  ]);

  for (const ambiguous of [
    device + "; " + device,
    "__Host-nexolab_device=v1.not-a-uuid." + "s".repeat(64),
    "__Host-nexolab_device=",
    "gateway=private",
  ]) {
    await post(marked, { cookie: ambiguous });
    assert.equal(inbound.headers.cookie, undefined);
  }

  // Everywhere else the relay stays what it was: no cookie in, no cookie out.
  const unmarked = await gateway(t, createServer(application));
  const plain = await post(unmarked, { cookie: device });
  assert.equal(inbound.headers.cookie, undefined);
  assert.deepEqual(plain.headers["set-cookie"], ["gateway=keep; HttpOnly", "another=keep; HttpOnly"]);
});

test("issues its own session hint only on the indicated 401, stripping forged assertions", async (t) => {
  for (const [status, sessionHint, expected] of [
    [401, true, "required"],
    [401, false, undefined],
    [403, true, undefined],
  ]) {
    let inbound;
    const port = await gateway(
      t,
      createServer((req, res) => {
        inbound = req.headers;
        res.writeHead(status, { "x-nexolab-sso": "forged" }).end();
      }),
      { sessionHint },
    );
    const result = await post(port);
    checkForwarded(inbound, undefined);
    assert.equal(inbound["transfer-encoding"], undefined);
    assert.equal(result.status, status);
    assert.equal(result.headers["x-nexolab-sso"], expected);
  }
});

test("closed upstream and invalid target give an empty 502 without leaking relay details", async (t) => {
  for (const config of [{}, { upstream: "http://invalid.example.test:443" }]) {
    const port = await gateway(
      t,
      createServer((req) => req.socket.destroy()),
      config,
    );
    const result = await post(port);
    assert.equal(result.status, 502);
    assert.equal(result.body.length, 0);
    assert.equal(result.headers["cache-control"], "no-store");
  }
});

async function handshake(t, port) {
  const socket = connect(port, "127.0.0.1");
  t.onTestFinished(() => socket.destroy());
  await once(socket, "connect");
  socket.write(
    [
      "GET /api/v1/telemetry/live HTTP/1.1",
      "Connection: Upgrade",
      "Upgrade: websocket",
      "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==",
      "Sec-WebSocket-Version: 13",
      ...Object.entries(externalHeaders).map(([name, value]) => `${name}: ${value}`),
      "",
      "initial",
    ].join("\r\n"),
  );
  return socket;
}

test(
  "filters both upgrade directions and forwards initial and later frame bytes",
  { timeout: 5000 },
  async (t) => {
    let inbound;
    const upstream = createServer();
    upstream.on("upgrade", (req, socket, head) => {
      inbound = req.headers;
      socket.write(
        [
          "HTTP/1.1 101 Switching Protocols",
          "Connection: Upgrade",
          "Upgrade: websocket",
          "Sec-WebSocket-Accept: s3pPLMBiTxaQ9kYGzzhZRbK+xOo=",
          "X-Nexolab-Google-Assertion: private",
          "Authorization: private",
          "Set-Cookie: private",
          "X-Forwarded-For: private",
          "",
          "first",
        ].join("\r\n"),
      );
      if (head.length) socket.write(head);
      socket.pipe(socket);
    });
    const port = await gateway(t, upstream, { assertion: "verified" });
    const socket = await handshake(t, port);
    let received = "";
    for await (const chunk of socket) {
      received += chunk.toString();
      if (received.endsWith("firstinitial")) socket.write("later");
      if (received.endsWith("later")) break;
    }
    checkForwarded(inbound, "verified");
    assert.equal(inbound["sec-websocket-version"], "13");
    assert.match(received, /^HTTP\/1.1 101 /);
    assert.match(received, /sec-websocket-accept: s3pPLMBiTxaQ9kYGzzhZRbK\+xOo=/i);
    assert.doesNotMatch(received, /private|set-cookie|authorization/i);
    assert.match(received, /\r\n\r\nfirstinitiallater$/);
  },
);

test(
  "a refused upgrade does not relay internal headers or a diagnosis body",
  { timeout: 5000 },
  async (t) => {
    const port = await gateway(
      t,
      createServer((req, res) => {
        res.writeHead(403, { "set-cookie": "do-not-forward=1" }).end("private");
      }),
    );
    const socket = await handshake(t, port);
    let received = "";
    for await (const chunk of socket) received += chunk.toString();
    assert.match(received, /^HTTP\/1.1 403 /);
    assert.doesNotMatch(received, /private|set-cookie/i);
  },
);
