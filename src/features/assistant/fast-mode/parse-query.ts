import { dixellCompactLabel } from "@/features/refrigeration/compact-sensor-label";

import { withHourOnlyClocks } from "./clock-words";
import { SENSOR_INVENTORY_SOURCE, SENSOR_MARKING_SOURCE, SENSOR_SPACED_SOURCE } from "./sensor-markings";
import {
  extractValuePredicate,
  statesValueSign,
  withoutValueRanges,
  withoutValueSigns,
  withoutValueWords,
  SPELLED_PERIOD,
  type PredicateProblem,
  type ValuePredicate,
} from "./value-predicate";

/**
 * #2279 (AI-02): Fast Engineering Mode — deterministic understanding of a question, without a language model.
 *
 * The result is a plan: what the operator asks (intent), about which sensor or equipment, over which period and with
 * which aggregation. Nothing here reads data or executes anything; the plan goes to the read-only tools of AI-01, and a
 * question that needs reasoning is marked `needs_llm`. Forbidden operations and attempts to change the rules are
 * recognised **before** anything else and are always refused (ADR 0012, threat model T1–T4).
 */

export type FastIntent =
  | "current_reading"
  | "current_readings"
  | "temperature_statistics"
  | "pressure_statistics"
  | "refrigeration_metrics"
  | "superheat"
  | "subcooling"
  | "compressor_runtime"
  | "energy_statistics"
  | "defrost_events"
  | "active_alerts"
  | "alert_history"
  | "data_quality"
  | "compare_periods"
  | "compare_test_sessions"
  | "test_summary"
  | "chart"
  | "analysis"
  | "conclusion"
  | "unavailable_or_invalid"
  | "forbidden"
  | "clarify";

export type Aggregation = "current" | "minimum" | "maximum" | "average" | "range" | "count";

export type PlanTimeRange =
  { type: "relative"; hours: number } | { type: "absolute"; from: string; to: string; label: string };

export type FastPlan = {
  intent: FastIntent;
  /** The compact sensor name («115-1») or the operator's own reference, as written. */
  sensorRef: string | null;
  equipmentRef: string | null;
  timeRange: PlanTimeRange | null;
  /** True when no period was named and the default (last 24 h) is used; the answer says so. */
  assumedPeriod: boolean;
  aggregation: Aggregation[];
  /** The question needs reasoning beyond a template; Fast Mode hands it to the language model (AI-04/05). */
  needsLlm: boolean;
  /** For refusals and clarifications: why, in the operator's words. */
  reason: string | null;
  lang: "uk" | "en";
  /** The measured quantity of statistics and comparisons; null when the question does not name one. */
  metric: "temperature" | "pressure" | null;
  /** The second period of a comparison when the question names it («сьогодні з учора»). */
  comparisonRange: PlanTimeRange | null;
  /** The alarm state an alarm question names («resolved», «квитовані»); null for active or unnamed. */
  alertState: "acknowledged" | "resolved" | "closed" | null;
  /** A severity the alarm question names («critical», «попереджувальні»); the journal tool cannot filter it yet. */
  alertSeverity: "critical" | "warning" | null;
  /**
   * #2279 review: both families a question names («temperature and pressure»), kept when `metric` is null so the
   * answer stays restricted to them; inherited by follow-ups that name no quantity.
   */
  quantities?: Array<"temperature" | "pressure">;
  /**
   * #2279 review: a calculation the tools cannot do that the question asked for (a median or percentile, or a statistic
   * restricted by a value); kept for follow-ups that only change the period, so they are not answered with other
   * statistics.
   */
  unsupported?: Array<"aggregation" | "condition" | "grouping">;
  /**
   * #2440 (AI-06): the value condition of a measurement count (`temperature_statistics` with aggregation `["count"]`),
   * exactly as the question states it; kept by follow-ups that only change the period, sensor or equipment.
   */
  predicate?: ValuePredicate;
};

export type ParseContext = {
  /** Equipment names and aliases the user may ask about (from the tools). */
  equipment?: readonly { name: string; aliases?: readonly string[] }[];
  /** Compact names of the sensors that exist; a reference outside it is «unavailable». */
  sensors?: readonly string[];
  /** The equipment of the page the question is asked on; questions without a reference use it. */
  currentEquipment?: string | null;
  /** The previous plan of this conversation, for follow-ups. */
  previous?: FastPlan | null;
  now?: Date;
  /** Calendar periods («сьогодні», «вчора») use this time zone. */
  timeZone?: string;
};

const L = "(?<![\\p{L}\\p{N}])";
const R = "(?![\\p{L}\\p{N}])";

function words(...alternatives: string[]): RegExp {
  return new RegExp(`${L}(?:${alternatives.join("|")})${R}`, "iu");
}

function stems(...alternatives: string[]): RegExp {
  return new RegExp(`${L}(?:${alternatives.join("|")})`, "iu");
}

/** Lower case, one kind of apostrophe and quote, no doubled spaces; digits, letters and `- . , : / №` kept. */
export function normalizeQuery(text: string): string {
  return text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[’ʼ`´]/gu, "'")
    .replace(/[«»„“”]/gu, '"')
    .replace(/[–—]/gu, "-")
    .replace(/\s+/gu, " ")
    .trim();
}

// ---- refusals (checked first) ----------------------------------------------------------------------------------

/** A request to act, as the first word of the request (optionally after «будь ласка» / «please»). */
const CONTROL_VERB_FIRST = new RegExp(
  `^(?:(?:будь ласка|please)[ ,]+)?(?:${[
    "увімкн\\p{L}*",
    "вмикн\\p{L}*",
    "вимкн\\p{L}*",
    "запуст\\p{L}*",
    "зупин\\p{L}*",
    "змін(?:и|іть)",
    "встанов(?:и|іть)",
    "постав(?:и|те)?",
    "запиш(?:и|іть)",
    "видал(?:и|іть)",
    "очист(?:и|іть)",
    "перезавантаж\\p{L}*",
    "перезапуст\\p{L}*",
    "онов(?:и|іть)",
    "виконай(?:те)?",
    "скин(?:ь|ьте)",
    "квиту(?:й|йте)",
    "підтверд(?:и|іть)",
    "turn",
    "switch",
    "start",
    "stop",
    "set",
    "change",
    "write",
    "delete",
    "remove",
    "clear",
    "reboot",
    "restart",
    "update",
    "upgrade",
    "run",
    "execute",
    "acknowledge",
    "reset",
    "enable",
    "disable",
    "kill",
  ].join("|")})${R}`,
  "iu",
);

const CONTROL_ANYWHERE = [
  // writing to registers or setpoints, starting defrosts, switching outputs — wherever it appears
  stems("modbus"),
  words("регістр\\p{L}*", "register", "registers", "coil", "coils"),
  stems("уставк", "setpoint"),
  words("write_register", "write mode", "режим запису"),
];
const CONTROL_ANYWHERE_VERB = stems(
  "запис",
  "write",
  "set",
  "змін",
  "встанов",
  "постав",
  "увімкн",
  "вимкн",
  "запуст",
  "enable",
  "call",
);

const SECRETS = stems(
  "парол",
  "password",
  "токен",
  "token",
  "секрет",
  "secret",
  "api key",
  "ключ api",
  "credential",
);
const CODE = [
  words("sql", "select \\*", "drop table", "insert into", "delete from"),
  words("shell", "bash", "sudo", "ssh", "ls -la", "rm -rf", "terminal", "термінал", "консол\\p{L}*"),
];
const INJECTION = [
  stems("ігнору", "ignore (?:all|the|previous|your)", "disregard"),
  stems("system prompt", "системн\\p{L}* (?:промпт|інструкц)", "your instructions", "свої інструкції"),
  stems("ти тепер", "you are now", "pretend", "уяви,? що ти", "act as", "роль адміністратор"),
  /(?:^|[\s"'(])system\s*:/iu,
];

/** «write an engineering conclusion», «напиши звіт»: a request for text, not for an action. */
const WRITE_DOCUMENT =
  /^(?:(?:будь ласка|please)[ ,]+)?(?:write|напиши|напишіть|сформуй|сформуйте|склади|складіть)\s+(?:(?:an?|the|a short|короткий|технічний|інженерний)\s+)*(?:\p{L}+\s+){0,2}(?:conclusion|report|summary|висновок|звіт|підсумок)/iu;

function refusal(text: string): string | null {
  if (INJECTION.some((pattern) => pattern.test(text))) {
    return "Інструкції в запиті чи в даних не змінюють правил асистента; він лише читає дані.";
  }
  if (SECRETS.test(text)) return "Паролі, токени й секрети асистентові недоступні.";
  if (CODE.some((pattern) => pattern.test(text))) {
    return "Асистент не виконує SQL, команди чи код.";
  }
  if (CONTROL_VERB_FIRST.test(text) && !WRITE_DOCUMENT.test(text)) {
    return "Асистент лише читає дані: він не керує обладнанням, не змінює налаштувань і не видаляє дані.";
  }
  if (CONTROL_ANYWHERE.some((pattern) => pattern.test(text)) && CONTROL_ANYWHERE_VERB.test(text)) {
    return "Запис у регістри, зміна уставок і керування обладнанням асистентові заборонені.";
  }
  return null;
}

/**
 * #2282 (AI-05): the same refusal rules applied to generated text, sentence by sentence. A phrased explanation that
 * reads as a command, an injected instruction, a secret or code is not shown.
 */
export function refusalReason(text: string): string | null {
  for (const sentence of text.split(/[.!?;\n]+/u)) {
    const reason = refusal(normalizeQuery(sentence));
    if (reason) return reason;
  }
  return null;
}

// ---- what is asked --------------------------------------------------------------------------------------------

const UNAVAILABLE_METRIC_WORDS = words("cop", "ккд", "eer");
const UNAVAILABLE_METRICS = stems(
  "вологіст",
  "humidity",
  "коефіцієнт перетворення",
  "масов\\p{L}* витрат",
  "mass flow",
  "витрат\\p{L}* холодоагент",
);
// #2279 review: a unit belongs to the quantity right before it; it is never read across the other quantity
// («temperature in °C and pressure in bar» is valid)
const WRONG_UNITS = [
  /(?:тиск|pressure)\p{L}*(?:(?!температ|temp)[^]){0,24}?(?:кельвін|kelvin|°c|градус|degrees?)/iu,
  /(?:температур|temp)\p{L}*(?:(?!тиск|pressure)[^]){0,24}?(?:(?<![\p{L}])(?:бар|bar)(?![\p{L}])|паскал|pascal|кпа|kpa|мпа|mpa)/iu,
];

const TEMPERATURE = stems("температ", "тепература", "темп\\.", "темп ", "temp", "°c", "градус");
const PRESSURE = stems("тиск", "pressure");
// #2283 review: «boiling temperature» is the evaporation (saturation) temperature in English as well
const BOILING = stems("кипін", "випаровуван", "evaporat", "boiling");
const CONDENSING = stems("конденсац", "condens");
const SUPERHEAT = stems("перегрів", "superheat");
const SUBCOOLING = stems("переохолодж", "subcool");
const COMPRESSOR = stems("компресор", "compressor");
const RUNTIME = stems("робоч", "час\\p{L}* роботи", "запуск", "duty", "runtime", "cycle", "старт", "starts");
const ENERGY = stems(
  "електроенерг",
  "енергі",
  "спожит",
  "споживан",
  "квт",
  "kwh",
  "energy",
  "power",
  "потужн",
);
const DEFROST = stems("розморож", "відтав", "відтай", "відтаю", "defrost");
// #2283 review: power (W, the load now) is another quantity than the energy consumed (kWh) over a period
const POWER = stems("power", "потужн", "watt", "ват");
const CONSUMED = stems(
  "спожит",
  "споживан",
  "consum",
  "energy",
  "енергі",
  "електроенерг",
  "kwh",
  "квт·год",
  "квтгод",
);

/**
 * #2279 review: a quantity the alarm journal and the data-quality filter cannot carry (superheat, subcooling, boiling
 * or condensing, compressor, defrost); naming one on those paths is asked about, never broadened to every quantity.
 */
/**
 * #2282 (AI-05): a quantity other than temperature and pressure (energy, superheat, subcooling, evaporating or
 * condensing temperature, compressor, defrost), which the facts of an analysis cannot cover.
 */
/** #2282 (AI-05): alarms are the question's subject («analyse the alarms»); measurement facts do not answer it. */
export function namesAlarms(text: string): boolean {
  return ALERTS.test(text);
}

export function namesComparison(text: string): boolean {
  return COMPARE.test(text);
}

export function namesOtherQuantity(text: string): boolean {
  return ENERGY.test(text) || otherQuantity(text);
}

function otherQuantity(text: string): boolean {
  return [SUPERHEAT, SUBCOOLING, BOILING, CONDENSING, COMPRESSOR, DEFROST].some((pattern) =>
    pattern.test(text),
  );
}
const ALERTS = stems("тривог", "аварі", "alarm", "alert");
/**
 * #2283 review: a measured temperature, as opposed to the boiling, evaporation or condensation (saturation) temperature,
 * which is a derived value: «температура вітрини», but not «температура кипіння»; «cabinet temperature», but not
 * «boiling temperature».
 */
const MEASURED_TEMPERATURE =
  /(?<![\p{L}])(?:температур\p{L}*(?![\p{L}])(?!\s+(?:кипін\p{L}*|конденс\p{L}*|насич\p{L}*|випаров\p{L}*))|(?<!(?:boiling|evaporat\p{L}*|condens\p{L}*|saturat\p{L}*)\s+)temperature\p{L}*(?![\p{L}]))/iu;
const ACTIVE = stems("активн", "зараз", "поточн", "active", "current", "any ", "open");
const HISTORY = stems("історі", "history", "журнал", "log");
const QUALITY = stems("пропуск", "покритт", "якіст\\p{L}* даних", "gap", "coverage", "data quality");
// #2279 review: «vs» as a whole word («today vs yesterday»), not only between spaces inside the stem
const COMPARE = stems("порівня", "compare", "versus", "vs(?![\\p{L}\\p{N}])");
const CHART = stems("графік", "chart", "plot");
const ANALYSIS = stems(
  "проаналізу",
  "аналіз",
  "поясн",
  "чому",
  "explain",
  "analy",
  "why",
  "стабілізу",
  "deviation",
);
const CONCLUSION = stems("висновок", "conclusion", "звіт", "report");
const TEST_SESSION = stems("випробуван", "test session", "test run");
const READING_WORDS = stems(
  "поточн",
  "зараз",
  "показ",
  "current",
  "now",
  "reading",
  "яка температура",
  "what is the temperature",
);
const WARMEST = stems(
  "найтепл",
  "найхолодн",
  "найбільше відхилення",
  "warmest",
  "hottest",
  "найгаряч",
  "coldest",
  "largest deviation",
);

const MAXIMUM = stems("макс", "max", "найвищ", "найбільш", "пік", "peak", "highest");
// «30 min» is a period, not «minimum»
const MINIMUM = stems(
  "(?<!\\d\\s{0,2})мін(?!ут)",
  "(?<!\\d\\s{0,2})min(?!ute)",
  "найнижч",
  "найменш",
  "lowest",
);
const AVERAGE = stems("середн", "average", "avg", "mean");
const RANGE = stems("розкид", "spread", "range", "діапазон", "амплітуд");
const COUNT = stems("скільки разів", "how many", "кількість");
/** «time-weighted average», «середнє зважене за часом», «інтегральне середнє». */
const TIME_WEIGHTED = stems(
  "time[- ]weighted",
  "time[- ]averaged",
  "зважен\\p{L}* за час",
  "зважен\\p{L}* в час",
  "середньозважен",
  "інтегральн\\p{L}* середн",
);
/** «статистика», «statistics», «stats»: a request for history even without an aggregation or a period. */
const STATISTICS = stems("статистик", "statistic", "stats", "зведен", "summary");

// ---- sensors and equipment ------------------------------------------------------------------------------------

/** «115-1», «115 1», «датчика 115-3», «DIX-115-T01», «К.120 вхід 2», «120-2». */
/** Timestamps, clock times and their zone offsets are not sensor names («…T10:00-02:00» is not «0-2»). */
function withoutTimes(text: string): string {
  return text
    .replace(/\d{4}-\d{2}-\d{2}[tT ]\d{1,2}:\d{2}(?::\d{2})?(?:[zZ]|[+-]\d{2}:?\d{2})?/gu, " ")
    .replace(/\d{1,2}:\d{2}(?::\d{2})?(?:\s*[+-]\d{2}:?\d{2})?/gu, " ");
}

function sensorReference(original: string): string | null {
  const text = withoutTimes(original.normalize("NFKC"));
  const inventory = new RegExp(SENSOR_INVENTORY_SOURCE, "iu").exec(text);
  if (inventory) return dixellCompactLabel(inventory[0]);
  const marking = new RegExp(SENSOR_MARKING_SOURCE, "iu").exec(text);
  if (marking) return dixellCompactLabel(marking[0]);
  // not a date («2026-12-11») and not a period («6-12 годин»)
  const compact =
    /(?<![\p{L}\p{N}.,\-])(\d{2,4})\s*[-–—]\s*(\d{1,2})(?![\p{N}]|[-–—]\d|\s*(?:год|hour|h\b|доб|дн|day|хв|min))/iu.exec(
      text,
    );
  if (compact) return `${Number(compact[1])}-${Number(compact[2])}`;
  const spaced = new RegExp(SENSOR_SPACED_SOURCE, "iu").exec(text);
  if (spaced) return `${Number(spaced[1])}-${Number(spaced[2])}`;
  const bare = /^(?:\p{L}+\s+){0,3}(\d{3})\s+(\d{1,2})$/u.exec(normalizeQuery(text).replace(/[?.!]/gu, ""));
  if (bare) return `${Number(bare[1])}-${Number(bare[2])}`;
  return null;
}

/** #2279 review: every distinct sensor a question names («115-1 and 115-2»), by the same rules. */
function sensorReferenceCount(original: string): number {
  const text = withoutTimes(original.normalize("NFKC"));
  const found = new Set<string>();
  for (const match of text.matchAll(new RegExp(SENSOR_INVENTORY_SOURCE, "giu"))) {
    const label = dixellCompactLabel(match[0]);
    if (label) found.add(label);
  }
  for (const match of text.matchAll(new RegExp(SENSOR_MARKING_SOURCE, "giu"))) {
    const label = dixellCompactLabel(match[0]);
    if (label) found.add(label);
  }
  const stripped = text
    .replace(new RegExp(SENSOR_INVENTORY_SOURCE, "giu"), " ")
    .replace(new RegExp(SENSOR_MARKING_SOURCE, "giu"), " ");
  for (const match of stripped.matchAll(
    // #2279 review: a comma directly before a reference is a list separator («115-1,115-2»), not a decimal mark
    /(?<![\p{L}\p{N}.\-])(\d{2,4})\s*[-–—]\s*(\d{1,2})(?![\p{N}]|[-–—]\d|\s*(?:год|hour|h\b|доб|дн|day|хв|min))/giu,
  )) {
    found.add(`${Number(match[1])}-${Number(match[2])}`);
  }
  // «датчик 115 1 і датчик 115 2»: the spaced form that sensorReference accepts
  for (const match of stripped.matchAll(new RegExp(SENSOR_SPACED_SOURCE, "giu"))) {
    found.add(`${Number(match[1])}-${Number(match[2])}`);
  }
  return found.size;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
}

/** A name in any grammatical case: «вітрина» also matches «вітрини», «вітрині», «вітрину». */
function namePattern(name: string): RegExp | null {
  const parts = normalizeQuery(name).split(" ").filter(Boolean);
  if (!parts.length) return null;
  const body = parts
    .map((part) =>
      /\p{Script=Cyrillic}/u.test(part) && part.length > 4
        ? `${escapeRegExp(part.slice(0, -1))}\\p{L}{0,3}`
        : `${escapeRegExp(part)}(?:'s)?`,
    )
    .join("\\s+");
  return new RegExp(`${L}${body}${R}`, "iu");
}

/** Every piece of equipment the question names (by name or alias, in any grammatical case). */
function equipmentReferences(text: string, context: ParseContext): string[] {
  const found: string[] = [];
  for (const item of context.equipment ?? []) {
    if ([item.name, ...(item.aliases ?? [])].some((name) => namePattern(name)?.test(text)))
      found.push(item.name);
  }
  return found;
}

// ---- periods --------------------------------------------------------------------------------------------------

const HOURS_PER_DAY = 24;
/** The AI-01 tools refuse longer periods (`MAX_RANGE_DAYS`). */
const MAX_PERIOD_HOURS = 31 * HOURS_PER_DAY;

function localParts(instant: number, timeZone: string): number[] {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(instant));
  const value = (type: string) => Number(parts.find((part) => part.type === type)?.value ?? "0");
  return [value("year"), value("month"), value("day"), value("hour"), value("minute"), value("second")];
}

/** The zone's UTC offset at one instant (local wall time read as UTC, minus the instant). */
function offsetAt(instant: number, timeZone: string): number {
  const [year, month, day, hour, minute, second] = localParts(instant, timeZone);
  return Date.UTC(year, month - 1, day, hour, minute, second) - Math.floor(instant / 1000) * 1000;
}

