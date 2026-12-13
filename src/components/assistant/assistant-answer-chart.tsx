"use client";

import { useState } from "react";

import { RefrigerationControllerChart } from "@/components/refrigeration/refrigeration-controller-chart";
import type { AnswerChart } from "@/features/assistant/client/assistant-chart";
import type { ChartXDomain } from "@/features/charts/domain";

/**
 * #2285 (AI-08): the chart of a chart answer, drawn by the existing chart system (legend, cursor, zoom, PNG export).
 * The series are historical: they belong to the answer's period and are never shown as live.
 */
export function AssistantAnswerChart({ chart }: { chart: AnswerChart }) {
  const [cursorMs, setCursorMs] = useState<number | null>(null);
  const [rangeSelection, setRangeSelection] = useState<ChartXDomain | null>(null);
  const [viewport, setViewport] = useState<ChartXDomain | null>(null);
  return (
    <div className="min-w-0" data-testid="assistant-answer-chart">
      <RefrigerationControllerChart
        title={chart.title}
        context="AI Асистент"
        rangeLabel={chart.rangeLabel}
        scene={chart.scene}
        emptyMessage="За цей період немає вимірювань для графіка."
        sharedCursorMs={cursorMs}
        onSharedCursorChange={setCursorMs}
        rangeSelection={rangeSelection}
        onRangeSelectionChange={setRangeSelection}
        viewportDomain={viewport ?? chart.scene.xDomain}
        onViewportChange={setViewport}
      />
    </div>
  );
}
