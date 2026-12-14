"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { AlertTriangle, Ban, CheckCircle2, Copy, Download, Info, LineChart } from "lucide-react";

import { replySource, replyStatus, type ReplyTone } from "@/features/assistant/client/assistant-dialogue";
import {
  answerTextForCopy,
  chartEquipmentId,
  DRAFT_CONCLUSION_NOTICE,
  evidenceFilename,
  evidenceTables,
  isDraftConclusion,
  tablesToCsv,
  tablesToXlsx,
  tableToText,
  type EvidenceTable,
} from "@/features/assistant/client/assistant-evidence";
import { answerChart } from "@/features/assistant/client/assistant-chart";
import type { AssistantReply } from "@/features/assistant/orchestration/orchestrate";
import { XLSX_MEDIA_TYPE } from "@/features/export/dashboard-xlsx";
import { triggerBrowserBlobDownload } from "@/features/live-dashboards/browser-download";

import { AssistantAnswerChart } from "./assistant-answer-chart";

const TONE: Record<ReplyTone, { icon: typeof Info; className: string }> = {
  ok: { icon: CheckCircle2, className: "border-emerald-300/20 text-emerald-200" },
  info: { icon: Info, className: "border-cyan-300/20 text-cyan-200" },
  warning: { icon: AlertTriangle, className: "border-amber-300/20 text-amber-200" },
  blocked: { icon: Ban, className: "border-red-300/20 text-red-200" },
};

const TOOL_LABEL: Record<string, string> = {
  list_equipment: "Перелік обладнання",
  get_current_readings: "Поточні показання",
  get_temperature_statistics: "Статистика температури",
  get_pressure_statistics: "Статистика тиску",
  get_data_quality: "Якість даних",
  get_active_alerts: "Активні тривоги",
  get_alert_history: "Історія тривог",
  compare_periods: "Порівняння періодів",
  get_compressor_runtime: "Робочий час компресора",
  get_defrost_cycles: "Цикли відтайки",
  get_energy_consumption: "Споживання енергії",
  get_refrigeration_metrics: "Термодинаміка контуру",
  get_refrigeration_metrics_period: "Термодинаміка контуру за період",
  count_temperature_samples: "Кількість замірів температури",
};

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

function EvidenceTableView({ table }: { table: EvidenceTable }) {
  return (
    <figure className="grid min-w-0 gap-1" data-testid="assistant-evidence-table">
      <figcaption className="text-xs font-medium text-slate-300">{table.title}</figcaption>
      <div className="max-w-full overflow-x-auto rounded-xl border border-white/[0.08]">
        <table className="w-full text-xs tabular-nums">
          <thead className="bg-white/[0.04] text-slate-400">
            <tr>
              {table.columns.map((column) => (
                <th key={column} scope="col" className="px-2 py-1 text-left font-medium whitespace-nowrap">
                  {column}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {table.rows.map((row, index) => (
              <tr key={index} className="border-t border-white/[0.06] text-slate-200">
                {row.map((cell, column) => (
                  <td key={column} className="px-2 py-1 whitespace-nowrap">
                    {cell || "—"}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </figure>
  );
}

/**
 * #2284 (AI-07): one answer of the assistant: its state in words and an icon, where it came from (a generated
 * explanation is always named), the text, and which read tools it used. #2285 (AI-08): the tool results as tables,
 * copy, CSV and XLSX of those tables, the cabinet's monitoring charts, and a conclusion marked as a draft.
 */
export function AssistantReplyCard({ reply }: { reply: AssistantReply }) {
  const status = replyStatus(reply);
  const source = replySource(reply);
  const tone = TONE[status.tone];
  const Icon = tone.icon;
  const tools = [...new Set(reply.evidence.map((item) => item.tool))];
  const tables = useMemo(() => evidenceTables(reply), [reply]);
  const chart = useMemo(() => answerChart(reply), [reply]);
  const equipmentId = chartEquipmentId(reply);
  const draft = isDraftConclusion(reply);
  const [notice, setNotice] = useState<string | null>(null);
  const copy = async (text: string, what: string) => {
    setNotice(
      (await copyText(text))
        ? `${what} скопійовано.`
        : "Не вдалося скопіювати: виділіть текст і скопіюйте вручну.",
    );
  };
  const draftNotice = draft ? DRAFT_CONCLUSION_NOTICE : null;
  const download = (kind: "csv" | "xlsx") => {
    const blob =
      kind === "csv"
        ? new Blob([tablesToCsv(tables, draftNotice)], { type: "text/csv;charset=utf-8" })
        : new Blob([tablesToXlsx(tables, new Date(), draftNotice) as BlobPart], { type: XLSX_MEDIA_TYPE });
    triggerBrowserBlobDownload({ blob, filename: evidenceFilename(kind) });
  };
  return (
    <div
      className="grid gap-2 rounded-2xl border border-white/[0.08] bg-[#091a31]/95 p-3 text-sm"
      data-testid="assistant-reply"
      data-mode={reply.mode}
      data-source={reply.source}
    >
      <div className="flex flex-wrap items-center gap-2">
        <span
          className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-xs ${tone.className}`}
          data-testid="assistant-reply-status"
        >
          <Icon className="h-3.5 w-3.5" aria-hidden="true" />
          {status.label}
        </span>
        {source ? <span className="text-xs text-slate-400">{source}</span> : null}
      </div>
      {draft ? (
        <p
          className="flex items-start gap-2 rounded-xl border border-amber-300/20 bg-amber-400/[0.06] px-3 py-2 text-xs text-amber-100"
          data-testid="assistant-draft-conclusion"
        >
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          {DRAFT_CONCLUSION_NOTICE}
        </p>
      ) : null}
      <p className="leading-6 whitespace-pre-wrap text-slate-100" data-testid="assistant-reply-text">
        {reply.text}
      </p>
      {chart ? <AssistantAnswerChart chart={chart} /> : null}
      {tables.map((table, index) => (
        <EvidenceTableView key={index} table={table} />
      ))}
      {reply.mode === "answer" ? (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <button
            type="button"
            className="secondary-button gap-1.5"
            onClick={() => void copy(answerTextForCopy(reply), "Відповідь")}
          >
            <Copy className="h-3.5 w-3.5" aria-hidden="true" />
            Копіювати відповідь
          </button>
          {tables.length ? (
            <>
              <button
                type="button"
                className="secondary-button gap-1.5"
                onClick={() => void copy(tables.map(tableToText).join("\n\n"), "Таблицю")}
              >
                <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                Копіювати таблицю
              </button>
              <button type="button" className="secondary-button gap-1.5" onClick={() => download("csv")}>
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                CSV
              </button>
              <button type="button" className="secondary-button gap-1.5" onClick={() => download("xlsx")}>
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                XLSX
              </button>
            </>
          ) : null}
          {equipmentId ? (
            <Link
              href={`/refrigeration/${encodeURIComponent(equipmentId)}?tab=graphs`}
              className="secondary-button gap-1.5"
            >
              <LineChart className="h-3.5 w-3.5" aria-hidden="true" />
              Графіки вітрини
            </Link>
          ) : null}
          {notice ? (
            <span role="status" className="text-slate-400">
              {notice}
            </span>
          ) : null}
        </div>
      ) : null}
      {tools.length ? (
        <details className="text-xs text-slate-400">
          <summary className="cursor-pointer select-none">Джерела даних ({tools.length})</summary>
          <ul className="mt-1 list-disc pl-5">
            {tools.map((tool) => (
              <li key={tool}>{TOOL_LABEL[tool] ?? tool}</li>
            ))}
          </ul>
        </details>
      ) : null}
    </div>
  );
}
