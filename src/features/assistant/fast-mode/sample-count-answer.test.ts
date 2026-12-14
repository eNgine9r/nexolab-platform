import { describe, expect, it } from "vitest";

import { sampleCountText, type SampleCountItem } from "./sample-count-answer";
import { extractValuePredicate } from "./value-predicate";

function predicate(question: string) {
  const result = extractValuePredicate(question);
  if (!result || "problem" in result) throw new Error(question);
  return result.predicate;
}

function item(label: string, valid: number, matches: number | null, extra: Partial<SampleCountItem> = {}) {
  return {
    compactLabel: label,
    unit: "degC",
    counts: { records: valid, valid, invalidRecords: 0, duplicateRecords: 0, matches },
    provenance: { coveragePercent: 100 },
    ...extra,
  };
}

const HEADER = "CoolesSlim VCC L1250 · останні 24 години";

describe("the answer to a measurement count (#2440, AI-06)", () => {
  it("states the condition, the total, the matching count and share per sensor and overall", () => {
    const labels = ["115-1", "115-2", "115-3", "120-1", "120-2", "120-3"];
    const answer = sampleCountText(
      { status: "available", items: labels.map((label) => item(label, 8640, 0)) },
      predicate("температура була 25 градусів"),
      HEADER,
      "uk",
    );
    expect(answer.mode).toBe("answer");
    expect(answer.text.split("\n").slice(0, 4)).toEqual([
      HEADER,
      "Умова: t = 25 °C (збережене значення, без округлення)",
      "Усього: 51840 дійсних замірів (6 датчиків); за умовою: 0 (0.0%)",
      "115-1: 8640, за умовою 0 (0.0%); покриття 100%",
    ]);
    expect(answer.text).toContain("Тривалість і кількість епізодів не оцінюються.");
  });

  it("counts without a condition and names what was excluded", () => {
    const answer = sampleCountText(
      {
        status: "available",
        items: [
          item("115-1", 8638, null, {
            counts: { records: 8645, valid: 8638, invalidRecords: 5, duplicateRecords: 2, matches: null },
          }),
          // #2447 review: a series stored in another unit has no °C reading to count; its rows are counted apart (the
          // count is labelled with the unit it counted, °C)
          item("115-2", 0, null, {
            unit: "degC",
            counts: {
              records: 100,
              valid: 0,
              invalidRecords: 0,
              duplicateRecords: 0,
              matches: null,
              otherUnitRecords: 100,
            },
          }),
        ],
        joinedAfterPeriod: ["120-4"],
      },
      null,
      HEADER,
      "uk",
    );
    expect(answer.text).not.toContain("Умова");
    expect(answer.text).toContain("Усього: 8638 дійсних замірів (1 датчик)");
    expect(answer.text).toContain(
      "Відкинуто: недійсних записів 5 (не враховано); повторів тієї ж мітки часу 2 (кожна мітка рахується один раз); записів в іншій одиниці 100 (не порівнювались з умовою в °C)",
    );
    // another unit is never added to the °C total
    expect(answer.text).toContain(
      "Не входять у підсумок: 115-2 (інша одиниця), 120-4 (прив’язаний після періоду)",
    );
  });

  it("gives no number when the count is refused or empty", () => {
    const tooMany = sampleCountText(
      {
        status: "unavailable",
        reason: "too many readings in the period for one answer; choose a shorter period",
        items: [],
      },
      predicate("вище 8 °C"),
      HEADER,
      "uk",
    );
    expect(tooMany.mode).toBe("unavailable");
    expect(tooMany.text).toContain("Частковий підсумок не наводиться.");
    const empty = sampleCountText({ status: "unavailable", items: [] }, null, HEADER, "en");
    expect(empty.mode).toBe("unavailable");
    expect(empty.text).toContain("No count is made up.");
    expect(empty.text).not.toMatch(/Total/);
  });

  it("answers in English with the same facts", () => {
    const answer = sampleCountText(
      { status: "available", items: [item("115-1", 8640, 432)] },
      predicate("below -2 °C"),
      "CoolesSlim VCC L1250 · last 24 hours",
      "en",
    );
    expect(answer.text).toContain("Condition: t < -2 °C");
    expect(answer.text).toContain("Total: 8640 valid readings (1 sensor); matching: 432 (5.0%)");
  });
});
