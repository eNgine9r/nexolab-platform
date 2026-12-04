"use client";

import { useMemo, useState } from "react";

import { ChartRendererHost } from "@/components/charts/chart-renderer-host";
import { downloadChartPng } from "@/components/charts/chart-png-export";
import { ChartShell } from "@/components/charts/chart-shell";
import type { ChartCursorInspection, ChartXDomain } from "@/features/charts/domain";
import { EChartsRendererAdapter } from "@/features/charts/echarts-adapter";
import { displayUnit } from "@/features/charts/units";
import type { OverviewChartGroup } from "@/features/dashboard/overview-chart";

export function OverviewChartPanel({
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
}: {
  group: OverviewChartGroup;
  rangeLabel: string;
  sharedCursorMs: number | null;
  resetDomain: ChartXDomain;
  onSharedCursorChange: (timestampMs: number | null) => void;
  onXDomainChange: (domain: ChartXDomain) => void;
  onResetView: () => void;
  onToggleSeries: (seriesKey: string) => void;
  onSoloSeries: (seriesKey: string) => void;
  onShowAllSeries?: () => void;
}) {
  const adapter = useMemo(() => new EChartsRendererAdapter(), []);
  const [inspection, setInspection] = useState<ChartCursorInspection | null>(null);

  return (
    <div data-testid="overview-chart-panel">
      <ChartShell
        title={`Історія температур · ${displayUnit(group.nativeUnit)}`}
        onExportImage={() =>
          void downloadChartPng(adapter, `Історія температур ${displayUnit(group.nativeUnit)}`)
        }
        context="Температура · Огляд"
        compact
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
          onXDomainChange(resetDomain);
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
    </div>
  );
}
