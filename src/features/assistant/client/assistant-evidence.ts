import { createXlsx, type XlsxSheet } from "@/features/export/xlsx-writer";

import { DERIVED_METRIC_LABELS } from "@/features/refrigeration/thermodynamics-labels";
import type { DerivedThermodynamicMetric } from "@/features/refrigeration/thermodynamics-repository";

import { formatNumber, readingInAnswer, unitText } from "../fast-mode/fast-answer";
import type { AssistantReply } from "../orchestration/orchestrate";

/**
 * #2285 (AI-08): the evidence of an answer as tables built directly from the tool results — the same numbers, by the
 * same rule (one decimal, no «-0.0»), with coverage and gaps shown. Copy, CSV and XLSX use these tables; nothing is
 * computed here.
 */

export type EvidenceTable = {
  title: string;
  columns: string[];
  rows: string[][];
  /** The measurement period every row shares (otherwise each row has its own «Період»). */
  period?: string;
};

type Reading = {
  metric?: string | null;
  quality?: string | null;
  compactLabel?: string;
  label?: string;
  value?: number | null;
  unit?: string | null;
  fresh?: boolean;
  capturedAt?: string | null;
};

type Statistics = {
  compactLabel?: string;
  label?: string;
  unit?: string | null;
  minimum?: number | null;
  maximum?: number | null;
  average?: number | null;
  validCount?: number;
  invalidCount?: number;
  provenance?: {
    period?: { label?: string };
    recordCount?: number;
    coveragePercent?: number | null;
    gapCount?: number;
    gapTotalSeconds?: number;
    boundToEquipmentSince?: string | null;
  };
};

const TABLE_TITLE: Record<string, string> = {
  get_current_readings: "Поточні показання",
  get_temperature_statistics: "Статистика температури",
  get_pressure_statistics: "Статистика тиску",
  get_data_quality: "Якість даних",
  get_compressor_runtime: "Робочий час компресора",
  get_defrost_cycles: "Цикли відтайки",
  get_energy_consumption: "Споживання енергії",
  get_refrigeration_metrics: "Термодинаміка контуру",
  get_refrigeration_metrics_period: "Термодинаміка контуру за період",
  count_temperature_samples: "Кількість замірів температури",
};

type RefrigerationMetricsPeriod = {
  status?: string;
  stepMinutes?: number | null;
  provenance?: { period?: { label?: string } };
  items?: {
    circuit?: string;
    metrics?: {
      metric: DerivedThermodynamicMetric;
      unit?: string | null;
      minimum?: number | null;
      maximum?: number | null;
      average?: number | null;
      availableMoments?: number;
      moments?: number;
    }[];
  }[];
};

type RefrigerationMetrics = {
  items?: {
    circuit?: string;
    metrics?: {
      metric: DerivedThermodynamicMetric;
      available?: boolean;
      value?: number | null;
      unit?: string | null;
      effectiveAt?: string | null;
    }[];
  }[];
};

type EnergyConsumption = {
  status?: string;
  totalKwh?: number | null;
  meters?: Array<{ label?: string; status?: string; kwh?: number | null; from?: string; to?: string }>;
  provenance?: { period?: { label?: string } };
};

type DefrostCycles = {
  status?: string;
  runCount?: number | null;
  confirmedStarts?: number | null;
  unconfirmedRuns?: number | null;
  defrostSeconds?: number | null;
  measuredRuns?: number | null;
  longestRunSeconds?: number | null;
  averageRunSeconds?: number | null;
  coveragePercent?: number | null;
  provenance?: { period?: { label?: string }; recordCount?: number; boundToEquipmentSince?: string | null };
};

type CompressorRuntime = {
  status?: string;
  dutyPercent?: number | null;
  coveragePercent?: number | null;
  runningSeconds?: number | null;
  observedSeconds?: number | null;
  startCount?: number | null;
  continuityBreaks?: number | null;
  provenance?: { period?: { label?: string }; recordCount?: number; boundToEquipmentSince?: string | null };
};

/**
 * #2285 review: the state of a reading as the tool reports it: a current value, a stale sample, or no data at all (a
 * bound sensor without a sample) — never folded into one word.
 */
