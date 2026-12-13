import { duration, formatNumber, unitText, type FastAnswer } from "../fast-mode/fast-answer";

/**
 * #2283 (AI-06): an engineering conclusion without a model. Each finding follows the brief's structure
 * (observation → data → possible causes → confidence → what to check → recommended actions) and is built only from the
 * measurements the analysis already read: data quality (coverage, gaps, invalid readings) and the statistics of the
 * period. Every number is one of those measurements, or a difference of two of them. The assistant has no configured
 * limits of the equipment (setpoints, alarm limits), so it never says that a temperature is too high or too low; it says
 * that it cannot judge the regime. Possible causes are named as hypotheses with their confidence, and the recommended
 * actions are checks only: nothing is ever written to a controller.
 */

/** Coverage below this, or any gap, makes the data incomplete. */
export const COMPLETE_COVERAGE_PERCENT = 95;
/** At most this many sensors are listed in one finding; the rest are counted. */
const LISTED = 6;

type Lang = "uk" | "en";

type Item = {
  channelId?: string;
  compactLabel: string;
  metric?: string;
  unit: string | null;
  average: number | null;
  validCount: number;
  invalidCount: number;
  provenance?: {
    recordCount?: number;
    coveragePercent?: number | null;
    gapCount?: number;
    gapTotalSeconds?: number;
    /** Set when the sensor was bound to the equipment inside the period: its figures start there. */
    boundToEquipmentSince?: string | null;
  };
};

export type RuleFinding = {
  observation: string;
  data: string;
  causes: string;
  confidence: string;
  check: string;
  actions: string;
};

function itemsOf(evidence: FastAnswer["evidence"], tool: string): Item[] {
  const seen = new Set<string>();
  const items: Item[] = [];
  for (const entry of evidence) {
    if (entry.tool !== tool) continue;
    const list = (entry.result as { items?: unknown } | null)?.items;
    if (!Array.isArray(list)) continue;
    for (const raw of list as Item[]) {
      if (!raw || typeof raw.compactLabel !== "string") continue;
      const key = `${raw.channelId ?? raw.compactLabel}|${raw.metric ?? ""}`;
      if (seen.has(key)) continue;
      seen.add(key);
      items.push(raw);
    }
  }
  return items;
}

function listed(lines: string[], lang: Lang): string {
  const shown = lines.slice(0, LISTED);
  const rest = lines.length - shown.length;
  if (rest > 0) shown.push(lang === "uk" ? `та ще ${rest}` : `and ${rest} more`);
  return shown.join("; ");
}

