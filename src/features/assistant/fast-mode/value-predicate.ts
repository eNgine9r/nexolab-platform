import { withHourOnlyClocks } from "./clock-words";
import { withoutSensorMarkings } from "./sensor-markings";

/**
 * #2440 (AI-06): the value condition of a sample count — «з них температура була 25 градусів», «вище 5,5 °C»,
 * «між 2 і 4 °C», «25 ± 0,5 °C». The condition is read exactly as written (comparator, threshold, unit, inclusive or
 * exclusive bounds, tolerance) and is applied to the stored value of each reading, never to a rounded display value.
 * A condition that cannot be read exactly is reported as such, so the answer refuses or asks instead of counting
 * something else.
 */

export type PredicateComparator = "eq" | "gt" | "gte" | "lt" | "lte" | "between";

export type ValuePredicate = {
  comparator: PredicateComparator;
  /** The threshold of `eq`, `gt`, `gte`, `lt` and `lte`; the centre of a tolerance. */
  value: number | null;
  /** The bounds of `between`. */
  low: number | null;
  high: number | null;
  lowInclusive: boolean;
  highInclusive: boolean;
  /** `25 ± 0.5`: the stated tolerance; the bounds above are its inclusive range. */
  tolerance: number | null;
  /** The thresholds are in degrees Celsius (the only unit of a temperature count). */
  unit: "degC";
};

/** Why a condition the question states cannot be applied exactly. */
export type PredicateProblem =
  /** a unit other than °C (kelvin, Fahrenheit, a pressure unit) */
  | "unit"
  /** «або», «or», more than two bounds, two bounds that do not form one range */
  | "complex"
  /** a value written in words or otherwise not read as a number */
  | "unreadable";

export type PredicateResult = { predicate: ValuePredicate } | { problem: PredicateProblem } | null;

/** The largest magnitude a temperature threshold may have; anything beyond is not a temperature. */
export const MAX_THRESHOLD = 1000;
const EQUAL_EPSILON = 1e-9;

const NUMBER = String.raw`(?:(?:(?:мінус|minus|negative)\s+|[-−]\s?|\+\s?|плюс\s+|plus\s+)?\d+(?:[.,]\d+)?|нул[ья](?![\p{L}])|zero(?![\p{L}]))`;
const CELSIUS = String.raw`(?:\s*(?:°\s*[cс]|℃|°(?!\s*[fkк](?![\p{L}]))|градус\p{L}*(?:\s+цельсія)?|degrees?(?:\s+celsius|\s+c(?![\p{L}]))?|celsius|c(?![\p{L}\p{N}])|с(?![\p{L}\p{N}])))`;
const OTHER_UNIT = String.raw`\s*(?:k(?![\p{L}])|к(?![\p{L}])|кельвін\p{L}*|kelvin\p{L}*|°\s*f|f(?![\p{L}\p{N}])|℉|fahrenheit|фаренгейт\p{L}*|bar(?![\p{L}])|бар(?![\p{L}])|кпа|kpa|мпа|mpa|psi)`;
/** A number that is a period, a clock time, a date or a sensor name is not a threshold. */
const NOT_A_THRESHOLD = String.raw`(?!\s*(?:h(?![\p{L}])|hours?|hrs?|min\p{L}*|days?|weeks?|months?|год\p{L}*|хв\p{L}*|дн\p{L}*|доб\p{L}*|тиж\p{L}*|місяц\p{L}*|день|днів|сек\p{L}*|sec\p{L}*|січ\p{L}*|лют\p{L}*|берез\p{L}*|квіт\p{L}*|трав\p{L}*|черв\p{L}*|лип\p{L}*|серп\p{L}*|верес\p{L}*|жовт\p{L}*|листоп\p{L}*|груд\p{L}*|jan\p{L}*|feb\p{L}*|mar(?:ch)?(?![\p{L}])|apr\p{L}*|may(?![\p{L}])|june?(?![\p{L}])|july?(?![\p{L}])|aug\p{L}*|sep\p{L}*|oct\p{L}*|nov\p{L}*|dec\p{L}*|замір\p{L}*|вимір\p{L}*|показ\p{L}*|запис\p{L}*|readings?|measurements?|samples?|records?|датчик\p{L}*|sensors?|%|відсот\p{L}*|percent))(?![:\d-]\d)`;

function parseNumber(raw: string): number | null {
  const compact = raw.replace(/\s+/gu, " ").trim().toLowerCase();
  if (/^(?:нул[ья]|zero)$/u.test(compact)) return 0;
  const negative = /^(?:мінус|minus|negative|[-−])/u.test(compact);
  const digits = compact.replace(/^(?:мінус|minus|negative|плюс|plus|[-−+])\s?/u, "").replace(",", ".");
  const value = Number(digits);
  if (!Number.isFinite(value)) return null;
  const signed = negative ? -value : value;
  return Math.abs(signed) > MAX_THRESHOLD ? null : signed;
}

type Bound = {
  kind: "lower" | "upper" | "equal";
  value: number;
  inclusive: boolean;
  at: number;
  length?: number;
};

/**
 * Lower case, one dash; dates, clock times and sensor names removed, so «з 10:00 до 12:00», «10.12.2026» or «115-1 і
 * 115-2» are never read as thresholds.
 */
function lower(text: string): string {
  // #2447 review: the hour-only clock times the period parser reads («from 10 today», «8 вечора») become «HH:00» and
  // are removed with the other times below, never read as a temperature value
  return (
    // #2447 review: the sensor markings the target parser reads («К.115 вхід 1», «sensor 115 1») are not values
    withoutSensorMarkings(withHourOnlyClocks(text).normalize("NFKC"))
      .toLowerCase()
      // #2447 review: every apostrophe is the plain one («weren’t», «п’яти»), so «n't» negations are always seen
      .replace(/[\u2018\u2019\u02bc\u0060\u00b4]/gu, "'")
      .replace(/[–—]/gu, "-")
      .replace(/\d{4}-\d{2}-\d{2}(?:[t ]\d{1,2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:z|[+-]\d{2}:?\d{2})?)?/gu, " ")
      .replace(/\d{1,2}:\d{2}(?::\d{2})?/gu, " ")
      // #2447 review: a date with its year; «5.5.» without one ends a sentence after a decimal value («that were
      // 5.5.») unless a date preposition precedes it (below)
      .replace(/(?<![\d.,])\d{1,2}\.\d{1,2}\.\d{2,4}(?![\d])/gu, " ")
      // #2447 review: a range of yearless dates («з 08.12 по 10.12», «from 01.12 to 03.12») is the period's, unless a
      // temperature unit follows it
      .replace(
        /(?<![\p{L}])(?:з|із|від|from|between|між)\s+(?:0[1-9]|[12]\d|3[01])\.(?:0[1-9]|1[0-2])\.?\s*(?:до|по|to|until|till|and|і|-)\s*(?:0[1-9]|[12]\d|3[01])\.(?:0[1-9]|1[0-2])(?:\.(?![\d,]))?(?![\d.,])(?!\s*(?:°|℃|град|degree|celsius|c(?![\p{L}\p{N}])|с(?![\p{L}\p{N}])|±))/gu,
        " ",
      )
      // #2447 review: a yearless date after a date preposition («on 12.12», «за 12.12») is the period's too, unless a
      // unit or a tolerance follows («за 12.12 °C») or a comparison precedes it («більше за 12.12»): then it is a value
      .replace(
        /(?<=(?<![\p{L}])(?:on|for|за|на|у|в)\s+)(?<!(?:above|below|over|under|вище|нижче|понад|більше|менше|than|ніж)\s+(?:за\s+)?)(?:0?[1-9]|[12]\d|3[01])\.(?:0?[1-9]|1[0-2])(?:\.(?![\d,]))?(?![\d.,])(?!\s*(?:°|℃|град|degree|celsius|±|\+\/-|\+-|c(?![\p{L}\p{N}])|с(?![\p{L}\p{N}])|k(?![\p{L}])|к(?![\p{L}])|f(?![\p{L}])))/gu,
        " ",
      )
      // a sensor name («115-2»); #2447 review: never a value range — a sign before it or a temperature unit after it
      // («-100–50 °C») keeps it for the condition
      .replace(
        /(?<![\d.,\-−+])\d{3}-\d{1,2}(?![\d.,])(?!\s*(?:°|℃|град|degree|celsius|c(?![\p{L}\p{N}])|с(?![\p{L}\p{N}])))/gu,
        " ",
      )
      .replace(/\s+/gu, " ")
  );
}

