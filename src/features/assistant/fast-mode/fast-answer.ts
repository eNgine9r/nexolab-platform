import { DERIVED_METRIC_LABELS, derivedReasonText } from "@/features/refrigeration/thermodynamics-labels";
import type { DerivedThermodynamicMetric } from "@/features/refrigeration/thermodynamics-repository";

import { PAGE_RANGE_PREFIX, pageRangeLabel, type PageRange } from "../context/page-context";

import type { FastIntent, FastPlan, ParseContext, PlanTimeRange } from "./parse-query";
import { isSampleCount, parseQuery } from "./parse-query";
import { sampleCountText, type SampleCountResult } from "./sample-count-answer";

/**
 * #2279 (AI-02): Fast Engineering Mode — answers simple questions from the read-only tools of AI-01 with fixed
 * templates. Every number in an answer is the tool's number, formatted by one rule; nothing is estimated, and the
 * answer carries its evidence (source, period, records, coverage). Works without any language model: a question
 * that needs reasoning is returned as `needs_llm` with its plan.
 */

/** Calls one AI-01 tool by name (in production `runAssistantTool` bound to the user's own credentials). */
export type ToolRunner = (name: string, params: Record<string, unknown>) => Promise<unknown>;

export type FastAnswer = {
  mode: "answer" | "refusal" | "clarification" | "unavailable" | "needs_llm" | "not_supported";
  plan: FastPlan;
  text: string;
  /** The tool results the text was built from; the UI shows them as evidence. */
  evidence: { tool: string; params: Record<string, unknown>; result: unknown }[];
};

type Reading = {
  channelId: string;
  metric?: string;
  label: string;
  compactLabel: string;
  unit: string;
  value: number | null;
  quality: string;
  capturedAt: string | null;
  fresh: boolean;
};

type Statistics = {
  channelId: string;
  label: string;
  compactLabel: string;
  unit: string | null;
  minimum: number | null;
  maximum: number | null;
  average: number | null;
  validCount: number;
  invalidCount: number;
  provenance: {
    period?: { from: string; to: string; label: string };
    recordCount?: number;
    coveragePercent?: number | null;
    gapCount?: number;
    gapTotalSeconds?: number;
    boundToEquipmentSince?: string | null;
  };
};

type ToolList<T> = {
  status: "available" | "unavailable";
  reason?: string;
  items: T[];
  /** #2423 review: sensors a server without aggregated history could not read; named, never dropped silently. */
  notReadOnThisServer?: string[];
  /** #2423 review: a family of a per-family question that was refused (too many readings, a server limitation). */
  refusedFamilies?: { family: string; reason: string }[];
};

// the statistics tool's reasons in the operator's words (#2283: a server without aggregated history reads raw
// readings, and a period too long for one answer is said as such)
const STATISTICS_REASONS_UK: Record<string, string> = {
  "no stored readings in the period": "немає записів",
  "too many readings in the period for one answer; choose a shorter period":
    "забагато показів для однієї відповіді — оберіть коротший період",
  "the sensors were bound to this equipment after the period":
    "датчики прив’язано до обладнання вже після цього періоду",
  "no bound sensor of this kind": "немає прив’язаного датчика цього виду",
  "no stored telemetry series for these sensors": "для цих датчиків немає збережених рядів",
  "this server has no aggregated history, and these sensors are not read raw":
    "на цьому сервері немає агрегованої історії, а ці датчики не читаються напряму",
};

function statisticsReason(reason: string | undefined, lang: "uk" | "en"): string {
  const key = reason ?? "";
  if (lang === "en") return key || "no records";
  return STATISTICS_REASONS_UK[key] ?? (key || "немає записів");
}

/** #2423 review: a refusal (too many readings, a server limitation) is not an empty period. */
function refusedReason(list: ToolList<unknown>): string | null {
  if (list.status === "available" || !list.reason) return null;
  return list.reason === "no stored readings in the period" ? null : list.reason;
}

function refusedFamilyLines(list: ToolList<unknown>, lang: "uk" | "en"): string[] {
  const names: Record<string, [string, string]> = {
    temperature: ["температура", "temperature"],
    pressure: ["тиск", "pressure"],
  };
  return (list.refusedFamilies ?? []).map(({ family, reason }) => {
    const name = names[family]?.[lang === "uk" ? 0 : 1] ?? family;
    return lang === "uk"
      ? `Не перевірено (${name}): ${statisticsReason(reason, lang)}.`
      : `Not checked (${name}): ${statisticsReason(reason, lang)}.`;
  });
}

function notReadLine(list: ToolList<unknown>, lang: "uk" | "en"): string[] {
  const refused = refusedFamilyLines(list, lang);
  const names = list.notReadOnThisServer ?? [];
  if (!names.length) return refused;
  return [
    ...refused,
    lang === "uk"
      ? `Не перевірено (на цьому сервері немає агрегованої історії): ${names.join(", ")}.`
      : `Not checked (this server has no aggregated history): ${names.join(", ")}.`,
  ];
}

// #2283 (AI-06): defrost cycles are answered from the controller's confirmed state (`get_defrost_cycles`)
// #2283 (AI-06): energy is answered from the cabinet's linked meters (get_energy_consumption)
const NOT_IN_FAST_MODE: ReadonlySet<FastIntent> = new Set<FastIntent>();

const UNIT_TEXT: Record<string, string> = {
  degC: "°C",
  "°C": "°C",
  C: "°C",
  bar: "bar",
  K: "K",
  W: "W",
  kWh: "kWh",
};

/** One rule for every number: one decimal, the ordinary minus, no «-0.0». */
export function formatNumber(value: number): string {
  const fixed = value.toFixed(1);
  return fixed === "-0.0" ? "0.0" : fixed;
}

/** #2285 (AI-08): the unit as the answers write it («degC» → «°C»). */
export function unitText(unit: string | null | undefined): string {
  return unit ? (UNIT_TEXT[unit] ?? unit) : "";
}

function withUnit(value: number | null, unit: string | null): string {
  if (value === null || !Number.isFinite(value)) return "—";
  const text = unitText(unit);
  return text ? `${formatNumber(value)} ${text}` : formatNumber(value);
}

function clock(iso: string | null, timeZone: string): string {
  if (!iso) return "—";
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime())) return "—";
  return new Intl.DateTimeFormat("uk-UA", {
    timeZone,
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).format(date);
}

function absoluteRange(range: PlanTimeRange, now: Date): { from: string; to: string } {
  if (range.type === "absolute") return { from: range.from, to: range.to };
  return { from: new Date(now.getTime() - range.hours * 3_600_000).toISOString(), to: now.toISOString() };
}

function periodText(range: PlanTimeRange, lang: "uk" | "en"): string {
  if (range.type === "absolute") return range.label;
  if (range.hours < 1) {
    const minutes = Math.round(range.hours * 60);
    return lang === "uk" ? `останні ${minutes} хв` : `last ${minutes} min`;
  }
  if (range.hours === 1) return lang === "uk" ? "остання година" : "last hour";
  if (range.hours % 24 === 0) {
    const days = range.hours / 24;
    if (lang === "en") return days === 1 ? "last 24 hours" : `last ${days} days`;
    return days === 1 ? "останні 24 години" : `останні ${days} діб`;
  }
  return lang === "uk" ? `останні ${range.hours} год` : `last ${range.hours} h`;
}

type Equipment = { id: string; name: string };

async function equipmentList(run: ToolRunner, evidence: FastAnswer["evidence"]): Promise<Equipment[]> {
  const result = (await run("list_equipment", {})) as { items?: { id: string; name: string }[] };
  evidence.push({ tool: "list_equipment", params: {}, result });
  return (result.items ?? []).map(({ id, name }) => ({ id, name }));
}

async function readingsOf(
  run: ToolRunner,
  equipmentId: string,
  evidence: FastAnswer["evidence"],
): Promise<ToolList<Reading>> {
  const params = { equipmentId };
  const result = (await run("get_current_readings", params)) as ToolList<Reading>;
  evidence.push({ tool: "get_current_readings", params, result });
  return result;
}

const MAX_EQUIPMENT_SEARCHED = 20;

/** The equipment named in the plan, or — for a sensor without equipment — the equipment that has that sensor. */
async function resolveTarget(
  plan: FastPlan,
  run: ToolRunner,
  evidence: FastAnswer["evidence"],
  preferredEquipmentId: string | null = null,
): Promise<
  { equipment: Equipment; reading: Reading | null; readings: Reading[] } | "search_limit" | "ambiguous" | null
