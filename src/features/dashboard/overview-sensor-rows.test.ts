import { describe, expect, it } from "vitest";

import type { TelemetrySample } from "@/lib/telemetry/types";

import {
  cabinetSensorHistoryHref,
  looseSensorHistoryHref,
  overviewSensorGroups,
  overviewSensorStateLabel,
  overviewSensorSummary,
} from "./overview-sensor-rows";

const NOW = Date.parse("2026-12-04T14:41:00Z");

function sample(
  channel_id: string,
  value: number | null,
  overrides: Partial<TelemetrySample> = {},
): TelemetrySample {
  return {
    event_id: `e-${channel_id}`,
    node_id: "edge-01",
    equipment_id: `K${channel_id.split("-")[0]}`,
    channel_id,
    metric: "temperature.probe",
    unit: "degC",
    value,
    quality: value === null ? "sensor_error" : "valid",
    source: "xjp60d",
    alarm: null,
    captured_at: "2026-12-04T14:40:55Z",
    raw_value: null,
    raw_status: null,
    ...overrides,
  } as TelemetrySample;
}

const cabinets = {
  "edge-01/106-01": { id: "cab-a", name: "Вітрина А" },
  "edge-01/106-02": { id: "cab-a", name: "Вітрина А" },
  "edge-01/107-01": { id: "cab-b", name: "Вітрина Б" },
};
const sources = { userNames: { "edge-01/106-01": "Повітря на виході", "edge-01/106-02": "Випарник" } };

describe("#2113 Overview rows: which object, what reading, how fresh", () => {
  it("groups sensors by cabinet, keeps zero and negative readings and links to the 24-hour history", () => {
    const groups = overviewSensorGroups(
      [sample("106-01", 0), sample("106-02", -6.4), sample("107-01", 1.9), sample("108-03", 21.3)],
      NOW,
      { cabinets, sources },
    );
    expect(groups.map((group) => [group.name, group.rows.map((row) => [row.name, row.value])])).toEqual([
      [
        "Вітрина А",
        [
          ["Випарник", -6.4],
          ["Повітря на виході", 0],
        ],
      ],
      ["Вітрина Б", [["Датчик 1", 1.9]]],
      // a device that is not placed on a cabinet is named by the device, after the cabinets
      ["K108", [["Датчик 3", 21.3]]],
    ]);
    const exit = groups[0].rows[1];
    expect(exit.kind).toBe("current");
    expect(overviewSensorStateLabel(exit, NOW)).toBe("Актуально");
    expect(exit.href).toBe(cabinetSensorHistoryHref("cab-a", exit.key));
    expect(exit.href).toContain("/refrigeration/cab-a?tab=graphs&range=24h&returnTo=%2F&compare=");
    expect(groups[0].href).toBe("/refrigeration/cab-a?returnTo=%2F");
    expect(groups[2].href).toBeNull();
    expect(groups[2].rows[0].href).toBe(looseSensorHistoryHref(groups[2].rows[0].key));
    expect(groups[2].rows[0].href).toContain("/live?workspace=explorer&range=24h&compare=");
    // the technical identity stays available for the tooltip only
    expect(exit.name).not.toContain("106-01");
    expect(exit.technical).toContain("106-01");
  });

  it("puts the cabinet with a deviation first and never shows a failed poll as a number", () => {
    const groups = overviewSensorGroups(
      [
        sample("106-01", 3.8),
        sample("107-01", null, { quality: "sensor_error", value: 85 }),
        sample("108-03", null, { quality: "communication_error" }),
      ],
      NOW,
      {
        cabinets,
        sources,
        lastValidFor: (key) => (key.includes("107-01") ? { value: 1.9, atMs: NOW - 31 * 60_000 } : null),
      },
    );
    expect(groups.map((group) => [group.name, group.problem])).toEqual([
      ["Вітрина Б", true],
      ["K108", true],
      ["Вітрина А", false],
    ]);
    const failed = groups[0].rows[0];
    expect(failed).toMatchObject({ kind: "sensor_error", value: null, problem: true });
    expect(failed.lastValid).toEqual({ value: 1.9, atMs: NOW - 31 * 60_000 });
    expect(overviewSensorStateLabel(failed, NOW)).toBe("Помилка датчика");
    const offline = groups[1].rows[0];
    expect(offline).toMatchObject({ kind: "communication_error", value: null, lastValid: null });
    expect(overviewSensorStateLabel(offline, NOW)).toBe("Немає зв’язку");
  });

  it("names freshness and the alarm separately, and both when both apply", () => {
    const stale = sample("106-01", 3.8, { captured_at: "2026-12-04T14:29:00Z" });
    const alarmed = sample("106-02", 9.4, { alarm: "high" });
    const staleAlarmed = sample("107-01", 9.9, { alarm: "high", captured_at: "2026-12-04T12:41:00Z" });
    const rows = overviewSensorGroups([stale, alarmed, staleAlarmed], NOW, { cabinets, sources }).flatMap(
      (group) => group.rows,
    );
    const label = (channel: string) =>
      overviewSensorStateLabel(
        rows.find((row) => row.channelId === channel)!,
        NOW,
      );
    expect(label("106-01")).toBe("Застаріло · 12 хв тому");
    expect(label("106-02")).toBe("Вище межі");
    expect(label("107-01")).toBe("Вище межі · застаріло · 2 год тому");
    // a stale reading keeps its value (shown dimmed, with its age), an alarm is a problem, staleness alone is not
    expect(rows.find((row) => row.channelId === "106-01")).toMatchObject({ value: 3.8, problem: false });
    expect(rows.find((row) => row.channelId === "106-02")).toMatchObject({ problem: true });
  });

  it("tells equal names apart inside one group and counts the summary", () => {
    const groups = overviewSensorGroups(
      [
        sample("106-01", 3.8),
        sample("107-01", 4.1, { captured_at: "2026-12-04T14:00:00Z" }),
        sample("108-03", null, { quality: "sensor_error" }),
      ],
      NOW,
      {
        cabinets: {
          "edge-01/106-01": { id: "cab-a", name: "Вітрина А" },
          "edge-01/107-01": { id: "cab-a", name: "Вітрина А" },
        },
      },
    );
    const names = groups.find((group) => group.name === "Вітрина А")!.rows.map((row) => row.name);
    expect(new Set(names).size).toBe(2);
    expect(names.every((name) => name.startsWith("Датчик 1 · "))).toBe(true);
    expect(overviewSensorSummary(groups)).toEqual({ total: 3, current: 1, stale: 1, failed: 1, alarms: 0 });
  });
});
