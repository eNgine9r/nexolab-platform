import { describe, expect, it } from "vitest";

import { CHART_KEYBOARD_MIN_SPAN_MS, keyboardZoomDomain } from "./keyboard-zoom";

const HOUR = 3_600_000;
const full = { fromMs: 0, toMs: 24 * HOUR };

describe("keyboardZoomDomain (#2188)", () => {
  it("halves the interval around the cursor and keeps the cursor at the same place of the picture", () => {
    // the cursor stands a quarter into the picture and stays a quarter into it
    expect(keyboardZoomDomain("+", full, full, 6 * HOUR)).toEqual({ fromMs: 3 * HOUR, toMs: 15 * HOUR });
    expect(keyboardZoomDomain("=", full, full, 6 * HOUR)).toEqual({ fromMs: 3 * HOUR, toMs: 15 * HOUR });
  });

  it("zooms around the middle when there is no cursor or it is outside the picture", () => {
    expect(keyboardZoomDomain("+", full, full, null)).toEqual({ fromMs: 6 * HOUR, toMs: 18 * HOUR });
    const visible = { fromMs: 6 * HOUR, toMs: 18 * HOUR };
    expect(keyboardZoomDomain("+", visible, full, 20 * HOUR)).toEqual({ fromMs: 9 * HOUR, toMs: 15 * HOUR });
  });

  it("doubles the interval inside the loaded period and never leaves it", () => {
    const visible = { fromMs: 20 * HOUR, toMs: 23 * HOUR };
    // six hours around the cursor would end after the loaded period: the interval is moved back inside
    expect(keyboardZoomDomain("-", visible, full, 22 * HOUR)).toEqual({ fromMs: 18 * HOUR, toMs: 24 * HOUR });
    const early = { fromMs: 0, toMs: 2 * HOUR };
    expect(keyboardZoomDomain("_", early, full, 0)).toEqual({ fromMs: 0, toMs: 4 * HOUR });
    // a wider interval than the loaded period becomes the loaded period
    const wide = { fromMs: 2 * HOUR, toMs: 20 * HOUR };
    expect(keyboardZoomDomain("-", wide, full, null)).toEqual(full);
  });

  it("returns to the whole loaded period on zero", () => {
    expect(keyboardZoomDomain("0", { fromMs: 9 * HOUR, toMs: 15 * HOUR }, full, 10 * HOUR)).toEqual(full);
  });

  it("changes nothing when there is nothing to change", () => {
    expect(keyboardZoomDomain("0", full, full, null)).toBeNull();
    expect(keyboardZoomDomain("-", full, full, null)).toBeNull();
    expect(keyboardZoomDomain("a", full, full, null)).toBeNull();
    expect(keyboardZoomDomain("+", { fromMs: 5, toMs: 5 }, full, null)).toBeNull();
    // the closest zoom is one minute; an interval that is already shorter is left as it is
    const minute = { fromMs: 10 * HOUR, toMs: 10 * HOUR + CHART_KEYBOARD_MIN_SPAN_MS };
    expect(keyboardZoomDomain("+", minute, full, null)).toBeNull();
    const shorter = { fromMs: 10 * HOUR, toMs: 10 * HOUR + 20_000 };
    expect(keyboardZoomDomain("+", shorter, full, null)).toBeNull();
  });

  it("stops at one minute when the next half would be shorter", () => {
    const visible = { fromMs: 10 * HOUR, toMs: 10 * HOUR + 90_000 };
    const next = keyboardZoomDomain("+", visible, full, null);
    expect(next && next.toMs - next.fromMs).toBe(CHART_KEYBOARD_MIN_SPAN_MS);
  });
});