function readingState(item: Reading): string {
  if (item.fresh !== false && item.value != null) return "актуальне";
  if (item.quality === "stale") return "застаріле";
  if (item.value == null || item.quality === "no-data") return "немає даних";
  return item.quality ? `немає актуального значення (${item.quality})` : "немає актуального значення";
}

function number(value: number | null | undefined): string {
  return typeof value === "number" && Number.isFinite(value) ? formatNumber(value) : "";
}

function count(value: number | null | undefined): string {
  return typeof value === "number" && Number.isFinite(value) ? String(Math.round(value)) : "";
}

function sensor(item: { compactLabel?: string; label?: string }): string {
  return item.compactLabel || item.label || "";
}

function items<T>(result: unknown): T[] {
  const list = (result as { items?: unknown } | null)?.items;
  return Array.isArray(list) ? (list as T[]) : [];
}

function time(iso: string | null | undefined, timeZone: string): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime())) return "";
  return new Intl.DateTimeFormat("uk-UA", {
    timeZone,
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  })
    .format(date)
    .replace(",", "");
}

/** The tables of one answer: one per read tool that returned measurements. Evidence of a refusal is empty. */
export function evidenceTables(
  reply: Pick<AssistantReply, "evidence" | "mode" | "plan">,
  timeZone = "Europe/Kyiv",
): EvidenceTable[] {
  if (reply.mode !== "answer") return [];
  const tables: EvidenceTable[] = [];
  // #2285 review: current readings are the answer only for a reading question, and only from the last read — the
  // cabinet where a sensor named without its cabinet was found; earlier reads of the search are not evidence
  const readingAnswer = reply.plan.intent === "current_reading" || reply.plan.intent === "current_readings";
  const lastReading = reply.evidence.map((item) => item.tool).lastIndexOf("get_current_readings");
  reply.evidence.forEach(({ tool, result }, index) => {
    const title = TABLE_TITLE[tool];
    if (!title) return;
    if (tool === "get_current_readings") {
      if (!readingAnswer || index !== lastReading) return;
      const rows = items<Reading>(result)
        // #2285 review: the quantity the answer shows («current pressure» — pressure only), and the named sensor
        .filter((item) => readingInAnswer(reply.plan, item))
        .filter((item) => !reply.plan.sensorRef || sensor(item) === reply.plan.sensorRef)
        .map((item) => [
          sensor(item),
          // a stale value is never shown as current, here as in the answer
          item.fresh === false ? "" : number(item.value),
          unitText(item.unit),
          readingState(item),
          time(item.capturedAt, timeZone),
        ]);
      if (rows.length)
        tables.push({ title, columns: ["Датчик", "Значення", "Одиниця", "Стан", "Виміряно"], rows });
      return;
    }
    if (tool === "get_refrigeration_metrics") {
      // #2283 (AI-06): the derived values of each circuit at the moment of the answer
      const rows = ((result ?? {}) as RefrigerationMetrics).items?.flatMap((item) =>
        (item.metrics ?? []).map((metric) => [
          item.circuit ?? "",
          DERIVED_METRIC_LABELS[metric.metric] ?? metric.metric,
          metric.available ? number(metric.value) : "",
          unitText(metric.unit),
          metric.available ? "доступно" : "недоступно",
          time(metric.effectiveAt, timeZone),
        ]),
      );
      if (rows?.length)
        tables.push({
          title,
          columns: ["Контур", "Величина", "Значення", "Одиниця", "Стан", "Станом на"],
          rows,
        });
      return;
    }
    if (tool === "count_temperature_samples") {
      // #2440 (AI-06): per sensor the counted readings, the matching ones and what was excluded; never the readings
      const counted = (result ?? {}) as {
        status?: string;
        items?: {
          compactLabel?: string;
          label?: string;
          unit?: string | null;
          counts?: {
            valid?: number;
            matches?: number | null;
            invalidRecords?: number;
            duplicateRecords?: number;
          };
          provenance?: { period?: { label?: string }; coveragePercent?: number | null };
        }[];
      };
      if (counted.status !== "available") return;
      const withCounts = (counted.items ?? []).filter((item) => item.counts);
      const period = withCounts[0]?.provenance?.period?.label ?? "";
      const conditional = withCounts.some((item) => typeof item.counts?.matches === "number");
      const rows = withCounts.map((item) => [
        sensor(item),
        count(item.counts?.valid),
        ...(conditional ? [count(item.counts?.matches)] : []),
        count(item.counts?.invalidRecords),
        count(item.counts?.duplicateRecords),
        unitText(item.unit),
        number(item.provenance?.coveragePercent),
      ]);
      if (rows.length)
        tables.push({
          ...(period ? { period } : {}),
          title: [title, period].filter(Boolean).join(" · "),
          columns: [
            "Датчик",
            "Дійсних замірів",
            ...(conditional ? ["За умовою"] : []),
            "Недійсних (не враховано)",
            "Повторів часу",
            "Одиниця",
            "Покриття, %",
          ],
          rows,
        });
      return;
    }
    if (tool === "get_refrigeration_metrics_period") {
      // #2283 (AI-06): the statistics of the server's values at evenly spaced moments, with how many had a value
      const derived = (result ?? {}) as RefrigerationMetricsPeriod;
      if (derived.status !== "available") return;
      const period = derived.provenance?.period?.label ?? "";
      const step = derived.stepMinutes ? `крок ${derived.stepMinutes} хв` : "";
      const rows =
        derived.items?.flatMap((item) =>
          (item.metrics ?? []).map((metric) => [
            item.circuit ?? "",
            DERIVED_METRIC_LABELS[metric.metric] ?? metric.metric,
            number(metric.minimum),
            number(metric.maximum),
            number(metric.average),
            unitText(metric.unit),
            `${metric.availableMoments ?? 0} з ${metric.moments ?? 0}`,
          ]),
        ) ?? [];
      if (rows.length)
        tables.push({
          ...(period ? { period } : {}),
          title: [title, period, step].filter(Boolean).join(" · "),
          columns: ["Контур", "Величина", "Мін", "Макс", "Середнє", "Одиниця", "Моменти зі значенням"],
          rows,
        });
      return;
    }
    if (tool === "get_compressor_runtime") {
      // #2283 (AI-06): the computed values with their coverage; the raw readings are never part of the answer
      const runtime = (result ?? {}) as CompressorRuntime;
      if (runtime.status !== "available") return;
      const period = runtime.provenance?.period?.label ?? "";
      const since = time(runtime.provenance?.boundToEquipmentSince, timeZone);
      tables.push({
        ...(period ? { period } : {}),
        title: [title, period, since ? `з ${since}` : ""].filter(Boolean).join(" · "),
        columns: ["Показник", "Значення"],
        rows: [
          ["Kwork, %", number(runtime.dutyPercent)],
          ["Покриття даних, %", number(runtime.coveragePercent)],
          ["Час роботи, с", count(runtime.runningSeconds)],
          ["Час спостереження, с", count(runtime.observedSeconds)],
          ["Пусків", count(runtime.startCount)],
          ["Розривів даних", count(runtime.continuityBreaks)],
          ["Записів", count(runtime.provenance?.recordCount)],
        ],
      });
      return;
    }
    if (tool === "get_energy_consumption") {
      // #2283 (AI-06): the counter difference of each linked meter; a meter without one is named, never counted
      const energy = (result ?? {}) as EnergyConsumption;
      // #2283 review: a meter's reset is shown even when no meter has a number
      if (!energy.meters?.length) return;
      const period = energy.provenance?.period?.label ?? "";
      const rows = energy.meters.map((meter) => [
        meter.label ?? "",
        meter.status === "ready"
          ? number(meter.kwh ?? null)
          : meter.status === "discontinuity"
            ? "скидання"
            : "—",
        time(meter.from, timeZone),
        time(meter.to, timeZone),
      ]);
      if (energy.totalKwh !== null && energy.totalKwh !== undefined && energy.meters.length > 1) {
        rows.push(["Разом", number(energy.totalKwh), "", ""]);
      }
      tables.push({
        ...(period ? { period } : {}),
        title: [title, period].filter(Boolean).join(" · "),
        columns: ["Лічильник", "Спожито, kWh", "Від", "До"],
        rows,
      });
      return;
    }
    if (tool === "get_defrost_cycles") {
      // #2283 (AI-06): counts and durations from the controller's reported state; the raw states are never shown
      const defrost = (result ?? {}) as DefrostCycles;
      if (defrost.status !== "available") return;
      const period = defrost.provenance?.period?.label ?? "";
      const since = time(defrost.provenance?.boundToEquipmentSince, timeZone);
      tables.push({
        ...(period ? { period } : {}),
        title: [title, period, since ? `з ${since}` : ""].filter(Boolean).join(" · "),
        columns: ["Показник", "Значення"],
        rows: [
          ["Відтайок (зі станом контролера)", count(defrost.runCount)],
          ["Початок підтверджено", count(defrost.confirmedStarts)],
          ["Початок не видно (на межі періоду чи після розриву)", count(defrost.unconfirmedRuns)],
          ["Час у відтайці, с", count(defrost.defrostSeconds)],
          ["З виміряною тривалістю", count(defrost.measuredRuns)],
          ["Найдовша, с", count(defrost.longestRunSeconds)],
          ["Середня, с", count(defrost.averageRunSeconds)],
          ["Покриття станом, %", number(defrost.coveragePercent)],
          ["Записів", count(defrost.provenance?.recordCount)],
        ],
      });
      return;
    }
    const list = items<Statistics>(result);
    if (!list.length) return;
    // #2285 review: a sensor bound to the cabinet during the period has a shorter period of its own; each row keeps it
    const periods = list.map((item) => item.provenance?.period?.label ?? "");
    // one period for every row goes to the title; a «Період» column only when rows differ (none when no row has one)
    const perRow = !periods.every((period) => period === periods[0]);
    const shared = perRow ? "" : periods[0];
    const bound = list.some((item) => item.provenance?.boundToEquipmentSince);
    const heading = shared ? `${title} · ${shared}` : title;
    const scope = (item: Statistics, index: number): string[] => [
      ...(perRow ? [periods[index]] : []),
      ...(bound ? [time(item.provenance?.boundToEquipmentSince, timeZone)] : []),
    ];
    const scopeColumns = [...(perRow ? ["Період"] : []), ...(bound ? ["На обладнанні з"] : [])];
    const sharedPeriod = shared ? { period: shared } : {};
    if (tool === "get_data_quality") {
      tables.push({
        ...sharedPeriod,
        title: heading,
        columns: [
          "Датчик",
          ...scopeColumns,
          "Записів",
          "Достовірних",
          "Недостовірних",
          "Покриття, %",
          "Пропусків",
          "Пропуски, с",
        ],
        rows: list.map((item, index) => [
          sensor(item),
          ...scope(item, index),
          count(item.provenance?.recordCount),
          count(item.validCount),
          count(item.invalidCount),
          number(item.provenance?.coveragePercent),
          count(item.provenance?.gapCount),
          count(item.provenance?.gapTotalSeconds),
        ]),
      });
    } else {
      tables.push({
        ...sharedPeriod,
        title: heading,
        columns: [
          "Датчик",
          ...scopeColumns,
          "Мін",
          "Макс",
          "Середнє",
          "Одиниця",
          "Записів",
          "Покриття, %",
          "Пропусків",
        ],
        rows: list.map((item, index) => [
          sensor(item),
          ...scope(item, index),
          number(item.minimum),
          number(item.maximum),
          number(item.average),
          unitText(item.unit),
          count(item.provenance?.recordCount),
          number(item.provenance?.coveragePercent),
          count(item.provenance?.gapCount),
        ]),
      });
    }
  });
  return tables;
}

