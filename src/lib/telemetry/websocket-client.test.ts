import { afterEach, describe, expect, it, vi } from "vitest";

import type { SecurityCredentialProvider } from "@/features/security/security-session";

import type { TelemetryConnectionState, TelemetrySample } from "./types";
import { TelemetryWebSocketClient } from "./websocket-client";

const sample: TelemetrySample = {
  event_id: "event-1",
  node_id: "edge-01",
  captured_at: "2026-07-23T18:00:00Z",
  metric: "temperature",
  value: 4.2,
  unit: "degC",
  quality: "valid",
  source: "modbus",
  equipment_id: "xjp60d-106",
  channel_id: "106-03",
  alarm: null,
  raw_value: 42,
  raw_status: null,
};

class MockWebSocket extends EventTarget {
  readonly send = vi.fn();
  readonly close = vi.fn((code = 1000, reason = "") => {
    if (code !== 1000 && (code < 3000 || code > 4999)) {
      throw new DOMException(
        "The close code must be either 1000, or between 3000 and 4999.",
        "InvalidAccessError",
      );
    }
    this.dispatchEvent(new CloseEvent("close", { code, reason }));
  });

  constructor(readonly url: string) {
    super();
  }

  open(): void {
    this.dispatchEvent(new Event("open"));
  }

  message(payload: unknown): void {
    this.dispatchEvent(new MessageEvent("message", { data: JSON.stringify(payload) }));
  }

  disconnect(code = 1006, reason = ""): void {
    this.dispatchEvent(new CloseEvent("close", { code, reason }));
  }
}

