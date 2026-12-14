"use client";

import Link from "next/link";
import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { AlertTriangle, Bot, Info, Maximize2, Plus, Send, Square, X } from "lucide-react";

import { MAX_QUESTION_LENGTH } from "@/features/assistant/client/assistant-dialogue";
import { runtimeStatusText } from "@/features/assistant/client/runtime-client";
import {
  useAssistantDialogue,
  type CredentialProviderFactory,
  type ToolRunnerFactory,
} from "@/features/assistant/client/use-assistant-dialogue";
import { contextChips, contextKey, hasUsableContext } from "@/features/assistant/context/page-context";
import { usePageContext } from "@/features/assistant/context/page-context-store";
import { useDisplayTimeZone } from "@/hooks/use-display-time-zone";

import { AssistantReplyCard } from "./assistant-reply-card";

export type AssistantPanelProps = {
  id: string;
  organizationId: string | null;
  permissions: readonly string[];
  onClose: () => void;
  /** Tests replace the tool runner; the page uses the read-only tools. */
  createRunner?: ToolRunnerFactory;
  /** Tests replace the credential provider; the page uses the runtime one. */
  credentialProvider?: CredentialProviderFactory;
};

/** Questions the panel offers for the page the operator is on; they name nothing the page does not show. */
function pageSuggestions(hasEquipment: boolean, hasRange: boolean): string[] {
  if (hasEquipment && hasRange) {
    return [
      "Проаналізуй ці дані",
      "Яка мінімальна і максимальна температура?",
      "Скільки замірів було вище 8 °C?",
      "Побудуй графік температури",
    ];
  }
  if (hasEquipment) {
    return ["Яка зараз температура?", "Що тут не так?", "Яка якість даних датчиків за добу?"];
  }
  return ["Які зараз активні тривоги?"];
}

/**
 * #2441 (AI UX): the side panel of the assistant on any authorised page. It uses what the page shows — its cabinet and
 * displayed period — unless the operator turns that off; it reads nothing before the first question; an answer that
 * arrives after the page changed is labelled with the context it was asked in. The full page stays at `/assistant`.
 */
