import { describe, expect, it } from "vitest";

import {
  formatOutOfServiceUntil,
  isOutOfService,
  outOfServiceDeadlineAfterHours,
  outOfServiceDeadlineProblem,
  outOfServiceErrorText,
  outOfServiceState,
  outOfServiceUntilMs,
} from "./out-of-service";

const NOW = Date.parse("2026-12-10T10:00:00Z");
const HOUR = 3_600_000;

describe("out-of-service window (#2239)", () => {
  it("is active only while a readable deadline lies in the future", () => {
    expect(isOutOfService("2026-12-10T10:00:01Z", NOW)).toBe(true);
    expect(isOutOfService("2026-12-10T10:00:00Z", NOW)).toBe(false);
    expect(isOutOfService("2026-12-10T09:59:59Z", NOW)).toBe(false);
    expect(isOutOfService(null, NOW)).toBe(false);
    expect(isOutOfService(undefined, NOW)).toBe(false);
    expect(isOutOfService("", NOW)).toBe(false);
    expect(isOutOfService("not a date", NOW)).toBe(false);
  });

  it("reads an offset deadline as the same instant", () => {
    expect(outOfServiceUntilMs("2026-12-10T14:00:00+02:00")).toBe(Date.parse("2026-12-10T12:00:00Z"));
  });

  it("tells an older server from a cabinet without a window", () => {
    expect(outOfServiceState({}, NOW)).toEqual({ kind: "unsupported" });
    expect(outOfServiceState({ outOfServiceUntil: null }, NOW)).toEqual({ kind: "inactive" });
    expect(outOfServiceState({ outOfServiceUntil: "2026-12-10T09:00:00Z" }, NOW)).toEqual({
      kind: "inactive",
    });
    expect(outOfServiceState({ outOfServiceUntil: "2026-12-10T12:00:00Z" }, NOW)).toEqual({
      kind: "active",
      untilMs: NOW + 2 * HOUR,
    });
  });

  it("ends by itself when the clock passes the deadline", () => {
    const equipment = { outOfServiceUntil: "2026-12-10T10:00:30Z" };
    expect(outOfServiceState(equipment, NOW).kind).toBe("active");
    expect(outOfServiceState(equipment, NOW + 30_000).kind).toBe("inactive");
  });

  it("names why a chosen deadline cannot be sent", () => {
    expect(outOfServiceDeadlineProblem(null, NOW)).toBe("invalid");
    expect(outOfServiceDeadlineProblem(Number.NaN, NOW)).toBe("invalid");
    expect(outOfServiceDeadlineProblem(NOW, NOW)).toBe("past");
    expect(outOfServiceDeadlineProblem(NOW - 1, NOW)).toBe("past");
    expect(outOfServiceDeadlineProblem(NOW + 30 * 24 * HOUR, NOW)).toBeNull();
    expect(outOfServiceDeadlineProblem(NOW + 30 * 24 * HOUR + 1, NOW)).toBe("too_far");
    expect(outOfServiceDeadlineProblem(NOW + HOUR, NOW)).toBeNull();
  });

  it("builds the deadline of a preset in UTC", () => {
    expect(outOfServiceDeadlineAfterHours(NOW, 4)).toBe("2026-12-10T14:00:00.000Z");
  });

  it("writes the end as a time today and with the date on another day", () => {
    expect(formatOutOfServiceUntil(Date.parse("2026-12-10T12:30:00Z"), NOW, "UTC")).toBe("до 12:30");
    expect(formatOutOfServiceUntil(Date.parse("2026-12-12T07:05:00Z"), NOW, "UTC")).toBe("до 12.12, 07:05");
    // 23:30 UTC is already the next day in Kyiv
    expect(formatOutOfServiceUntil(Date.parse("2026-12-10T23:30:00Z"), NOW, "Europe/Kyiv")).toBe(
      "до 11.12, 01:30",
    );
  });

  it("explains refusals in operator words", () => {
    expect(outOfServiceErrorText("equipment_version_conflict", 409)).toContain("змінив хтось інший");
    expect(outOfServiceErrorText("permission_denied", 403)).toContain("Недостатньо прав");
    expect(outOfServiceErrorText("request_failed", 404)).toContain("ще не підтримує");
    expect(outOfServiceErrorText("request_failed", null)).toContain("Немає з’єднання");
    expect(outOfServiceErrorText("equipment_out_of_service_window_invalid", 422)).toContain("в майбутньому");
    expect(outOfServiceErrorText(undefined, 500)).toBe("Режим не змінено. Повторіть дію.");
  });
});
