"use client";

import { AlertTriangle, Archive, CheckCircle2, Pause, Play, RefreshCw, Square } from "lucide-react";
import { useState } from "react";

import { usePlatformAccount } from "@/components/dashboard/platform-account-boundary";
import { TERMINAL_SESSION_STATES } from "@/components/sessions/session-history-window";
import { useOperatorNameSources } from "@/features/charts/use-operator-names";
import { hasPermission } from "@/features/security/security-session";
import type { SessionAction } from "@/lib/sessions/types";
import { ACTIONS_BY_STATE, SESSION_ACTION_LABELS } from "@/lib/sessions/view-model";
import { useAssistantPageContext } from "@/features/assistant/context/page-context-store";

import { useSessionWorkspace } from "./use-session-workspace";
import { DoorProgramPanel } from "./door-program-panel";
import { SessionReportAction } from "./session-report-action";
import { SessionStatisticsPanel } from "./session-statistics-panel";
import {
  ConfigurationEvidence,
  EnergyGrid,
  NotesAndAudit,
  SessionHero,
  StageTimeline,
  TemperatureAndChart,
  WorkspaceError,
  WorkspaceLoading,
} from "./workspace-panels";

export function SessionWorkspace({ sessionId }: { sessionId: string }) {
  // #2441: the assistant panel on this page is about this test session
  useAssistantPageContext({ sessionId });
  const account = usePlatformAccount();
  const canReadAudit = Boolean(
    account?.security.session &&
    account.security.membership &&
    hasPermission(account.security.session, account.security.membership.organizationId, "audit.read"),
  );
  const workspace = useSessionWorkspace(
    sessionId,
    account?.security.membership?.organizationId,
    account?.beginOperation,
    canReadAudit,
  );
  // #1852: the operator's sensor names (cabinet and commissioned names), the same as on every other page
  const nameSources = useOperatorNameSources(account?.security.membership?.organizationId);
  const [pendingAction, setPendingAction] = useState<SessionAction | null>(null);
  const [reason, setReason] = useState("");

  if (!workspace.data && workspace.loading) return <WorkspaceLoading />;
  if (!workspace.data && workspace.error) {
    return <WorkspaceError message={workspace.error.message} onRetry={workspace.refresh} />;
  }
  if (!workspace.data)
    return <WorkspaceError message="Знімок даних випробування недоступний." onRetry={workspace.refresh} />;

  const { data } = workspace;
  const actions = ACTIONS_BY_STATE[data.session.state];

  return (
    <div className="space-y-4">
      <SessionHero
        session={data.session}
        connectionState={workspace.connectionState}
        clock={workspace.clock}
        readOnly={workspace.readOnly}
      />

      <section className="panel flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5">
        <div>
          <p className="text-[9px] font-semibold tracking-[0.16em] text-cyan-300 uppercase">
            Керування випробуванням
          </p>
          <p className="mt-1 text-[10px] text-slate-500">
            Кожна дія записується в журнал сесії з вашим іменем і причиною.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <SessionReportAction session={data.session} pending={workspace.loading || workspace.mutating} />
          <button
            className="secondary-button gap-2"
            onClick={workspace.refresh}
            disabled={workspace.loading || workspace.mutating}
          >
            <RefreshCw className={`h-4 w-4 ${workspace.loading ? "animate-spin" : ""}`} />
            Оновити
          </button>
          {actions.map((action) => (
            <LifecycleButton
              key={action}
              action={action}
              disabled={workspace.mutating || pendingAction !== null}
              onClick={() => {
                if (REASON_REQUIRED.has(action)) {
                  setPendingAction(action);
                  setReason("");
                } else {
                  void workspace.transition(action);
                }
              }}
            />
          ))}
          {workspace.readOnly && (
            <span className="inline-flex h-10 items-center gap-2 rounded-xl border border-slate-300/10 bg-slate-400/[0.04] px-4 text-[10px] font-semibold text-slate-400">
              <Archive className="h-4 w-4" />
              Незмінний перегляд
            </span>
          )}
        </div>
      </section>

      {pendingAction ? (
        <form
          className="panel grid gap-3 p-4 sm:p-5"
          aria-label={`Підтвердження: ${SESSION_ACTION_LABELS[pendingAction]}`}
          onSubmit={(event) => {
            event.preventDefault();
            if (reason.trim().length < REASON_MIN_LENGTH) return;
            const action = pendingAction;
            setPendingAction(null);
            void workspace.transition(action, reason.trim());
          }}
        >
          <p className="text-[11px] font-semibold text-white">{ACTION_CONFIRMATION[pendingAction]}</p>
          <label className="grid gap-1.5 text-[10px] text-slate-400">
            Причина (записується в журнал сесії з вашим іменем)
            <textarea
              required
              minLength={REASON_MIN_LENGTH}
              maxLength={500}
              rows={2}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              className="rounded-xl border border-white/15 bg-[#0b203b] px-3 py-2 text-sm text-white"
              autoFocus
            />
          </label>
          <div className="flex flex-wrap gap-2">
            <button
              type="submit"
              className="secondary-button"
              disabled={workspace.mutating || reason.trim().length < REASON_MIN_LENGTH}
            >
              Підтвердити: {SESSION_ACTION_LABELS[pendingAction].toLowerCase()}
            </button>
            <button type="button" className="secondary-button" onClick={() => setPendingAction(null)}>
              Не виконувати
            </button>
          </div>
        </form>
      ) : null}

      {workspace.error && (
        <div className="rounded-2xl border border-amber-300/15 bg-amber-400/[0.045] p-4">
          <div className="flex items-start gap-3">
            <AlertTriangle className="mt-0.5 h-5 w-5 text-amber-300" />
            <div>
              <p className="text-[11px] font-semibold text-white">Останнє оновлення не завершено</p>
              <p className="mt-1 text-[10px] leading-5 text-slate-400">{workspace.error.message}</p>
              <p className="mt-1 text-[9px] text-slate-600">
                Попередній підтверджений знімок даних залишається видимим і позначений як офлайн.
              </p>
            </div>
          </div>
        </div>
      )}

      {data.session.id === sessionId && (
        <DoorProgramPanel
          session={data.session}
          busy={workspace.mutating || workspace.loading || pendingAction !== null}
          offline={Boolean(workspace.error)}
          refresh={workspace.refresh}
        />
      )}
      <TemperatureAndChart data={data} nameSources={nameSources} />
      <SessionStatisticsPanel
        sessionId={sessionId}
        organizationId={account?.security.membership?.organizationId}
        sessionState={data.session.state}
        stages={data.stages}
        bindings={data.configuration.bindings}
        nameSources={nameSources}
      />
      <EnergyGrid
        samples={data.latest}
        bindings={data.configuration.bindings}
        finished={TERMINAL_SESSION_STATES.has(data.session.state)}
      />
      <StageTimeline
        stages={data.stages}
        currentStageId={data.session.current_stage_id}
        readOnly={workspace.readOnly}
        mutating={workspace.mutating}
        onAdvance={workspace.advanceStage}
      />
      <NotesAndAudit
        notes={data.notes}
        audit={data.audit}
        auditReadable={canReadAudit}
        readOnly={workspace.readOnly}
        mutating={workspace.mutating}
        onAddNote={workspace.addNote}
      />
      <ConfigurationEvidence data={data} />
    </div>
  );
}

