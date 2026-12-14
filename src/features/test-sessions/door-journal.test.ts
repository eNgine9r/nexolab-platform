import { describe, expect, it } from "vitest";
import type { TelemetrySample } from "@/lib/telemetry/types";
import {
  MAX_JOURNAL_BYTES,
  parseDoorJournal,
  nearbyTemperatures,
  standCommand,
  standFilter,
} from "./door-journal";

const cycles = { door1: 42, door2: 7, door3: 0, door4: 0, door5: 0, door6: 0 };
const open = { timestamp: "14/12/26 10:05:00", door: "door2", action: "open" };
const close = { timestamp: "2026-12-14T10:05:16", door: "door2", action: "close" };
const input = (events: unknown[]) => JSON.stringify({ cycles, events });
const at = Date.parse("2026-12-14T08:05:00Z");
const org = "11111111-1111-4111-8111-111111111111";
const command: TelemetrySample = {
  ...standFilter(org),
  node_id: "lab-stand",
  channel_id: "door2",
  source: "iso23953-journal",
  unit: "state",
  value: 1,
  event_id: "evt",
  captured_at: new Date(at).toISOString(),
  quality: "valid",
  raw_status: null,
  raw_value: null,
  alarm: null,
};

describe("door command journal", () => {
  it("keeps manual and automatic commands, repeats and independent cumulative counters", () => {
    const result = parseDoorJournal(input([close, open, open]), "Europe/Kyiv");
    expect(result.counters).toEqual([42, 7, 0, 0, 0]);
    expect(result.events).toEqual([
      { id: "1", door: 2, open: true, at },
      { id: "2", door: 2, open: true, at },
      { id: "0", door: 2, open: false, at: at + 16000 },
    ]);
    expect(parseDoorJournal(input([open]), "UTC").events[0].at).toBe(at + 7200000);
    expect(
      parseDoorJournal(input([{ ...open, timestamp: "14/07/26 10:05:00" }]), "Europe/Kyiv").events[0].at,
    ).toBe(Date.parse("2026-07-14T07:05:00Z"));
    expect(parseDoorJournal(input([]), "UTC").events).toHaveLength(0);
  });
  it.each([
    "29/03/26 03:15:00",
    "25/10/26 03:15:00",
    "31/02/26 08:00:00",
    "2026-02-28T24:00:00",
    "14.12.26",
    "2026-10-20T08:00:00Z",
  ])("rejects ambiguous or invalid controller time %s", (timestamp) => {
    expect(() => parseDoorJournal(input([{ ...open, timestamp }]), "Europe/Kyiv")).toThrow();
  });
  it("bounds snapshots and rejects corrupt rows as a whole without mutating valid input", () => {
    for (const bad of [
      "{",
      "[]",
      JSON.stringify({ cycles }),
      JSON.stringify({ cycles: { ...cycles, door1: -2 }, events: [] }),
      input([open, { ...close, door: "door6" }]),
      input([{ ...open, action: "cycle" }]),
      input([null]),
      input(Array(1001).fill(open)),
      " ".repeat(MAX_JOURNAL_BYTES) + input([]),
    ]) {
      expect(() => parseDoorJournal(bad, "UTC")).toThrow();
    }
    for (const count of [300, 1000])
      expect(parseDoorJournal(input(Array(count).fill(open)), "UTC").limited).toBe(true);
  });
  it("checks every scope, value and origin before accepting broker history", () => {
    expect(standCommand(command, "lab-stand", org)).toEqual({ door: 2, id: "evt", at, open: true });
    for (const change of [
      { source: "simulator" },
      { channel_id: "door6" },
      { equipment_id: "other" },
      { node_id: "other" },
      { metric: "temperature" },
      { quality: "unknown" as const },
      { value: null },
      { value: 2 },
      { unit: "°C" },
      { captured_at: "2026-12-14T08:05:00" },
    ]) {
      expect(() => standCommand({ ...command, ...change }, "lab-stand", org)).toThrow();
    }
    expect(() => standCommand(command, "lab-stand", org.replace("1", "2"))).toThrow();
  });
  it("compares only the nearest real Celsius value per channel, with a 30 s limit", () => {
    const temp = (delta: number, overrides: Partial<TelemetrySample> = {}) => ({
      ...command,
      captured_at: new Date(at + delta).toISOString(),
      metric: "temperature.probe",
      unit: "degC",
      ...overrides,
    });
    const a = temp(-5000),
      b = temp(30000, { channel_id: "probe-2", unit: "°C" });
    expect(
      nearbyTemperatures(
        [
          command,
          temp(-8000),
          a,
          b,
          temp(0, { value: null }),
          temp(0, { quality: "sensor_error" }),
          temp(0, { unit: "°F" }),
          temp(30001, { channel_id: "probe-3" }),
        ],
        at,
      ),
    ).toEqual([
      { sample: a, delta: -5000 },
      { sample: b, delta: 30000 },
    ]);
  });
});
