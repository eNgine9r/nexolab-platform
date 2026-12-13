import { describe, expect, it } from "vitest";
import {
  candidateLifecycleText,
  probeModeText,
  scanScheduleText,
  scanStatusText,
  scanTriggerText,
} from "./discovery-operator-copy";

const LATIN_WORD = /[A-Za-z]{2,}/;

describe("discovery operator copy (#2213)", () => {
  it("names every scan state in words, without the internal code", () => {
    const texts = (["running", "completed", "cancelled", "failed"] as const).map(scanStatusText);
    expect(texts).toEqual([
      "Пошук триває",
      "Останній пошук завершено",
      "Останній пошук зупинено",
      "Останній пошук не вдався",
    ]);
    for (const text of texts) expect(LATIN_WORD.test(text)).toBe(false);
  });

  it("names every candidate state in Ukrainian", () => {
    const states = ["new", "reviewed", "matched_existing", "adopted", "ignored", "disappeared"] as const;
    const texts = states.map(candidateLifecycleText);
    expect(new Set(texts).size).toBe(states.length);
    for (const text of texts) expect(LATIN_WORD.test(text)).toBe(false);
  });

  it("says how a scan was started", () => {
    expect(scanTriggerText("manual")).toBe("вручну");
    expect(scanTriggerText("scheduled")).toBe("за розкладом");
  });

  it("describes the known probe and shows an unknown one as received", () => {
    expect(probeModeText("tcp-connect-only")).toBe("лише спроба з’єднання TCP");
    expect(probeModeText("something-new")).toBe("something-new");
  });

  it("says when the scheduled search is off", () => {
    expect(scanScheduleText(0)).toBe("вимкнено");
    expect(scanScheduleText(900)).toBe("кожні 900 с");
  });
});