> {
  const all = await equipmentList(run, evidence);
  let named = plan.equipmentRef
    ? all.filter((item) => item.name.toLowerCase() === plan.equipmentRef?.toLowerCase())
    : all.slice(0, MAX_EQUIPMENT_SEARCHED);
  if (plan.equipmentRef && named.length > 1) {
    // #2284 review: names are not unique; the selected cabinet (by its id) is used, otherwise the question is asked,
    // never answered for whichever same-named item comes first
    const preferred = named.find((item) => item.id === preferredEquipmentId);
    if (!preferred) return "ambiguous";
    named = [preferred];
  }
  for (const equipment of named) {
    const readings = await readingsOf(run, equipment.id, evidence);
    if (!plan.sensorRef) return { equipment, reading: null, readings: readings.items };
    const reading = readings.items.find((item) => item.compactLabel === plan.sensorRef);
    if (reading) return { equipment, reading, readings: readings.items };
  }
  // #2279 review: a search cut at the limit has not shown that the sensor does not exist
  return !plan.equipmentRef && all.length > MAX_EQUIPMENT_SEARCHED ? "search_limit" : null;
}

function answer(
  mode: FastAnswer["mode"],
  plan: FastPlan,
  text: string,
  evidence: FastAnswer["evidence"] = [],
) {
  return { mode, plan, text, evidence } satisfies FastAnswer;
}

type CompressorRuntime = {
  status: "available" | "unavailable";
  reason?: string;
  dutyPercent: number | null;
  coveragePercent: number | null;
  runningSeconds: number | null;
  observedSeconds: number | null;
  continuityBreaks: number | null;
  startCount: number | null;
  provenance: { boundToEquipmentSince?: string | null };
};

/** #2283 (AI-06): Kwork with its coverage, as the tool computed it; a missing source is said, never filled in. */
function compressorRuntimeText(
  result: CompressorRuntime,
  equipmentName: string,
  period: string,
  timeZone: string,
  lang: "uk" | "en",
): { mode: FastAnswer["mode"]; text: string } {
  if (result.status !== "available" || result.dutyPercent === null) {
    const reason = result.reason ?? "";
    const uk: Record<string, string> = {
      "no compressor controller is bound to this equipment": `До «${equipmentName}» не прив’язано контролер компресора. Значення не вигадується.`,
      "the controller was bound to this equipment after the period": `Контролер компресора прив’язано до «${equipmentName}» після цього періоду.`,
      "too many readings in the period for one answer; choose a shorter period":
        "За цей період забагато вимірювань для однієї відповіді. Оберіть коротший період.",
    };
    const en: Record<string, string> = {
      "no compressor controller is bound to this equipment": `No compressor controller is bound to «${equipmentName}». No value is made up.`,
      "the controller was bound to this equipment after the period": `The compressor controller was bound to «${equipmentName}» after this period.`,
      "too many readings in the period for one answer; choose a shorter period":
        "Too many readings in this period for one answer. Choose a shorter period.",
    };
    const fallback =
      lang === "uk"
        ? `За ${period} немає достовірних показів швидкості компресора. Значення не вигадується.`
        : `No valid compressor speed readings for ${period}. No value is made up.`;
    return { mode: "unavailable", text: (lang === "uk" ? uk : en)[reason] ?? fallback };
  }
  const lines = [`${equipmentName} · ${period}`];
  const since = result.provenance.boundToEquipmentSince ?? null;
  if (since) {
    lines.push(
      lang === "uk"
        ? `Контролер прив’язано до обладнання ${clock(since, timeZone)}; рахується з цього часу.`
        : `The controller was bound to the equipment at ${clock(since, timeZone)}; counted from then.`,
    );
  }
  const running = duration(result.runningSeconds ?? 0, lang);
  const observed = duration(result.observedSeconds ?? 0, lang);
  const coverage = formatNumber(result.coveragePercent ?? 0);
  if (lang === "uk") {
    lines.push(
      `Kwork (частка роботи компресора): ${formatNumber(result.dutyPercent)} % часу з достовірними даними.`,
    );
    lines.push(`Працював ${running} із ${observed} спостереження; покриття даних ${coverage} %.`);
    lines.push(`Пусків: ${result.startCount ?? 0}; розривів даних: ${result.continuityBreaks ?? 0}.`);
  } else {
    lines.push(`Kwork (compressor duty): ${formatNumber(result.dutyPercent)} % of the time with valid data.`);
    lines.push(`Running ${running} of ${observed} observed; data coverage ${coverage} %.`);
    lines.push(`Starts: ${result.startCount ?? 0}; data breaks: ${result.continuityBreaks ?? 0}.`);
  }
  return { mode: "answer", text: lines.join("\n") };
}

type DefrostCycles = {
  status: "available" | "unavailable";
  reason?: string;
  runCount: number | null;
  confirmedStarts: number | null;
  unconfirmedRuns: number | null;
  defrostSeconds: number | null;
  measuredRuns?: number | null;
  longestRunSeconds: number | null;
  averageRunSeconds: number | null;
  endState: "defrost" | "not_defrost" | "unknown" | null;
  coveragePercent: number | null;
  provenance: { boundToEquipmentSince?: string | null };
};

type EnergyConsumption = {
  status: "available" | "unavailable";
  reason?: string;
  totalKwh: number | null;
  meters: Array<{
    label: string;
    status: "ready" | "unavailable" | "discontinuity";
    kwh: number | null;
    from: string;
    to: string;
    reason: string | null;
  }>;
  provenance: { period?: { from: string; to: string } };
};

function kwh(value: number): string {
  return value >= 100 ? value.toFixed(0) : value >= 10 ? value.toFixed(1) : value.toFixed(2);
}

/**
 * #2283 (AI-06): a cabinet's energy only from the counters of its linked meters; a meter without valid readings at an
 * edge, or with a reset inside the period, is named and never counted; nothing is estimated from power.
 */
function energyConsumptionText(
  result: EnergyConsumption,
  equipmentName: string,
  period: string,
  timeZone: string,
  lang: "uk" | "en",
): { mode: FastAnswer["mode"]; text: string } {
  const lines = [`${equipmentName} · ${period}`];
  if (result.status !== "available" && !result.meters.length) {
    const reason = result.reason ?? "";
    const why = /not offer cabinet energy meters/.test(reason)
      ? lang === "uk"
        ? "Прив’язка електролічильників до вітрин з’явиться після оновлення серверу."
        : "Cabinet energy meters arrive with the server update."
      : /no energy meter is linked/.test(reason)
        ? lang === "uk"
          ? "До цієї вітрини не прив’язано жодного електролічильника."
          : "No energy meter is linked to this cabinet."
        : lang === "uk"
          ? "Немає достовірних показів лічильника на межах періоду."
          : "No valid meter readings at the edges of the period.";
    lines.push(
      why,
      lang === "uk"
        ? "Споживання не оцінюється за потужністю чи температурами."
        : "Consumption is never estimated from power or temperatures.",
    );
    return { mode: "unavailable", text: lines.join("\n") };
  }
  const periodFrom = result.provenance.period?.from;
  for (const meter of result.meters) {
    const partial = periodFrom && meter.from !== periodFrom;
    const since = partial
      ? lang === "uk"
        ? ` (з ${clock(meter.from, timeZone)})`
        : ` (since ${clock(meter.from, timeZone)})`
      : "";
    if (meter.status === "ready" && meter.kwh !== null) {
      lines.push(`${meter.label}: ${kwh(meter.kwh)} kWh${since}`);
    } else if (meter.status === "discontinuity") {
      lines.push(
        lang === "uk"
          ? `${meter.label}: лічильник скинуто або замінено в цьому періоді — споживання не показано.`
          : `${meter.label}: the counter was reset or replaced in this period — no consumption is given.`,
      );
    } else {
      lines.push(
        lang === "uk"
          ? `${meter.label}: немає достовірних показів на межах періоду.`
          : `${meter.label}: no valid readings at the edges of the period.`,
      );
    }
  }
  if (result.status !== "available") {
    // #2283 review: every meter's own reason (a reset is a reset, not missing readings)
    lines.push(
      lang === "uk"
        ? "Споживання не оцінюється за потужністю чи температурами."
        : "Consumption is never estimated from power or temperatures.",
    );
    return { mode: "unavailable", text: lines.join("\n") };
  }
  if (result.totalKwh !== null && result.meters.length > 1) {
    lines.push(
      lang === "uk"
        ? `Разом за лічильниками, прив’язаними зараз: ${kwh(result.totalKwh)} kWh.`
        : `Total of the meters linked now: ${kwh(result.totalKwh)} kWh.`,
    );
  } else if (result.totalKwh === null && result.meters.length > 1) {
    lines.push(
      lang === "uk"
        ? "Сума не наводиться: не всі лічильники мають покази за весь період."
        : "No total is given: not every meter has readings for the whole period.",
    );
  }
  // #2283 review: the server lists current links only; a meter unlinked since then is not counted
  lines.push(
    lang === "uk"
      ? "Враховано лише лічильники, прив’язані до вітрини зараз."
      : "Only the meters linked to the cabinet now are counted.",
  );
  return { mode: "answer", text: lines.join("\n") };
}

