import { afterEach, describe, expect, it } from "vitest";

import { startVisiblePolling } from "./visible-polling";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function setVisibility(state: "visible" | "hidden") {
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => state });
  document.dispatchEvent(new Event("visibilitychange"));
}

describe("#1804 visible polling", () => {
  afterEach(() => setVisibility("visible"));

  it("never overlaps a poll that is still running", async () => {
    let running = 0;
    let maxRunning = 0;
    let calls = 0;
    const stop = startVisiblePolling(async () => {
      calls += 1;
      running += 1;
      maxRunning = Math.max(maxRunning, running);
      await sleep(70);
      running -= 1;
    }, 10);
    await sleep(200);
    stop();
    expect(maxRunning).toBe(1);
    expect(calls).toBeGreaterThan(0);
    expect(calls).toBeLessThanOrEqual(4);
  });

  it("does not poll in a hidden tab and catches up when it becomes visible", async () => {
    let calls = 0;
    setVisibility("hidden");
    const stop = startVisiblePolling(() => {
      calls += 1;
    }, 50);
    try {
      await sleep(130);
      expect(calls).toBe(0);
      setVisibility("visible");
      await sleep(5);
      expect(calls).toBe(1);
    } finally {
      stop();
    }
  });

  it("keeps polling after a failed poll and stops on cleanup", async () => {
    let calls = 0;
    const stop = startVisiblePolling(() => {
      calls += 1;
      throw new Error("Pi unavailable");
    }, 15);
    await sleep(80);
    expect(calls).toBeGreaterThan(1);
    stop();
    const after = calls;
    await sleep(60);
    expect(calls).toBe(after);
  });
});
