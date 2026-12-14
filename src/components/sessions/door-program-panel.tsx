"use client";

import { ChevronDown, DoorOpen, Wifi } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { usePlatformAccount } from "@/components/dashboard/platform-account-boundary";
import { isLeaveConfirmed, useUnsavedChanges } from "@/features/navigation/unsaved-changes";
import { hasPermission } from "@/features/security/security-session";
import { createSessionApiClient } from "@/lib/sessions/api-client";
import {
  DEFAULT_PROGRAM,
  canPrepareProgram,
  doorTiming,
  isDoorProgram,
  startStillValid,
  standStart,
  sameProgram,
  savedProgram,
  type DoorProgram,
} from "@/lib/sessions/door-program";
import { SessionClientError } from "@/lib/sessions/runtime-config";
import type { LaboratorySession } from "@/lib/sessions/types";
import { DoorReviewFields } from "./door-review-fields";
import { useDoorKiosk } from "./use-door-kiosk";

const fields = [
  ["door_count", "Кількість дверей", 1, 5, 1, "door-count"],
  ["test_duration_hours", "Тривалість, год", 1, 168, 1, "door-duration"],
  ["door_open_time_sec", "Рух на відкриття, с", 0, 60, 0.1, "door-open"],
  ["door_close_time_sec", "Рух на закриття, с", 0, 60, 0.1, "door-close"],
] as const;
const control =
  "min-h-10 w-full min-w-0 rounded-lg border border-slate-400/25 bg-[#0b203b] px-3 py-2 text-sm text-white focus-visible:outline-2 focus-visible:outline-cyan-300 disabled:text-slate-300";
const seconds = new Intl.NumberFormat("uk-UA", { maximumFractionDigits: 1 });
const number = new Intl.NumberFormat("uk-UA", { maximumFractionDigits: 2 });

type Props = {
  session: LaboratorySession;
  busy: boolean;
  offline: boolean;
  refresh: () => void;
  standalone?: { template: DoorProgram | null; kiosk: ReturnType<typeof useDoorKiosk> };
};