async function flushConnection(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

describe("TelemetryWebSocketClient", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("filters, reconnects with the last committed timestamp and ignores duplicates", async () => {
    vi.useFakeTimers();
    const sockets: MockWebSocket[] = [];
    const samples: TelemetrySample[] = [];
    const states: TelemetryConnectionState[] = [];
    const client = new TelemetryWebSocketClient("ws://127.0.0.1:8082/api/v1/telemetry/live", {
      createSocket: (url) => {
        const socket = new MockWebSocket(url);
        sockets.push(socket);
        return socket as unknown as WebSocket;
      },
      authenticationRequired: false,
      reconnectDelaysMs: [50, 100],
      heartbeatTimeoutMs: 60_000,
    });

    const subscription = client.subscribe(
      { node_id: "edge-01", channel_id: "106-03" },
      {
        onSample: (value) => samples.push(value),
        onStateChange: (state) => states.push(state),
      },
    );
    await flushConnection();

    expect(sockets[0].url).toBe(
      "ws://127.0.0.1:8082/api/v1/telemetry/live?node_id=edge-01&channel_id=106-03",
    );
    sockets[0].open();
    sockets[0].message(sample);
    sockets[0].message(sample);
    expect(samples).toEqual([sample]);
    expect(states.at(-1)).toBe("connected");

    sockets[0].disconnect();
    await vi.advanceTimersByTimeAsync(50);
    await flushConnection();

    expect(sockets).toHaveLength(2);
    const resumedUrl = new URL(sockets[1].url);
    expect(resumedUrl.searchParams.get("after")).toBe(sample.captured_at);
    sockets[1].open();
    sockets[1].message(sample);
    expect(samples).toEqual([sample]);
    expect(states).toContain("reconnecting");

    subscription.close();
    expect(states.at(-1)).toBe("idle");
  });

  it("authenticates, waits for acknowledgement and refreshes credentials on reconnect", async () => {
    vi.useFakeTimers();
    const sockets: MockWebSocket[] = [];
    const states: TelemetryConnectionState[] = [];
    const credentials = vi
      .fn()
      .mockResolvedValueOnce({ accessToken: "jwt-one", organizationId: "org-1" })
      .mockResolvedValueOnce({ accessToken: "jwt-two", organizationId: "org-1" });
    const client = new TelemetryWebSocketClient("wss://central/api/v1/telemetry/live", {
      createSocket: (url) => {
        const socket = new MockWebSocket(url);
        sockets.push(socket);
        return socket as unknown as WebSocket;
      },
      credentials,
      authenticationRequired: true,
      reconnectDelaysMs: [10],
      authenticationTimeoutMs: 100,
      heartbeatTimeoutMs: 1_000,
    });

    client.subscribe(
      {},
      {
        onSample: vi.fn(),
        onStateChange: (state) => states.push(state),
      },
    );
    await flushConnection();

    sockets[0].open();
    expect(sockets[0].url).not.toContain("jwt-one");
    expect(sockets[0].send).toHaveBeenCalledWith(
      JSON.stringify({
        type: "authenticate",
        access_token: "jwt-one",
        organization_id: "org-1",
      }),
    );
    expect(states.at(-1)).toBe("connecting");

    sockets[0].message({
      type: "authenticated",
      subject: "viewer-user",
      organization_id: "org-1",
    });
    expect(states.at(-1)).toBe("connected");

    sockets[0].disconnect();
    await vi.advanceTimersByTimeAsync(10);
    await flushConnection();
    sockets[1].open();
    expect(sockets[1].send).toHaveBeenCalledWith(expect.stringContaining("jwt-two"));
    expect(credentials).toHaveBeenCalledTimes(2);
  });

  it("connects without a credential handshake when authentication is disabled", async () => {
    const sockets: MockWebSocket[] = [];
    const states: TelemetryConnectionState[] = [];
    const credentials = vi.fn();
    const client = new TelemetryWebSocketClient("ws://central/api/v1/telemetry/live", {
      createSocket: (url) => {
        const socket = new MockWebSocket(url);
        sockets.push(socket);
        return socket as unknown as WebSocket;
      },
      credentials,
      authenticationRequired: false,
    });

    client.subscribe(
      {},
      {
        onSample: vi.fn(),
        onStateChange: (state) => states.push(state),
      },
    );
    await flushConnection();
    sockets[0].open();

    expect(credentials).not.toHaveBeenCalled();
    expect(sockets[0].send).not.toHaveBeenCalled();
    expect(states.at(-1)).toBe("connecting");

    sockets[0].message({ type: "heartbeat", server_time: "2026-08-01T12:00:01Z" });
    expect(states.at(-1)).toBe("connected");
  });

  it("reports missing user credentials as unauthorized without opening or retrying", async () => {
    vi.useFakeTimers();
    const createSocket = vi.fn();
    const states: TelemetryConnectionState[] = [];
    const onError = vi.fn();
    const client = new TelemetryWebSocketClient("wss://central/api/v1/telemetry/live", {
      createSocket,
      credentials: vi.fn().mockResolvedValue({ accessToken: null, organizationId: "org-1" }),
      authenticationRequired: true,
      reconnectDelaysMs: [10],
    });

    client.subscribe(
      {},
      {
        onSample: vi.fn(),
        onError,
        onStateChange: (state) => states.push(state),
      },
    );
    await flushConnection();
    await vi.advanceTimersByTimeAsync(100);

    expect(createSocket).not.toHaveBeenCalled();
    expect(states.at(-1)).toBe("unauthorized");
    expect(onError).toHaveBeenCalledWith(
      expect.objectContaining({ message: expect.stringContaining("authenticated user session") }),
    );
  });

  it("reports a missing organization as configuration_error", async () => {
    const states: TelemetryConnectionState[] = [];
    const client = new TelemetryWebSocketClient("wss://central/api/v1/telemetry/live", {
      createSocket: vi.fn(),
      credentials: vi.fn().mockResolvedValue({ accessToken: "jwt", organizationId: null }),
      authenticationRequired: true,
    });

    client.subscribe(
      {},
      {
        onSample: vi.fn(),
        onStateChange: (state) => states.push(state),
      },
    );
    await flushConnection();

    expect(states.at(-1)).toBe("configuration_error");
  });

  it("does not retry a forbidden organization response", async () => {
    vi.useFakeTimers();
    const sockets: MockWebSocket[] = [];
    const states: TelemetryConnectionState[] = [];
    const onError = vi.fn();
    const client = new TelemetryWebSocketClient("wss://central/api/v1/telemetry/live", {
      createSocket: (url) => {
        const socket = new MockWebSocket(url);
        sockets.push(socket);
        return socket as unknown as WebSocket;
      },
      credentials: vi.fn().mockResolvedValue({ accessToken: "jwt", organizationId: "org-1" }),
      authenticationRequired: true,
      reconnectDelaysMs: [10],
    });

    client.subscribe(
      {},
      {
        onSample: vi.fn(),
        onError,
        onStateChange: (state) => states.push(state),
      },
    );
    await flushConnection();
    sockets[0].open();
    sockets[0].message({
      type: "error",
      code: "organization_membership_not_found",
      detail: "Organization membership not found",
    });
    await vi.advanceTimersByTimeAsync(100);

    expect(states.at(-1)).toBe("forbidden");
    expect(sockets).toHaveLength(1);
    expect(onError).toHaveBeenCalledWith(
      expect.objectContaining({ message: "Organization membership not found" }),
    );
  });

  it("reconnects after heartbeat timeout and returns to connected", async () => {
    vi.useFakeTimers();
    const sockets: MockWebSocket[] = [];
    const states: TelemetryConnectionState[] = [];
    const client = new TelemetryWebSocketClient("ws://central/live", {
      createSocket: (url) => {
        const socket = new MockWebSocket(url);
        sockets.push(socket);
        return socket as unknown as WebSocket;
      },
      authenticationRequired: false,
      reconnectDelaysMs: [10],
      heartbeatTimeoutMs: 50,
    });

    client.subscribe(
      {},
      {
        onSample: vi.fn(),
        onStateChange: (state) => states.push(state),
      },
    );
    await flushConnection();
    sockets[0].open();

    await vi.advanceTimersByTimeAsync(50);
    expect(sockets[0].close).toHaveBeenCalledWith(4000, "heartbeat timeout");
    await vi.advanceTimersByTimeAsync(10);
    await flushConnection();
    expect(sockets).toHaveLength(2);

    sockets[1].open();
    expect(states.at(-1)).toBe("reconnecting");
    sockets[1].message({ type: "heartbeat", server_time: "2026-08-01T12:00:02Z" });
    expect(states.at(-1)).toBe("connected");
  });

  it("enters offline only after bounded reconnect exhaustion", async () => {
    vi.useFakeTimers();
    const sockets: MockWebSocket[] = [];
    const onError = vi.fn();
    const states: TelemetryConnectionState[] = [];
    const client = new TelemetryWebSocketClient("ws://central/live", {
      createSocket: (url) => {
        const socket = new MockWebSocket(url);
        sockets.push(socket);
        return socket as unknown as WebSocket;
      },
      authenticationRequired: false,
      reconnectDelaysMs: [10],
    });

    client.subscribe(
      {},
      {
        onSample: vi.fn(),
        onError,
        onStateChange: (state) => states.push(state),
      },
    );
    await flushConnection();
    sockets[0].disconnect();
    await vi.advanceTimersByTimeAsync(10);
    await flushConnection();
    sockets[1].disconnect();

    expect(states.at(-1)).toBe("offline");
    expect(onError).toHaveBeenCalledWith(
      expect.objectContaining({
        code: "websocket",
        message: "Telemetry WebSocket reconnect limit reached",
      }),
    );
  });

  describe("#2505 a session that the server ended behind an open stream", () => {
    const ended = {
      type: "error",
      code: "websocket_session_ended",
      detail: "The session behind this connection has ended",
    };

    function openStream(credentials: SecurityCredentialProvider) {
      const sockets: MockWebSocket[] = [];
      const states: TelemetryConnectionState[] = [];
      const onSessionUnresolved = vi.fn<() => void>();
      const onSample = vi.fn();
      const client = new TelemetryWebSocketClient("wss://central/api/v1/telemetry/live", {
        createSocket: (url) => {
          const socket = new MockWebSocket(url);
          sockets.push(socket);
          return socket as unknown as WebSocket;
        },
        credentials,
        authenticationRequired: true,
        reconnectDelaysMs: [10, 10],
        authenticationTimeoutMs: 100,
        heartbeatTimeoutMs: 600_000,
        sessionRevalidationWindowMs: 60_000,
        onSessionUnresolved,
      });
      client.subscribe({}, { onSample, onStateChange: (state) => states.push(state) });
      return { sockets, states, onSessionUnresolved, onSample };
    }

    function authenticate(socket: MockWebSocket) {
      socket.open();
      socket.message({ type: "authenticated", subject: "viewer-user", organization_id: "org-1" });
    }

    it("checks the session once and resumes one stream from the last sample", async () => {
      vi.useFakeTimers();
      const credentials = vi
        .fn()
        .mockResolvedValueOnce({ accessToken: "jwt-one", organizationId: "org-1" })
        .mockResolvedValueOnce({ accessToken: "jwt-restored", organizationId: "org-1" });
      const { sockets, states, onSessionUnresolved, onSample } = openStream(credentials);
      await flushConnection();
      authenticate(sockets[0]);
      sockets[0].message(sample);
      expect(states.at(-1)).toBe("connected");

      sockets[0].message(ended);
      // Not live while access is checked again, and not a refusal either.
      expect(states.at(-1)).toBe("reconnecting");
      expect(sockets[0].close).toHaveBeenCalledWith(1000, "session revalidation");
      await flushConnection();
      expect(sockets).toHaveLength(2);
      expect(credentials).toHaveBeenCalledTimes(2);
      expect(new URL(sockets[1].url).searchParams.get("after")).toBe(sample.captured_at);

      // The close that follows the server's message belongs to the replaced socket.
      sockets[0].disconnect(1008, "session ended");
      authenticate(sockets[1]);
      expect(sockets[1].send).toHaveBeenCalledWith(expect.stringContaining("jwt-restored"));
      expect(states.at(-1)).toBe("connected");
      // The replayed sample is the one already on screen, so it is not delivered twice.
      sockets[1].message(sample);
      expect(onSample).toHaveBeenCalledTimes(1);

      await vi.advanceTimersByTimeAsync(1_000);
      expect(sockets).toHaveLength(2);
      expect(onSessionUnresolved).not.toHaveBeenCalled();
    });

    it("treats a second end within the window as final and asks for an access check once", async () => {
      vi.useFakeTimers();
      const credentials = vi.fn().mockResolvedValue({ accessToken: "jwt", organizationId: "org-1" });
      const { sockets, states, onSessionUnresolved } = openStream(credentials);
      await flushConnection();
      authenticate(sockets[0]);
      sockets[0].message(ended);
      await flushConnection();
      authenticate(sockets[1]);

      await vi.advanceTimersByTimeAsync(15_000);
      sockets[1].message(ended);
      sockets[1].disconnect(1008, "session ended");
      await vi.advanceTimersByTimeAsync(5_000);

      expect(states.at(-1)).toBe("unauthorized");
      expect(sockets).toHaveLength(2);
      expect(onSessionUnresolved).toHaveBeenCalledTimes(1);
    });

    it("checks again once the window has passed", async () => {
      vi.useFakeTimers();
      const credentials = vi.fn().mockResolvedValue({ accessToken: "jwt", organizationId: "org-1" });
      const { sockets, states, onSessionUnresolved } = openStream(credentials);
      await flushConnection();
      authenticate(sockets[0]);
      sockets[0].message(ended);
      await flushConnection();
      authenticate(sockets[1]);

      await vi.advanceTimersByTimeAsync(60_000);
      // The server closed without the message reaching the page.
      sockets[1].disconnect(1008, "session ended");
      await flushConnection();
      expect(sockets).toHaveLength(3);
      authenticate(sockets[2]);
      expect(states.at(-1)).toBe("connected");
      expect(onSessionUnresolved).not.toHaveBeenCalled();
    });

    it("ends the stream and asks for an access check when no session comes back", async () => {
      vi.useFakeTimers();
      const credentials = vi
        .fn()
        .mockResolvedValueOnce({ accessToken: "jwt-one", organizationId: "org-1" })
        .mockResolvedValueOnce({ accessToken: null, organizationId: "org-1" });
      const { sockets, states, onSessionUnresolved } = openStream(credentials);
      await flushConnection();
      authenticate(sockets[0]);

      sockets[0].message(ended);
      await flushConnection();
      await vi.advanceTimersByTimeAsync(5_000);

      expect(states.at(-1)).toBe("unauthorized");
      expect(sockets).toHaveLength(1);
      expect(onSessionUnresolved).toHaveBeenCalledTimes(1);
    });

    it("ends the stream when the server refuses the session that was checked again", async () => {
      vi.useFakeTimers();
      const credentials = vi.fn().mockResolvedValue({ accessToken: "jwt", organizationId: "org-1" });
      const { sockets, states, onSessionUnresolved } = openStream(credentials);
      await flushConnection();
      authenticate(sockets[0]);
      sockets[0].message(ended);
      await flushConnection();

      sockets[1].open();
      sockets[1].message({
        type: "error",
        code: "local_session_invalid",
        detail: "local session is revoked",
      });
      sockets[1].disconnect(1008, "access denied");
      await vi.advanceTimersByTimeAsync(5_000);

      expect(states.at(-1)).toBe("unauthorized");
      expect(sockets).toHaveLength(2);
      expect(onSessionUnresolved).toHaveBeenCalledTimes(1);
    });

    it("leaves an ordinary refusal alone", async () => {
      vi.useFakeTimers();
      const credentials = vi.fn().mockResolvedValue({ accessToken: "jwt", organizationId: "org-1" });
      const { sockets, states, onSessionUnresolved } = openStream(credentials);
      await flushConnection();
      sockets[0].open();
      sockets[0].message({
        type: "error",
        code: "organization_membership_not_found",
        detail: "Organization membership not found",
      });
      await vi.advanceTimersByTimeAsync(5_000);

      expect(states.at(-1)).toBe("forbidden");
      expect(sockets).toHaveLength(1);
      expect(onSessionUnresolved).not.toHaveBeenCalled();
    });
  });
});