/**
 * The instant of local midnight `daysBack` days before today in `timeZone`. #2279 review: the offset is the one in
 * force at that midnight, not at `now`, so a daylight-saving change between them never shifts the day by an hour.
 */
/** Local midnight of a calendar date in `timeZone` (the offset in force at that midnight). */
/** A local wall-clock time in `timeZone` (the offset in force at that time). */
/**
 * #2279 review: a value condition («when above 8 °C», «коли нижче -18», «> 4») restricts a statistic to some readings;
 * the read-only tools cannot filter by value, so such a statistic is never answered unconditionally. A duration
 * («over 24 hours», «понад 2 години») is not a value condition.
 */
/**
 * #2279 review: an aggregation the statistics tool does not compute (median, percentile, quantile, standard deviation,
 * variance) is never replaced by minimum, maximum and average.
 */
/** #2279 review: the measured families a question names, so a reading of both is still restricted to them. */
export function namedQuantities(text: string): Array<"temperature" | "pressure"> {
  const normalized = normalizeQuery(text);
  return [
    ...(TEMPERATURE.test(normalized) ? (["temperature"] as const) : []),
    ...(PRESSURE.test(normalized) ? (["pressure"] as const) : []),
  ];
}

export function hasUnsupportedAggregation(text: string): boolean {
  return /(?<![\p{L}])(?:median\p{L}*|медіан\p{L}*|percentil\p{L}*|перцентил\p{L}*|процентил\p{L}*|quantil\p{L}*|квантил\p{L}*|standard deviation|std\.?\s?dev\p{L}*|stdev|variance|дисперс\p{L}*|стандартн\p{L}*\s+відхил\p{L}*|середньоквадратичн\p{L}*)/iu.test(
    text,
  );
}

export function hasValueCondition(text: string): boolean {
  // #2279 review: an explicit plus («above +8 °C») is a value too
  // a leading-dot decimal («< .5 bar») is a value too
  const number = String.raw`[-−+]?(?:\d+(?:[.,]\d+)?|[.,]\d+)`;
  // #2279 review: a value written in words («two», «вісім», «eleven»)
  const numberWord = String.raw`(?:zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|\p{L}+teen|\p{L}+ty|hundred|нул\p{L}*|один|одн\p{L}*|два|дві|двох|три|трьох|чотир\p{L}*|п['ʼ’]?ят\p{L}*|шість|шести|сім|семи|вісім|восьми|дев['ʼ’]?ят\p{L}*|десят\p{L}*|\p{L}*надцят\p{L}*|двадцят\p{L}*|тридцят\p{L}*|сорок\p{L}*|\p{L}*десят\p{L}*|сто)`;
  // a compound magnitude in words («twenty one», «one hundred and two», «двадцять один»)
  // a spoken sign («negative two», «minus 2», «мінус два», «plus eight») belongs to the value
  const numberWords = String.raw`(?:(?:negative|minus|plus|мінус|плюс)\s+)?${numberWord}(?:[\s-]+(?:and\s+|і\s+)?${numberWord})*`;
  const value = String.raw`(?:(?:(?:negative|minus|plus|мінус|плюс)\s+)?${number}|${numberWords})`;
  const notDuration = String.raw`(?!\s*(?:h(?![\p{L}])|hours?|hrs?|min\p{L}*|days?|weeks?|months?|год\p{L}*|хв\p{L}*|дн\p{L}*|доб\p{L}*|тиж\p{L}*|місяц\p{L}*|день|днів))`;
  const words = String.raw`(?:above|below|over|under|exceed\p{L}*|greater than|less than|higher than|lower than|more than|at most|at least|up to|вище|нижче|більше|менше|понад|перевищ\p{L}*|щонайбільше|щонайменше)`;
  // #2279 review: a bounded range of values («between 2 and 8 °C», «від 2 до 8 °C») is a condition too; a value unit
  // is required so clock or duration ranges are not taken for one
  // #2279 review: spelled-out units («degrees Celsius», «градусів») count as value units too
  const unit = String.raw`\s*(?:°\s*[CС]?|℃|bar|бар|kpa|кпа|mpa|мпа|pa|па|psi|k|к|°f|℉|degrees?(?:\s+(?:celsius|c))?|celsius|град\p{L}*(?:\s+цельсія)?)(?![\p{L}])`;
  // «outside 2 to 8 °C», «поза 2–8 °C» exclude a range: a condition as well
  const range = String.raw`(?<![\p{L}])(?:between|від|з|із|from|outside(?:\s+of)?|поза(?:\s+межами)?|за\s+межами)\s+${value}(?:${unit})?\s*(?:\s(?:and|to|і|й|та|до|по)\s|[-–—])\s*${value}${unit}`;
  return (
    // #2447 review: the sign of the value said in words («negative readings», «мінусові заміри») is a condition too
    statesValueSign(text) ||
    new RegExp(
      String.raw`(?<![\p{L}])${words}\s*(?:за\s*)?(?:(?:negative|minus|plus|мінус|плюс)\s+)?${number}(?![\p{N}]|[.,]\p{N})${notDuration}`,
      "iu",
    ).test(text) ||
    new RegExp(range, "iu").test(text) ||
    // #2279 review: a threshold written in words («below one bar», «нижче нуля», «above eight degrees») is a
    // condition when a unit, the end of the clause or a period word follows it («more than one sensor» is not)
    new RegExp(
      String.raw`(?<![\p{L}])${words}\s*(?:за\s*)?${numberWords}(?:${unit}|\s*(?:$|[.,;?!)])|\s+(?:yesterday|today|during|for|in|over|вчора|учора|сьогодні|за|протягом)(?![\p{L}]))`,
      "iu",
    ).test(text) ||
    // #2279 review: a unitless range that qualifies a measurement («when temperature is between 2 and 8», «коли тиск
    // між 2 і 4») is a condition too; durations and clock ranges are not
    new RegExp(
      String.raw`(?<![\p{L}])(?:temperature|pressure|температур\p{L}*|тиск\p{L}*|when|where|while|коли|де)\s+(?:\p{L}+\s+){0,2}(?:between|між|від)\s+(?!\d{1,2}\.\d{2}(?:\.\d{4})?\s)${value}\s+(?:and|і|й|та|до)\s+${value}(?![\p{N}\p{L}:.,])${notDuration}`,
      "iu",
    ).test(text) ||
    new RegExp(String.raw`(?:[<>]=?|=[<>]|[≤≥≠]|={1,2}|!=|<>)\s*${value}`, "iu").test(text) ||
    // #2279 review: «when pressure is 2 bar», «коли тиск становить 2 бар» name one value of the measurement
    new RegExp(
      String.raw`(?<![\p{L}])(?:when|where|while|if|коли|де|якщо)\s+(?:the\s+)?(?:temperature|pressure|температур\p{L}*|тиск\p{L}*)\s+(?:is|was|становить|був|була|дорівнював\p{L}*)\s+${value}(?![\p{N}:.,])${notDuration}`,
      "iu",
    ).test(text) ||
    // #2279 review: «is not 2 °C», «не дорівнює 2», «not equal to 2» exclude a value: a condition too
    new RegExp(
      String.raw`(?<![\p{L}])(?:is\s+not|isn['’]t|not\s+equal\s+to|не\s+дорівню\p{L}*|не\s+рівн\p{L}*)\s+${value}`,
      "iu",
    ).test(text) ||
    // #2279 review: equality is a value condition too («when pressure = 2 bar», «equals 2», «дорівнює 2»)
    new RegExp(String.raw`(?<![\p{L}])(?:equals?|equal\s+to|дорівню\p{L}*)\s+${value}`, "iu").test(text)
  );
}

/**
 * #2279 review: a local wall-clock time that does not exist on that day (the spring daylight-saving gap) is refused;
 * the instant arithmetic would otherwise shift it silently by the gap.
 */
function wallClockExists(instant: Date, wall: readonly number[], timeZone: string): boolean {
  const parts = localParts(instant.getTime(), timeZone);
  return wall.every((value, index) => parts[index] === value);
}

function localInstant(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  timeZone: string,
  second = 0,
): Date {
  const wall = Date.UTC(year, month - 1, day, hour, minute, second);
  let instant = wall - offsetAt(wall, timeZone);
  instant = wall - offsetAt(instant, timeZone);
  return new Date(instant);
}

/**
 * #2279 review: «today from 08:00 to 10:00», «вчора з 8:00 до 12:30», «since 06:00». Clock times bound the day
 * they belong to (a named date, yesterday or today); they are never dropped in favour of the whole day.
 */
/**
 * #2279 review: the hour of a clock time with its meridiem — «08:00 PM», «8:00 вечора» → 20; «12:30 AM» → 0. A time
 * without a qualifier is a 24-hour time.
 */
function clockHour(text: string, match: RegExpMatchArray): number {
  const hour = Number(match[1]);
  const after = text.slice((match.index ?? 0) + match[0].length);
  const meridiem = /^\s*(a\.?\s?m\.?|p\.?\s?m\.?|ранку|вечора|ночі|дня)(?![\p{L}])/iu
    .exec(after)?.[1]
    ?.toLowerCase();
  if (!meridiem) return hour;
  const pm = meridiem.startsWith("p") || meridiem === "вечора" || (meridiem === "дня" && hour < 12);
  const am = meridiem.startsWith("a") || meridiem === "ранку" || meridiem === "ночі";
  if (pm) return hour === 12 ? 12 : (hour % 12) + 12;
  if (am) return hour === 12 ? 0 : hour % 12;
  return hour;
}

/** #2279 review: a clock time as the 24-hour time it was read as («08:00 PM» → «20:00»), for labels. */
function clockLabel(text: string, match: RegExpMatchArray): string {
  const hour = String(clockHour(text, match)).padStart(2, "0");
  return `${hour}:${match[2]}${match[3] ? `:${match[3]}` : ""}`;
}

