"use client";

import { useMemo, useState } from "react";

import { ChartRendererHost } from "@/components/charts/chart-renderer-host";
import { downloadChartPng } from "@/components/charts/chart-png-export";
import { ChartShell } from "@/components/charts/chart-shell";
import type { ChartCursorInspection, ChartXDomain } from "@/features/charts/domain";
import { EChartsRendererAdapter } from "@/features/charts/echarts-adapter";
import { displayUnit } from "@/features/charts/units";
import type { LiveChartGroup } from "@/features/live/live-chart";
import { operatorName, technicalDetail } from "@/features/charts/operator-names";

export function LiveChartPanel({
  group,
  rangeLabel,
  sharedCursorMs,
  resetDomain,
  onSharedCursorChange,
  onXDomainChange,
  onResetView,
  onToggleSeries,
  onSoloSeries,
  onShowAllSeries,
  equipmentName,
  compact = false,
}: {
  group: LiveChartGroup;
  /** Registry or commissioned name of the equipment (#1852); the technical ID stays in the tooltip. */
  equipmentName?: string | null;
  rangeLabel: string;
  sharedCursorMs: number | null;
  resetDomain: ChartXDomain;
  onSharedCursorChange: (timestampMs: number | null) => void;
  onXDomainChange: (domain: ChartXDomain) => void;
  onResetView: () => void;
  onToggleSeries: (seriesKey: string) => void;
  onSoloSeries: (seriesKey: string) => void;
  onShowAllSeries?: () => void;
  /** #2119: the compact chart header (one meta line, controls under the plot) for embedded views. */
  compact?: boolean;
}) {
  const adapter = useMemo(() => new EChartsRendererAdapter(), []);
  const [inspection, setInspection] = useState<ChartCursorInspection | null>(null);
  const unitLabel = group.nativeUnits.map(displayUnit).join(" · ") || "без одиниць";
  const name = operatorName({ commissionedName: equipmentName, technicalId: group.equipmentId });

  return (
    <ChartShell
      title={name.isTechnical ? `Обладнання ${name.label}` : name.label}
      titleDetail={technicalDetail(name, "equipment")}
      onExportImage={() => void downloadChartPng(adapter, `Live ${name.label}`)}
      context={unitLabel}
      compact={compact}
      selectedRange={rangeLabel}
      locale="uk"
      series={group.scene.series}
      requestedWindow={resetDomain}
      inspection={inspection}
      onToggleSeries={onToggleSeries}
      onSoloSeries={onSoloSeries}
      onShowAllSeries={onShowAllSeries}
      onResetZoom={() => {
        adapter.resetZoom();
        onResetView();
      }}
    >
      <ChartRendererHost
        adapter={adapter}
        scene={group.scene}
        reducedMotion
        sharedCursorMs={sharedCursorMs}
        interactionDomain={resetDomain}
        onCursor={(nextInspection) => {
          setInspection(nextInspection);
          onSharedCursorChange(nextInspection?.timestampMs ?? null);
        }}
        onXDomainChange={onXDomainChange}
      />
    </ChartShell>
  );
}
