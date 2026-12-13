import { describe, expect, it } from "vitest";

import { fromZonedInputValue } from "@/features/display-time/zoned-input";

import { alertHistoryLink, alertSeriesKey } from "./history-link";

const NOW = Date.parse("2026-12-04T12:00:00Z");

function alert(overrides: Record<string, unknown> = {}) {
  return {
    node_id: "edge-01",
    equipment_id: "K106",
    channel_id: "106-03",
    metric: "temperature.probe",
    context: { unit: "degC" } as Record<string, unknown>,
    triggered_at: "2026-12-04T11:40:00Z",
    resolved_at: null as string | null,
    closed_at: null as string | null,
    ...overrides,
  };
}

function query(href: string): URLSearchParams {
  return new URL(href, "http://nexolab.local").searchParams;
}

describe("from an alert to the chart of its sensor (#2130)", () => {
  it("builds the series key «Графіки» use for the sensor", () => {
    expect(alertSeriesKey(alert())).toBe("edge-01|K106|106-03|temperature.probe|degC");
    expect(alertSeriesKey(alert({ equipment_id: "SDM120M:bus a:1" }))).toBe(
      "edge-01|SDM120M%3Abus%20a%3A1|106-03|temperature.probe|degC",
    );
  });

  it("opens a rolling period that contains the start of an alert that still lasts", () => {
    const link = alertHistoryLink(alert(), NOW, "UTC");
    expect(link.available && link.fixed).toBe(false);
    if (!link.available) throw new Error("expected a link");
    const params = query(link.href);
    expect(link.href.startsWith("/live?")).toBe(true);
    expect(params.get("workspace")).toBe("explorer");
    expect(params.get("range")).toBe("1h");
    expect(params.getAll("compare")).toEqual(["edge-01|K106|106-03|temperature.probe|degC"]);
    expect(params.has("from")).toBe(false);
    expect(link.period).toBe("1 година");
  });

  it("widens the rolling period as the alert gets older", () => {
    const range = (triggered: string) => {
      const link = alertHistoryLink(alert({ triggered_at: triggered }), NOW, "UTC");
      return link.available ? query(link.href).get("range") : null;
    };
    expect(range("2026-12-04T11:05:00Z")).toBe("6h"); // 55 min: too close to the edge of «1 година»
    expect(range("2026-12-04T07:00:00Z")).toBe("6h");
    expect(range("2026-12-03T20:00:00Z")).toBe("24h");
    expect(range("2026-12-01T12:00:00Z")).toBe("7d");
    expect(range("2026-11-20T12:00:00Z")).toBe("7d"); // still lasting: the last seven days of it
  });

  it("opens a fixed period around a finished alert, in the display time zone", () => {
    const finished = alert({ triggered_at: "2026-12-04T08:00:00Z", resolved_at: "2026-12-04T09:00:00Z" });
    const link = alertHistoryLink(finished, NOW, "Europe/Kyiv");
    if (!link.available) throw new Error("expected a link");
    const params = query(link.href);
    expect(link.fixed).toBe(true);
    expect(params.get("range")).toBe("custom");
    // a quarter of the hour before and after; Kyiv is UTC+2 in December
    expect(params.get("from")).toBe("2026-12-04T09:45");
    expect(params.get("to")).toBe("2026-12-04T11:15");
    expect(link.period).toBe("2026-12-04 09:45 – 2026-12-04 11:15");
  });

  it("keeps at least ten minutes around a short event and never ends in the future", () => {
    const short = alert({ triggered_at: "2026-12-04T11:55:00Z", resolved_at: "2026-12-04T11:55:30Z" });
    const link = alertHistoryLink(short, NOW, "UTC");
    if (!link.available) throw new Error("expected a link");
    const params = query(link.href);
    expect(params.get("from")).toBe("2026-12-04T11:45");
    expect(params.get("to")).toBe("2026-12-04T12:00");
  });

  it("keeps an event that ended seconds ago inside the period (whole minutes outward)", () => {
    // the page clock is the end of the current minute: 12:00:50 → 12:01:00
    const justEnded = alert({ triggered_at: "2026-12-04T12:00:10Z", resolved_at: "2026-12-04T12:00:30Z" });
    const link = alertHistoryLink(justEnded, Date.parse("2026-12-04T12:01:00Z"), "UTC");
    if (!link.available) throw new Error("expected a link");
    const params = query(link.href);
    expect(params.get("from")).toBe("2026-12-04T11:50");
    expect(params.get("to")).toBe("2026-12-04T12:01");
    // an end with seconds is rounded up, a start with seconds down
    const odd = alert({ triggered_at: "2026-12-04T08:00:40Z", resolved_at: "2026-12-04T08:20:20Z" });
    const oddLink = alertHistoryLink(odd, NOW, "UTC");
    if (!oddLink.available) throw new Error("expected a link");
    expect(query(oddLink.href).get("from")).toBe("2026-12-04T07:50");
    expect(query(oddLink.href).get("to")).toBe("2026-12-04T08:31");
  });

  it("contains an event in the hour the clocks repeat in autumn", () => {
    // Europe/Kyiv, 25 October 2026: 04:00 EEST → 03:00 EET, so 03:00–03:59 happens twice (00:00Z and 01:00Z)
    const repeated = alert({ triggered_at: "2026-10-25T01:20:00Z", resolved_at: "2026-10-25T01:30:00Z" });
    const link = alertHistoryLink(repeated, Date.parse("2026-10-25T06:00:00Z"), "Europe/Kyiv");
    if (!link.available) throw new Error("expected a link");
    const params = query(link.href);
    const from = fromZonedInputValue(params.get("from")!, "Europe/Kyiv")!;
    const to = fromZonedInputValue(params.get("to")!, "Europe/Kyiv")!;
    // «Графіки» read a repeated wall-clock time as its first occurrence; the period still holds the event
    expect(from).toBeLessThanOrEqual(Date.parse("2026-10-25T01:20:00Z"));
    expect(to).toBeGreaterThanOrEqual(Date.parse("2026-10-25T01:30:00Z"));
    expect(params.get("to")).toBe("2026-10-25T04:10");
  });

  it("uses the closing time when the alert was closed without a recovery time", () => {
    const closed = alert({ triggered_at: "2026-12-04T08:00:00Z", closed_at: "2026-12-04T08:20:00Z" });
    const link = alertHistoryLink(closed, NOW, "UTC");
    if (!link.available) throw new Error("expected a link");
    expect(query(link.href).get("to")).toBe("2026-12-04T08:30");
  });

  it("gives a reason instead of a link to an empty chart", () => {
    const old = alert({ triggered_at: "2026-11-20T08:00:00Z", resolved_at: "2026-11-20T09:00:00Z" });
    expect(alertHistoryLink(old, NOW, "UTC")).toEqual({
      available: false,
      reason: "Подія старша за 7 днів: «Графіки» показують лише останні 7 днів.",
    });
    expect(alertHistoryLink(alert({ context: {} }), NOW, "UTC").available).toBe(false);
    expect(alertHistoryLink(alert({ triggered_at: "not a date" }), NOW, "UTC").available).toBe(false);
  });
});
