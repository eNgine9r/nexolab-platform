"use client";

import { BookTemplate, DoorOpen, Plus, RefreshCw } from "lucide-react";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { usePlatformAccount } from "@/components/dashboard/platform-account-boundary";
import { canSeePlatformDestination } from "@/components/dashboard/sidebar";
import { DoorProgramPanel } from "@/components/sessions/door-program-panel";
import { useDoorKiosk } from "@/components/sessions/use-door-kiosk";
import { confirmLeaveIfUnsaved } from "@/features/navigation/unsaved-changes";
import { hasPermission } from "@/features/security/security-session";
import { createSessionApiClient } from "@/lib/sessions/api-client";
import { canPrepareProgram, savedProgram, type DoorProgram } from "@/lib/sessions/door-program";
import type { LaboratorySession } from "@/lib/sessions/types";
import { SessionClientError } from "@/lib/sessions/runtime-config";
import { SESSION_STATE_LABELS } from "@/lib/sessions/view-model";
import { DoorEvidence } from "./door-evidence";
import { DoorSessionPicker, matchesScope } from "./door-session-picker";
import { DoorTemplate, readTemplate } from "./door-template";
import { DoorWifi } from "./door-wifi";

const Wizard = lazy(() =>
  import("@/components/sessions/session-wizard").then((m) => ({ default: m.SessionWizard })),
);
type Access = {
  organizationId: string;
  identity: string;
  manage: boolean;
  operate: boolean;
  telemetry: boolean;
};
type View = { kind: "template" | "picker" | "wizard" } | { kind: "session"; id: string };

export function DoorOpeningWorkspace() {
  const security = usePlatformAccount()?.security;
  const organizationId = security?.membership?.organizationId;
  const session = security?.session;
  if (security?.mode === "demo")
    return <p className="panel p-5">Для роботи зі стендом увійдіть у локальний NEXOLAB.</p>;
  if (
    security?.mode !== "live" ||
    security.state !== "ready" ||
    !session?.identity.id ||
    !organizationId ||
    !canSeePlatformDestination(security, "/doors")
  ) {
    return (
      <p className="panel p-5" role="alert">
        Немає доступу до програм відкривання дверей у цій організації.
      </p>
    );
  }
  const access = {
    identity: session.identity.id,
    organizationId,
    manage: hasPermission(session, organizationId, "sessions.manage"),
    operate: hasPermission(session, organizationId, "sessions.operate"),
    telemetry: hasPermission(session, organizationId, "telemetry.read"),
  };
  return <Workspace key={JSON.stringify(access)} {...access} />;
}

function Workspace({ organizationId, identity, manage, operate, telemetry }: Access) {
  const account = usePlatformAccount();
  const storageKey = "nexolab.doors.template.v1." + JSON.stringify([organizationId, identity]);
  const [template, setTemplate] = useState(() => (manage ? readTemplate(storageKey) : null));
  const [view, setView] = useState<View>({ kind: manage ? "template" : "picker" });
  const [revision, setRevision] = useState(0);
  const kiosk = useDoorKiosk(operate ? organizationId : "");
  const locked =
    Boolean(account?.operationPending) || kiosk.status === "sending" || kiosk.status === "received";
  const selected = view.kind === "session" ? view.id : null;
  const detail = useRef<HTMLDivElement>(null);

  function choose(next: View) {
    if (locked) return;
    if (next.kind !== view.kind || (next.kind === "session" && selected !== next.id)) {
      if (!confirmLeaveIfUnsaved()) return;
      setView(next);
    }
    if (next.kind !== "wizard") detail.current?.focus();
  }
  return (
    <div
      className="space-y-4 text-slate-300 [&_button:disabled]:cursor-not-allowed [&_button:disabled]:opacity-50"
      data-testid="door-workspace"
    >
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <span className="rounded-xl border border-cyan-300/20 bg-cyan-400/10 p-2.5">
            <DoorOpen aria-hidden className="size-6 text-cyan-200" />
          </span>
          <div>
            <p className="text-[11px] font-medium tracking-widest text-cyan-200">ISO 23953</p>
            <h1 className="text-xl font-semibold text-white sm:text-2xl">Відкривання дверей</h1>
          </div>
        </div>
        {manage && (
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className="secondary-button gap-1.5 aria-pressed:border-cyan-300/50! aria-pressed:text-cyan-200!"
              aria-pressed={view.kind === "template"}
              disabled={locked}
              onClick={() => choose({ kind: "template" })}
            >
              <BookTemplate className="size-4" aria-hidden />
              Мій шаблон
            </button>
            {view.kind === "wizard" ? (
              <button
                type="button"
                className="secondary-button"
                disabled={locked}
                onClick={() => choose({ kind: "picker" })}
              >
                До списку сесій
              </button>
            ) : (
              <button
                type="button"
                className="primary-button gap-1.5"
                data-testid="door-new"
                disabled={locked}
                onClick={() => choose({ kind: "wizard" })}
              >
                <Plus className="size-4" aria-hidden />
                Створити сесію
              </button>
            )}
          </div>
        )}
      </header>
      {kiosk.status !== "unavailable" && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-cyan-300/25 bg-cyan-400/5 p-3 text-xs">
          <p>
            {kiosk.status === "expired" || kiosk.status === "failed"
              ? "З’єднання завершено. Повторіть вибір на стенді."
              : kiosk.status === "received"
                ? "Звірте отримані параметри на стенді."
                : "Вікно кіоску · На вибір і передавання збереженої програми є 5 хв від відкриття."}
          </p>
          <button
            type="button"
            className="secondary-button"
            disabled={account?.operationPending || kiosk.status === "sending"}
            onClick={() => {
              if (window.opener && confirmLeaveIfUnsaved()) window.close();
            }}
          >
            Повернутися на стенд
          </button>
        </div>
      )}
      {view.kind === "wizard" ? (
        <Suspense fallback={<p role="status">Завантажуємо майстер сесій…</p>}>
          <Wizard
            onCreated={(id) => {
              setRevision((n) => n + 1);
              setView({ kind: "session", id });
            }}
          />
        </Suspense>
      ) : (
        <div className="grid min-w-0 items-start gap-4 xl:grid-cols-[18rem_minmax(0,1fr)]">
          <DoorSessionPicker
            organizationId={organizationId}
            locked={locked}
            selected={selected}
            revision={revision}
            onPick={(id) => choose({ kind: "session", id })}
          />
          <div ref={detail} tabIndex={-1} className="min-w-0 scroll-mt-24 space-y-3 outline-none">
            {view.kind === "template" && manage ? (
              <DoorTemplate storageKey={storageKey} template={template} onSaved={setTemplate} />
            ) : view.kind === "session" ? (
              <ChosenSession
                key={view.id}
                id={view.id}
                organizationId={organizationId}
                manage={manage}
                telemetry={telemetry}
                template={template}
                kiosk={kiosk}
                locked={locked}
                onRefresh={() => setRevision((n) => n + 1)}
              />
            ) : (
              <section className="panel space-y-2 p-5 text-sm">
                <h2 className="font-semibold text-white">Виберіть сесію випробування</h2>
                <p>
                  Для передавання відкрийте цю сторінку з кіоску та виберіть чернетку або готову сесію зі
                  збереженою програмою.
                </p>
                {telemetry && (
                  <p>Для розпочатих випробувань доступне порівняння журналу команд із температурою.</p>
                )}
              </section>
            )}
          </div>
        </div>
      )}
      <DoorWifi organizationId={organizationId} />
    </div>
  );
}

