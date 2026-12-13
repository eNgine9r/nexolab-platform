import { describe, expect, it } from "vitest";

import { ruleConclusionLines, ruleFindings } from "./rule-conclusions";

const item = (
  compactLabel: string,
  average: number | null,
  quality: { coverage?: number; gaps?: number; gapSeconds?: number; valid?: number; invalid?: number } = {},
) => ({
  channelId: `rs485:${compactLabel}`,
  compactLabel,
  metric: "temperature",
  unit: "degC",
  average,
  validCount: quality.valid ?? 2880,
  invalidCount: quality.invalid ?? 0,
  provenance: {
    recordCount: (quality.valid ?? 2880) + (quality.invalid ?? 0),
    coveragePercent: quality.coverage ?? 100,
    gapCount: quality.gaps ?? 0,
    gapTotalSeconds: quality.gapSeconds ?? 0,
  },
});

const evidence = (items: ReturnType<typeof item>[]) => [
  { tool: "get_temperature_statistics", params: {}, result: { status: "available", items } },
  { tool: "get_data_quality", params: {}, result: { status: "available", items } },
];

describe("rule-based engineering conclusions without a model (#2283, AI-06)", () => {
  it("says the data are complete and that the regime is not judged without limits", () => {
    const lines = ruleConclusionLines(evidence([item("115-1", 4.04)]), "uk");
    expect(lines.join("\n")).toContain("Дані повні, недостовірних показів немає.");
    expect(lines.join("\n")).toContain("межі для цієї вітрини йому не задано");
  });

  it("finds gaps on every sensor as a likely common cause, with measured data and a hypothesis", () => {
    const findings = ruleFindings(
      evidence([
        item("115-1", 4.04, { coverage: 87, gaps: 2, gapSeconds: 3900 }),
        item("115-2", 3.5, { coverage: 90, gaps: 1, gapSeconds: 600 }),
      ]),
      "uk",
    );
    const gaps = findings.find((finding) => finding.observation === "Дані за період неповні.")!;
    expect(gaps.data).toBe(
      "115-1: покриття 87%, пропусків 2 (разом 1 год 5 хв); 115-2: покриття 90%, пропусків 1 (разом 10 хв 0 с)",
    );
    expect(gaps.causes).toContain("спільна причина");
    expect(gaps.confidence).toContain("гіпотеза");
    expect(gaps.actions).toContain("не відновлюються й не підставляються");
  });

  it("points at the sensors themselves when only some have gaps, and counts invalid and silent sensors", () => {
    const findings = ruleFindings(
      evidence([
        item("115-1", 4.04, { gaps: 1, gapSeconds: 120 }),
        item("115-2", 3.5, { invalid: 12, valid: 2868 }),
        item("115-3", null, { valid: 0, invalid: 0 }),
      ]),
      "uk",
    );
    expect(findings.map((finding) => finding.observation)).toEqual([
      "Частина датчиків не має жодного достовірного показу за період.",
      "Дані за період неповні.",
      "Є недостовірні покази.",
      "Різниця середніх температур між датчиками 0.5 K.",
    ]);
    expect(findings[1].causes).toContain("лише в частини датчиків");
    expect(findings[2].data).toBe("115-2: недостовірних 12 із 2880");
  });

  it("states the spread of averages as measured numbers that agree with the shown values", () => {
    const [spread] = ruleFindings(
      evidence([item("115-1", 4.05), item("115-2", 3.5), item("115-3", -0.04)]),
      "uk",
    );
    // 4.05 is shown as 4.0 (one decimal); the difference uses the shown values
    expect(spread.observation).toBe("Різниця середніх температур між датчиками 4.0 K.");
    expect(spread.data).toBe("найвища середня — 115-1 (4.0 °C), найнижча — 115-3 (0.0 °C)");
    expect(spread.confidence).toContain("асистент не оцінює");
    expect(spread.actions).toContain("не змінює");
  });

  it("never calls data complete without a measured coverage of the whole period (#2426 review)", () => {
    const unknown = {
      ...item("115-1", 4.04),
      provenance: { recordCount: 2880, coveragePercent: null, gapCount: 0 },
    };
    const text = ruleConclusionLines(evidence([unknown as never]), "uk").join("\n");
    expect(text).toContain("Повноту даних не підтверджено: покриття невідоме для 115-1.");
    expect(text).not.toContain("Дані повні");

    const late = item("115-2", 3.5);
    late.provenance = {
      ...late.provenance,
      boundToEquipmentSince: "2026-12-11T08:00:00.000Z",
    } as typeof late.provenance;
    const bound = ruleConclusionLines(evidence([late]), "uk").join("\n");
    expect(bound).toContain("Частину датчиків прив’язано до вітрини всередині періоду.");
    expect(bound).toContain("115-2: дані з 11.12, 10:00");
    expect(bound).not.toContain("Дані повні");

    const statisticsOnly = ruleConclusionLines(
      [{ tool: "get_temperature_statistics", params: {}, result: { items: [item("115-1", 4.04)] } }],
      "uk",
    ).join("\n");
    expect(statisticsOnly).toContain("Якість даних за період не перевірено");
    expect(statisticsOnly).not.toContain("Дані повні");
  });

  it("adds nothing when the analysis read no measurements", () => {
    expect(
      ruleConclusionLines([{ tool: "list_equipment", params: {}, result: { items: [] } }], "uk"),
    ).toEqual([]);
  });

  it("never recommends an action on the equipment", () => {
    const text = ruleConclusionLines(
      evidence([
        item("115-1", 4.04, { coverage: 80, gaps: 3, gapSeconds: 7200, invalid: 4 }),
        item("115-2", 3.5),
      ]),
      "uk",
    ).join("\n");
    for (const forbidden of [
      /встанов/i,
      /уставк[уи] на/i,
      /увімкн/i,
      /вимкн(и|іть) компресор/i,
      /запиш/i,
      /Modbus/i,
    ]) {
      expect(text).not.toMatch(forbidden);
    }
  });
});