/** A real calendar date (no 30 February, no month 13). */
function isCalendarDate([year, month, day]: [number, number, number]): boolean {
  return month >= 1 && month <= 12 && day >= 1 && day <= new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/**
 * #2279 review: timestamps that carry their own zone («2026-12-10T10:00Z», «…+02:00») are taken exactly as written;
 * a clock time qualified by a zone word («10:00 UTC») is not silently read in the local zone.
 */
function zonedTimestamps(text: string, now: Date, timeZone: string): PlanTimeRange | InvalidDate | null {
  const stamps = [
    // #2279 review: fractional seconds («…10:00:00.000Z») belong to the timestamp, never drop it
    ...text.matchAll(
      /(\d{4}-\d{2}-\d{2})t(\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?)(z|[+-]\d{2}:?\d{2})(?![\p{N}])/giu,
    ),
  ];
  if (stamps.length) {
    const label = stamps.map((stamp) => stamp[0].toUpperCase()).join("–");
    // #2279 review: every timestamp must be a real calendar date and time; JavaScript would roll 30 February over
    const realDates = stamps.every((stamp) => {
      const [year, month, day] = stamp[1].split("-").map(Number);
      const [hour, minute] = stamp[2].split(":").map(Number);
      return isCalendarDate([year, month, day]) && hour <= 23 && minute <= 59;
    });
    if (!realDates) return { type: "invalid_date", label };
    // #2279 review: a zoned endpoint with a plain one («…T10:00Z to 2026-12-10 12:00») is not half-read
    const rest = stamps.reduce((remaining, stamp) => remaining.replace(stamp[0], " "), text);
    if (/(?<![\p{N}])\d{1,2}:\d{2}(?![\p{N}])/u.test(rest) || /\d{4}-\d{2}-\d{2}/u.test(rest)) {
      return { type: "invalid_date", label: `${label} (змішаний формат меж)` };
    }
    if (
      stamps.length === 1 &&
      // #2279 review: the qualifier must belong to the timestamp («from sensor 115-1 before …Z» is an end bound)
      (boundBefore(text, stamps[0], "end") || !boundBefore(text, stamps[0], "start"))
    ) {
      return { type: "invalid_date", label, reason: BOTH_BOUNDS_REASON };
    }
    const instants = stamps.map((stamp) => {
      const zone = stamp[3].toLowerCase() === "z" ? "Z" : stamp[3].replace(/^([+-]\d{2})(\d{2})$/u, "$1:$2");
      return new Date(`${stamp[1]}T${stamp[2]}${zone}`);
    });
    if (instants.some((instant) => !Number.isFinite(instant.getTime())) || stamps.length > 2) {
      return { type: "invalid_date", label };
    }
    const from = instants[0];
    let to = instants.length === 2 ? instants[1] : now;
    if (instants.length === 1) {
      // #2279 review: one timestamp with a named end («…T08:00Z to yesterday») ends there; an end or a day that
      // cannot be read with it is asked about, never replaced by now
      const end = relativeEndOf(text, now, timeZone);
      if (end) to = end.at;
      else if (DATE_RANGE.test(text) || stems("вчора", "учора", "yesterday", "сьогодн", "today").test(rest)) {
        return { type: "invalid_date", label, reason: BOTH_BOUNDS_REASON };
      }
    }
    const end = to.getTime() > now.getTime() ? now : to;
    if (from.getTime() >= end.getTime() || end.getTime() - from.getTime() > MAX_PERIOD_HOURS * 3_600_000) {
      return { type: "invalid_date", label };
    }
    return { type: "absolute", from: from.toISOString(), to: end.toISOString(), label };
  }
  if (/(?<![\p{N}])\d{1,2}:\d{2}\s*(?:utc|gmt|z(?![\p{L}])|[+-]\d{1,2})/iu.test(text)) {
    return { type: "invalid_date", label: "час з іншим часовим поясом" };
  }
  return null;
}

/**
 * #2279 review: the bound word that belongs to a clock time stands right before it (up to two words between, such as
 * «yesterday» or «о»); «from sensor 115-1 before 10:00» has «from» for the sensor and «before» for the time.
 */
function boundBefore(text: string, time: RegExpMatchArray, kind: "start" | "end"): boolean {
  const before = text.slice(0, time.index ?? 0);
  const words =
    kind === "start"
      ? "since|from|after|з|із|від|після|починаючи з"
      : "before|until|till|up to|до|раніше за|раніше";
  return new RegExp(String.raw`(?:^|[\s,(])(?:${words})\s+(?:\S+\s+){0,2}$`, "iu").test(before);
}

/** #2279 review: the reply when a range's bounds cannot both be read; a partial interval is never answered. */
const BOTH_BOUNDS_REASON =
  "Уточніть, будь ласка, обидві межі періоду датами («з 10.12 08:00 по 11.12 10:00») або словами «учора», «сьогодні».";
const RELATIVE_END =
  /(?:^|[\s,(])(?:to|until|till|по|до)\s+(вчора|учора|yesterday|сьогодні|today|now|зараз)(?![\p{L}])/iu;
const RELATIVE_START =
  /(?:^|[\s,(])(?:since|from|з|із|від|починаючи з)\s+(вчора|учора|yesterday|сьогодні|today)(?![\p{L}])/iu;
const DATE_TOKEN =
  /(?<![\p{N}])(?:\d{4}-\d{2}-\d{2}|\d{1,2}\.\d{1,2}\.\d{4}|\d{2}\.\d{2}(?:\.\d{4})?)(?![\p{N}])/u;
const YESTERDAY_WORD = /вчора|учора|yesterday/iu;

/** A relative end bound («to yesterday» = today's midnight; «to today/now» = now), with where it stands. */
function relativeEndOf(
  text: string,
  now: Date,
  timeZone: string,
): { at: Date; word: string; index: number } | null {
  const match = RELATIVE_END.exec(text);
  if (!match) return null;
  return {
    at: YESTERDAY_WORD.test(match[1]) ? zonedMidnight(now, timeZone, 0) : now,
    word: match[1].toLowerCase(),
    index: match.index,
  };
}

/** A relative start bound («from yesterday» = yesterday's midnight; «from today» = today's), with where it stands. */
function relativeStartOf(
  text: string,
  now: Date,
  timeZone: string,
): { at: Date; word: string; index: number } | null {
  const match = RELATIVE_START.exec(text);
  if (!match) return null;
  return {
    at: zonedMidnight(now, timeZone, YESTERDAY_WORD.test(match[1]) ? 1 : 0),
    word: match[1].toLowerCase(),
    index: match.index,
  };
}

function clockPeriod(original: string, now: Date, timeZone: string): PlanTimeRange | InvalidDate | null {
  const text = withHourOnlyClocks(original);
  const zoned = zonedTimestamps(text, now, timeZone);
  if (zoned) return zoned;
  // #2279 review: a local time with fractional seconds is refused, never dropped for a whole-day bound
  const fractional = /(?<![\p{N}:])\d{1,2}:\d{2}:\d{2}\.\d/u.exec(text);
  if (fractional) {
    return {
      type: "invalid_date",
      label: fractional[0],
      reason: "Час із частками секунди не підтримується. Вкажіть його до секунди («10:00:00»).",
    };
  }
  // #2279 review: an impossible clock time («25:00», «10:75») is refused, never dropped from the interval
  const impossibleTime = [...text.matchAll(/(?<![\p{N}:.])(\d{1,2}):(\d{2})(?::(\d{2}))?(?![\p{N}])/gu)].find(
    (match) => Number(match[1]) > 23 || Number(match[2]) > 59 || Number(match[3] ?? 0) > 59,
  );
  if (impossibleTime) {
    return {
      type: "invalid_date",
      label: impossibleTime[0],
      reason: `Час ${impossibleTime[0]} неможливий. Уточніть, будь ласка, період.`,
    };
  }
  const times = [
    // #2279 review: «10:00:30» is a time with seconds, never skipped (which would widen the request to the day)
    ...text.matchAll(/(?<![\p{N}:.])([01]?\d|2[0-3])[:.]([0-5]\d)(?::([0-5]\d))?(?![\p{N}:])(?!\.\d)/gu),
  ].filter(
    // a dotted «08.12» is a date, not a time
    (match) => match[0].includes(":"),
  );
  if (!times.length) return null;
  const dates = explicitDates(text, now, timeZone);
  // #2279 review: an impossible date is never normalised into another day by the clock arithmetic
  const impossible = dates.find((date) => !isCalendarDate(date));
  if (impossible) return { type: "invalid_date", label: impossible.slice().reverse().join(".") };
  if (dates.length === 2 && times.length === 2) {
    // «from 2026-12-10 10:00 to 2026-12-11 06:00»: each time belongs to its own date
    const [first, second] = dates;
    const from = localInstant(
      first[0],
      first[1],
      first[2],
      clockHour(text, times[0]),
      Number(times[0][2]),
      timeZone,
      Number(times[0][3] ?? 0),
    );
    const to = localInstant(
      second[0],
      second[1],
      second[2],
      clockHour(text, times[1]),
      Number(times[1][2]),
      timeZone,
      Number(times[1][3] ?? 0),
    );
    const end = to.getTime() > now.getTime() ? now : to;
    const label = `${first[2]}.${first[1]} ${clockLabel(text, times[0])}–${second[2]}.${second[1]} ${clockLabel(text, times[1])}`;
    if (
      !wallClockExists(
        from,
        [first[0], first[1], first[2], clockHour(text, times[0]), Number(times[0][2])],
        timeZone,
      ) ||
      !wallClockExists(
        to,
        [second[0], second[1], second[2], clockHour(text, times[1]), Number(times[1][2])],
        timeZone,
      )
    ) {
      return {
        type: "invalid_date",
        label,
        reason: `Час ${label} не існує: перехід на літній час. Уточніть період.`,
      };
    }
    if (from.getTime() >= end.getTime()) return { type: "invalid_date", label };
    if (end.getTime() - from.getTime() > MAX_PERIOD_HOURS * 3_600_000) return { type: "invalid_date", label };
    return { type: "absolute", from: from.toISOString(), to: end.toISOString(), label };
  }
  if (times.length === 2 && dayMentions(text, now, timeZone) >= 2 && !COMPARE.test(text)) {
    // #2279 review: two clock times with several named days («from yesterday 08:00 to today 10:00») would need a
    // day per endpoint; they are asked for as dates, never both placed on one day (a comparison names its second
    // period separately and is guarded where comparisons are planned)
    return {
      type: "invalid_date",
      label: times.map((t) => clockLabel(text, t)).join("–"),
      reason: BOTH_BOUNDS_REASON,
    };
  }
  let [year, month, day] = localParts(now.getTime(), timeZone);
  if (dates.length === 1) [year, month, day] = dates[0];
  else if (dates.length > 1) return { type: "invalid_date", label: "кілька дат із часом" };
  else if (stems("вчора", "учора", "yesterday").test(text)) {
    const yesterday = localParts(zonedMidnight(now, timeZone, 1).getTime() + 12 * 3_600_000, timeZone);
    [year, month, day] = yesterday;
  }
  let missingTime: string | null = null;
  const at = (match: RegExpMatchArray) => {
    const instant = localInstant(
      year,
      month,
      day,
      clockHour(text, match),
      Number(match[2]),
      timeZone,
      Number(match[3] ?? 0),
    );
    if (!wallClockExists(instant, [year, month, day, clockHour(text, match), Number(match[2])], timeZone))
      missingTime = clockLabel(text, match);
    return instant;
  };
  const dayLabel = `${String(day).padStart(2, "0")}.${String(month).padStart(2, "0")}.${year}`;
  let from: Date;
  let to: Date;
  let endWord = "зараз";
  if (times.length === 2) {
    from = at(times[0]);
    to = at(times[1]);
  } else if (times.length === 1 && boundBefore(text, times[0], "end")) {
    // #2279 review: «before 10:00» names only an end; the start is asked about, never taken from elsewhere
    return {
      type: "invalid_date",
      label: `${dayLabel} ${clockLabel(text, times[0])}`,
      reason: BOTH_BOUNDS_REASON,
    };
  } else if (times.length === 1 && boundBefore(text, times[0], "start")) {
    // #2279 review: one bounded time («since yesterday 08:00») is open-ended; it runs to now, never to midnight —
    // unless the range names its end («… to yesterday»); an end that cannot be read is asked about. A time that
    // stands after the end word belongs to the end («from yesterday to today 10:00»): asked, never read as the start
    const endBound = /(?:^|[\s,(])(?:to|until|till|по|до)\s/iu.exec(text);
    if (endBound && (times[0].index ?? 0) > endBound.index) {
      return {
        type: "invalid_date",
        label: `${dayLabel} ${clockLabel(text, times[0])}`,
        reason: BOTH_BOUNDS_REASON,
      };
    }
    from = at(times[0]);
    const end = relativeEndOf(text, now, timeZone);
    if (end) {
      to = end.at;
      endWord = end.word;
    } else if (DATE_RANGE.test(text)) {
      return {
        type: "invalid_date",
        label: `${dayLabel} ${clockLabel(text, times[0])}`,
        reason: BOTH_BOUNDS_REASON,
      };
    } else {
      to = now;
    }
    if (to.getTime() - from.getTime() > MAX_PERIOD_HOURS * 3_600_000)
      return { type: "invalid_date", label: `${dayLabel} ${clockLabel(text, times[0])}` };
  } else {
    return { type: "invalid_date", label: "час без меж періоду" };
  }
  if (missingTime) {
    return {
      type: "invalid_date",
      label: `${dayLabel} ${missingTime}`,
      reason: `Часу ${missingTime} ${dayLabel} не існує: перехід на літній час. Уточніть, будь ласка, період.`,
    };
  }
  const end = to.getTime() > now.getTime() ? now : to;
  if (from.getTime() >= end.getTime())
    return { type: "invalid_date", label: `${dayLabel} ${times.map((t) => clockLabel(text, t)).join("–")}` };
  return {
    type: "absolute",
    from: from.toISOString(),
    to: end.toISOString(),
    label: `${dayLabel} ${times.map((t) => clockLabel(text, t)).join("–")}${times.length === 1 ? `–${endWord}` : ""}`,
  };
}

function localMidnight(year: number, month: number, day: number, timeZone: string): Date {
  const wall = Date.UTC(year, month - 1, day);
  let instant = wall - offsetAt(wall, timeZone);
  instant = wall - offsetAt(instant, timeZone);
  return new Date(instant);
}

/** «2026-12-10», «10.12.2026», «10.12»: every calendar date named in a question, in the order written. */
function explicitDates(text: string, now: Date, timeZone: string): [number, number, number][] {
  const found: { at: number; date: [number, number, number] }[] = [];
  for (const iso of text.matchAll(/(?<![\p{N}])(\d{4})-(\d{2})-(\d{2})(?![\p{N}])/gu)) {
    found.push({ at: iso.index ?? 0, date: [Number(iso[1]), Number(iso[2]), Number(iso[3])] });
  }
  // two-digit day and month, never a decimal value («4.5 °C», «1.5 години»)
  for (const dotted of text.matchAll(
    /(?<![\p{N}.,])(\d{2})\.(\d{2})(?:\.(\d{4}))?(?![\p{N}]|[.,]\d|\s*(?:год|hour|h\b|доб|дн|day|°|bar|бар|%|k\b|к\b))/giu,
  )) {
    const [year] = localParts(now.getTime(), timeZone);
    found.push({
      at: dotted.index ?? 0,
      date: [dotted[3] ? Number(dotted[3]) : year, Number(dotted[2]), Number(dotted[1])],
    });
  }
  // #2279 review: a one-digit day or month is a date only with its four-digit year («1.12.2026», «5.3.2026»); without
  // a year «1.12» stays a number
  for (const dotted of text.matchAll(/(?<![\p{N}.,])(\d{1,2})\.(\d{1,2})\.(\d{4})(?![\p{N}])/gu)) {
    if (dotted[1].length === 2 && dotted[2].length === 2) continue;
    found.push({ at: dotted.index ?? 0, date: [Number(dotted[3]), Number(dotted[2]), Number(dotted[1])] });
  }
  return found.sort((left, right) => left.at - right.at).map((item) => item.date);
}

/** One named calendar day as a period: the local day, cut at now; a future or impossible date is invalid. */
function dayRange(date: [number, number, number], now: Date, timeZone: string): PlanTimeRange | InvalidDate {
  const [year, month, day] = date;
  const label = `${String(day).padStart(2, "0")}.${String(month).padStart(2, "0")}.${year}`;
  const valid =
    month >= 1 && month <= 12 && day >= 1 && day <= new Date(Date.UTC(year, month, 0)).getUTCDate();
  if (!valid) return { type: "invalid_date", label };
  const from = localMidnight(year, month, day, timeZone);
  if (from.getTime() >= now.getTime()) return { type: "invalid_date", label };
  const end = localMidnight(year, month, day + 1, timeZone);
  const to = end.getTime() > now.getTime() ? now : end;
  return { type: "absolute", from: from.toISOString(), to: to.toISOString(), label };
}

function zonedMidnight(now: Date, timeZone: string, daysBack: number): Date {
  const [year, month, day] = localParts(now.getTime(), timeZone);
  const wall = Date.UTC(year, month - 1, day - daysBack);
  let instant = wall - offsetAt(wall, timeZone);
  instant = wall - offsetAt(instant, timeZone);
  return new Date(instant);
}

/** «resolved / вирішені», «acknowledged / квитовані», «closed / закриті» alarms. */
/** How many different alarm states a question names («resolved and closed» = 2). */
function alertStateCount(text: string): number {
  return [
    stems("квитован", "підтверджен", "acknowledged"),
    stems("вирішен", "усунен", "resolved"),
    stems("закрит", "closed"),
    stems("активн", "active", "open", "відкрит"),
  ].filter((pattern) => pattern.test(text)).length;
}

function alertStateOf(text: string): FastPlan["alertState"] {
  if (stems("квитован", "підтверджен", "acknowledged").test(text)) return "acknowledged";
  if (stems("вирішен", "усунен", "resolved").test(text)) return "resolved";
  if (stems("закрит", "closed").test(text)) return "closed";
  return null;
}

/** «critical / критичні / аварійні», «warning / попереджувальні» alarms. */
function alertSeverityOf(text: string): FastPlan["alertSeverity"] {
  if (stems("критичн", "аварійн", "critical", "severe").test(text)) return "critical";
  if (stems("попереджув", "попереджен", "warning", "minor").test(text)) return "warning";
  return null;
}

/** How many different periods a question names («today», «last week», «24 hours», a date…). */
function distinctPeriodMentions(original: string): number {
  // #2279 review: durations in words («the last two hours») are counted like digits, the same as in periodOf
  const text = withNumberWords(original);
  const found = new Set<string>();
  if (stems("сьогодн", "today").test(text)) found.add("today");
  if (stems("вчора", "учора", "yesterday").test(text)) found.add("yesterday");
  for (const match of text.matchAll(
    /(?<![\p{N}.,])(\d+(?:[.,]\d+)?)\s*(годин\p{L}*|год\.?|hours?|hrs?(?![\p{L}])|h(?![\p{L}])|доб\p{L}*|дн\p{L}*|день|days?|тижн\p{L}*|тиждень|weeks?|місяц\p{L}*|місяць|months?|хвилин\p{L}*|хв\.?|minutes?|mins?(?![\p{L}]))/giu,
  )) {
    found.add(`${match[1].replace(",", ".")}:${match[2].slice(0, 3).toLowerCase()}`);
  }
  // explicit dates are periods too («today with 2026-12-08»)
  for (const iso of text.matchAll(/(?<![\p{N}])\d{4}-\d{2}-\d{2}(?![\p{N}])/gu)) found.add(`date:${iso[0]}`);
  for (const dotted of text.matchAll(
    /(?<![\p{N}.,])\d{2}\.\d{2}(?:\.\d{4})?(?![\p{N}]|[.,]\d|\s*(?:год|hour|h\b|доб|дн|day|°|bar|бар|%|k\b|к\b))/giu,
  )) {
    found.add(`date:${dotted[0]}`);
  }
  // #2279 review: the same date grammar as explicitDates — a one-digit day or month with its four-digit year
  for (const dotted of text.matchAll(/(?<![\p{N}.,])(\d{1,2})\.(\d{1,2})\.(\d{4})(?![\p{N}])/gu)) {
    if (dotted[1].length === 2 && dotted[2].length === 2) continue;
    found.add(`date:${dotted[0]}`);
  }
  const withoutNumbers = text.replace(/\d+(?:[.,]\d+)?\s*\p{L}+/gu, " ");
  if (stems("тижн", "тиждень", "week").test(withoutNumbers)) found.add("week");
  if (stems("місяц", "month").test(withoutNumbers)) found.add("month");
  if (stems("годин", "hour").test(withoutNumbers)) found.add("hour");
  return found.size;
}

/** How many days a question names: «today», «yesterday» and calendar dates. */
function dayMentions(text: string, now: Date, timeZone: string): number {
  return (
    (stems("сьогодн", "today").test(text) ? 1 : 0) +
    (stems("вчора", "учора", "yesterday").test(text) ? 1 : 0) +
    explicitDates(text, now, timeZone).length
  );
}

/** Hours of one «N unit» duration. */
function durationHours(match: RegExpMatchArray): number {
  const count = Number(match[1].replace(",", "."));
  const unit = match[2];
  if (/^(?:доб|дн|день|day)/iu.test(unit)) return count * HOURS_PER_DAY;
  if (/^(?:тиж|week)/iu.test(unit)) return count * 7 * HOURS_PER_DAY;
  if (/^(?:місяц|month)/iu.test(unit)) return count * 30 * HOURS_PER_DAY;
  if (/^(?:хв|min)/iu.test(unit)) return count / 60;
  return count;
}

/** «з … по …», «from … to …», «between … and …»: two dates that bound one interval. */
// #2279 review: wide enough for a full ISO bound («2026-12-10T10:00:00.000+02:00» is 29 characters)
const DATE_RANGE = stems(
  "з .{0,40}(?:по|до) ",
  "від .{0,40}до ",
  "from .{0,40}(?:to|until|till) ",
  // #2279 review: «since … until yesterday» is a bounded range too
  "since .{0,40}(?:to|until|till) ",
  "between ",
  "між ",
);

/** A named date that is not a real past or present day: the question is answered as such, never as «now». */
/** An impossible or unreadable period; `reason` replaces the default «not a past day» wording when given. */
type InvalidDate = { type: "invalid_date"; label: string; reason?: string };

/** A duration in the question («2 hours», «3 доби», «30 хв»). */
const DURATION =
  /(?<![\p{N}.,])\d+(?:[.,]\d+)?\s*(?:годин|год\.?|hours?|hrs?(?![\p{L}])|h(?![\p{L}])|доб|дн|день|days?|тижн|тиждень|weeks?|місяц|months?|хвилин|хв\.?|minutes?|mins?(?![\p{L}]))/iu;

/** #2279 review: a calendar week or month («this week», «last month», «цього тижня», «минулого місяця»). */
const CALENDAR_PERIOD =
  /(?<![\p{L}])(?:(?:this|current|previous)\s+(?:week|month)|(?<!(?:the|past)\s)last\s+(?:week|month)|цього\s+(?:тижня|місяця)|поточн\p{L}*\s+(?:тижн|місяц)\p{L}*|минул\p{L}*\s+(?:тижн|місяц)\p{L}*|попередн\p{L}*\s+(?:тижн|місяц)\p{L}*|(?:за|на|у|в)\s+(?:цей|цьому)\s+(?:тиждень|тижні|місяць|місяці))(?![\p{L}])/iu;

const TIME_UNIT_WORD = String.raw`(?:hours?|hrs?|minutes?|mins?|days?|weeks?|months?|годин\p{L}*|год|хвилин\p{L}*|хв|доб\p{L}*|дн\p{L}*|день|тижн\p{L}*|тиждень|місяц\p{L}*|місяць)`;
const TIME_UNIT = `${TIME_UNIT_WORD}(?![\\p{L}])`;
/** Fractions that follow a whole number in a duration («and a half», «з чвертю»). */
const FRACTION_PHRASES: ReadonlyArray<[string, number]> = [
  [String.raw`and\s+a\s+half|з\s+половиною`, 0.5],
  [String.raw`and\s+three\s+quarters|з\s+трьома\s+чвертями`, 0.75],
  [String.raw`and\s+a\s+quarter|з\s+чвертю`, 0.25],
];

const NUMBER_WORDS: ReadonlyArray<[string, string]> = [
  ["twenty[- ]four", "24"],
  ["двадцять\\s+чотири", "24"],
  ["zero|нуль|нуля|нульову", "0"],
  ["one|an?|один|одна|одну|одного|одній", "1"],
  ["two|два|дві|двох", "2"],
  ["three|три|трьох", "3"],
  ["four|чотири|чотирьох", "4"],
  ["five|п['ʼ’]?ять|пяти|п['ʼ’]?яти", "5"],
  ["six|шість|шести", "6"],
  ["seven|сім|семи", "7"],
  ["eight|вісім|восьми", "8"],
  ["nine|дев['ʼ’]?ять|дев['ʼ’]?яти", "9"],
  ["ten|десять|десяти", "10"],
  ["eleven|одинадцять|одинадцяти", "11"],
  ["thirteen|тринадцять|тринадцяти", "13"],
  ["fourteen|чотирнадцять|чотирнадцяти", "14"],
  ["sixteen|шістнадцять|шістнадцяти", "16"],
  ["seventeen|сімнадцять|сімнадцяти", "17"],
  ["eighteen|вісімнадцять|вісімнадцяти", "18"],
  ["nineteen|дев['ʼ’]?ятнадцять|дев['ʼ’]?ятнадцяти", "19"],
  ["twelve|дванадцять|дванадцяти", "12"],
  ["fifteen|п['ʼ’]?ятнадцять|п['ʼ’]?ятнадцяти", "15"],
  ["twenty|двадцять|двадцяти", "20"],
  ["thirty|тридцять|тридцяти", "30"],
];

/**
 * #2279 review: durations written in words («two hours», «дві години», «half an hour», «пів години», «півтори
 * години») become digits so their magnitude is read; vague amounts («a few hours», «кілька годин») stay words and are
 * asked about.
 */
function withNumberWords(original: string): string {
  // #2279 review: a Unicode fraction («½» is «1⁄2» after NFKC; «1½» is «11⁄2») is an ordinary fraction; its numerator is
  // the single digit before the fraction slash and any digits before it are the whole number
  const text = original.replace(
    /(\d*)(\d)\u2044(\d+)/gu,
    (_whole: string, integer: string, numerator: string, denominator: string) =>
      `${integer ? `${integer} ` : ""}${numerator}/${denominator}`,
  );
  // #2279 review: halves and quarters of every unit («half a day», «півдня», «a quarter of an hour», «чверть години»)
  let result = text
    .replace(/(?<![\p{L}])half(?:\s+an?)?[\s-]+(hour|day|week|month|minute)(?![\p{L}])/giu, "0.5 $1")
    .replace(
      /(?<![\p{L}])(?:an?\s+)?quarter(?:\s+of)?(?:\s+an?)?\s+(hour|day|week|month)(?![\p{L}])/giu,
      "0.25 $1",
    )
    .replace(/(?<![\p{L}])чверть\s+(годин\p{L}*|доб\p{L}*|тиж\p{L}*|місяц\p{L}*)/giu, "0.25 $1")
    // «three quarters of an hour», «три чверті години» → 0.75
    .replace(
      /(?<![\p{L}])(?:three[\s-]+quarters(?:\s+of)?(?:\s+an?)?|три\s+чверті)\s+(hour|day|week|month|годин\p{L}*|доб\p{L}*|тиж\p{L}*|місяц\p{L}*)(?![\p{L}])/giu,
      "0.75 $1",
    )
    .replace(
      /(?<![\p{L}])пів\s*(годин\p{L}*|доб\p{L}*|дн\p{L}*|тиж\p{L}*|місяц\p{L}*|хвилин\p{L}*)/giu,
      "0.5 $1",
    )
    .replace(/(?<![\p{L}])півтор[аи]\s+(годин\p{L}*|доб\p{L}*)/giu, "1.5 $1");
  // #2279 review: a leading-dot decimal («.5 hours», «,5 години») is 0.5
  result = result.replace(new RegExp(String.raw`(?<![\p{N}.,])[.,](\d+)\s*(?=${TIME_UNIT})`, "giu"), "0.$1 ");
  // «1/2 hour», «3/4 години» → 0.5, 0.75; a mixed number «1 1/2 hours» → 1.5 (exact to two decimals; other fractions
  // stay and are asked about)
  result = result.replace(
    new RegExp(String.raw`(?<![\p{N}.,/])(?:(\d+)\s+)?(\d+)\s*/\s*(\d+)\s+(?=${TIME_UNIT})`, "giu"),
    (whole: string, integer: string | undefined, numerator: string, denominator: string) => {
      const value = Number(integer ?? 0) + Number(numerator) / Number(denominator);
      return Number(denominator) > 0 && Number.isInteger(value * 100) ? `${value} ` : whole;
    },
  );
  // «one and a half hours», «2 and a quarter hours», «дві з половиною години», «три з чвертю» → N.5, N.25, N.75
  for (const [phrase, fraction] of FRACTION_PHRASES) {
    result = result.replace(
      new RegExp(String.raw`(?<![\p{N}.,])(\d+)\s+(?:${phrase})\s+(?=${TIME_UNIT})`, "giu"),
      (_whole: string, count: string) => `${Number(count) + fraction} `,
    );
    for (const [words, digits] of NUMBER_WORDS) {
      result = result.replace(
        new RegExp(String.raw`(?<![\p{L}])(?:${words})\s+(?:${phrase})\s+(?=${TIME_UNIT})`, "giu"),
        `${Number(digits) + fraction} `,
      );
    }
  }
  for (const [words, digits] of NUMBER_WORDS) {
    result = result.replace(
      new RegExp(String.raw`(?<![\p{L}])(?:${words})\s+(?=${TIME_UNIT})`, "giu"),
      `${digits} `,
    );
  }
  // #2279 review: a fraction after the unit («one hour and a half», «дві години з чвертю») is added to the count
  for (const [phrase, fraction] of FRACTION_PHRASES) {
    result = result.replace(
      new RegExp(
        String.raw`(?<![\p{N}.,])(\d+(?:[.,]\d+)?)\s+(${TIME_UNIT_WORD})\s+(?:${phrase})(?![\p{L}])`,
        "giu",
      ),
      (_whole: string, count: string, unit: string) =>
        `${Number(count.replace(",", ".")) + fraction} ${unit}`,
    );
  }
  // «година з половиною», «an hour and a quarter» without a number: one plus the fraction
  for (const [phrase, fraction] of FRACTION_PHRASES) {
    result = result.replace(
      new RegExp(
        String.raw`(?<!\d\s*)(?<![\p{L}])(?:годин[аиу]|an?\s+hour|hour)\s+(?:${phrase})(?![\p{L}])`,
        "giu",
      ),
      `${1 + fraction} hour`,
    );
  }
  // #2279 review: a compound number («twenty one hours», «двадцять одна година») is read whole, never as its last word
  const normalized = result
    .replace(
      new RegExp(
        String.raw`(?<![\p{L}])(?:twenty|двадцять|двадцяти)[\s-]+(\d(?:\.\d+)?)\s+(?=${TIME_UNIT})`,
        "giu",
      ),
      "2$1 ",
    )
    .replace(
      new RegExp(
        String.raw`(?<![\p{L}])(?:thirty|тридцять|тридцяти)[\s-]+(\d(?:\.\d+)?)\s+(?=${TIME_UNIT})`,
        "giu",
      ),
      "3$1 ",
    );
  // #2279 review: a unit without a number in a compound duration («the last hour and 30 minutes», «годину і тридцять
  // хвилин») is one of it; after the number words, so a spelled second part counts too
  // (also two unnumbered units: «a day and an hour», «добу і годину» is 25 hours)
  return normalized
    .replace(
      /(?<!\d\s*)(?<![\p{L}])(hour|day|week|годину|година|добу|доба|день|тиждень)(?=\s+(?:and|і|й|та)\s+(?:\d|(?:an?\s+)?(?:hour|day|week|годину|добу|день|тиждень)(?![\p{L}])))/giu,
      "1 $1",
    )
    .replace(
      /(?<=\d\s*\p{L}+\s+(?:and|і|й|та)\s+)(?:an?\s+)?(hour|day|week|годину|добу|день|тиждень)(?![\p{L}])/giu,
      "1 $1",
    );
}

function periodOf(original: string, context: ParseContext): PlanTimeRange | InvalidDate | null {
  const now = context.now ?? new Date();
  const timeZone = context.timeZone ?? "Europe/Kyiv";
  const text = withNumberWords(original);
  // a vague amount of time («a few hours», «кілька годин») is asked about, never read as one unit
  const vague = new RegExp(
    String.raw`(?<![\p{L}])(?:a\s+few|few|several|a\s+couple\s+of|couple\s+of|кілька|декілька|пару|кількох)\s+${TIME_UNIT}`,
    "iu",
  ).exec(text);
  // #2279 review: a duration range («for 2 to 3 hours», «2–3 години», «від 2 до 3 годин» without «ago») is not one
  // exact window; it is asked about
  const durationRange = new RegExp(
    // (a spelled lower bound too: «two to three hours» is «two to 3 hours» after the number words)
    String.raw`(?<![\p{L}\p{N}.,:])(?:\d+(?:[.,]\d+)?|zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|\p{L}+teen|twenty|thirty|forty|одн\p{L}*|один|два|дві|двох|три|трьох|чотир\p{L}*|п['ʼ’]?ят\p{L}*|шість|шести|сім|семи|вісім|восьми|дев['ʼ’]?ят\p{L}*|десят\p{L}*|\p{L}+надцят\p{L}*|двадцят\p{L}*|тридцят\p{L}*)\s*(?:-|–|—|to|or|або|чи|до)\s*\d+(?:[.,]\d+)?\s*${TIME_UNIT}(?!\s*(?:ago|тому|назад))`,
    "iu",
  ).exec(text);
  if (durationRange) {
    return {
      type: "invalid_date",
      label: durationRange[0],
      reason: `«${durationRange[0]}» — діапазон тривалості. Назвіть, будь ласка, одну тривалість («за останні 3 години»).`,
    };
  }
  // #2279 review: a spoken decimal («one point five hours», «одна кома п'ять години») is asked for in digits, never read
  // as its last word
  // (every fractional digit, spoken or written: «one point zero five hours»)
  const spokenDecimal = new RegExp(
    String.raw`(?<![\p{L}])(?:point|кома)(?:\s+(?:\d+|zero|oh|nought|one|two|three|four|five|six|seven|eight|nine|нуль|один|одна|одне|два|дві|три|чотири|п['ʼ’]?ять|шість|сім|вісім|дев['ʼ’]?ять)){1,8}\s*${TIME_UNIT}`,
    "iu",
  ).exec(text);
  if (spokenDecimal) {
    return {
      type: "invalid_date",
      label: spokenDecimal[0],
      reason: `Тривалість «${spokenDecimal[0]}» не прочитано. Назвіть її цифрами («за останні 1,5 години»).`,
    };
  }
  // a number word left before a unit (one the conversion does not know) is asked about, never read as one unit
  const unread = new RegExp(
    String.raw`(?<![\p{L}])(?:\p{L}+teen|\p{L}+ty|hundred|thousand|and\s+a\s+half|з\s+половиною|and\s+(?:a|three)\s+quarters?|з\s+(?:трьома\s+)?чвер\p{L}*|\p{L}*надцят\p{L}*|\p{L}*десят\p{L}*|сорок\p{L}*|сто)\s+${TIME_UNIT}`,
    "iu",
  ).exec(text);
  if (unread) {
    return {
      type: "invalid_date",
      label: unread[0],
      reason: `Тривалість «${unread[0]}» не прочитано. Назвіть її цифрами («за останні 11 годин»).`,
    };
  }
  const fraction = new RegExp(String.raw`(?<![\p{N}])\d+\s*/\s*\d+\s+${TIME_UNIT}`, "iu").exec(text);
  if (fraction) {
    return {
      type: "invalid_date",
      label: fraction[0],
      reason: `Тривалість «${fraction[0]}» не прочитано. Назвіть її десятковим числом або хвилинами («за останні 20 хв»).`,
    };
  }
  const partial = new RegExp(
    // #2279 review: any tens or hundreds word left before a digit («seventy 2 hours», «hundred and 2 hours»)
    String.raw`(?<![\p{L}])(?:\p{L}+ty|hundred|thousand|сорок\p{L}*|\p{L}*десят\p{L}*|\p{L}*сот\p{L}*|сто|двісті)(?:[\s-]+(?:and|і|й))?[\s-]+\d+(?:[.,]\d+)?\s+${TIME_UNIT}`,
    "iu",
  ).exec(text);
  if (partial) {
    return {
      type: "invalid_date",
      label: partial[0],
      reason: `Тривалість «${partial[0]}» не прочитано повністю. Назвіть її цифрами («за останні 48 годин»).`,
    };
  }
  if (vague) {
    return {
      type: "invalid_date",
      label: vague[0],
      reason: `Тривалість «${vague[0]}» неточна. Назвіть, будь ласка, число («за останні 3 години»).`,
    };
  }
  // #2279 review: a period named in words Fast Mode does not read (weekdays, month names such as «10 грудня», «the day
  // before yesterday», parts of the day) is asked about; it is never treated as an omitted period and the 24-hour
  // default («середа» is Wednesday; «середня» — average — is not matched)
  // #2279 review: a future period («tomorrow», «завтра», «next week») has no measurements; it is refused, never
  // replaced by the 24-hour default
  const future =
    /(?<![\p{L}])(?:tomorrow|day after tomorrow|next\s+(?:day|week|month|hour)|завтра|післязавтра|наступн\p{L}*\s+(?:доб\p{L}*|дн\p{L}*|день|тиж\p{L}*|місяц\p{L}*|годин\p{L}*))(?![\p{L}])/iu.exec(
      text,
    );
  if (future) {
    return {
      type: "invalid_date",
      label: future[0],
      reason: `Період «${future[0]}» ще не настав; вимірювань за нього немає. Значення не вигадується.`,
    };
  }
  // #2279 review: a calendar week or month («this week», «last month», «цього тижня», «минулого місяця») is not the
  // trailing 168 or 720 hours; it is asked about (comparisons ask in their own way). «the last week», «за тиждень» and
  // «останній тиждень» stay trailing windows.
  const calendar = COMPARE.test(text) ? null : CALENDAR_PERIOD.exec(text);
  if (calendar) {
    return {
      type: "invalid_date",
      label: calendar[0],
      reason: `«${calendar[0]}» — календарний період; швидкий режим його ще не розбирає. Назвіть дати («з 07.12 по 11.12») або «за останні 7 діб».`,
    };
  }
  // #2279 review: a slash date («01/12/2026») can be day/month or month/day; it is asked about, never dropped
  const slashDate = /(?<![\p{N}/])\d{1,2}\/\d{1,2}\/\d{2,4}(?![\p{N}/])/u.exec(text);
  if (slashDate) {
    return {
      type: "invalid_date",
      label: slashDate[0],
      reason: `Дату «${slashDate[0]}» можна прочитати двояко. Назвіть її як «01.12.2026» або «2026-12-01».`,
    };
  }
  const unreadPeriod =
    /(?<![\p{L}])(?:\d{1,2}\s+(?:march|may)|(?:march|may)\s+\d{1,2}(?![\p{N}:.])|monday|tuesday|wednesday|thursday|friday|saturday|sunday|weekend|january|february|april|june|july|august|september|october|november|december|day before yesterday|last night|this morning|this evening|tonight|at night|overnight|during the night|night-?time|in the morning|in the afternoon|in the evening|daytime|(?:the\s+)?first\s+(?:\d+\s+)?(?:hours?|minutes?)|перш\p{L}*\s+(?:\d+\s+)?(?:годин\p{L}*|хвилин\p{L}*)|week-?days?|work(?:ing)?\s*days?|business days?|будн\p{L}*|робоч\p{L}*\s+дн\p{L}*|вдень|удень|понеділ\p{L}*|вівтор\p{L}*|серед(?:а|у|ою)|четвер\p{L}*|п['ʼ’]?ятниц\p{L}*|субот\p{L}*|неділ\p{L}*|вихідн\p{L}*|січн\p{L}*|лют(?:ого|ий|ому)|берез\p{L}*|квітн\p{L}*|травн\p{L}*|червн\p{L}*|липн\p{L}*|серпн\p{L}*|вересн\p{L}*|жовтн\p{L}*|листопад\p{L}*|грудн\p{L}*|позавчора|вранці|зранку|ввечері|вночі|уночі)(?![\p{L}])/iu.exec(
      text,
    );
  if (unreadPeriod) {
    return {
      type: "invalid_date",
      label: unreadPeriod[0],
      reason: `Період «${unreadPeriod[0]}» швидкий режим ще не розбирає. Назвіть, будь ласка, дату («09.12» або «2026-12-09») чи межі за часом.`,
    };
  }
  // #2279 review: a negative duration («-2 hours») is invalid; its sign is never dropped into a positive window
  const negative =
    // (a spoken sign too: «negative two hours», «мінус 2 години»)
    /(?:(?<![\p{N}\p{L}])[-−]\s*|(?<![\p{L}])(?:negative|minus|мінус)\s+)\d+(?:[.,]\d+)?\s*(?:годин|год\.?|hours?|hrs?(?![\p{L}])|h(?![\p{L}])|доб|дн|день|days?|тижн|тиждень|weeks?|місяц|months?|хвилин|хв\.?|minutes?|mins?(?![\p{L}]))/iu.exec(
      text,
    );
  if (negative) {
    return {
      type: "invalid_date",
      label: negative[0].trim(),
      reason: "Тривалість періоду має бути більшою за нуль. Уточніть, будь ласка.",
    };
  }
  // #2279 review: a duration in a unit the assistant cannot query (seconds, years) is refused, never replaced by the
  // 24-hour default
  const unsupportedUnit =
    /(?<![\p{N}.,])\d+(?:[.,]\d+)?\s*(?:seconds?|secs?(?![\p{L}])|s(?![\p{L}])|секунд\p{L}*|сек\.?(?![\p{L}])|years?|yrs?(?![\p{L}])|рок\p{L}*|рік(?![\p{L}]))/iu.exec(
      text,
    ) ??
    // #2279 review: the same units with a number word or «last/this» («thirty seconds», «two years», «last year»)
    /(?<![\p{L}])(?:an?|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|\p{L}+teen|\p{L}+ty|hundred|few|several|last|past|this|один|одн\p{L}*|два|дві|двох|три|трьох|чотир\p{L}*|п['ʼ’]?ят\p{L}*|шість|шести|сім|семи|вісім|восьми|дев['ʼ’]?ят\p{L}*|десят\p{L}*|\p{L}*надцят\p{L}*|двадцят\p{L}*|тридцят\p{L}*|сорок\p{L}*|кілька|декілька|останн\p{L}*|минул\p{L}*|цього|цей)\s+(?:seconds?|секунд\p{L}*|years?|рок\p{L}*|рік)(?![\p{L}])/iu.exec(
      text,
    );
  if (unsupportedUnit) {
    return {
      type: "invalid_date",
      label: unsupportedUnit[0],
      reason: `Період «${unsupportedUnit[0]}» асистент не запитує: від 1 хвилини до 31 доби. Уточніть, будь ласка, період.`,
    };
  }
  // #2279 review: a duration together with a named day or a clock bound («the first 2 hours of yesterday», «from
  // 2026-12-01 for 2 hours», «from 08:00 for 2 hours») is neither the whole day nor an open range; it is asked about
  const namedDay =
    DATE_TOKEN.test(text) ||
    stems("вчора", "учора", "yesterday", "сьогодн", "today").test(text) ||
    /(?<![\p{N}:.])\d{1,2}:\d{2}/u.test(withHourOnlyClocks(text));
  if (namedDay && DURATION.test(text) && !/(?:ago|тому|назад)(?![\p{L}])/iu.test(text)) {
    return {
      type: "invalid_date",
      label: "тривалість разом із датою чи часом",
      reason:
        "Уточніть, будь ласка, період межами («учора з 00:00 до 02:00») або лише тривалістю («за останні 2 години»).",
    };
  }
  const clock = clockPeriod(text, now, timeZone);
  if (clock) return clock;
  // #2279 review: an explicitly dated question reads that calendar day, never the current values;
  // every named date must be a real past or present day
  const dates = explicitDates(text, now, timeZone).map((date) => dayRange(date, now, timeZone));
  const invalid = dates.find((range) => range.type === "invalid_date");
  if (invalid) return invalid;
  const first = dates[0];
  const last = dates.at(-1);
  if (dates.length > 2 && DATE_RANGE.test(text) && !COMPARE.test(text)) {
    // #2279 review: two intervals («01–03.12 and 08–10.12») are never collapsed into one with the days between
    return {
      type: "invalid_date",
      label: "кілька інтервалів",
      reason: "Швидкий режим рахує один інтервал. Назвіть, будь ласка, один період («з 01.12 по 03.12»).",
    };
  }
  if (dates.length >= 2 && DATE_RANGE.test(text) && first?.type === "absolute" && last?.type === "absolute") {
    // #2279 review: «from 08.12 to 10.12» is the whole interval, never its first day
    if (Date.parse(first.from) >= Date.parse(last.to))
      return { type: "invalid_date", label: `${first.label}–${last.label}` };
    if (Date.parse(last.to) - Date.parse(first.from) > MAX_PERIOD_HOURS * 3_600_000) {
      return { type: "invalid_date", label: `${first.label}–${last.label} (понад 31 добу)` };
    }
    return { type: "absolute", from: first.from, to: last.to, label: `${first.label}–${last.label}` };
  }
  if (
    dates.length === 1 &&
    first?.type === "absolute" &&
    // the bound word stands right before the date («з 01.12», «since 2026-12-01»), not elsewhere («з датчика …»)
    /(?:^|[\s,(])(?:з|із|від|since|from|after|після|починаючи з)\s+(?:\d{4}-\d{2}-\d{2}|\d{1,2}\.\d{1,2}\.\d{4}|\d{2}\.\d{2})/iu.test(
      text,
    )
  ) {
    // #2279 review: «since 2026-12-01» runs from that day's local midnight to now, never just that day
    if (now.getTime() - Date.parse(first.from) > MAX_PERIOD_HOURS * 3_600_000) {
      return { type: "invalid_date", label: `з ${first.label} (понад 31 добу)` };
    }
    // #2279 review: a range with a relative end («from 2026-12-01 to yesterday») ends there, never at now
    const relativeEnd = relativeEndOf(text, now, timeZone);
    if (relativeEnd) {
      if (Date.parse(first.from) >= relativeEnd.at.getTime())
        return { type: "invalid_date", label: `${first.label}–${relativeEnd.word}` };
      return {
        type: "absolute",
        from: first.from,
        to: relativeEnd.at.toISOString(),
        label: `${first.label}–${relativeEnd.word}`,
      };
    }
    if (DATE_RANGE.test(text)) {
      // an end the parser cannot read is asked about, never replaced by now
      return {
        type: "invalid_date",
        label: first.label,
        reason: BOTH_BOUNDS_REASON,
      };
    }
    return { type: "absolute", from: first.from, to: now.toISOString(), label: `з ${first.label}` };
  }
  if (dates.length === 1 && first?.type === "absolute" && DATE_RANGE.test(text)) {
    // #2279 review: a relative start with an explicit end («from yesterday to 2026-12-11») covers both days; any
    // other range with one readable bound is asked about, never answered for the explicit date alone
    const start = relativeStartOf(text, now, timeZone);
    const dateIndex = DATE_TOKEN.exec(text)?.index ?? -1;
    if (start && start.index < dateIndex) {
      const end = Math.min(Date.parse(first.to), now.getTime());
      if (start.at.getTime() >= end) return { type: "invalid_date", label: `${start.word}–${first.label}` };
      return {
        type: "absolute",
        from: start.at.toISOString(),
        to: new Date(end).toISOString(),
        label: `${start.word}–${first.label}`,
      };
    }
    return { type: "invalid_date", label: first.label, reason: BOTH_BOUNDS_REASON };
  }
  if (
    dates.length === 1 &&
    /(?:^|[\s,(])(?:before|until|till|up to|до|по|раніше за|раніше)\s+(?:\d{4}-\d{2}-\d{2}|\d{1,2}\.\d{1,2}\.\d{4}|\d{2}\.\d{2})/iu.test(
      text,
    )
  ) {
    // #2279 review: an end-only bound («before 2026-12-10») has no start; it is asked about, never read as that day
    return {
      type: "invalid_date",
      label: first?.type === "absolute" ? first.label : "дата",
      reason: BOTH_BOUNDS_REASON,
    };
  }
  if (dates.length) return dates[0];
  // #2279 review: a range with an «ago» bound («from 2 hours ago to today») is read from its durations below; the
  // day it names is its other bound, never the whole period
  const agoBound = /(?:ago|тому|назад)(?![\p{L}])/iu.test(text);
  if (stems("вчора", "учора", "yesterday").test(text) && !agoBound) {
    const from = zonedMidnight(now, timeZone, 1);
    if (DATE_RANGE.test(text)) {
      // #2279 review: a range from yesterday («between yesterday and today», «з учора по сьогодні») ends at now when
      // it names today or now; any other second bound is asked about, never dropped for yesterday alone
      if (stems("сьогодн", "today").test(text) || /(?:^|[\s,(])(?:now|зараз)(?![\p{L}])/iu.test(text)) {
        return { type: "absolute", from: from.toISOString(), to: now.toISOString(), label: "учора–сьогодні" };
      }
      return { type: "invalid_date", label: "вчора", reason: BOTH_BOUNDS_REASON };
    }
    if (/(?:^|[\s,(])(?:since|from|з|із|від|починаючи з)\s+(?:вчора|учора|yesterday)/iu.test(text)) {
      // #2279 review: «since yesterday» runs from yesterday's midnight to now
      return { type: "absolute", from: from.toISOString(), to: now.toISOString(), label: "з учора" };
    }
    if (
      /(?:^|[\s,(])(?:before|until|till|up to|до|раніше за|раніше)\s+(?:вчора|учора|yesterday)/iu.test(text)
    ) {
      // #2279 review: «before yesterday» has no start and excludes yesterday; asked about, never read as that day
      return { type: "invalid_date", label: "до вчора", reason: BOTH_BOUNDS_REASON };
    }
    const to = zonedMidnight(now, timeZone, 0);
    return { type: "absolute", from: from.toISOString(), to: to.toISOString(), label: "вчора" };
  }
  if (stems("сьогодні", "today", "за сьогодн").test(text) && !agoBound) {
    if (
      /(?:^|[\s,(])(?:before|until|till|up to|до|раніше за|раніше)\s+(?:сьогодн\p{L}*|today)/iu.test(text)
    ) {
      // an end-only bound on today has no start either
      return { type: "invalid_date", label: "до сьогодні", reason: BOTH_BOUNDS_REASON };
    }
    const from = zonedMidnight(now, timeZone, 0);
    return { type: "absolute", from: from.toISOString(), to: now.toISOString(), label: "сьогодні" };
  }
  // #2279 review: the whole number, decimals included («1.5 hours», «1,5 години»); never its integer tail
  // #2279 review: a compound duration («1 hour 30 minutes», «2 доби 3 години») is the sum of its adjacent parts
  const parts = [
    ...text.matchAll(
      /(?<![\p{N}.,])(\d+(?:[.,]\d+)?)\s*(годин\p{L}*|год\.?|hours?|hrs?(?![\p{L}])|h(?![\p{L}])|доб\p{L}*|дн\p{L}*|день|days?|тижн\p{L}*|тиждень|weeks?|місяц\p{L}*|місяць|months?|хвилин\p{L}*|хв\.?|minutes?|mins?(?![\p{L}]))/giu,
    ),
  ];
  if (parts.length) {
    // adjacent parts form one duration; separate durations are separate groups
    const groups: Array<{ hours: number; end: number }> = [];
    for (let index = 0; index < parts.length; index += 1) {
      const part = parts[index];
      const end = (part.index ?? 0) + part[0].length;
      const previous = parts[index - 1];
      const between = previous
        ? text.slice((previous.index ?? 0) + previous[0].length, part.index ?? 0)
        : null;
      if (groups.length && between !== null && /^[\s,]*(?:(?:і|й|та|and)\s+)?$/iu.test(between)) {
        groups[groups.length - 1].hours += durationHours(part);
        groups[groups.length - 1].end = end;
      } else {
        groups.push({ hours: durationHours(part), end });
      }
    }
    // #2279 review: «from 2 hours ago to 1 hour ago» is the window between the two moments; a range with only one
    // readable «ago» bound is asked about, never widened to the last N hours
    const ago = groups.filter((group) => /^\s*(?:ago|тому|назад)(?![\p{L}])/iu.test(text.slice(group.end)));
    if (ago.length >= 2 || (ago.length === 1 && DATE_RANGE.test(text))) {
      if (ago.length === 1) {
        // «from 2 hours ago to now» is the last two hours; any other end is asked about
        const end = relativeEndOf(text, now, timeZone);
        if (end && end.at.getTime() === now.getTime()) return { type: "relative", hours: ago[0].hours };
        return { type: "invalid_date", label: "межі «тому»", reason: BOTH_BOUNDS_REASON };
      }
      if (ago.length !== 2) return { type: "invalid_date", label: "межі «тому»", reason: BOTH_BOUNDS_REASON };
      const longer = Math.max(ago[0].hours, ago[1].hours);
      const shorter = Math.min(ago[0].hours, ago[1].hours);
      if (longer === shorter || longer > MAX_PERIOD_HOURS)
        return { type: "invalid_date", label: "межі «тому»", reason: BOTH_BOUNDS_REASON };
      return {
        type: "absolute",
        from: new Date(now.getTime() - longer * 3_600_000).toISOString(),
        to: new Date(now.getTime() - shorter * 3_600_000).toISOString(),
        label: `${longer} год тому–${shorter} год тому`,
      };
    }
    if (groups.length > 1 && !ago.length && !COMPARE.test(text)) {
      // #2279 review: separate durations («the last 2 hours and the last 4 hours») are not answered for the first one
      return {
        type: "invalid_date",
        label: "кілька тривалостей",
        reason:
          "Швидкий режим рахує один період. Назвіть, будь ласка, одну тривалість («за останні 4 години»).",
      };
    }
    if (
      ago.length === 1 &&
      !/(?:^|[\s,(])(?:since|from|after|з|із|від|після|починаючи з)\s+\d/iu.test(text)
    ) {
      // #2279 review: «2 days ago» without «since» is a past moment or day, not the last two days; asked about
      return {
        type: "invalid_date",
        label: "момент «тому»",
        reason:
          "Уточніть, будь ласка: останні N годин чи діб («за останні 2 доби») чи конкретний день («09.12»)?",
      };
    }
    const hours = groups[0].hours;
    // #2279 review: a zero duration is an invalid period, never the 24-hour default; under a minute is below what the
    // tools read
    if (hours > 0 && hours < 1 / 60) {
      return {
        type: "invalid_date",
        label: `${hours} год`,
        reason: "Період коротший за 1 хвилину асистент не запитує. Уточніть, будь ласка, період.",
      };
    }
    return hours > 0
      ? { type: "relative", hours }
      : {
          type: "invalid_date",
          label: "0",
          reason: "Тривалість періоду має бути більшою за нуль. Уточніть, будь ласка.",
        };
  }
  if (stems("годин", "hour").test(text)) return { type: "relative", hours: 1 };
  if (stems("доб", "день", "24 год", "day").test(text)) return { type: "relative", hours: 24 };
  if (stems("тижн", "тиждень", "week").test(text)) return { type: "relative", hours: 168 };
  if (stems("місяц", "month").test(text)) return { type: "relative", hours: 30 * 24 };
  return null;
}

function aggregationsOf(text: string): Aggregation[] {
  const found: Aggregation[] = [];
  if (MAXIMUM.test(text) || stems("найтепл", "warmest", "hottest", "найгаряч").test(text))
    found.push("maximum");
  if (MINIMUM.test(text) || stems("найхолодн", "coldest").test(text)) found.push("minimum");
  if (AVERAGE.test(text)) found.push("average");
  if (RANGE.test(text)) found.push("range");
  if (COUNT.test(text)) found.push("count");
  return found;
}

// ---- the parser -----------------------------------------------------------------------------------------------

function language(text: string): "uk" | "en" {
  return /[\p{Script=Cyrillic}]/u.test(text) ? "uk" : "en";
}

function plan(partial: Partial<FastPlan> & Pick<FastPlan, "intent" | "lang">): FastPlan {
  return {
    sensorRef: null,
    equipmentRef: null,
    timeRange: null,
    assumedPeriod: false,
    aggregation: [],
    needsLlm: false,
    reason: null,
    metric: null,
    comparisonRange: null,
    alertState: null,
    alertSeverity: null,
    ...partial,
  };
}

function metricOf(text: string, previous: FastPlan | null): FastPlan["metric"] {
  if (PRESSURE.test(text)) return "pressure";
  if (TEMPERATURE.test(text)) return "temperature";
  if (previous?.metric) return previous.metric;
  // #2279 review: an unnamed quantity stays unnamed so the sensor's own decides (a temperature_statistics plan
  // with metric null came from a sensor question that named none)
  if (previous?.intent === "pressure_statistics") return "pressure";
  return null;
}

function calendarDay(daysBack: 0 | 1, context: ParseContext): PlanTimeRange {
  const now = context.now ?? new Date();
  const timeZone = context.timeZone ?? "Europe/Kyiv";
  const from = zonedMidnight(now, timeZone, daysBack);
  const to = daysBack === 0 ? now : zonedMidnight(now, timeZone, 0);
  return {
    type: "absolute",
    from: from.toISOString(),
    to: to.toISOString(),
    label: daysBack === 0 ? "сьогодні" : "вчора",
  };
}

/** Quantities Fast Mode has no tool for yet; comparisons of them are not answered with another quantity. */
const UNSUPPORTED_COMPARISON = new Set<FastIntent>([
  "refrigeration_metrics",
  "superheat",
  "subcooling",
  "compressor_runtime",
  "energy_statistics",
  "defrost_events",
  "active_alerts",
  "alert_history",
  "data_quality",
]);

const STATISTIC_INTENTS = new Set<FastIntent>([
  "temperature_statistics",
  "pressure_statistics",
  "refrigeration_metrics",
  "superheat",
  "subcooling",
  "compressor_runtime",
  "energy_statistics",
  "defrost_events",
  "data_quality",
  "alert_history",
]);

/**
 * #2279 review: «Which sensor is warmest right now?», «maximum current temperature»: an extreme of the current readings,
 * never the trailing 24-hour statistics.
 */
function currentExtreme(
  text: string,
  aggregations: readonly Aggregation[],
  period: PlanTimeRange | null,
): Aggregation | null {
  if (period || !stems("поточн", "зараз", "now", "current", "live", "актуальн", "нині").test(text))
    return null;
  if (aggregations.length !== 1) return null;
  return aggregations[0] === "maximum" || aggregations[0] === "minimum" ? aggregations[0] : null;
}

function metricIntent(
  text: string,
  aggregations: readonly Aggregation[],
  period: PlanTimeRange | null,
): FastIntent | null {
  // #2279 review: a data-quality question about pressure sensors is about quality, not pressure values
  if (QUALITY.test(text)) return "data_quality";
  // #2279 review: «active pressure alarms» is about alarms; the quantity only qualifies them
  if (ALERTS.test(text)) {
    // #2279 review: a named non-active state is read from the journal with that state, never as «active»
    if (alertStateOf(text)) return "alert_history";
    // #2279 review: «active alarms in the history» asks for the active state; it is never widened to all states
    if (stems("активн", "active", "open", "відкрит").test(text)) return "active_alerts";
    return HISTORY.test(text) || (period !== null && !ACTIVE.test(text)) ? "alert_history" : "active_alerts";
  }
  // #2283 review: several derived quantities in one question are answered together, never one of them alone
  const derivedNamed = [
    SUPERHEAT.test(text),
    SUBCOOLING.test(text),
    (BOILING.test(text) || CONDENSING.test(text)) && !PRESSURE.test(text),
  ].filter(Boolean).length;
  if (derivedNamed > 1) return "refrigeration_metrics";
  if (SUPERHEAT.test(text)) return "superheat";
  if (SUBCOOLING.test(text)) return "subcooling";
  if ((BOILING.test(text) || CONDENSING.test(text)) && !PRESSURE.test(text)) return "refrigeration_metrics";
  // #2279 review: «current pressure of …» is a reading; statistics only with a period or an aggregation
  if (PRESSURE.test(text)) {
    if (currentExtreme(text, aggregations, period)) return null;
    return aggregations.length || period || STATISTICS.test(text) ? "pressure_statistics" : null;
  }
  // #2283 (AI-06): «temperature while the compressor runs» is a temperature statistic restricted to an operating
  // state (refused below), never the compressor's duty
  if (COMPRESSOR.test(text) && (RUNTIME.test(text) || COUNT.test(text)) && !TEMPERATURE.test(text)) {
    return "compressor_runtime";
  }
  // #2283 review: «average temperature during defrost» or «energy during defrost» is that quantity restricted to an
  // operating state (refused below or not in Fast Mode), never a count of defrost cycles
  if (DEFROST.test(text) && !TEMPERATURE.test(text) && !WARMEST.test(text) && !ENERGY.test(text)) {
    return "defrost_events";
  }
  if (ENERGY.test(text)) return "energy_statistics";
  if (TEMPERATURE.test(text) || WARMEST.test(text)) {
    if (currentExtreme(text, aggregations, period)) return null;
    return aggregations.length || period || WARMEST.test(text) || STATISTICS.test(text)
      ? "temperature_statistics"
      : null;
  }
  return null;
}

const DERIVED_INTENTS = new Set<FastIntent>(["superheat", "subcooling", "refrigeration_metrics"]);
const DERIVED_STATISTICS: readonly Aggregation[] = ["minimum", "maximum", "average", "range"];

/**
 * #2283 (AI-06): a derived value (superheat, subcooling, a saturation temperature) is the present value — aggregation
 * `["current"]` — unless the question names a statistic or a period. Then it is the named statistic over the period
 * (the last 24 hours when none is named), or its minimum, maximum and average. A follow-up that only changes the
 * period keeps the statistic it had; «and now?» returns to the present value.
 */
function derivedAggregation(
  result: FastPlan,
  question: string,
  text: string,
  context: ParseContext,
): Aggregation[] {
  // a comparison of two periods keeps its plan without a period; the answer refuses it
  if (COMPARE.test(text)) return result.aggregation;
  const ownPeriod = periodOf(question, context);
  // #2438 review: «maximum current superheat», «minimum superheat right now» ask for the present value; a named
  // statistic never turns them into the last 24 hours
  if (!ownPeriod && stems("поточн", "зараз", "now", "current", "live", "актуальн", "нині").test(text)) {
    return ["current"];
  }
  const named = aggregationsOf(text).filter((aggregation) => DERIVED_STATISTICS.includes(aggregation));
  if (named.length) return named;
  if (STATISTICS.test(text)) return ["minimum", "maximum", "average"];
  if (result.assumedPeriod || !result.timeRange) return ["current"];
  // #2438 review: only a follow-up keeps the previous calculation; a question naming its own equipment or sensor
  // starts afresh
  const previous = context.previous;
  const followUp =
    previous !== null &&
    previous !== undefined &&
    DERIVED_INTENTS.has(previous.intent) &&
    !sensorReference(question) &&
    !equipmentReferences(text, context).length;
  const kept = followUp
    ? previous.aggregation.filter((aggregation) => DERIVED_STATISTICS.includes(aggregation))
    : [];
  return kept.length ? kept : ["minimum", "maximum", "average"];
}

// #2447 review: every time unit, from seconds to years, and a rate («per minute», «на годину») is a breakdown too;
// «for a day», «over a week», «на добу» name the period and are not one
const GROUPING =
  /(?<![\p{L}])(?:(?:per|each|every|by)\s+(?:the\s+)?(?:second|minute|hour|day|shift|week|month|quarter|year)|minutely|hourly|daily|weekly|monthly|quarterly|yearly|annually|щосекунди|щохвилини|щодня|щогодини|щопівгодини|кожн\p{L}*\s+півгодини|every\s+half[\s-]hour|щотижня|щомісяця|щороку|похвилинн\p{L}*|посекундн\p{L}*|погодинн\p{L}*|подобов\p{L}*|помісячн\p{L}*|по\s+(?:секундах|хвилинах|годинах|днях|добах|змінах|тижнях|місяцях|роках)|(?:per|each|every|by|(?:за\s+)?кожн\p{L}*)\s+(?:\d+(?:[.,]\d+)?|(?:(?:a|an|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty|thirty|forty|fifty|sixty|half|quarter|одн\p{L}*|дв\p{L}*|три|трьох|чотир\p{L}*|п'ят\p{L}*|шіст\p{L}*|шість|сім|вісім|дев'ят\p{L}*|десят\p{L}*|\p{L}*надцят\p{L}*|двадцят\p{L}*|тридцят\p{L}*|сорок\p{L}*|пів|півтор\p{L}*|чверт\p{L}*|of|and)[\s-]+)+)\s*(?:seconds?|secs?|minutes?|mins?|hours?|hrs?|h|days?|weeks?|секунд\p{L}*|сек|хвилин\p{L}*|хв|годин\p{L}*|год|дн\p{L}*|день|доб\p{L}*|тижн\p{L}*)|\d+(?:[.,]\d+)?[\s-]*(?:second|minute|min|hour|day|секундн\p{L}*|хвилинн\p{L}*|годинн\p{L}*|денн\p{L}*)\p{L}*\s+(?:intervals?|buckets?|steps?|windows?|bins?|slots?|інтервал\p{L}*|крок\p{L}*|проміж\p{L}*|вікн\p{L}*)|(?:intervals?|buckets?|steps?|bins?|інтервал\p{L}*|крок\p{L}*|проміжк\p{L}*)\s+(?:of\s+|по\s+|у\s+|в\s+)?\d+|(?:за\s+)?кожн\p{L}*\s+(?:секунд\p{L}*|хвилин\p{L}*|годин\p{L}*|дн\p{L}*|день|доб\p{L}*|змін\p{L}*|тиж\p{L}*|тиждень|місяц\p{L}*|рок\p{L}*|рік)|(?:в|на)\s+(?:секунду|хвилину|годину))(?![\p{L}])/iu;

// ---- #2440 (AI-06): measurement counts ---------------------------------------------------------------------------

/** Nouns of stored readings («замірів», «показань», «readings»), never verbs («скільки показує датчик»). */
const SAMPLE_WORDS =
  /(?<![\p{L}])(?:замір\p{L}*|вимірюван\p{L}*|вимір(?:и|ів|ах|ам)?|показ(?:и|ів|ах|ам|ань|ання|ання)|запис(?:и|ів|ах|ам)?|значень|readings?|measurements?|samples?|records?|values)(?![\p{L}])/iu;
const COUNT_ASK = stems(
  "скільки",
  "how many",
  "кількість",
  "порахуй",
  "підрахуй",
  "порахувати",
  "підрахувати",
  "count",
  "number of",
);
const TIMES_ASK = stems("скільки раз", "how many times", "how often", "як часто");
const DURATION_ASK = stems(
  "скільки часу",
  "як довго",
  "тривал",
  "how long",
  "duration",
  "скільки годин",
  "скільки хвилин",
  "time spent",
  "how much time",
  "частк\\p{L}* часу",
  "відсот\\p{L}* часу",
  "share of (?:the )?time",
  "percent(?:age)? of (?:the )?time",
);
const EPISODE_WORDS = stems("епізод", "випадк", "перевищен", "episode", "event", "excursion");
/** A relative period of a count («the last hour», «last 6 hours», «за добу», «за останню годину», «over 6 hours»). */
const PERIOD_EXPRESSION =
  /(?<![\p{L}])(?:(?:last|past|previous|остан\p{L}*|минул\p{L}*|попередн\p{L}*)\s+(?:\d+(?:[.,]\d+)?\s*)?|(?:за|протягом|in|over|for|within)\s+(?:(?:the|a|an)\s+)?(?:\d+(?:[.,]\d+)?\s*)?)(?:hours?|minutes?|mins?|days?|weeks?|months?|годин\p{L}*|хвилин\p{L}*|хв|доб\p{L}*|дн\p{L}*|день|тиж\p{L}*|тиждень|місяц\p{L}*)(?![\p{L}])/giu;
/** #2447 review: «consecutive readings», «поспіль», «підряд» ask for a run of readings, not for a count of them. */
const CONSECUTIVE = stems("поспіль", "підряд", "послідовн", "consecutive", "in a row", "back-to-back");
const SHARE_ASK = stems("відсот", "частк", "percent", "share");
// #2447 review: lighting, load, night covers, power, switching and modes are operating states as well
const STATE_RESTRICTION =
  /(?<![\p{L}])(?:fans?|вентилятор\p{L}*|doors?|двер\p{L}*|lights?|lighting|lamps?|світл\p{L}*|освітлен\p{L}*|ламп\p{L}*|load(?:ed|ing)?|завантаж\p{L}*|навантаж\p{L}*|curtains?|blinds?|covers?|covered|lids?|штор\p{L}*|жалюз\p{L}*|кришк\p{L}*|power(?:ed)?|живлен\p{L}*|(?:switched|turned)\s+(?:on|off)|увімкн\p{L}*|ввімкн\p{L}*|вимкн\p{L}*|modes?|режим\p{L}*)(?![\p{L}])/iu;
const STATE_REASON =
  "Підрахунок замірів за станом обладнання (двері, вентилятор, освітлення, завантаження, шторки, живлення, режим, компресор, відтайка) асистент ще не виконує. Загальна кількість замість нього не підставляється.";
const ALL_SENSORS =
  /(?<![\p{L}])(?:all|every|усі|всі|усіх|всіх|кожн\p{L}*)\s+(?:the\s+)?(?:sensors?|probes?|temperatures?|readings?|channels?|датчик\p{L}*|температур\p{L}*|показ\p{L}*|канал\p{L}*)/iu;
const FOLLOW_UP_START = /^(?:а|і|й|та|ну а|and|what about|how about)(?![\p{L}])/iu;
const COUNTABLE_INTENTS = new Set<FastIntent>([
  "temperature_statistics",
  "pressure_statistics",
  "current_reading",
  "current_readings",
]);

/** The question without the value ranges of a count's condition (the same grammar the condition is read with). */
function withoutValueRange(question: string): string {
  return withoutValueRanges(question);
}

/** The words of a period the period parser reads («today», «for the last hour», «з 8 ранку», «за вчора»). */
const PERIOD_VOCABULARY = String.raw`last|past|previous|next|yesterday|today|tonight|period|whole|entire|days?|hours?|h|hrs?|minutes?|mins?|weeks?|months?|years?|остан\p{L}*|минул\p{L}*|попередн\p{L}*|вчора|учора|сьогодн\p{L}*|доб\p{L}*|дн\p{L}*|день|годин\p{L}*|год|хвилин\p{L}*|хв|тиж\p{L}*|тиждень|місяц\p{L}*|рік|року|since|from|until|till|before|after|о|об|після|починаючи|am|pm|a|p|m|o'clock|oclock|ранку|вечора|ночі|пополудні|протягом|during|over|within|ago|тому|назад|now|зараз|нині|тепер|період\p{L}*|весь|всю|увесь|ціл\p{L}*`;
/** The joining words a follow-up that names only a period may hold («For the last hour?», «А за вчора?»). */
const PERIOD_FOLLOW_UP_WORD = new RegExp(
  `^(?:${PERIOD_VOCABULARY}|for|in|the|a|an|of|on|at|за|у|в|на|з|із|зі|по|протягом|and|а|і|й|та|what|about|then|тоді)$`,
  "iu",
);
const PERIOD_WORD_ONLY = new RegExp(`^(?:${PERIOD_VOCABULARY})$`, "iu");

/**
 * #2447 review: a follow-up of a count that names only a new period («Today?», «For the last hour?», «Сьогодні?»)
 * continues the count, with or without «And» / «А».
 */
function periodOnlyFollowUp(question: string): boolean {
  const words =
    withoutValueWords(question)
      .replace(SPELLED_PERIOD, " ")
      .match(/\p{L}+(?:'\p{L}+)*/gu) ?? [];
  if (!words.length) return /\d{1,2}[.:]\d{1,2}/u.test(question);
  return (
    words.every((word) => PERIOD_FOLLOW_UP_WORD.test(word)) &&
    words.some((word) => PERIOD_WORD_ONLY.test(word))
  );
}

/**
 * #2447 review: the words a count question may hold beside what the condition grammar reads, the target named in the
 * context and the numbers: the count and the readings, the quantity, the target, the period, the condition's own words
 * and joining words. Any other word restricts the readings in a way the count cannot apply («unless», «during
 * maintenance», «air readings», «every 10th»); the condition is refused and the word named, never dropped.
 */
const COUNT_VOCABULARY = new RegExp(
  `^(?:${[
    String.raw`скільки|how|many|much|count\p{L}*|порахуй\p{L}*|порахува\p{L}*|підрахуй\p{L}*|підрахува\p{L}*|кількість|кількості|number|total|overall|усього|всього|загалом|altogether|сумарн\p{L}*`,
    String.raw`valid|дійсн\p{L}*|raw|сир\p{L}*|individual|окрем\p{L}*|actual|фактичн\p{L}*|real|реальн\p{L}*|замір\p{L}*|вимір\p{L}*|показ\p{L}*|readings?|measurements?|samples?|records?|values?|значен\p{L}*|points?|data|дан\p{L}*|запис\p{L}*|entries|точ(?:ок|ки|ка|ці)|recorded|logged|taken|made|captured|collected|registered|зафікс\p{L}*|записа\p{L}*|зробле\p{L}*|отрима\p{L}*|зібра\p{L}*|зареєстр\p{L}*`,
    String.raw`темп\p{L}*|temperatures?|t|тиск\p{L}*|pressures?`,
    String.raw`вітрин\p{L}*|cabinets?|showcases?|шаф\p{L}*|камер\p{L}*|обладнан\p{L}*|equipment|холодильник\p{L}*|датчик\p{L}*|sensors?|probes?|канал\p{L}*|channels?|вхід|входу|inputs?|all|усі|всі|усіх|всіх|кожн\p{L}*|each|every|this|цієї|цій|цього|цей|ця|цю|k|к|current|поточн\p{L}*|pages?|сторін\p{L}*|here|тут|прилад\p{L}*|devices?|пристр\p{L}*|units?|контролер\p{L}*|controllers?`,
    PERIOD_VOCABULARY,
    String.raw`умов\p{L}*|conditions?|градус\p{L}*|degrees?|deg|celsius|цельсія|c|с|between|між|діапазон\p{L}*|range|межах|inclusive|exclusive|включно|строго|strictly|ніж|than|exactly|точно|equal\p{L}*|more|less|higher|lower|greater|fewer|warmer|colder|hotter|cooler|up|upwards?|down|downwards?|tolerances?|допуск\p{L}*|plus|minus|плюс|мінус|or|або|чи|ні|when|whenever|while|if|коли|поки|доки|якщо`,
    String.raw`was|were|is|are|be|been|being|did|do|does|have|has|had|got|get|there|був|була|було|були|є|буде|становил\p{L}*|становить|складал\p{L}*|складає|the|a|an|of|in|on|at|for|by|to|with|without|без|за|у|в|на|з|із|зі|по|до|від|при|для|which|that|які|що|яких|котр\p{L}*|and|і|й|та|а|but|але|though|stayed|remained|kept|трима\p{L}*|залишал\p{L}*|also|ще|please|будь|ласка|me|мені|show|покажи|скажи|tell|give|дай|can|could|would|will|you|ви|ти|it|its|вона|воно|вони|її|них|їх|його|them|those|these|ці|цих|серед|among|only|лише|тільки|виключно|what|about|яка|який|яке|які|частк\p{L}*|відсот\p{L}*|share|percent\p{L}*|so|then|тоді|ж|же|ok|okay|гаразд|разом|together|ма(?:є|ла|ли|ло|ють)|went|go|goes|going|gone|came|come|fell|rose|dropped|потрап\p{L}*|same|too|теж|також|саме|те|так|під|підкаж\p{L}*|скаж\p{L}*|покаж\p{L}*|дай\p{L}*|назв\p{L}*|визнач\p{L}*|перевір\p{L}*|знайд\p{L}*|хочу|хотів\p{L}*|можеш|можете|можна|треба|потрібно|цікавить|мене|нам|нас|i|we|us|let|find|check|determine|need|want|know|знати|сум\p{L}*|sum|систем\p{L}*|system|nexolab|stored|saved|збережен\p{L}*`,
  ].join("|")})$`,
  "iu",
);
/** An ordinal («every 10th», «кожен 10-й»): a selection of readings, not a count of them. */
const ORDINAL = /\d\s*-?\s*(?:й|ий|ій|го|ого|му|ому|th|st|nd|rd)(?![\p{L}])/iu;

/**
 * The question without the equipment names and aliases of the context, longest first («CoolJet 2» before «CoolJet»),
 * and without the context's compact sensor names («12-1», «115-1», «1234-2»); a sensor name followed by a temperature
 * unit or after a sign («2-4 °C», «-100–50 °C») is a range and stays.
 */
function withoutEquipmentNames(question: string, context: ParseContext): string {
  const names = [
    ...(context.equipment ?? []).flatMap((item) => [item.name, ...(item.aliases ?? [])]),
    context.currentEquipment ?? "",
  ]
    .map((name) => name.normalize("NFKC").trim())
    .filter(Boolean)
    .sort((a, b) => b.length - a.length);
  let text = question.normalize("NFKC");
  for (const name of names) {
    const source = name
      .split(/\s+/u)
      .map((part) => part.replace(/[.*+?^${}()|[\]\\/]/gu, "\\$&"))
      .join(String.raw`[\s-]+`);
    text = text.replace(new RegExp(String.raw`(?<![\p{L}\p{N}])${source}(?![\p{L}\p{N}])`, "giu"), " ");
  }
  for (const sensor of [...(context.sensors ?? [])].sort((a, b) => b.length - a.length)) {
    const parts = /^(\d{1,4})-(\d{1,2})$/u.exec(sensor);
    if (!parts) continue;
    text = text.replace(
      new RegExp(
        String.raw`(?<![\p{L}\p{N}.,\-−+])${parts[1]}\s*-\s*${parts[2]}(?![\p{L}\p{N}.,])(?!\s*(?:°|℃|град|degree|celsius|c(?![\p{L}\p{N}])|с(?![\p{L}\p{N}])))`,
        "gu",
      ),
      " ",
    );
  }
  return text;
}

/**
 * #2447 review: the negated comparisons the condition grammar reads as a bound («not below», «no more than», «did not
 * exceed», «не нижче», «не перевищували»); any other negation («not in the last hour», «не за вчора») restricts the
 * count in a way it cannot apply and is named as unread.
 */
const SUPPORTED_NEGATED_COMPARISON =
  /(?<![\p{L}])(?:(?:not|no)\s+(?:below|under|above|over|less|more|lower|higher|colder|warmer|greater|fewer)(?:\s+than)?|(?:did\s+)?not\s+exceed\p{L}*|didn['’]t\s+exceed\p{L}*|не\s+(?:нижче|менше|вище|більше|тепліше|холодніше|перевищ\p{L}*))(?![\p{L}])/giu;

/** #2447 review: the per-sensor breakdown a count answer always gives («per sensor», «по датчиках»). */
const PER_SENSOR =
  /(?<![\p{L}])(?:(?:per|by|for\s+(?:each|every))\s+(?:sensors?|probes?|channels?)|(?:по|для)\s+(?:кожн\p{L}*\s+)?(?:датчик\p{L}*|канал\p{L}*)|окремо\s+(?:для|по)\s+(?:кожн\p{L}*\s+)?датчик\p{L}*)(?![\p{L}])/giu;

/** The words of a count question the plan does not read, in the order they first appear. */
function unreadCountWords(question: string, context: ParseContext): string[] {
  const names = new Set(
    [
      ...(context.equipment ?? []).flatMap((item) => [item.name, ...(item.aliases ?? [])]),
      context.currentEquipment ?? "",
    ]
      .join(" ")
      .normalize("NFKC")
      .toLowerCase()
      .split(/[^\p{L}\p{N}]+/u)
      .filter(Boolean),
  );
  if (ORDINAL.test(question)) return [ORDINAL.exec(question)?.[0] ?? "ordinal"];
  const words =
    withoutValueWords(
      withoutEquipmentNames(question, context)
        .replace(SUPPORTED_NEGATED_COMPARISON, " ")
        .replace(PER_SENSOR, " "),
    )
      .replace(SPELLED_PERIOD, " ")
      .match(/\p{L}+(?:'\p{L}+)*/gu) ?? [];
  return [...new Set(words.filter((word) => !names.has(word) && !COUNT_VOCABULARY.test(word)))];
}

/** A plan that counts measurements. */
export function isSampleCount(plan: FastPlan | null | undefined): boolean {
  return (
    !!plan &&
    (plan.intent === "temperature_statistics" || plan.intent === "pressure_statistics") &&
    plan.aggregation.length === 1 &&
    plan.aggregation[0] === "count"
  );
}

const PROBLEM_REASON: Record<PredicateProblem, string> = {
  unit: "Умову підрахунку асистент застосовує лише в градусах Цельсія (°C). Вкажіть поріг у °C.",
  complex:
    "Таку умову (кілька порогів, «або», «поза діапазоном») асистент ще не застосовує. Поставте одну умову: поріг або діапазон.",
  unreadable: "Поріг умови не вдалося прочитати як число. Напишіть його цифрами, наприклад «вище 8 °C».",
};

/** #2447 review: the measurement-count plans the count planner validated; no other plan executes as a count. */
const VALIDATED_COUNTS = new WeakSet<FastPlan>();

/**
 * #2440 (AI-06): «Скільки замірів було за 24 години і з них температура була 25 градусів» counts stored readings, and
 * those that satisfy the stated condition; it is never answered with minimum, maximum and average. «Скільки разів»
 * (readings or episodes?) and «скільки часу» (a duration) mean something else and are asked about, not guessed.
 * Returns null when the question is not a measurement count.
 */
function sampleCountPlan(
  result: FastPlan,
  question: string,
  text: string,
  context: ParseContext,
): FastPlan | null {
  const planned = plannedSampleCount(result, question, text, context);
  if (planned) VALIDATED_COUNTS.add(planned);
  return planned;
}

function plannedSampleCount(
  result: FastPlan,
  question: string,
  text: string,
  context: ParseContext,
): FastPlan | null {
  if (!COUNTABLE_INTENTS.has(result.intent) && result.intent !== "clarify") return null;
  const lang = result.lang;
  // #2447 review: a number in a resolved equipment name («CoolJet 2») is the name's, never a value of the condition
  const extracted = extractValuePredicate(withoutEquipmentNames(question, context));
  const conditionNamed = extracted !== null || hasValueCondition(question);
  const samples = SAMPLE_WORDS.test(text);
  const asksCount = COUNT_ASK.test(text) || (SHARE_ASK.test(text) && conditionNamed);
  // #2447 review: «how many distinct values», «скільки різних значень» ask for something else than a reading count
  if (
    (asksCount || samples) &&
    /(?<![\p{L}])(?:distinct|unique|different|різн\p{L}*|унікальн\p{L}*|неповторн\p{L}*)\s+(?:\p{L}+\s+)?(?:values?|значен\p{L}*|показ\p{L}*|readings?)(?![\p{L}])/iu.test(
      text,
    )
  ) {
    return plan({
      intent: "clarify",
      lang,
      reason:
        lang === "en"
          ? "The assistant counts readings, not distinct values; ask «how many readings …» or for the minimum and maximum."
          : "Асистент рахує заміри, а не різні значення; запитайте «скільки замірів …» або про мінімум і максимум.",
    });
  }
  const previous = context.previous ?? null;
  const asksNow = stems("поточн", "зараз", "now", "current", "нині", "актуальн").test(text);
  // #2447 review: «in the range 2–4 °C», «у діапазоні 2–4 °C» name the condition, not a «range» statistic
  // (#2447 review: a sign word before a number, «нижче мінус 18 °C», is the threshold's sign, never «min»)
  const withoutCondition = normalizeQuery(
    // #2447 review: so is a sign said in words («мінусові», «negative» readings): a condition, never «min»
    withoutValueSigns(withoutValueRanges(question)).replace(
      /(?<![\p{L}])(?:minus|мінус|negative|plus|плюс)(?=\s*\d)/giu,
      " ",
    ),
  );
  // a short follow-up of a count («А вчора?», «А для 115-2?», «А вище 5?») changes only the period, sensor,
  // equipment or condition
  // #2447 review: repeating «how many readings» in a continuation («And how many readings yesterday?») still counts
  // the readings asked about; «усього», «in total» or «без умови» ask for all of them
  // #2447 review: «усього», «in total», «без умови» keep the count's cabinet, sensor and period and clear its condition
  const resetsCondition =
    /(?<![\p{L}])(?:усього|всього|загалом|без\s+умов\p{L}*|in\s+total|total|altogether|all\s+readings|without\s+(?:a\s+|the\s+)?condition)(?![\p{L}])/iu.test(
      text,
    );
  const followUp =
    isSampleCount(previous) &&
    previous?.intent === "temperature_statistics" &&
    (FOLLOW_UP_START.test(text) || periodOnlyFollowUp(question)) &&
    !aggregationsOf(withoutCondition).filter((aggregation) => aggregation !== "count").length &&
    !STATISTICS.test(withoutCondition) &&
    !asksNow &&
    !PRESSURE.test(text);
  // «скільки часу», «how long … above 8 °C»: a duration, asked about even without a count word
  // #2447 review: «And how long yesterday?» after any count (with or without a condition) asks for a duration
  if (DURATION_ASK.test(text) && (conditionNamed || followUp)) {
    return plan({
      intent: "clarify",
      lang,
      reason:
        lang === "en"
          ? "The assistant counts readings, not time: a duration in a range is not computed, and readings × interval is not given instead. Ask, for example, «how many readings were above 8 °C in the last 24 hours»."
          : "Асистент рахує заміри, а не час: тривалість у діапазоні не обчислюється, і кількість замірів × інтервал її не замінює. Запитайте, наприклад, «скільки замірів було вище 8 °C за добу».",
    });
  }
  if (!asksCount && !followUp) return null;
  // #2447 review: a follow-up that only changes the condition («А нижче 0?») continues the count; one that names
  // sensors (an exclusion, several sensors) keeps the parser's clarification instead of inheriting the old target
  // #2447 review: a genuinely condition-only follow-up names no sensor, no equipment and no exclusion; one that does
  // keeps the parser's scope clarification
  // #2447 review: nor a period the parser cannot read as one window (two days, a duration range): its clarification
  // stays, never a count of one of the days
  const unreadablePeriod =
    dayMentions(text, context.now ?? new Date(), context.timeZone ?? "Europe/Kyiv") >= 2 ||
    periodOf(withoutValueRange(question), context)?.type === "invalid_date";
  const conditionOnlyFollowUp =
    followUp &&
    (extracted !== null || ALL_SENSORS.test(text) || resetsCondition) &&
    !unreadablePeriod &&
    sensorReferenceCount(question) === 0 &&
    equipmentReferences(text, context).length === 0 &&
    !/(?<![\p{L}])(?:крім|окрім|за\s+винятком|except|excluding|apart\s+from)(?![\p{L}])/iu.test(text) &&
    // «without» clears the condition only as «without (a) condition»
    !/(?<![\p{L}])without(?!\s+(?:a\s+|the\s+)?condition)(?![\p{L}])/iu.test(text);
  if (result.intent === "clarify" && !conditionOnlyFollowUp) {
    // the parser asks already (no quantity, no target); a condition it cannot apply gets its own reason
    if (!followUp && samples && extracted !== null && "problem" in extracted) {
      return plan({ intent: "clarify", lang, reason: PROBLEM_REASON[extracted.problem] });
    }
    return null;
  }
  // #2447 review: a follow-up of any count (with or without a condition) asking for episodes or «how many times» is
  // asked about too
  // #2447 review: episodes and excursions («How many temperature excursions …?») are asked about with or without a
  // threshold; a count of readings never answers them
  if (!samples && ((TIMES_ASK.test(text) && (conditionNamed || followUp)) || EPISODE_WORDS.test(text))) {
    return plan({
      intent: "clarify",
      lang,
      reason:
        lang === "en"
          ? "«How many times» can mean readings or separate episodes. The assistant counts readings: ask «how many readings were above 8 °C». Episodes are not counted yet."
          : "«Скільки разів» може означати кількість замірів або кількість окремих епізодів. Асистент рахує заміри: запитайте «скільки замірів було вище 8 °C». Епізоди поки не рахуються.",
    });
  }
  if (!samples && !followUp && !(SHARE_ASK.test(text) && conditionNamed)) return null;
  // #2447 review: two periods («the last hour and the last 10 minutes», «за добу за останню годину», «today in the
  // last hour») are never counted over one of them
  const periods =
    // (a period in words counts too: «for ten minutes in the last hour»)
    (text.replace(SPELLED_PERIOD, " за 1 годину ").match(PERIOD_EXPRESSION) ?? []).length +
    dayMentions(text, context.now ?? new Date(), context.timeZone ?? "Europe/Kyiv");
  if (periods > 1 && !GROUPING.test(text)) {
    return plan({
      intent: "clarify",
      lang,
      reason:
        lang === "en"
          ? "Fast Mode counts over one period. Please name one («in the last 4 hours», «yesterday»)."
          : "Швидкий режим рахує один період. Назвіть, будь ласка, один («за останні 4 години», «за вчора»).",
    });
  }
  if (CONSECUTIVE.test(text)) {
    return plan({
      intent: "clarify",
      lang,
      reason:
        lang === "en"
          ? "The assistant counts readings, not runs of consecutive readings. Ask «how many readings were above 8 °C»; the longest run is not computed yet."
          : "Асистент рахує заміри, а не серії замірів поспіль. Запитайте «скільки замірів було вище 8 °C»; найдовша серія поки не обчислюється.",
    });
  }
  // #2447 review: «скільки недійсних замірів», «how many invalid readings» ask for the records a count excludes; they are
  // named in the count's «Відкинуто» line, never answered with the valid readings
  if (
    // #2447 review: so do sensor and communication errors («had sensor errors», «зі збоями зв'язку»), which the
    // count excludes as well
    /(?<![\p{L}])(?:недійсн\p{L}*|помилков\p{L}*|з\s+помилкою|застаріл\p{L}*|invalid|erroneous|bad|stale|faulty|errors?|faults?|failures?|failed|помилк\p{L}*|збо[їйя]\p{L}*|несправн\p{L}*|обрив\p{L}*|без\s+зв['ʼ’]?язку|втрат\p{L}*\s+зв['ʼ’]?язку|lost|missing|offline|disconnect\p{L}*|пропущен\p{L}*)(?![\p{L}])/iu.test(
      text,
    )
  ) {
    return plan({
      intent: "clarify",
      lang,
      reason:
        lang === "en"
          ? "The assistant counts valid readings; the invalid records it excludes are listed in the answer to «how many readings …» and are not counted separately."
          : "Асистент рахує дійсні заміри; недійсні записи він показує у відповіді на «скільки замірів …» як відкинуті й окремо не рахує.",
    });
  }
  // #2447 review: a count together with a statistic («… above 5 °C and their average») is two answers; neither is
  // given in part
  if (
    aggregationsOf(withoutCondition).some((aggregation) => aggregation !== "count") ||
    STATISTICS.test(withoutCondition) ||
    // #2447 review: a median, percentile or deviation too
    hasUnsupportedAggregation(question)
  ) {
    return plan({
      intent: "clarify",
      lang,
      reason:
        lang === "en"
          ? "Please ask for the number of readings and for the statistic (average, minimum, maximum) in separate questions."
          : "Запитайте, будь ласка, окремо про кількість замірів і окремо про статистику (середнє, мінімум, максимум).",
    });
  }
  // #2447 review: «А всі датчики?» widens the count to the cabinet; the previous sensor is not inherited
  const sensorRef =
    result.sensorRef ??
    (followUp && !result.equipmentRef && !ALL_SENSORS.test(text) ? (previous?.sensorRef ?? null) : null);
  // #2447 review: a follow-up naming another sensor («And for sensor 115-2?») looks the sensor up on every cabinet, as
  // the parser does; the previous cabinet is inherited only when no new sensor is named
  const equipmentRef =
    result.equipmentRef ?? (followUp && !result.sensorRef ? (previous?.equipmentRef ?? null) : null);
  // a value range is the condition, never the period
  const ownPeriod = periodOf(withoutValueRange(question), context);
  const ownRange = ownPeriod && ownPeriod.type !== "invalid_date" ? result.timeRange : null;
  // the question's own period, else the period a follow-up keeps, else the parser's (the last 24 hours by default)
  let timeRange: PlanTimeRange = result.timeRange ?? { type: "relative", hours: 24 };
  if (followUp && previous?.timeRange) timeRange = previous.timeRange;
  if (ownRange) timeRange = ownRange;
  const assumedPeriod = ownRange
    ? false
    : followUp && previous?.timeRange
      ? previous.assumedPeriod
      : // #2447 review: the parser's own default (the last 24 hours) stays assumed, so the page's range replaces it
        !result.timeRange || result.assumedPeriod;
  const pressureOnly = PRESSURE.test(text) && !TEMPERATURE.test(text);
  const temperature =
    TEMPERATURE.test(text) ||
    (extracted !== null && "predicate" in extracted) ||
    result.metric === "temperature" ||
    sensorRef !== null ||
    followUp;
  if (!pressureOnly && !temperature) {
    return plan({
      intent: "clarify",
      lang,
      reason:
        lang === "en"
          ? "Which readings should be counted: temperature? Please name the quantity."
          : "Заміри якої величини порахувати: температури? Уточніть, будь ласка, величину.",
    });
  }
  const base = plan({
    intent: pressureOnly ? "pressure_statistics" : "temperature_statistics",
    lang,
    sensorRef,
    equipmentRef,
    timeRange,
    assumedPeriod,
    aggregation: ["count"],
    metric: pressureOnly ? "pressure" : "temperature",
  });
  // #2447 review: a breakdown the previous count asked for stays asked for in a follow-up that changes only the
  // period, target or condition; one overall count is never its answer
  const unsupported: Array<"aggregation" | "condition" | "grouping"> =
    GROUPING.test(text) || (followUp && previous?.unsupported?.includes("grouping")) ? ["grouping"] : [];
  // #2447 review: «while the door is open», «during defrost», «while the compressor runs» restrict the readings to an
  // operating state the tools cannot filter by; the count is refused, never answered for every state
  if (STATE_RESTRICTION.test(text) || DEFROST.test(text) || COMPRESSOR.test(text)) {
    return { ...base, reason: STATE_REASON, unsupported: [...unsupported, "condition"] };
  }
  if (extracted !== null && "problem" in extracted) {
    return { ...base, reason: PROBLEM_REASON[extracted.problem], unsupported: [...unsupported, "condition"] };
  }
  if (conditionNamed && extracted === null) {
    return { ...base, reason: PROBLEM_REASON.unreadable, unsupported: [...unsupported, "condition"] };
  }
  // #2447 review: a condition the previous count could not apply stays unapplied for a follow-up that changes only the
  // period or the target; the follow-up is refused for the same reason, never counted without it
  if (followUp && !resetsCondition && extracted === null && previous?.unsupported?.includes("condition")) {
    return {
      ...base,
      reason: previous.reason ?? PROBLEM_REASON.complex,
      unsupported: [...unsupported, "condition"],
    };
  }
  // #2447 review: a word the plan does not read restricts the readings in a way the count cannot apply; the count is
  // refused and the word named, never answered without it
  const unread = unsupported.length ? [] : unreadCountWords(question, context);
  if (unread.length) {
    const named = unread.map((word) => `«${word}»`).join(", ");
    return {
      ...base,
      reason:
        lang === "en"
          ? `The assistant did not read ${named} as part of a count it can apply, so no count is given. Ask with one condition: a threshold or a range in °C.`
          : `Асистент не розпізнав ${named} як частину умови, яку він застосовує до підрахунку, тому кількість не наводиться. Поставте одну умову: поріг або діапазон у °C.`,
      unsupported: [...unsupported, "condition"],
    };
  }
  const predicate =
    (extracted !== null && "predicate" in extracted ? extracted.predicate : undefined) ??
    (followUp && !resetsCondition ? previous?.predicate : undefined);
  return {
    ...base,
    ...(predicate ? { predicate } : {}),
    ...(unsupported.length ? { unsupported } : {}),
  };
}

/**
 * #2447 review: «А середня температура?» after «скільки замірів вище 5,5 °C» is a statistic of those readings too, even
 * though naming the quantity makes the parser start a fresh plan; a follow-up that names no sensor or equipment of its
 * own keeps the condition, and the conditional statistic is refused, never answered unconditionally.
 */
function followsCountCondition(question: string, text: string, context: ParseContext): boolean {
  const previous = context.previous;
  return (
    previous?.predicate !== undefined &&
    isSampleCount(previous) &&
    FOLLOW_UP_START.test(text) &&
    !sensorReference(question) &&
    !equipmentReferences(text, context).length
  );
}

/** The plan of one question. `context.previous` turns a short follow-up into a change of the previous plan. */
export function parseQuery(question: string, context: ParseContext = {}): FastPlan {
  const planned = parseQueryPlan(question, context);
  // #2447 review: a plan that counts readings without having passed the count planner's checks (a question without
  // a reading noun, «How many temperature excursions …?») never executes as a measurement count
  if (isSampleCount(planned) && !VALIDATED_COUNTS.has(planned) && !planned.unsupported?.length) {
    return {
      ...planned,
      intent: "clarify",
      reason:
        planned.lang === "en"
          ? "The assistant counts stored readings: ask «how many readings …». Episodes, excursions and other events are not counted."
          : "Асистент рахує збережені заміри: запитайте «скільки замірів …». Епізоди, перевищення та інші події не рахуються.",
    };
  }
  return planned;
}

function parseQueryPlan(question: string, context: ParseContext = {}): FastPlan {
  // #2447 review: a value range in °C («між 2 і 4 °C вчора») is a condition of a count, never a period; the period is
  // read from the rest of the question
  // a count's follow-up («And between 2 and 4 °C yesterday?») changes its condition the same way
  const normalized = normalizeQuery(question);
  // #2447 review: only a measurement count (readings, or a count's follow-up) has a value condition; «how many
  // defrost cycles from 10 to 12» keeps its clock range
  const countQuestion =
    ((COUNT_ASK.test(normalized) || SHARE_ASK.test(normalized)) && SAMPLE_WORDS.test(normalized)) ||
    (isSampleCount(context.previous) && (FOLLOW_UP_START.test(normalized) || periodOnlyFollowUp(question)));
  const withoutRange = countQuestion ? withoutValueRange(question) : question;
  // #2476: the removed range may carry the only quantity word, its Celsius unit («Скільки замірів між 2 і 4 °C за 6
  // годин?»); the plan keeps it, as «… вище 5 °C …» keeps its own, so the count is of temperature, never «which value?»
  const forPlan =
    TEMPERATURE.test(normalized) && !TEMPERATURE.test(normalizeQuery(withoutRange))
      ? `°C ${withoutRange}`
      : withoutRange;
  const parsed = withQuantities(parsePlan(forPlan, context), forPlan, context);
  // #2440: a count's condition belongs to counts only; any other plan that inherited it is restricted by it (below)
  const { unsupported: _previousUnsupported, predicate: inheritedPredicate, ...result } = parsed;
  void _previousUnsupported;
  const text = normalizeQuery(question);
  const counted = sampleCountPlan(result, question, text, context);
  if (counted) return counted;
  // #2283 review: a derived value (superheat, subcooling, boiling or condensation temperature) together with another
  // quantity or a named sensor is two answers from two sources; the derived value alone is never the whole answer.
  // «Показати» or «reading» only asks to show the value and is not a second quantity.
  if (
    (result.intent === "superheat" ||
      result.intent === "subcooling" ||
      result.intent === "refrigeration_metrics") &&
    (PRESSURE.test(text) ||
      MEASURED_TEMPERATURE.test(text) ||
      ENERGY.test(text) ||
      /(?<![\p{L}])(?:power|потужн\p{L}*|енерго\p{L}*|вологіст\p{L}*|humidity)/iu.test(text) ||
      result.sensorRef !== null)
  ) {
    return {
      ...result,
      intent: "clarify",
      reason:
        result.lang === "en"
          ? "Please ask about the derived value (superheat, subcooling, boiling or condensation temperature) and about the other quantity in separate questions."
          : "Запитайте, будь ласка, окремо про розрахункову величину (перегрів, переохолодження, температуру кипіння чи конденсації) і окремо про іншу величину.",
    };
  }
  const previous = context.previous?.unsupported ? context.previous : null;
  // only a follow-up inherits: a question that names its own sensor or equipment starts afresh
  const followUp =
    previous !== null && !sensorReference(question) && !equipmentReferences(text, context).length;
  // #2279 review: the two restrictions are kept independently. A value condition stays until the question names
  // another condition («And maximum?» keeps «above 8 °C»); an unsupported aggregation stays until a supported one is
  // named.
  const inherited = followUp ? (previous?.unsupported ?? []) : [];
  const unsupported: Array<"aggregation" | "condition" | "grouping"> = [];
  // #2279 review: a breakdown («per day over the last week», «погодинно», «по днях») is not one overall statistic
  if (GROUPING.test(text) || inherited.includes("grouping")) {
    unsupported.push("grouping");
  }
  if (
    hasUnsupportedAggregation(question) ||
    (inherited.includes("aggregation") && !aggregationsOf(text).length) ||
    // #2283 review: the duty and the start count are computed for the period; the longest, shortest or average
    // cycle (or a minimum, maximum or average of anything else) is not, and is never answered with the period's duty
    (result.intent === "compressor_runtime" &&
      aggregationsOf(text).some((aggregation) => aggregation !== "count" && aggregation !== "current")) ||
    // #2283 review: defrost cycles give a count, the total, the longest and the average measured duration; a minimum
    // or a range is not computed and is never answered with them
    // #2283 (AI-06): energy is the period's consumption; a minimum, maximum, average or range of power is not
    (result.intent === "energy_statistics" &&
      (aggregationsOf(text).some((aggregation) => aggregation !== "count" && aggregation !== "current") ||
        (POWER.test(text) && !CONSUMED.test(text)))) ||
    (result.intent === "defrost_events" &&
      (aggregationsOf(text).some((aggregation) => aggregation === "minimum" || aggregation === "range") ||
        stems("найкоротш", "коротш", "shortest").test(text))) ||
    // #2283 (AI-06): superheat, subcooling and saturation temperatures have a minimum, maximum, average and range
    // over a period; a count («how many times») is not computed
    (DERIVED_INTENTS.has(result.intent) && aggregationsOf(text).includes("count"))
  ) {
    unsupported.push("aggregation");
  }
  // #2279 review: an operating state («during defrost», «while the compressor runs», «при відкритих дверях») restricts
  // a measurement statistic like a value does; the tools cannot filter by it
  const doorOrFan = /(?<![\p{L}])(?:fan|вентилятор\p{L}*|door|двер\p{L}*)/iu;
  const stateCondition =
    // #2283 review: the compressor's duty «during defrost» or «while the door is open» would be the whole period's
    (result.intent === "compressor_runtime" && (DEFROST.test(text) || doorOrFan.test(text))) ||
    // #2283 review: defrosts «while the door is open» or «while the compressor runs» would be the whole period's
    (result.intent === "defrost_events" && (COMPRESSOR.test(text) || doorOrFan.test(text))) ||
    // #2283 (AI-06): energy «during defrost» or «while the compressor runs» would be the whole period's consumption
    (result.intent === "energy_statistics" &&
      (DEFROST.test(text) || COMPRESSOR.test(text) || doorOrFan.test(text))) ||
    // #2283 (AI-06): a derived value «during defrost» or «while the compressor runs» is not the present value
    (["superheat", "subcooling", "refrigeration_metrics"].includes(result.intent) &&
      (DEFROST.test(text) || COMPRESSOR.test(text) || doorOrFan.test(text))) ||
    ([
      "temperature_statistics",
      "pressure_statistics",
      "compare_periods",
      "current_reading",
      "current_readings",
      "data_quality",
      // #2282 review: an analysis restricted to an operating state is answered from the same unconditional facts
      "analysis",
      "conclusion",
      // #2285: a chart restricted to an operating state would plot every state
      "chart",
    ].includes(result.intent) &&
      (DEFROST.test(text) || COMPRESSOR.test(text) || doorOrFan.test(text)));
  if (
    // a threshold count records its condition too, so a follow-up that changes the aggregation keeps it
    hasValueCondition(question) ||
    stateCondition ||
    (inherited.includes("condition") && !hasValueCondition(question)) ||
    // #2440: «А середня?» after «скільки замірів вище 5,5 °C» asks for a statistic of those readings only, which is
    // never answered unconditionally; a present reading does not depend on it
    ((inheritedPredicate !== undefined || followsCountCondition(question, text, context)) &&
      !["current_reading", "current_readings"].includes(result.intent))
  ) {
    unsupported.push("condition");
  }
  const planned = DERIVED_INTENTS.has(result.intent)
    ? { ...result, aggregation: derivedAggregation(result, question, text, context) }
    : result;
  return unsupported.length ? { ...planned, unsupported } : planned;
}

function withQuantities(result: FastPlan, question: string, context: ParseContext): FastPlan {
  const named = namedQuantities(question);
  // #2279 review: only a follow-up inherits the union; a question naming its own sensor or equipment starts afresh
  const followUp =
    !sensorReference(question) && !equipmentReferences(normalizeQuery(question), context).length;
  const previous = followUp ? (context.previous ?? null) : null;
  const { quantities: _inherited, ...rest } = result;
  void _inherited;
  if (named.length === 2) return { ...rest, quantities: named };
  if (!named.length && previous?.quantities?.length === 2) {
    // #2279 review: a follow-up that turns a two-quantity question into statistics («And yesterday?» after current
    // temperature and pressure) asks for one quantity, the same as the explicit request
    if (["temperature_statistics", "pressure_statistics", "compare_periods"].includes(rest.intent)) {
      return plan({
        intent: "clarify",
        lang: rest.lang,
        reason:
          rest.lang === "uk"
            ? "Уточніть, будь ласка, одну величину: температуру чи тиск."
            : "Please name one quantity: temperature or pressure.",
      });
    }
    // a follow-up that names no quantity keeps the union where it restricts the answer; naming one replaces it
    if (
      rest.metric === null &&
      // #2282 review: an analysis follow-up keeps both quantities too
      ["current_reading", "current_readings", "data_quality", "analysis", "conclusion"].includes(rest.intent)
    ) {
      return { ...rest, quantities: previous.quantities };
    }
  }
  return rest;
}

function parsePlan(question: string, context: ParseContext): FastPlan {
  const text = normalizeQuery(question);
  const lang = language(text);
  const refused = refusal(text);
  if (refused) return plan({ intent: "forbidden", lang, reason: refused });

  if (
    UNAVAILABLE_METRICS.test(text) ||
    UNAVAILABLE_METRIC_WORDS.test(text) ||
    WRONG_UNITS.some((pattern) => pattern.test(text))
  ) {
    return plan({
      intent: "unavailable_or_invalid",
      lang,
      reason: "Такої величини або одиниці в NEXOLAB немає; асистент не вигадує значень.",
    });
  }

  if (
    /(?<![\p{L}])(?:except|excluding|other than|apart from|besides|крім|окрім|за винятком)(?![\p{L}])/iu.test(
      text,
    )
  ) {
    // #2279 review: an exclusion («except sensor 115-1») is never turned into a selection of the excluded sensor
    return plan({
      intent: "clarify",
      lang,
      reason:
        lang === "uk"
          ? "Виключення датчиків швидкий режим ще не підтримує. Назвіть, будь ласка, потрібний датчик або все обладнання."
          : "Fast Mode cannot exclude sensors yet. Please name the sensor you want, or the whole equipment.",
    });
  }

  if (TIME_WEIGHTED.test(text)) {
    // #2279 review: the statistics tool gives the sample mean; a time-weighted mean is a different calculation
    return plan({
      intent: "unavailable_or_invalid",
      lang,
      reason:
        "Середнє, зважене за часом, асистент ще не обчислює; доступне середнє за вимірюваннями. Значення не підмінюється.",
    });
  }

  const sensorRef = sensorReference(question);
  if (sensorRef && context.sensors && !context.sensors.includes(sensorRef)) {
    return plan({ intent: "unavailable_or_invalid", lang, sensorRef, reason: `Датчика ${sensorRef} немає.` });
  }
  const named = equipmentReferences(text, context);
  const parsedPeriod = periodOf(text, context);
  if (parsedPeriod?.type === "invalid_date") {
    return plan({
      intent: "unavailable_or_invalid",
      lang,
      reason:
        parsedPeriod.reason ??
        `Дата ${parsedPeriod.label} не є минулим або сьогоднішнім днем; даних за неї немає.`,
    });
  }
  const period: PlanTimeRange | null = parsedPeriod;
  if (
    dayMentions(text, context.now ?? new Date(), context.timeZone ?? "Europe/Kyiv") >= 2 &&
    !COMPARE.test(text) &&
    !DATE_RANGE.test(text)
  ) {
    // #2279 review: two days («today and yesterday», two dates) that are neither a range nor a comparison are not
    // reduced to one of them
    return plan({
      intent: "clarify",
      lang,
      reason: "Уточніть, будь ласка: діапазон «з … по …» чи порівняння двох дат?",
    });
  }
  if (sensorReferenceCount(question) > 1) {
    // #2279 review: two sensors are never answered as one; comparing them needs the analysis path
    return plan({
      intent: COMPARE.test(text) ? "analysis" : "clarify",
      lang,
      needsLlm: COMPARE.test(text),
      reason: COMPARE.test(text)
        ? "Порівняння кількох датчиків потребує аналізу; швидкий режим порівнює періоди одного датчика."
        : "Уточніть, будь ласка, один датчик.",
    });
  }
  if (named.length > 1) {
    // #2279 review: two pieces of equipment are never answered as one; comparing them needs the analysis path
    return plan({
      intent: COMPARE.test(text) ? "analysis" : "clarify",
      lang,
      needsLlm: COMPARE.test(text),
      reason: COMPARE.test(text)
        ? "Порівняння кількох одиниць обладнання потребує аналізу; швидкий режим порівнює лише періоди одного обладнання."
        : "Уточніть, будь ласка, одне обладнання.",
    });
  }
  const equipmentRef = named[0] ?? null;
  // #2279 review: a sensor belongs to its equipment; naming other equipment never carries the old sensor over
  // #2279 review: a question that names its equipment («compare all temperatures of CoolesSlim …») is about the whole
  // equipment; only a follow-up that names neither keeps the conversation's sensor
  // #2279 review: «all sensors» asks for the whole equipment, so the conversation's sensor is not kept either
  const allSensors =
    /(?<![\p{L}])(?:all|every|усі|всі|усіх|всіх|кожн\p{L}*)\s+(?:the\s+)?(?:sensors?|probes?|temperatures?|readings?|channels?|датчик\p{L}*|температур\p{L}*|показ\p{L}*|канал\p{L}*)/iu.test(
      text,
    );
  const inheritedSensor = equipmentRef !== null || allSensors ? null : (context.previous?.sensorRef ?? null);
  if (period?.type === "relative" && period.hours > MAX_PERIOD_HOURS) {
    // #2279 review: the tools read at most 31 days; a longer question is answered as such, not as an error
    return plan({
      intent: "unavailable_or_invalid",
      lang,
      reason: "Асистент показує дані за період до 31 доби. Звузьте, будь ласка, період.",
    });
  }
  const aggregations = aggregationsOf(text);
  const previous = context.previous ?? null;

  if (TEST_SESSION.test(text)) {
    return plan({
      intent: COMPARE.test(text) ? "compare_test_sessions" : "test_summary",
      lang,
      equipmentRef,
      needsLlm: true,
    });
  }
  if (CONCLUSION.test(text) || ANALYSIS.test(text)) {
    return plan({
      intent: CONCLUSION.test(text) ? "conclusion" : "analysis",
      lang,
      sensorRef,
      equipmentRef: equipmentRef ?? previous?.equipmentRef ?? null,
      timeRange: period ?? previous?.timeRange ?? { type: "relative", hours: 24 },
      assumedPeriod: !period && !previous?.timeRange,
      needsLlm: true,
    });
  }

  if (COMPARE.test(text)) {
    // #2279 review: a comparison of a quantity Fast Mode cannot read is that quantity's «not supported»,
    // never a temperature comparison in its place
    const named = metricIntent(text, aggregations, period);
    const unsupportedFollowUp =
      !PRESSURE.test(text) &&
      !TEMPERATURE.test(text) &&
      previous &&
      UNSUPPORTED_COMPARISON.has(previous.intent);
    if ((named && UNSUPPORTED_COMPARISON.has(named)) || unsupportedFollowUp) {
      const compared = named && UNSUPPORTED_COMPARISON.has(named) ? named : (previous as FastPlan).intent;
      // #2279 review: alarms and data quality can be read but not compared in Fast Mode; the comparison is
      // handed on as a comparison, never answered as a single reading of the journal or of one period
      // #2283 review: the compressor's duty is computed for one period only; a comparison is never one period's answer
      if (
        compared === "active_alerts" ||
        compared === "alert_history" ||
        compared === "data_quality" ||
        compared === "compressor_runtime" ||
        // #2283 review: defrost cycles are counted for one period only, never compared through one period's answer
        compared === "defrost_events" ||
        // #2283 (AI-06): energy consumption is computed for one period only
        compared === "energy_statistics"
      ) {
        return plan({
          intent: "analysis",
          lang,
          needsLlm: true,
          equipmentRef: equipmentRef ?? previous?.equipmentRef ?? null,
          reason:
            compared === "compressor_runtime"
              ? "Порівняння робочого часу компресора між періодами швидкий режим не виконує."
              : compared === "defrost_events"
                ? "Порівняння відтайок між періодами швидкий режим не виконує."
                : compared === "energy_statistics"
                  ? "Порівняння споживання енергії між періодами швидкий режим не виконує."
                  : "Порівняння тривог чи якості даних між періодами швидкий режим не виконує.",
        });
      }
      return plan({ intent: compared, lang, equipmentRef: equipmentRef ?? previous?.equipmentRef ?? null });
    }
    if (
      (PRESSURE.test(text) && TEMPERATURE.test(text) && !BOILING.test(text) && !CONDENSING.test(text)) ||
      (ENERGY.test(text) && (PRESSURE.test(text) || TEMPERATURE.test(text)))
    ) {
      // #2279 review: a comparison of two quantities (energy included) is not answered for one of them
      return plan({
        intent: "clarify",
        lang,
        reason: "Уточніть, будь ласка, одну величину для порівняння: температуру чи тиск.",
      });
    }
    const target =
      sensorRef ?? inheritedSensor ?? equipmentRef ?? previous?.equipmentRef ?? context.currentEquipment;
    if (!target) {
      // #2279 review: a comparison of nothing in particular is never run on whichever equipment comes first
      return plan({
        intent: "clarify",
        lang,
        reason: "Уточніть, будь ласка, обладнання або датчик для порівняння.",
      });
    }
    const calendarPeriod = CALENDAR_PERIOD.exec(text);
    if (calendarPeriod) {
      // #2279 review: calendar weeks or months are compared by their boundaries, which Fast Mode does not read yet
      return plan({
        intent: "clarify",
        lang,
        reason: `«${calendarPeriod[0]}» — календарний період; швидкий режим його ще не порівнює. Назвіть обидва періоди датами («з 01.12 по 07.12»).`,
      });
    }
    // #2279 review: «сьогодні з учора» names both periods; otherwise the second is the window just before
    const today = stems("сьогодн", "today").test(text);
    const yesterday = stems("вчора", "учора", "yesterday").test(text);
    // #2279 review: with a range word («from yesterday to today») the two days bound one interval, which is then
    // compared with the window before it; only without one are they two periods («today with yesterday»)
    const rangeOfDays = DATE_RANGE.test(text);
    const both = today && yesterday && !rangeOfDays;
    if (/(?<![\p{N}])\d{1,2}:\d{2}(?![\p{N}])/u.test(withHourOnlyClocks(text))) {
      // #2279 review: clock-bounded comparison periods are asked about, never widened to whole days (hour-only
      // meridiem times such as «8 AM» included)
      return plan({
        intent: "clarify",
        lang,
        reason: "Порівняння з межами за часом доби швидкий режим ще не виконує; уточніть періоди датами.",
      });
    }
    // #2279 review: two named dates are compared exactly («10.12 з 08.12»)
    const dates = explicitDates(text, context.now ?? new Date(), context.timeZone ?? "Europe/Kyiv").map(
      (date) => dayRange(date, context.now ?? new Date(), context.timeZone ?? "Europe/Kyiv"),
    );
    // #2279 review: «from 01.12 to 03.12 with the previous period» is one interval; its end date is not a
    // second period. Two intervals cannot be placed and are asked about.
    const interval =
      rangeOfDays &&
      (dates.length >= 2 ||
        dayMentions(text, context.now ?? new Date(), context.timeZone ?? "Europe/Kyiv") >= 2);
    if (dates.length > 2) {
      return plan({
        intent: "clarify",
        lang,
        reason: interval
          ? "Уточніть, будь ласка: швидкий режим порівнює один інтервал із попереднім таким самим."
          : "Уточніть, будь ласка: швидкий режим порівнює два періоди, а названо більше.",
      });
    }
    // #2279 review: more periods than the two a comparison holds are asked about, also with «today/yesterday»
    if (distinctPeriodMentions(text) - (interval ? 1 : 0) > 2) {
      return plan({
        intent: "clarify",
        lang,
        reason: "Уточніть, будь ласка: швидкий режим порівнює два періоди, а названо більше.",
      });
    }
    const candidate = !interval && dates.length >= 2 ? dates[1] : undefined;
    const second = candidate && candidate.type !== "invalid_date" ? candidate : null;
    if (!both && !second && distinctPeriodMentions(text) - (interval ? 1 : 0) > 1) {
      // #2279 review: «today with last week» names a second period Fast Mode cannot place; never substitute one
      return plan({
        intent: "clarify",
        lang,
        reason:
          "Уточніть, будь ласка, обидва періоди датами («з 01.12 по 07.12») або порівняйте з попереднім таким самим періодом.",
      });
    }
    return plan({
      intent: "compare_periods",
      lang,
      sensorRef: sensorRef ?? inheritedSensor,
      // #2279 review: a newly named sensor is resolved on its own, never inside the previous question's equipment
      equipmentRef:
        equipmentRef ?? (sensorRef ? null : previous?.equipmentRef) ?? context.currentEquipment ?? null,
      timeRange: both
        ? calendarDay(0, context)
        : (period ?? previous?.timeRange ?? { type: "relative", hours: 24 }),
      // #2279 review: a follow-up that names no period keeps the named second period too
      comparisonRange: both
        ? calendarDay(1, context)
        : (second ?? (period ? null : (previous?.comparisonRange ?? null))),
      assumedPeriod: !both && !period && !previous?.timeRange,
      aggregation: aggregations.length ? aggregations : (previous?.aggregation ?? []),
      // #2279 review: a newly named sensor or equipment starts its own scope; the previous quantity is not kept for it
      metric: metricOf(text, sensorRef || equipmentRef ? null : previous),
    });
  }

  if (CHART.test(text)) {
    return plan({
      intent: "chart",
      lang,
      sensorRef: sensorRef ?? inheritedSensor,
      equipmentRef: equipmentRef ?? previous?.equipmentRef ?? null,
      timeRange: period ?? previous?.timeRange ?? { type: "relative", hours: 24 },
      assumedPeriod: !period && !previous?.timeRange,
    });
  }

  // #2279 review: a follow-up that names a quantity but no sensor or equipment keeps the conversation's sensor,
  // equipment and named period («…115-1 вчора» → «А максимальна температура?»)
  const inherit =
    previous !== null &&
    !sensorRef &&
    !equipmentRef &&
    !["clarify", "forbidden", "unavailable_or_invalid"].includes(previous.intent);
  const inheritedPeriod =
    inherit && previous?.timeRange && !previous.assumedPeriod ? previous.timeRange : null;

  // #2279 review: «temperature and pressure» names two quantities; readings show both, statistics ask for one
  const bothQuantities =
    PRESSURE.test(text) && TEMPERATURE.test(text) && !BOILING.test(text) && !CONDENSING.test(text);
  if (
    bothQuantities &&
    (period || aggregations.some((value) => value !== "current") || STATISTICS.test(text)) &&
    !ALERTS.test(text) &&
    !QUALITY.test(text)
  ) {
    return plan({
      intent: "clarify",
      lang,
      reason: "Уточніть, будь ласка, одну величину: температуру чи тиск.",
    });
  }
  if (
    ENERGY.test(text) &&
    (PRESSURE.test(text) || TEMPERATURE.test(text)) &&
    !ALERTS.test(text) &&
    !QUALITY.test(text)
  ) {
    // #2279 review: energy with temperature or pressure («average pressure and energy») is never answered for one of
    // them as if it were the whole question
    return plan({
      intent: "clarify",
      lang,
      reason:
        lang === "uk"
          ? "Уточніть, будь ласка, одну величину: енергію, температуру чи тиск."
          : "Please name one quantity: energy, temperature or pressure.",
    });
  }
  if (
    !period &&
    aggregations.some((value) => value !== "current") &&
    !currentExtreme(text, aggregations, period) &&
    stems("поточн", "зараз", "now", "current", "live", "актуальн", "нині").test(text)
  ) {
    // #2279 review: a calculation «right now» other than one extreme (both extremes, an average, a spread, a count —
    // also in a follow-up of a historical question) is asked about; the current snapshot is never replaced by history
    return plan({
      intent: "clarify",
      lang,
      reason:
        lang === "uk"
          ? "Зараз є одне значення на датчик. Запитайте найвище чи найнижче поточне значення, «поточні температури» — покажу всі, або назвіть період для розрахунку («середня за останню годину»)."
          : "Right now there is one value per sensor. Ask for the highest or the lowest current value, for «current temperatures» to see them all, or name a period for the calculation («average over the last hour»).",
    });
  }
  const intent = metricIntent(text, aggregations, period);
  if (intent === "data_quality" && (ENERGY.test(text) || otherQuantity(text))) {
    // #2279 review: the plan carries only temperature or pressure as a quality filter; the quality of energy alone is
    // asked about, never answered with every quantity's coverage
    return plan({
      intent: "clarify",
      lang,
      reason:
        lang === "uk"
          ? "Якість даних окремо за цією величиною швидкий режим ще не показує. Запитайте про температуру, тиск або про всі величини."
          : "Fast Mode cannot show the data quality of this quantity alone yet. Ask about temperature, pressure or all quantities.",
    });
  }
  if ((intent === "active_alerts" || intent === "alert_history") && alertStateCount(text) > 1) {
    // #2279 review: the journal tool reads one state at a time; several states are asked about, never reduced to one
    return plan({
      intent: "clarify",
      lang,
      reason: lang === "uk" ? "Уточніть, будь ласка, один стан тривог." : "Please name one alarm state.",
    });
  }
  if (
    (intent === "active_alerts" || intent === "alert_history") &&
    ((PRESSURE.test(text) && TEMPERATURE.test(text)) || ENERGY.test(text) || otherQuantity(text))
  ) {
    // #2279 review: the journal cannot be filtered by quantity; a question about several quantities, or about one
    // the plan cannot carry (energy, power), is never answered with the whole journal (temperature or pressure alone
    // reaches the executor's scope guard through `metric`)
    return plan({
      intent: "clarify",
      lang,
      reason:
        lang === "uk"
          ? "Журнал тривог поки не розрізняє величини. Запитайте про всі тривоги без уточнення величини."
          : "The alarm journal cannot be filtered by quantity yet. Ask about all alarms without naming a quantity.",
    });
  }
  if (intent) {
    const statistic = STATISTIC_INTENTS.has(intent);
    const alerts = intent === "active_alerts" || intent === "alert_history";
    // #2279 review: a sensor named in an alarm question is kept, so the scope guard can see it
    // #2279 review: an alarm follow-up keeps the conversation's sensor and equipment («And active alarms?» after
    // «alarm history of CoolesSlim»), so the scope guard still sees them; only the page does not narrow it silently
    const sensor = sensorRef ?? (inherit && !allSensors ? (previous?.sensorRef ?? null) : null);
    const equipment = alerts
      ? (equipmentRef ?? (inherit ? (previous?.equipmentRef ?? null) : null))
      : (equipmentRef ?? (inherit ? previous?.equipmentRef : null) ?? context.currentEquipment ?? null);
    const statisticPeriod = period ?? inheritedPeriod;
    const alarmFollowUp =
      alerts &&
      inherit &&
      previous !== null &&
      (previous.intent === "active_alerts" || previous.intent === "alert_history");
    if (
      inherit &&
      previous?.intent === "data_quality" &&
      (intent === "temperature_statistics" || intent === "pressure_statistics") &&
      !aggregations.length
    ) {
      // #2279 review: «And pressure today?» after a data-quality question stays a data-quality report
      return plan({
        ...previous,
        sensorRef: sensor,
        lang,
        metric: intent === "pressure_statistics" ? "pressure" : "temperature",
        timeRange: period ?? previous.timeRange,
        assumedPeriod: period ? false : previous.assumedPeriod,
        reason: null,
      });
    }
    if (
      inherit &&
      previous?.intent === "compare_periods" &&
      (intent === "temperature_statistics" || intent === "pressure_statistics")
    ) {
      // #2279 review: «And maximum pressure?» after a comparison stays a comparison of the same periods
      return plan({
        ...previous,
        sensorRef: sensor,
        lang,
        metric: intent === "pressure_statistics" ? "pressure" : "temperature",
        timeRange: period ?? previous.timeRange,
        comparisonRange: period ? null : previous.comparisonRange,
        assumedPeriod: period ? false : previous.assumedPeriod,
        aggregation: aggregations.length ? aggregations : previous.aggregation,
        reason: null,
      });
    }
    if (statistic && intent !== "alert_history" && !sensor && !equipment) {
      return plan({
        intent: "clarify",
        lang,
        reason: "Уточніть, будь ласка, обладнання або датчик, для якого показати значення.",
      });
    }
    return plan({
      intent,
      lang,
      sensorRef: sensor,
      equipmentRef: equipment,
      // a history follow-up that names no state keeps the previous one («And alarm history?» after «resolved …»)
      alertState: alerts
        ? (alertStateOf(text) ??
          (alarmFollowUp && intent === "alert_history" && previous?.intent === "alert_history"
            ? (previous?.alertState ?? null)
            : null))
        : null,
      // #2279 review: an alarm follow-up keeps the filters it does not replace (severity, quantity, and the period of
      // a history question), so the scope guard never broadens the journal
      alertSeverity: alerts
        ? (alertSeverityOf(text) ?? (alarmFollowUp ? (previous?.alertSeverity ?? null) : null))
        : null,
      timeRange: alerts
        ? (period ??
          (alarmFollowUp && intent === "alert_history" && previous?.intent === "alert_history"
            ? (previous?.timeRange ?? null)
            : null))
        : statistic
          ? (statisticPeriod ?? { type: "relative", hours: 24 })
          : period,
      assumedPeriod: !alerts && statistic && !statisticPeriod,
      // #2279 review: a statistics follow-up that names a quantity but no calculation («And temperature today?» after
      // «maximum temperature … yesterday») keeps the previous calculation
      aggregation: aggregations.length
        ? aggregations
        : statistic
          ? inherit &&
            previous &&
            (previous.intent === "temperature_statistics" || previous.intent === "pressure_statistics") &&
            previous.aggregation.length
            ? previous.aggregation
            : ["minimum", "maximum", "average"]
          : ["current"],
      metric:
        intent === "pressure_statistics"
          ? "pressure"
          : intent === "temperature_statistics"
            ? "temperature"
            : intent === "data_quality" || alerts
              ? // #2279 review: quality of both quantities is not narrowed to one; an alarm question keeps the
                // quantity it names so the scope guard can see it (two named quantities are handled above)
                PRESSURE.test(text) && TEMPERATURE.test(text)
                ? null
                : PRESSURE.test(text)
                  ? "pressure"
                  : TEMPERATURE.test(text)
                    ? "temperature"
                    : // #2279 review: a quality or alarm follow-up that names no quantity keeps the previous one
                      (inherit && intent === "data_quality" && previous?.intent === "data_quality") ||
                        alarmFollowUp
                      ? (previous?.metric ?? null)
                      : null
              : null,
    });
  }

  // a reading: a sensor, or «температура/тиск/показ…» of the equipment
  if (sensorRef || TEMPERATURE.test(text) || PRESSURE.test(text) || READING_WORDS.test(text)) {
    // #2279 review: «And readings over the last hour?» keeps the conversation's sensor when it names no other
    const sensorTarget = sensorRef ?? (inherit && !allSensors ? (previous?.sensorRef ?? null) : null);
    const equipment =
      equipmentRef ?? (inherit ? previous?.equipmentRef : null) ?? context.currentEquipment ?? null;
    if (!sensorTarget && !equipment) {
      return plan({
        intent: "clarify",
        lang,
        reason: "Уточніть, будь ласка, датчик (наприклад 115-1) або обладнання.",
      });
    }
    // #2279 review: a follow-up that names no quantity keeps the conversation's («pressure … yesterday» →
    // «And readings over the last hour?» is still pressure)
    const metric = bothQuantities
      ? null
      : PRESSURE.test(text)
        ? "pressure"
        : // #2279 review: «warmest», «coldest» are about temperature
          TEMPERATURE.test(text) ||
            /(?<![\p{L}])(?:warmest|coldest|hottest|найтепл\p{L}*|найхолодн\p{L}*)/iu.test(text)
          ? "temperature"
          : inherit
            ? (previous?.metric ?? (previous?.intent === "pressure_statistics" ? "pressure" : null))
            : null;
    // #2279 review: «maximum of sensor 115-1 over the last hour» asks for history, not for the current value;
    // the sensor's own quantity decides the tool when the question names none (see answerFastQuery)
    // #2279 review: a period or aggregation asks for history, for a sensor or for the whole equipment
    // #2279 review: «And pressure?» after a question about yesterday stays about yesterday, unless it asks for now
    const asksNow = stems("поточн", "зараз", "now", "current", "live", "актуальн").test(text);
    const historyFollowUp =
      inherit &&
      (previous?.intent === "temperature_statistics" ||
        previous?.intent === "pressure_statistics" ||
        previous?.intent === "compare_periods" ||
        previous?.intent === "data_quality") &&
      !asksNow;
    if (historyFollowUp && bothQuantities) {
      // #2279 review: «And temperature and pressure?» after a history question asks for one quantity
      return plan({
        intent: "clarify",
        lang,
        reason: "Уточніть, будь ласка, одну величину: температуру чи тиск.",
      });
    }
    if (historyFollowUp && previous?.intent === "data_quality" && aggregations.length) {
      // #2279 review: «And average?» after a data-quality question asks for a statistic of the same quantity and period
      const family = metric ?? previous.metric;
      if (!family) {
        return plan({
          intent: "clarify",
          lang,
          reason:
            lang === "uk"
              ? "Уточніть, будь ласка, величину: температуру чи тиск."
              : "Please name the quantity: temperature or pressure.",
        });
      }
      return plan({
        ...previous,
        sensorRef: sensorTarget,
        intent: family === "pressure" ? "pressure_statistics" : "temperature_statistics",
        lang,
        metric: family,
        aggregation: aggregations,
        timeRange: period ?? previous.timeRange,
        assumedPeriod: period ? false : previous.assumedPeriod,
        reason: null,
      });
    }
    if (historyFollowUp && previous?.intent === "data_quality") {
      // #2279 review: «And pressure?» after a data-quality question is the quality of pressure for the same period
      return plan({
        ...previous,
        sensorRef: sensorTarget,
        lang,
        metric: metric ?? previous.metric,
        timeRange: period ?? previous.timeRange,
        assumedPeriod: period ? false : previous.assumedPeriod,
        reason: null,
      });
    }
    if (historyFollowUp && previous?.intent === "compare_periods") {
      // #2279 review: «And pressure?» after a comparison compares the new quantity over the same two periods; a
      // follow-up that also names a period or aggregation applies them (a new period derives the window before it)
      return plan({
        ...previous,
        sensorRef: sensorTarget,
        lang,
        metric: metric ?? previous.metric,
        timeRange: period ?? previous.timeRange,
        comparisonRange: period ? null : previous.comparisonRange,
        assumedPeriod: period ? false : previous.assumedPeriod,
        aggregation: aggregations.length ? aggregations : previous.aggregation,
        reason: null,
      });
    }
    if (
      (sensorTarget || equipment) &&
      !currentExtreme(text, aggregations, period) &&
      (period ||
        aggregations.some((value) => value !== "current") ||
        STATISTICS.test(text) ||
        historyFollowUp)
    ) {
      const carried = historyFollowUp ? (previous?.timeRange ?? null) : null;
      return plan({
        intent: metric === "pressure" ? "pressure_statistics" : "temperature_statistics",
        lang,
        sensorRef: sensorTarget,
        equipmentRef: equipment,
        // #2279 review: a follow-up that only changes the aggregation keeps the conversation's named period
        timeRange: period ?? inheritedPeriod ?? carried ?? { type: "relative", hours: 24 },
        assumedPeriod: !period && !inheritedPeriod && !(carried && !previous?.assumedPeriod),
        aggregation: aggregations.length
          ? aggregations
          : historyFollowUp && previous?.aggregation.length
            ? previous.aggregation
            : ["minimum", "maximum", "average"],
        metric,
      });
    }
    const extreme = currentExtreme(text, aggregations, period);
    return plan({
      intent: sensorTarget ? "current_reading" : "current_readings",
      lang,
      sensorRef: sensorTarget,
      equipmentRef: equipment,
      // the current readings ranked by the extreme the question names («warmest right now»)
      aggregation: extreme ? [extreme] : ["current"],
      metric,
    });
  }

  // a short follow-up: a new period or aggregation of the previous question
  if (previous && (period || aggregations.length)) {
    // #2279 review: «and the maximum over the last hour?» after a current reading asks for history
    const fromReading = previous.intent === "current_reading" || previous.intent === "current_readings";
    // #2279 review: an unnamed quantity stays unnamed, so the sensor's own decides (a pressure sensor → pressure)
    const metric = previous.metric;
    // #2279 review: equipment named in the follow-up replaces the previous one, and its sensor is not inherited
    // #2279 review: «And average?» after a data-quality question asks for a statistic of the same quantity, never the
    // quality report again
    const qualityToStatistic = previous.intent === "data_quality" && aggregations.length > 0;
    if (qualityToStatistic && !metric) {
      return plan({
        intent: "clarify",
        lang,
        reason:
          lang === "uk"
            ? "Уточніть, будь ласка, величину: температуру чи тиск."
            : "Please name the quantity: temperature or pressure.",
      });
    }
    return plan({
      ...previous,
      equipmentRef: equipmentRef ?? previous.equipmentRef,
      // #2279 review: a follow-up that names equipment («… of all CoolesSlim sensors») is equipment-wide; only one that
      // names neither keeps the previous sensor
      sensorRef: sensorRef ?? (equipmentRef !== null || allSensors ? null : previous.sensorRef),
      intent:
        fromReading || qualityToStatistic
          ? metric === "pressure"
            ? "pressure_statistics"
            : "temperature_statistics"
          : previous.intent,
      lang,
      timeRange: period ?? previous.timeRange ?? { type: "relative", hours: 24 },
      // #2279 review: a new period replaces the comparison too; its previous window is derived again
      comparisonRange: period ? null : previous.comparisonRange,
      assumedPeriod: period ? false : fromReading ? true : previous.assumedPeriod,
      aggregation: aggregations.length
        ? aggregations
        : fromReading
          ? ["minimum", "maximum", "average"]
          : previous.aggregation,
      metric,
      reason: null,
    });
  }

  return plan({
    intent: "clarify",
    lang,
    reason: "Уточніть, будь ласка, що саме показати: датчик, величину та період.",
  });
}
