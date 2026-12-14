import { predicateText, type ValuePredicate } from "./value-predicate";

/**
 * #2440 (AI-06): the answer to a measurement count. It states the applied condition, the denominator (valid readings
 * counted once per millisecond), the matching count and share per sensor and overall, what was excluded and why, and
 * the sensors outside the count. Nothing is estimated: no duration, no number of episodes, no rounded comparison.
 */

export type SampleCountItem = {
  compactLabel: string;
  unit: string | null;
  counts?: {
    records: number;
    valid: number;
    invalidRecords: number;
    duplicateRecords: number;
    matches: number | null;
    otherUnitRecords?: number;
  };
  provenance?: { coveragePercent?: number | null; boundToEquipmentSince?: string | null };
};

export type SampleCountResult = {
  status: "available" | "unavailable";
  reason?: string;
  items: SampleCountItem[];
  joinedAfterPeriod?: string[];
  notReadOnThisServer?: string[];
};

function percent(part: number, whole: number): string {
  if (!whole) return "—";
  const fixed = ((part / whole) * 100).toFixed(1);
  return `${fixed === "-0.0" ? "0.0" : fixed}%`;
}

function plural(count: number, one: string, few: string, many: string): string {
  const lastTwo = count % 100;
  const last = count % 10;
  if (last === 1 && lastTwo !== 11) return one;
  if (last >= 2 && last <= 4 && (lastTwo < 12 || lastTwo > 14)) return few;
  return many;
}

function countedItems(result: SampleCountResult) {
  return result.items.filter(
    (item): item is SampleCountItem & { counts: NonNullable<SampleCountItem["counts"]> } =>
      item.counts !== undefined,
  );
}

export function sampleCountText(
  result: SampleCountResult,
  predicate: ValuePredicate | null,
  header: string,
  lang: "uk" | "en",
): { mode: "answer" | "unavailable"; text: string } {
  const lines = [header];
  if (predicate) lines.push(`${lang === "uk" ? "Умова" : "Condition"}: ${predicateText(predicate, lang)}`);
  const counted = countedItems(result);
  // only readings in °C are counted together; another unit is named, never added in
  // the counts hold the °C readings only (rows in another unit are counted apart); a series with no °C reading at all
  // is named outside the total
  // #2447 review: a series is in another unit when it has no °C reading and its rows were counted apart, whatever the
  // label of the item (a count is labelled with the unit it counted)
  const inOtherUnit = (item: (typeof counted)[number]) =>
    item.counts.valid === 0 && ((item.counts.otherUnitRecords ?? 0) > 0 || item.unit !== "degC");
  const comparable = counted.filter((item) => !inOtherUnit(item));
  const otherUnit = counted.filter(inOtherUnit);
  const valid = comparable.reduce((sum, item) => sum + item.counts.valid, 0);
  if (result.status !== "available" || !valid) {
    const why =
      result.reason === "too many readings in the period for one answer; choose a shorter period"
        ? lang === "uk"
          ? "За цей період забагато замірів для однієї відповіді (понад 125 000). Оберіть коротший період або один датчик. Частковий підсумок не наводиться."
          : "There are too many readings in this period for one answer (over 125,000). Choose a shorter period or one sensor. No partial total is given."
        : lang === "uk"
          ? "За період немає збережених дійсних замірів температури. Кількість не вигадується."
          : "There are no stored valid temperature readings in the period. No count is made up.";
    lines.push(why);
    return { mode: "unavailable", text: lines.join("\n") };
  }
  const matches = predicate ? comparable.reduce((sum, item) => sum + (item.counts.matches ?? 0), 0) : null;
  const sensors = comparable.length;
  if (lang === "uk") {
    const total = `Усього: ${valid} ${plural(valid, "дійсний замір", "дійсні заміри", "дійсних замірів")} (${sensors} ${plural(sensors, "датчик", "датчики", "датчиків")})`;
    lines.push(matches === null ? total : `${total}; за умовою: ${matches} (${percent(matches, valid)})`);
  } else {
    const total = `Total: ${valid} valid ${valid === 1 ? "reading" : "readings"} (${sensors} ${sensors === 1 ? "sensor" : "sensors"})`;
    lines.push(matches === null ? total : `${total}; matching: ${matches} (${percent(matches, valid)})`);
  }
  for (const item of comparable) {
    const coverage = item.provenance?.coveragePercent;
    const coverageText =
      coverage === null || coverage === undefined
        ? ""
        : lang === "uk"
          ? `; покриття ${coverage}%`
          : `; coverage ${coverage}%`;
    const matchText =
      item.counts.matches === null
        ? ""
        : lang === "uk"
          ? `, за умовою ${item.counts.matches} (${percent(item.counts.matches, item.counts.valid)})`
          : `, matching ${item.counts.matches} (${percent(item.counts.matches, item.counts.valid)})`;
    const since = item.provenance?.boundToEquipmentSince
      ? lang === "uk"
        ? "; з моменту прив’язки до вітрини"
        : "; since it was bound to this cabinet"
      : "";
    lines.push(`${item.compactLabel}: ${item.counts.valid}${matchText}${coverageText}${since}`);
  }
  const invalid = comparable.reduce((sum, item) => sum + item.counts.invalidRecords, 0);
  const duplicates = comparable.reduce((sum, item) => sum + item.counts.duplicateRecords, 0);
  const otherUnits = counted.reduce((sum, item) => sum + (item.counts.otherUnitRecords ?? 0), 0);
  if (invalid || duplicates || otherUnits) {
    const parts =
      lang === "uk"
        ? [
            invalid ? `недійсних записів ${invalid} (не враховано)` : "",
            duplicates ? `повторів тієї ж мітки часу ${duplicates} (кожна мітка рахується один раз)` : "",
            otherUnits ? `записів в іншій одиниці ${otherUnits} (не порівнювались з умовою в °C)` : "",
          ]
        : [
            invalid ? `${invalid} invalid records (excluded)` : "",
            duplicates ? `${duplicates} repeated timestamps (each counted once)` : "",
            otherUnits ? `${otherUnits} records in another unit (not compared in °C)` : "",
          ];
    lines.push(`${lang === "uk" ? "Відкинуто" : "Excluded"}: ${parts.filter(Boolean).join("; ")}`);
  }
  const outside = [
    ...otherUnit.map((item) =>
      lang === "uk" ? `${item.compactLabel} (інша одиниця)` : `${item.compactLabel} (another unit)`,
    ),
    ...(result.joinedAfterPeriod ?? []).map((label) =>
      lang === "uk" ? `${label} (прив’язаний після періоду)` : `${label} (bound after the period)`,
    ),
    ...(result.notReadOnThisServer ?? []).map((label) =>
      lang === "uk" ? `${label} (не читається на цьому сервері)` : `${label} (not readable on this server)`,
    ),
  ];
  if (outside.length)
    lines.push(`${lang === "uk" ? "Не входять у підсумок" : "Not in the total"}: ${outside.join(", ")}`);
  lines.push(
    lang === "uk"
      ? "Пораховано збережені заміри кожного датчика (сирі покази), кожна мітка часу один раз. Тривалість і кількість епізодів не оцінюються."
      : "Stored readings of each sensor were counted (raw readings), each timestamp once. Duration and the number of episodes are not estimated.",
  );
  return { mode: "answer", text: lines.join("\n") };
}
