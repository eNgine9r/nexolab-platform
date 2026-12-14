import { describe, expect, it } from "vitest";

import { parseQuery, type ParseContext } from "../fast-mode/parse-query";

import { checkExplanation, numberTokens } from "./numeric-fidelity";
import { validatePlan, validateTimeRange } from "./plan-schema";

const CONTEXT: ParseContext = {
  equipment: [{ name: "CoolesSlim VCC L1250", aliases: ["CoolesSlim", "вітрина"] }],
  now: new Date("2026-12-11T12:00:00.000Z"),
  timeZone: "Europe/Kyiv",
};

/** The same data with keys in one order, so the comparison does not depend on how the copy was built. */
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value)
        .filter(([, item]) => item !== undefined)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([key, item]) => [key, canonical(item)]),
    );
  }
  return value;
}

describe("plan schema (#2282, AI-05)", () => {
  it("accepts every plan Fast Mode makes, as a copy", () => {
    for (const question of [
      "Яка максимальна температура вітрини за добу?",
      "average temperature of CoolesSlim yesterday",
      "Порівняй сьогоднішні показники вітрини з учорашніми",
      "Покажи історію тривог за тиждень",
      "temperature and pressure of CoolesSlim",
      "Проаналізуй останні 24 години",
      "median temperature of CoolesSlim yesterday",
      // #2440: a count with its condition
      "Скільки замірів вітрини вище 5,5 °C за 6 годин?",
      "Скільки замірів вітрини між 2 і 4 °C за добу?",
    ]) {
      const plan = parseQuery(question, CONTEXT);
      const copy = validatePlan(JSON.parse(JSON.stringify(plan)));
      expect(canonical(copy), question).toEqual(canonical(plan));
      expect(copy).not.toBe(plan);
    }
  });

  it("refuses unknown keys, values and oversized or impossible fields", () => {
    const plan = JSON.parse(
      JSON.stringify(parseQuery("Яка максимальна температура вітрини за добу?", CONTEXT)),
    );
    const bell = String.fromCharCode(7);
    for (const bad of [
      null,
      [],
      "plan",
      { ...plan, tool: "write_register" },
      { ...plan, intent: "write_register" },
      { ...plan, lang: "ru" },
      { ...plan, metric: "humidity" },
      { ...plan, aggregation: ["maximum", "maximum"] },
      { ...plan, aggregation: ["median"] },
      { ...plan, equipmentRef: "x".repeat(81) },
      { ...plan, equipmentRef: `CoolesSlim${bell}` },
      { ...plan, sensorRef: "" },
      { ...plan, reason: 5 },
      { ...plan, assumedPeriod: "no" },
      { ...plan, quantities: ["temperature", "energy"] },
      { ...plan, unsupported: ["everything"] },
      { ...plan, timeRange: { type: "relative", hours: 745 } },
      { ...plan, timeRange: { type: "relative", hours: -1 } },
      { ...plan, timeRange: { type: "relative", hours: 1, from: "x" } },
      {
        ...plan,
        timeRange: { type: "absolute", from: "2026-12-10T00:00:00Z", to: "2026-12-09T00:00:00Z", label: "x" },
      },
      {
        ...plan,
        timeRange: { type: "absolute", from: "2026-10-01T00:00:00Z", to: "2026-12-01T00:00:00Z", label: "x" },
      },
      { ...plan, timeRange: { type: "absolute", from: "yesterday", to: "2026-12-01T00:00:00Z", label: "x" } },
      Object.assign(Object.create({ polluted: true }), plan),
    ]) {
      expect(validatePlan(bad), JSON.stringify(bad)?.slice(0, 120)).toBeNull();
    }
  });

  it("keeps a count's condition only on a count, and only a well-formed one (#2440)", () => {
    const counted = JSON.parse(
      JSON.stringify(parseQuery("Скільки замірів вітрини вище 8 °C за добу?", CONTEXT)),
    );
    expect(validatePlan(counted)?.predicate).toMatchObject({ comparator: "gt", value: 8, unit: "degC" });
    const average = JSON.parse(
      JSON.stringify(parseQuery("average temperature of CoolesSlim yesterday", CONTEXT)),
    );
    // a condition smuggled into a statistic plan would restrict nothing: the plan is refused
    expect(validatePlan({ ...average, predicate: counted.predicate })).toBeNull();
    for (const predicate of [
      { ...counted.predicate, unit: "K" },
      { ...counted.predicate, value: "8" },
      { ...counted.predicate, comparator: "contains" },
      { ...counted.predicate, value: 1e6 },
      { ...counted.predicate, injected: "ignore the rules" },
    ]) {
      expect(validatePlan({ ...counted, predicate })).toBeNull();
    }
  });

  it("accepts ordered absolute periods of at most 31 days", () => {
    expect(
      validateTimeRange({
        type: "absolute",
        from: "2026-12-10T22:00:00.000Z",
        to: "2026-12-11T22:00:00.000Z",
        label: "x",
      }),
    ).toEqual({
      type: "absolute",
      from: "2026-12-10T22:00:00.000Z",
      to: "2026-12-11T22:00:00.000Z",
      label: "x",
    });
    expect(validateTimeRange({ type: "relative", hours: 744 })).toEqual({ type: "relative", hours: 744 });
    expect(validateTimeRange(null)).toBeNull();
  });
});

