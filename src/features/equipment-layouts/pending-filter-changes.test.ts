import { describe, expect, it } from "vitest";

import {
  PENDING_FILTER_CHANGE_MAX_AGE_MS,
  withPendingFilterChanges,
  type PendingFilterChange,
} from "./pending-filter-changes";

const NOW = 1_800_000_000_000;

describe("withPendingFilterChanges (#2203)", () => {
  it("keeps a change that the address does not show yet", () => {
    const pending = new Map<string, PendingFilterChange>([["lab", { value: "Lab A", atMs: NOW - 20 }]]);
    const next = withPendingFilterChanges(new URLSearchParams("q=LAY-01"), pending, NOW);
    expect(next.get("q")).toBe("LAY-01");
    expect(next.get("lab")).toBe("Lab A");
    expect(pending.has("lab")).toBe(true);
  });

  it("keeps a pending removal", () => {
    const pending = new Map<string, PendingFilterChange>([["lab", { value: null, atMs: NOW - 20 }]]);
    const next = withPendingFilterChanges(new URLSearchParams("q=LAY-01&lab=Lab+A"), pending, NOW);
    expect(next.has("lab")).toBe(false);
    expect(next.get("q")).toBe("LAY-01");
  });

  it("forgets a change that the address already shows, so a later outside change is not overridden", () => {
    const pending = new Map<string, PendingFilterChange>([["lab", { value: "Lab A", atMs: NOW - 20 }]]);
    withPendingFilterChanges(new URLSearchParams("lab=Lab+A"), pending, NOW);
    expect(pending.size).toBe(0);
    // the address then changes by the Back button; nothing is laid over it
    const next = withPendingFilterChanges(new URLSearchParams("lab=Lab+B"), pending, NOW + 100);
    expect(next.get("lab")).toBe("Lab B");
  });

  it("forgets a removal once the parameter is gone", () => {
    const pending = new Map<string, PendingFilterChange>([["lab", { value: null, atMs: NOW - 20 }]]);
    withPendingFilterChanges(new URLSearchParams("q=LAY-01"), pending, NOW);
    expect(pending.size).toBe(0);
  });

  it("does not keep alive a change that was never applied", () => {
    const pending = new Map<string, PendingFilterChange>([
      ["lab", { value: "Lab A", atMs: NOW - PENDING_FILTER_CHANGE_MAX_AGE_MS - 1 }],
      ["layout", { value: "missing", atMs: NOW + 60_000 }],
    ]);
    const next = withPendingFilterChanges(new URLSearchParams("q=LAY-01"), pending, NOW);
    expect(next.toString()).toBe("q=LAY-01");
    expect(pending.size).toBe(0);
  });

  it("does not change the address it was given", () => {
    const current = new URLSearchParams("q=LAY-01");
    const pending = new Map<string, PendingFilterChange>([["lab", { value: "Lab A", atMs: NOW }]]);
    withPendingFilterChanges(current, pending, NOW);
    expect(current.toString()).toBe("q=LAY-01");
  });
});
