import { AlertTriangle, Ban, CheckCircle2, Info } from "lucide-react";

import { replySource, replyStatus, type ReplyTone } from "@/features/assistant/client/assistant-dialogue";
import type { AssistantReply } from "@/features/assistant/orchestration/orchestrate";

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
};

/**
 * #2284 (AI-07): one answer of the assistant: its state in words and an icon, where it came from (a generated
 * explanation is always named), the text, and which read tools it used.
 */
export function AssistantReplyCard({ reply }: { reply: AssistantReply }) {
  const status = replyStatus(reply);
  const source = replySource(reply);
  const tone = TONE[status.tone];
  const Icon = tone.icon;
  const tools = [...new Set(reply.evidence.map((item) => item.tool))];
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
      <p className="leading-6 whitespace-pre-wrap text-slate-100" data-testid="assistant-reply-text">
        {reply.text}
      </p>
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
