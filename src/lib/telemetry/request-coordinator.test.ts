import { describe, expect, it, vi } from "vitest";

import { TelemetryRequestCoordinator } from "./request-coordinator";

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((nextResolve, nextReject) => {
    resolve = nextResolve;
    reject = nextReject;
  });
  return { promise, resolve, reject };
}

async function flushPromises(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
}

describe("TelemetryRequestCoordinator", () => {
  it("shares one physical request between identical concurrent consumers", async () => {
    const coordinator = new TelemetryRequestCoordinator();
    const result = deferred<string>();
    const factory = vi.fn(() => result.promise);

    const first = coordinator.request("latest:edge-01", undefined, factory);
    const second = coordinator.request("latest:edge-01", undefined, factory);
    await flushPromises();

    expect(factory).toHaveBeenCalledTimes(1);
    expect(coordinator.inFlightCount).toBe(1);
    expect(coordinator.hasConsumers).toBe(true);

    result.resolve("ready");
    await expect(first).resolves.toBe("ready");
    await expect(second).resolves.toBe("ready");
    await flushPromises();

    expect(coordinator.inFlightCount).toBe(0);
    expect(coordinator.hasConsumers).toBe(false);
  });

  it("keeps the physical request alive when only one consumer aborts", async () => {
    const coordinator = new TelemetryRequestCoordinator();
    const result = deferred<string>();
    const physical = { signal: undefined as AbortSignal | undefined };
    const factory = vi.fn((signal: AbortSignal) => {
      physical.signal = signal;
      return result.promise;
    });
    const firstController = new AbortController();
    const secondController = new AbortController();

    const first = coordinator.request("history:24h", firstController.signal, factory);
    const second = coordinator.request("history:24h", secondController.signal, factory);
    await flushPromises();
    firstController.abort("route unmounted");

    await expect(first).rejects.toMatchObject({ code: "aborted" });
    expect(physical.signal?.aborted).toBe(false);
    expect(coordinator.hasConsumers).toBe(true);

    result.resolve("history");
    await expect(second).resolves.toBe("history");
    expect(factory).toHaveBeenCalledTimes(1);
  });

  it("aborts the physical request after the final consumer releases it", async () => {
    const coordinator = new TelemetryRequestCoordinator();
    const firstController = new AbortController();
    const secondController = new AbortController();
    const physical = { signal: undefined as AbortSignal | undefined };
    const factory = vi.fn(
      (signal: AbortSignal) =>
        new Promise<string>((_resolve, reject) => {
          physical.signal = signal;
          signal.addEventListener("abort", () => reject(signal.reason), { once: true });
        }),
    );

    const first = coordinator.request("latest:shared", firstController.signal, factory);
    const second = coordinator.request("latest:shared", secondController.signal, factory);
    await flushPromises();
    firstController.abort("first route closed");
    await expect(first).rejects.toMatchObject({ code: "aborted" });
    expect(physical.signal?.aborted).toBe(false);

    secondController.abort("last route closed");
    await expect(second).rejects.toMatchObject({ code: "aborted" });
    expect(physical.signal?.aborted).toBe(true);
    await flushPromises();
    expect(coordinator.inFlightCount).toBe(0);
  });

  it("removes settled and failed entries so later calls can start cleanly", async () => {
    const coordinator = new TelemetryRequestCoordinator();
    const factory = vi
      .fn<(signal: AbortSignal) => Promise<string>>()
      .mockRejectedValueOnce(new Error("temporary failure"))
      .mockResolvedValueOnce("recovered");

    await expect(coordinator.request("latest:retry", undefined, factory)).rejects.toThrow(
      "temporary failure",
    );
    await flushPromises();
    expect(coordinator.inFlightCount).toBe(0);

    await expect(coordinator.request("latest:retry", undefined, factory)).resolves.toBe("recovered");
    await flushPromises();
    expect(factory).toHaveBeenCalledTimes(2);
    expect(coordinator.inFlightCount).toBe(0);
  });

  it("starts a fresh request for a consumer that arrives right after the last one aborted", async () => {
    const coordinator = new TelemetryRequestCoordinator();
    const signals: AbortSignal[] = [];
    const results = [deferred<string>(), deferred<string>()];
    const factory = vi.fn((signal: AbortSignal) => {
      signals.push(signal);
      const result = results[signals.length - 1];
      // like fetch: an aborted request rejects, but only later, not at the moment of the abort
      signal.addEventListener("abort", () => setTimeout(() => result.reject(new Error("fetch aborted")), 0));
      return result.promise;
    });

    const leaving = new AbortController();
    const first = coordinator.request("latest:edge-01", leaving.signal, factory);
    await flushPromises();
    expect(factory).toHaveBeenCalledTimes(1);

    // the page restarts its loading: the old consumer leaves and the new one asks for the same thing at once
    leaving.abort();
    const second = coordinator.request("latest:edge-01", undefined, factory);
    await expect(first).rejects.toMatchObject({ code: "aborted" });
    await flushPromises();

    // the new consumer got its own physical request instead of the one that is being aborted
    expect(factory).toHaveBeenCalledTimes(2);
    expect(signals[0].aborted).toBe(true);
    expect(signals[1].aborted).toBe(false);
    expect(coordinator.inFlightCount).toBe(1);

    // the late rejection of the aborted request does not reach the new consumer or remove its entry
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(coordinator.inFlightCount).toBe(1);
    results[1].resolve("fresh");
    await expect(second).resolves.toBe("fresh");
    await flushPromises();
    expect(coordinator.inFlightCount).toBe(0);
    expect(coordinator.hasConsumers).toBe(false);
  });
});