export function useDoorDraft(dirty: boolean) {
  useUnsavedChanges(dirty);
  useEffect(() => {
    if (!dirty) return;
    function warn(event: BeforeUnloadEvent) {
      if (isLeaveConfirmed()) return;
      event.preventDefault();
      event.returnValue = true;
    }
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);
}

export function DoorProgramPanel(props: Props) {
  const account = usePlatformAccount();
  const { session } = props;
  const organization = account?.security.membership?.organizationId;
  const identity = account?.security.session;
  if (
    !identity ||
    !organization ||
    organization !== session.organization_id ||
    !hasPermission(identity, organization, "dashboard.read")
  )
    return null;
  // A concurrent start freezes local edits. Only account, role or target changes discard them.
  const manage = hasPermission(identity, organization, "sessions.manage");
  const operate = hasPermission(identity, organization, "sessions.operate");
  return (
    <ProgramEditor
      key={JSON.stringify([organization, identity.identity.id, session.id, manage, operate])}
      {...props}
      editable={manage && canPrepareProgram(session)}
      canSend={operate && canPrepareProgram(session)}
      begin={account.beginOperation}
    />
  );
}

type Draft = { version: number; value: DoorProgram };
function ProgramEditor({
  session: snapshot,
  standalone,
  busy,
  offline,
  refresh,
  editable,
  canSend,
  begin,
}: Props & {
  editable: boolean;
  canSend: boolean;
  begin: () => () => void;
}) {
  const [confirmed, setConfirmed] = useState<LaboratorySession | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [failure, setFailure] = useState("");
  const [removeVersion, setRemoveVersion] = useState<number | null>(null);
  const [pending, setPending] = useState(false);
  const [sentVersion, setSentVersion] = useState<number | null>(null);
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  const session = confirmed && confirmed.lock_version > snapshot.lock_version ? confirmed : snapshot;
  const { organization_id: organization, lock_version: version } = session;
  const removing = removeVersion === version;
  const saved = savedProgram(session);
  const localKiosk = useDoorKiosk(!standalone && canSend ? organization : "");
  const kiosk = standalone?.kiosk ?? localKiosk;
  const value: DoorProgram = draft?.value ?? saved ?? DEFAULT_PROGRAM;
  const [now, setNow] = useState(() => Date.now());
  const startAt = value.review?.start_local ? standStart(value.review.start_local) : null;
  useEffect(() => {
    if (startAt === null || now >= startAt) return;
    const update = () => setNow(Date.now());
    const clock = window.setTimeout(update, Math.min(2_147_483_647, Math.max(0, startAt - Date.now())));
    window.addEventListener("focus", update);
    return () => {
      window.clearTimeout(clock);
      window.removeEventListener("focus", update);
    };
  }, [startAt, now]);
  const stale = draft !== null && (!editable || draft.version !== version);
  const valid = isDoorProgram(value);
  const expired = startAt !== null && now >= startAt;
  const disabled =
    busy ||
    pending ||
    offline ||
    saved === undefined ||
    kiosk.status === "sending" ||
    (Boolean(standalone) && kiosk.status === "received");
  const changed = !sameProgram(saved ?? null, value);
  useDoorDraft(Boolean(draft && changed));
  const paired = canSend && kiosk.status === "ready";

  function edit(next: DoorProgram) {
    setNow(Date.now());
    setDraft({ version: draft?.version ?? version, value: next });
    setFailure("");
    setRemoveVersion(null);
  }

  async function perform(action: "save" | "clear" | "send") {
    if (
      disabled ||
      request.current ||
      stale ||
      !valid ||
      (action === "clear" && !removing) ||
      (action === "send" ? !paired || !saved || changed : !editable)
    )
      return;
    if (action !== "clear" && !startStillValid(value, Date.now())) {
      setNow(Date.now());
      return;
    }
    const controller = new AbortController();
    request.current = controller;
    const release = begin();
    setFailure("");
    setPending(true);
    try {
      const client = createSessionApiClient({ organizationId: organization });
      const expected = action === "clear" ? null : value;
      const result =
        action === "send"
          ? await client.getDoorProgramForKiosk(session.id, controller.signal)
          : await client.saveDoorProgram(session.id, version, expected, controller.signal);
      if (controller.signal.aborted) return;
      const plan = savedProgram(result);
      if (
        result.id !== session.id ||
        result.organization_id !== organization ||
        result.session_number !== session.session_number ||
        !canPrepareProgram(result) ||
        plan === undefined ||
        !sameProgram(plan, expected) ||
        (action === "send" ? result.lock_version !== version : result.lock_version <= version)
      ) {
        setFailure("Версію програми не підтверджено. Оновіть сесію та звірте параметри.");
        refresh();
        return;
      }
      if (action === "send") {
        if (!plan || !startStillValid(plan, Date.now())) {
          setNow(Date.now());
          return;
        }
        setSentVersion(version);
        kiosk.send({
          organization_id: organization,
          session_id: session.id,
          session_number: session.session_number,
          lock_version: version,
          program: plan,
        });
      } else {
        setConfirmed(result);
        setDraft(null);
        setRemoveVersion(null);
        refresh();
      }
    } catch (error) {
      if (controller.signal.aborted) return;
      if (error instanceof SessionClientError && error.status === 409) {
        setFailure("Сесію вже змінено. Звіртеся з останньою версією.");
        refresh();
      } else {
        setFailure(
          action === "send"
            ? "Передавання зупинено. Не вдалося перевірити версію на сервері."
            : "Збереження не підтверджено. Перевірте доступ і оновіть сесію.",
        );
      }
    } finally {
      request.current = null;
      setPending(false);
      release();
    }
  }

  if (!editable && saved === null && !draft) {
    return standalone ? <p className="panel p-4 text-sm">Для цієї сесії програму не збережено.</p> : null;
  }
  return (
    <details
      open={standalone ? true : undefined}
      data-testid="door-program"
      className="group/program panel min-w-0 text-xs text-slate-300"
    >
      <summary className="flex cursor-pointer list-none items-center gap-3 rounded-2xl p-4 focus-visible:outline-2 focus-visible:outline-cyan-300 sm:px-5">
        <DoorOpen className="size-5 shrink-0 text-cyan-300" aria-hidden />
        <span className="flex flex-1 flex-wrap items-center gap-x-3 gap-y-1">
          <span className="text-sm font-semibold text-white">Програма відкривання дверей</span>
          <span className="text-[11px] text-slate-400">
            ISO 23953 ·{" "}
            {saved
              ? `${saved.mode} · дверей ${saved.door_count} · ${saved.test_duration_hours} год`
              : saved === null
                ? "Налаштувати стенд"
                : "Помилка даних"}
          </span>
          {draft && changed && <span className="text-amber-300">Є незбережені зміни</span>}
          {paired && (
            <span className="inline-flex items-center gap-1 text-cyan-300">
              <Wifi aria-hidden className="size-4" />
              Вікно кіоску
            </span>
          )}
        </span>
        <ChevronDown aria-hidden className="size-4 shrink-0 group-open/program:rotate-180" />
      </summary>
      <div className="space-y-4 border-t border-white/10 p-4 sm:p-5">
        {saved === undefined ? (
          <p role="alert">Формат програми невідомий. Редагування та передавання заблоковано.</p>
        ) : (
          <>
            {stale && !editable && (
              <p role="alert" className="text-amber-200">
                Сесію вже закрито для редагування. Нижче показано вашу локальну чернетку для звірки. Скиньте
                зміни, щоб побачити дані сесії.
              </p>
            )}
            <DoorProgramFields
              value={value}
              disabled={!editable || disabled || stale}
              edit={edit}
              sessionOptions
            />
            {value.review && standalone?.template && editable && (
              <p className="text-slate-400">
                Шаблон змінює лише п’ять основних полів. Перевірте додаткові налаштування цієї сесії окремо.
              </p>
            )}
            {expired && canPrepareProgram(session) && (
              <p className="text-amber-200" role="alert">
                Запланований час минув. Укажіть майбутній час за Києвом або вимкніть відкладений старт.
              </p>
            )}
            <div className="flex flex-wrap items-center gap-2">
              {editable && (
                <button
                  type="button"
                  className="primary-button"
                  data-testid="door-save"
                  disabled={disabled || !valid || expired || stale || !changed}
                  onClick={() => void perform("save")}
                >
                  Зберегти програму
                </button>
              )}
              {editable && standalone?.template && (
                <button
                  type="button"
                  className="secondary-button"
                  data-testid="door-apply-template"
                  disabled={disabled || stale || Boolean(draft && changed)}
                  onClick={() => {
                    if (standalone.template) edit({ ...value, ...standalone.template });
                  }}
                >
                  Застосувати шаблон
                </button>
              )}
              {draft && (
                <button
                  type="button"
                  className="secondary-button"
                  disabled={pending}
                  onClick={() => {
                    setDraft(null);
                    setRemoveVersion(null);
                    setFailure("");
                  }}
                >
                  Скинути зміни
                </button>
              )}
              {editable && saved && !draft && (
                <button
                  type="button"
                  className="secondary-button"
                  disabled={disabled}
                  onClick={() => setRemoveVersion(removing ? null : version)}
                >
                  {removing ? "Залишити програму" : "Прибрати із сесії"}
                </button>
              )}
              {removing && saved && !draft && (
                <button
                  type="button"
                  className="secondary-button text-amber-300"
                  disabled={disabled}
                  onClick={() => void perform("clear")}
                >
                  Підтвердити вилучення
                </button>
              )}
              {saved && paired && (
                <button
                  type="button"
                  className="primary-button"
                  data-testid="door-send"
                  disabled={disabled || expired || stale || changed || removing}
                  onClick={() => void perform("send")}
                >
                  Передати в кіоск
                </button>
              )}
              <span className="text-slate-400" role="status">
                {stale
                  ? "Чернетку не збережено"
                  : pending
                    ? "Перевіряємо версію…"
                    : offline
                      ? "Немає зв’язку із сервером"
                      : saved
                        ? `Збережено в NEXOLAB · версія сесії ${version}`
                        : "Програму ще не збережено"}
              </span>
            </div>
            {stale && editable && (
              <p role="alert" className="text-amber-300">
                З’явилася нова версія. Скиньте зміни, щоб переглянути її.
              </p>
            )}
            {failure && (
              <p role="alert" className="text-amber-300">
                {failure}
              </p>
            )}
            <div className="flex items-start gap-2 leading-5 text-slate-400">
              <Wifi className="mt-0.5 size-4 shrink-0 text-cyan-300" aria-hidden />
              <div>
                {canSend && sentVersion !== null && kiosk.status === "received" && (
                  <p role="status" className="text-cyan-200">
                    Кіоск отримав версію {sentVersion} для перегляду. Поверніться до кіоску й звірте
                    параметри.
                  </p>
                )}
                {canSend && kiosk.status === "sending" && (
                  <p role="status">Чекаємо на підтвердження кіоску…</p>
                )}
                {canSend && (kiosk.status === "failed" || kiosk.status === "expired") && (
                  <p role="alert" className="text-amber-300">
                    Доставку не підтверджено. Повторно відкрийте вибір програми зі стенда.
                  </p>
                )}
                {!standalone &&
                  canSend &&
                  ["ready", "received", "expired", "failed"].includes(kiosk.status) && (
                    <button
                      type="button"
                      className="secondary-button my-2"
                      disabled={pending || Boolean(draft && changed)}
                      onClick={() => {
                        if (window.opener) window.close();
                      }}
                    >
                      Повернутися на стенд
                    </button>
                  )}
                {canSend && kiosk.status === "unavailable" && (
                  <p>
                    На Raspberry Pi стенда підключіться до Wi-Fi лабораторії. У кіоску натисніть «Вибрати
                    програму» й відкрийте цю сесію до запуску.
                  </p>
                )}
                <p>Збереження та передавання не запускають двері. Старт підтверджують окремо на стенді.</p>
              </div>
            </div>
          </>
        )}
      </div>
    </details>
  );
}

export function DoorProgramFields({
  value,
  disabled,
  edit,
  sessionOptions = false,
}: {
  value: DoorProgram;
  sessionOptions?: boolean;
  disabled: boolean;
  edit: (value: DoorProgram) => void;
}) {
  const invalidStart = value.review?.start_local && !startStillValid(value, 0);
  return (
    <div className="@container space-y-4">
      <fieldset disabled={disabled} className="grid min-w-0 grid-cols-2 gap-3 @2xl:grid-cols-5">
        <label className="col-span-2 grid content-between gap-1.5 @2xl:col-span-1">
          Профіль
          <select
            className={control}
            data-testid="door-mode"
            value={value.mode}
            onChange={(e) => edit({ ...value, mode: e.target.value === "MT" ? "MT" : "LT" })}
          >
            <option value="MT">MT · середня</option>
            <option value="LT">LT · низька</option>
          </select>
        </label>
        {fields.map(([key, label, min, max, step, id]) => (
          <label key={key} className="grid min-w-0 content-between gap-1.5">
            {label}
            <input
              data-testid={id}
              type="number"
              inputMode={step === 1 ? "numeric" : "decimal"}
              className={control}
              min={min}
              max={max}
              step={step}
              value={Number.isFinite(value[key]) ? value[key] : ""}
              required
              onChange={(e) => edit({ ...value, [key]: e.target.valueAsNumber })}
            />
          </label>
        ))}
      </fieldset>
      {sessionOptions && <DoorReviewFields value={value} disabled={disabled} edit={edit} />}
      {isDoorProgram(value) ? (
        <ProgramPreview program={value} />
      ) : (
        <p role="alert" className="text-amber-300">
          {invalidStart
            ? "Укажіть коректний час за Києвом поза пропущеною або повторною годиною під час зміни часу."
            : "Вкажіть 1–5 дверей, 1–168 цілих годин і час руху 0–60 с із кроком 0,1 с."}
        </p>
      )}
    </div>
  );
}

function ProgramPreview({ program }: { program: DoorProgram }) {
  const { hold, nominal, period, spacing, startupMinutes } = doorTiming(program);
  return (
    <div className="space-y-3 rounded-xl border border-cyan-300/10 bg-[#08182b] p-3 leading-5 sm:p-4">
      <div className="flex flex-wrap items-center justify-between gap-x-4">
        <p className="font-medium text-white">Перші відкривання основної фази</p>
        <p className="text-slate-400">
          Підготовка {number.format(startupMinutes)} хв входить у тривалість тесту
        </p>
      </div>
      {program.review?.debug_10x && (
        <p className="text-amber-200">
          Налагодження ×10 · тривалість {program.test_duration_hours * 6} хв · рух{" "}
          {number.format(program.door_open_time_sec / 10)} с /{" "}
          {number.format(program.door_close_time_sec / 10)} с
        </p>
      )}
      <ol className="flex min-w-0 gap-1 sm:gap-1.5">
        {Array.from({ length: program.door_count }, (_, i) => (
          <li
            key={i}
            className="min-w-0 flex-1 rounded-md border-l-2 border-cyan-300 bg-cyan-300/[0.07] py-2 text-center tabular-nums sm:px-1"
          >
            <span className="block text-[11px] text-cyan-200">Д{i + 1}</span>
            <span className="text-[10px] whitespace-nowrap text-white sm:text-xs">
              {(program.review?.debug_10x ? number : seconds).format(spacing * i)} с
            </span>
          </li>
        ))}
      </ol>
      <p>
        Утримання відкритими <strong className="text-white">{number.format(hold)} с</strong> · Між
        відкриваннями тих самих дверей <strong className="text-white">{number.format(period)} с</strong>
      </p>
      {period !== nominal && (
        <p className="text-amber-200">
          Профіль задає {nominal} с. Через послідовний рух дверей розрахований інтервал довший на{" "}
          {number.format(period - nominal)} с. Звірте з методикою.
        </p>
      )}
      <p className="text-[11px] text-slate-400">
        Прогноз за алгоритмом стенда. Час відлічується від початку основної фази.
      </p>
    </div>
  );
}
