import { describe, expect, it } from "vitest";

import type { AssistantReply } from "../orchestration/orchestrate";

import {
  answerTextForCopy,
  chartEquipmentId,
  DRAFT_CONCLUSION_NOTICE,
  evidenceFilename,
  evidenceTables,
  isDraftConclusion,
  sheetRows,
  tablesToCsv,
  tableToCsv,
  tableToText,
} from "./assistant-evidence";

type Evidence = AssistantReply["evidence"];

function reply(evidence: Evidence, overrides: Partial<AssistantReply> = {}): AssistantReply {
  return {
    mode: "answer",
    source: "fast_mode",
    plan: { intent: "temperature_statistics" } as AssistantReply["plan"],
    text: "",
    facts: [],
    explanation: null,
    fallback: null,
    evidence,
    conversation: { version: 1, turns: [] },
    ...overrides,
  };
}

const STATISTICS: Evidence = [
  { tool: "list_equipment", params: {}, result: { items: [{ id: "cab-1", name: "CoolesSlim VCC L1250" }] } },
  {
    tool: "get_temperature_statistics",
    params: { equipmentId: "cab-1", timeRange: { type: "relative", hours: 24 } },
    result: {
      status: "available",
      items: [
        {
          compactLabel: "115-2",
          unit: "degC",
          minimum: -0.04,
          maximum: 7.25,
          average: 3.5,
          validCount: 8600,
          invalidCount: 40,
          provenance: {
            period: { label: "останні 24 години" },
            recordCount: 8640,
            coveragePercent: 99.2,
            gapCount: 2,
            gapTotalSeconds: 120,
          },
        },
      ],
    },
  },
];

const READINGS_PLAN = { plan: { intent: "current_readings", sensorRef: null } as AssistantReply["plan"] };

