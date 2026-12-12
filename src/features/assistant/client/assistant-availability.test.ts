import { describe, expect, it } from "vitest";

import { assistantEnabled } from "./assistant-availability";

describe("AI assistant switch (#2288)", () => {
  it("is on only for an explicit «on»", () => {
    expect(assistantEnabled("on")).toBe(true);
    expect(assistantEnabled(" ON ")).toBe(true);
    for (const value of [undefined, "", "off", "true", "1", "yes", "enabled"]) {
      expect(assistantEnabled(value), String(value)).toBe(false);
    }
  });
});
