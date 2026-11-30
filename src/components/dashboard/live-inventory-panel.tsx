"use client";

import { formatOperationalTimestamp } from "@/features/display-time/format";
import { useDisplayTimeZone } from "@/hooks/use-display-time-zone";
import { AlertTriangle, Boxes, CircleCheck, RadioTower, Server } from "lucide-react";

import { operatorName, technicalDetail } from "@/features/charts/operator-names";
import type { DashboardTelemetryStatus } from "@/lib/telemetry/dashboard-state";
import {
  CHANNEL_STATUS_ISSUE_ORDER,
  type ChannelStatusCounts,
  deriveTelemetryInventory,
} from "@/lib/telemetry/dashboard-inventory";
import type { TelemetrySample } from "@/lib/telemetry/types";
import { liveChannelKey } from "@/features/live/live-telemetry";

function lastSeen(value: string | null, displayTimeZone: string): string {
  if (!value) return "—";
  return formatOperationalTimestamp(new Date(value), displayTimeZone, {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

const issueLabels = {
  out_of_limits: "поза межами (тривога)",
  disconnected: "прилад не передає даних",
  communication_error: "немає зв'язку",
  sensor_error: "помилка датчика",
  stale: "застарілі дані",
  unknown: "невідомий стан",
} as const;

/** #1853: each issue category with its own text, alarms first; empty when there is no issue. */
export function issueBreakdown(counts: ChannelStatusCounts): string {
  return CHANNEL_STATUS_ISSUE_ORDER.filter((category) => counts[category] > 0)
    .map((category) => `${counts[category]} ${issueLabels[category as keyof typeof issueLabels]}`)
    .join(" · ");
}

const stateClasses = {
  online: "border-emerald-300/15 bg-emerald-400/[0.05] text-emerald-300",
  warning: "border-amber-300/15 bg-amber-400/[0.05] text-amber-300",
  offline: "border-slate-400/15 bg-slate-400/[0.05] text-slate-300",
} as const;

const stateLabels = {
  online: "Онлайн",
  warning: "Потребує уваги",
  offline: "Офлайн",
} as const;

const NO_NAMES: Readonly<Record<string, string>> = Object.freeze({});

export function LiveInventoryPanel({
  samples,
  status,
  freshSamples,
  equipmentNames = NO_NAMES,
}: {
  samples: TelemetrySample[];
  status: DashboardTelemetryStatus;
  /** The latest values the Overview already judges fresh (learned per-channel cadence); omit to judge here. */
  freshSamples?: readonly TelemetrySample[];
  /** Commissioned equipment names (#1852); the technical ID stays visible as detail. */
  equipmentNames?: Readonly<Record<string, string>>;
}) {
  const displayTimeZone = useDisplayTimeZone();
  const freshKeys = freshSamples ? new Set(freshSamples.map(liveChannelKey)) : null;
  const inventory = deriveTelemetryInventory(
    samples,
    status,
    undefined, // freshness comes from the Overview's own judgement (clock and learned cadence)
    freshKeys ? (sample) => freshKeys.has(liveChannelKey(sample)) : undefined,
  );

  if (inventory.nodes.length === 0) {
    return (
      <div className="grid min-h-44 place-items-center p-5 text-center">
        <div>
          <RadioTower className="mx-auto h-6 w-6 text-slate-600" />
          <p className="mt-3 text-xs font-medium text-slate-200">Немає даних про обладнання</p>
          <p className="mt-1 text-xs leading-5 text-slate-400">
            Для вибраної організації API не повернув вузлів, приладів або каналів.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-3 p-3 sm:p-4">
      <div className="space-y-2">
        {inventory.nodes.map((node) => (
          <article key={node.nodeId} className="rounded-xl border border-white/[0.06] bg-white/[0.018] p-3">
            <div className="flex items-start gap-2.5">
              <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-white/[0.07] bg-[#071a35] text-cyan-300">
                <Server className="h-4 w-4" aria-hidden="true" />
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="min-w-0 text-xs font-semibold break-all text-white">{node.nodeId}</p>
                  <span
                    className={`shrink-0 rounded-full border px-2 py-1 text-[11px] leading-4 font-medium ${stateClasses[node.state]}`}
                  >
                    {stateLabels[node.state]}
                  </span>
                </div>
                <p className="mt-1 text-[11px] leading-4 text-slate-400">
                  {node.equipmentCount} приладів · {node.channelCount} каналів · дані о{" "}
                  {lastSeen(node.lastCapturedAt, displayTimeZone)}
                </p>
                <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[11px] leading-4">
                  <span className="inline-flex items-center gap-1 text-emerald-300">
                    <CircleCheck className="h-3.5 w-3.5" aria-hidden="true" /> {node.validCount} з{" "}
                    {node.validCount + node.issueCount} останніх значень коректні
                  </span>
                  <span
                    className={
                      node.issueCount > 0
                        ? "inline-flex items-center gap-1 text-amber-300"
                        : "inline-flex items-center gap-1 text-slate-400"
                    }
                  >
                    <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" /> {node.issueCount} з помилкою
                    якості або тривогою
                  </span>
                </div>
                {node.issueCount > 0 ? (
                  <p className="mt-1 text-[11px] leading-4 text-amber-200" data-testid="node-issue-breakdown">
                    {issueBreakdown(node.statusCounts)}
                  </p>
                ) : null}
                <p className="mt-1 text-[11px] leading-4 text-slate-500">
                  Враховано всі канали вузла, зокрема неактуальні; деталі — у реєстрі обладнання.
                </p>
              </div>
            </div>
          </article>
        ))}
      </div>

      <div className="border-t border-white/[0.05] pt-3">
        <div className="mb-2 flex items-center gap-2 text-xs font-medium text-slate-300">
          <Boxes className="h-3.5 w-3.5" aria-hidden="true" />
          Прилади за останніми даними API
        </div>
        <div className="grid gap-2">
          {inventory.equipment.slice(0, 6).map((equipment) => {
            const name = operatorName({
              commissionedName: equipmentNames[equipment.equipmentId],
              technicalId: equipment.equipmentId,
            });
            return (
              <div
                key={`${equipment.nodeId}:${equipment.equipmentId}`}
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/[0.045] bg-black/10 px-3 py-2"
                data-testid="inventory-equipment-row"
              >
                <div className="min-w-0">
                  <p
                    className="text-xs font-medium break-all text-slate-200"
                    title={name.isTechnical ? undefined : technicalDetail(name, "equipment")}
                  >
                    {name.label}
                  </p>
                  <p className="mt-0.5 text-[11px] leading-4 break-words text-slate-400">
                    {name.isTechnical ? "" : `${equipment.equipmentId} · `}
                    {equipment.nodeId} · {equipment.channelCount} каналів
                  </p>
                </div>
                <span
                  className={
                    equipment.issueCount > 0
                      ? "text-[11px] font-medium text-amber-300"
                      : "text-[11px] font-medium text-emerald-300"
                  }
                >
                  {equipment.issueCount > 0
                    ? issueBreakdown(equipment.statusCounts)
                    : `${equipment.validCount} коректні`}
                </span>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
