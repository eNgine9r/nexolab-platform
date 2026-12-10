import { describe, expect, it } from "vitest";

import type { TelemetrySample } from "@/lib/telemetry/types";

import {
  cabinetSensorHistoryHref,
  looseSensorHistoryHref,
  overviewSensorGroups,
  overviewSensorStateLabel,
  overviewSensorSummary,
  pausedAlarmChannels,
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

describe("#2186 Overview rows: a placed sensor without a measurement keeps its row (acceptance A6)", () => {
  // the reply holds one of the three placed sensors; the two others did not answer
  const reply = [sample("106-01", 4.2)];

  it("adds nothing until a reply has arrived", () => {
    const groups = overviewSensorGroups(reply, NOW, { cabinets, sources });
    expect(groups.flatMap((group) => group.rows.map((row) => row.channelId))).toEqual(["106-01"]);
  });

  it("lists every placed sensor: the silent ones say so, without a number, in their cabinet", () => {
    const groups = overviewSensorGroups(reply, NOW, { cabinets, sources, placed: { known: reply } });

    expect(
      groups.map((group) => [group.name, group.problem, group.rows.map((row) => row.channelId)]),
    ).toEqual([
      ["Вітрина А", true, ["106-02", "106-01"]],
      ["Вітрина Б", true, ["107-01"]],
    ]);
    const silent = groups[0].rows[0];
    expect(silent).toMatchObject({
      key: "placed:edge-01/106-02",
      name: "Випарник",
      kind: "no_data",
      value: null,
      capturedAtMs: null,
      lastValid: null,
      problem: true,
      href: "/refrigeration/cab-a?tab=graphs&range=24h&returnTo=%2F",
    });
    expect(overviewSensorStateLabel(silent, NOW)).toBe("Немає вимірів");
    // without an operator name the channel is named by its ID, as in the cabinet
    expect(groups[1].rows[0].name).toBe("107-01");
    // the answering sensor is untouched
    expect(groups[0].rows[1]).toMatchObject({
      channelId: "106-01",
      kind: "current",
      value: 4.2,
      problem: false,
    });
    expect(overviewSensorSummary(groups)).toEqual({ total: 3, current: 1, stale: 0, failed: 2, alarms: 0 });
  });

  it("keeps the time and value of a last measurement that is older than a day", () => {
    const old = sample("106-02", 5.1, { captured_at: "2026-12-02T09:00:00Z" });
    const groups = overviewSensorGroups([...reply, old], NOW, {
      cabinets,
      sources,
      placed: { known: [...reply, old] },
    });
    const silent = groups.flatMap((group) => group.rows).find((row) => row.channelId === "106-02");
    expect(silent).toMatchObject({
      kind: "no_data",
      value: null,
      unit: "degC",
      capturedAtMs: Date.parse("2026-12-02T09:00:00Z"),
      lastValid: { value: 5.1, atMs: Date.parse("2026-12-02T09:00:00Z") },
    });
    // it measured before, so it keeps the key of its series: the cabinet's chart finds its history by that key
    // and the row links to the history of exactly this series
    const withData = overviewSensorGroups([old], Date.parse("2026-12-02T09:00:30Z"), { cabinets, sources });
    const seriesKey = withData[0].rows[0].key;
    expect(seriesKey.startsWith("placed:")).toBe(false);
    expect(silent?.key).toBe(seriesKey);
    expect(silent?.href).toBe(cabinetSensorHistoryHref("cab-a", seriesKey));
  });

  it("takes the last valid reading from the loaded history when the newest old sample is a failed poll", () => {
    const failedLongAgo = sample("106-02", null, { captured_at: "2026-12-02T09:00:00Z" });
    const known = [...reply, failedLongAgo];
    const earlier = { value: 4.8, atMs: Date.parse("2026-12-01T18:30:00Z") };
    const asked: string[] = [];
    const groups = overviewSensorGroups(known, NOW, {
      cabinets,
      sources,
      placed: { known },
      lastValidFor: (key) => {
        asked.push(key);
        return key.includes("106-02") ? earlier : null;
      },
    });
    const silent = groups.flatMap((group) => group.rows).find((row) => row.channelId === "106-02");
    expect(silent).toMatchObject({ kind: "no_data", value: null, lastValid: earlier });
    // the history is asked by the series key of the sensor, not by a placeholder
    expect(asked.some((key) => key === silent?.key)).toBe(true);
    // a sensor without any sample has no series to ask for
    const never = groups.flatMap((group) => group.rows).find((row) => row.channelId === "107-01");
    expect(never).toMatchObject({ kind: "no_data", lastValid: null });
    expect(asked.some((key) => key.startsWith("placed:"))).toBe(false);
  });

  it("does not add a hidden channel, a channel that is being connected, or one that reports something else", () => {
    const humidity = sample("107-01", 55, { metric: "humidity", unit: "%" });
    const known = [...reply, humidity];
    const rows = (placed: NonNullable<Parameters<typeof overviewSensorGroups>[2]>["placed"]) =>
      overviewSensorGroups(reply, NOW, { cabinets, sources, placed })
        .flatMap((group) => group.rows.map((row) => row.channelId))
        .sort();

    // 107-01 reports humidity: it is not a silent temperature sensor
    expect(rows({ known })).toEqual(["106-01", "106-02"]);
    // the Overview may show 106-01 only
    expect(rows({ known: reply, allowedChannelIds: new Set(["106-01"]) })).toEqual(["106-01"]);
    // 106-02 has its own «being connected» row
    expect(rows({ known, connectingChannelIds: new Set(["106-02"]) })).toEqual(["106-01"]);
  });

  it("turns the row into an ordinary one as soon as a measurement arrives", () => {
    const next = [...reply, sample("106-02", 3.9)];
    const groups = overviewSensorGroups(next, NOW, { cabinets, sources, placed: { known: next } });
    const row = groups.flatMap((group) => group.rows).find((item) => item.channelId === "106-02");
    expect(row).toMatchObject({ kind: "current", value: 3.9, problem: false });
    expect(row?.key.startsWith("placed:")).toBe(false);
  });
});

describe("#2239 Overview rows: a cabinet declared «Поза роботою»", () => {
  const until = "2026-12-04T16:00:00Z";
  const paused = {
    ...cabinets,
    "edge-01/106-01": { id: "cab-a", name: "Вітрина А", outOfServiceUntil: until },
    "edge-01/106-02": { id: "cab-a", name: "Вітрина А", outOfServiceUntil: until },
  };
  const samples = [
    sample("106-01", 12.4, { alarm: "high" }),
    sample("106-02", null, { quality: "communication_error" }),
    sample("107-01", -31.2, { alarm: "low" }),
  ];

  it("leaves out only the high/low flag of that cabinet; the reading and a failed poll stay", () => {
    const groups = overviewSensorGroups(samples, NOW, { cabinets: paused, sources });
    const a = groups.find((group) => group.cabinetId === "cab-a");
    const b = groups.find((group) => group.cabinetId === "cab-b");

    expect(a?.outOfServiceUntilMs).toBe(Date.parse(until));
    const hot = a?.rows.find((row) => row.channelId === "106-01");
    expect(hot).toMatchObject({
      value: 12.4,
      kind: "current",
      alarm: null,
      alarmPaused: true,
      problem: false,
    });
    expect(overviewSensorStateLabel(hot!, NOW)).toBe("Актуально");
    const silent = a?.rows.find((row) => row.channelId === "106-02");
    expect(silent).toMatchObject({ value: null, kind: "communication_error", problem: true });
    expect(overviewSensorStateLabel(silent!, NOW)).toBe("Немає зв’язку");
    // the connection fault still makes the cabinet need attention
    expect(a?.problem).toBe(true);

    // another cabinet is untouched
    expect(b?.outOfServiceUntilMs).toBeUndefined();
    expect(b?.rows[0]).toMatchObject({ alarm: "low", problem: true });
    expect(b?.rows[0].alarmPaused).toBeUndefined();
    expect(overviewSensorStateLabel(b!.rows[0], NOW)).toBe("Нижче межі");
    expect(overviewSensorSummary(groups).alarms).toBe(1);
  });

  it("does not ask for attention when the paused flag was the cabinet's only signal", () => {
    const groups = overviewSensorGroups([samples[0], samples[2]], NOW, { cabinets: paused, sources });
    const a = groups.find((group) => group.cabinetId === "cab-a");

    expect(a?.problem).toBe(false);
    // the cabinet that still needs attention comes first
    expect(groups[0].cabinetId).toBe("cab-b");
  });

  it("returns the flag by itself when the clock passes the deadline, and at an early end", () => {
    const after = Date.parse(until) + 1;
    const fresh = samples.map((item) => ({ ...item, captured_at: new Date(after - 5_000).toISOString() }));

    const expired = overviewSensorGroups(fresh, after, { cabinets: paused, sources });
    const a = expired.find((group) => group.cabinetId === "cab-a");
    expect(a?.outOfServiceUntilMs).toBeUndefined();
    expect(a?.rows.find((row) => row.channelId === "106-01")).toMatchObject({ alarm: "high", problem: true });
    expect(overviewSensorSummary(expired).alarms).toBe(2);

    const ended = overviewSensorGroups(samples, NOW, { cabinets, sources });
    expect(
      ended.find((group) => group.cabinetId === "cab-a")?.rows.find((row) => row.channelId === "106-01"),
    ).toMatchObject({ alarm: "high" });
  });

  it("treats an absent, null or unreadable deadline as no window", () => {
    for (const value of [undefined, null, "", "soon"]) {
      const groups = overviewSensorGroups(samples, NOW, {
        cabinets: {
          ...cabinets,
          "edge-01/106-01": { id: "cab-a", name: "Вітрина А", outOfServiceUntil: value },
        },
        sources,
      });
      expect(
        groups.find((group) => group.cabinetId === "cab-a")?.rows.find((row) => row.channelId === "106-01"),
      ).toMatchObject({ alarm: "high", problem: true });
    }
  });

  it("names the paused channels for the signals KPI, only while the window lasts", () => {
    expect([...pausedAlarmChannels(paused, NOW)].sort()).toEqual(["edge-01/106-01", "edge-01/106-02"]);
    expect(pausedAlarmChannels(paused, Date.parse(until)).size).toBe(0);
    expect(pausedAlarmChannels(cabinets, NOW).size).toBe(0);
    expect(pausedAlarmChannels(undefined, NOW).size).toBe(0);
  });
});
