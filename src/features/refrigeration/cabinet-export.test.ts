import { describe, expect, it, vi } from "vitest";

import type { TelemetryAdapter, TelemetrySample } from "@/lib/telemetry/types";

import { buildCabinetCsv, cabinetCsvFilename, loadCabinetExportRows } from "./cabinet-export";

const mock = vi.hoisted(() => ({ load: vi.fn() }));
vi.mock("@/lib/telemetry/history", () => ({ loadCompleteTelemetryHistoryForSeries: mock.load }));

function sample(channel_id: string, captured_at: string, value: number | null): TelemetrySample {
  return {
    event_id: `${channel_id}-${captured_at}`,
    node_id: "edge-01",
    equipment_id: "K106",
    channel_id,
    metric: "temperature.probe",
    unit: "degC",
    value,
    quality: "valid",
    captured_at,
  } as TelemetrySample;
}

describe("cabinet CSV export (#1965)", () => {
  it("exports raw measurements of each series from the time its sensor joined the cabinet", async () => {
    const a1 = sample("106-03", "2026-12-01T07:00:00Z", 3.5);
    const a2 = sample("106-03", "2026-12-01T09:00:00Z", 4.25);
    const b1 = sample("106-04", "2026-12-01T08:30:00Z", -1);
    const windows: string[] = [];
    mock.load.mockImplementation(async (_adapter, filters, window, options, onSeries) => {
      windows.push(window.from.toISOString());
      expect(options.maxRows).toBeLessThanOrEqual(200_000);
      return filters.map((filter: { channel_id: string }, index: number) =>
        onSeries({ samples: filter.channel_id === "106-03" ? [a1, a2] : [b1], snapshotAt: "x" }, index),
      );
    });
    const rows = await loadCabinetExportRows(
      {} as TelemetryAdapter,
      [
        { identity: a1, label: "Верхня полиця", fromMs: Date.parse("2026-12-01T08:00:00Z") },
        { identity: b1, label: "Двері" },
      ],
      { from: new Date("2026-12-01T00:00:00Z"), to: new Date("2026-12-01T10:00:00Z") },
    );
    // the moved sensor is requested only from its binding time; the other from the window start
    expect(windows).toEqual(["2026-12-01T00:00:00.000Z", "2026-12-01T08:00:00.000Z"]);
    expect(rows.map((row) => [row.label, row.sample.captured_at])).toEqual([
      ["Двері", "2026-12-01T08:30:00Z"],
      ["Верхня полиця", "2026-12-01T09:00:00Z"],
    ]);

    const csv = buildCabinetCsv(rows);
    expect(csv.startsWith("﻿Час (UTC);Датчик;Канал;Показник;Значення;Одиниця;Якість\r\n")).toBe(true);
    expect(csv).toContain("2026-12-01T09:00:00.000Z;Верхня полиця;106-03;temperature.probe;4,25;degC;valid");
  });

  it("shows formula-like labels as text but keeps negative measurements numeric", () => {
    const csv = buildCabinetCsv([{ label: "=1+1", sample: sample("x", "2026-12-01T00:00:00Z", -1.5) }]);
    expect(csv).toContain(";'=1+1;");
    expect(csv).toContain(";-1,5;");
  });

  it("quotes separators and builds a safe file name", () => {
    expect(
      buildCabinetCsv([{ label: 'Полиця "1"; ліва', sample: sample("x", "2026-12-01T00:00:00Z", null) }]),
    ).toContain('"Полиця ""1""; ліва"');
    expect(
      cabinetCsvFilename("Вітрина №1 / вхід", {
        from: new Date("2026-12-01T00:00:00Z"),
        to: new Date("2026-12-01T10:00:00Z"),
      }),
    ).toBe("Вітрина-1-вхід_2026-12-01-00-00_2026-12-01-10-00.csv");
  });
});