export function AssistantPanel({
  id,
  organizationId,
  permissions,
  onClose,
  createRunner,
  credentialProvider,
}: AssistantPanelProps) {
  const displayTimeZone = useDisplayTimeZone();
  const dialogue = useAssistantDialogue({
    organizationId,
    createRunner,
    credentialProvider,
    lazyEquipment: true,
    timeZone: displayTimeZone,
  });
  const page = usePageContext();
  const [usePage, setUsePage] = useState(true);
  const [question, setQuestion] = useState("");
  const titleId = useId();
  const questionId = useId();
  const usePageId = useId();
  const input = useRef<HTMLTextAreaElement>(null);
  const context = usePage ? page : null;
  const currentKey = contextKey(context);
  const usable = context ? hasUsableContext(context) : false;
  const canReadTelemetry = permissions.includes("telemetry.read");

  // the question field is where the operator starts
  useEffect(() => {
    input.current?.focus();
  }, []);

  // Escape closes the panel from anywhere on the page, unless a dialog of the page itself handles it first
  useEffect(() => {
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented) onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  const send = (text: string) => {
    if (!text.trim() || dialogue.pending) return;
    void dialogue.ask(text, context);
    setQuestion("");
  };
  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    send(question);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      send(question);
    }
  };
  const clearContext = () => {
    setUsePage(false);
    dialogue.newDialogue();
  };
  const fullPage = context?.equipmentId
    ? `/assistant?equipment=${encodeURIComponent(context.equipmentId)}`
    : "/assistant";

  return (
    <aside
      id={id}
      role="dialog"
      aria-modal="false"
      aria-labelledby={titleId}
      data-testid="assistant-panel"
      className="fixed inset-y-0 right-0 z-50 flex w-full max-w-full flex-col border-l border-white/10 bg-[#06142a] text-slate-100 shadow-2xl shadow-black/50 sm:w-[440px]"
    >
      <header className="flex items-center gap-2 border-b border-white/10 px-4 py-3">
        <Bot className="h-5 w-5 shrink-0 text-cyan-200" aria-hidden="true" />
        <h2 id={titleId} className="min-w-0 flex-1 truncate text-base font-semibold text-white">
          AI Асистент
        </h2>
        <Link
          href={fullPage}
          className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs text-slate-300 hover:bg-white/5"
        >
          <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />
          Повна сторінка
        </Link>
        <button
          type="button"
          className="rounded-lg p-1.5 text-slate-300 hover:bg-white/5"
          aria-label="Закрити AI Асистента"
          onClick={onClose}
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </header>

      <section className="grid gap-2 border-b border-white/10 px-4 py-3" aria-label="Контекст сторінки">
        <div className="flex items-center gap-2 text-sm">
          <input
            id={usePageId}
            type="checkbox"
            className="h-4 w-4"
            checked={usePage}
            onChange={(event) => {
              setUsePage(event.target.checked);
              // #2453 review: turning the page on or off never lets a follow-up keep the other context's cabinet or period
              dialogue.forgetContext();
            }}
          />
          <label htmlFor={usePageId} className="text-slate-200">
            Враховувати цю сторінку
          </label>
          <button
            type="button"
            className="ml-auto rounded-lg px-2 py-1 text-xs text-slate-300 hover:bg-white/5"
            onClick={clearContext}
          >
            Очистити контекст
          </button>
        </div>
        {context ? (
          <ul
            className="flex flex-wrap gap-1.5"
            aria-label="Що асистент бере зі сторінки"
            data-testid="assistant-context"
          >
            {contextChips(context).map((chip, index) => (
              <li
                key={`${index}:${chip}`}
                className="max-w-full truncate rounded-full border border-cyan-300/20 bg-cyan-400/[0.06] px-2.5 py-0.5 text-xs text-cyan-50"
              >
                {chip}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-xs text-slate-400">
            Сторінку не враховано: назвіть обладнання й період у запитанні.
          </p>
        )}
        {context?.filters.device && !context.equipmentId ? (
          <p className="flex items-start gap-1.5 text-xs text-amber-200" data-testid="assistant-device-note">
            <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            На графіку вибрано пристрій «{context.filters.device}». Асистент відповідає про вітрини й датчики,
            а не про пристрій: назвіть вітрину чи датчик у запитанні.
          </p>
        ) : null}
        {context && !usable ? (
          <p className="flex items-start gap-1.5 text-xs text-slate-400">
            <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            На цій сторінці не вибрано обладнання чи періоду. Назвіть їх у запитанні; асистент нічого не
            підставляє.
          </p>
        ) : null}
        <p className="text-xs text-slate-500" data-testid="assistant-panel-status">
          {/* #2442: the model's state is read with the first question, never before */}
          {dialogue.runtimeStatus
            ? runtimeStatusText(dialogue.runtimeStatus)
            : "Швидкий режим: розрахунки за даними NEXOLAB, без мовної моделі й без інтернету. Лише читання."}
        </p>
      </section>

      <section
        className="grid min-h-0 flex-1 content-start gap-3 overflow-y-auto px-4 py-3"
        aria-label="Діалог"
        aria-live="polite"
        data-testid="assistant-panel-dialogue"
      >
        {dialogue.entries.length === 0 && canReadTelemetry ? (
          <div className="grid gap-1.5">
            <p className="text-xs text-slate-400">Приклади для цієї сторінки</p>
            <div className="flex flex-wrap gap-1.5">
              {pageSuggestions(Boolean(context?.equipmentId), Boolean(context?.range)).map((text) => (
                <button
                  key={text}
                  type="button"
                  className="rounded-xl border border-cyan-300/15 bg-cyan-400/[0.06] px-2.5 py-1 text-left text-xs text-cyan-50 hover:bg-cyan-400/10"
                  onClick={() => send(text)}
                >
                  {text}
                </button>
              ))}
            </div>
          </div>
        ) : null}
        {dialogue.entries.map((entry) => {
          // an answer for another page or period than the one shown now says so
          const stale = entry.context !== undefined && entry.context.key !== currentKey;
          return (
            <article key={entry.id} className="grid gap-2" data-testid="assistant-panel-entry">
              <p className="ml-auto max-w-[90%] rounded-2xl rounded-br-sm bg-blue-500/20 px-3 py-2 text-sm whitespace-pre-wrap text-white">
                {entry.question}
              </p>
              {stale && entry.context ? (
                <p className="text-xs text-amber-200" data-testid="assistant-stale-context">
                  Відповідь для попереднього контексту: {entry.context.chips.join(" · ")}
                </p>
              ) : null}
              {entry.pending ? (
                <p className="text-sm text-slate-400" role="status">
                  Асистент читає дані…
                </p>
              ) : entry.error ? (
                <p className="flex items-start gap-2 rounded-2xl border border-amber-300/20 bg-amber-400/[0.06] p-3 text-sm text-amber-100">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                  {entry.error}
                </p>
              ) : entry.reply ? (
                <AssistantReplyCard reply={entry.reply} />
              ) : null}
            </article>
          );
        })}
      </section>

      <form className="grid gap-2 border-t border-white/10 px-4 py-3" onSubmit={onSubmit}>
        <label htmlFor={questionId} className="sr-only">
          Запитання
        </label>
        <textarea
          ref={input}
          id={questionId}
          className="min-h-[64px] w-full resize-y rounded-xl border border-white/10 bg-[#091a31] px-3 py-2 text-sm text-slate-100"
          value={question}
          maxLength={MAX_QUESTION_LENGTH}
          placeholder="Наприклад: проаналізуй ці дані"
          onChange={(event) => setQuestion(event.target.value)}
          onKeyDown={onKeyDown}
        />
        <div className="flex flex-wrap items-center justify-end gap-2">
          <button
            type="button"
            className="secondary-button mr-auto gap-2"
            onClick={() => {
              dialogue.newDialogue();
              setQuestion("");
            }}
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            Новий діалог
          </button>
          {dialogue.pending ? (
            <button type="button" className="secondary-button gap-2" onClick={dialogue.stop}>
              <Square className="h-4 w-4" aria-hidden="true" />
              Зупинити
            </button>
          ) : null}
          <button
            type="submit"
            className="inline-flex items-center gap-2 rounded-xl bg-blue-500 px-4 py-2 text-sm font-medium text-white hover:bg-blue-400 disabled:opacity-50"
            disabled={dialogue.pending || !question.trim()}
          >
            <Send className="h-4 w-4" aria-hidden="true" />
            Надіслати
          </button>
        </div>
      </form>
    </aside>
  );
}
