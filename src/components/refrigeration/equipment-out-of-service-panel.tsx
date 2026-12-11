"use client";

import { AlertCircle, LoaderCircle, PauseCircle, PlayCircle } from "lucide-react";
import { useEffect, useId, useState } from "react";

import type { RefrigerationEquipment } from "@/data/refrigeration";
import { fromZonedInputValue, toZonedInputValue } from "@/features/display-time/zoned-input";
import {
  RefrigerationEquipmentRepositoryError,
  type RefrigerationEquipmentRepository,
} from "@/features/refrigeration/equipment-repository";
import {
  formatOutOfServiceUntil,
  OUT_OF_SERVICE_MAX_DAYS,
  OUT_OF_SERVICE_PRESETS,
  outOfServiceDeadlineProblem,
  outOfServiceDeadlineProblemText,
  outOfServiceErrorText,
  outOfServiceState,
} from "@/features/refrigeration/out-of-service";
import { useDisplayTimeZone } from "@/hooks/use-display-time-zone";

type PanelProps = {
  equipment: RefrigerationEquipment;
  repository: RefrigerationEquipmentRepository | null;
  canManage: boolean;
  onEquipmentChange: (equipment: RefrigerationEquipment) => void;
  /**
   * `banner` — on the cabinet screen itself: one compact line, shown only while a window is declared, so the
   * scheme and the chart keep their place in the first window. `controls` — in the equipment passport: the
   * explanation, the form and, for an older server, the reason the mode is unavailable.
   */
  variant: "banner" | "controls";
};

/**
 * #2239: the «Поза роботою» window of one cabinet.
 *
 * Everyone sees a declared window and its end. A user with the equipment right declares it for a chosen time and
 * can end it early. Only the cabinet's «Вище межі» / «Нижче межі» flags on the Overview are paused; readings,
 * history and sensor or connection faults stay visible. A server that does not send the deadline cannot store
 * the window: the controls are then named as unavailable instead of pretending to work.
 */
