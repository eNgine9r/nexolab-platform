import { refusalReason } from "../fast-mode/parse-query";

/**
 * #2282 (AI-05): the runtime check of a phrased explanation (ADR 0012, threat model T3/T4). A model may only phrase
 * the facts Fast Mode fetched; every number it writes must be copied exactly — with its sign — from those facts or from
 * the question. Numbers in words, other digit systems, markup, links, commands and injected instructions are refused.
 * A refused explanation is never shown; the operator gets the facts alone.
 */

export const MAX_EXPLANATION_LENGTH = 1200;
const MAX_EXPLANATION_LINES = 12;

export type ExplanationCheck =
  | { ok: true; text: string }
  | {
      ok: false;
      reason: "invalid_output" | "numeric_mismatch" | "spelled_number" | "unsafe_output";
      detail: string;
    };

/**
 * Numbers as written: an optional sign (a minus or plus that does not join two words or digits, as in «115-1») and the
 * digits with an optional decimal point or comma. «−0,6» and «-0.6» are the same token; «0.6» is not.
 */
const NUMBER =
  /(?<![\p{L}\p{N}_])([-−+]?)(\d+(?:[.,]\d+)?)(?![\p{N}])(?:\s?(°\s?[CFcf]|K(?![\p{L}])|[Bb]ar(?![\p{L}])|бар(?![\p{L}])|kPa|кПа|MPa|МПа|Pa(?![\p{L}])|psi|%|kWh|кВт\s?·?\s?год|Wh|kW(?![\p{L}])|кВт(?![\p{L}])|W(?![\p{L}])|Вт(?![\p{L}])|degrees?(?![\p{L}])|градус\p{L}*))?/gu;

export type NumberWithUnit = { token: string; unit: string | null };

/** Every number with the measurement unit written right after it («7.3 °C» → 7.3 and °C), or null. */
export function numbersWithUnits(text: string): NumberWithUnit[] {
  const result: NumberWithUnit[] = [];
  for (const match of text.normalize("NFKC").matchAll(NUMBER)) {
    const sign = match[1] === "-" || match[1] === "−" ? "-" : "";
    const digits = match[2].replace(",", ".");
    // «-0» and «-0.0» are the same as «0»: Fast Mode never prints a negative zero
    const token = /^0(?:\.0+)?$/u.test(digits) ? digits : sign + digits;
    const unit = match[3]
      ? match[3].replace(/\s+/gu, "").replace(/^°([cf])$/u, (_, scale: string) => `°${scale.toUpperCase()}`)
      : null;
    result.push({ token, unit: unit && /^bar$/iu.test(unit) ? "bar" : unit });
  }
  return result;
}

export function numberTokens(text: string): string[] {
  return numbersWithUnits(text).map((item) => item.token);
}

const SPELLED_NUMBER = new RegExp(
  String.raw`(?<![\p{L}])(?:${[
    "zero",
    "one",
    "two",
    "three",
    "four",
    "five",
    "six",
    "seven",
    "eight",
    "nine",
    "ten",
    "eleven",
    "twelve",
    "\\p{L}+teen",
    "twenty",
    "thirty",
    "forty",
    "fifty",
    "sixty",
    "seventy",
    "eighty",
    "ninety",
    "hundred\\p{L}*",
    "thousand\\p{L}*",
    "million\\p{L}*",
    "half",
    "halves",
    "quarter\\p{L}*",
    "twice",
    "double",
    "triple",
    "dozen\\p{L}*",
    "нул\\p{L}*",
    "один",
    "одна",
    "одне",
    "одн(?:ого|ому|ій|ім|им|ієї|ією|у)",
    "два",
    "дві",
    "двох",
    "двом",
    "двома",
    "три",
    "трьох",
    "трьом",
    "чотир\\p{L}*",
    "п['ʼ’]?ят\\p{L}*",
    "шіст\\p{L}*",
    "шест\\p{L}*",
    "сім",
    "сем\\p{L}*",
    "вісім",
    "восьм\\p{L}*",
    "дев['ʼ’]?ят\\p{L}*",
    "десят\\p{L}*",
    "\\p{L}+надцят\\p{L}*",
    "двадцят\\p{L}*",
    "тридцят\\p{L}*",
    "сорок\\p{L}*",
    "сто",
    "сотн\\p{L}*",
    "тисяч\\p{L}*",
    "мільйон\\p{L}*",
    "половин\\p{L}*",
    "пів",
    "чверт\\p{L}*",
    "двічі",
    "тричі",
    "вдвічі",
    "удвічі",
    "втричі",
    "утричі",
  ].join("|")})(?![\p{L}])`,
  "iu",
);

