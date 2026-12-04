"use client";

import { startVisiblePolling } from "@/lib/visible-polling";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { loadSessionHistory } from "@/components/sessions/session-history-loader";
import { sessionHistoryWindow, TERMINAL_SESSION_STATES } from "@/components/sessions/session-history-window";
import { invalidateSessionListReadModels } from "@/features/test-sessions/use-session-list-read-model";
import {
  createIdempotencyKey,
  createOperatorCommand,
  createSessionApiClient,
} from "@/lib/sessions/api-client";
import type {
  AttributedTelemetrySample,
  AuditLogEntry,
  LaboratorySession,
  SessionAction,
  SessionConfiguration,
  SessionEvent,
  SessionNote,
  SessionStage,
  SessionStageType,
} from "@/lib/sessions/types";
import {
  deriveWorkspaceConnectionState,
  isReadOnlySession,
  type WorkspaceConnectionState,
} from "@/lib/sessions/view-model";

const POLL_INTERVAL_MS = 5_000;

/** Recorded for actions that need no typed reason (#1933); complete, cancel and archive always ask for one. */
const DEFAULT_ACTION_REASONS: Record<SessionAction, string> = {
  prepare: "Сесію підготовлено до запуску з робочого місця оператора",
  start: "Випробування запущено з робочого місця оператора",
  pause: "Випробування призупинено з робочого місця оператора",
  resume: "Випробування відновлено з робочого місця оператора",
  complete: "",
  cancel: "",
  archive: "",
};

export interface SessionWorkspaceData {
  session: LaboratorySession;
  configuration: SessionConfiguration;
  events: SessionEvent[];
  stages: SessionStage[];
  notes: SessionNote[];
  audit: AuditLogEntry[];
  latest: AttributedTelemetrySample[];
  history: AttributedTelemetrySample[];
  /** True when the session history exceeded the safety page cap, so the chart is incomplete (#1649). */
  historyTruncated: boolean;
  /** Requested history window (ms), used as the chart x domain (#1662); null without a started session. */
  historyWindow?: { fromMs: number; toMs: number } | null;
}

export interface SessionWorkspaceModel {
  data: SessionWorkspaceData | null;
  connectionState: WorkspaceConnectionState;
  error: Error | null;
  loading: boolean;
  mutating: boolean;
  readOnly: boolean;
  clock: number;
  refresh: () => void;
  transition: (action: SessionAction, reason?: string) => Promise<void>;
  advanceStage: (input: {
    stageType: SessionStageType;
    name: string;
    plannedDurationMinutes: number;
  }) => Promise<void>;
  addNote: (body: string) => Promise<void>;
}