type ChosenProps = Pick<Access, "organizationId" | "manage" | "telemetry"> & {
  id: string;
  template: DoorProgram | null;
  kiosk: ReturnType<typeof useDoorKiosk>;
  locked: boolean;
  onRefresh: () => void;
};
function ChosenSession({
  id,
  organizationId,
  manage,
  telemetry,
  template,
  kiosk,
  locked,
  onRefresh,
}: ChosenProps) {
  const [revision, setRevision] = useState(0);
  const [state, setState] = useState<{ revision: number; session?: LaboratorySession; failed: boolean }>();
  const session = state?.session;
  const busy = revision !== state?.revision;
  const failed = Boolean(state?.failed);
  function refresh() {
    setRevision((n) => n + 1);
    onRefresh();
  }

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const client = createSessionApiClient({
          organizationId,
          fetch: (input, init) => fetch(input, { ...init, cache: "no-store" }),
        });
        const current = await client.getSession(id, controller.signal);
        if (current.id !== id || !matchesScope(current, organizationId))
          throw new Error("Unexpected session");
        if (!controller.signal.aborted) setState({ revision, session: current, failed: false });
      } catch (error) {
        const denied = error instanceof SessionClientError && (error.status === 401 || error.status === 403);
        if (!controller.signal.aborted)
          setState((previous) => ({
            revision,
            session: denied ? undefined : previous?.session,
            failed: true,
          }));
      }
    }
    void load();
    return () => controller.abort();
  }, [id, organizationId, revision]);
  return (
    <>
      <section className="panel p-4 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0 space-y-1 wrap-anywhere">
            {session && (
              <>
                <h2 className="text-base font-semibold text-white">
                  {session.session_number} · {session.title}
                </h2>
                <p>
                  {session.test_object} · {SESSION_STATE_LABELS[session.state]}
                  {!canPrepareProgram(session) && " · Лише перегляд"}
                </p>
              </>
            )}
            {busy ? (
              <p role="status">Звіряємо сесію…</p>
            ) : (
              failed && (
                <p role="alert" className="text-amber-200">
                  Немає підтвердження від сервера. Оновіть сесію перед продовженням.
                </p>
              )
            )}
          </div>
          <button
            type="button"
            className="secondary-button gap-1.5"
            disabled={busy || locked}
            onClick={refresh}
          >
            <RefreshCw className="size-4" aria-hidden />
            Оновити сесію
          </button>
        </div>
      </section>
      {session && (
        <>
          {savedProgram(session) === null && !(manage && canPrepareProgram(session)) ? (
            <p className="panel p-4 text-sm">Для цієї сесії програму не збережено.</p>
          ) : (
            <DoorProgramPanel
              session={session}
              busy={busy || locked}
              offline={failed}
              refresh={refresh}
              standalone={{ template, kiosk }}
            />
          )}
          {session.started_at && telemetry && <DoorEvidence session={session} />}
        </>
      )}
    </>
  );
}