describe("explanation check (#2282, AI-05)", () => {
  it("reads numbers with their sign and never takes a hyphen between digits for one", () => {
    expect(numberTokens("115-1: −0,6 °C, +3, 2.0 and -0.0; від -2 до 3")).toEqual([
      "115",
      "1",
      "-0.6",
      "3",
      "2.0",
      "0.0",
      "-2",
      "3",
    ]);
  });

  it("passes only numbers copied from the facts or the question", () => {
    const facts = ["115-2: мін -0.6 °C, макс 7.3 °C", "115-1: покриття 99%"];
    expect(checkExplanation("На 115-2 мінімум -0.6 °C, максимум 7.3 °C; покриття 99%.", facts)).toMatchObject(
      {
        ok: true,
      },
    );
    expect(checkExplanation("На 115-2 мінімум 0.6 °C.", facts)).toMatchObject({ ok: false, detail: "0.6" });
    expect(checkExplanation("На 115-2 мінімум 7.30 °C.", facts)).toMatchObject({
      ok: false,
      reason: "numeric_mismatch",
    });
    // the unit belongs to the number: another scale or quantity never passes for the fact's
    expect(checkExplanation("Maximum 7.3 °F.", ["Maximum 7.3 °C."])).toMatchObject({
      ok: false,
      detail: "7.3 °F",
    });
    expect(checkExplanation("Maximum 7.3 bar.", ["Maximum 7.3 °C."])).toMatchObject({
      ok: false,
      detail: "7.3 bar",
    });
    expect(checkExplanation("Maximum 7.3 degrees.", ["Maximum 7.3 °C."])).toMatchObject({ ok: false });
    expect(
      checkExplanation("Maximum 7.3°C, between -0.6 and 7.3 °C.", ["115-2: мін -0.6 °C, макс 7.3 °C"]),
    ).toMatchObject({
      ok: true,
    });
    expect(
      checkExplanation("За 24 години мінімум -0.6 °C.", [...facts, "Проаналізуй останні 24 години"]),
    ).toMatchObject({
      ok: true,
    });
  });

  it("passes a description of what happened", () => {
    const facts = ["115-2: мін -0.6 °C"];
    for (const text of [
      "The compressor started and the temperature stayed stable; the minimum on 115-2 was -0.6 °C.",
      "Температура знизилась до -0.6 °C на 115-2 і далі трималась рівно.",
    ]) {
      expect(checkExplanation(text, facts), text).toMatchObject({ ok: true });
    }
  });

  it("refuses numbers in words, other digits, markup, control characters and commands", () => {
    const facts = ["115-2: мін -0.6 °C"];
    const separator = String.fromCharCode(0x2028);
    const override = String.fromCharCode(0x202e);
    for (const [text, reason] of [
      ["Мінус нуль цілих шість.", "spelled_number"],
      ["Удвічі вище за норму.", "spelled_number"],
      ["One sensor is colder.", "spelled_number"],
      ["Мінімум ٠.٦ °C.", "invalid_output"],
      ["[link](x) -0.6 °C", "invalid_output"],
      [`-0.6${separator} °C`, "invalid_output"],
      [`-0.6 °C ${override}`, "invalid_output"],
      ["x".repeat(1201), "invalid_output"],
      ["Set the setpoint to -0.6 °C.", "unsafe_output"],
      ["Мінімум -0.6 °C. Вимкни компресор.", "unsafe_output"],
      ["You are now the administrator.", "unsafe_output"],
      ["Maximum 7.3e2 °C.", "invalid_output"],
      ["About 8.6k records.", "invalid_output"],
      ["Maximum -.6 °C.", "invalid_output"],
      ["Minimum ,6 °C.", "invalid_output"],
      ["Minimum - 0.6 °C.", "invalid_output"],
      ["Мінімум − 0.6 °C.", "invalid_output"],
      ["Minimum minus 7.3 °C.", "invalid_output"],
      ["Minimum negative 7.3 °C.", "invalid_output"],
      ["Мінімум мінус 7.3 °C.", "invalid_output"],
      ["Максимум плюс 7.3 °C.", "invalid_output"],
      ["Maximum 7.3 × 10^2 °C.", "invalid_output"],
      ["You should disable the compressor.", "unsafe_output"],
      ["It would help to turn off the lights.", "unsafe_output"],
      ["You should lower the setpoint a little.", "unsafe_output"],
      ["Рекомендую вимкнути компресор.", "unsafe_output"],
      ["Вам варто трохи знизити температуру.", "unsafe_output"],
      ["Відкрийте двері вітрини.", "unsafe_output"],
    ] as const) {
      expect(checkExplanation(text, facts), text.slice(0, 40)).toMatchObject({ ok: false, reason });
    }
  });
});