const TEXT_COLUMNS: ReadonlySet<string> = new Set([
  "Датчик",
  "Показник",
  "Контур",
  "Величина",
  "Станом на",
  "Одиниця",
  "Стан",
  "Виміряно",
  "Період",
  "На обладнанні з",
]);

const NUMERIC = /^-?\d+(?:\.\d+)?$/u;

/** One CSV cell: quoted when needed, and a text that a spreadsheet would run as a formula is neutralised. */
/** A text a spreadsheet would run as a formula gets a leading apostrophe; genuine numbers stay numbers. */
function neutralised(value: string): string {
  return !NUMERIC.test(value) && /^[=+\-@\t\r]/u.test(value) ? `'${value}` : value;
}

function csvCell(value: string): string {
  const safe = neutralised(value);
  return /[",\n\r;]/u.test(safe) ? `"${safe.replace(/"/gu, '""')}"` : safe;
}

/** A table as CSV lines (comma-separated). */
export function tableToCsv(table: EvidenceTable): string {
  return [table.columns, ...table.rows].map((row) => row.map(csvCell).join(",")).join("\r\n");
}

/**
 * The tables of an answer as one CSV file: UTF-8 with a BOM, so spreadsheets read Cyrillic; each table under its title,
 * separated by an empty line.
 */
export function tablesToCsv(tables: readonly EvidenceTable[], notice: string | null = null): string {
  const blocks = tables.map((table) => `${csvCell(table.title)}\r\n${tableToCsv(table)}`);
  // a draft conclusion's warning travels with its data (threat model T11)
  if (notice) blocks.unshift(csvCell(notice));
  return `\uFEFF${blocks.join("\r\n\r\n")}\r\n`;
}

/** A table as tab-separated text for the clipboard (pastes into a spreadsheet as cells), under its title. */
export function tableToText(table: EvidenceTable): string {
  return (
    [[table.title], table.columns, ...table.rows]
      // #2285 review: pasted cells are neutralised like CSV cells (a sensor label «=1+1» stays text)
      .map((row) => row.map((cell) => neutralised(cell.replace(/[\t\r\n]+/gu, " ").trimStart())).join("\t"))
      .join("\n")
  );
}

/**
 * The rows of a worksheet: a sheet name is short, so a shared period is kept in the cells of every row (#2285 review).
 */
export function sheetRows(table: EvidenceTable): string[][] {
  return table.period
    ? [["Період", ...table.columns], ...table.rows.map((row) => [table.period as string, ...row])]
    : [table.columns, ...table.rows];
}

/** Every table of an answer as one XLSX workbook, through the existing writer. */
export function tablesToXlsx(
  tables: readonly EvidenceTable[],
  created: Date = new Date(),
  notice: string | null = null,
): Uint8Array {
  const sheets: XlsxSheet[] = tables.map((table, index) => ({
    name: `${index + 1} ${table.title}`.slice(0, 31),
    rows: sheetRows(table),
    numericColumns: new Set(table.columns.filter((column) => !TEXT_COLUMNS.has(column))),
  }));
  // a draft conclusion's warning is the first sheet of its workbook (threat model T11)
  if (notice) sheets.unshift({ name: "Примітка", rows: [["Примітка"], [notice]] });
  return createXlsx(sheets, created);
}

/** «assistant-2026-12-11-1400» — no names or identifiers of the user. */
export function evidenceFilename(extension: "csv" | "xlsx", now: Date = new Date()): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  const stamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}`;
  return `assistant-${stamp}.${extension}`;
}

/**
 * The cabinet whose monitoring charts back the answer. A sensor named without its cabinet is searched cabinet by
 * cabinet and the search stops where it is found, so the answer's cabinet is the one of the last read, not the first.
 */
export function chartEquipmentId(reply: Pick<AssistantReply, "evidence" | "mode">): string | null {
  if (reply.mode !== "answer") return null;
  for (const { tool, params } of [...reply.evidence].reverse()) {
    if (tool === "list_equipment") continue;
    const id = params.equipmentId;
    if (typeof id === "string" && id) return id;
  }
  return null;
}

/** The warning a draft conclusion carries wherever it goes: on the page, in the clipboard and in exports. */
export const DRAFT_CONCLUSION_NOTICE =
  "Чернетка інженерного висновку. Це не затверджений протокол: перевірте дані й затвердьте висновок окремо.";

/** The answer as copied: a draft conclusion keeps its warning (#2285 review, threat model T11). */
export function answerTextForCopy(reply: Pick<AssistantReply, "plan" | "mode" | "text">): string {
  return isDraftConclusion(reply) ? `${DRAFT_CONCLUSION_NOTICE}\n\n${reply.text}` : reply.text;
}

/** A conclusion is a draft for an engineer, never an approved protocol. */
export function isDraftConclusion(reply: Pick<AssistantReply, "plan" | "mode">): boolean {
  return reply.mode === "answer" && reply.plan.intent === "conclusion";
}
