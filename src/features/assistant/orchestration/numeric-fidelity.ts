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
const NUMBER = /(?<![\p{L}\p{N}_])([-−+]?)(\d+(?:[.,]\d+)?)(?![\p{N}])/gu;

export function numberTokens(text: string): string[] {
  const tokens: string[] = [];
  for (const match of text.normalize("NFKC").matchAll(NUMBER)) {
    const sign = match[1] === "-" || match[1] === "−" ? "-" : "";
    const digits = match[2].replace(",", ".");
    // «-0» and «-0.0» are the same as «0»: Fast Mode never prints a negative zero
    tokens.push(/^0(?:\.0+)?$/u.test(digits) ? digits : sign + digits);
  }
  return tokens;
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

// any decimal digit outside 0–9 (Arabic-Indic, Devanagari, full-width after NFKC is already ASCII)
const OTHER_DIGITS = /(?![0-9])\p{Nd}/u;
const MARKUP = /<\/?[a-z][^>]*>|```|\]\(|https?:\/\/|www\./iu;
// eslint-disable-next-line no-control-regex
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
  const spelled = SPELLED_NUMBER.exec(text);
  if (spelled) return { ok: false, reason: "spelled_number", detail: spelled[0] };
  const unsafe = refusalReason(text);
  if (unsafe) return { ok: false, reason: "unsafe_output", detail: unsafe };
  const allowed = new Set(sources.flatMap(numberTokens));
  for (const token of numberTokens(text)) {
    if (!allowed.has(token)) return { ok: false, reason: "numeric_mismatch", detail: token };
  }
  return { ok: true, text };
}
