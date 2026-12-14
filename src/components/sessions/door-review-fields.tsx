"use client";

import { ChevronDown } from "lucide-react";
import { type DoorProgram, type DoorReview } from "@/lib/sessions/door-program";

const off: DoorReview = { debug_10x: false, start_local: "", light_delay_minutes: null };
const input =
  "min-h-10 w-full min-w-0 rounded-lg border border-slate-400/25 bg-[#0b203b] px-2 py-1.5 text-sm text-white disabled:text-slate-300";
const toggle = "size-4 shrink-0 accent-cyan-400";
const awaitingSelection = "incomplete";
export function DoorReviewFields({
  value,
  edit,
  disabled,
}: {
  value: DoorProgram;
  edit: (next: DoorProgram) => void;
  disabled: boolean;
}) {
  const options = value.review ?? off;
  const start = options.start_local;
  const delay = options.light_delay_minutes;
  const active = [
    start !== "" && (start === awaitingSelection ? "Виберіть час" : start.replace("T", " ") + " · Київ"),
    delay !== null && "Світло через " + Math.floor(delay / 60) + " год " + (delay % 60) + " хв",
    options.debug_10x && "Налагодження ×10",
  ].filter(Boolean);
  function update(patch: Partial<DoorReview>) {
    const review = { ...options, ...patch };
    const next = { ...value };
    if (review.debug_10x || review.start_local || review.light_delay_minutes !== null) next.review = review;
    else delete next.review;
    edit(next);
  }

  return (
    <details className="group/review rounded-xl border border-white/10">
      <summary
        className="flex cursor-pointer list-none items-center justify-between gap-3 p-3"
        data-testid="door-review-toggle"
      >
        <span className="min-w-0 space-y-1">
          <span className="block font-medium text-white">Додаткові налаштування стенда</span>
          <span className={active.length ? "block text-amber-200" : "block text-slate-400"}>
            {active.length ? active.join(" · ") : "Відкладений старт, світло й налагодження вимкнені"}
          </span>
        </span>
        <ChevronDown aria-hidden className="size-4 shrink-0 group-open/review:rotate-180" />
      </summary>
      <fieldset disabled={disabled} className="grid min-w-0 gap-4 border-t border-white/10 p-3 leading-5">
        <div className="grid min-w-0 gap-4 @xl:grid-cols-2">
          <div className="min-w-0 space-y-2">
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                className={toggle}
                data-testid="door-schedule"
                checked={start !== ""}
                onChange={(e) => update({ start_local: e.target.checked ? awaitingSelection : "" })}
              />
              Відкладений старт
            </label>
            {start !== "" && (
              <label className="grid min-w-0 gap-1">
                Дата й час на стенді · Київ
                <input
                  type="datetime-local"
                  className={input}
                  required
                  step="60"
                  min="2000-01-01T00:00"
                  max="2099-12-31T23:59"
                  data-testid="door-start"
                  value={start === awaitingSelection ? "" : start}
                  onChange={(e) => update({ start_local: e.target.value || awaitingSelection })}
                />
              </label>
            )}
          </div>
          <div className="min-w-0 space-y-2">
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                className={toggle}
                data-testid="door-light"
                checked={delay !== null}
                onChange={(e) => update({ light_delay_minutes: e.target.checked ? 0 : null })}
              />
              Світло після тесту
            </label>
            {delay !== null && (
              <div className="grid grid-cols-2 gap-2">
                <label className="grid gap-1">
                  Затримка, год
                  <select
                    className={input}
                    value={Math.floor(delay / 60)}
                    data-testid="door-light-hours"
                    onChange={(e) =>
                      update({ light_delay_minutes: Number(e.target.value) * 60 + (delay % 60) })
                    }
                  >
                    {Array.from({ length: 73 }, (_, i) => (
                      <option key={i} value={i}>
                        {i}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="grid gap-1">
                  Хвилини
                  <select
                    className={input}
                    value={delay % 60}
                    data-testid="door-light-minutes"
                    onChange={(e) =>
                      update({ light_delay_minutes: Math.floor(delay / 60) * 60 + Number(e.target.value) })
                    }
                  >
                    {Array.from({ length: 60 }, (_, i) => (
                      <option key={i} value={i}>
                        {i}
                      </option>
                    ))}
                  </select>
                </label>
                {delay === 0 && (
                  <p className="col-span-2 text-amber-200">
                    Світло ввімкнеться одразу після штатного завершення.
                  </p>
                )}
              </div>
            )}
          </div>
        </div>
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            className={toggle}
            data-testid="door-debug"
            checked={options.debug_10x}
            onChange={(e) => update({ debug_10x: e.target.checked })}
          />
          Налагодження ×10
        </label>
        {options.debug_10x && (
          <p className="text-amber-200">
            Лише для налагодження. Час руху, утримання, підготовки й тривалість тесту скорочуються вдесятеро.
            Старт і затримка світла залишаються за звичайним годинником.
          </p>
        )}
        <p className="text-slate-400">
          Діють лише для цієї сесії. На стенді потрібно окремо підтвердити параметри та пуск.
        </p>
      </fieldset>
    </details>
  );
}
