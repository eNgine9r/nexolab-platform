import { describe, expect, it } from "vitest";

import { sessionHistoryWindow, TERMINAL_SESSION_STATES } from "./session-history-window";

const at = (value: string) => Date.parse(value);

describe("session history window (#1931)", () => {
  it("covers a finished session from start to completion, also long after it ended", () => {
    const window = sessionHistoryWindow(
      { started_at: "2026-11-01T08:00:00Z", completed_at: "2026-11-04T08:00:00Z", cancelled_at: null },
      at("2026-11-30T12:00:00Z"),
    );
    expect(window).toEqual({ fromMs: at("2026-11-01T08:00:00Z"), toMs: at("2026-11-04T08:00:00Z") });
  });

  it("runs to now for a running session longer than a day, and ends at cancellation", () => {
    expect(
      sessionHistoryWindow(
        { started_at: "2026-11-27T08:00:00Z", completed_at: null, cancelled_at: null },
        at("2026-11-30T12:00:00Z"),
      ),
    ).toEqual({ fromMs: at("2026-11-27T08:00:00Z"), toMs: at("2026-11-30T12:00:00Z") });
    expect(
      sessionHistoryWindow(
        { started_at: "2026-11-27T08:00:00Z", completed_at: null, cancelled_at: "2026-11-27T09:00:00Z" },
        at("2026-11-30T12:00:00Z"),
      )?.toMs,
    ).toBe(at("2026-11-27T09:00:00Z"));
  });

  it("gives a session that ended in its start second a non-empty window (the API needs from < to)", () => {
    const window = sessionHistoryWindow(
      { started_at: "2026-11-01T08:00:00Z", completed_at: "2026-11-01T08:00:00Z", cancelled_at: null },
      at("2026-11-30T12:00:00Z"),
    );
    expect(window!.toMs - window!.fromMs).toBe(1_000);
  });

  it("has no window before the start, and polling stops only in terminal states", () => {
    expect(sessionHistoryWindow({ started_at: null, completed_at: null, cancelled_at: null }, 0)).toBeNull();
    expect([...TERMINAL_SESSION_STATES].sort()).toEqual(["archived", "cancelled", "completed"]);
  });
});
