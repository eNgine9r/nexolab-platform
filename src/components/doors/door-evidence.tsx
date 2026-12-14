"use client";

import { ChevronDown, History, RefreshCw } from "lucide-react";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { usePlatformAccount } from "@/components/dashboard/platform-account-boundary";
import type { SessionHistoryWindow } from "@/components/sessions/session-chart-domain";
import { loadSessionHistory } from "@/components/sessions/session-history-loader";
import { sessionHistoryWindow, TERMINAL_SESSION_STATES } from "@/components/sessions/session-history-window";
import { formatOperationalTimestamp } from "@/features/display-time/format";
import { useDisplayTimeZone } from "@/hooks/use-display-time-zone";
import { createSessionApiClient } from "@/lib/sessions/api-client";
import type { AttributedTelemetrySample, LaboratorySession } from "@/lib/sessions/types";
import type { TelemetrySample } from "@/lib/telemetry/types";

const SessionTemperatureHistory = lazy(() =>
  import("@/components/sessions/session-temperature-history").then((module) => ({
    default: module.SessionTemperatureHistory,
  })),
);
type Snapshot = { samples: TelemetrySample[]; range: SessionHistoryWindow; truncated: boolean };
type Props = { session: LaboratorySession };

export function DoorEvidence({ session }: Props) {
  const security = usePlatformAccount()?.security;
  if (
    security?.mode !== "live" ||
    security.state !== "ready" ||
    !security.session?.identity.id ||
    !session.organization_id ||
    security.membership?.organizationId !== session.organization_id ||
    !security.membership.permissions?.includes("telemetry.read") ||
    !session.id ||
    !session.started_at ||
    session.state === "draft" ||
    session.state === "ready"
  )
    return null;

  const scope = [
    security.session.identity.id,
    session.organization_id,
    session.id,
    session.node_id,
    TERMINAL_SESSION_STATES.has(session.state),
    session.started_at,
    session.completed_at,
    session.cancelled_at,
  ];
  return <EvidenceDisclosure key={JSON.stringify(scope)} session={session} />;
}

async function readSnapshot(session: LaboratorySession, signal: AbortSignal): Promise<Snapshot> {
  const now = Date.now();
  const range = sessionHistoryWindow(session, now);
  const end = session.completed_at ?? session.cancelled_at;
  if (
    !range ||
    range.fromMs > now ||
    (TERMINAL_SESSION_STATES.has(session.state) && !end) ||
    (end != null && (!Number.isFinite(Date.parse(end)) || Date.parse(end) < range.fromMs))
  )
    throw new Error("Invalid session window");

  const client = createSessionApiClient({
    organizationId: session.organization_id,
    fetch: (input, init) => fetch(input, { ...init, cache: "no-store" }),
  });
  const [history, { toChartSample }] = await Promise.all([
    loadSessionHistory<AttributedTelemetrySample>({
      windowFrom: new Date(range.fromMs),
      windowTo: new Date(range.toMs),
      fetchPage: async (query) => {
        signal.throwIfAborted();
        const page = await client.historyTelemetry(session.id, query, signal);
        if (
          !Array.isArray(page.items) ||
          page.items.length > query.limit ||
          (page.next_offset !== null && !Number.isSafeInteger(page.next_offset)) ||
          page.items.some((row) => {
            const time = Date.parse(row.captured_at);
            return (
              row.session_id !== session.id ||
              row.node_id !== session.node_id ||
              !(time >= query.from.getTime() && time < query.to.getTime())
            );
          })
        )
          throw new Error("Unexpected session history");
        return page;
      },
    }),
    import("@/components/sessions/workspace-panels"),
  ]);
  const samples = history.items
    .filter((sample) => sample.metric.startsWith("temperature"))
    .map(toChartSample);
  return { samples, range, truncated: history.truncated };
}

function EvidenceDisclosure({ session }: Props) {
  const zone = useDisplayTimeZone();
  const request = useRef<AbortController | null>(null);
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [state, setState] = useState<"closed" | "loading" | "ready" | "failed">("closed");
  useEffect(() => () => request.current?.abort(), []);

  async function refresh() {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setState("loading");
    try {
      const result = await readSnapshot(session, controller.signal);
      if (controller.signal.aborted) return;
      setSnapshot(result);
      setState("ready");
    } catch {
      if (controller.signal.aborted) return;
      controller.abort();
      setSnapshot(null);
      setState("failed");
    } finally {
      if (request.current === controller) request.current = null;
    }
  }

  return (
    <details
      className="group/evidence panel min-w-0 text-xs text-slate-300"
      data-testid="door-evidence"
      onToggle={(event) => {
        if (event.target !== event.currentTarget) return;
        if (event.currentTarget.open) void refresh();
        else {
          request.current?.abort();
          request.current = null;
          setSnapshot(null);
          setState("closed");
        }
      }}
    >
      <summary className="flex cursor-pointer list-none items-center gap-3 rounded-2xl p-4 focus-visible:outline-2 focus-visible:outline-cyan-300 sm:px-5">
        <History aria-hidden className="size-5 shrink-0 text-cyan-300" />
        <h2 className="flex-1 text-sm font-semibold text-white">Журнал дверей і температура</h2>
        <ChevronDown aria-hidden className="size-4 shrink-0 group-open/evidence:rotate-180" />
      </summary>
      {state !== "closed" && (
        <div className="min-w-0 border-t border-white/10 p-2 sm:p-4">
          <div className="flex flex-wrap items-center justify-between gap-2 px-2">
            {state === "loading" ? (
              <p role="status">Завантажуємо історію вимірювань…</p>
            ) : state === "failed" ? (
              <p role="alert" className="text-amber-200">
                Не вдалося завантажити історію. Перевірте період сесії, доступ і зв’язок.
              </p>
            ) : (
              snapshot && (
                <p className="text-slate-400">
                  Знімок за період до {formatOperationalTimestamp(snapshot.range.toMs, zone)}
                </p>
              )
            )}
            <button
              type="button"
              disabled={state === "loading"}
              className="secondary-button gap-1.5 disabled:opacity-50"
              onClick={() => void refresh()}
            >
              <RefreshCw aria-hidden className="size-3.5" /> Оновити історію
            </button>
          </div>
          {snapshot?.truncated && (
            <p role="status" className="px-2 pt-2 text-amber-200">
              Досягнуто межі завантаження. Частина вимірювань може бути відсутня.
            </p>
          )}
          {snapshot && (
            <Suspense
              fallback={
                <p role="status" className="p-3">
                  Готуємо графік…
                </p>
              }
            >
              <SessionTemperatureHistory
                session={session}
                samples={snapshot.samples}
                historyWindow={snapshot.range}
                snapshot
              />
            </Suspense>
          )}
        </div>
      )}
    </details>
  );
}