/** Every «comparator number» pair of the text, with the unit that follows the number. */
function comparatorBounds(text: string): {
  bounds: Bound[];
  otherUnit: boolean;
  leftover: boolean;
  negated: boolean;
  rest: string;
} {
  const bounds: Bound[] = [];
  let otherUnit = false;
  // the longer phrases first, so «не нижче» is never read as «нижче»
  const comparators: [RegExp, Bound["kind"], boolean][] = [
    [
      /(?:не\s+нижче|не\s+менше|не\s+холодніше|щонайменше|принаймні|at\s+least|no\s+less\s+than|not\s+below|not\s+under|not\s+less\s+than|(?:not|no)\s+(?:lower|colder)\s+than|no\s+(?:less|fewer)\s+than|більше\s+або\s+дорівнює|вище\s+або\s+дорівнює|greater\s+than\s+or\s+equal\s+to|>=|≥|=>)/u,
      "lower",
      true,
    ],
    [
      /(?:не\s+вище|не\s+більше|не\s+перевищ\p{L}*|не\s+тепліше|щонайбільше|at\s+most|no\s+more\s+than|not\s+above|not\s+over|not\s+more\s+than|(?:not|no)\s+(?:greater|higher|warmer)\s+than|(?:did\s+)?not\s+exceed\p{L}*|didn't\s+exceed\p{L}*|менше\s+або\s+дорівнює|нижче\s+або\s+дорівнює|less\s+than\s+or\s+equal\s+to|<=|≤|=<)/u,
      "upper",
      true,
    ],
    [
      /(?:вище|більше|понад|перевищ\p{L}*|тепліше|above|over|greater\s+than|higher\s+than|more\s+than|warmer\s+than|exceed\p{L}*|>)/u,
      "lower",
      false,
    ],
    [/(?:нижче|менше|холодніше|below|under|less\s+than|lower\s+than|colder\s+than|<)/u, "upper", false],
    [
      /(?:==|=|дорівн\p{L}*|рівн\p{L}*|точно|exactly|equal\p{L}*(?:\s+to)?|становил\p{L}*|становить)/u,
      "equal",
      true,
    ],
  ];
  const taken: [number, number][] = [];
  let rejected = false;
  for (const [pattern, kind, inclusive] of comparators) {
    const regex = new RegExp(
      String.raw`(?<![\p{L}])(?<!(?:не|not|no|never|n't|ніколи|without|без)\s+(?:\p{L}+\s+){0,3})${pattern.source}\s*(?:за\s+|ніж\s+|than\s+|to\s+)?(${NUMBER})(?![\d.,]*\d)${NOT_A_THRESHOLD}(${OTHER_UNIT})?`,
      "giu",
    );
    for (const match of text.matchAll(regex)) {
      const start = match.index ?? 0;
      const end = start + match[0].length;
      if (taken.some(([from, to]) => start < to && end > from)) continue;
      taken.push([start, end]);
      if (match[2]) {
        otherUnit = true;
        continue;
      }
      const value = parseNumber(match[1]);
      if (value === null) {
        // #2447 review: a matched bound whose number fails validation (beyond ±1000) is an unread clause
        rejected = true;
        continue;
      }
      bounds.push({ kind, value, inclusive, at: start });
    }
  }
  // «8 °C і вище», «8 or more»: the comparator after the number
  const after = new RegExp(
    String.raw`(?<![\p{L}\p{N}.,])(${NUMBER})${NOT_A_THRESHOLD}(${CELSIUS})?\s+(?:і|й|та|або|чи|and|or)\s+(вище|більше|тепліше|нижче|менше|холодніше|above|more|higher|greater|warmer|hotter|up|upwards?|over(?!\s+(?:the\s+)?(?:last|past|previous|\d))|below|less|lower|fewer|colder|cooler|down|downwards?|under)(?![\p{L}])`,
    "giu",
  );
  let postfixNegated = false;
  for (const match of text.matchAll(after)) {
    const start = match.index ?? 0;
    const end = start + match[0].length;
    if (taken.some(([from, to]) => start < to && end > from)) continue;
    taken.push([start, end]);
    // #2447 review: «were not 8 °C or more» excludes the bound; the negation before the number is never dropped
    // (#2447 review: up to three words between, as for a comparator before the number: «were not at all 8 °C or more»)
    if (
      /(?:(?<![\p{L}])(?:не|not|never|ні|ніколи|without|без)|n['’]t)(?:\s+\p{L}+){0,3}\s*$/iu.test(
        text.slice(0, start),
      )
    ) {
      postfixNegated = true;
      continue;
    }
    const value = parseNumber(match[1]);
    if (value === null) {
      rejected = true;
      continue;
    }
    // #2447 review: «and up», «and warmer», «і тепліше» are lower bounds; «and down», «and colder» upper ones
    const up = /^(?:вище|більше|тепліше|above|more|higher|greater|warmer|hotter|up|upwards?|over)$/iu.test(
      match[3],
    );
    bounds.push({ kind: up ? "lower" : "upper", value, inclusive: true, at: start });
  }
  // #2447 review: a comparator left over after the readable bounds («… and below five °C») is a condition that
  // cannot be applied; the whole condition is then refused, never the readable part alone
  let rest = text;
  for (const [from, to] of taken) rest = `${rest.slice(0, from)}${" ".repeat(to - from)}${rest.slice(to)}`;
  // #2447 review: a negation the handled phrases did not take («not really above 8») is never read as the positive
  // comparator; the condition is refused
  const negated = postfixNegated || NEGATED_COMPARATOR.test(rest);
  const leftover = LEFTOVER.test(rest) || DANGLING_COMPARISON.test(rest) || negated || rejected;
  return { bounds: bounds.sort((a, b) => a.at - b.at), otherUnit, leftover, negated, rest };
}

/** A value in words («five», «п'ять», «мінус два»): never read as a number here, so a condition with it is refused. */
// #2447 review: number words by their patterns too (-ty, -teen, -десят, -сот), so «below sixty» is never left unread
/** The zero words the number reader (`NUMBER`) reads as 0: «zero», «нуль», «нуля». */
const ZERO_WORD = String.raw`(?:zero|нул[ья])(?![\p{L}])`;
const NUMBER_WORD = String.raw`(?:(?:negative|minus|plus|мінус|плюс)\s+)?(?:zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|\p{L}+teen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|\p{L}+ty(?:-\p{L}+)?|hundred|thousand|нул\p{L}*|один|одн\p{L}*|два|дві|двох|три|трьох|чотир\p{L}*|п['ʼ’]?ят\p{L}*|шість|шести|сім|семи|вісім|восьми|дев['ʼ’]?ят\p{L}*|десят\p{L}*|\p{L}*надцят\p{L}*|двадцят\p{L}*|тридцят\p{L}*|сорок\p{L}*|\p{L}*десят\p{L}*|дев['ʼ’]?ян\p{L}*|сто|ста|\p{L}*сот\p{L}*|тисяч\p{L}*)(?![\p{L}])`;
/**
 * #2447 review: the sign of the value said in words is a comparison with 0 °C. Groups: 1 at or above it
 * («non-negative», «невід'ємні»), 2 at or below it («non-positive», «недодатні»), 3 below it («negative»,
 * «від'ємні», «мінусові», «у мінусі», «subzero»), 4 above it («positive», «додатні», «плюсові», «у плюсі»). Never the
 * sign of a number («negative 5 °C», «мінус два»).
 */
const SIGN_SOURCE = String.raw`(?<![\p{L}])(?:(non[\s\-\u2010\u2011]?negative|не(?:від['ʼ’]?ємн|мінусов|негативн)\p{L}*)|(non[\s\-\u2010\u2011]?positive|не(?:додатн|плюсов|позитивн)\p{L}*)|(negative|від['ʼ’]?ємн\p{L}*|мінусов\p{L}*|негативн\p{L}*|sub[\s\-\u2010\u2011]?zero|(?:below|under)[\-\u2010\u2011]zero|(?:в|у)\s+мінус(?:і|ах)?)|(positive|додатн\p{L}*|плюсов\p{L}*|позитивн\p{L}*|(?:above|over)[\-\u2010\u2011]zero|(?:в|у)\s+плюс(?:і|ах)?))(?![\p{L}])(?!\s*(?:[-−+]?\d|[.,]\d))(?!\s+${NUMBER_WORD})`;

/**
 * #2447 review: the question in the condition's normal form without what the condition grammar reads (sign words,
 * comparators, numbers with their unit, comparison signs), so a caller can check that nothing else restricts the
 * readings.
 */
export function withoutValueWords(question: string): string {
  return lower(question)
    .replace(new RegExp(SIGN_SOURCE, "giu"), " ")
    .replace(new RegExp(String.raw`(?:(?<![\p{L}])|(?=[<>=≥≤]))${COMPARATOR_WORD}(?![\p{L}])`, "giu"), " ")
    .replace(new RegExp(String.raw`(?<![\p{L}\p{N}])${NUMBER}(?:${CELSIUS})?`, "giu"), " ")
    .replace(/±|\+\s*\/\s*-|\+-|[<>=≥≤]/gu, " ")
    .replace(/\s+/gu, " ")
    .trim();
}

/** Whether the question states the sign of the value in words («were negative», «мінусові заміри»). */
export function statesValueSign(text: string): boolean {
  return new RegExp(SIGN_SOURCE, "iu").test(text);
}

/** The question without the sign of the value said in words, so «мінусові» is never read as «мінімум». */
export function withoutValueSigns(text: string): string {
  return text.replace(new RegExp(SIGN_SOURCE, "giu"), " ");
}

const COMPARATOR_WORD = String.raw`(?:не\s+нижче|не\s+менше|не\s+вище|не\s+більше|щонайменше|щонайбільше|принаймні|at\s+least|at\s+most|no\s+(?:less|more)\s+than|вище|нижче|більше|менше|понад|перевищ\p{L}*|тепліше|холодніше|above|over|under|below|greater\s+than|less\s+than|higher\s+than|lower\s+than|more\s+than|warmer\s+than|colder\s+than|exceed\p{L}*|дорівн\p{L}*|рівн\p{L}*|exactly|equal\p{L}*(?:\s+to)?|>=|<=|≥|≤|>|<|=)`;
/**
 * #2447 review: a comparison phrase whose value was not read («below half», «less than half», «under half», «нижче
 * норми», «higher than the previous reading», «more than yesterday»): the next word is not a number, so the clause is
 * unread whatever word stands there; only «over» / «понад» before a period word name the period («over the last day»,
 * «понад добу»). Every supported comparison phrase is covered.
 */
const PERIOD_WORD = String.raw`(?:last|past|previous|next|this|that|yesterday|today|tonight|period|time|whole|entire|days?|hours?|weeks?|months?|years?|night|остан\p{L}*|минул\p{L}*|попередн\p{L}*|наступн\p{L}*|цю|цей|цього|цієї|вчора|учора|сьогодн\p{L}*|доб\p{L}*|дн\p{L}*|день|годин\p{L}*|тиж\p{L}*|місяц\p{L}*|рок\p{L}*|ніч\p{L}*|час\p{L}*|період\p{L}*|весь|всю|увесь)(?![\p{L}])`;
const DANGLING_COMPARISON = new RegExp(
  String.raw`(?:(?<![\p{L}])|(?=[<>=≥≤]))(?!(?:over|понад)\s+(?:(?:the|a|an)\s+)?${PERIOD_WORD})${COMPARATOR_WORD}\s*,?\s*(?!(?:(?:за|ніж|than|to)\s+)?(?:(?:the|a|an)\s+)?(?:[-−+]?\d|minus|мінус|plus|плюс|negative|zero|нул))\p{L}`,
  "iu",
);

const LEFTOVER = new RegExp(
  String.raw`(?:(?<![\p{L}])|(?=[<>=≥≤]))${COMPARATOR_WORD}\s*(?:за\s+|ніж\s+|than\s+|to\s+)?(?:(?:a|an|the)\s+)?(?:${NUMBER_WORD}|${NUMBER}(?![\d.,]*\d))${NOT_A_THRESHOLD}`,
  "iu",
);

const NEGATED_COMPARATOR = new RegExp(
  String.raw`(?<![\p{L}])(?:не|not|n't|never|ніколи\s+не)\s+(?:\p{L}+\s+)?${COMPARATOR_WORD}`,
  "iu",
);

/**
 * A range of values: an optional «між», «від», «between», «from» or «діапазон», two numbers joined by «і», «до», «and»,
 * «to», a dash or dots, and an optional unit. Groups: 1 prefix, 2 low, 3 separator, 4 high, 5 °C unit, 6 another unit.
 * #2476: «у діапазоні від 2 до 4 °C», «in the range from 2 to 4 °C» are one range; «діапазоні» is never left behind
 * to read as the «range» statistic.
 */
const RANGE_SOURCE = String.raw`(?:(?<![\p{L}])(між|between|від|from|діапазон\p{L}*|range)\s+(?:з\s+|із\s+|від\s+|of\s+|from\s+)?)?(?<![\p{L}\p{N}.,:])(${NUMBER})${CELSIUS}?\s*(\s(?:і|й|та|and|до|to|по)\s|[-–—]|\.\.\.?|…)\s*(${NUMBER})(?![\d.,]*\d)${NOT_A_THRESHOLD}(${CELSIUS})?(${OTHER_UNIT})?`;

/** #2447 review: a range carries a temperature unit on either endpoint («2–4 °C», «between 2 °C and 4»). */
function rangeHasUnit(match: RegExpExecArray | string[]): boolean {
  if (match[5]) return true;
  const low = new RegExp(String.raw`^(?:${NUMBER})${CELSIUS}`, "iu");
  const text = match[0];
  const start = text.indexOf(match[2] ?? "");
  return start >= 0 && low.test(text.slice(start));
}

/**
 * #2447 review: the question without the value ranges the condition reads (a prefix or a unit makes it one), so the
 * period is parsed from the rest — one grammar for reading and removing them.
 */
export function withoutValueRanges(question: string): string {
  return question.replace(new RegExp(RANGE_SOURCE, "giu"), (...args: unknown[]) => {
    // #2447 review: only a range with a temperature unit (on either endpoint) is a value range; «from 10 to 12» may be
    // clock hours
    const groups = args.slice(0, 7).map((value) => (typeof value === "string" ? value : "")) as string[];
    return rangeHasUnit(groups) ? " " : groups[0];
  });
}

/** How many temperature values with a unit the question states («2 °C», «4 градуси»). */
function valuesWithUnit(text: string): number {
  return [
    ...text.matchAll(
      new RegExp(String.raw`(?<![\p{L}\p{N}.,:])${NUMBER}(?![\d.,]*\d)${CELSIUS}(?![\p{L}])`, "giu"),
    ),
  ].length;
}

// #2447 review: the value after the negation may be a number word too («were not zero», «не були нульовими»)
const NEGATED_VALUE = String.raw`(?:[-−+]?\d|${NUMBER_WORD}|нульов\p{L}*)`;
const NEGATED_EQUALITY = new RegExp(
  String.raw`(?:(?<![\p{L}])(?:не\s+(?:дорівн\p{L}*|рівн\p{L}*|точно)|не\s+(?:був|була|було|були|становил\p{L}*|склад\p{L}*)\s+${NEGATED_VALUE}|not\s+(?:equal\p{L}*|exactly|at\s+${NEGATED_VALUE}|of\s+${NEGATED_VALUE})|не\s+(?:при|на\s+рівні|з\s+температурою)\s+${NEGATED_VALUE}|(?:was|were|is|are)\s+not\s+${NEGATED_VALUE}|(?:wasn't|weren't|isn't|aren't)\s+${NEGATED_VALUE})|!=|≠|<>)`,
  "iu",
);

/** «не між 2 і 4», «not between 2 and 4»: a negation right before a range or tolerance. */
function negatedBefore(text: string, start: number): boolean {
  // #2447 review: «not within 2-4 °C», «не в межах 2-4 °C», «not in the range 2–4 °C», «weren't in a range of …» negate
  // the condition as well: a negation up to three words before it is never dropped
  return /(?:(?<![\p{L}])(?:не|not|ні|ніколи|never|without|без)|n['’]t)(?:\s+[\p{L}'’]+){0,3}\s*$/u.test(
    text.slice(0, start),
  );
}

/**
 * #2447 review: whether the text left after the clauses read still compares or states a value — a comparison sign
 * («2 < t < 4 °C» reads only «< 4») or a number that is not a period, a time, a count of something, a cabinet's or
 * sensor's name («cabinet 115», «вітрина 120») or a single clock hour after «since», «після», «з» («since 10 today»).
 */
function leavesUnreadValue(source: string): boolean {
  if (/[<>≤≥=]/u.test(source)) return true;
  // #2447 review: a clock window without a unit («from 10 to 12», «з 10 до 12») is the period's, beside any form
  // (#2447 review: the numerator of a fraction of a period, «for 1/2 hour», «½ години», is the period's too)
  const text = source
    .replace(PERIOD_FRACTION, " ")
    .replace(
      new RegExp(
        String.raw`(?<![\p{L}])(?:from|від|з|із)\s+\d{1,2}(?![\d.,]*\d)\s*(?:to|until|till|до|по)\s+\d{1,2}(?![\d.,]*\d)(?!${CELSIUS})`,
        "giu",
      ),
      " ",
    );
  return new RegExp(
    String.raw`(?<![\p{L}\p{N}.,:])(?<!(?:cabinet|showcase|equipment|unit|circuit|sensor|probe|вітрин\p{L}*|шаф\p{L}*|камер\p{L}*|обладнан\p{L}*|холодильник\p{L}*|контур\p{L}*|датчик\p{L}*|№)\s*)(?<!(?<![\p{L}])(?:since|after|before|until|till|о|об|з|із|після|починаючи\s+з)\s+)${NUMBER}(?![\d.,]*\d)${NOT_A_THRESHOLD}(?![\p{L}])`,
    "iu",
  ).test(text);
}

/** Whether the text outside a matched range or tolerance states another condition. */
function hasOtherCondition(text: string, start: number, length: number): boolean {
  const rest = `${text.slice(0, start)} ${text.slice(start + length)}`;
  const { bounds, otherUnit, leftover } = comparatorBounds(rest);
  // #2447 review: a second range or tolerance («… і між 6 і 8 °C», «… та 30 ± 1 °C»), or any other temperature value
  // left in the question, is another clause
  const anotherValue = new RegExp(
    String.raw`(?:±|\+\/-|(?<![\p{L}\p{N}.,:])${NUMBER}(?![\d.,]*\d)${CELSIUS}(?![\p{L}])|(?<![\p{L}])(?:між|between)\s+${NUMBER})`,
    "iu",
  );
  return (
    bounds.length > 0 ||
    otherUnit ||
    leftover ||
    statedValue(rest) !== null ||
    anotherValue.test(rest) ||
    // #2447 review: «between 2 and 4 °C but not 3», «3 ± 1 °C but not 3» leave a value unread
    leavesUnreadValue(rest)
  );
}

/** «була 25 градусів», «was 25 °C»: a stated value needs a temperature unit when no comparator names it. */
function statedValues(text: string): Bound[] {
  const regex = new RegExp(
    String.raw`(?<![\p{L}])(?:був|була|було|були|становив\p{L}*|склад\p{L}*|температур\p{L}*|temperature|is|was|were|of|at|при|на\s+рівні)\s+(${NUMBER})(?![\d.,]*\d)${CELSIUS}(?![\p{L}])`,
    "giu",
  );
  const found: Bound[] = [];
  for (const match of text.matchAll(regex)) {
    const value = parseNumber(match[1]);
    if (value !== null) {
      found.push({ kind: "equal", value, inclusive: true, at: match.index ?? 0, length: match[0].length });
    }
  }
  return found;
}

function statedValue(text: string): Bound | null {
  return statedValues(text)[0] ?? null;
}

/** A bound computed from decimal thresholds, without binary floating-point residue. */
function decimal(value: number): number {
  return Number(value.toFixed(9));
}

function between(
  low: number,
  high: number,
  lowInclusive: boolean,
  highInclusive: boolean,
  tolerance: number | null = null,
  centre: number | null = null,
): ValuePredicate {
  return {
    comparator: "between",
    value: centre,
    low: Math.min(low, high),
    high: Math.max(low, high),
    lowInclusive,
    highInclusive,
    tolerance,
    unit: "degC",
  };
}

function single(kind: Bound["kind"], value: number, inclusive: boolean): ValuePredicate {
  const comparator: PredicateComparator =
    kind === "equal" ? "eq" : kind === "lower" ? (inclusive ? "gte" : "gt") : inclusive ? "lte" : "lt";
  return {
    comparator,
    value,
    low: null,
    high: null,
    lowInclusive: false,
    highInclusive: false,
    tolerance: null,
    unit: "degC",
  };
}

/**
 * The value condition of a temperature question, or why it cannot be applied exactly, or null when the question states
 * none. Ranges are inclusive unless the question says «строго», «не включно» or «exclusive».
 */
export function extractValuePredicate(question: string): PredicateResult {
  const text = lower(question);
  const result = extractFromText(text);
  if (result !== null && "problem" in result) return result;
  // #2447 review: with no condition read, a number that is not a period, a time, a count of something or a name
  // («were at zero», «at 5», «на позначці 4») is a value without its unit; the unit is asked for, never dropped
  // (#2447 review: the numerator of a fraction of a period, «the last 1/2 hour», «½ години», is the period's)
  if (result === null && leavesUnreadValue(text)) return { problem: "unit" };
  // #2447 review: with no condition read, a comparison left in the question («higher than yesterday», «вище, ніж
  // учора», «were equal») compares with something the count cannot apply; «over the last 6 hours», «понад добу» name
  // the period
  const withoutCountComparison = text.replace(COUNT_COMPARISON, " ");
  if (result === null && UNREAD_COMPARISON.test(withoutCountComparison.replace(PERIOD_OVER, " "))) {
    return { problem: "complex" };
  }
  // #2447 review: a number of readings («among the last 10 readings», «з перших 10 замірів», «the last ten samples»)
  // selects readings the count does not select; it is refused, never counted over the whole period
  if (READING_SELECTION.test(withoutCountComparison)) return { problem: "complex" };
  // #2447 review: another or a selected reading («than the previous reading», «before the next reading», «з останніх
  // замірів», «after the first reading») is a condition between readings or a selection the count does not apply
  if (RELATIVE_READING.test(text)) return { problem: "complex" };
  // #2447 review: a condition named without a number (the norm, the limits, a change between readings) is never
  // dropped for a count of every reading
  // #2447 review: degrees of frost or of warmth («18 градусів морозу», «18 degrees of frost») carry the sign in a word;
  // the value is never read with the opposite sign
  if (
    QUALITATIVE_CONDITION.test(text) ||
    BETWEEN_READINGS.test(text) ||
    /(?<![\p{L}])(?:мороз\p{L}*|frost\p{L}*|тепла)(?![\p{L}])/u.test(text) ||
    // #2447 review: «nonzero», «ненульові», «нульові», «zero readings» compare with zero in a word the forms above do
    // not read
    /(?<![\p{L}])(?:non[\s-]?zero|ненульов\p{L}*|нульов\p{L}*|(?<!(?:sub|below|under|above|over)[\s\-\u2010\u2011]*)zero(?=\s+(?:readings?|values?|temperatures?|measurements?|samples?)))(?![\p{L}])/u.test(
      text,
    )
  ) {
    return { problem: "complex" };
  }
  // #2447 review: a tolerance the forms above do not read («5 °C ± 10%», «with a tolerance of 10 percent», «у межах
  // допуску») or a percentage beside the condition («at 5 °C within 10%») is never dropped while the rest is counted
  if (
    (TOLERANCE_MARK.test(text) && (result === null || result.predicate.tolerance === null)) ||
    PERCENT_VALUE.test(text)
  ) {
    return { problem: "complex" };
  }
  // #2447 review: a temporal link to a clause about the value («before the temperature was above 5 °C», «after it
  // rose», «після того як температура …», «доки температура …») asks for readings around an event, never for those
  // matching the clause; «since yesterday», «before 10» name the period
  if (TEMPORAL_VALUE_CLAUSE.test(text)) return { problem: "complex" };
  // #2447 review: a duration the condition must last («for at least 10 minutes», «довше 10 хвилин», «10 хвилин і
  // довше», «lasting an hour») is an episode condition the count does not apply, never a period
  if (DURATION_QUALIFIER.test(text) || SUSTAINED_FOR.test(text)) return { problem: "complex" };
  // #2447 review: a «when», «while», «коли», «якщо» clause is a condition: it is applied only when it states the value
  // condition that was read («коли температура була вище 5 °C»); one about anything else («коли вітрина була
  // завантажена», «when the light was on») refuses the count's condition, never drops it
  for (const clause of text.matchAll(CONDITION_CLAUSE)) {
    if (result === null || !clauseStatesValue(clause[1] ?? "")) return { problem: "complex" };
  }
  // #2447 review: an exclusion of a value in digits or words («but not ten», «але не десять», «а не 10», «except minus
  // five») is never dropped beside any form
  if (EXCLUDED_VALUE.test(text) || NEGATION_OR_HEDGE.test(text)) return { problem: "complex" };
  // #2447 review: an equality read beside a comparison word the grammar did not take («were 5 °C, not more», «5 °C and
  // up» before it was read) is never counted as the stated value alone; «over the last 6 hours» names the period
  if (
    result !== null &&
    result.predicate.comparator === "eq" &&
    result.predicate.tolerance === null &&
    /(?<![\p{L}])(?:more|less|higher|lower|greater|fewer|warmer|colder|hotter|cooler|up|down|upwards?|downwards?|above|below|over|under|least|most|вище|нижче|більше|менше|тепліше|холодніше|понад|щонайменше|щонайбільше)(?![\p{L}])/iu.test(
      text.replace(PERIOD_OVER, " "),
    )
  ) {
    return { problem: "complex" };
  }
  // #2447 review: an inclusion said for one endpoint («lower bound exclusive», «верхня межа включно»), in interval
  // notation («[2; 4)») or that does not fit the bounds read («вище 8 °C включно», «at least 8 exclusive», «25 ± 0,5
  // не включно») is refused, never applied to other bounds than stated
  if (ENDPOINT.test(text) || INTERVAL_NOTATION.test(text)) return { problem: "complex" };
  if (result !== null && !inclusionFits(result.predicate, text)) return { problem: "complex" };
  return result;
}

const TEMPORAL_VALUE_CLAUSE =
  /(?<![\p{L}])(?:(?:before|after|until|till|since|once)\s+(?:the\s+)?(?:temperatures?|temp|it|its|readings?|values?)|(?:доки|відколи)\s+(?:температур\p{L}*|вона|воно|вони|показ\p{L}*|значен\p{L}*|замір\p{L}*)|(?:після|до|перед)\s+(?:того|тим),?\s+як|by\s+the\s+time|(?:the\s+)?(?:last|first|next|previous)\s+time)(?![\p{L}])/iu;
/** The clause after «when», «while», «коли», «якщо», up to a punctuation mark that is not a decimal separator. */
const CONDITION_CLAUSE =
  /(?<![\p{L}])(?:when(?:ever)?|while|if(?!\s+any(?![\p{L}]))|коли|поки|якщо)(?![\p{L}])((?:[^,;.?!]|(?<=\d)[.,](?=\d))*)/giu;
/** The words a clause that states only the value condition may contain beside the condition and the period. */
const CLAUSE_WORD =
  /^(?:вітрин\p{L}*|cabinets?|showcases?|шаф\p{L}*|камер\p{L}*|обладнан\p{L}*|equipment|холодильник\p{L}*|more|less|higher|lower|greater|fewer|warmer|colder|hotter|cooler|up|upwards?|down|downwards?|least|most|equal\p{L}*|exactly|точно|tolerances?|допуск\p{L}*|plus|minus|плюс|мінус|or|або|чи|no|not|не|ні|\p{L}+n't|am|pm|a|p|m|o'clock|oclock|ранку|вечора|ночі|пополудні|since|until|till|before|after|о|об|після|починаючи|протягом|during|ago|тому|now|зараз|hours?|h|hrs?|minutes?|mins?|days?|weeks?|months?|годин\p{L}*|год|хвилин\p{L}*|хв|доб\p{L}*|дн\p{L}*|день|тижн\p{L}*|тиждень|місяц\p{L}*|sensors?|probes?|датчик\p{L}*|температур\p{L}*|temperatures?|temp|it|its|вона|воно|вони|її|значенн\p{L}*|values?|readings?|замір\p{L}*|показ\p{L}*|was|were|is|are|do|does|did|been|be|being|stayed|remained|kept|був|була|було|були|є|становил\p{L}*|трима\p{L}*|залишал\p{L}*|the|a|an|of|at|in|on|for|during|over|за|у|в|на|при|протягом|під|час|з|із|than|ніж|degrees?|градус\p{L}*|celsius|цельсія|c|с|and|і|й|та|а|but|але|though|між|between|від|from|до|to|по|межах|range|діапазон\p{L}*|within|включно|inclusive|exclusive|строго|strictly|still|ще)$/iu;

/**
 * #2447 review: whether a «when» clause states the value condition and nothing else: it reads as a value condition on
 * its own, and beside the condition and the period only words about the value, the verb and joining words remain
 * («коли температура була вище 5 °C»). «when it was loaded», «while the temperature was stable», «… і світло було
 * увімкнене» state another restriction.
 */
function clauseStatesValue(clause: string): boolean {
  const own = extractFromText(clause);
  if (own === null || "problem" in own) return false;
  const left = clause
    .replace(new RegExp(SIGN_SOURCE, "giu"), " ")
    .replace(new RegExp(COMPARATOR_WORD, "giu"), " ")
    .replace(new RegExp(String.raw`${NUMBER}(?:${CELSIUS})?`, "giu"), " ")
    // a period in words inside the clause («for the last two hours», «за годину з чвертю») is the period's
    .replace(SPELLED_PERIOD, " ")
    .replace(new RegExp(PERIOD_WORD, "giu"), " ");
  return [...left.matchAll(/\p{L}+(?:'\p{L}+)?/gu)].every(([word]) => CLAUSE_WORD.test(word));
}
/**
 * #2447 review: «neither … nor», «ні … ні», «ані … ані» negate both bounds; «failed to exceed» negates its bound;
 * «hardly», «just above», «трохи вище», «майже» blur it. Each is refused, never read as the plain bounds.
 */
const NEGATION_OR_HEDGE =
  /(?<![\p{L}])(?:neither|nor|(?:ні|ані)\s[\s\S]*?(?<![\p{L}])(?:ні|ані)|hardly|barely|scarcely|almost|nearly|ледве|ледь|майже|fail(?:s|ed|ing)?\s+to|не\s+змог\p{L}*|не\s+вдал\p{L}*|(?:just|slightly|a\s+bit|a\s+little|трохи|трішки|дещо|злегка)\s+(?:above|below|over|under|more|less|higher|lower|warmer|colder|вище|нижче|більше|менше|тепліше|холодніше))(?![\p{L}])/iu;
const EXCLUDED_VALUE = new RegExp(
  String.raw`(?<![\p{L}])(?:not|except|excluding|other\s+than|apart\s+from|but|крім|окрім|за\s+винятком|виключаючи|не\s+включаючи|але|а|не)\s+(?:(?:not|не|for|для|at|при|the|a|of)\s+)*(?:${NUMBER}(?![\d.,]*\d)${NOT_A_THRESHOLD}(?![\p{L}\p{N}])|${NUMBER_WORD})`,
  "iu",
);
/** The text without the period words, durations and period prepositions («in the last 24 hours», «за добу»). */
function withoutPeriods(text: string): string {
  return (
    text
      .replace(SPELLED_PERIOD, " ")
      .replace(
        new RegExp(
          String.raw`\d+(?:[.,]\d+)?\s*(?:h(?![\p{L}])|hours?|hrs?|min\p{L}*|days?|weeks?|months?|год\p{L}*|хв\p{L}*|дн\p{L}*|доб\p{L}*|тиж\p{L}*|місяц\p{L}*|день)`,
          "giu",
        ),
        " ",
      )
      .replace(new RegExp(PERIOD_WORD, "giu"), " ")
      .replace(/(?<![\p{L}])(?:in|over|during|for|within|of|за|протягом|у|в|на)(?![\p{L}])/giu, " ")
      // the meridiem and clock words of a time already removed («8 AM» → «am», «8 ранку» → «ранку»)
      .replace(
        /(?<![\p{L}])(?:a\.?\s?m\.?|p\.?\s?m\.?|o'clock|oclock|ранку|вечора|ночі|дня|пополудні)(?![\p{L}])/giu,
        " ",
      )
      // a clock window whose times were removed («from 08:00 to 10:00» → «from to»), or a clock preposition left bare
      .replace(
        /(?<![\p{L}])(?:from|з|із|від|between|між)\s+(?:to|until|till|до|по|and|і|й|та)(?![\p{L}])/giu,
        " ",
      )
      .replace(
        /(?<![\p{L}])(?:since|after|before|until|till|at|о|об|з|із|від|після|до|по)\s*(?=(?:(?:and|і|й|та|but|але)(?![\p{L}])|,|$))/giu,
        " ",
      )
  );
}
/** What may stand between the two bounds of one range: the unit, a comma, a plain conjunction and the target. */
const BOUND_JOIN =
  /^(?:\s|,|;|°\s*[cс]?|℃|градус\p{L}*|degrees?|celsius|цельсія|c(?![\p{L}])|с(?![\p{L}])|and|і|й|та|but|але|а|though|the|it|temperature|температура|was|were|is|був|була|було|були|on|at|sensors?|probes?|channels?|датчик\p{L}*|канал\p{L}*|cabinets?|showcases?|вітрин\p{L}*|шаф\p{L}*|камер\p{L}*|equipment|обладнан\p{L}*|k|к)*$/iu;
const INCLUSIVE_WORD =
  /(?<![\p{L}])(?<!(?:не|not)\s+)(?:inclusive(?:ly)?|included|including|включно|включаючи|включн\p{L}*|включен\p{L}*)(?![\p{L}])/iu;
const EXCLUSIVE_WORD =
  /(?<![\p{L}])(?:exclusive(?:ly)?|excluded|excluding|strictly|строго|невключн\p{L}*|(?:не|not)\s+(?:включ\p{L}*|includ\p{L}*|inclusive)|виключно\s+меж\p{L}*|виключаючи)(?![\p{L}])/iu;
/** One endpoint of a range named on its own: «lower bound», «upper limit», «нижня межа», «верхня границя». */
const ENDPOINT =
  /(?<![\p{L}])(?:lower|upper|left|right|bottom|top|нижн\p{L}*|верхн\p{L}*|лів\p{L}*|прав\p{L}*)\s+(?:bound\p{L}*|end\p{L}*|limit\p{L}*|boundar\p{L}*|меж\p{L}*|границ\p{L}*|кра\p{L}*)(?![\p{L}])/iu;
const INTERVAL_NOTATION = new RegExp(String.raw`[\[(]\s*${NUMBER}\s*[,;]\s*${NUMBER}\s*[\])]`, "iu");

/** Whether every word of inclusion in the question fits the bounds read («від 2 до 4 включно», «строго вище 8»). */
function inclusionFits(predicate: ValuePredicate, text: string): boolean {
  const inclusive = INCLUSIVE_WORD.test(text);
  const exclusive = EXCLUSIVE_WORD.test(text);
  if (!inclusive && !exclusive) return true;
  if ((inclusive && exclusive) || (predicate.comparator === "eq" && predicate.tolerance === null))
    return false;
  const bounds =
    predicate.comparator === "between"
      ? [predicate.lowInclusive, predicate.highInclusive]
      : [predicate.comparator === "gte" || predicate.comparator === "lte"];
  return bounds.every((bound) => bound === inclusive);
}

const UNREAD_COMPARISON = new RegExp(
  String.raw`(?:(?<![\p{L}])|(?=[<>=≥≤]))${COMPARATOR_WORD}(?![\p{L}])`,
  "iu",
);
/** «over», «понад» before a period («over the last 6 hours», «over 6 hours», «понад добу»). */
/**
 * A period said in words, fractions included («the last twenty hours», «one and a half hours», «a quarter of an hour»,
 * «за дві з половиною години», «за годину з чвертю», «за три чверті години», «за півдня»): the period parser reads it,
 * not the condition.
 */
export const SPELLED_PERIOD = new RegExp(
  String.raw`(?<![\p{L}])(?:(?:a|an|and|of|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|\p{L}+teen|twenty|thirty|forty|fifty|sixty|half|quarters?|одн\p{L}*|дв\p{L}*|три|трьох|чотир\p{L}*|п'ят\p{L}*|шіст\p{L}*|шість|сім|сем\p{L}*|вісім|восьм\p{L}*|дев'ят\p{L}*|десят\p{L}*|\p{L}*надцят\p{L}*|двадцят\p{L}*|тридцят\p{L}*|сорок\p{L}*|пів|півтор\p{L}*|чверт\p{L}*|половин\p{L}*|з|і|й)[\s-]+)+(?:hours?|hrs?|minutes?|mins?|days?|weeks?|months?|годин\p{L}*|год|хвилин\p{L}*|хв|доб\p{L}*|дн\p{L}*|день|тижн\p{L}*|тиждень|місяц\p{L}*)(?![\p{L}])(?:\s+(?:and|з|і)\s+(?:a\s+)?(?:half|quarter|three\s+quarters|половиною|чвертю)(?![\p{L}]))?|(?<![\p{L}])(?:hours?|hrs?|minutes?|mins?|days?|weeks?|годин\p{L}*|хвилин\p{L}*|доб\p{L}*|дн\p{L}*|день|тижн\p{L}*|тиждень)\s+(?:and|з|і)\s+(?:a\s+)?(?:half|quarter|three\s+quarters|половиною|чвертю)(?![\p{L}])|(?<![\p{L}])пів(?:доби|дня|години|тижня|місяця)(?![\p{L}])`,
  "giu",
);
/** A cardinal said in words, without the broad patterns of NUMBER_WORD («відсоток» is not one). */
const CARDINAL_WORD = String.raw`(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty|thirty|forty|fifty|hundred|один|одн(?:ого|ому|им|ієї|у|а)|два|дві|двох|три|трьох|чотир\p{L}*|п'ят\p{L}*|шіст\p{L}*|шість|сім|семи|вісім|восьми|дев'ят\p{L}*|десят(?:и|ь|ьох)|двадцят\p{L}*|тридцят\p{L}*|сорок\p{L}*|сто|ста)`;
const DURATION_UNIT = String.raw`(?:seconds?|secs?|minutes?|mins?|hours?|hrs?|h|days?|секунд\p{L}*|сек|хвилин\p{L}*|хв|годин\p{L}*|год|доб\p{L}*|дн\p{L}*)`;
const DURATION_QUALIFIER = new RegExp(
  String.raw`(?<![\p{L}])(?:(?:at\s+least|at\s+most|no\s+(?:less|more)\s+than|(?:more|less|fewer|longer|shorter)\s+than|longer|shorter|up\s+to|lasting|щонайменше|щонайбільше|принаймні|не\s+менше|не\s+більше|не\s+довше|більше|менше|довше|коротше|тривал\p{L}*)\s+(?:(?:ніж|за|than|of|for)\s+)?(?:\d+(?:[.,]\d+)?|${CARDINAL_WORD}|a|an|half|пів|півтор\p{L}*)\s*${DURATION_UNIT}|\d+(?:[.,]\d+)?\s*${DURATION_UNIT}\s+(?:і|й|та|або|чи|and|or)\s+(?:довше|більше|longer|more))(?![\p{L}])`,
  "iu",
);
/**
 * #2447 review: a duration after a verb of lasting («remained above 5 °C for 10 minutes», «трималась вище 5 °C протягом
 * 10 хвилин») is how long the condition must hold, never the period; «stayed below 5 °C for the last 6 hours» is.
 */
const SUSTAINED_FOR = new RegExp(
  String.raw`(?<![\p{L}])(?:remain\p{L}*|stay\p{L}*|kept|held|persist\p{L}*|трима\p{L}*|протрима\p{L}*|залиша\p{L}*|утриму\p{L}*)(?![\p{L}])[^,;?!]*?(?<![\p{L}])(?:for|during|протягом|впродовж)\s+(?:(?:the|a|an)\s+)?(?:\d+(?:[.,]\d+)?|${CARDINAL_WORD}|a|an|half|пів)\s*${DURATION_UNIT}(?![\p{L}])`,
  "iu",
);
const SAMPLE_NOUN = String.raw`(?:замір\p{L}*|вимір\p{L}*|показ\p{L}*|запис\p{L}*|значен\p{L}*|readings?|measurements?|samples?|records?|values?)`;
const RELATIVE_READING = new RegExp(
  String.raw`(?<![\p{L}])(?:previous|preceding|prior|next|following|subsequent|last|first|latest|earliest|попередн\p{L}*|наступн\p{L}*|останн\p{L}*|перш\p{L}*)\s+${SAMPLE_NOUN}(?![\p{L}])`,
  "iu",
);
/** A comparison of the count itself with a number of readings («більше 100 записів», «more than 100 readings»). */
const COUNT_COMPARISON = new RegExp(
  String.raw`${COMPARATOR_WORD}\s*(?:за\s+|ніж\s+|than\s+)?(?:\d+|${CARDINAL_WORD})\s*${SAMPLE_NOUN}(?![\p{L}])`,
  "giu",
);
const PERIOD_OVER = new RegExp(
  String.raw`(?<![\p{L}])(?:over|понад)\s+(?=(?:(?:the|a|an)\s+)?(?:last|past|previous|${PERIOD_WORD}|\d+(?:[.,]\d+)?\s*(?:h(?![\p{L}])|hours?|hrs?|min\p{L}*|days?|weeks?|months?|год\p{L}*|хв\p{L}*|дн\p{L}*|доб\p{L}*|тиж\p{L}*|місяц\p{L}*|день)))`,
  "giu",
);
/** A number of readings («10 readings», «перших 10 замірів», «ten samples»). */
const READING_SELECTION = new RegExp(
  String.raw`(?:(?<![\p{L}\p{N}.,:\-])\d+|(?<![\p{L}\-])${CARDINAL_WORD})\s*${SAMPLE_NOUN}(?![\p{L}])`,
  "iu",
);
/** The numerator of a fraction of a period («1/2 hour», «½ години» after NFKC). */
const PERIOD_FRACTION =
  /\d+(?:[.,]\d+)?\s*[/\u2044]\s*(?=\d+(?:[.,]\d+)?\s*(?:h(?![\p{L}])|hours?|hrs?|min\p{L}*|days?|weeks?|months?|год\p{L}*|хв\p{L}*|дн\p{L}*|доб\p{L}*|тиж\p{L}*|місяц\p{L}*|день))/giu;
/** A tolerance said in any form: «±», «+/-», «плюс-мінус», «plus or minus», «з допуском», «tolerance». */
const TOLERANCE_MARK =
  /±|\+\s*\/\s*-|\+\s*-|(?<![\p{L}])(?:плюс[\s-]*мінус|plus[\s-]*(?:or[\s-]*|\/\s*)?minus|допуск\p{L}*|tolerances?)(?![\p{L}])/iu;
/**
 * #2447 review: a condition named without a number: the norm or the limits («в нормі», «поза нормою», «допустимі»,
 * «підвищена температура», «within limits», «out of spec») or a change between readings («зростала», «падала»,
 * «rising»). A range that states its numbers («в межах 2–4 °C», «in the range 2-4 °C») is read as a range instead.
 */
const QUALITATIVE_CONDITION = new RegExp(
  String.raw`(?<![\p{L}])(?:норм\p{L}*|ненорм\p{L}*|допустим\p{L}*|недопустим\p{L}*|аномальн\p{L}*|підвищен\p{L}*|знижен\p{L}*|понижен\p{L}*|(?:за|поза)\s+межами|поза\s+діапазон\p{L}*|(?:в|у)\s+межах|normal(?:ly)?|abnormal(?:ly)?|norms?|anomal\p{L}*|elevated|(?:with)?in\s+(?:the\s+)?(?:normal\s+|allowed\s+|acceptable\s+)?(?:limits?|range|spec\p{L}*|bounds)|out(?:side)?\s+(?:of\s+)?(?:the\s+)?(?:normal\s+|allowed\s+|acceptable\s+)?(?:limits?|range|spec\p{L}*|bounds)|in[\s-]range|out[\s-]of[\s-]range|off[\s-]spec|зроста\p{L}*|зрос(?:ла|ли|ло)?|зріс|пада\p{L}*|впа(?:ла|в|ли|ло)|знижу\p{L}*|знизи\p{L}*|підвищу\p{L}*|підвищи\p{L}*|збільшу\p{L}*|зменшу\p{L}*|ris(?:e|es|ing)|rose|increas\p{L}*|decreas\p{L}*|fall(?:s|ing)?|fell|climb\p{L}*|grow(?:s|ing)?|grew|declin\p{L}*|drop(?:s|ped|ping)?|(?:went|go(?:es)?|going|gone)\s+(?:up|down))(?![\p{L}])(?!\s*(?:(?:of|from|between|від|між|з|із)\s+)?[-−+]?\d)(?!\s+(?:below|under|above|over|beneath|нижче|вище|понад)(?![\p{L}]))`,
  "iu",
);
/**
 * #2447 review: a condition on the difference between readings («differ by more than 2 °C», «changed by 1 °C», «з
 * різницею понад 2 °C», «стрибки») or on several sensors at once («on at least 3 sensors», «одночасно на всіх
 * датчиках») or a rate («5 °C/h», «1 °C на годину», «швидкість») is not a condition on each stored value; it is refused,
 * never read as a threshold of the value.
 */
const BETWEEN_READINGS =
  /(?:°\s*[cс]?|℃|градус\p{L}*|degrees?)\s*(?:\/|per|на)\s*(?:h|hrs?|hours?|min\p{L}*|годин\p{L}*|год|хвилин\p{L}*|хв|s|sec\p{L}*|сек\p{L}*)(?![\p{L}])|(?<![\p{L}])(?:rates?|швидкіст\p{L}*|differ\p{L}*|difference\p{L}*|deltas?|chang(?:e|es|ed|ing)|variation\p{L}*|fluctuat\p{L}*|jumps?|spikes?|відрізн\p{L}*|різниц\p{L}*|перепад\p{L}*|змінил\p{L}*|змінюв\p{L}*|зміною|коливан\p{L}*|стрибк\p{L}*|сплеск\p{L}*|simultaneous\p{L}*|at\s+once|at\s+the\s+same\s+time|одночасн\p{L}*|водночас|(?:at\s+least|at\s+most|more\s+than|fewer\s+than|less\s+than|щонайменше|щонайбільше|принаймні|більше\s+(?:ніж\s+)?|менше\s+(?:ніж\s+)?|понад)\s*\d+\s+(?:sensors?|probes?|датчик\p{L}*))(?![\p{L}])/iu;
/** A value in percent («10%», «10 percent», «10 відсотків»). */
const PERCENT_VALUE = new RegExp(
  String.raw`(?<![\p{L}\p{N}.,])${NUMBER}\s*(?:%|percent\p{L}*|per\s+cent|відсот\p{L}*)`,
  "iu",
);

function extractFromText(text: string): PredicateResult {
  // #2447 review: «were negative», «мінусові», «positive» compare the value with 0 °C; never an unconditional count
  const sign = new RegExp(SIGN_SOURCE, "iu").exec(text);
  if (sign) {
    const blanked = `${text.slice(0, sign.index)}${" ".repeat(sign[0].length)}${text.slice(sign.index + sign[0].length)}`;
    const other = extractFromText(blanked);
    // another condition beside the sign («negative and below -5 °C», «мінусові і плюсові») is never dropped; «not
    // negative», «не мінусові» exclude it; «or missing» joins an alternative; «above negative» compares it
    if (other !== null) return "problem" in other ? other : { problem: "complex" };
    // #2447 review: nor is what is left beside it: an unread value or comparison sign («negative but not -5», «except
    // zero») or an exclusion or negation after it («крім мінус п'яти», «other than 4») refuses the whole condition
    if (
      negatedBefore(text, sign.index) ||
      leavesUnreadValue(blanked) ||
      // #2447 review: the sign of a deviation, an error or a change («negative deviation», «додатна зміна») is not
      // the sign of the temperature
      /^\s*(?:\p{L}+\s+)?(?:deviations?|errors?|offsets?|trends?|changes?|differences?|deltas?|drifts?|slopes?|rates?|відхилен\p{L}*|похибк\p{L}*|тренд\p{L}*|динамік\p{L}*|змін\p{L}*|різниц\p{L}*|дельт\p{L}*|зсув\p{L}*|швидкіст\p{L}*)(?![\p{L}])/u.test(
        text.slice(sign.index + sign[0].length),
      ) ||
      /(?<![\p{L}])(?:not|never|except|excluding|without|apart\s+from|other\s+than|не|ні|крім|окрім|без|за\s+винятком|виключаючи)(?![\p{L}])|n't/u.test(
        text.slice(sign.index + sign[0].length),
      ) ||
      /(?<![\p{L}])(?:або|or|поза|outside)(?![\p{L}])/u.test(text) ||
      new RegExp(String.raw`${COMPARATOR_WORD}\s*(?:за\s+|ніж\s+|than\s+)?$`, "iu").test(
        text.slice(0, sign.index),
      )
    ) {
      return { problem: "complex" };
    }
    if (sign[1]) return { predicate: single("lower", 0, true) };
    if (sign[2]) return { predicate: single("upper", 0, true) };
    return { predicate: single(sign[3] ? "upper" : "lower", 0, false) };
  }
  // #2447 review: «not equal to 4», «не дорівнює 4», «не була 25 градусів» ask for the opposite subset; it is never
  // counted as equality
  if (NEGATED_EQUALITY.test(text)) return { problem: "complex" };
  // #2447 review: a number the condition cannot read whole («2e1», «1.5e-1», «½») is refused, never read as its
  // first digits (a normalized «½» is 1, the fraction slash U+2044 and 2)
  if (
    /\d(?:[.,]\d+)?\s*[eе][+\-−]?\d/u.test(text) ||
    // #2447 review: a decimal without its integer part («.5 °C», «-.5 °C»)
    // (#2447 review: never a duration, «in the last .5 hours»)
    new RegExp(String.raw`(?<![\p{L}\p{N}.,])[-−+]?[.,]\d+(?![\d.,]*\d)${NOT_A_THRESHOLD}`, "u").test(text) ||
    new RegExp(String.raw`[¼½¾⅓⅔⅛]${NOT_A_THRESHOLD}`, "u").test(text)
  ) {
    return { problem: "unreadable" };
  }
  // #2447 review: a slash fraction («1/2 °C») is refused too; a full date «14/12/2026» is not a fraction
  // #2447 review: a fraction of a period («за останні 1/2 години», «½ години») is the period's, not a threshold
  if (
    new RegExp(
      String.raw`(?<![\d.,/\u2044])\d+(?:[.,]\d+)?\s*[/\u2044]\s*\d+(?:[.,]\d+)?(?![\d.,]*\d|\s*[/\u2044])${NOT_A_THRESHOLD}`,
      "u",
    ).test(text)
  ) {
    return { problem: "unreadable" };
  }
  // #2447 review: a Fahrenheit or kelvin value is never counted on the Celsius scale
  if (
    /(?:°\s*[fkк](?![\p{L}])|℉|\u212a|fahrenheit|фаренгейт\p{L}*|kelvin\p{L}*|кельвін\p{L}*|(?:degrees?|градус\p{L}*)\s+[fkк](?![\p{L}])|(?<![\p{L}\p{N}.,])\d+(?:[.,]\d+)?\s*f(?![\p{L}\p{N}]))/u.test(
      text,
    )
  ) {
    return { problem: "unit" };
  }
  // #2447 review: a value in another unit anywhere in the condition («at 4 K», «above 2 °C and at 277 K», «between 2
  // and 4 °C and at 277 K», «3 ± 1 °C and at 277 K») is refused with the whole condition before any form is read,
  // never dropped while the readable part is counted
  if (new RegExp(String.raw`(?<![\p{L}\p{N}.,:])${NUMBER}(?![\d.,]*\d)${OTHER_UNIT}`, "iu").test(text)) {
    return { problem: "unit" };
  }
  // #2447 review: a value written in words with a unit («at five °C», «при п'яти градусах») is not read; it is refused,
  // never dropped for an unconditional count
  // (#2447 review: the zero words the number reader reads, «below zero °C», «нижче нуля градусів», are read)
  if (
    new RegExp(String.raw`(?<![\p{L}])(?!${ZERO_WORD})${NUMBER_WORD}${CELSIUS}(?![\p{L}])`, "iu").test(text)
  ) {
    return { problem: "unreadable" };
  }
  // #2447 review: any temperature unit without digits before it («at sixty °C», «при дев'яноста градусах») states a
  // value in words the list above may not know; it is refused, never dropped
  if (
    new RegExp(
      String.raw`(?<![\d.,]\s*)(?<!(?<![\p{L}])${ZERO_WORD}\s*)(?<!(?:degrees?|градус\p{L}*)\s+)(?:°|℃|градус\p{L}*|degrees?|celsius|цельсія)`,
      "iu",
    ).test(text)
  ) {
    return { problem: "unreadable" };
  }
  // #2447 review: «або», «поза» join or exclude conditions; one of them alone is never the answer
  const disjunction = /(?<![\p{L}])(?:або|or|поза|outside|за\s+межами)(?![\p{L}])/u.test(text);
  // a tolerance: «25 ± 0,5 °C», «25 +/- 0.5», «25 з допуском 0,5» (#2447 review: the width is a whole number, never a duration, «within 6 hours», «within 12 hours»)
  const tolerance = new RegExp(
    String.raw`(?<![\p{L}\p{N}.,])(${NUMBER})${CELSIUS}?\s*(?:±|\+\/-|\+-|з\s+допуском|with\s+a\s+tolerance\s+of|within)\s*(\d+(?:[.,]\d+)?)(?![\d.,]*\d)${NOT_A_THRESHOLD}${CELSIUS}?(${OTHER_UNIT})?`,
    "iu",
  ).exec(text);
  if (tolerance) {
    if (tolerance[3]) return { problem: "unit" };
    // #2447 review: another condition beside the tolerance is never dropped; «не 25 ± 0,5» excludes it
    if (
      disjunction ||
      negatedBefore(text, tolerance.index) ||
      hasOtherCondition(text, tolerance.index, tolerance[0].length)
    )
      return { problem: "complex" };
    const centre = parseNumber(tolerance[1]);
    const width = parseNumber(tolerance[2]);
    if (centre === null || width === null || width < 0) return { problem: "unreadable" };
    // #2447 review: «4.2 ± 0.1» has the decimal bounds 4.1 and 4.3, not the binary 4.1000000000000005
    return {
      predicate: between(decimal(centre - width), decimal(centre + width), true, true, width, centre),
    };
  }
  const exclusive = /(?:строго|не\s+включно|виключно\s+межі|exclusive|strictly)/u.test(text);
  // a range: «між 2 і 4 °C», «від 2 до 4 градусів», «between 2 and 4 °C», «2-4 °C», «у діапазоні 2…4 °C»
  const range = new RegExp(RANGE_SOURCE, "iu").exec(text);
  const rangeUnit = range ? rangeHasUnit(range) : false;
  if (range && (range[1] || rangeUnit)) {
    if (range[6]) return { problem: "unit" };
    // #2447 review: «між 2 і 4», «from 10 to 12» without a unit may be clock hours or degrees. Beside another,
    // readable condition («above 5 °C from 10 to 12») it is the period and the condition is read without it; alone
    // the unit is asked for
    if (!rangeUnit) {
      const blanked = `${text.slice(0, range.index)}${" ".repeat(range[0].length)}${text.slice(range.index + range[0].length)}`;
      const other = extractFromText(blanked);
      if (other) return other;
      // #2447 review: «від 10 до 12», «from 10 to 12» name a clock window the period parser reads; with no other
      // condition the count is unconditional over it. «між 2 і 4» without a unit may be degrees: the unit is asked for
      return /^(?:від|from)$/iu.test(range[1] ?? "") ? null : { problem: "unit" };
    }
    // #2447 review: «2 °C and 4 °C» without «між», «від», «between» or «from» may list two values; it is never read as
    // the range between them
    if (!range[1] && /^\s+(?:і|й|та|and)\s+$/iu.test(range[3])) return { problem: "complex" };
    // #2447 review: another condition beside the range is never dropped; «не між 2 і 4» excludes the range
    if (
      disjunction ||
      negatedBefore(text, range.index) ||
      hasOtherCondition(text, range.index, range[0].length)
    ) {
      return { problem: "complex" };
    }
    const low = parseNumber(range[2]);
    const high = parseNumber(range[4]);
    if (low === null || high === null) return { problem: "unreadable" };
    return { predicate: between(low, high, !exclusive, !exclusive) };
  }
  const { bounds, otherUnit, leftover, negated, rest } = comparatorBounds(text);
  if (otherUnit) return { problem: "unit" };
  if (leftover) return { problem: bounds.length || negated ? "complex" : "unreadable" };
  // #2447 review: a stated value beside a bound («below 0 °C or at 4 °C») is a second clause, never dropped
  if (bounds.length && statedValue(rest) !== null) return { problem: "complex" };
  // #2447 review: «at 2 °C or at 4 °C» states two values; one of them alone is never the condition
  if (!bounds.length && statedValues(text).length > 1) return { problem: "complex" };
  const stated = bounds.length ? null : statedValue(text);
  // #2447 review: «not at 4 °C», «не при 4 °C» exclude the value; a stated value after a negation is refused
  if (stated && negatedBefore(text, stated.at)) return { problem: "complex" };
  const all = stated ? [stated] : bounds;
  if (!all.length) {
    // #2447 review: a temperature value in the question that no form above reads («скільки замірів 4 °C») is a
    // condition the count cannot apply exactly; it is refused, never dropped for an unconditional count
    const bareValue = new RegExp(
      String.raw`(?<![\p{L}\p{N}.,:])${NUMBER}(?![\d.,]*\d)${CELSIUS}(?![\p{L}])`,
      "iu",
    );
    if (bareValue.test(text)) return { problem: "complex" };
    // #2447 review: a value stated without a unit («were 5 yesterday», «були 5 за вчора», «при 5») asks for its unit,
    // never becomes an unconditional count («at 5» may be a clock time and is left to the period)
    const unitless = new RegExp(
      String.raw`(?<![\p{L}])(?:був|була|було|були|становив\p{L}*|склад\p{L}*|is|was|were|equals?|equal\s+to|дорівнює|дорівнювала|при|на\s+рівні|values?(?:\s+of)?|valued\s+at|значенн\p{L}*)\s+${NUMBER}(?![\d.,]*\d)${NOT_A_THRESHOLD}(?![\p{L}\p{N}])`,
      "iu",
    );
    return unitless.test(text) ? { problem: "unit" } : null;
  }
  // #2447 review: «or» inside a comparator phrase read with its clause («less than or equal to», «8 °C or more», «більше
  // або дорівнює») joins nothing; only what is left after the clauses read may join an alternative
  if (all.length > 1 && /(?<![\p{L}])(?:або|or|поза|outside|за\s+межами)(?![\p{L}])/u.test(rest)) {
    return { problem: "complex" };
  }
  // #2447 review: more temperature values with a unit than the clauses read («at 2 °C or 4 °C») leave a clause unread;
  // the condition is refused, never applied in part
  if (valuesWithUnit(text) > all.length) return { problem: "complex" };
  // #2447 review: «або», «or» left after the clauses read («at 2 °C or 4») joins an alternative the count cannot apply;
  // the comparator phrases that contain it («8 °C або більше») were taken with their clause
  const remaining = stated
    ? `${rest.slice(0, stated.at)}${" ".repeat(stated.length ?? 0)}${rest.slice(stated.at + (stated.length ?? 0))}`
    : rest;
  if (/(?<![\p{L}])(?:або|or)(?![\p{L}])/iu.test(remaining)) return { problem: "complex" };
  // #2447 review: another number joined to the clause («at 2 °C and 4», «вище 8 °C, 10») is an unread value
  if (
    new RegExp(
      String.raw`(?:(?<![\p{L}])(?:і|й|та|and)|,)\s*${NUMBER}(?![\d.,]*\d)${NOT_A_THRESHOLD}`,
      "iu",
    ).test(remaining)
  ) {
    return { problem: "complex" };
  }
  // #2447 review: whatever is left after the clauses read must not compare or state another value: a comparison sign
  // («2 < t < 4 °C» reads only «< 4») or a number that is not a period, a time or a count of something refuses the
  // condition instead of applying its readable part
  if (leavesUnreadValue(remaining)) return { problem: "complex" };
  if (all.length === 1) return { predicate: single(all[0].kind, all[0].value, all[0].inclusive) };
  // #2447 review: two bounds are one range only when plain conjunction joins them («above 2 °C and below 8 °C», «вище 2,
  // але нижче 8»); a temporal or other link («above 5 °C before the temperature was below 10 °C») is refused, never
  // intersected
  // (#2447 review: a period between the bounds, «above 5 °C in the last 24 hours and below 10 °C», is the period's)
  if (all.length === 2 && !stated && !BOUND_JOIN.test(withoutPeriods(rest.slice(all[0].at, all[1].at)))) {
    return { problem: "complex" };
  }
  if (all.length === 2) {
    const lowerBound = all.find((bound) => bound.kind === "lower");
    const upperBound = all.find((bound) => bound.kind === "upper");
    if (lowerBound && upperBound && lowerBound.value < upperBound.value) {
      return {
        predicate: between(lowerBound.value, upperBound.value, lowerBound.inclusive, upperBound.inclusive),
      };
    }
  }
  return { problem: "complex" };
}

/** Whether a stored value satisfies the condition. Equality compares the stored value, not a rounded one. */
export function matchesPredicate(value: number, predicate: ValuePredicate): boolean {
  if (!Number.isFinite(value)) return false;
  const threshold = predicate.value ?? 0;
  switch (predicate.comparator) {
    case "eq":
      return Math.abs(value - threshold) <= EQUAL_EPSILON * Math.max(1, Math.abs(threshold));
    case "gt":
      return value > threshold;
    case "gte":
      return value >= threshold;
    case "lt":
      return value < threshold;
    case "lte":
      return value <= threshold;
    case "between": {
      const low = predicate.low ?? Number.NEGATIVE_INFINITY;
      const high = predicate.high ?? Number.POSITIVE_INFINITY;
      const aboveLow = predicate.lowInclusive ? value >= low : value > low;
      const belowHigh = predicate.highInclusive ? value <= high : value < high;
      return aboveLow && belowHigh;
    }
  }
}

function plain(value: number): string {
  // the threshold as written, without trailing zeros
  return Number.isInteger(value) ? String(value) : String(Number(value.toPrecision(12)));
}

/** The applied condition as the answer states it, with the comparator and its bounds. */
export function predicateText(predicate: ValuePredicate, lang: "uk" | "en"): string {
  const t = "t";
  const v = plain(predicate.value ?? 0);
  switch (predicate.comparator) {
    case "eq":
      return lang === "uk"
        ? `${t} = ${v} °C (збережене значення, без округлення)`
        : `${t} = ${v} °C (stored value, not rounded)`;
    case "gt":
      return `${t} > ${v} °C`;
    case "gte":
      return `${t} ≥ ${v} °C`;
    case "lt":
      return `${t} < ${v} °C`;
    case "lte":
      return `${t} ≤ ${v} °C`;
    case "between": {
      const low = plain(predicate.low ?? 0);
      const high = plain(predicate.high ?? 0);
      const range = `${low} ${predicate.lowInclusive ? "≤" : "<"} ${t} ${predicate.highInclusive ? "≤" : "<"} ${high} °C`;
      if (predicate.tolerance !== null && predicate.value !== null) {
        return `${plain(predicate.value)} ± ${plain(predicate.tolerance)} °C (${range})`;
      }
      return range;
    }
  }
}

/** A condition from outside (the conversation context the browser sends back) is checked like a parsed one. */
export function validatePredicate(value: unknown): ValuePredicate | null | undefined {
  if (value === null) return null;
  if (typeof value !== "object" || Array.isArray(value)) return undefined;
  const record = value as Record<string, unknown>;
  const keys = ["comparator", "value", "low", "high", "lowInclusive", "highInclusive", "tolerance", "unit"];
  if (Object.keys(record).some((key) => !keys.includes(key))) return undefined;
  const finite = (item: unknown): item is number =>
    typeof item === "number" && Number.isFinite(item) && Math.abs(item) <= MAX_THRESHOLD;
  const comparator = record.comparator;
  if (
    comparator !== "eq" &&
    comparator !== "gt" &&
    comparator !== "gte" &&
    comparator !== "lt" &&
    comparator !== "lte" &&
    comparator !== "between"
  ) {
    return undefined;
  }
  if (record.unit !== "degC") return undefined;
  if (typeof record.lowInclusive !== "boolean" || typeof record.highInclusive !== "boolean") return undefined;
  const numberOrNull = (item: unknown) => item === null || finite(item);
  if (![record.value, record.low, record.high, record.tolerance].every(numberOrNull)) return undefined;
  if (comparator === "between") {
    if (!finite(record.low) || !finite(record.high) || record.low > record.high) return undefined;
    if (record.tolerance !== null && (!finite(record.tolerance) || record.tolerance < 0)) return undefined;
  } else if (!finite(record.value) || record.low !== null || record.high !== null) {
    return undefined;
  }
  return {
    comparator,
    value: record.value as number | null,
    low: record.low as number | null,
    high: record.high as number | null,
    lowInclusive: record.lowInclusive,
    highInclusive: record.highInclusive,
    tolerance: record.tolerance as number | null,
    unit: "degC",
  };
}
