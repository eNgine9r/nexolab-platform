"use client";

import { ChevronLeft, ChevronRight, RefreshCw } from "lucide-react";
import { useEffect, useState } from "react";
import { createSessionApiClient } from "@/lib/sessions/api-client";
import { savedProgram } from "@/lib/sessions/door-program";
import type { LaboratorySession, SessionPage, SessionState } from "@/lib/sessions/types";
import { SESSION_STATE_LABELS } from "@/lib/sessions/view-model";

const size = 25;
const field =
  "w-full min-w-0 rounded-lg border border-white/15 bg-[#0b203b] px-2.5 py-2 text-xs text-white focus-visible:outline-2 focus-visible:outline-cyan-300";
const icon = "secondary-button shrink-0";
type Props = {
  organizationId: string;
  selected: string | null;
  locked: boolean;
  onPick: (id: string) => void;
  revision: number;
};

export function matchesScope(s: LaboratorySession, organizationId: string) {
  return (
    s.organization_id === organizationId &&
    typeof s.id === "string" &&
    Boolean(s.id) &&
    typeof s.session_number === "string" &&
    !!s.session_number.trim() &&
    typeof s.title === "string" &&
    typeof s.test_object === "string" &&
    Object.hasOwn(SESSION_STATE_LABELS, s.state)
  );
}

export function DoorSessionPicker({ organizationId, selected, locked, onPick, revision }: Props) {
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<SessionState | "">("");
  const [offset, setOffset] = useState(0);
  const [retry, setRetry] = useState(0);
  const key = JSON.stringify([organizationId, filter, offset, retry, revision]);
  const [result, setResult] = useState<{ key: string; page: SessionPage | null }>();
  const page = result?.key === key ? result.page : undefined;

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const api = createSessionApiClient({
          organizationId,
          fetch: (input, init) => fetch(input, { ...init, cache: "no-store" }),
        });
        const page = await api.listSessions(
          { state: filter || undefined, limit: size, offset },
          controller.signal,
        );
        if (
          !Array.isArray(page.items) ||
          page.items.some((s) => !matchesScope(s, organizationId)) ||
          (page.next_offset !== null &&
            (!Number.isSafeInteger(page.next_offset) || page.next_offset <= offset))
        )
          throw new Error("Unexpected session page");
        if (!controller.signal.aborted) setResult({ key, page });
      } catch {
        if (!controller.signal.aborted) setResult({ key, page: null });
      }
    }
    void load();
    return () => controller.abort();
  }, [key, organizationId, filter, offset]);
  const query = search.trim().toLocaleLowerCase("uk-UA");
  const matches = page?.items.filter((s) =>
    [s.session_number, s.title, s.test_object].some((v) => v.toLocaleLowerCase("uk-UA").includes(query)),
  );

  return (
    <section className="panel min-w-0 space-y-3 p-3 text-xs text-slate-300 sm:p-4" aria-label="Вибір сесії">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-white">Сесії випробувань</h2>
        <button
          type="button"
          aria-label="Оновити список сесій"
          disabled={locked || page === undefined}
          className={icon}
          onClick={() => setRetry((n) => n + 1)}
        >
          <RefreshCw className="size-4" aria-hidden />
        </button>
      </div>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-1">
        <input
          type="search"
          aria-label="Пошук на цій сторінці"
          placeholder="Пошук на цій сторінці"
          className={field}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <select
          aria-label="Стан сесії"
          value={filter}
          className={field}
          onChange={(e) => {
            setOffset(0);
            setFilter(e.target.value as SessionState | "");
          }}
        >
          <option value="">Усі стани</option>
          {Object.entries(SESSION_STATE_LABELS).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </div>
      {page === undefined ? (
        <p role="status">Завантажуємо сесії…</p>
      ) : !page ? (
        <p role="alert" className="text-amber-200">
          Не вдалося отримати сесії. Оновіть список.
        </p>
      ) : !matches?.length ? (
        <p role="status">
          {page.items.length ? "На цій сторінці збігів немає." : "Сесій за цими умовами немає."}
        </p>
      ) : (
        <div className="grid max-h-52 gap-1.5 overflow-y-auto sm:max-h-64 xl:max-h-96">
          {matches.map((s) => {
            const plan = savedProgram(s);
            return (
              <button
                type="button"
                key={s.id}
                data-testid={`door-target-${s.id}`}
                aria-pressed={selected === s.id}
                disabled={locked}
                className="min-w-0 space-y-1 rounded-xl border border-white/10 bg-white/[0.02] p-3 text-left wrap-anywhere hover:bg-white/[0.06] aria-pressed:border-cyan-300/60 aria-pressed:bg-cyan-400/10"
                onClick={() => onPick(s.id)}
              >
                <span className="flex flex-wrap items-baseline justify-between gap-1">
                  <strong className="text-white">{s.session_number}</strong>
                  <span className="text-[11px] text-slate-300">{SESSION_STATE_LABELS[s.state]}</span>
                </span>
                <span className="block text-slate-300">{s.title || s.test_object}</span>
                {plan && (
                  <span className="block text-[11px] text-cyan-200">
                    {plan.mode} · дверей {plan.door_count} · {plan.test_duration_hours} год
                  </span>
                )}
              </button>
            );
          })}
        </div>
      )}
      {(offset > 0 || page?.next_offset != null) && (
        <div className="flex items-center justify-between">
          <button
            type="button"
            className={icon}
            aria-label="Попередня сторінка"
            disabled={!offset}
            onClick={() => setOffset(Math.max(0, offset - size))}
          >
            <ChevronLeft className="size-4" aria-hidden />
          </button>
          <span>Сторінка {Math.floor(offset / size) + 1}</span>
          <button
            type="button"
            className={icon}
            aria-label="Наступна сторінка"
            disabled={page?.next_offset == null}
            onClick={() => {
              if (page?.next_offset != null) setOffset(page.next_offset);
            }}
          >
            <ChevronRight className="size-4" aria-hidden />
          </button>
        </div>
      )}
    </section>
  );
}
