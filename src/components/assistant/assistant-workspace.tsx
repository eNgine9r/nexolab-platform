"use client";

import { useId, useState, type FormEvent, type KeyboardEvent } from "react";
import { AlertTriangle, Bot, Info, Plus, Send, Square } from "lucide-react";

import {
  equipmentOptionLabel,
  MAX_QUESTION_LENGTH,
  PERIOD_CHOICES,
  suggestedQuestions,
  withPeriod,
} from "@/features/assistant/client/assistant-dialogue";
import {
  useAssistantDialogue,
  type CredentialProviderFactory,
  type ToolRunnerFactory,
} from "@/features/assistant/client/use-assistant-dialogue";

import { useDisplayTimeZone } from "@/hooks/use-display-time-zone";

import { runtimeStatusText } from "@/features/assistant/client/runtime-client";

import { AssistantReplyCard } from "./assistant-reply-card";

/**
 * #2284 (AI-07): the dialogue of the «AI Асистент» page: equipment and period selectors, suggested questions, the
 * dialogue, the input with send and stop, and a new dialogue. Mounted per user and organization.
 */
export function AssistantWorkspace({
  permissions,
  organizationId,
  initialEquipmentId,
  createRunner,
  credentialProvider,
  runtimeFetch,
}: {
  permissions: readonly string[];
  organizationId: string | null;
  initialEquipmentId: string | null;
  createRunner?: ToolRunnerFactory;
  credentialProvider?: CredentialProviderFactory;
  runtimeFetch?: typeof fetch;
}) {
  const displayTimeZone = useDisplayTimeZone();
  const dialogue = useAssistantDialogue({
    organizationId,
    initialEquipmentId,
    createRunner,
    credentialProvider,
    // #2453 review: calendar words are read in the operator's display time zone
    timeZone: displayTimeZone,
    // #2442: the full page shows the local model's real state as soon as it opens
    readRuntimeOnOpen: true,
    runtimeFetch,
  });
  const [question, setQuestion] = useState("");
  const equipmentFieldId = useId();
  const questionFieldId = useId();
  const suggestions = suggestedQuestions(permissions);

  const send = (text: string) => {
    if (!text.trim() || dialogue.pending) return;
    void dialogue.ask(text);
    setQuestion("");
  };
  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    send(question);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    // Enter sends, Shift+Enter starts a new line
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      send(question);
    }
  };

  return (
    <div className="mx-auto grid w-full max-w-4xl min-w-0 gap-3" data-testid="assistant-workspace">
      <section
        className="rounded-2xl border border-white/[0.08] bg-[#091a31]/90 p-4"
        aria-label="Стан асистента"
      >
        <div className="flex items-start gap-3">
          <Bot className="mt-0.5 h-5 w-5 shrink-0 text-cyan-200" aria-hidden="true" />
          <div className="min-w-0 text-sm leading-6">
            <p className="font-semibold text-white">
              {dialogue.runtimeStatus?.state === "ready"
                ? "Локальна модель готова"
                : "Локальна модель не підключена"}
            </p>
            <p className="text-slate-400" data-testid="assistant-status">
              {runtimeStatusText(dialogue.runtimeStatus)} Асистент лише читає дані: він не керує обладнанням і
              не змінює налаштувань.
            </p>
          </div>
        </div>
      </section>

      <section
        className="grid gap-3 rounded-2xl border border-white/[0.08] bg-[#091a31]/90 p-4"
        aria-label="Контекст запиту"
      >
        <div className="flex flex-wrap items-end gap-3">
          <div className="grid min-w-0 flex-1 gap-1">
            <label htmlFor={equipmentFieldId} className="text-xs text-slate-400">
              Обладнання
            </label>
            <select
              id={equipmentFieldId}
              className="min-w-0 rounded-xl border border-white/10 bg-[#06142a] px-3 py-2 text-sm text-slate-100"
              value={dialogue.selectedEquipment?.id ?? ""}
              onChange={(event) => dialogue.selectEquipment(event.target.value || null)}
              disabled={dialogue.equipmentState !== "ready"}
            >
              <option value="">
                {dialogue.equipmentState === "loading"
                  ? "Завантаження переліку…"
                  : dialogue.equipmentState === "error"
                    ? "Перелік обладнання недоступний"
                    : "Не вибрано: назвіть обладнання в запитанні"}
              </option>
              {dialogue.equipment.map((item) => (
                <option key={item.id} value={item.id}>
                  {equipmentOptionLabel(item, dialogue.equipment)}
                </option>
              ))}
            </select>
          </div>
          <button
            type="button"
            className="secondary-button gap-2"
            onClick={() => {
              dialogue.newDialogue();
              setQuestion("");
            }}
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            Новий діалог
          </button>
        </div>
        <div className="grid gap-1">
          <p className="text-xs text-slate-400" id={`${questionFieldId}-periods`}>
            Період (додається до запитання)
          </p>
          <div className="flex flex-wrap gap-2" role="group" aria-labelledby={`${questionFieldId}-periods`}>
            {PERIOD_CHOICES.map((choice) => (
              <button
                key={choice.id}
                type="button"
                className="rounded-full border border-white/10 px-3 py-1 text-xs text-slate-200 hover:border-cyan-300/30"
                onClick={() => setQuestion((current) => withPeriod(current, choice))}
              >
                {choice.label}
              </button>
            ))}
          </div>
        </div>
        {suggestions.length ? (
          <div className="grid gap-1">
            <p className="text-xs text-slate-400" id={`${questionFieldId}-suggestions`}>
              Приклади запитань
            </p>
            <div
              className="flex flex-wrap gap-2"
              role="group"
              aria-labelledby={`${questionFieldId}-suggestions`}
            >
              {suggestions.map((text) => (
                <button
                  key={text}
                  type="button"
                  className="rounded-xl border border-cyan-300/15 bg-cyan-400/[0.06] px-3 py-1.5 text-left text-xs text-cyan-50 hover:bg-cyan-400/10 disabled:opacity-50"
                  disabled={dialogue.pending}
                  onClick={() => send(text)}
                >
                  {text}
                </button>
              ))}
            </div>
          </div>
        ) : null}
      </section>

      <section className="grid gap-3" aria-label="Діалог" aria-live="polite" data-testid="assistant-dialogue">
        {dialogue.entries.length === 0 ? (
          <p className="flex items-start gap-2 rounded-2xl border border-dashed border-white/10 p-4 text-sm text-slate-400">
            <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            Запитайте про поточні показання, статистику за період, пропуски даних, порівняння періодів чи
            активні тривоги.
          </p>
        ) : null}
        {dialogue.entries.map((entry) => (
          <article key={entry.id} className="grid gap-2" data-testid="assistant-entry">
            <p className="ml-auto max-w-[85%] rounded-2xl rounded-br-sm bg-blue-500/20 px-3 py-2 text-sm whitespace-pre-wrap text-white">
              {entry.question}
            </p>
            {entry.pending ? (
              <p className="text-sm text-slate-400" role="status">
                Асистент читає дані…
              </p>
            ) : entry.error ? (
              <p
                className="flex items-start gap-2 rounded-2xl border border-amber-300/20 bg-amber-400/[0.06] p-3 text-sm text-amber-100"
                data-testid="assistant-error"
              >
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                {entry.error}
              </p>
            ) : entry.reply ? (
              <AssistantReplyCard reply={entry.reply} />
            ) : null}
          </article>
        ))}
      </section>

      <form
        className="grid gap-2 rounded-2xl border border-white/[0.08] bg-[#091a31]/90 p-3"
        onSubmit={onSubmit}
      >
        <label htmlFor={questionFieldId} className="text-xs text-slate-400">
          Запитання
        </label>
        <textarea
          id={questionFieldId}
          className="min-h-[72px] w-full resize-y rounded-xl border border-white/10 bg-[#06142a] px-3 py-2 text-sm text-slate-100"
          value={question}
          maxLength={MAX_QUESTION_LENGTH}
          placeholder="Наприклад: яка максимальна температура вітрини за добу?"
          onChange={(event) => setQuestion(event.target.value)}
          onKeyDown={onKeyDown}
        />
        <div className="flex flex-wrap items-center justify-end gap-2">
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
    </div>
  );
}