/**
 * #2283 (AI-06): defrost cycles only from the state the controller reported; a run whose beginning was not seen is
 * said, and nothing is estimated from temperatures.
 */
function defrostCyclesText(
  result: DefrostCycles,
  equipmentName: string,
  period: string,
  timeZone: string,
  lang: "uk" | "en",
): { mode: FastAnswer["mode"]; text: string } {
  if (result.status !== "available" || result.runCount === null) {
    const reason = result.reason ?? "";
    const uk: Record<string, string> = {
      "no controller is bound to this equipment": `До «${equipmentName}» не прив’язано контролер, який повідомляє стан відтайки. Значення не вигадується.`,
      "the controller was bound to this equipment after the period": `Контролер прив’язано до «${equipmentName}» після цього періоду.`,
      "too many readings in the period for one answer; choose a shorter period":
        "За цей період забагато вимірювань для однієї відповіді. Оберіть коротший період.",
    };
    const en: Record<string, string> = {
      "no controller is bound to this equipment": `No controller reporting the defrost state is bound to «${equipmentName}». No value is made up.`,
      "the controller was bound to this equipment after the period": `The controller was bound to «${equipmentName}» after this period.`,
      "too many readings in the period for one answer; choose a shorter period":
        "Too many readings in this period for one answer. Choose a shorter period.",
    };
    const fallback =
      lang === "uk"
        ? `За ${period} немає достовірного стану контролера. Відтайки не оцінюються з температур.`
        : `No valid controller state for ${period}. Defrosts are not estimated from temperatures.`;
    return { mode: "unavailable", text: (lang === "uk" ? uk : en)[reason] ?? fallback };
  }
  const lines = [`${equipmentName} · ${period}`];
  const since = result.provenance.boundToEquipmentSince ?? null;
  if (since) {
    lines.push(
      lang === "uk"
        ? `Контролер прив’язано до обладнання ${clock(since, timeZone)}; рахується з цього часу.`
        : `The controller was bound to the equipment at ${clock(since, timeZone)}; counted from then.`,
    );
  }
  const total = duration(result.defrostSeconds ?? 0, lang);
  const coverage = formatNumber(result.coveragePercent ?? 0);
  // #2283 review: a run without a measured duration is never shown as a zero-length cycle
  const measured = result.measuredRuns ?? (result.longestRunSeconds === null ? 0 : (result.runCount ?? 0));
  const unmeasured = Math.max(0, (result.runCount ?? 0) - measured);
  if (lang === "uk") {
    lines.push(`Відтайок за станом контролера: ${result.runCount}; у відтайці ${total}.`);
    if (result.runCount > 0 && result.longestRunSeconds !== null && result.averageRunSeconds !== null) {
      const partly = measured < result.runCount ? ` (з ${measured} виміряних)` : "";
      lines.push(
        `Найдовша ${duration(result.longestRunSeconds, lang)}, середня ${duration(result.averageRunSeconds, lang)}${partly}.`,
      );
    }
    if (unmeasured > 0) {
      lines.push(
        `Тривалість ${unmeasured} з них не виміряна: після початку немає наступного достовірного опитування.`,
      );
    }
    if ((result.unconfirmedRuns ?? 0) > 0) {
      lines.push(
        `${result.unconfirmedRuns} з них почалися до періоду чи під час розриву даних: їхній початок не видно.`,
      );
    }
    if (result.endState === "defrost") lines.push("Наприкінці періоду контролер повідомляв відтайку.");
    if (result.endState === "unknown") {
      lines.push(
        "Стан наприкінці періоду невідомий: останнього достовірного опитування поблизу кінця немає.",
      );
    }
    lines.push(`Покриття даних станом контролера ${coverage} %.`);
  } else {
    lines.push(`Defrosts by the controller state: ${result.runCount}; in defrost ${total}.`);
    if (result.runCount > 0 && result.longestRunSeconds !== null && result.averageRunSeconds !== null) {
      const partly = measured < result.runCount ? ` (of ${measured} measured)` : "";
      lines.push(
        `Longest ${duration(result.longestRunSeconds, lang)}, average ${duration(result.averageRunSeconds, lang)}${partly}.`,
      );
    }
    if (unmeasured > 0) {
      lines.push(
        `The duration of ${unmeasured} of them is not measured: no next valid poll after the start.`,
      );
    }
    if ((result.unconfirmedRuns ?? 0) > 0) {
      lines.push(
        `${result.unconfirmedRuns} of them began before the period or during a data gap: their start is not seen.`,
      );
    }
    if (result.endState === "defrost")
      lines.push("At the end of the period the controller reported a defrost.");
    if (result.endState === "unknown") {
      lines.push("The state at the end of the period is unknown: no valid poll close to the end.");
    }
    lines.push(`Data coverage by the controller state ${coverage} %.`);
  }
  return { mode: "answer", text: lines.join("\n") };
}

type RefrigerationMetrics = {
  status: "available" | "unavailable";
  reason?: string;
  items: {
    circuit: string;
    metrics: {
      metric: DerivedThermodynamicMetric;
      available: boolean;
      value: number | null;
      unit: string;
      reasonCodes: string[];
      effectiveAt: string | null;
    }[];
  }[];
};

const METRICS_OF_INTENT: Partial<Record<FastIntent, DerivedThermodynamicMetric[]>> = {
  superheat: ["refrigeration.superheat"],
  subcooling: ["refrigeration.subcooling"],
  // boiling or condensation temperature, or several derived quantities at once: every derived value of the circuit
  refrigeration_metrics: [
    "refrigeration.temperature.evaporation_saturation",
    "refrigeration.temperature.condensation_saturation",
    "refrigeration.superheat",
    "refrigeration.subcooling",
  ],
};

const DERIVED_LABELS_EN: Record<DerivedThermodynamicMetric, string> = {
  "refrigeration.temperature.evaporation_saturation": "Evaporation temperature",
  "refrigeration.temperature.condensation_saturation": "Condensation temperature",
  "refrigeration.superheat": "Superheat",
  "refrigeration.subcooling": "Subcooling",
};

function derivedCountUnsupported(lang: "uk" | "en"): string {
  return lang === "uk"
    ? "Скільки разів перегрів, переохолодження чи температури кипіння та конденсації набували значення, асистент не рахує. Мінімум, максимум і середнє за період замість цього не підставляються."
    : "The assistant does not count how many times superheat, subcooling or a saturation temperature took a value. The period's minimum, maximum and average are not given instead.";
}

/** #2283 (AI-06): the asked derived values of each circuit now, as the cabinet screen shows them. */
function refrigerationMetricsText(
  result: RefrigerationMetrics,
  wanted: DerivedThermodynamicMetric[],
  equipmentName: string,
  timeZone: string,
  lang: "uk" | "en",
): { mode: FastAnswer["mode"]; text: string } {
  if (!result.items.length) {
    return {
      mode: "unavailable",
      text:
        lang === "uk"
          ? `Для «${equipmentName}» не налаштовано холодильний контур, тому перегрів, переохолодження й температури кипіння та конденсації не розраховуються.`
          : `No refrigeration circuit is configured for «${equipmentName}», so superheat, subcooling and saturation temperatures are not computed.`,
    };
  }
  const lines = [`${equipmentName} · ${lang === "uk" ? "зараз" : "now"}`];
  let any = false;
  for (const item of result.items) {
    for (const metric of item.metrics.filter((entry) => wanted.includes(entry.metric))) {
      const name = lang === "uk" ? DERIVED_METRIC_LABELS[metric.metric] : DERIVED_LABELS_EN[metric.metric];
      const prefix = result.items.length > 1 ? `${item.circuit}, ${name.toLowerCase()}` : name;
      if (metric.available && metric.value !== null) {
        any = true;
        const at = metric.effectiveAt ? ` (${clock(metric.effectiveAt, timeZone)})` : "";
        lines.push(`${prefix}: ${withUnit(metric.value, metric.unit)}${at}`);
      } else {
        const why =
          lang === "uk" ? derivedReasonText(metric.reasonCodes[0]) : "the inputs did not pass the checks";
        lines.push(`${prefix}: ${lang === "uk" ? "недоступно" : "unavailable"} — ${why}`);
      }
    }
  }
  return { mode: any ? "answer" : "unavailable", text: lines.join("\n") };
}