/** #1933: actions that end or close a test need a typed reason (ISO/IEC 17025 7.5 technical records). */
const REASON_REQUIRED: ReadonlySet<SessionAction> = new Set(["complete", "cancel", "archive"]);
const REASON_MIN_LENGTH = 5;
const ACTION_CONFIRMATION: Record<SessionAction, string> = {
  prepare: "Підготувати сесію?",
  start: "Запустити випробування?",
  pause: "Призупинити випробування?",
  resume: "Відновити випробування?",
  complete: "Завершити випробування? Після завершення дані сесії стають незмінними.",
  cancel: "Скасувати випробування? Скасовану сесію не можна продовжити.",
  archive: "Перенести сесію в архів?",
};

function LifecycleButton({
  action,
  disabled,
  onClick,
}: {
  action: SessionAction;
  disabled: boolean;
  onClick: () => void;
}) {
  const danger = action === "cancel";
  const complete = action === "complete" || action === "archive";
  return (
    <button
      className={`inline-flex h-10 items-center gap-2 rounded-xl border px-4 text-[10px] font-semibold transition disabled:cursor-not-allowed disabled:opacity-50 ${
        danger
          ? "border-red-400/25 bg-red-500/[0.08] text-red-200 hover:bg-red-500/[0.14]"
          : complete
            ? "border-emerald-400/25 bg-emerald-500/[0.07] text-emerald-200 hover:bg-emerald-500/[0.12]"
            : "border-blue-400/30 bg-blue-500/[0.08] text-cyan-100 hover:bg-blue-500/[0.14]"
      }`}
      disabled={disabled}
      onClick={onClick}
    >
      <ActionIcon action={action} />
      {SESSION_ACTION_LABELS[action]}
    </button>
  );
}

function ActionIcon({ action }: { action: SessionAction }) {
  if (action === "start" || action === "resume") return <Play className="h-4 w-4" />;
  if (action === "pause") return <Pause className="h-4 w-4" />;
  if (action === "complete" || action === "archive") return <CheckCircle2 className="h-4 w-4" />;
  return <Square className="h-4 w-4" />;
}
