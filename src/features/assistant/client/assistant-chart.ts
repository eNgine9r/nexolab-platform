import {
  CHART_SERIES_TOKENS,
  buildChartSegments,
  type ChartRendererScene,
  type ChartSeries,
  type ChartSeriesIdentity,
} from "@/features/charts";
import { deriveChartSourceGapMs } from "@/features/charts/continuity";

import type { AssistantReply } from "../orchestration/orchestrate";
import type { SeriesPoint } from "../tools/series-points";

/**
 * #2285 (AI-08): the chart of a chart answer, built from the statistics evidence through the existing chart system —
 * the same points the statistics were computed from, a break where a bucket had no valid reading, and a historical
 * series (never «live»).
 */

type StatisticsItem = {
  channelId?: string;
  compactLabel?: string;
  label?: string;
  metric?: string;
  unit?: string | null;
  nodeId?: string;
  equipmentId?: string;
  series?: SeriesPoint[];
  seriesMode?: "raw" | "aggregate";
  provenance?: { period?: { from?: string; to?: string; label?: string } };
};

const STATISTICS_TOOLS = new Set(["get_temperature_statistics", "get_pressure_statistics"]);
/**
 * The aggregate behind the statistics has 60 buckets. Empty buckets and failures are explicit breaks already (see
 * series-points.ts), so two neighbouring buckets' readings — up to two bucket widths apart — are never a gap.
 */
const BUCKETS = 60;

/** The chart's heading from what it actually draws (a sensor's own quantity, or both). */
function chartTitle(metrics: readonly string[]): string {
  const isPressure = (metric: string) => metric === "pressure" || metric.startsWith("pressure.");
  const pressure = metrics.some(isPressure);
  const temperature = metrics.some((metric) => !isPressure(metric));
  if (pressure && temperature) return "Температура і тиск";
  return pressure ? "Тиск" : "Температура";
}

export type AnswerChart = { scene: ChartRendererScene; title: string; rangeLabel: string };

export function answerChart(reply: Pick<AssistantReply, "mode" | "plan" | "evidence">): AnswerChart | null {
  if (reply.mode !== "answer" || reply.plan.intent !== "chart") return null;
  const items: StatisticsItem[] = reply.evidence
    .filter(({ tool }) => STATISTICS_TOOLS.has(tool))
    .flatMap(({ result }) => {
      const list = (result as { items?: unknown } | null)?.items;
      return Array.isArray(list) ? (list as StatisticsItem[]) : [];
    });
  const periods = items
    .map((item) => ({
      from: Date.parse(item.provenance?.period?.from ?? ""),
      to: Date.parse(item.provenance?.period?.to ?? ""),
    }))
    .filter(
      (period) => Number.isFinite(period.from) && Number.isFinite(period.to) && period.to > period.from,
    );
  if (!periods.length) return null;
  const fromMs = Math.min(...periods.map((period) => period.from));
  const toMs = Math.max(...periods.map((period) => period.to));
  const bucketWidthMs = (toMs - fromMs) / BUCKETS;
  const series: ChartSeries[] = [];
  items.forEach((item) => {
    const points = item.series ?? [];
    if (!item.channelId || !points.some(([, value]) => value !== null)) return;
    const identity: ChartSeriesIdentity = {
      nodeId: item.nodeId ?? "",
      equipmentId: item.equipmentId ?? "",
      channelId: item.channelId,
      metric: item.metric ?? "temperature",
      nativeUnit: item.unit ?? "",
    };
    const token = CHART_SERIES_TOKENS[series.length % CHART_SERIES_TOKENS.length];
    const samples = points.map(([timestampMs, value], index) => ({
      id: `${item.channelId}:${index}`,
      timestampMs,
      value,
      // an empty bucket is a missing measurement, not a reading of another quality
      quality: "valid" as const,
    }));
    // #2285 review: raw readings keep the continuity of their own cadence alone (the chart system's rule); only the
    // extrema of neighbouring aggregate buckets, up to two bucket widths apart, are never a gap
    const cadenceGapMs = deriveChartSourceGapMs(samples);
    const maximumSourceGapMs =
      item.seriesMode === "raw" ? cadenceGapMs : Math.max(cadenceGapMs, bucketWidthMs * 2.5);
    series.push({
      identity,
      name: item.compactLabel || item.label || item.channelId,
      colorToken: token.color,
      dashStyle: token.dashStyle,
      markerShape: token.markerShape,
      freshness: "historical",
      segments: buildChartSegments(identity, samples, { maximumSourceGapMs }),
      visible: true,
      semanticMode: "instantaneous",
      displayPrecision: 1,
    });
  });
  if (!series.length) return null;
  const rangeLabel = items.find((item) => item.provenance?.period?.label)?.provenance?.period?.label ?? "";
  return {
    scene: { series, xDomain: { fromMs, toMs }, displayTimeZone: "Europe/Kyiv" },
    title: chartTitle(series.map((item) => item.identity.metric)),
    rangeLabel,
  };
}
