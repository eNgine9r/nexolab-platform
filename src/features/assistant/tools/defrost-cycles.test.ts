import { describe, expect, it } from "vitest";

import type { TimelineInterval } from "@/features/refrigeration/controller-timeline";

import { buildDefrostTimeline } from "@/features/refrigeration/controller-timeline";

import { defrostEndState, startsAtLastPoll, summarizeDefrost } from "./defrost-cycles";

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

  it("tells the end state only from the newest valid poll near the end (#2283 review)", () => {
    const end = Date.parse("2026-12-13T12:00:00Z");
    const poll = (offsetMs: number, value: number | null, quality = "valid") =>
      ({ captured_at: new Date(end - offsetMs).toISOString(), value, quality }) as never;
    // a defrost reading two hours before the end, then nothing: unknown, never «still running»
    expect(defrostEndState([poll(2 * 3600_000, 3)], end)).toBe("unknown");
    // defrost then cooling: the newest reading decides
    expect(defrostEndState([poll(90_000, 3), poll(30_000, 0)], end)).toBe("not_defrost");
    expect(defrostEndState([poll(30_000, 3)], end)).toBe("defrost");
    // an invalid newest poll does not count
    expect(defrostEndState([poll(30_000, null, "communication_error"), poll(500_000, 3)], end)).toBe(
      "unknown",
    );
  });

  it("counts a defrost that begins at the newest poll as a confirmed start (#2283 review)", () => {
    const base = Date.parse("2026-12-13T12:00:00Z");
    const poll = (index: number, value: number) =>
      ({
        event_id: `e${index}`,
        captured_at: new Date(base + index * 30_000).toISOString(),
        value,
        quality: "valid",
      }) as never;
    const samples = [poll(0, 0), poll(1, 0), poll(2, 3)];
    const range = { from: new Date(base), to: new Date(base + 120_000) };
    const timeline = buildDefrostTimeline(samples, range);
    expect(startsAtLastPoll(samples, timeline)).toBe(true);
    const summary = summarizeDefrost(timeline, startsAtLastPoll(samples, timeline));
    expect(summary.runCount).toBe(1);
    expect(summary.confirmedStarts).toBe(1);
    expect(summary.defrostMs).toBe(0); // no duration is invented after the newest poll
    // a defrost already reported at the previous poll is not a new start
    const continuing = [poll(0, 0), poll(1, 3), poll(2, 3)];
    expect(startsAtLastPoll(continuing, buildDefrostTimeline(continuing, range))).toBe(false);
  });
});