type RefrigerationMetricsPeriod = {
  status: "available" | "unavailable";
  reason?: string;
  stepMinutes: number | null;
  firstMoment: string | null;
  lastMoment: string | null;
  items: {
    circuit: string;
    metrics: {
      metric: DerivedThermodynamicMetric;
      unit: string;
      minimum: number | null;
      minimumAt: string | null;
      maximum: number | null;
      maximumAt: string | null;
      average: number | null;
      availableMoments: number;
      moments: number;
      unavailableReasons: { code: string; count: number }[];
    }[];
  }[];
};

function stepText(minutes: number, lang: "uk" | "en"): string {
  // #2438 review: steps of several whole days for many circuits over a long period
  if (minutes > 1440 && minutes % 1440 === 0) {
    const days = minutes / 1440;
    if (lang === "en") return `${days} days`;
    const lastTwo = days % 100;
    const last = days % 10;
    return `${days} ${last >= 2 && last <= 4 && (lastTwo < 12 || lastTwo > 14) ? "доби" : "діб"}`;
  }
  if (minutes % 60 === 0) {
    const hours = minutes / 60;
    return lang === "uk" ? `${hours} год` : `${hours} h`;
  }
  return lang === "uk" ? `${minutes} хв` : `${minutes} min`;
}

/**
 * #2283 (AI-06): the asked statistics of each circuit's derived values over the period. Every value behind them is the
 * server's, at evenly spaced moments; the answer names the moments, the step and the moments without a value.
 */
function refrigerationPeriodText(
  result: RefrigerationMetricsPeriod,
  wanted: DerivedThermodynamicMetric[],
  aggregations: FastPlan["aggregation"],
  header: string,
  equipmentName: string,
  timeZone: string,
  lang: "uk" | "en",
): { mode: FastAnswer["mode"]; text: string } {
  if (!result.items.length) {
    const why =
      result.reason === "the period is too short for a whole moment"
        ? lang === "uk"
          ? "Період закороткий: у ньому немає жодної цілої хвилини для розрахунку."
          : "The period is too short: it holds no whole minute to compute at."
        : lang === "uk"
          ? `Для «${equipmentName}» не налаштовано холодильний контур, тому перегрів, переохолодження й температури кипіння та конденсації не розраховуються.`
          : `No refrigeration circuit is configured for «${equipmentName}», so superheat, subcooling and saturation temperatures are not computed.`;
    return { mode: "unavailable", text: `${header}\n${why}` };
  }
  const order = ["minimum", "maximum", "average", "range"] as const;
  const asked = order.filter((aggregation) => aggregations.includes(aggregation));
  const shown: readonly (typeof order)[number][] = asked.length ? asked : ["minimum", "maximum", "average"];
  const names =
    lang === "uk"
      ? { minimum: "мін", maximum: "макс", average: "середнє", range: "розкид" }
      : { minimum: "min", maximum: "max", average: "average", range: "range" };
  const lines = [header];
  let any = false;
  let moments = 0;
  for (const item of result.items) {
    for (const metric of item.metrics.filter((entry) => wanted.includes(entry.metric))) {
      moments = Math.max(moments, metric.moments);
      const name = lang === "uk" ? DERIVED_METRIC_LABELS[metric.metric] : DERIVED_LABELS_EN[metric.metric];
      const prefix = result.items.length > 1 ? `${item.circuit}, ${name.toLowerCase()}` : name;
      if (!metric.availableMoments) {
        const why =
          lang === "uk"
            ? derivedReasonText(metric.unavailableReasons[0]?.code)
            : "the inputs did not pass the checks";
        lines.push(
          `${prefix}: ${lang === "uk" ? "недоступно в жодний момент" : "unavailable at every moment"} — ${why}`,
        );
        continue;
      }
      any = true;
      const parts = shown.map((aggregation) => {
        if (aggregation === "range") {
          const range =
            metric.maximum !== null && metric.minimum !== null ? metric.maximum - metric.minimum : null;
          return `${names.range} ${withUnit(range, "K")}`;
        }
        if (aggregation === "minimum")
          return `${names.minimum} ${withUnit(metric.minimum, metric.unit)} (${clock(metric.minimumAt, timeZone)})`;
        if (aggregation === "maximum")
          return `${names.maximum} ${withUnit(metric.maximum, metric.unit)} (${clock(metric.maximumAt, timeZone)})`;
        return `${names.average} ${withUnit(metric.average, metric.unit)}`;
      });
      const missing = metric.moments - metric.availableMoments;
      const coverage =
        lang === "uk"
          ? `значення є для ${metric.availableMoments} з ${metric.moments} моментів`
          : `a value at ${metric.availableMoments} of ${metric.moments} moments`;
      const gap = missing
        ? lang === "uk"
          ? ` (без значення ${missing}: ${derivedReasonText(metric.unavailableReasons[0]?.code)
              .replace(/\.$/, "")
              .toLowerCase()})`
          : ` (${missing} without a value)`
        : "";
      lines.push(`${prefix}: ${parts.join(", ")}; ${coverage}${gap}`);
    }
  }
  const step = result.stepMinutes ? stepText(result.stepMinutes, lang) : "—";
  lines.push(
    lang === "uk"
      ? `Розраховано сервером, як на екрані вітрини, у ${moments} моментах через кожні ${step} (${clock(result.firstMoment, timeZone)} — ${clock(result.lastMoment, timeZone)}). Коротші зміни між моментами не видно.`
      : `Computed by the server as on the cabinet screen, at ${moments} moments every ${step} (${clock(result.firstMoment, timeZone)} — ${clock(result.lastMoment, timeZone)}). Changes shorter than the step are not seen.`,
  );
  return { mode: any ? "answer" : "unavailable", text: lines.join("\n") };
}

function readingLine(reading: Reading, timeZone: string, lang: "uk" | "en"): string {
  if (!reading.fresh || reading.value === null) {
    const state =
      reading.quality === "stale" ? (lang === "uk" ? "дані застаріли" : "data are stale") : reading.quality;
    return `${reading.compactLabel}: ${lang === "uk" ? "немає актуального значення" : "no current value"} (${state})`;
  }
  return `${reading.compactLabel}: ${withUnit(reading.value, reading.unit)} (${clock(reading.capturedAt, timeZone)})`;
}

function statisticsLine(item: Statistics, aggregations: FastPlan["aggregation"], lang: "uk" | "en"): string {
  const names =
    lang === "uk"
      ? { minimum: "мін", maximum: "макс", average: "середня", range: "розкид" }
      : { minimum: "min", maximum: "max", average: "average", range: "range" };
  const parts: string[] = [];
  const wanted = aggregations.filter((value) => value !== "current" && value !== "count");
  for (const aggregation of wanted.length ? wanted : (["minimum", "maximum", "average"] as const)) {
    if (aggregation === "range") {
      const range = item.maximum !== null && item.minimum !== null ? item.maximum - item.minimum : null;
      parts.push(`${names.range} ${withUnit(range, item.unit === "degC" ? "K" : item.unit)}`);
    } else if (aggregation === "minimum" || aggregation === "maximum" || aggregation === "average") {
      parts.push(`${names[aggregation]} ${withUnit(item[aggregation], item.unit)}`);
    }
  }
  const coverage = item.provenance.coveragePercent;
  const coverageText =
    coverage === null || coverage === undefined
      ? ""
      : lang === "uk"
        ? `; покриття ${coverage}%`
        : `; coverage ${coverage}%`;
  const since = item.provenance.boundToEquipmentSince
    ? lang === "uk"
      ? `; на цьому обладнанні з ${item.provenance.boundToEquipmentSince}`
      : `; on this equipment since ${item.provenance.boundToEquipmentSince}`
    : "";
  return `${item.compactLabel}: ${parts.join(", ")} (${item.provenance.recordCount ?? 0} ${
    lang === "uk" ? "записів" : "records"
  }${coverageText}${since})`;
}

export function duration(seconds: number, lang: "uk" | "en"): string {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const rest = Math.round(seconds % 60);
  const [h, m, s] = lang === "uk" ? ["год", "хв", "с"] : ["h", "min", "s"];
  return hours ? `${hours} ${h} ${minutes} ${m}` : minutes ? `${minutes} ${m} ${rest} ${s}` : `${rest} ${s}`;
}

