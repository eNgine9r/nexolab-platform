"use client";
import { DoorOpen, Lightbulb, Wifi, RefreshCw, Send, Settings2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { usePlatformAccount } from "@/components/dashboard/platform-account-boundary";
import { canSeePlatformDestination } from "@/components/dashboard/sidebar";
import { DoorProgramFields, useDoorDraft } from "@/components/sessions/door-program-panel";
import { hasPermission, createAuthenticatedFetch } from "@/features/security/security-session";
import { createSessionCredentialProvider } from "@/lib/sessions/api-client";
import { isDoorProgram, startStillValid, sameProgram, type DoorProgram } from "@/lib/sessions/door-program";

type Snapshot = {
  online: boolean;
  state: string;
  editable: boolean;
  lightReady: boolean;
  running: boolean;
  light: boolean;
  modbus: boolean;
  wifi: string;
  version: string;
  program: DoorProgram | null;
  pending: boolean;
  seen: number;
  timer: string;
  schedule: string;
  receipt: { id: string; status: string } | null;
};
type Draft = { base: string; value: DoorProgram };
type Command = { id: string; type: "light" | "program"; value: boolean | DoorProgram; version: string };
const btn =
  "inline-flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-xl border border-white/15 px-4 py-2 text-sm font-semibold text-white transition enabled:hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-45";
const time = new Intl.DateTimeFormat("uk-UA", {
  timeZone: "Europe/Kyiv",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
});
const blocked = "Стенд зайнятий або форма недоступна. Звірте стан контролера та розклад.";
const failed = "Стенд не підтвердив зміну. Звірте показники перед повторною спробою.";
const offline = "Немає свіжих даних стенда. Локальний запуск доступний на його моніторі.";
const freshnessMs = 7000;

// The hub reports Unix seconds and accepts 0 <= age < 7 s. Use the Pi's
// HTTP clock when available, allowing for its one-second resolution and
// charging the full request time against the remaining freshness window.
function liveSnapshot(data: Snapshot, response: Response, started: number) {
  const seen = data.seen * 1000;
  const server = Date.parse(response.headers?.get("date") ?? "");
  const now = Date.now();
  const expires = Number.isFinite(server)
    ? started + freshnessMs - (server + 1000 - seen)
    : seen + freshnessMs;
  const future = Number.isFinite(server) ? seen >= server + 1000 : seen > now;
  if (data.online !== true || !data.version || !Number.isFinite(data.seen) || future || expires <= now)
    throw Error("offline");
  return { ...data, expires };
}

export function DoorOpeningWorkspace() {
  const account = usePlatformAccount(),
    s = account?.security,
    org = s?.membership?.organizationId;
  if (
    s?.mode !== "live" ||
    s.state !== "ready" ||
    !s.session?.identity.id ||
    !org ||
    !canSeePlatformDestination(s, "/doors")
  )
    return (
      <p className="panel p-5" role="alert">
        Потрібен доступ до стенда в активній організації.
      </p>
    );
  return (
    <Workspace
      key={org + s.session.identity.id}
      org={org}
      manage={hasPermission(s.session, org, "sessions.manage")}
      operate={hasPermission(s.session, org, "sessions.operate")}
      locked={Boolean(account?.operationPending)}
    />
  );
}

function Workspace({
  org,
  manage,
  operate,
  locked,
}: {
  org: string;
  manage: boolean;
  operate: boolean;
  locked: boolean;
}) {
  const [data, setData] = useState<ReturnType<typeof liveSnapshot> | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [message, setMessage] = useState("");
  const [pending, setPending] = useState<Command | null>(null);
  const [problem, setProblem] = useState("");
  const [refresh, setRefresh] = useState(0);
  const inFlight = useRef<string | null>(null);
  const [api] = useState(() => ({
    request: createAuthenticatedFetch(fetch.bind(globalThis), createSessionCredentialProvider(org)),
  }));
  useDoorDraft(!!draft || !!pending);
  useEffect(() => {
    if (!data) return;
    const expiry = setTimeout(
      () => {
        setData(null);
        setProblem(offline);
      },
      Math.max(0, data.expires - Date.now()),
    );
    return () => clearTimeout(expiry);
  }, [data]);
  useEffect(() => {
    const abort = new AbortController();
    let loading = false;
    async function poll() {
      if (loading || abort.signal.aborted) return;
      loading = true;
      try {
        const started = Date.now();
        const response = await api.request("/doors/link", {
          signal: AbortSignal.any([abort.signal, AbortSignal.timeout(5500)]),
          cache: "no-store",
          redirect: "error",
        });
        if (!response.ok) throw Error(String(response.status));
        const data = liveSnapshot(await response.json(), response, started);
        if (abort.signal.aborted) return;
        setData(data);
        setProblem("");
        if (
          pending &&
          inFlight.current === pending.id &&
          data.receipt?.id === pending.id &&
          data.receipt.status !== "pending"
        ) {
          const ok =
            data.receipt.status === "applied" &&
            (pending.type === "program"
              ? sameProgram(data.program, pending.value as DoorProgram)
              : data.light === pending.value);
          if (ok && pending.type === "program") setDraft(null);
          setMessage(
            ok
              ? pending.type === "program"
                ? "Параметри застосовано на стенді."
                : "Контролер підтвердив стан світла."
              : failed,
          );
          setPending(null);
          inFlight.current = null;
        }
      } catch (error) {
        if (abort.signal.aborted) return;
        setData(null);
        setProblem(
          error instanceof Error && ["401", "403"].includes(error.message)
            ? "Немає доступу. Перевірте обліковий запис."
            : offline,
        );
      } finally {
        loading = false;
      }
    }
    void poll();
    const interval = setInterval(() => void poll(), pending ? 1100 : 3500);
    const giveUp = pending
      ? setTimeout(() => {
          if (inFlight.current !== pending.id) return;
          setPending(null);
          inFlight.current = null;
          setMessage(failed);
        }, 22000)
      : undefined;
    return () => {
      abort.abort();
      clearInterval(interval);
      clearTimeout(giveUp);
    };
  }, [api, pending, refresh]);
  const applied = data?.program && isDoorProgram(data.program) ? data.program : null;
  const value = draft?.value ?? applied;
  const conflict = !!draft && !!data && draft.base !== data.version;
  const waiting = !!pending || !!data?.pending || locked;
  const editOk = !!data?.editable && manage && !waiting && !conflict;
  const lightOk = !!data?.lightReady && operate && !waiting;
  const valid = !!value && isDoorProgram(value);
  async function send(kind: "program" | "light", v: DoorProgram | boolean) {
    if (!data || inFlight.current || waiting) return;
    if (kind === "light") {
      if (
        !lightOk ||
        typeof v !== "boolean" ||
        v === data.light ||
        !window.confirm((v ? "Увімкнути" : "Вимкнути") + " освітлення на стенді dooropen?")
      )
        return;
    } else {
      if (!editOk || !isDoorProgram(v)) return;
      if (!startStillValid(v, Date.now())) {
        setMessage("Виберіть майбутній час запуску за Києвом.");
        return;
      }
    }
    // A native confirmation dialog can suspend the expiry callback.
    if (Date.now() >= data.expires) {
      setData(null);
      setProblem(offline);
      return;
    }
    const id = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) =>
      b.toString(16).padStart(2, "0"),
    ).join("");
    const command = { id, type: kind, value: v, version: data.version };
    inFlight.current = id;
    setMessage("");
    setPending(command);
    try {
      const res = await api.request("/doors/link", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Door-Action": "1" },
        cache: "no-store",
        redirect: "error",
        signal: AbortSignal.timeout(6500),
        body: JSON.stringify(command),
      });
      if (inFlight.current === id && [400, 401, 403, 409, 413, 415, 422].includes(res.status)) {
        setMessage(
          res.status === 409
            ? "Стан змінився. Звірте нові дані стенда."
            : res.status === 422
              ? "Перевірте параметри й час запуску."
              : res.status === 403
                ? "Немає права на цю дію."
                : failed,
        );
        inFlight.current = null;
        setPending(null);
      }
    } catch {
      // Delivery is uncertain. Keep polling for this ID until the original
      // confirmation deadline. Never retry the write automatically.
    }
  }
  const light = data ? (data.light ? "Увімкнено" : "Вимкнено") : "Невідомо";
  return (
    <div className="space-y-4 text-sm text-slate-300">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="rounded-xl border border-cyan-400/20 bg-cyan-400/10 p-3 text-cyan-200">
            <DoorOpen aria-hidden />
          </div>
          <div>
            <p className="text-xs font-semibold tracking-wider text-cyan-200">ISO 23953 · dooropen</p>
            <h1 className="text-xl font-semibold text-white sm:text-2xl">Відкривання дверей</h1>
          </div>
        </div>
        <button type="button" className={btn} disabled={!!pending} onClick={() => setRefresh((r) => r + 1)}>
          <RefreshCw size={16} />
          Оновити
        </button>
      </div>
      <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_20rem]">
        <section className="panel min-w-0 space-y-5 p-4 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 text-lg font-semibold text-white">
              <Settings2 className="text-cyan-300" size={20} />
              Параметри випробування
            </h2>
            {draft && <span className="text-xs text-amber-200">Є незастосовані зміни</span>}
          </div>
          {value ? (
            <DoorProgramFields
              value={value}
              sessionOptions
              disabled={!editOk}
              edit={(next) => {
                if (data && editOk) {
                  setMessage("");
                  setDraft({ base: draft?.base ?? data.version, value: next });
                }
              }}
            />
          ) : (
            <p role="status">
              {problem || (data ? "Очікуємо на коректні значення форми стенда." : "З’єднуємося зі стендом…")}
            </p>
          )}
          {conflict ? (
            <p role="alert" className="text-amber-200">
              На стенді змінилися параметри. Натисніть «Взяти зі стенда» й перевірте їх.
            </p>
          ) : data && !data.editable ? (
            <p className="text-amber-200">{blocked}</p>
          ) : null}
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              className={btn + " bg-blue-600 enabled:hover:bg-blue-500"}
              disabled={!draft || !valid || !editOk || !value}
              onClick={() => value && void send("program", value)}
            >
              <Send size={16} />
              Застосувати на стенді
            </button>
            {draft && (
              <button
                className={btn}
                type="button"
                disabled={waiting || !applied}
                onClick={() => {
                  setDraft(null);
                  setMessage("");
                }}
              >
                Взяти зі стенда
              </button>
            )}
          </div>
          <p className="text-xs leading-5 text-slate-400">
            Після застосування форма на моніторі оновиться автоматично. Для пуску або активації розкладу
            натисніть «Старт» на стенді.
          </p>
        </section>
        <aside className="space-y-4">
          <section className="panel space-y-4 p-5">
            <h2 className="flex items-center justify-between gap-2 font-semibold text-white">
              Стан стенда
              <span className={data ? "text-emerald-300" : "text-amber-200"}>
                {data ? "На зв’язку" : "Немає зв’язку"}
              </span>
            </h2>
            <dl className="space-y-3 text-sm">
              {[
                ["Мережа", data?.wifi === "other" ? "Локальна мережа" : data?.wifi],
                ["Modbus", data ? (data.modbus ? "Підключено" : "Немає зв’язку") : null],
                ["Контролер", data?.state],
                ["Випробування", data ? (data.running ? "Виконується" : "Зупинено") : null],
                ["Розклад", data?.schedule === "IDLE" ? "Не активний" : data?.schedule],
                ["Таймер світла", data?.timer === "IDLE" ? "Не активний" : data?.timer],
                ["Оновлено · Київ", data ? time.format(data.seen * 1000) : null],
              ].map(([name, v]) => (
                <div key={name} className="flex justify-between gap-2">
                  <dt className="flex items-center gap-2 text-slate-400">
                    {name === "Мережа" && <Wifi size={14} />}
                    {name}
                  </dt>
                  <dd className="font-medium text-white">{v ?? "—"}</dd>
                </div>
              ))}
            </dl>
          </section>
          <section className="panel space-y-4 p-5">
            <div className="flex items-center gap-3">
              <Lightbulb className={data?.light ? "text-amber-300" : "text-slate-400"} size={26} />
              <div>
                <h2 className="font-semibold text-white">Освітлення</h2>
                <p className="text-sm">{light}</p>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2">
              {[true, false].map((on) => (
                <button
                  key={String(on)}
                  type="button"
                  className={btn + " px-2"}
                  disabled={!lightOk || data?.light === on}
                  onClick={() => void send("light", on)}
                >
                  {on ? "Увімкнути" : "Вимкнути"}
                </button>
              ))}
            </div>
            <p className="text-xs text-slate-400">
              Стан реле за даними контролера. Під час тесту, розкладу чи роботи таймера перемикання
              заблоковано.
            </p>
          </section>
        </aside>
      </div>
      <div role="status" aria-live="polite" className="font-medium text-cyan-100">
        {pending ? "Очікуємо підтвердження стенда…" : message || problem}
      </div>
    </div>
  );
}
