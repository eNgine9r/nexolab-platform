import { describe, expect, it } from "vitest";

import { noteFingerprint } from "./use-session-workspace";

describe("#2094 note idempotency scope", () => {
  it("is a short header-safe hash of the note text", () => {
    const long = "Температура в камері стабілізувалась.\nДругий рядок ".repeat(20);
    for (const text of ["Перевірено", long, "a"]) {
      expect(noteFingerprint(text)).toMatch(/^[0-9a-f]{8}$/);
    }
    expect(noteFingerprint("Перевірено")).toBe(noteFingerprint("Перевірено"));
    expect(noteFingerprint("Перевірено")).not.toBe(noteFingerprint("Перевірено!"));
  });
});
