import { describe, expect, it } from "vitest";

import type { SessionChannelStatistics } from "@/lib/sessions/types";

import {
  formatDurationSeconds,
  formatGaps,
  formatStatisticValue,
  formatTimeInRange,
  groupSessionStatistics,
  isStatisticsUnavailable,
} from "./session-statistics-format";

function row(stageId: string | null, channelId = "t1"): SessionChannelStatistics {
  return {
    equipment_id: "cabinet-1",
    channel_id: channelId,
    metric: "temperature.probe",
    unit: "°C",
    stage_id: stageId,
    sample_count: 10,
    valid_count: 8,
    invalid_count: 1,
    paused_count: 1,
    minimum: 1,
    maximum: 5,
    mean: 3,
    stddev: 1.25,
    first_captured_at: null,
    last_captured_at: null,
    median_interval_seconds: 10,
    gap_count: 0,
    longest_gap_seconds: null,
    limited_seconds: 0,
    in_range_seconds: 0,
    time_in_range_ratio: null,
    out_of_range_count: 0,
    limited_count: 0,
  };
}

describe("session statistics display (#1934)", () => {
  it("groups the whole session first, then stages in their order", () => {
    const groups = groupSessionStatistics(
      [row("stage-b"), row(null), row("stage-a"), row("stage-x")],
      [
        { id: "stage-b", name: "Основне", sequence_index: 1 },
        { id: "stage-a", name: "Підготовка", sequence_index: 0 },
      ],
    );
    expect(groups.map((group) => group.label)).toEqual([
      "Уся сесія",
      "Етап: Підготовка",
      "Етап: Основне",
      "Етап stage-x",
    ]);
  });

  it("formats values, gaps, durations and time in range for operators", () => {
    expect(formatStatisticValue(null)).toBe("—");
    expect(formatStatisticValue(1.255, 1)).toBe("1.3");
    expect(formatDurationSeconds(45)).toBe("45 с");
    expect(formatDurationSeconds(300)).toBe("5 хв");
    expect(formatDurationSeconds(5400)).toBe("1 год 30 хв");
    expect(formatGaps({ gap_count: 0, longest_gap_seconds: null })).toBe("Немає");
    expect(formatGaps({ gap_count: 2, longest_gap_seconds: 600 })).toBe("2, найдовший 10 хв");
    expect(formatTimeInRange({ time_in_range_ratio: null, out_of_range_count: 0, limited_count: 0 })).toBe(
      "Межі не задані",
    );
    expect(formatTimeInRange({ time_in_range_ratio: 0.975, out_of_range_count: 3, limited_count: 40 })).toBe(
      "97.5 % · 3 поза межами",
    );
    // one sample against a limit: no time share, but the violation is still shown
    expect(formatTimeInRange({ time_in_range_ratio: null, out_of_range_count: 1, limited_count: 1 })).toBe(
      "1 поза межами",
    );
  });
});

describe("statistics availability (#1951)", () => {
  it("hides the panel only when the server has no statistics endpoint", () => {
    expect(isStatisticsUnavailable({ status: 404, code: "http" })).toBe(true);
    expect(isStatisticsUnavailable({ status: 404, code: "session_not_found" })).toBe(false);
    expect(isStatisticsUnavailable({ status: 503, code: "http" })).toBe(false);
    expect(isStatisticsUnavailable(new Error("network"))).toBe(false);
  });
});