export function EquipmentOutOfServicePanel({
  equipment,
  repository,
  canManage,
  onEquipmentChange,
  variant,
}: PanelProps) {
  const timeZone = useDisplayTimeZone();
  const inputId = useId();
  const [now, setNow] = useState(() => Date.now());
  const [formOpen, setFormOpen] = useState(false);
  const [chosen, setChosen] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const supported = equipment.outOfServiceUntil !== undefined && Boolean(repository?.setOutOfService);
  const state = supported ? outOfServiceState(equipment, now) : ({ kind: "unsupported" } as const);
  const activeUntilMs = state.kind === "active" ? state.untilMs : null;

  // the window ends by itself: re-evaluate every ten seconds and exactly at the deadline, without a reload
  useEffect(() => {
    const tick = window.setInterval(() => setNow(Date.now()), 10_000);
    return () => window.clearInterval(tick);
  }, []);
  useEffect(() => {
    if (activeUntilMs === null) return;
    const wait = Math.min(activeUntilMs - Date.now() + 50, 2_147_000_000);
    const timer = window.setTimeout(() => setNow(Date.now()), Math.max(wait, 0));
    return () => window.clearTimeout(timer);
  }, [activeUntilMs]);

  if (equipment.lifecycleStatus === "retired") return null;

  const send = async (until: string | null) => {
    if (!repository?.setOutOfService || busy) return;
    setBusy(true);
    setError(null);
    try {
      const updated = await repository.setOutOfService(equipment.id, until, equipment.version);
      onEquipmentChange(updated);
      setFormOpen(false);
      setChosen("");
      setNow(Date.now());
    } catch (reason) {
      const failure = reason instanceof RefrigerationEquipmentRepositoryError ? reason : null;
      setError(outOfServiceErrorText(failure?.code, failure ? failure.status : undefined));
      if (failure?.code === "equipment_version_conflict") {
        // someone else changed the passport: show their state, so the next attempt uses the current version
        try {
          onEquipmentChange(await repository.get(equipment.id));
        } catch {
          // the explanation above already asks to repeat the action
        }
      }
    } finally {
      setBusy(false);
    }
  };

  const failure = error ? (
    <p
      role="alert"
      data-testid="equipment-out-of-service-error"
      className="mt-2 flex items-start gap-2 rounded-lg border border-rose-400/25 bg-rose-400/10 px-2.5 py-1.5 leading-5 text-rose-100"
    >
      <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      {error}
    </p>
  ) : null;

  const endButton = (
    <button
      type="button"
      data-testid="equipment-out-of-service-end"
      disabled={busy}
      onClick={() => void send(null)}
      className="inline-flex min-h-10 shrink-0 items-center gap-1.5 rounded-lg border border-emerald-300/30 bg-emerald-400/10 px-3 font-semibold text-emerald-100 transition hover:bg-emerald-400/20 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-300 disabled:cursor-wait disabled:opacity-60"
    >
      {busy ? (
        <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden="true" />
      ) : (
        <PlayCircle className="h-4 w-4" aria-hidden="true" />
      )}
      Відновити сигнали зараз
    </button>
  );

  if (variant === "banner") {
    // nothing on the cabinet screen unless a window is declared: the scheme and the chart keep the first window
    if (state.kind !== "active") return null;
    return (
      <section
        data-testid="equipment-out-of-service-banner"
        aria-label="Режим «Поза роботою»"
        className="mb-2 rounded-xl border border-amber-300/25 bg-amber-300/[0.07] px-3 py-1.5 text-xs text-amber-50"
      >
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <p role="status" className="flex min-w-0 flex-1 basis-56 items-start gap-2 leading-5">
            <PauseCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-200" aria-hidden="true" />
            <span>
              <strong className="font-semibold">
                Поза роботою {formatOutOfServiceUntil(state.untilMs, now, timeZone)}.
              </strong>{" "}
              Сигнали «Вище межі» й «Нижче межі» цієї вітрини на «Огляді» призупинено.
            </span>
          </p>
          {canManage ? endButton : null}
        </div>
        {failure}
      </section>
    );
  }

  if (state.kind === "unsupported") {
    // a viewer has nothing to do here; a manager is told why the control is missing
    return canManage ? (
      <p
        data-testid="equipment-out-of-service-unsupported"
        className="mb-3 rounded-xl border border-white/[0.07] bg-white/[0.02] px-3 py-2 text-[11px] leading-4 text-slate-400"
      >
        Режим «Поза роботою» недоступний: сервер цієї версії його ще не підтримує.
      </p>
    ) : null;
  }
  if (state.kind === "inactive" && !canManage) return null;

  const chosenMs = chosen ? fromZonedInputValue(chosen, timeZone) : null;
  const problem = chosen ? outOfServiceDeadlineProblem(chosenMs, now) : null;

  const openForm = () => {
    setError(null);
    setChosen(activeUntilMs === null ? "" : toZonedInputValue(activeUntilMs, timeZone));
    setFormOpen(true);
  };

  return (
    <section
      data-testid="equipment-out-of-service"
      data-state={state.kind}
      aria-label="Режим «Поза роботою»"
      className={`mb-3 rounded-xl border px-3 py-2 text-xs ${
        state.kind === "active"
          ? "border-amber-300/25 bg-amber-300/[0.07] text-amber-50"
          : "border-white/[0.07] bg-white/[0.02] text-slate-300"
      }`}
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <p role="status" className="flex min-w-0 flex-1 basis-64 items-start gap-2 leading-5">
          <PauseCircle
            className={`mt-0.5 h-4 w-4 shrink-0 ${state.kind === "active" ? "text-amber-200" : "text-slate-400"}`}
            aria-hidden="true"
          />
          {state.kind === "active" ? (
            <span data-testid="equipment-out-of-service-status">
              <strong className="font-semibold">
                Поза роботою {formatOutOfServiceUntil(state.untilMs, now, timeZone)}.
              </strong>{" "}
              На «Огляді» сигнали «Вище межі» й «Нижче межі» цієї вітрини призупинено. Показання, історія та
              помилки датчиків і зв’язку видно як завжди.
            </span>
          ) : (
            <span data-testid="equipment-out-of-service-status">
              Вітрина тимчасово не охолоджує? Режим «Поза роботою» на заданий час прибере з «Огляду» лише її
              сигнали «Вище межі» й «Нижче межі».
            </span>
          )}
        </p>
        {canManage && !formOpen ? (
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            {state.kind === "active" ? endButton : null}
            <button
              type="button"
              data-testid="equipment-out-of-service-open"
              disabled={busy}
              onClick={openForm}
              className="inline-flex min-h-10 items-center rounded-lg border border-white/15 bg-white/[0.04] px-3 font-semibold text-slate-100 transition hover:bg-white/[0.08] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-300 disabled:opacity-60"
            >
              {state.kind === "active" ? "Змінити час" : "Увімкнути «Поза роботою»"}
            </button>
          </div>
        ) : null}
      </div>

      {canManage && formOpen ? (
        <form
          data-testid="equipment-out-of-service-form"
          className="mt-2 border-t border-white/[0.08] pt-2"
          onSubmit={(event) => {
            event.preventDefault();
            if (chosenMs === null || problem) return;
            void send(new Date(chosenMs).toISOString());
          }}
        >
          <p className="mb-1.5 font-medium text-slate-200">На який час?</p>
          <div className="flex flex-wrap items-center gap-2">
            {OUT_OF_SERVICE_PRESETS.map((preset) => (
              <button
                key={preset.hours}
                type="button"
                data-testid="equipment-out-of-service-preset"
                data-hours={preset.hours}
                onClick={() => {
                  // whole minutes, so the field shows exactly what will be sent
                  const until = Math.ceil((Date.now() + preset.hours * 3_600_000) / 60_000) * 60_000;
                  setChosen(toZonedInputValue(until, timeZone));
                  setNow(Date.now());
                }}
                className="inline-flex min-h-10 items-center rounded-lg border border-white/15 bg-white/[0.04] px-3 text-slate-100 transition hover:bg-white/[0.08] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-300"
              >
                {preset.label}
              </button>
            ))}
            <label htmlFor={inputId} className="ml-1 text-slate-300">
              або до
            </label>
            <input
              id={inputId}
              type="datetime-local"
              data-testid="equipment-out-of-service-until"
              value={chosen}
              onChange={(event) => {
                setChosen(event.target.value);
                setNow(Date.now());
              }}
              aria-describedby={`${inputId}-hint`}
              aria-invalid={problem ? true : undefined}
              className="h-10 rounded-lg border border-white/15 bg-[#07172e] px-2 text-slate-100 focus-visible:outline-2 focus-visible:outline-cyan-300"
            />
          </div>
          <p id={`${inputId}-hint`} className="mt-1.5 leading-5 text-slate-400">
            {chosen && problem ? (
              <span data-testid="equipment-out-of-service-problem" className="text-rose-200">
                {outOfServiceDeadlineProblemText(problem)}
              </span>
            ) : chosenMs !== null ? (
              <span data-testid="equipment-out-of-service-preview">
                Режим діятиме {formatOutOfServiceUntil(chosenMs, now, timeZone)} і завершиться сам.
              </span>
            ) : (
              <>Оберіть тривалість або вкажіть час завершення — щонайбільше {OUT_OF_SERVICE_MAX_DAYS} днів.</>
            )}
          </p>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <button
              type="submit"
              data-testid="equipment-out-of-service-submit"
              disabled={busy || chosenMs === null || problem !== null}
              className="inline-flex min-h-10 items-center gap-1.5 rounded-lg bg-amber-400 px-3 font-semibold text-slate-950 transition hover:bg-amber-300 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-300 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {busy ? <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden="true" /> : null}
              {state.kind === "active" ? "Зберегти новий час" : "Увімкнути"}
            </button>
            <button
              type="button"
              data-testid="equipment-out-of-service-cancel"
              disabled={busy}
              onClick={() => {
                setFormOpen(false);
                setChosen("");
                setError(null);
              }}
              className="inline-flex min-h-10 items-center rounded-lg border border-white/15 px-3 text-slate-200 transition hover:bg-white/[0.06] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-300"
            >
              Скасувати
            </button>
          </div>
        </form>
      ) : null}

      {failure}
    </section>
  );
}
