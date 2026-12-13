import type { SessionChannelStatistics, SessionStage } from "@/lib/sessions/types";

/** #1934: display helpers for the shared session statistics (react-free so they are unit-testable). */

export interface StatisticsGroup {
  stageId: string | null;
  label: string;
  rows: SessionChannelStatistics[];
}

export function groupSessionStatistics(
  items: readonly SessionChannelStatistics[],
  stages: readonly Pick<SessionStage, "id" | "name" | "sequence_index">[],
): StatisticsGroup[] {
  const groups: StatisticsGroup[] = [];
  const whole = items.filter((item) => item.stage_id === null);
  if (whole.length > 0) groups.push({ stageId: null, label: "Уся сесія", rows: whole });
  const ordered = [...stages].sort((left, right) => left.sequence_index - right.sequence_index);
  const known = new Set<string>();
  for (const stage of ordered) {
    known.add(stage.id);
    const rows = items.filter((item) => item.stage_id === stage.id);
    if (rows.length > 0) groups.push({ stageId: stage.id, label: `Етап: ${stage.name}`, rows });
  }
  const unknown = items.filter((item) => item.stage_id !== null && !known.has(item.stage_id));
  for (const stageId of [...new Set(unknown.map((item) => item.stage_id as string))]) {
    groups.push({
      stageId,
      label: `Етап ${stageId}`,
      rows: unknown.filter((item) => item.stage_id === stageId),
    });
  }
  return groups;
}

export function formatStatisticValue(value: number | null, digits = 2): string {
  return value === null || !Number.isFinite(value) ? "—" : value.toFixed(digits);
}

export function formatDurationSeconds(seconds: number): string {
  const rounded = Math.round(seconds);
  if (rounded < 60) return `${rounded} с`;
  const minutes = Math.round(rounded / 60);
  if (minutes < 60) return `${minutes} хв`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest === 0 ? `${hours} год` : `${hours} год ${rest} хв`;
}

export function formatGaps(row: Pick<SessionChannelStatistics, "gap_count" | "longest_gap_seconds">): string {
  if (row.gap_count === 0) return "Немає";
  const longest =
    row.longest_gap_seconds === null ? "" : `, найдовший ${formatDurationSeconds(row.longest_gap_seconds)}`;
  return `${row.gap_count}${longest}`;
}

export function formatTimeInRange(
  row: Pick<SessionChannelStatistics, "time_in_range_ratio" | "out_of_range_count" | "limited_count">,
): string {
  if (row.limited_count === 0) return "Межі не задані";
  const outside = row.out_of_range_count > 0 ? `${row.out_of_range_count} поза межами` : "";
  // a single sample has no interval, so only the count is known
  if (row.time_in_range_ratio === null) return outside || "У межах";
  const share = `${(row.time_in_range_ratio * 100).toFixed(1)} %`;
  return outside ? `${share} · ${outside}` : share;
}

/**
 * #1951: a server without the statistics endpoint (deployed before #1934) answers 404 without a domain code; the
 * panel is then hidden instead of showing an error on every session. A missing session keeps its own error.
 */
export function isStatisticsUnavailable(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const { status, code } = error as { status?: unknown; code?: unknown };
  return status === 404 && code !== "session_not_found";
}
