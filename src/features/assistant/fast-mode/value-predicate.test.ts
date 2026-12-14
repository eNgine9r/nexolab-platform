import { describe, expect, it } from "vitest";

import {
  extractValuePredicate,
  matchesPredicate,
  predicateText,
  validatePredicate,
  type ValuePredicate,
} from "./value-predicate";

function text(question: string): string {
  const result = extractValuePredicate(question);
  if (result === null) return "none";
  if ("problem" in result) return `problem:${result.problem}`;
  return predicateText(result.predicate, "uk");
}

describe("value conditions of a measurement count (#2440, AI-06)", () => {
  it("reads the comparator, threshold, unit and bounds exactly as written", () => {
    const cases: [string, string][] = [
      [
        "Порахуй скільки замірів було за 24 години і з них температура була 25 градусів",
        "t = 25 °C (збережене значення, без округлення)",
      ],
      ["Скільки замірів датчика 115-1 було вище 5,5 °C за 6 годин?", "t > 5.5 °C"],
      ["how many readings of CoolesSlim were below -2 °C yesterday", "t < -2 °C"],
      ["скільки замірів нижче мінус 18 градусів", "t < -18 °C"],
      ["скільки замірів нижче нуля", "t < 0 °C"],
      ["скільки замірів не нижче 8 °C", "t ≥ 8 °C"],
      ["скільки замірів щонайбільше 4 °C", "t ≤ 4 °C"],
      ["скільки замірів >= 8", "t ≥ 8 °C"],
      ["скільки замірів <= -2,5", "t ≤ -2.5 °C"],
      ["скільки замірів 8 °C і вище", "t ≥ 8 °C"],
      ["скільки замірів менше ніж 5,5", "t < 5.5 °C"],
      ["скільки замірів дорівнює 4,2", "t = 4.2 °C (збережене значення, без округлення)"],
      ["скільки замірів з температурою 25 °C", "t = 25 °C (збережене значення, без округлення)"],
      ["count readings exactly 4.2 °C", "t = 4.2 °C (збережене значення, без округлення)"],
      // ranges are inclusive unless the question says otherwise
      ["Скільки замірів між 2 і 4 градусами за добу", "2 ≤ t ≤ 4 °C"],
      ["скільки замірів від -18 до -16 °C", "-18 ≤ t ≤ -16 °C"],
      ["скільки замірів 2-4 °C", "2 ≤ t ≤ 4 °C"],
      ["Скільки замірів строго між 2 і 4 °C", "2 < t < 4 °C"],
      ["how many readings between 2 and 8 °C exclusive", "2 < t < 8 °C"],
      ["скільки замірів вище 2 і нижче 8 °C", "2 < t < 8 °C"],
      ["скільки замірів не нижче 2 і не вище 8 °C", "2 ≤ t ≤ 8 °C"],
      // an explicit tolerance is an inclusive range around the value
      ["Скільки замірів 25 ± 0,5 °C", "25 ± 0.5 °C (24.5 ≤ t ≤ 25.5 °C)"],
      ["скільки замірів 4 +/- 0.2", "4 ± 0.2 °C (3.8 ≤ t ≤ 4.2 °C)"],
    ];
    for (const [question, expected] of cases)
      expect([question, text(question)]).toEqual([question, expected]);
  });

  it("never takes a period, a clock time, a date or a sensor name for a threshold", () => {
    for (const question of [
      "скільки замірів за 24 години",
      "скільки замірів понад 2 години",
      "how many readings over the last 6 hours",
      "скільки замірів з 10:00 до 12:00",
      "скільки замірів 10.12.2026",
      "скільки замірів від 10 до 12 грудня",
      "скільки замірів датчиків 115-1 і 115-2 за добу",
      "скільки замірів більше 100 записів",
      "Скільки замірів температури вітрини за добу?",
    ]) {
      expect([question, text(question)]).toEqual([question, "none"]);
    }
  });

  it("reports a condition it cannot apply exactly instead of counting something else", () => {
    expect(text("скільки замірів вище 8 або нижче 2")).toBe("problem:complex");
    expect(text("скільки замірів поза 2-8 °C")).toBe("problem:complex");
    expect(text("скільки замірів вище 270 K")).toBe("problem:unit");
    expect(text("how many readings above 40 °F")).toBe("problem:unit");
    expect(text("скільки замірів вище 2 бар")).toBe("problem:unit");
    expect(text("скільки замірів вище 2 і вище 4 °C")).toBe("problem:complex");
    // #2447 review: a negated equality is the opposite subset, never counted as equality
    expect(text("how many temperature readings of CoolesSlim were not equal to 4 °C yesterday")).toBe(
      "problem:complex",
    );
    expect(text("скільки замірів не дорівнює 4 °C")).toBe("problem:complex");
    expect(text("скільки замірів температура не була 25 градусів")).toBe("problem:complex");
    expect(text("скільки замірів != 4")).toBe("problem:complex");
    // #2447 review: another clause beside a tolerance or a range is never dropped
    expect(text("how many temperature readings of CoolesSlim 25 ± 0.5 °C or below 2 °C yesterday")).toBe(
      "problem:complex",
    );
    expect(text("скільки замірів між 2 і 4 °C та вище 10 °C")).toBe("problem:complex");
    expect(text("скільки замірів 25 ± 0,5 °C і нижче 2 °C")).toBe("problem:complex");
    // #2447 review: a bound written in words next to a readable one is never dropped
    expect(
      text("how many temperature readings of CoolesSlim above 2 °C and below five °C yesterday"),
    ).toMatch(/^problem:/u);
    expect(text("скільки замірів вище 2 і нижче п'яти градусів")).toMatch(/^problem:/u);
    expect(text("скільки замірів між 2 і 4 °C та нижче нуля")).toBe("problem:complex");
    // #2447 review: Fahrenheit and kelvin in every form are refused, never read as °C
    expect(text("How many temperature readings of CoolesSlim 25 ± 0.5 °F yesterday?")).toBe("problem:unit");
    expect(text("скільки замірів 2-4 °F")).toBe("problem:unit");
    expect(text("скільки замірів між 270 і 280 K")).toBe("problem:unit");
    // #2447 review: a negated inequality is its complement or refused, never the positive comparator
    expect(text("Скільки замірів температури вітрини не перевищували 8 °C за добу?")).toBe("t ≤ 8 °C");
    expect(text("how many readings not greater than 8 °C")).toBe("t ≤ 8 °C");
    expect(text("how many readings not lower than -2 °C")).toBe("t ≥ -2 °C");
    expect(text("how many readings were never above 8 °C")).toBe("problem:complex");
    // #2447 review: «at 4 °C» states the value; a bare temperature value without a form is refused, never dropped
    expect(text("How many temperature readings of CoolesSlim at 4 °C yesterday?")).toBe(
      "t = 4 °C (збережене значення, без округлення)",
    );
    expect(text("скільки замірів при 4 °C")).toBe("t = 4 °C (збережене значення, без округлення)");
    expect(text("скільки замірів 4 °C за добу")).toBe("problem:complex");
    // #2447 review: a negated range or tolerance is refused; a stated value beside a bound is a second clause
    expect(text("Скільки замірів температури вітрини не між 2 і 4 °C за добу?")).toBe("problem:complex");
    expect(text("how many readings not between 2 and 4 °C")).toBe("problem:complex");
    expect(text("скільки замірів не 25 ± 0,5 °C")).toBe("problem:complex");
    expect(text("How many temperature readings of CoolesSlim below 0 °C or at 4 °C yesterday?")).toBe(
      "problem:complex",
    );
    expect(text("скільки замірів нижче 0 °C і при 4 °C")).toBe("problem:complex");
    // #2447 review: two stated values are two clauses
    expect(text("How many temperature readings of CoolesSlim at 2 °C or at 4 °C yesterday?")).toBe(
      "problem:complex",
    );
    expect(text("скільки замірів при 2 °C і при 4 °C")).toBe("problem:complex");
    // #2447 review: a second range or tolerance is another clause
    expect(
      text(
        "How many temperature readings of CoolesSlim between 2 and 4 °C and between 6 and 8 °C yesterday?",
      ),
    ).toBe("problem:complex");
    expect(text("скільки замірів 25 ± 0,5 °C та 30 ± 1 °C")).toBe("problem:complex");
    expect(text("скільки замірів між 2 і 4 °C і 6 °C")).toBe("problem:complex");
    // #2447 review: a negated stated value is the opposite subset
    expect(text("How many temperature readings of CoolesSlim not at 4 °C yesterday?")).toBe(
      "problem:complex",
    );
    expect(text("скільки замірів не при 4 °C")).toBe("problem:complex");
    // #2447 review: two values joined by «and» without a range word are not a range
    expect(text("How many temperature readings of CoolesSlim at 2 °C and 4 °C yesterday?")).toBe(
      "problem:complex",
    );
    expect(text("скільки замірів при 2 °C і 4 °C")).toBe("problem:complex");
    expect(text("скільки замірів від 2 до 4 C")).toBe("2 ≤ t ≤ 4 °C");
    // #2447 review: an unread second value refuses the condition; a range without a unit asks for °C
    expect(text("How many temperature readings of CoolesSlim at 2 °C or 4 °C yesterday?")).toBe(
      "problem:complex",
    );
    expect(text("скільки замірів вище 8 °C або 10 °C")).toBe("problem:complex");
    expect(text("скільки замірів між 2 і 4")).toBe("problem:unit");
    // #2447 review: a stated value in kelvin is refused, never dropped
    expect(text("How many temperature readings of CoolesSlim at 4 K yesterday?")).toBe("problem:unit");
    expect(text("Скільки замірів вітрини при 277 K за добу?")).toBe("problem:unit");
    expect(text("How many temperature readings of CoolesSlim above 2 °C and at 277 K yesterday?")).toBe(
      "problem:unit",
    );
    expect(text("Скільки замірів вище 2 °C і при 277 K за добу?")).toBe("problem:unit");
    expect(
      text("How many temperature readings of CoolesSlim between 2 and 4 °C and at 277 K yesterday?"),
    ).toBe("problem:unit");
    expect(text("How many readings at 3 ± 1 °C and at 277 K?")).toBe("problem:unit");
    // #2447 review: the unit may stand on the first endpoint of a range
    expect(text("How many temperature readings of CoolesSlim between 2 °C and 4 yesterday?")).toBe(
      "2 ≤ t ≤ 4 °C",
    );
    expect(text("Скільки замірів від 2 °C до 4 за добу?")).toBe("2 ≤ t ≤ 4 °C");
    // #2447 review: a negation a few words before a range negates it
    for (const negated of [
      "How many temperature readings of CoolesSlim not in the range 2–4 °C yesterday?",
      "How many readings weren't in a range of 2–4 °C?",
      "Скільки замірів не у діапазоні 2–4 °C за добу?",
      "Скільки замірів не були в межах 2–4 °C?",
    ]) {
      expect([negated, text(negated)]).toEqual([negated, "problem:complex"]);
    }
    expect(text("How many temperature readings of CoolesSlim in the range 2–4 °C yesterday?")).toBe(
      "2 ≤ t ≤ 4 °C",
    );
    // #2447 review: a number it cannot read whole is refused, never read as its first digits
    expect(text("How many temperature readings of CoolesSlim above 2e1 °C yesterday?")).toBe(
      "problem:unreadable",
    );
    expect(text("Скільки замірів нижче 1.5e-1 °C?")).toBe("problem:unreadable");
    expect(text("Скільки замірів вище 4½ °C?")).toBe("problem:unreadable");
    expect(text("How many temperature readings of CoolesSlim above 1/2 °C yesterday?")).toBe(
      "problem:unreadable",
    );
    expect(text("Скільки замірів нижче 3 / 4 градусів?")).toBe("problem:unreadable");
    // #2447 review: a chained inequality is never read in part; a value in words is never dropped
    expect(text("How many temperature readings of CoolesSlim where 2 < t < 4 °C yesterday?")).toMatch(
      /^problem:/u,
    );
    expect(text("How many temperature readings of CoolesSlim at five °C yesterday?")).toBe(
      "problem:unreadable",
    );
    // #2447 review: a negation a few words before a postfix comparison refuses it; a clock window beside a range is the
    // period's
    expect(
      text("How many temperature readings of CoolesSlim were not at all 8 °C or more yesterday?"),
    ).toMatch(/^problem:/u);
    expect(
      text("How many temperature readings of CoolesSlim between 2 and 4 °C from 10 to 12 yesterday?"),
    ).toBe("2 ≤ t ≤ 4 °C");
    expect(text("Скільки замірів 25 ± 0,5 °C з 10 до 12 вчора?")).toBe("25 ± 0.5 °C (24.5 ≤ t ≤ 25.5 °C)");
    // #2447 review: a unit with no digits before it is a value in words, refused
    for (const spelled of [
      "How many temperature readings of CoolesSlim at sixty °C yesterday?",
      "How many temperature readings of CoolesSlim at ninety degrees yesterday?",
      "Скільки замірів вітрини при дев'яноста градусах?",
    ]) {
      expect([spelled, text(spelled)]).toEqual([spelled, "problem:unreadable"]);
    }
    expect(text("скільки замірів вище 5 градусів цельсія")).toBe("t > 5 °C");
    expect(text("how many readings above 5 degrees celsius")).toBe("t > 5 °C");
    // a second bound in words without a unit leaves the condition unread
    expect(text("How many temperature readings of CoolesSlim above 2 °C and below sixty yesterday?")).toMatch(
      /^problem:/u,
    );
    expect(text("Скільки замірів вище 2 °C і нижче п'ятдесяти?")).toMatch(/^problem:/u);
    expect(text("How many temperature readings of CoolesSlim above 2 °C in the last twenty hours?")).toBe(
      "t > 2 °C",
    );
    expect(
      text("How many temperature readings of CoolesSlim above 5 °C and below a hundred yesterday?"),
    ).toMatch(/^problem:/u);
    expect(text("How many temperature readings of CoolesSlim in the last .5 hours?")).toBe("none");
    // «degrees F» is Fahrenheit; «without exceeding» negates
    expect(text("How many temperature readings of CoolesSlim above 32 degrees F yesterday?")).toBe(
      "problem:unit",
    );
    expect(text("Скільки замірів вище 32 градуси F?")).toBe("problem:unit");
    expect(text("How many temperature readings of CoolesSlim above 277 °K yesterday?")).toBe("problem:unit");
    expect(text("Скільки замірів нижче 270 °К?")).toBe("problem:unit");
    expect(text("How many temperature readings of CoolesSlim without exceeding 5 °C yesterday?")).toMatch(
      /^problem:/u,
    );
    expect(text("Скільки замірів без перевищення 5 °C?")).toMatch(/^problem:/u);
    // #2447 review: a negation with a typographic apostrophe is a negation too
    expect(text("How many temperature readings of CoolesSlim weren\u2019t above 5 °C yesterday?")).toMatch(
      /^problem:/u,
    );
    expect(text("How many readings weren\u2019t 8 °C or more?")).toMatch(/^problem:/u);
    // #2447 review: a value range is never taken for a sensor name
    expect(text("How many temperature readings of CoolesSlim in the range -100–50 °C yesterday?")).toBe(
      "-100 ≤ t ≤ 50 °C",
    );
    expect(text("Скільки замірів датчика 115-2 вище 5 °C?")).toBe("t > 5 °C");
    // #2447 review: a yearless date is the period's; a decimal with a unit or after a comparison is a value
    expect(text("How many temperature readings of CoolesSlim above 5 °C on 12.12?")).toBe("t > 5 °C");
    expect(text("Скільки замірів між 2 і 4 °C за 12.12?")).toBe("2 ≤ t ≤ 4 °C");
    expect(text("How many readings above 12.12 °C?")).toBe("t > 12.12 °C");
    expect(text("Скільки замірів між 4.2 і 5.5 °C за 12.12?")).toBe("4.2 ≤ t ≤ 5.5 °C");
    // #2447 review: a sensor marking is the target, never a value
    for (const marked of [
      "Скільки замірів температури К.115 вхід 1 вище 5 °C за вчора?",
      "How many readings of sensor K.115 input 1 above 5 °C yesterday?",
      "How many readings of sensor 115 1 above 5 °C yesterday?",
      "Скільки замірів DIX-115-T01 вище 5 °C?",
    ]) {
      expect([marked, text(marked)]).toEqual([marked, "t > 5 °C"]);
    }
    // #2447 review: a comparison whose value is a word is unread
    expect(text("How many temperature readings of CoolesSlim above 0 °C and below half yesterday?")).toMatch(
      /^problem:/u,
    );
    expect(text("Скільки замірів вище 0 °C і нижче норми?")).toMatch(/^problem:/u);
    expect(text("Скільки замірів нижче мінус 18 °C?")).toBe("t < -18 °C");
    for (const unread of [
      "How many temperature readings of CoolesSlim above 0 °C and less than half yesterday?",
      "How many temperature readings of CoolesSlim above 0 °C and under half yesterday?",
      "Скільки замірів вище 0 °C і менше половини?",
    ]) {
      expect([unread, /^problem:/u.test(text(unread))]).toEqual([unread, true]);
    }
    expect(text("How many readings above 5 °C over the last day?")).toBe("t > 5 °C");
    // #2447 review: a bound beyond the accepted range is never dropped
    expect(text("How many temperature readings of CoolesSlim below 4 °C and above 2000 yesterday?")).toMatch(
      /^problem:/u,
    );
    expect(text("Скільки замірів 2000 °C і більше та нижче 4 °C?")).toMatch(/^problem:/u);
    // #2447 review: a value stated without a unit asks for the unit
    expect(text("How many temperature readings of CoolesSlim were 5 yesterday?")).toBe("problem:unit");
    expect(text("Скільки замірів температури CoolesSlim були 5 за вчора?")).toBe("problem:unit");
    expect(text("How many temperature readings of CoolesSlim were there in the last 5 hours?")).toBe("none");
    // #2447 review: every hour-only clock the period parser reads is the period's, never a value
    for (const clock of [
      "How many temperature readings of CoolesSlim above 5 °C from 10 today?",
      "Скільки замірів вище 5 °C сьогодні від 8?",
      "How many readings above 5 °C until 8 today?",
      "How many readings above 5 °C since 8 pm yesterday?",
      "Скільки замірів вище 5 °C з 8 вечора вчора?",
    ]) {
      expect([clock, text(clock)]).toEqual([clock, "t > 5 °C"]);
    }
    // #2447 review: a decimal without its integer part is refused, never dropped
    expect(text("How many temperature readings of CoolesSlim at .5 °C yesterday?")).toBe(
      "problem:unreadable",
    );
    expect(text("Скільки замірів нижче -.5 °C?")).toBe("problem:unreadable");
    expect(text("Скільки замірів вітрини К.115 вище 0,5 °C?")).toBe("t > 0.5 °C");
    // #2447 review: an exclusion beside a range or tolerance is never dropped; a single clock hour is the period's
    expect(
      text("How many temperature readings of CoolesSlim between 2 and 4 °C but not 3 yesterday?"),
    ).toMatch(/^problem:/u);
    expect(text("How many readings at 3 ± 1 °C but not 3?")).toMatch(/^problem:/u);
    expect(text("How many temperature readings of CoolesSlim above 5 °C since 10 today?")).toBe("t > 5 °C");
    expect(text("Скільки замірів вище 5 °C після 10 сьогодні?")).toBe("t > 5 °C");
    // a cabinet's number is its name, not a value
    expect(text("How many readings of cabinet 115 above 5 °C yesterday?")).toBe("t > 5 °C");
    expect(text("Скільки замірів вітрини 120 нижче 0 °C за добу?")).toBe("t < 0 °C");
    expect(text("Скільки замірів вітрини при п'яти градусах за добу?")).toBe("problem:unreadable");
    // #2447 review: a fraction of a period is not a threshold; a negation two words before a comparator negates it
    expect(text("How many temperature readings of CoolesSlim in the last 1/2 hour?")).toBe("none");
    expect(text("Скільки замірів за останні ½ години?")).toBe("none");
    expect(text("How many temperature readings of CoolesSlim not at all above 5 °C yesterday?")).toMatch(
      /^problem:/u,
    );
    // #2447 review: «within 6 hours» is the period, never a tolerance width
    expect(text("How many temperature readings of CoolesSlim above 5 °C within 6 hours?")).toBe("t > 5 °C");
    expect(text("How many temperature readings of CoolesSlim above 5 °C within 12 hours?")).toBe("t > 5 °C");
    expect(text("Скільки замірів вище 5 °C протягом 24 годин?")).toBe("t > 5 °C");
    expect(text("скільки замірів 25 ± 0,5 °C")).toBe("25 ± 0.5 °C (24.5 ≤ t ≤ 25.5 °C)");
    // #2447 review: «from 10 to 12» alone is the clock window of an unconditional count
    expect(text("How many temperature readings of CoolesSlim from 10 to 12 yesterday?")).toBe("none");
    // #2447 review: an alternative without its unit is still an alternative
    expect(text("How many temperature readings of CoolesSlim at 2 °C or 4 yesterday?")).toBe(
      "problem:complex",
    );
    expect(text("скільки замірів вище 8 °C або 10")).toBe("problem:complex");
    // #2447 review: a negation before a postfix comparator excludes the bound
    expect(text("How many temperature readings of CoolesSlim were not 8 °C or more yesterday?")).toBe(
      "problem:complex",
    );
    expect(text("скільки замірів не 8 °C і вище")).toBe("problem:complex");
    // #2447 review: «no higher than» is the complement bound, never the positive comparator
    expect(text("How many temperature readings of CoolesSlim no higher than 4 °C yesterday?")).toBe(
      "t ≤ 4 °C",
    );
    expect(text("how many readings no lower than -2 °C")).toBe("t ≥ -2 °C");
    // #2447 review: an enumerated second value without its unit is still a second value
    expect(text("How many temperature readings of CoolesSlim at 2 °C and 4 yesterday?")).toBe(
      "problem:complex",
    );
    expect(text("скільки замірів вище 8 °C, 10")).toBe("problem:complex");
    // a period after the clause is not a value
    expect(text("скільки замірів вище 8 °C і за 6 годин")).toBe("t > 8 °C");
    // #2447 review: a clock range beside a °C condition is the period; a bare «F» is Fahrenheit; «not within» negates
    expect(text("How many temperature readings of CoolesSlim above 5 °C from 10 to 12 yesterday?")).toBe(
      "t > 5 °C",
    );
    expect(text("How many temperature readings of CoolesSlim above 4 F yesterday?")).toBe("problem:unit");
    expect(text("How many temperature readings of CoolesSlim not within 2-4 °C yesterday?")).toBe(
      "problem:complex",
    );
    expect(text("скільки замірів не в межах 2-4 °C")).toBe("problem:complex");
    // a comparator phrase with «або» is one clause
    expect(text("скільки замірів 8 °C або більше")).toBe("t ≥ 8 °C");
    expect(text("how many readings 8 °C or more")).toBe("t ≥ 8 °C");
    // «не вище» is a bound, not a negated equality; «чи» asks, it does not join conditions
    expect(text("скільки замірів не вище 4 °C")).toBe("t ≤ 4 °C");
    expect(text("Чи були заміри між 2 і 4 °C?")).toBe("2 ≤ t ≤ 4 °C");
  });

  it("reads the sign of the value said in words as a comparison with 0 °C (#2447 review)", () => {
    const cases: [string, string][] = [
      ["How many temperature readings of CoolesSlim were negative yesterday?", "t < 0 °C"],
      ["how many readings were positive", "t > 0 °C"],
      ["how many subzero readings in the last 6 hours", "t < 0 °C"],
      ["Скільки замірів температури CoolesSlim були мінусові за вчора?", "t < 0 °C"],
      ["скільки від'ємних замірів за добу", "t < 0 °C"],
      ["скільки замірів з від’ємною температурою", "t < 0 °C"],
      ["скільки замірів, коли температура була в мінусі", "t < 0 °C"],
      ["скільки плюсових замірів за 6 годин", "t > 0 °C"],
      ["скільки замірів з додатною температурою", "t > 0 °C"],
      ["how many non-negative readings", "t ≥ 0 °C"],
      ["скільки невід'ємних замірів", "t ≥ 0 °C"],
      ["how many non-positive readings", "t ≤ 0 °C"],
      ["how many below-zero readings", "t < 0 °C"],
      ["how many above-zero readings", "t > 0 °C"],
      // the sign of a number stays the number's
      ["how many readings were negative 5 °C", "t = -5 °C (збережене значення, без округлення)"],
      ["скільки замірів нижче мінус 18 градусів", "t < -18 °C"],
    ];
    for (const [question, expected] of cases)
      expect([question, text(question)]).toEqual([question, expected]);
    // a sign beside another condition, negated or compared is never read in part
    for (const question of [
      "how many readings were not negative",
      "скільки замірів не були мінусові",
      "how many readings were negative or above 5 °C",
      "how many negative readings below -5 °C",
      "скільки мінусових і плюсових замірів",
      "how many readings were negative or missing",
      "how many readings above negative yesterday",
      // an exclusion beside the sign is never dropped
      "How many temperature readings of CoolesSlim were negative but not -5 yesterday?",
      "how many readings were negative except -5",
      "how many readings were negative but not zero",
      "скільки мінусових замірів, але не -5",
      "скільки мінусових замірів, крім мінус п'яти",
      "how many positive readings other than 4",
      // the sign of a deviation or a change is not the sign of the temperature
      "how many readings had a negative deviation",
      "скільки замірів з негативним відхиленням від уставки",
      "how many readings show a positive trend",
      "скільки замірів з додатною зміною температури",
    ]) {
      expect([question, text(question).startsWith("problem:")]).toEqual([question, true]);
    }
  });

  it("refuses a tolerance it cannot read instead of dropping it (#2447 review)", () => {
    for (const question of [
      "How many temperature readings of CoolesSlim at 5 °C ± 10% yesterday?",
      "скільки замірів 5 °C ± 10 %",
      "скільки замірів 5 °C з допуском 10 відсотків",
      "how many readings at 5 °C within 10%",
      "how many readings at 5 °C with a tolerance of 10 percent",
      "скільки замірів 25 плюс-мінус 0,5 °C",
      "how many readings at 5 °C plus or minus 1 °C",
      "how many readings at 5 °C plus/minus one degree",
      "скільки замірів у межах допуску",
      "how many readings within tolerance yesterday",
    ]) {
      expect([question, text(question).startsWith("problem:")]).toEqual([question, true]);
    }
    // the tolerances it reads stay read
    expect(text("Скільки замірів 25 ± 0,5 °C")).toBe("25 ± 0.5 °C (24.5 ≤ t ≤ 25.5 °C)");
    expect(text("скільки замірів 25 з допуском 0,5 °C")).toBe("25 ± 0.5 °C (24.5 ≤ t ≤ 25.5 °C)");
    expect(text("how many readings at 5 °C within 6 hours")).toBe(
      "t = 5 °C (збережене значення, без округлення)",
    );
  });

  it("refuses a condition named without a number instead of counting every reading (#2447 review)", () => {
    for (const question of [
      "Скільки замірів температури CoolesSlim були поза нормою за вчора?",
      "Скільки замірів температури CoolesSlim були в нормі за вчора?",
      "скільки замірів з підвищеною температурою",
      "скільки недопустимих замірів за добу",
      "How many temperature readings of CoolesSlim were within limits yesterday?",
      "How many temperature readings of CoolesSlim were normal yesterday?",
      "how many readings were out of spec",
      "how many readings were outside the range yesterday",
      "How many temperature readings of CoolesSlim were rising yesterday?",
      "Скільки замірів температури CoolesSlim, коли вона зростала, за вчора?",
      "скільки замірів, коли температура падала",
    ]) {
      expect([question, text(question)]).toEqual([question, "problem:complex"]);
    }
    // a range with its numbers stays read
    expect(text("скільки замірів в межах 2–4 °C")).toBe("2 ≤ t ≤ 4 °C");
    expect(text("how many readings in the range 2-4 °C")).toBe("2 ≤ t ≤ 4 °C");
    expect(text("скільки замірів у діапазоні від 2 до 4 °C")).toBe("2 ≤ t ≤ 4 °C");
    expect(text("Скільки замірів вітрини за добу?")).toBe("none");
  });

  it("refuses an inclusion that does not fit the bounds read instead of applying other bounds (#2447 review)", () => {
    for (const question of [
      "How many temperature readings of CoolesSlim between 2 and 4 °C, lower bound exclusive, yesterday?",
      "how many readings between 2 and 4 °C, upper bound inclusive",
      "скільки замірів від 2 до 4 °C, нижня межа не включно",
      "скільки замірів між 2 і 4 °C, верхня межа включно",
      "скільки замірів вище 8 °C включно",
      "how many readings above 8 °C inclusive",
      "how many readings at least 8 °C exclusive",
      "скільки замірів 25 ± 0,5 °C не включно",
      "how many readings exactly 4 °C inclusive",
      "скільки замірів у діапазоні [2; 4) °C",
    ]) {
      expect([question, text(question).startsWith("problem:")]).toEqual([question, true]);
    }
    // an inclusion that fits every bound read stays read
    const kept: [string, string][] = [
      ["Скільки замірів строго між 2 і 4 °C", "2 < t < 4 °C"],
      ["how many readings between 2 and 8 °C exclusive", "2 < t < 8 °C"],
      ["how many readings between 2 and 4 °C inclusive", "2 ≤ t ≤ 4 °C"],
      ["скільки замірів від 2 до 4 °C включно", "2 ≤ t ≤ 4 °C"],
      ["скільки замірів не нижче 2 і не вище 8 °C включно", "2 ≤ t ≤ 8 °C"],
      ["скільки замірів строго вище 8 °C", "t > 8 °C"],
      ["скільки замірів нижньої полиці вище 5 °C", "t > 5 °C"],
      ["скільки замірів виключно датчика 115-1 вище 5 °C", "t > 5 °C"],
    ];
    for (const [question, expected] of kept) expect([question, text(question)]).toEqual([question, expected]);
  });

  it("refuses a negated value in words, a difference between readings and a condition over several sensors (#2447 review)", () => {
    for (const question of [
      "How many temperature readings of CoolesSlim were not zero yesterday?",
      "скільки замірів не були нульовими",
      "how many readings weren't zero",
      "how many readings were not five",
      "How many temperature readings of CoolesSlim differ by more than 2 °C yesterday?",
      "How many temperature readings of CoolesSlim changed by more than 1 °C yesterday?",
      "скільки замірів з різницею понад 2 °C",
      "how many readings with a difference of 2 °C",
      "скільки замірів, коли температура змінилась більше ніж на 1 °C",
      "how many readings above 5 °C on at least 3 sensors",
      "How many temperature readings of CoolesSlim above 5 °C on all sensors at once yesterday?",
      "скільки замірів вище 5 °C одночасно на всіх датчиках",
    ]) {
      expect([question, text(question).startsWith("problem:")]).toEqual([question, true]);
    }
    expect(text("Скільки замірів датчика 115-1 було вище 5,5 °C за 6 годин?")).toBe("t > 5.5 °C");
    // #2447 review: «nonzero», «ненульові», «нульові», «zero readings» are conditions too, never dropped
    for (const question of [
      "How many temperature readings of CoolesSlim were nonzero yesterday?",
      "how many non-zero readings",
      "how many non zero readings",
      "скільки замірів були ненульовими",
      "скільки нульових замірів",
      "how many zero readings yesterday",
    ]) {
      expect([question, text(question)]).toEqual([question, "problem:complex"]);
    }
    expect(text("how many readings below zero")).toBe("t < 0 °C");
    // #2447 review: a zero word with its unit is read
    expect(text("How many temperature readings of CoolesSlim were below zero °C yesterday?")).toBe(
      "t < 0 °C",
    );
    expect(text("скільки замірів нижче нуля градусів")).toBe("t < 0 °C");
    expect(text("how many readings at five °C")).toBe("problem:unreadable");
    // #2447 review: an exclusion of a value in words or digits beside any form refuses the whole condition
    for (const question of [
      "How many temperature readings of CoolesSlim above 5 °C but not ten yesterday?",
      "скільки замірів вище 5 °C, але не десять",
      "скільки замірів вище 5 °C, а не 10",
      "how many readings above 5 °C except minus five",
      "how many readings but not ten",
      "How many temperature readings of CoolesSlim in the top 10% yesterday?",
    ]) {
      expect([question, text(question)]).toEqual([question, "problem:complex"]);
    }
    // a value without a unit after «value», «значенням» asks for the unit
    for (const question of [
      "How many temperature readings of CoolesSlim with the value 4 yesterday?",
      "Скільки замірів температури CoolesSlim зі значенням 4 за вчора?",
    ]) {
      expect([question, text(question)]).toEqual([question, "problem:unit"]);
    }
    // #2447 review: a decimal value at the end of a sentence is not a date; a date after a preposition is
    expect(text("Count temperature readings of CoolesSlim yesterday that were 5.5.")).toBe("problem:unit");
    expect(text("скільки замірів за 12.12.")).toBe("none");
    // #2447 review: a value no form read («were at zero», «at 5») asks for its unit, never disappears
    for (const question of [
      "How many temperature readings of CoolesSlim were at zero yesterday?",
      "how many readings were at 5 yesterday",
      "скільки замірів було на позначці 4",
    ]) {
      expect([question, text(question)]).toEqual([question, "problem:unit"]);
    }
    // #2447 review: a comparison with nothing read, or a number of readings, is refused
    for (const question of [
      "How many temperature readings of CoolesSlim were higher than yesterday?",
      "How many temperature readings of CoolesSlim were above yesterday?",
      "Скільки замірів температури CoolesSlim було вище, ніж учора?",
      "How many temperature readings of CoolesSlim were equal yesterday?",
      "How many temperature readings of CoolesSlim were above 5 °C among the last 10 readings yesterday?",
      "Скільки з перших 10 замірів були вище 5 °C?",
      "how many of the last ten samples were above 5 °C",
    ]) {
      expect([question, text(question).startsWith("problem:")]).toEqual([question, true]);
    }
    for (const question of [
      "How many temperature readings of CoolesSlim over the last 6 hours?",
      "How many temperature readings of CoolesSlim over 6 hours?",
      "Скільки замірів температури CoolesSlim понад добу?",
      "скільки замірів вітрини 115 за 24 години",
      "how many readings of CoolesSlim VCC L1250 since 10 today",
      "скільки замірів з 10 до 12",
      "скільки замірів вітрини К.115 за 3 дні",
    ]) {
      expect([question, text(question)]).toEqual([question, "none"]);
    }
    expect(text("скільки замірів 12.12.2026")).toBe("none");
    // #2447 review: a range of yearless dates is the period's; a decimal range with its unit stays a condition
    expect(text("Скільки замірів температури CoolesSlim з 08.12 по 10.12?")).toBe("none");
    expect(text("Скільки замірів температури CoolesSlim вище 5 °C з 08.12 по 10.12?")).toBe("t > 5 °C");
    expect(text("скільки замірів від 2.5 до 4.5 °C")).toBe("2.5 ≤ t ≤ 4.5 °C");
    // a trend verb followed by a comparison is the comparison
    expect(text("How many temperature readings of CoolesSlim fell below 2 °C yesterday?")).toBe("t < 2 °C");
    expect(text("how many readings rose above 5 °C")).toBe("t > 5 °C");
    expect(text("А вище 5?")).toBe("t > 5 °C");
    expect(text("А 6 годин?")).toBe("none");
    // #2447 review: «neither … nor», «ні … ні», a failure verb or a hedge negates or blurs the bounds read
    for (const question of [
      "How many temperature readings of CoolesSlim were neither above 2 °C nor below 4 °C yesterday?",
      "скільки замірів ні вище 2 °C, ні нижче 4 °C",
      "скільки замірів ані вище 2 °C, ані нижче 4 °C",
      "how many readings failed to exceed 5 °C",
      "how many readings were hardly above 5 °C",
      "how many readings were just above 5 °C",
      "скільки замірів трохи вище 5 °C",
      "скільки замірів майже 5 °C",
    ]) {
      expect([question, text(question)]).toEqual([question, "problem:complex"]);
    }
    expect(text("Ні, а за вчора?")).toBe("none");
    expect(text("скільки замірів не перевищували 5 °C")).toBe("t ≤ 5 °C");
  });

  it("refuses a «when» clause it does not read instead of counting every reading (#2447 review)", () => {
    for (const question of [
      "How many temperature readings of CoolesSlim when the cabinet was loaded yesterday?",
      "Скільки замірів температури CoolesSlim, коли вітрина була завантажена, за вчора?",
      "Скільки замірів температури CoolesSlim, якщо вітрина була вимкнена, за вчора?",
      "How many temperature readings of CoolesSlim while it was stable yesterday?",
      "How many temperature readings of CoolesSlim when the light was on yesterday?",
      "Скільки замірів температури CoolesSlim, коли світло було увімкнене, за вчора?",
      "Скільки замірів температури CoolesSlim за вчора, коли не було зв'язку?",
      "how many readings above 5 °C when the light was on",
      // the clause must state the value condition and nothing else
      "How many temperature readings of CoolesSlim above 5 °C when it was loaded yesterday?",
      "how many readings above 5 °C while the temperature was stable",
      "скільки замірів, коли температура була вище 5,5 °C і світло було увімкнене",
    ]) {
      expect([question, text(question)]).toEqual([question, "problem:complex"]);
    }
    // a clause that states the value condition is the condition
    const kept: [string, string][] = [
      [
        "How many temperature readings of CoolesSlim when the temperature was above 5 °C yesterday?",
        "t > 5 °C",
      ],
      ["Скільки замірів температури CoolesSlim, коли температура була вище 5 °C, за вчора?", "t > 5 °C"],
      ["how many readings, if any, were above 5 °C", "t > 5 °C"],
      ["how many readings when it was between 2 and 4 °C", "2 ≤ t ≤ 4 °C"],
      // #2447 review: every conjunction that joins two bounds is read inside a clause too
      [
        "How many temperature readings of CoolesSlim when the temperature was above 2 °C but below 8 °C yesterday?",
        "2 < t < 8 °C",
      ],
      ["how many readings when it was above 2 °C and below 8 °C", "2 < t < 8 °C"],
      [
        "How many temperature readings of CoolesSlim when the temperature did not exceed 5 °C yesterday?",
        "t ≤ 5 °C",
      ],
      ["скільки замірів, коли температура була вище 2 °C, але нижче 8 °C", "2 < t < 8 °C"],
      ["скільки замірів, коли температура була вище 2 °C і нижче 8 °C", "2 < t < 8 °C"],
      ["скільки замірів, коли температура трималась нижче 0 °C", "t < 0 °C"],
      ["скільки замірів, коли вона була мінусовою", "t < 0 °C"],
      // #2447 review: a clock window, a postfix comparison or a spelled period inside the clause is read
      [
        "How many temperature readings of CoolesSlim when the temperature was above 5 °C yesterday from 8 AM to 10 AM?",
        "t > 5 °C",
      ],
      [
        "How many temperature readings of CoolesSlim when the temperature was 5 °C or more yesterday?",
        "t ≥ 5 °C",
      ],
      ["how many readings when it was above 5 °C for the last two hours", "t > 5 °C"],
      ["скільки замірів, коли температура була вище 5 °C з 8 ранку до 10 ранку", "t > 5 °C"],
      ["скільки замірів, коли температура вітрини була вище 5 °C за годину з чвертю", "t > 5 °C"],
      ["how many readings when the cabinet temperature was above 5 °C for a quarter of an hour", "t > 5 °C"],
      ["how many readings when the temperature was above 5 °C in the last ½ hour", "t > 5 °C"],
      ["how many readings above 5 °C for 1/2 hour", "t > 5 °C"],
    ];
    for (const [question, expected] of kept) expect([question, text(question)]).toEqual([question, expected]);
    // #2447 review: degrees of frost are below zero; the value is never read with the opposite sign
    for (const question of [
      "Скільки замірів температури CoolesSlim нижче 18 градусів морозу за вчора?",
      "How many temperature readings of CoolesSlim below 18 degrees of frost yesterday?",
    ]) {
      expect([question, text(question).startsWith("problem:")]).toEqual([question, true]);
    }
  });

  it("reads «or» inside a comparator phrase as part of its bound, never as a disjunction (#2447 review)", () => {
    const cases: [string, string][] = [
      [
        "How many temperature readings of CoolesSlim above 5 °C and less than or equal to 10 °C yesterday?",
        "5 < t ≤ 10 °C",
      ],
      ["how many readings greater than or equal to 2 °C and below 8 °C", "2 ≤ t < 8 °C"],
      ["how many readings 5 °C or more and below 10 °C", "5 ≤ t < 10 °C"],
      ["скільки замірів більше або дорівнює 2 і нижче 8 °C", "2 ≤ t < 8 °C"],
      ["how many readings above 2 °C but below 8 °C", "2 < t < 8 °C"],
      ["скільки замірів вище 2 °C, але нижче 8 °C", "2 < t < 8 °C"],
      ["how many readings above 2 °C and the temperature below 8 °C", "2 < t < 8 °C"],
      // #2447 review: a period between the bounds is the period's
      [
        "How many temperature readings of CoolesSlim above 5 °C in the last 24 hours and below 10 °C?",
        "5 < t < 10 °C",
      ],
      ["скільки замірів вище 5 °C за добу і нижче 10 °C", "5 < t < 10 °C"],
      [
        "How many temperature readings of CoolesSlim above 5 °C today from 08:00 to 10:00 and below 10 °C?",
        "5 < t < 10 °C",
      ],
      ["скільки замірів вище 5 °C сьогодні з 08:00 до 10:00 і нижче 10 °C", "5 < t < 10 °C"],
      [
        "How many temperature readings of CoolesSlim above 5 °C today from 8 AM to 10 AM and below 10 °C?",
        "5 < t < 10 °C",
      ],
      ["how many readings above 5 °C today from 8 a.m. to 10 a.m. and below 10 °C", "5 < t < 10 °C"],
      ["скільки замірів вище 5 °C сьогодні з 8 ранку до 10 ранку і нижче 10 °C", "5 < t < 10 °C"],
      // #2447 review: a comparison after the value in any supported word
      ["How many temperature readings of CoolesSlim were 5 °C and up yesterday?", "t ≥ 5 °C"],
      ["how many readings 5 °C and warmer", "t ≥ 5 °C"],
      ["скільки замірів 5 °C і тепліше", "t ≥ 5 °C"],
      ["how many readings 2 °C and colder", "t ≤ 2 °C"],
      ["how many readings 2 °C and down", "t ≤ 2 °C"],
      ["how many readings were 5 °C over the last 6 hours", "t = 5 °C (збережене значення, без округлення)"],
    ];
    for (const [question, expected] of cases)
      expect([question, text(question)]).toEqual([question, expected]);
    // a real alternative, an equality beside a comparison word or a comparison with another reading stays refused
    for (const question of [
      "how many readings above 5 °C or below 2 °C",
      "скільки замірів нижче 2 або вище 8 °C",
      "how many readings were 5 °C, not more",
      "How many temperature readings of CoolesSlim today were above 5 °C and higher than the previous reading?",
      "how many readings above 5 °C and higher than yesterday",
      "How many temperature readings of CoolesSlim above 5 °C before the next reading yesterday?",
      "Скільки з останніх замірів температури CoolesSlim були вище 5 °C?",
      "скільки замірів вище 5 °C і вище, ніж учора",
      // #2447 review: two bounds joined in time, or a trend after a bound, are never one value range
      "How many temperature readings of CoolesSlim above 5 °C before the temperature was below 10 °C yesterday?",
      "how many readings above 5 °C until it was below 10 °C",
      "скільки замірів вище 5 °C, поки температура не стала нижче 10 °C",
      "how many readings above 5 °C before it dropped",
      "how many readings above 5 °C until it went down",
      // #2447 review: a temporal link to a clause about the value is an event, never the condition
      "How many temperature readings of CoolesSlim before the temperature was above 5 °C yesterday?",
      "how many readings after it was above 5 °C",
      "скільки замірів після того, як температура була вище 5 °C",
      "скільки замірів, доки температура була нижче 0 °C",
      "how many readings by the time it was above 5 °C",
      "how many readings the last time it was above 5 °C",
      // #2447 review: a minimum or maximum duration of the condition is an episode condition
      "How many temperature readings of CoolesSlim were above 5 °C for at least 10 minutes in the last hour?",
      "how many readings above 5 °C for more than 10 minutes yesterday",
      "скільки замірів вище 5 °C протягом щонайменше 10 хвилин за останню годину",
      "скільки замірів вище 5 °C довше 10 хвилин",
      "скільки замірів вище 5 °C 10 хвилин і довше",
      // #2447 review: how long a condition held after a verb of lasting is not the period
      "How many temperature readings of CoolesSlim when the temperature remained above 5 °C for 10 minutes?",
      "how many readings that stayed above 5 °C for ten minutes",
      "скільки замірів, коли температура трималась вище 5 °C протягом 10 хвилин",
    ]) {
      expect([question, text(question).startsWith("problem:")]).toEqual([question, true]);
    }
    const negative = extractValuePredicate(
      "How many temperature readings of CoolesSlim were negative yesterday?",
    );
    if (negative === null || !("predicate" in negative)) throw new Error("no predicate");
    expect([-1, 0, 2, 3].map((value) => matchesPredicate(value, negative.predicate))).toEqual([
      true,
      false,
      false,
      false,
    ]);
  });

  it("applies the condition to the stored value, with the stated boundaries", () => {
    const parsed = (question: string) => {
      const result = extractValuePredicate(question);
      if (!result || "problem" in result) throw new Error(question);
      return result.predicate;
    };
    const equal = parsed("температура була 25 градусів");
    expect(matchesPredicate(25, equal)).toBe(true);
    expect(matchesPredicate(25.000000001, equal)).toBe(true);
    // a stored 24.96 is not 25, though a display rounds it to 25.0
    expect(matchesPredicate(24.96, equal)).toBe(false);
    const above = parsed("вище 5,5 °C");
    expect([5.5, 5.51].map((value) => matchesPredicate(value, above))).toEqual([false, true]);
    const atLeast = parsed("не нижче 5,5 °C");
    expect(matchesPredicate(5.5, atLeast)).toBe(true);
    const negative = parsed("нижче -2 °C");
    expect([-2, -2.1, 0].map((value) => matchesPredicate(value, negative))).toEqual([false, true, false]);
    const inclusive = parsed("між 2 і 4 °C");
    expect([1.99, 2, 4, 4.01].map((value) => matchesPredicate(value, inclusive))).toEqual([
      false,
      true,
      true,
      false,
    ]);
    const exclusive = parsed("строго між 2 і 4 °C");
    expect([2, 3, 4].map((value) => matchesPredicate(value, exclusive))).toEqual([false, true, false]);
    const tolerance = parsed("25 ± 0,5 °C");
    expect([24.5, 25.5, 25.51].map((value) => matchesPredicate(value, tolerance))).toEqual([
      true,
      true,
      false,
    ]);
    expect(matchesPredicate(Number.NaN, above)).toBe(false);
    // #2447 review: decimal tolerance bounds are exact, so the stored endpoints are inside
    const small = parsed("4.2 ± 0.1 °C");
    expect([small.low, small.high]).toEqual([4.1, 4.3]);
    expect([4.1, 4.2, 4.3].map((value) => matchesPredicate(value, small))).toEqual([true, true, true]);
  });

  it("validates a condition from the conversation context like a parsed one", () => {
    const valid: ValuePredicate = {
      comparator: "between",
      value: null,
      low: 2,
      high: 4,
      lowInclusive: true,
      highInclusive: false,
      tolerance: null,
      unit: "degC",
    };
    expect(validatePredicate(valid)).toEqual(valid);
    expect(validatePredicate(null)).toBeNull();
    for (const forged of [
      { ...valid, unit: "K" },
      { ...valid, comparator: "regex" },
      { ...valid, low: 5, high: 4 },
      { ...valid, low: Number.POSITIVE_INFINITY },
      { ...valid, low: 1e9 },
      { ...valid, extra: "SELECT 1" },
      { ...valid, comparator: "gt", value: null },
      { ...valid, comparator: "gt", value: 4 },
      "t > 4",
      [valid],
    ]) {
      expect(validatePredicate(forged)).toBeUndefined();
    }
  });
});