function qualityLine(item: Statistics, lang: "uk" | "en"): string {
  const coverage = item.provenance.coveragePercent;
  const coverageText = coverage === null || coverage === undefined ? "—" : `${coverage}%`;
  const gaps = item.provenance.gapCount ?? 0;
  const gapText = gaps
    ? ` (${lang === "uk" ? "разом" : "total"} ${duration(item.provenance.gapTotalSeconds ?? 0, lang)})`
    : "";
  const records = item.provenance.recordCount ?? 0;
  if (lang === "uk") {
    const none = item.validCount === 0 ? " — достовірних даних немає" : "";
    return `${item.compactLabel}: записів ${records}, достовірних ${item.validCount}, недостовірних ${item.invalidCount}; покриття ${coverageText}; пропусків ${gaps}${gapText}${none}`;
  }
  const none = item.validCount === 0 ? " — no valid data" : "";
  return `${item.compactLabel}: records ${records}, valid ${item.validCount}, invalid ${item.invalidCount}; coverage ${coverageText}; gaps ${gaps}${gapText}${none}`;
}

const ALERT_STATE_TEXT = {
  uk: { acknowledged: "квитовано", resolved: "вирішено", closed: "закрито" },
} as const;

const QUANTITY_TEXT: Record<"uk" | "en", Record<string, string>> = {
  uk: { temperature: "температуру", pressure: "тиск" },
  en: { temperature: "temperature", pressure: "pressure" },
};

/** «temperature.probe» → «temperature»; quantities other than temperature and pressure → null (not compared). */
function metricFamily(metric: string | undefined): "temperature" | "pressure" | null {
  if (!metric) return null;
  if (metricMatches(metric, "temperature")) return "temperature";
  if (metricMatches(metric, "pressure")) return "pressure";
  return null;
}

/** A value in its family's base unit (°C, bar), or null when the unit is not known to convert. */
function physical(value: number, unit: string | null | undefined): number | null {
  switch ((unit ?? "degC").trim().toLowerCase()) {
    case "degc":
    case "°c":
    case "c":
      return value;
    case "k":
      return value - 273.15;
    case "degf":
    case "°f":
      return ((value - 32) * 5) / 9;
    case "bar":
      return value;
    case "kpa":
      return value / 100;
    case "mpa":
      return value * 10;
    case "pa":
      return value / 100_000;
    case "psi":
      return value * 0.0689476;
    default:
      return null;
  }
}

/** The same rule as the AI-01 tools (`matchesMetric`): the family itself or one of its dotted ids. */
/**
 * #2285 (AI-08): whether a current reading belongs to the answer: «current pressure» shows pressure only, «temperature
 * and pressure» both, an unnamed quantity everything. The evidence tables use the same rule as the answer.
 */
export function readingInAnswer(
  plan: Pick<FastPlan, "metric" | "quantities">,
  reading: { metric?: string | null },
): boolean {
  const wanted: Array<"temperature" | "pressure"> = plan.metric
    ? [plan.metric]
    : plan.quantities?.length === 2
      ? plan.quantities
      : [];
  return !wanted.length || wanted.some((family) => metricMatches(reading.metric ?? "temperature", family));
}

function metricMatches(metric: string, wanted: string | null): boolean {
  if (!wanted) return true;
  return metric === wanted || metric.startsWith(`${wanted}.`);
}

export type FastAnswerOptions = ParseContext & {
  timeZone?: string;
  /** #2284 review: the id of the selected equipment, which settles several items with the same name. */
  currentEquipmentId?: string | null;
  /** #2441: the period the operator's page shows; a question that names no period is about it. */
  pageRange?: PageRange | null;
};

/**
 * #2441 (AI UX): a question asked on a page that shows a period, and that names none itself, is about that period
 * («проаналізуй ці дані» on a chart), labelled as the page's period, instead of the last 24 hours. A named period, a
 * follow-up's inherited period and a present-time question are left as they are.
 */
export function withPageRange(
  plan: FastPlan,
  pageRange: PageRange | null | undefined,
  inheritedDefault = false,
): FastPlan {
  if (!plan.timeRange) return plan;
  // #2453 review: a period a follow-up inherited from the page is the page's, not the operator's: it follows the
  // range the page shows now, and without one it is the default again; a period the operator named stays
  const fromPage = plan.timeRange.type === "absolute" && plan.timeRange.label.startsWith(PAGE_RANGE_PREFIX);
  // #2453 review: so is the default «last 24 hours» a follow-up inherited from a question that named no period
  if (!plan.assumedPeriod && !fromPage && !inheritedDefault) return plan;
  if (!pageRange) {
    return fromPage ? { ...plan, timeRange: { type: "relative", hours: 24 }, assumedPeriod: true } : plan;
  }
  return {
    ...plan,
    timeRange: { type: "absolute", from: pageRange.from, to: pageRange.to, label: pageRangeLabel(pageRange) },
    assumedPeriod: false,
  };
}

/**
 * #2453 review: whether the plan's period is the default a previous question assumed, carried over by a follow-up
 * that names no period of its own (the parser marks such an inherited period as named).
 */
function inheritsAssumedPeriod(plan: FastPlan, question: string, options: FastAnswerOptions): boolean {
  const previous = options.previous;
  if (!previous?.assumedPeriod || !previous.timeRange || !plan.timeRange) return false;
  if (JSON.stringify(plan.timeRange) !== JSON.stringify(previous.timeRange)) return false;
  const own = parseQuery(question, { ...options, previous: null, currentEquipment: null });
  return own.assumedPeriod || own.timeRange === null;
}

/** Answers one question in Fast Mode. Never calls a language model and never writes anything. */
export async function answerFastQuery(
  question: string,
  run: ToolRunner,
  options: FastAnswerOptions = {},
): Promise<FastAnswer> {
  const plan = parseQuery(question, options);
  return answerPlan(
    withPageRange(plan, options.pageRange, inheritsAssumedPeriod(plan, question, options)),
    run,
    options,
  );
}

/**
 * #2282 (AI-05): answers a plan Fast Mode made, with the same guards and templates. The orchestrator uses it to fetch
 * the evidence of an analysis question; a plan from anywhere else must pass `validatePlan` first.
 */