describe("assistant evidence views (#2285, AI-08)", () => {
  it("builds tables from the tool results with the answers' number rule, coverage and gaps", () => {
    const [table] = evidenceTables(reply(STATISTICS));
    expect(table.title).toBe("Статистика температури · останні 24 години");
    expect(table.columns).toEqual([
      "Датчик",
      "Мін",
      "Макс",
      "Середнє",
      "Одиниця",
      "Записів",
      "Покриття, %",
      "Пропусків",
    ]);
    // -0.04 is «0.0», never «-0.0»; 7.25 is «7.3» as in the text answer
    expect(table.rows).toEqual([["115-2", "0.0", "7.3", "3.5", "°C", "8640", "99.2", "2"]]);
  });

  it("never shows a stale reading as a current value", () => {
    const [table] = evidenceTables(
      reply(
        [
          {
            tool: "get_current_readings",
            params: { equipmentId: "cab-1" },
            result: {
              items: [
                {
                  compactLabel: "115-1",
                  value: 4.24,
                  unit: "degC",
                  fresh: true,
                  capturedAt: "2026-12-11T11:59:55Z",
                },
                {
                  compactLabel: "115-3",
                  value: 9.1,
                  unit: "degC",
                  fresh: false,
                  quality: "stale",
                  capturedAt: "2026-12-10T08:00:00Z",
                },
                // a bound sensor without any sample (#2285 review)
                {
                  compactLabel: "115-4",
                  value: null,
                  unit: "degC",
                  fresh: false,
                  quality: "no-data",
                  capturedAt: null,
                },
              ],
            },
          },
        ],
        READINGS_PLAN,
      ),
    );
    expect(table.rows[0]).toEqual(["115-1", "4.2", "°C", "актуальне", "11.12.2026 13:59:55"]);
    expect(table.rows[1].slice(0, 4)).toEqual(["115-3", "", "°C", "застаріле"]);
    expect(table.rows[2].slice(0, 4)).toEqual(["115-4", "", "°C", "немає даних"]);
  });

  it("shows no evidence for a refusal, a clarification or an unavailable answer", () => {
    for (const mode of ["refusal", "clarification", "unavailable", "not_supported"] as const) {
      expect(evidenceTables(reply(STATISTICS, { mode }))).toEqual([]);
      expect(chartEquipmentId(reply(STATISTICS, { mode }))).toBeNull();
    }
  });

  it("writes CSV that a spreadsheet cannot run as a formula, and keeps negative numbers numeric", () => {
    const table = {
      title: "t",
      columns: ["Датчик", "Мін"],
      rows: [
        ['=HYPERLINK("x")', "-0.6"],
        ["+cmd", "1.0"],
        ['a "quoted", name', "2.0"],
      ],
    };
    expect(tableToCsv(table).split("\r\n")).toEqual([
      "Датчик,Мін",
      `"'=HYPERLINK(""x"")",-0.6`,
      "'+cmd,1.0",
      '"a ""quoted"", name",2.0',
    ]);
    const file = tablesToCsv([table, { ...table, title: "second" }]);
    expect(file.startsWith("\uFEFFt\r\n")).toBe(true);
    expect(file.match(/\uFEFF/gu)).toHaveLength(1);
    expect(tableToText(table).split("\n").slice(0, 2)).toEqual(["t", "Датчик\tМін"]);
    // pasted cells are neutralised too, and negative numbers stay numbers (#2285 review)
    expect(tableToText(table).split("\n")[2]).toBe(`'=HYPERLINK("x")\t-0.6`);
    expect(tableToText(table).split("\n")[3]).toBe("'+cmd\t1.0");
  });

  it("links the cabinet the answer read, names files without user data and marks a conclusion as a draft", () => {
    expect(chartEquipmentId(reply(STATISTICS))).toBe("cab-1");
    // a sensor found in the second cabinet searched: the link opens that cabinet (#2285 review)
    expect(
      chartEquipmentId(
        reply([
          { tool: "list_equipment", params: {}, result: { items: [] } },
          { tool: "get_current_readings", params: { equipmentId: "cab-1" }, result: { items: [] } },
          { tool: "get_current_readings", params: { equipmentId: "cab-2" }, result: { items: [] } },
        ]),
      ),
    ).toBe("cab-2");
    expect(evidenceFilename("csv", new Date(2026, 11, 11, 14, 5))).toBe("assistant-2026-12-11-1405.csv");
    expect(isDraftConclusion(reply([], { plan: { intent: "conclusion" } as AssistantReply["plan"] }))).toBe(
      true,
    );
    expect(isDraftConclusion(reply([], { plan: { intent: "analysis" } as AssistantReply["plan"] }))).toBe(
      false,
    );
  });

  it("shows only the reads of the answer, never the search through other cabinets (#2285 review)", () => {
    const search: Evidence = [
      { tool: "list_equipment", params: {}, result: { items: [] } },
      {
        tool: "get_current_readings",
        params: { equipmentId: "cab-1" },
        result: { items: [{ compactLabel: "200-1", value: 1, unit: "degC", fresh: true }] },
      },
      {
        tool: "get_current_readings",
        params: { equipmentId: "cab-2" },
        result: {
          items: [
            { compactLabel: "115-1", value: 4.24, unit: "degC", fresh: true },
            { compactLabel: "115-2", value: 5, unit: "degC", fresh: true },
          ],
        },
      },
    ];
    const tables = evidenceTables(
      reply(search, { plan: { intent: "current_reading", sensorRef: "115-1" } as AssistantReply["plan"] }),
    );
    expect(tables).toHaveLength(1);
    expect(tables[0].rows.map((row) => row[0])).toEqual(["115-1"]);
    // a statistics answer shows its statistics, not the readings used to find its channels
    expect(evidenceTables(reply([...search, ...STATISTICS.slice(1)])).map((table) => table.title)).toEqual([
      "Статистика температури · останні 24 години",
    ]);
  });

  it("keeps each row's own period when a sensor joined the cabinet during it (#2285 review)", () => {
    const [table] = evidenceTables(
      reply([
        {
          tool: "get_temperature_statistics",
          params: { equipmentId: "cab-1" },
          result: {
            items: [
              {
                compactLabel: "115-1",
                minimum: 1,
                maximum: 2,
                average: 1.5,
                provenance: { period: { label: "останні 24 години" } },
              },
              {
                compactLabel: "115-2",
                minimum: 3,
                maximum: 4,
                average: 3.5,
                provenance: {
                  period: { label: "з 11.12 10:00" },
                  boundToEquipmentSince: "2026-12-11T08:00:00Z",
                },
              },
            ],
          },
        },
      ]),
    );
    expect(table.title).toBe("Статистика температури");
    expect(table.columns.slice(0, 3)).toEqual(["Датчик", "Період", "На обладнанні з"]);
    expect(table.rows[0].slice(0, 3)).toEqual(["115-1", "останні 24 години", ""]);
    expect(table.rows[1].slice(0, 3)).toEqual(["115-2", "з 11.12 10:00", "11.12.2026 10:00:00"]);
  });

  it("shows only the quantity a reading answer asked for (#2285 review)", () => {
    const [table] = evidenceTables(
      reply(
        [
          {
            tool: "get_current_readings",
            params: { equipmentId: "cab-1" },
            result: {
              items: [
                { compactLabel: "115-1", metric: "temperature", value: 4.2, unit: "degC", fresh: true },
                { compactLabel: "P-1", metric: "pressure.suction", value: 1.8, unit: "bar", fresh: true },
              ],
            },
          },
        ],
        {
          plan: { intent: "current_readings", metric: "pressure", sensorRef: null } as AssistantReply["plan"],
        },
      ),
    );
    expect(table.rows.map((row) => row[0])).toEqual(["P-1"]);
  });

  it("keeps the shared period in every exported row (#2285 review)", () => {
    const [table] = evidenceTables(reply(STATISTICS));
    expect(table.period).toBe("останні 24 години");
    const rows = sheetRows(table);
    expect(rows[0].slice(0, 2)).toEqual(["Період", "Датчик"]);
    expect(rows[1].slice(0, 2)).toEqual(["останні 24 години", "115-2"]);
  });

  it("keeps the draft warning of a conclusion in copied text and in CSV (#2285 review)", () => {
    const conclusion = reply([], {
      text: "Висновок: …",
      plan: { intent: "conclusion" } as AssistantReply["plan"],
    });
    expect(answerTextForCopy(conclusion).startsWith(DRAFT_CONCLUSION_NOTICE)).toBe(true);
    expect(answerTextForCopy(reply([], { text: "Відповідь" }))).toBe("Відповідь");
    const [table] = evidenceTables(reply(STATISTICS));
    expect(tablesToCsv([table], DRAFT_CONCLUSION_NOTICE).split("\r\n")[0]).toContain("Чернетка");
    expect(tablesToCsv([table]).split("\r\n")[0]).not.toContain("Чернетка");
  });

  it("shows the compressor duty as computed values, never as readings (#2283, AI-06)", () => {
    const runtime = {
      status: "available",
      dutyPercent: 49.965,
      coveragePercent: 99.93,
      runningSeconds: 43_140,
      observedSeconds: 86_340,
      startCount: 2,
      continuityBreaks: 0,
      provenance: { period: { label: "останні 24 години" }, recordCount: 1440, boundToEquipmentSince: null },
    };
    const [table] = evidenceTables(
      reply([{ tool: "get_compressor_runtime", params: { equipmentId: "cab-1" }, result: runtime }], {
        plan: { intent: "compressor_runtime" } as AssistantReply["plan"],
      }),
    );
    expect(table.title).toBe("Робочий час компресора · останні 24 години");
    expect(table.columns).toEqual(["Показник", "Значення"]);
    expect(table.rows).toEqual([
      ["Kwork, %", "50.0"],
      ["Покриття даних, %", "99.9"],
      ["Час роботи, с", "43140"],
      ["Час спостереження, с", "86340"],
      ["Пусків", "2"],
      ["Розривів даних", "0"],
      ["Записів", "1440"],
    ]);
    const unavailable = evidenceTables(
      reply([
        {
          tool: "get_compressor_runtime",
          params: { equipmentId: "cab-1" },
          result: { status: "unavailable" },
        },
      ]),
    );
    expect(unavailable).toEqual([]);
  });

  it("shows derived values over a period as the statistics of the server's moments (#2283, AI-06)", () => {
    const result = {
      status: "available",
      stepMinutes: 30,
      provenance: { period: { label: "останні 24 години" } },
      items: [
        {
          circuit: "Контур A",
          metrics: [
            {
              metric: "refrigeration.superheat",
              unit: "K",
              minimum: 5.1,
              maximum: 9.84,
              average: 7.234,
              availableMoments: 47,
              moments: 49,
            },
            {
              metric: "refrigeration.subcooling",
              unit: "K",
              minimum: null,
              maximum: null,
              average: null,
              availableMoments: 0,
              moments: 49,
            },
          ],
        },
      ],
    };
    const [table] = evidenceTables(
      reply([
        {
          tool: "get_refrigeration_metrics_period",
          params: { equipmentId: "cab-1", timeRange: { type: "relative", hours: 24 } },
          result,
        },
      ]),
    );
    expect(table.title).toBe("Термодинаміка контуру за період · останні 24 години · крок 30 хв");
    expect(table.columns).toEqual([
      "Контур",
      "Величина",
      "Мін",
      "Макс",
      "Середнє",
      "Одиниця",
      "Моменти зі значенням",
    ]);
    expect(table.rows).toEqual([
      ["Контур A", "Перегрів", "5.1", "9.8", "7.2", "K", "47 з 49"],
      // no value at any moment: empty cells, never a number
      ["Контур A", "Переохолодження", "", "", "", "K", "0 з 49"],
    ]);
    expect(
      evidenceTables(
        reply([
          {
            tool: "get_refrigeration_metrics_period",
            params: { equipmentId: "cab-1" },
            result: { status: "unavailable", items: [] },
          },
        ]),
      ),
    ).toEqual([]);
  });

  it("shows a count as counted, matching and excluded readings per sensor (#2440, AI-06)", () => {
    const counts = (valid: number, matches: number | null, invalidRecords = 0, duplicateRecords = 0) => ({
      records: valid + invalidRecords + duplicateRecords,
      valid,
      invalidRecords,
      duplicateRecords,
      matches,
    });
    const result = {
      status: "available",
      items: [
        {
          compactLabel: "115-1",
          unit: "degC",
          counts: counts(8640, 12, 3, 1),
          provenance: { period: { label: "останні 24 години" }, coveragePercent: 99.5 },
        },
        {
          compactLabel: "115-2",
          unit: "degC",
          counts: counts(8640, 0),
          provenance: { period: { label: "останні 24 години" }, coveragePercent: 100 },
        },
      ],
    };
    const [table] = evidenceTables(
      reply([{ tool: "count_temperature_samples", params: { equipmentId: "cab-1" }, result }]),
    );
    expect(table.title).toBe("Кількість замірів температури · останні 24 години");
    expect(table.columns).toEqual([
      "Датчик",
      "Дійсних замірів",
      "За умовою",
      "Недійсних (не враховано)",
      "Повторів часу",
      "Одиниця",
      "Покриття, %",
    ]);
    expect(table.rows).toEqual([
      ["115-1", "8640", "12", "3", "1", "°C", "99.5"],
      ["115-2", "8640", "0", "0", "0", "°C", "100.0"],
    ]);
    // without a condition there is no «За умовою» column
    const [plain] = evidenceTables(
      reply([
        {
          tool: "count_temperature_samples",
          params: { equipmentId: "cab-1" },
          result: { ...result, items: [{ ...result.items[0], counts: counts(8640, null) }] },
        },
      ]),
    );
    expect(plain.columns).not.toContain("За умовою");
  });

  it("adds no period column when no row reports a period", () => {
    const [table] = evidenceTables(
      reply([
        {
          tool: "get_temperature_statistics",
          params: { equipmentId: "cab-1" },
          result: { items: [{ compactLabel: "115-2", minimum: -0.6, maximum: 7.25, average: 3.5 }] },
        },
      ]),
    );
    expect(table.title).toBe("Статистика температури");
    expect(table.columns[1]).toBe("Мін");
    expect(table.period).toBeUndefined();
  });
});