function moment(iso: string, timeZone: string): string {
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime())) return "—";
  return new Intl.DateTimeFormat("uk-UA", {
    timeZone,
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(date);
}

function isTemperature(item: Item): boolean {
  const metric = item.metric ?? "temperature";
  return metric === "temperature" || metric.startsWith("temperature.");
}

/** The findings of the rules, in order: missing data first, then invalid readings, then the spread of temperatures. */
export function ruleFindings(
  evidence: FastAnswer["evidence"],
  lang: Lang,
  timeZone = "Europe/Kyiv",
): RuleFinding[] {
  const uk = lang === "uk";
  const quality = itemsOf(evidence, "get_data_quality");
  const findings: RuleFinding[] = [];

  const silent = quality.filter((item) => item.validCount === 0);
  if (silent.length) {
    findings.push({
      observation: uk
        ? "Частина датчиків не має жодного достовірного показу за період."
        : "Some sensors have no valid reading in the period.",
      data: listed(
        silent.map((item) =>
          uk
            ? `${item.compactLabel}: записів ${item.provenance?.recordCount ?? 0}, достовірних 0`
            : `${item.compactLabel}: records ${item.provenance?.recordCount ?? 0}, valid 0`,
        ),
        lang,
      ),
      causes: uk
        ? "датчик від’єднано або несправний; канал прив’язано до вітрини пізніше; немає зв’язку з контролером."
        : "the sensor is disconnected or faulty; the channel was bound later; no communication with the controller.",
      confidence: uk
        ? "відсутність показів виміряна; причину асистент не встановлює."
        : "the missing readings are measured; the assistant does not establish the cause.",
      check: uk
        ? "прив’язку датчика на схемі вітрини, його підключення і стан у реєстрі обладнання."
        : "the sensor's binding on the cabinet scheme, its wiring and its state in the equipment registry.",
      actions: uk
        ? "перевірити датчик і його лінію; до того значення цього датчика не враховуються."
        : "check the sensor and its line; until then its values are not counted.",
    });
  }

  // #2426 review: a sensor bound inside the period has figures from its binding only; that is said, never «complete»
  const boundLater = quality.filter((item) => item.validCount > 0 && item.provenance?.boundToEquipmentSince);
  if (boundLater.length) {
    findings.push({
      observation: uk
        ? "Частину датчиків прив’язано до вітрини всередині періоду."
        : "Some sensors were bound to the equipment inside the period.",
      data: listed(
        boundLater.map((item) =>
          uk
            ? `${item.compactLabel}: дані з ${moment(item.provenance?.boundToEquipmentSince as string, timeZone)}`
            : `${item.compactLabel}: data since ${moment(item.provenance?.boundToEquipmentSince as string, timeZone)}`,
        ),
        lang,
      ),
      causes: uk
        ? "датчик додано, замінено або переприв’язано в цьому періоді."
        : "the sensor was added, replaced or re-bound in this period.",
      confidence: uk ? "час прив’язки записаний (висока)." : "the binding time is recorded (high).",
      check: uk ? "історію прив’язок цієї вітрини." : "the binding history of this equipment.",
      actions: uk
        ? "для висновку за весь період врахувати, що до прив’язки цей датчик вітрину не вимірював."
        : "for the whole period, note that the sensor did not measure this equipment before its binding.",
    });
  }

  const incomplete = quality.filter((item) => {
    if (item.validCount === 0) return false;
    const coverage = item.provenance?.coveragePercent;
    const gaps = item.provenance?.gapCount ?? 0;
    return gaps > 0 || (typeof coverage === "number" && coverage < COMPLETE_COVERAGE_PERCENT);
  });
  if (incomplete.length) {
    const everySensor =
      incomplete.length === quality.filter((item) => item.validCount > 0).length && quality.length > 1;
    findings.push({
      observation: uk ? "Дані за період неповні." : "The data of the period are incomplete.",
      data: listed(
        incomplete.map((item) => {
          const coverage = item.provenance?.coveragePercent;
          const gaps = item.provenance?.gapCount ?? 0;
          const total = duration(item.provenance?.gapTotalSeconds ?? 0, lang);
          const coverageText = typeof coverage === "number" ? `${coverage}%` : "—";
          return uk
            ? `${item.compactLabel}: покриття ${coverageText}, пропусків ${gaps}${gaps ? ` (разом ${total})` : ""}`
            : `${item.compactLabel}: coverage ${coverageText}, gaps ${gaps}${gaps ? ` (total ${total})` : ""}`;
        }),
        lang,
      ),
      causes: everySensor
        ? uk
          ? "пропуски в усіх датчиків вітрини: імовірніша спільна причина — зв’язок Device Agent із контролером або шиною RS-485, живлення, перезапуск."
          : "every sensor of the cabinet has gaps: a common cause is more likely — the Device Agent's link to the controller or the RS-485 bus, power, a restart."
        : uk
          ? "пропуски лише в частини датчиків: імовірніша причина в цих датчиках, їхніх каналах або підключенні."
          : "only some sensors have gaps: the cause is more likely in these sensors, their channels or their wiring.",
      confidence: uk
        ? "покриття й пропуски виміряні (висока); причина — гіпотеза (низька)."
        : "coverage and gaps are measured (high); the cause is a hypothesis (low).",
      check: uk
        ? "час пропусків на графіку вітрини; чи збігається він для всіх датчиків; стан Device Agent і адаптера в цей час."
        : "the time of the gaps on the cabinet chart; whether it is the same for every sensor; the Device Agent and adapter state at that time.",
      actions: uk
        ? "усунути причину зв’язку чи живлення; значення за пропуски не відновлюються й не підставляються."
        : "remove the communication or power cause; values for the gaps are never restored or filled in.",
    });
  }

  const invalid = quality.filter((item) => item.invalidCount > 0);
  if (invalid.length) {
    findings.push({
      observation: uk ? "Є недостовірні покази." : "There are invalid readings.",
      data: listed(
        invalid.map((item) =>
          uk
            ? `${item.compactLabel}: недостовірних ${item.invalidCount} із ${item.invalidCount + item.validCount}`
            : `${item.compactLabel}: invalid ${item.invalidCount} of ${item.invalidCount + item.validCount}`,
        ),
        lang,
      ),
      causes: uk
        ? "обрив або замикання датчика, вихід за його діапазон, помилки зв’язку з контролером."
        : "an open or shorted sensor, a value outside its range, communication errors with the controller.",
      confidence: uk
        ? "кількість виміряна (висока); причина — гіпотеза (низька)."
        : "the count is measured (high); the cause is a hypothesis (low).",
      check: uk
        ? "якість показів цього датчика в таблиці відповіді чи на графіку за той самий період."
        : "the quality of this sensor's readings in the answer table or on the chart for the same period.",
      actions: uk
        ? "перевірити датчик і його підключення; недостовірні покази в статистику не входять."
        : "check the sensor and its wiring; invalid readings are not part of the statistics.",
    });
  }

  // the averages of the temperature sensors of one unit; a spread is a measurement, not a fault
  const averages = itemsOf(evidence, "get_temperature_statistics").filter(
    (item) => isTemperature(item) && typeof item.average === "number" && Number.isFinite(item.average),
  );
  const units = new Set(averages.map((item) => item.unit ?? ""));
  if (averages.length >= 2 && units.size === 1) {
    const sorted = [...averages].sort((a, b) => (b.average as number) - (a.average as number));
    const warmest = sorted[0];
    const coldest = sorted[sorted.length - 1];
    const unit = unitText(warmest.unit);
    const differenceUnit = warmest.unit === "degC" ? "K" : unit;
    // the difference of the averages as the answer shows them (one decimal), so the three numbers always agree
    const shown = (value: number) => Number(formatNumber(value));
    const difference = shown(warmest.average as number) - shown(coldest.average as number);
    findings.push({
      observation: uk
        ? `Різниця середніх температур між датчиками ${formatNumber(difference)} ${differenceUnit}.`
        : `The average temperatures of the sensors differ by ${formatNumber(difference)} ${differenceUnit}.`,
      data: uk
        ? `найвища середня — ${warmest.compactLabel} (${formatNumber(warmest.average as number)} ${unit}), найнижча — ${coldest.compactLabel} (${formatNumber(coldest.average as number)} ${unit})`
        : `highest average — ${warmest.compactLabel} (${formatNumber(warmest.average as number)} ${unit}), lowest — ${coldest.compactLabel} (${formatNumber(coldest.average as number)} ${unit})`,
      causes: uk
        ? "датчики стоять у різних точках (вхід і вихід повітря випарника, полиці); нерівномірний розподіл холоду; відкриті двері чи завантаження."
        : "the sensors sit at different points (evaporator air in and out, shelves); uneven cold distribution; open doors or loading.",
      confidence: uk
        ? "різниця виміряна; чи є вона відхиленням, асистент не оцінює — межі режиму для цієї вітрини йому не задано."
        : "the difference is measured; whether it is a deviation the assistant cannot judge — no regime limits are configured for it.",
      check: uk
        ? "розташування датчиків на схемі вітрини і межі режиму в налаштуваннях контролера."
        : "the sensors' positions on the cabinet scheme and the regime limits in the controller settings.",
      actions: uk
        ? "порівняти з межами режиму; асистент налаштувань контролера не змінює."
        : "compare with the regime limits; the assistant never changes controller settings.",
    });
  }
  return findings;
}

/** The findings as answer lines, or nothing when the analysis read no data quality and no statistics. */
export function ruleConclusionLines(
  evidence: FastAnswer["evidence"],
  lang: Lang,
  timeZone = "Europe/Kyiv",
): string[] {
  const uk = lang === "uk";
  const quality = itemsOf(evidence, "get_data_quality");
  const read = quality.length + itemsOf(evidence, "get_temperature_statistics").length;
  if (!read) return [];
  const findings = ruleFindings(evidence, lang, timeZone);
  // #2426 review: «complete» needs a measured coverage of the whole period for every sensor; otherwise it is unknown
  const unknown = quality.filter(
    (item) => item.validCount > 0 && typeof item.provenance?.coveragePercent !== "number",
  );
  const lines = [
    uk
      ? "Інженерний висновок за правилами (без моделі, лише з виміряних даних):"
      : "Rule-based engineering conclusion (no model, measured data only):",
  ];
  if (!quality.length) {
    lines.push(
      uk
        ? "Якість даних за період не перевірено, тому про їхню повноту висновку немає."
        : "The data quality of the period was not checked, so there is no conclusion about completeness.",
    );
  } else if (unknown.length) {
    lines.push(
      uk
        ? `Повноту даних не підтверджено: покриття невідоме для ${listed(
            unknown.map((item) => item.compactLabel),
            lang,
          )}.`
        : `Completeness is not confirmed: coverage is unknown for ${listed(
            unknown.map((item) => item.compactLabel),
            lang,
          )}.`,
    );
  }
  if (!findings.length) {
    lines.push(
      quality.length && !unknown.length
        ? uk
          ? "Дані повні, недостовірних показів немає. Відповідність режиму асистент не оцінює: межі для цієї вітрини йому не задано."
          : "The data are complete and there are no invalid readings. The assistant cannot judge the regime: no limits are configured for it."
        : uk
          ? "Інших спостережень немає. Відповідність режиму асистент не оцінює: межі для цієї вітрини йому не задано."
          : "No other observations. The assistant cannot judge the regime: no limits are configured for it.",
    );
    return lines;
  }
  const names = uk
    ? ["Дані", "Можливі причини", "Упевненість", "Що перевірити", "Рекомендовані дії"]
    : ["Data", "Possible causes", "Confidence", "What to check", "Recommended actions"];
  findings.forEach((finding, index) => {
    lines.push(
      `${index + 1}. ${finding.observation}`,
      `   ${names[0]}: ${finding.data}.`,
      `   ${names[1]}: ${finding.causes}`,
      `   ${names[2]}: ${finding.confidence}`,
      `   ${names[3]}: ${finding.check}`,
      `   ${names[4]}: ${finding.actions}`,
    );
  });
  return lines;
}