export async function answerPlan(
  plan: FastPlan,
  run: ToolRunner,
  options: FastAnswerOptions = {},
): Promise<FastAnswer> {
  const lang = plan.lang;
  const timeZone = options.timeZone ?? "Europe/Kyiv";
  const now = options.now ?? new Date();

  if (plan.intent === "forbidden") return answer("refusal", plan, plan.reason ?? "Запит відхилено.");
  if (plan.intent === "clarify")
    return answer("clarification", plan, plan.reason ?? "Уточніть, будь ласка, запит.");
  if (plan.intent === "unavailable_or_invalid") {
    return answer("unavailable", plan, plan.reason ?? "Таких даних немає.");
  }
  if (plan.needsLlm || plan.intent === "chart") {
    return answer(
      "needs_llm",
      plan,
      lang === "uk"
        ? "Це питання потребує аналізу; швидкий режим його не формулює."
        : "This question needs analysis; Fast Mode does not phrase it.",
    );
  }
  if (plan.unsupported?.includes("grouping")) {
    // #2279 review: «per day over the last week» asks for a breakdown; one overall value is not its answer
    return answer(
      "not_supported",
      plan,
      lang === "uk"
        ? "Розбивку по годинах чи днях асистент ще не рахує. Одне загальне значення замість неї не підставляється."
        : "The assistant cannot break results down by hour or day yet. No single overall value is given instead.",
    );
  }
  if (plan.unsupported?.includes("aggregation") && METRICS_OF_INTENT[plan.intent]) {
    return answer("not_supported", plan, derivedCountUnsupported(lang));
  }
  if (plan.unsupported?.includes("aggregation") && plan.intent === "energy_statistics") {
    // #2283 review: power or a statistic of it is never answered with the period's consumed energy
    return answer(
      "not_supported",
      plan,
      lang === "uk"
        ? "Асистент рахує лише спожиту енергію за період (кВт·год) за лічильниками вітрини. Потужність, її мінімум, максимум чи середнє він ще не показує, і спожита енергія замість них не підставляється."
        : "The assistant computes only the energy consumed over a period (kWh) from the cabinet's meters. Power, or its minimum, maximum or average, is not given yet, and consumed energy is not given instead.",
    );
  }
  if (plan.unsupported?.includes("aggregation") && plan.intent === "compressor_runtime") {
    return answer(
      "not_supported",
      plan,
      lang === "uk"
        ? "Тривалість окремих циклів компресора (найдовший, найкоротший, середній) асистент ще не рахує. Kwork за період замість неї не підставляється."
        : "The assistant cannot compute the duration of single compressor cycles (longest, shortest, average) yet. The period's duty is not given instead.",
    );
  }
  if (plan.unsupported?.includes("aggregation")) {
    // #2279 review: a median, percentile or deviation is not answered with minimum, maximum and average, nor with the
    // current reading when no period is named
    return answer(
      "not_supported",
      plan,
      lang === "uk"
        ? "Медіану, перцентилі та відхилення асистент ще не рахує. Інша статистика замість них не підставляється."
        : "The assistant cannot compute medians, percentiles or deviations yet. No other statistic is given instead.",
    );
  }
  // #2440 (AI-06): a measurement count whose condition cannot be applied exactly says why, and counts nothing else
  if (isSampleCount(plan) && plan.unsupported?.includes("condition")) {
    return answer(
      "not_supported",
      plan,
      plan.reason ??
        (lang === "uk"
          ? "Цю умову асистент не може застосувати точно. Кількість без умови замість неї не підставляється."
          : "The assistant cannot apply this condition exactly. A count without it is not given instead."),
    );
  }
  if (isSampleCount(plan) && plan.intent === "pressure_statistics") {
    return answer(
      "not_supported",
      plan,
      lang === "uk"
        ? "Підрахунок замірів асистент поки виконує лише для температури (°C). Заміри тиску не підраховано, інша величина не підставляється."
        : "The assistant counts temperature readings (°C) only for now. Pressure readings are not counted, and no other quantity is given instead.",
    );
  }
  // #2279 review: a value condition is refused on every path; readings are never listed unfiltered for it either
  // (a threshold count keeps its own, more specific answer below)
  const thresholdCount =
    plan.aggregation.includes("count") &&
    (plan.intent === "compare_periods" ||
      ((plan.intent === "temperature_statistics" || plan.intent === "pressure_statistics") &&
        !isSampleCount(plan)));
  if (plan.unsupported?.includes("condition") && !thresholdCount) {
    // #2279 review: «average when above 8 °C» is a conditional statistic; the unconditional one is not its answer
    return answer(
      "not_supported",
      plan,
      lang === "uk"
        ? "Статистику з умовою за значенням (вище чи нижче порогу) асистент ще не рахує. Безумовне значення не підставляється."
        : "The assistant cannot compute a statistic restricted by a value condition yet. No unconditional value is given instead.",
    );
  }
  if (thresholdCount) {
    // #2279 review: «how many times did it exceed 8 °C» is a threshold count; summary statistics are not its answer
    return answer(
      "not_supported",
      plan,
      lang === "uk"
        ? "Підрахунок перевищень порогу асистент ще не виконує. Значення не підмінюється іншою статистикою."
        : "The assistant cannot count threshold exceedances yet. No other statistic is given instead.",
    );
  }
  const derivedNow = plan.aggregation.length === 1 && plan.aggregation[0] === "current";
  if (METRICS_OF_INTENT[plan.intent] && (plan.comparisonRange || (!plan.timeRange && !derivedNow))) {
    // #2283 (AI-06): two periods side by side are not computed for derived values; one period is never the answer
    // (a comparison reaches here without a period of its own)
    return answer(
      "not_supported",
      plan,
      lang === "uk"
        ? "Порівняння перегріву, переохолодження чи температур кипіння та конденсації за два періоди асистент ще не робить. Значення одного періоду замість нього не підставляється."
        : "The assistant cannot compare superheat, subcooling or saturation temperatures between two periods yet. One period's values are not given instead.",
    );
  }
  if (NOT_IN_FAST_MODE.has(plan.intent)) {
    return answer(
      "not_supported",
      plan,
      lang === "uk"
        ? "Ця величина ще недоступна асистентові. Значення не вигадується."
        : "This quantity is not available to the assistant yet. No value is made up.",
    );
  }

  const evidence: FastAnswer["evidence"] = [];

  if (plan.intent === "active_alerts" || plan.intent === "alert_history") {
    // #2279 review: the journal tool does not filter by equipment or period; a scoped question is not answered
    // with the count of the whole journal
    // a quantity («pressure alarms»), like equipment, sensor, period or severity, is a filter the journal tool lacks
    if (plan.equipmentRef || plan.sensorRef || plan.timeRange || plan.alertSeverity || plan.metric) {
      return answer(
        "not_supported",
        plan,
        lang === "uk"
          ? "Журнал тривог асистент поки не фільтрує за обладнанням, датчиком, періодом чи серйозністю; відкрийте розділ «Тривоги» з фільтром."
          : "The assistant cannot filter the alarm journal by equipment, sensor, period or severity yet; open Alerts with a filter.",
      );
    }
    const params: Record<string, unknown> =
      plan.intent === "active_alerts"
        ? {}
        : { limit: 50, ...(plan.alertState ? { state: plan.alertState } : {}) };
    const tool = plan.intent === "active_alerts" ? "get_active_alerts" : "get_alert_history";
    const result = (await run(tool, params)) as {
      items: { title?: string; severity?: string }[];
      total: number;
    };
    evidence.push({ tool, params, result });
    const count = result.total;
    const text =
      plan.intent === "active_alerts"
        ? lang === "uk"
          ? count === 0
            ? "Активних тривог немає (у всьому доступному вам журналі)."
            : `Активних тривог у доступному вам журналі: ${count}.`
          : count === 0
            ? "No active alarms (in the whole journal you can see)."
            : `Active alarms in the journal you can see: ${count}.`
        : plan.alertState
          ? lang === "uk"
            ? `Тривог зі станом «${ALERT_STATE_TEXT.uk[plan.alertState]}» у доступному вам журналі: ${count}.`
            : `Alarms in state «${plan.alertState}» in the journal you can see: ${count}.`
          : lang === "uk"
            ? `Записів у доступному вам журналі тривог: ${count}.`
            : `Entries in the alarm journal you can see: ${count}.`;
    return answer("answer", plan, text, evidence);
  }

  if (!plan.equipmentRef && !plan.sensorRef) {
    // #2279 review: no question is answered for whichever equipment the list returns first
    return answer(
      "clarification",
      plan,
      lang === "uk"
        ? "Уточніть, будь ласка, обладнання або датчик."
        : "Please name the equipment or the sensor.",
    );
  }
  const target = await resolveTarget(plan, run, evidence, options.currentEquipmentId ?? null);
  if (target === "ambiguous") {
    return answer(
      "clarification",
      plan,
      lang === "uk"
        ? `Обладнання з назвою «${plan.equipmentRef}» кілька. Виберіть потрібне в переліку обладнання.`
        : `There are several pieces of equipment named «${plan.equipmentRef}». Please select one in the equipment list.`,
      evidence,
    );
  }
  if (target === "search_limit") {
    return answer(
      "clarification",
      plan,
      lang === "uk"
        ? `Датчик ${plan.sensorRef} не знайдено серед перших ${MAX_EQUIPMENT_SEARCHED} одиниць обладнання. Уточніть, будь ласка, обладнання.`
        : `Sensor ${plan.sensorRef} is not among the first ${MAX_EQUIPMENT_SEARCHED} pieces of equipment. Please name the equipment.`,
      evidence,
    );
  }
  if (!target) {
    const what = plan.sensorRef ?? plan.equipmentRef ?? "";
    return answer(
      "unavailable",
      plan,
      lang === "uk"
        ? `Не знайдено: ${what}. Значення не вигадується.`
        : `Not found: ${what}. No value is made up.`,
      evidence,
    );
  }

  const derivedWanted = METRICS_OF_INTENT[plan.intent];
  if (derivedWanted && !derivedNow) {
    // #2283 (AI-06): a named period or statistic — the server's values at evenly spaced moments of the period
    const range = plan.timeRange ?? { type: "relative" as const, hours: 24 };
    const params = { equipmentId: target.equipment.id, timeRange: range };
    const result = (await run("get_refrigeration_metrics_period", params)) as RefrigerationMetricsPeriod;
    evidence.push({ tool: "get_refrigeration_metrics_period", params, result });
    const assumed = plan.assumedPeriod
      ? lang === "uk"
        ? " (період не вказано — показано останні 24 години)"
        : " (no period given — last 24 hours shown)"
      : "";
    const reply = refrigerationPeriodText(
      result,
      derivedWanted,
      plan.aggregation,
      `${target.equipment.name} · ${periodText(range, lang)}${assumed}`,
      target.equipment.name,
      timeZone,
      lang,
    );
    return answer(reply.mode, plan, reply.text, evidence);
  }
  if (derivedWanted) {
    const params = { equipmentId: target.equipment.id };
    const result = (await run("get_refrigeration_metrics", params)) as RefrigerationMetrics;
    evidence.push({ tool: "get_refrigeration_metrics", params, result });
    const reply = refrigerationMetricsText(result, derivedWanted, target.equipment.name, timeZone, lang);
    return answer(reply.mode, plan, reply.text, evidence);
  }

  if (plan.intent === "compressor_runtime") {
    // #2283 (AI-06): one cabinet's compressor, over the named period (the last 24 hours otherwise)
    const range = plan.timeRange ?? { type: "relative" as const, hours: 24 };
    const params = { equipmentId: target.equipment.id, timeRange: range };
    const result = (await run("get_compressor_runtime", params)) as CompressorRuntime;
    evidence.push({ tool: "get_compressor_runtime", params, result });
    const reply = compressorRuntimeText(
      result,
      target.equipment.name,
      periodText(range, lang),
      timeZone,
      lang,
    );
    return answer(reply.mode, plan, reply.text, evidence);
  }

  if (plan.intent === "energy_statistics") {
    // #2283 (AI-06): the cabinet's linked meters, over the named period (the last 24 hours otherwise)
    const range = plan.timeRange ?? { type: "relative" as const, hours: 24 };
    const params = { equipmentId: target.equipment.id, timeRange: range };
    const result = (await run("get_energy_consumption", params)) as EnergyConsumption;
    evidence.push({ tool: "get_energy_consumption", params, result });
    const reply = energyConsumptionText(
      result,
      target.equipment.name,
      periodText(range, lang),
      timeZone,
      lang,
    );
    return answer(reply.mode, plan, reply.text, evidence);
  }

  if (plan.intent === "defrost_events") {
    // #2283 (AI-06): one cabinet's controller, over the named period (the last 24 hours otherwise)
    const range = plan.timeRange ?? { type: "relative" as const, hours: 24 };
    const params = { equipmentId: target.equipment.id, timeRange: range };
    const result = (await run("get_defrost_cycles", params)) as DefrostCycles;
    evidence.push({ tool: "get_defrost_cycles", params, result });
    const reply = defrostCyclesText(result, target.equipment.name, periodText(range, lang), timeZone, lang);
    return answer(reply.mode, plan, reply.text, evidence);
  }

  // #2279 review: a sensor that measures another quantity than the one asked is not answered with that quantity
  // (also a quantity outside the two families, e.g. `energy.active_power`: «current temperature of 115-1» is never
  // answered in watts)
  const sensorMetric = target.reading?.metric;
  const sensorFamily = sensorMetric ? metricFamily(sensorMetric) : null;
  // #2279 review: «temperature and pressure» keeps both families as the restriction (the plan's metric is then null)
  const wanted: Array<"temperature" | "pressure"> = plan.metric
    ? [plan.metric]
    : plan.quantities?.length === 2
      ? plan.quantities
      : [];
  // an «unknown» metric (a legacy channel) is not a mismatch: the statistics tool resolves it from the catalog
  if (
    target.reading &&
    wanted.length &&
    sensorMetric &&
    sensorMetric !== "unknown" &&
    !wanted.some((family) => metricMatches(sensorMetric, family))
  ) {
    const asked = wanted.map((family) => QUANTITY_TEXT[lang][family]).join(lang === "uk" ? " чи " : " or ");
    const measured = (sensorFamily ? QUANTITY_TEXT[lang][sensorFamily] : null) ?? sensorMetric;
    return answer(
      "unavailable",
      plan,
      lang === "uk"
        ? `Датчик ${target.reading.compactLabel} вимірює ${measured}, а не ${asked}. Значення не підмінюється.`
        : `Sensor ${target.reading.compactLabel} measures ${measured}, not ${asked}. No other quantity is given instead.`,
      evidence,
    );
  }
  if (plan.intent === "current_reading" && target.reading) {
    const line = readingLine(target.reading, timeZone, lang);
    return answer("answer", plan, `${target.equipment.name} · ${line}`, evidence);
  }
  if (plan.intent === "current_readings" || plan.intent === "current_reading") {
    // #2279 review: «current pressure» shows the pressure readings only
    // #2279 review: a metric family matches its dotted ids («temperature.probe», «pressure.process»)
    const shown = target.readings.filter((reading) => readingInAnswer(plan, reading));
    // #2279 review: «warmest right now» ranks the current readings in one physical unit, extreme first
    const extreme = plan.aggregation.length === 1 ? plan.aggregation[0] : null;
    const ranked =
      extreme === "maximum" || extreme === "minimum"
        ? [...shown]
            .filter((reading) => reading.value !== null && physical(reading.value, reading.unit) !== null)
            .sort((left, right) => {
              const a = physical(left.value as number, left.unit) as number;
              const b = physical(right.value as number, right.unit) as number;
              return extreme === "maximum" ? b - a : a - b;
            })
            .concat(
              shown.filter(
                (reading) => reading.value === null || physical(reading.value, reading.unit) === null,
              ),
            )
        : shown;
    const lines = ranked.map((reading) => readingLine(reading, timeZone, lang));
    const empty =
      plan.metric === "pressure"
        ? lang === "uk"
          ? "Датчиків тиску на цьому обладнанні немає."
          : "No pressure sensors on this equipment."
        : lang === "uk"
          ? "Немає прив'язаних датчиків."
          : "No sensors are bound.";
    return answer(
      "answer",
      plan,
      [target.equipment.name, ...(lines.length ? lines : [empty])].join("\n"),
      evidence,
    );
  }

  if (isSampleCount(plan)) {
    // #2440 (AI-06): the stored readings of the cabinet's (or the named sensor's) temperature sensors, and those that
    // satisfy the condition, from the raw readings; never minimum, maximum and average in their place
    const countRange = plan.timeRange ?? { type: "relative" as const, hours: 24 };
    const countParams: Record<string, unknown> = {
      equipmentId: target.equipment.id,
      ...(target.reading ? { channelIds: [target.reading.channelId] } : {}),
      timeRange: countRange,
      ...(plan.predicate ? { predicate: plan.predicate } : {}),
    };
    let counted: SampleCountResult & { joinedAfterPeriod?: string[] };
    try {
      counted = (await run("count_temperature_samples", countParams)) as typeof counted;
    } catch (error) {
      if ((error as { code?: unknown } | null)?.code === "invalid_parameters") {
        return answer(
          "unavailable",
          plan,
          lang === "uk"
            ? `Такий запит асистент не виконує: ${(error as Error).message}.`
            : `The assistant cannot run this request: ${(error as Error).message}.`,
          evidence,
        );
      }
      throw error;
    }
    evidence.push({ tool: "count_temperature_samples", params: countParams, result: counted });
    // sensors bound after the period are named by the names the operator sees
    const labelOf = new Map(target.readings.map((reading) => [reading.channelId, reading.compactLabel]));
    const reply = sampleCountText(
      {
        ...counted,
        joinedAfterPeriod: (counted.joinedAfterPeriod ?? []).map((id) => labelOf.get(id) ?? id),
      },
      plan.predicate ?? null,
      [
        target.equipment.name,
        ...(target.reading ? [target.reading.compactLabel] : []),
        `${periodText(countRange, lang)}${
          plan.assumedPeriod
            ? lang === "uk"
              ? " (період не вказано — показано останні 24 години)"
              : " (no period given — last 24 hours shown)"
            : ""
        }`,
      ].join(" · "),
      lang,
    );
    return answer(reply.mode, plan, reply.text, evidence);
  }

  // statistics: temperature, pressure, data quality, comparison
  const range = plan.timeRange ?? { type: "relative" as const, hours: 24 };
  // #2279 review: data quality of «temperature and pressure» is asked per family (the tool takes one metric and
  // batches any number of channels itself), never for every quantity
  const perFamily = plan.intent === "data_quality" && !target.reading && wanted.length === 2 ? wanted : null;
  const channelIds = target.reading ? [target.reading.channelId] : undefined;
  // a question about a sensor that names no quantity uses the sensor's own (a pressure sensor → pressure)
  const pressure =
    plan.intent === "pressure_statistics" ||
    (plan.intent === "temperature_statistics" &&
      plan.metric === null &&
      metricMatches(target.reading?.metric ?? "", "pressure"));
  const tool = pressure
    ? "get_pressure_statistics"
    : plan.intent === "data_quality"
      ? "get_data_quality"
      : plan.intent === "compare_periods"
        ? "compare_periods"
        : "get_temperature_statistics";
  const absolute = absoluteRange(range, now);
  const params: Record<string, unknown> =
    tool === "compare_periods"
      ? {
          equipmentId: target.equipment.id,
          ...(channelIds ? { channelIds } : {}),
          // #2279 review: the quantity the question names (or the previous question's), temperature otherwise
          // the named quantity, else the sensor's own, else temperature for equipment-wide comparisons
          metric: plan.metric ?? sensorFamily ?? "temperature",
          firstRange: { type: "absolute", ...absolute },
          // #2279 review: a second period the question names is used as named
          secondRange: plan.comparisonRange
            ? { type: "absolute", ...absoluteRange(plan.comparisonRange, now) }
            : {
                type: "absolute",
                from: new Date(
                  Date.parse(absolute.from) - (Date.parse(absolute.to) - Date.parse(absolute.from)),
                ).toISOString(),
                to: absolute.from,
              },
        }
      : {
          equipmentId: target.equipment.id,
          ...(channelIds ? { channelIds } : {}),
          // a data-quality question about one quantity covers that quantity's sensors only
          ...(tool === "get_data_quality" && plan.metric ? { metric: plan.metric } : {}),
          timeRange: range,
        };
  let result: unknown;
  try {
    if (perFamily) {
      const parts: ToolList<Statistics>[] = [];
      for (const family of perFamily) {
        const familyParams = { ...params, metric: family };
        const part = (await run(tool, familyParams)) as ToolList<Statistics>;
        evidence.push({ tool, params: familyParams, result: part });
        parts.push(part);
      }
      // #2279 review: a family without a valid sample still reports its invalid counts, coverage and gaps
      // #2423 review: a refused family keeps its reason next to the other family's results
      const refusedFamilies = perFamily.flatMap((family, index) => {
        const reason = refusedReason(parts[index]);
        return reason ? [{ family, reason }] : [];
      });
      const notRead = [...new Set(parts.flatMap((part) => part.notReadOnThisServer ?? []))];
      const reason = refusedFamilies[0]?.reason ?? parts[0]?.reason;
      result = {
        status: parts.some((part) => part.status === "available") ? "available" : "unavailable",
        ...(parts.every((part) => part.status !== "available") && reason ? { reason } : {}),
        items: parts.flatMap((part) => part.items ?? []),
        ...(refusedFamilies.length ? { refusedFamilies } : {}),
        ...(notRead.length ? { notReadOnThisServer: notRead } : {}),
      };
    } else {
      result = await run(tool, params);
    }
  } catch (error) {
    // #2279 review: parameters the tools refuse are an answer about the question, never a failed promise
    if ((error as { code?: unknown } | null)?.code === "invalid_parameters") {
      return answer(
        "unavailable",
        plan,
        lang === "uk"
          ? `Такий запит асистент не виконує: ${(error as Error).message}.`
          : `The assistant cannot run this request: ${(error as Error).message}.`,
        evidence,
      );
    }
    throw error;
  }
  if (!perFamily) evidence.push({ tool, params, result });

  const assumed = plan.assumedPeriod
    ? lang === "uk"
      ? " (період не вказано — показано останні 24 години)"
      : " (no period given — last 24 hours shown)"
    : "";
  const header = `${target.equipment.name} · ${periodText(range, lang)}${assumed}`;

  if (tool === "compare_periods") {
    const comparison = result as { first: ToolList<Statistics>; second: ToolList<Statistics> };
    const notRead = [
      ...new Set([
        ...(comparison.first.notReadOnThisServer ?? []),
        ...(comparison.second.notReadOnThisServer ?? []),
      ]),
    ];
    const notReadLines = notReadLine({ status: "available", items: [], notReadOnThisServer: notRead }, lang);
    // #2423 review: a refused period (too many readings, a server limitation) gives its reason, not «no data»
    const refused = refusedReason(comparison.first) ?? refusedReason(comparison.second);
    if (refused) {
      return answer(
        "unavailable",
        plan,
        [
          lang === "uk"
            ? `${header}\nПорівняння неможливе: ${statisticsReason(refused, lang)}. Значення не вигадується.`
            : `${header}\nNo comparison is possible: ${statisticsReason(refused, lang)}. No value is made up.`,
          ...notReadLines,
        ].join("\n"),
        evidence,
      );
    }
    // #2279 review: a period without data is said so, never shown as an empty comparison
    const missing = (part: ToolList<Statistics>) =>
      part.status !== "available" || !part.items.some((item) => item.validCount > 0);
    if (missing(comparison.first) || missing(comparison.second)) {
      const which =
        missing(comparison.first) && missing(comparison.second)
          ? lang === "uk"
            ? "за обидва періоди"
            : "for both periods"
          : missing(comparison.first)
            ? lang === "uk"
              ? "за перший період"
              : "for the first period"
            : plan.comparisonRange
              ? `${lang === "uk" ? "за" : "for"} ${periodText(plan.comparisonRange, lang)}`
              : lang === "uk"
                ? "за попередній період"
                : "for the previous period";
      return answer(
        "unavailable",
        plan,
        [
          lang === "uk"
            ? `${header}\nДаних ${which} немає — порівняння неможливе. Значення не вигадується.`
            : `${header}\nNo data ${which} — no comparison is possible. No value is made up.`,
          ...notReadLines,
        ].join("\n"),
        evidence,
      );
    }
    const lines = comparison.first.items.map((item) => {
      const before = comparison.second.items.find((other) => other.channelId === item.channelId);
      const now_ = statisticsLine(item, plan.aggregation, lang);
      const then = before
        ? statisticsLine(before, plan.aggregation, lang)
        : lang === "uk"
          ? "немає даних"
          : "no data";
      // #2279 review: a second period the question named is labelled by its own dates; «previous period» is only the
      // derived preceding window
      const secondLabel = plan.comparisonRange
        ? periodText(plan.comparisonRange, lang)
        : lang === "uk"
          ? "попередній період"
          : "previous period";
      return `${now_}\n  ${secondLabel} — ${then}`;
    });
    return answer("answer", plan, [header, ...lines, ...notReadLines].join("\n"), evidence);
  }

  const statistics = result as ToolList<Statistics>;
  if (plan.intent === "data_quality" && statistics.items.length) {
    // #2279 review: every series is kept (a sensor with no valid reading is the answer), with invalid counts and gaps
    const lines = statistics.items.map((item) => qualityLine(item, lang));
    return answer("answer", plan, [header, ...lines, ...notReadLine(statistics, lang)].join("\n"), evidence);
  }
  if (statistics.status !== "available") {
    const text =
      lang === "uk"
        ? `${header}\nДаних за цей період немає (${statisticsReason(statistics.reason, lang)}). Значення не вигадується.`
        : `${header}\nNo data for this period (${statisticsReason(statistics.reason, lang)}). No value is made up.`;
    const notRead = notReadLine(statistics, lang);
    return answer("unavailable", plan, [text, ...notRead].join("\n"), evidence);
  }
  let items = statistics.items.filter((item) => item.validCount > 0);
  if (!plan.sensorRef && plan.aggregation.length === 1) {
    // «яка найтепліша точка» / «максимальна температура»: the extreme across the sensors, with who has it
    const aggregation = plan.aggregation[0];
    if (aggregation === "maximum" || aggregation === "minimum") {
      const key: "maximum" | "minimum" = aggregation;
      // #2279 review: values are ranked in one physical unit (kPa and bar compared as pressures); an item whose unit
      // cannot be converted is never ranked against the others
      const comparable = items.map((item) => {
        const raw = item[key];
        return raw === null ? null : physical(raw, item.unit);
      });
      if (comparable.every((value, index) => value !== null || items[index][key] === null)) {
        let bestIndex = -1;
        comparable.forEach((value, index) => {
          if (value === null) return;
          if (bestIndex < 0) bestIndex = index;
          else if (
            key === "maximum"
              ? value > (comparable[bestIndex] as number)
              : value < (comparable[bestIndex] as number)
          )
            bestIndex = index;
        });
        if (bestIndex >= 0) {
          const best = items[bestIndex];
          items = [best, ...items.filter((item) => item !== best)];
        }
      }
    }
  }
  return answer(
    "answer",
    plan,
    [
      header,
      ...items.map((item) => statisticsLine(item, plan.aggregation, lang)),
      ...notReadLine(statistics, lang),
    ].join("\n"),
    evidence,
  );
}