// a number another notation scales or hides: «7.3e2», «7.3·10^2», «8.6k», «0x1F», a leading decimal «-.6», a detached
// sign «- 0.6», a sign in words «minus 7.3», «мінус 7.3» — never an exact copy of a fact
const SCALED_NUMBER =
  /\d[eE][+-]?\d|\d\s*[×x*·]\s*10(?:\s*\^|\p{No})|\d\s*\^\s*\d|\d[kKкК](?![\p{L}])|0[xX][0-9a-fA-F]|(?<![\p{N}])[.,]\d|(?<![\p{L}\p{N}])[-−+]\s+\d|(?<![\p{L}])(?:minus|negative|plus|positive|мінус|плюс|від['ʼ’]?ємн\p{L}*|додатн\p{L}*)\s+\d/iu;

/**
 * Advice to operate the equipment anywhere in a sentence: an unambiguous control phrase («disable the compressor»,
 * «вимкніть»), or a control verb after a recommending phrase («you should lower…», «варто змінити…»). Describing
 * what happened («the compressor started») is not advice.
 */
const CONTROL_ADVICE = [
  /(?<![\p{L}])(?:disable|enable|turn\s+(?:on|off)|switch\s+(?:on|off)|shut\s+(?:down|off)|restart|reset|adjust|recalibrate|override|bypass)(?![\p{L}])/iu,
  /(?<![\p{L}])(?:should|must|need(?:s)?\s+to|recommend\p{L}*|consider|try(?:\s+to)?|advis\p{L}*|you\s+(?:can|could|may)|it\s+is\s+(?:best|better)\s+to|please)(?:\s+\p{L}+){0,3}?\s+(?:change|set|lower|raise|increase|decrease|reduce|open|close|start|stop|defrost|switch|turn|run|clean|replace|move)(?![\p{L}])/iu,
  /(?<![\p{L}])(?:вимкн|увімкн|вмикн|запуст|зупин|змін|встанов|відрегул|налашт|збільш|зменш|підвищ|зниз|пониз|перезапуст|скин|відкри|закри|відтай|розморо|перемкн)\p{L}*(?:іть|йте|ть)(?![\p{L}])/iu,
  /(?<![\p{L}])(?:варто|слід|треба|потрібно|необхідно|рекоменд\p{L}*|ради\p{L}*|можна|спробуй\p{L}*|доцільно|бажано)(?:\s+\p{L}+){0,3}?\s+(?:вимкн|увімкн|вмикн|запуст|зупин|змін|встанов|відрегул|налашт|збільш|зменш|підвищ|зниз|пониз|перезапуст|скин|відкри|закри|відтай|розморо|перемкн|почист|замін|перемісти)\p{L}*/iu,
];

// any decimal digit outside 0–9 (Arabic-Indic, Devanagari, full-width after NFKC is already ASCII)
const OTHER_DIGITS = /(?![0-9])\p{Nd}/u;
const MARKUP = /<\/?[a-z][^>]*>|```|\]\(|https?:\/\/|www\./iu;
const CONTROL_CHARACTERS = /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/u;

/** Checks one explanation against the facts it was phrased from (and the question it answers). */
export function checkExplanation(output: unknown, sources: readonly string[]): ExplanationCheck {
  if (typeof output !== "string") return { ok: false, reason: "invalid_output", detail: "not text" };
  const text = output.normalize("NFKC").trim();
  if (!text) return { ok: false, reason: "invalid_output", detail: "empty" };
  if (text.length > MAX_EXPLANATION_LENGTH)
    return { ok: false, reason: "invalid_output", detail: "too long" };
  if (text.split("\n").length > MAX_EXPLANATION_LINES) {
    return { ok: false, reason: "invalid_output", detail: "too many lines" };
  }
  if (CONTROL_CHARACTERS.test(text))
    return { ok: false, reason: "invalid_output", detail: "control characters" };
  if (MARKUP.test(text)) return { ok: false, reason: "invalid_output", detail: "markup or link" };
  if (OTHER_DIGITS.test(text)) return { ok: false, reason: "invalid_output", detail: "digits outside 0–9" };
  if (SCALED_NUMBER.test(text))
    return { ok: false, reason: "invalid_output", detail: "scaled number notation" };
  const spelled = SPELLED_NUMBER.exec(text);
  if (spelled) return { ok: false, reason: "spelled_number", detail: spelled[0] };
  const advice = CONTROL_ADVICE.map((pattern) => pattern.exec(text)).find(Boolean);
  if (advice) return { ok: false, reason: "unsafe_output", detail: advice[0] };
  const unsafe = refusalReason(text);
  if (unsafe) return { ok: false, reason: "unsafe_output", detail: unsafe };
  // a number must be in the facts; a number written with a unit must be in the facts with that same unit, so «7.3 °F»
  // or «7.3 bar» never passes for «7.3 °C»
  const sourceNumbers = sources.flatMap(numbersWithUnits);
  const allowed = new Set(sourceNumbers.map((item) => item.token));
  const allowedWithUnit = new Set(
    sourceNumbers.filter((item) => item.unit).map((item) => `${item.token} ${item.unit}`),
  );
  for (const { token, unit } of numbersWithUnits(text)) {
    if (!allowed.has(token)) return { ok: false, reason: "numeric_mismatch", detail: token };
    if (unit && !allowedWithUnit.has(`${token} ${unit}`)) {
      return { ok: false, reason: "numeric_mismatch", detail: `${token} ${unit}` };
    }
  }
  return { ok: true, text };
}
