"use client";

import { RefreshCw, Sigma } from "lucide-react";
import { useCallback, useEffect, useState } from "react";

import {
  metricLabel,
  seriesOperatorName,
  unitLabel,
  type OperatorNameSources,
} from "@/features/charts/operator-names";
import { createSessionApiClient } from "@/lib/sessions/api-client";
import type {
  SessionBinding,
  SessionChannelStatistics,
  SessionStage,
  SessionState,
  SessionStatistics,
} from "@/lib/sessions/types";

import {
  formatGaps,
  formatStatisticValue,
  formatTimeInRange,
  groupSessionStatistics,
  isStatisticsUnavailable,
} from "./session-statistics-format";

type LoadState =
  | { status: "unavailable" }
  | { status: "loading"; data: SessionStatistics | null }
  | { status: "ready"; data: SessionStatistics }
  | { status: "error"; data: SessionStatistics | null; message: string };

/**
 * #1934: the statistics of the whole session and of each stage, computed on the server by the same module as the
 * report protocol, so the screen and the protocol show the same numbers. Loaded on opening, after a lifecycle
 * change and on request; not on every 5 s workspace poll (the whole session is read).
 */
/** #1852: the operator's name of a statistics row; the node comes from the session's own binding. */
export function statisticsRowName(
  row: Pick<SessionChannelStatistics, "equipment_id" | "channel_id" | "metric">,
  bindings: readonly Pick<SessionBinding, "node_id" | "equipment_id" | "channel_id" | "metric">[],
  sources?: OperatorNameSources,
) {
  const binding =
    bindings.find(
      (item) =>
        item.equipment_id === row.equipment_id &&
        item.channel_id === row.channel_id &&
        item.metric === row.metric,
    ) ??
    bindings.find((item) => item.equipment_id === row.equipment_id && item.channel_id === row.channel_id);
  return seriesOperatorName(
    {
      nodeId: binding?.node_id ?? "",
      equipmentId: row.equipment_id,
      channelId: row.channel_id,
      metric: row.metric,
    },
    sources,
  );
}

export function SessionStatisticsPanel({
  sessionId,
  organizationId,
  sessionState,
  stages,
  bindings = [],
  nameSources,
}: {
  sessionId: string;
  organizationId?: string;
  sessionState: SessionState;
  stages: readonly SessionStage[];
  bindings?: readonly SessionBinding[];
  nameSources?: OperatorNameSources;
}) {
  const [state, setState] = useState<LoadState>({ status: "loading", data: null });
  const [generation, setGeneration] = useState(0);

  const load = useCallback(
    async (signal: AbortSignal) => {
      setState((current) => ({
        status: "loading",
        data: current.status === "unavailable" ? null : current.data,
      }));
      try {
        const data = await createSessionApiClient({ organizationId }).statistics(sessionId, signal);
        if (!signal.aborted) setState({ status: "ready", data });
      } catch (error) {
        if (signal.aborted) return;
        if (isStatisticsUnavailable(error)) {
          setState({ status: "unavailable" });
          return;
        }
        setState((current) => ({
          status: "error",
          data: current.status === "unavailable" ? null : current.data,
          message: error instanceof Error ? error.message : "Не вдалося обчислити статистику.",
        }));
      }
    },
    [organizationId, sessionId],
  );

  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => void load(controller.signal), 0);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [generation, load, sessionState]);

  if (state.status === "unavailable") return null;
  const groups = state.data ? groupSessionStatistics(state.data.items, stages) : [];

  return (
    <section className="panel p-5 sm:p-6" aria-label="Статистика за період випробування">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <p className="text-[9px] font-semibold tracking-[0.16em] text-cyan-300 uppercase">
            Статистика за період випробування
          </p>
          <p className="mt-1 max-w-2xl text-[10px] leading-5 text-slate-500">
            Ті самі правила, що й у протоколі звіту: враховуються лише валідні вимірювання, періоди паузи
            виключено, пропуски — інтервали, довші за потрійний звичайний інтервал опитування.
          </p>
        </div>
        <button
          type="button"
          className="secondary-button gap-2"
          onClick={() => setGeneration((value) => value + 1)}
          disabled={state.status === "loading"}
        >
          <RefreshCw className={`h-4 w-4 ${state.status === "loading" ? "animate-spin" : ""}`} />
          Перерахувати
        </button>
      </div>

      {state.status === "error" && (
        <p role="alert" className="mt-3 text-[10px] text-amber-200">
          Статистику не оновлено: {state.message}
        </p>
      )}
      {state.status === "loading" && !state.data && (
        <p className="mt-4 text-[10px] text-slate-500">Обчислення статистики…</p>
      )}
      {state.data && groups.length === 0 && (
        <p className="mt-4 flex items-center gap-2 text-[10px] text-slate-500">
          <Sigma className="h-4 w-4" />
          Ще немає вимірювань, прив’язаних до сесії.
        </p>
      )}

      {groups.map((group) => (
        <div key={group.stageId ?? "session"} className="mt-4 overflow-x-auto">
          <p className="mb-2 text-[10px] font-semibold text-white">{group.label}</p>
          <table className="w-full min-w-[760px] text-left text-[10px]">
            <thead className="text-[9px] tracking-wide text-slate-500 uppercase">
              <tr>
                <th className="py-1.5 pr-3 font-medium">Датчик</th>
                <th className="py-1.5 pr-3 font-medium">Враховано / недійсні / пауза</th>
                <th className="py-1.5 pr-3 font-medium">Мін</th>
                <th className="py-1.5 pr-3 font-medium">Макс</th>
                <th className="py-1.5 pr-3 font-medium">Середнє</th>
                <th className="py-1.5 pr-3 font-medium">СКВ</th>
                <th className="py-1.5 pr-3 font-medium">Пропуски</th>
                <th className="py-1.5 font-medium">У межах</th>
              </tr>
            </thead>
            <tbody className="text-slate-300">
              {group.rows.map((row) => {
                const name = statisticsRowName(row, bindings, nameSources);
                return (
                  <tr
                    key={`${row.equipment_id}:${row.channel_id}:${row.metric}:${row.unit}`}
                    className="border-t border-white/5"
                  >
                    <td className="py-1.5 pr-3" title={name.technical}>
                      <span className="text-cyan-200">{name.name}</span>
                      <span className="ml-1 text-slate-500">
                        {name.device} · {metricLabel(row.metric)}, {unitLabel(row.unit)}
                      </span>
                    </td>
                    <td className="py-1.5 pr-3">
                      {row.valid_count} / {row.invalid_count} / {row.paused_count}
                    </td>
                    <td className="py-1.5 pr-3">{formatStatisticValue(row.minimum)}</td>
                    <td className="py-1.5 pr-3">{formatStatisticValue(row.maximum)}</td>
                    <td className="py-1.5 pr-3">{formatStatisticValue(row.mean)}</td>
                    <td className="py-1.5 pr-3">{formatStatisticValue(row.stddev, 3)}</td>
                    <td className="py-1.5 pr-3">{formatGaps(row)}</td>
                    <td className="py-1.5">{formatTimeInRange(row)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ))}
    </section>
  );
}
