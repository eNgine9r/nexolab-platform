import { describe, expect, it } from "vitest";

import { defrostEndState, summarizeDefrost } from "./defrost-cycles";

const MIN = 60_000;
const BASE = Date.parse("2026-12-13T00:00:00Z");
const COOLING = 0;
const DEFROST = 3;

/** One poll every 30 s; `null` is a communication error, `undefined` a silent gap (no poll at all). */
function polls(states: (number | null | undefined)[]) {
  return states.flatMap((state, index) =>
    state === undefined
      ? []
      : [
          {
            event_id: `e${index}`,
            captured_at: new Date(BASE + index * 30_000).toISOString(),
            value: state,
            quality: state === null ? "communication_error" : "valid",
          } as never,
        ],
  );
}

function summary(states: (number | null | undefined)[]) {
  return summarizeDefrost(polls(states), {
    from: new Date(BASE),
    to: new Date(BASE + states.length * 30_000),
  });
}

describe("summarizeDefrost (#2283, AI-06)", () => {
  it("counts a defrost seen to begin after a reported cooling state as a confirmed start", () => {
    const result = summary([COOLING, DEFROST, DEFROST, COOLING, COOLING, DEFROST, DEFROST, DEFROST, COOLING]);
    expect(result).toMatchObject({
      status: "available",
      runCount: 2,
      confirmedStarts: 2,
      unconfirmedRuns: 0,
      measuredRuns: 2,
      defrostMs: 2.5 * MIN,
      knownMs: 4 * MIN,
      longestRunMs: 1.5 * MIN,
      averageRunMs: 1.25 * MIN,
    });
  });

  it("never confirms a run whose beginning was not seen", () => {
    // at the start of the period, and after a silent gap
    const result = summary([
      DEFROST,
      DEFROST,
      COOLING,
      undefined,
      undefined,
      undefined,
      undefined,
      DEFROST,
      DEFROST,
    ]);
    expect(result).toMatchObject({ runCount: 2, confirmedStarts: 0, unconfirmedRuns: 2 });
  });

  it("keeps an observed start followed by an invalid poll, without a duration for the missing data (#2283 review)", () => {
    // cooling -> defrost -> communication error -> cooling -> cooling
    const result = summary([COOLING, DEFROST, null, COOLING, COOLING]);
    expect(result).toMatchObject({
      runCount: 1,
      confirmedStarts: 1,
      defrostMs: 0,
      measuredRuns: 0,
      longestRunMs: null,
    });
  });

  it("counts a defrost that begins at the newest poll as a confirmed start (#2283 review)", () => {
    const result = summary([COOLING, COOLING, DEFROST]);
    expect(result).toMatchObject({ runCount: 1, confirmedStarts: 1, defrostMs: 0 });
    // a defrost already reported at the previous poll is not a new start
    expect(summary([COOLING, DEFROST, DEFROST])).toMatchObject({ runCount: 1, confirmedStarts: 1 });
  });

  it("splits a defrost interrupted by an invalid poll and does not count unknown time", () => {
    const result = summary([COOLING, DEFROST, DEFROST, null, DEFROST, DEFROST]);
    expect(result).toMatchObject({ runCount: 2, confirmedStarts: 1, unconfirmedRuns: 1 });
    // known time: 0-30 s, 30-60 s and 120-150 s; the pairs touching the invalid poll are unknown
    expect(result.knownMs).toBe(1.5 * MIN);
    expect(result.defrostMs).toBe(1 * MIN);
  });

  it("is unavailable without any reported state", () => {
    expect(summary([])).toMatchObject({ status: "unavailable", runCount: 0, longestRunMs: null });
    expect(summary([null, null])).toMatchObject({ status: "unavailable", runCount: 0 });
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
});