/** FNV-1a 32-bit of the note text: header-safe ASCII, bounded length (#2094 review). */
export function noteFingerprint(text: string): string {
  let hash = 0x811c9dc5;
  for (const char of text) {
    hash ^= char.codePointAt(0) ?? 0;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}

export function useSessionWorkspace(
  sessionId: string,
  organizationId?: string,
  beginAccountOperation?: () => () => void,
  canReadAudit = false,
): SessionWorkspaceModel {
  const [data, setData] = useState<SessionWorkspaceData | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const [loading, setLoading] = useState(true);
  const [mutating, setMutating] = useState(false);
  const [generation, setGeneration] = useState(0);
  const [clock, setClock] = useState(() => Date.now());
  // a ref, not state: a session that becomes terminal must not restart the load effect (an extra full reload)
  const terminal = useRef(false);
  const mutationKeys = useRef(new Map<string, string>());
  const historyCache = useRef<{ sessionId: string; items: AttributedTelemetrySample[] } | null>(null);

  const refresh = useCallback(() => {
    setLoading(true);
    setGeneration((value) => value + 1);
  }, []);

  const load = useCallback(
    async (signal: AbortSignal) => {
      try {
        const client = createSessionApiClient({ organizationId });
        const session = await client.getSession(sessionId, signal);
        // #1931: the whole session period, not the last 24 h (a finished session showed an empty chart)
        const window = sessionHistoryWindow(session, Date.now());
        const historyFrom = window ? new Date(window.fromMs) : null;
        const historyTo = window ? new Date(window.toMs) : new Date();

        const cached = historyCache.current?.sessionId === sessionId ? historyCache.current.items : undefined;
        const [configuration, events, stages, notes, audit, latest, history] = await Promise.all([
          client.getConfiguration(sessionId, signal),
          client.listEvents(sessionId, signal),
          client.listStages(sessionId, signal),
          client.listNotes(sessionId, signal),
          canReadAudit ? client.listAudit(sessionId, signal) : Promise.resolve({ items: [] }),
          client.latestTelemetry(sessionId, { limit: 500 }, signal),
          historyFrom
            ? loadSessionHistory<AttributedTelemetrySample>({
                windowFrom: historyFrom,
                windowTo: historyTo,
                existing: cached,
                fetchPage: ({ from, to, offset, limit }) =>
                  client.historyTelemetry(sessionId, { from, to, offset, limit }, signal),
              })
            : Promise.resolve({ items: [] as AttributedTelemetrySample[], truncated: false }),
        ]);

        if (signal.aborted) return;
        // only a complete snapshot may stop polling; a failed load keeps polling so it recovers by itself
        terminal.current = TERMINAL_SESSION_STATES.has(session.state);
        historyCache.current = { sessionId, items: history.items };
        setData({
          session,
          configuration,
          events: events.items,
          stages,
          notes: notes.items,
          audit: audit.items,
          latest: latest.items,
          history: history.items,
          historyTruncated: history.truncated,
          historyWindow: historyFrom ? { fromMs: historyFrom.getTime(), toMs: historyTo.getTime() } : null,
        });
        setError(null);
        setClock(Date.now());
      } catch (nextError) {
        if (!signal.aborted) {
          setError(
            nextError instanceof Error ? nextError : new Error("Не вдалося завантажити session workspace."),
          );
        }
      } finally {
        if (!signal.aborted) setLoading(false);
      }
    },
    [canReadAudit, organizationId, sessionId],
  );

  useEffect(() => {
    const controller = new AbortController();
    const initialLoad = window.setTimeout(() => void load(controller.signal), 0);
    // #1931: a completed, cancelled or archived session no longer changes; polling 7 endpoints every 5 s
    // only loads the Pi. A user action (refresh, a lifecycle change) still reloads it. The 1 s clock keeps
    // running so the freshness of the last samples still ages and nothing stale stays shown as live.
    // #1804: never overlapping and paused in a hidden tab
    const stopPolling = startVisiblePolling(
      () => (terminal.current ? undefined : load(controller.signal)),
      POLL_INTERVAL_MS,
    );
    const ticker = window.setInterval(() => setClock(Date.now()), 1_000);
    return () => {
      controller.abort();
      window.clearTimeout(initialLoad);
      stopPolling();
      window.clearInterval(ticker);
    };
  }, [generation, load]);

  const runMutation = useCallback(
    async (scope: string, execute: (key: string) => Promise<void>) => {
      const release = beginAccountOperation?.();
      setMutating(true);
      setError(null);
      const key = mutationKeys.current.get(scope) ?? createIdempotencyKey(scope);
      mutationKeys.current.set(scope, key);
      try {
        await execute(key);
        mutationKeys.current.delete(scope);
        invalidateSessionListReadModels(organizationId);
        refresh();
      } catch (nextError) {
        setError(nextError instanceof Error ? nextError : new Error("Не вдалося виконати дію із сесією."));
        throw nextError;
      } finally {
        release?.();
        setMutating(false);
      }
    },
    [beginAccountOperation, organizationId, refresh],
  );

  const transition = useCallback(
    async (action: SessionAction, reason?: string) => {
      // #1933: the operator's own reason is recorded; one-click actions get a plain Ukrainian description
      const recorded = reason?.trim() || DEFAULT_ACTION_REASONS[action];
      await runMutation(`lifecycle-${action}`, async (key) => {
        const client = createSessionApiClient({ organizationId });
        await client.transition(sessionId, action, createOperatorCommand(recorded), key);
      });
    },
    [organizationId, runMutation, sessionId],
  );

  const advanceStage = useCallback(
    async (input: { stageType: SessionStageType; name: string; plannedDurationMinutes: number }) => {
      const nextIndex = data?.stages.length ?? 0;
      await runMutation(`stage-${nextIndex}`, async (key) => {
        const client = createSessionApiClient({ organizationId });
        await client.advanceStage(
          sessionId,
          {
            ...createOperatorCommand(`Entered stage ${input.name}`),
            sequence_index: nextIndex,
            stage_type: input.stageType,
            name: input.name,
            planned_duration_seconds: Math.max(0, input.plannedDurationMinutes * 60),
          },
          key,
        );
      });
    },
    [data?.stages.length, organizationId, runMutation, sessionId],
  );

  const addNote = useCallback(
    async (body: string) => {
      const normalized = body.trim();
      if (!normalized) return;
      // #2094: one idempotency key per note text until it is saved, so a retry never stores it twice. The scope
      // goes into the Idempotency-Key header, so it carries a short hash of the text, never the text itself.
      await runMutation(`note-${noteFingerprint(normalized)}`, async (key) => {
        const client = createSessionApiClient({ organizationId });
        await client.addNote(
          sessionId,
          {
            ...createOperatorCommand("Operator note added from NEXOLAB dashboard"),
            stage_id: data?.session.current_stage_id ?? null,
            body: normalized,
          },
          key,
        );
      });
    },
    [data?.session.current_stage_id, organizationId, runMutation, sessionId],
  );

  const connectionState = useMemo(
    () =>
      deriveWorkspaceConnectionState({
        loading,
        error,
        hasSnapshot: data !== null,
        samples: data?.latest ?? [],
        now: clock,
      }),
    [clock, data, error, loading],
  );

  return {
    data,
    connectionState,
    error,
    loading,
    mutating,
    readOnly: data ? isReadOnlySession(data.session) : true,
    clock,
    refresh,
    transition,
    advanceStage,
    addNote,
  };
}
