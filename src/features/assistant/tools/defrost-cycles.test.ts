import { describe, expect, it } from "vitest";

import type { TimelineInterval } from "@/features/refrigeration/controller-timeline";

import { summarizeDefrost } from "./defrost-cycles";

const MIN = 60_000;

function on(from: number, to: number): TimelineInterval {
  return { fromMs: from * MIN, toMs: to * MIN, label: "ON", active: true, kind: "state" };
}

function off(from: number, to: number): TimelineInterval {
  return { fromMs: from * MIN, toMs: to * MIN, label: "OFF", active: false, kind: "state" };
}

describe("summarizeDefrost (#2283, AI-06)", () => {
  it("counts a defrost seen to begin after a reported cooling state as a confirmed start", () => {
    const summary = summarizeDefrost([off(0, 10), on(10, 30), off(30, 60), on(60, 80), off(80, 90)]);
    expect(summary).toMatchObject({
      status: "available",
      runCount: 2,
      confirmedStarts: 2,
      unconfirmedRuns: 0,
      defrostMs: 40 * MIN,
      knownMs: 90 * MIN,
      longestRunMs: 20 * MIN,
      averageRunMs: 20 * MIN,
      ongoingAtEnd: false,
    });
  });

  it("merges contiguous defrost polls into one run", () => {
    const summary = summarizeDefrost([off(0, 5), on(5, 6), on(6, 7), on(7, 20), off(20, 30)]);
    expect(summary.runCount).toBe(1);
    expect(summary.longestRunMs).toBe(15 * MIN);
  });

  it("never confirms a run whose beginning was not seen", () => {
    // at the start of the period, and after a gap with no reported state
    const summary = summarizeDefrost([on(0, 10), off(10, 20), on(25, 40)]);
    expect(summary.runCount).toBe(2);
    expect(summary.confirmedStarts).toBe(0);
    expect(summary.unconfirmedRuns).toBe(2);
    expect(summary.ongoingAtEnd).toBe(true);
  });

  it("splits a defrost interrupted by a gap and does not count unknown time", () => {
    const unknown: TimelineInterval = {
      fromMs: 10 * MIN,
      toMs: 12 * MIN,
      label: "Невідомо",
      active: false,
      kind: "unknown",
    };
    const summary = summarizeDefrost([off(0, 5), on(5, 10), unknown, on(12, 20)]);
    expect(summary.runCount).toBe(2);
    expect(summary.confirmedStarts).toBe(1);
    expect(summary.knownMs).toBe(20 * MIN - 2 * MIN);
  });

  it("is unavailable without any reported state", () => {
    expect(summarizeDefrost([])).toMatchObject({ status: "unavailable", runCount: 0, longestRunMs: null });
  });
});
