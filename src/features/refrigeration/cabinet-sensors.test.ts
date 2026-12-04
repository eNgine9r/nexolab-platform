import { describe, expect, it } from "vitest";

import {
  addableChannels,
  applyCabinetSensorChange,
  cabinetSensorRows,
  metricLabel,
  silentCabinetSensors,
  unitLabel,
} from "./cabinet-sensors";
import type { AvailableSensor, SensorBinding } from "./equipment-lifecycle-repository";
import { buildStagedSensorConfiguration } from "./sensor-configuration";

const NOW = Date.parse("2026-12-01T08:00:00Z");

function channel(channelId: string, overrides: Partial<AvailableSensor> = {}): AvailableSensor {
  return {
    channelId,
    metric: "temperature.probe",
    unit: "degC",
    latestValue: 3.5,
    quality: "valid",
    capturedAt: new Date(NOW - 5_000).toISOString(),
    isBound: false,
    boundEquipmentId: null,
    boundSlotKey: null,
    ...overrides,
  };
}

function binding(channelId: string, label: string, slotKey = "front-01"): SensorBinding {
  return {
    id: `b-${channelId}`,
    equipmentId: "cab-1",
    nodeId: "edge-01",
    channelId,
    slotKey,
    label,
    side: "front",
    shelf: 1,
    position: 1,
    version: 1,
    boundBy: "operator",
    boundAt: "2026-11-01T08:00:00Z",
    unboundBy: null,
    unboundAt: null,
  };
}

describe("cabinet sensors (#1954)", () => {
  it("shows friendly names, units and an honest state; a stale value is not shown as current", () => {
    const rows = cabinetSensorRows(
      [binding("106-03", "Верхня полиця"), binding("106-04", "Нижня полиця", "front-02")],
      [channel("106-03"), channel("106-04", { capturedAt: new Date(NOW - 10 * 60_000).toISOString() })],
      NOW,
    );
    expect(rows.map((row) => [row.label, row.metricLabel, row.value, row.unit, row.state])).toEqual([
      ["Верхня полиця", "Температура", 3.5, "°C", "live"],
      ["Нижня полиця", "Температура", null, "°C", "stale"],
    ]);
    expect(cabinetSensorRows([binding("x", "Без даних")], [], NOW)[0].state).toBe("no_data");
  });

  it("offers only sensors not yet on this cabinet and explains those used elsewhere", () => {
    const options = addableChannels(
      [
        channel("106-03"),
        channel("106-05", { displayName: "Камера 2" }),
        channel("106-06", { isBound: true, boundEquipmentId: "cab-2", boundSlotKey: "front-01" }),
      ],
      [binding("106-03", "Верхня полиця")],
      "cab-1",
    );
    // #1852: operator names; the channel ID is only a detail under the name
    expect(options.map((option) => [option.title, option.conflict === null])).toEqual([
      ["Датчик 6", false],
      ["Камера 2", true],
    ]);
  });

  it("never offers a sensor added less than a day ago for removal as silent (audit 2026-12-04)", () => {
    const justAdded = { ...binding("106-09", "Нова полиця"), boundAt: new Date(NOW - 60_000).toISOString() };
    const rows = cabinetSensorRows([justAdded], [], NOW);
    expect(rows[0].state).toBe("no_data");
    expect(silentCabinetSensors(rows, NOW)).toEqual([]);
    expect(silentCabinetSensors(rows, NOW + 25 * 60 * 60 * 1000).map((row) => row.channelId)).toEqual([
      "106-09",
    ]);
  });

  it("shows the short automatic name while a placed sensor still has its channel ID as label (#1852)", () => {
    const rows = cabinetSensorRows([binding("106-03", "106-03")], [channel("106-03")], NOW);
    expect(rows[0].label).toBe("Датчик 3");
  });

  it("adds, renames and removes sensors on default positions without changing the channel", () => {
    const current = buildStagedSensorConfiguration(
      [binding("106-03", "Верхня полиця")],
      [channel("106-03")],
      [],
    );
    const added = applyCabinetSensorChange(
      current,
      { kind: "add", channels: [channel("106-05", { displayName: "Камера 2" })] },
      { totalSlots: 48, equipmentId: "cab-1" },
    );
    expect(added.map((sensor) => [sensor.id, sensor.label])).toEqual([
      ["106-03", "Верхня полиця"],
      ["106-05", "Камера 2"],
    ]);
    expect(new Set(added.map((sensor) => sensor.slotKey)).size).toBe(2);

    const renamed = applyCabinetSensorChange(
      added,
      { kind: "rename", channelId: "106-05", label: "  Двері  " },
      { totalSlots: 48, equipmentId: "cab-1" },
    );
    expect(renamed.find((sensor) => sensor.id === "106-05")?.label).toBe("Двері");
    expect(() =>
      applyCabinetSensorChange(
        renamed,
        { kind: "rename", channelId: "106-05", label: " " },
        { totalSlots: 48, equipmentId: "cab-1" },
      ),
    ).toThrow("порожньою");

    const removed = applyCabinetSensorChange(
      renamed,
      { kind: "remove", channelId: "106-03" },
      { totalSlots: 48, equipmentId: "cab-1" },
    );
    expect(removed.map((sensor) => sensor.id)).toEqual(["106-05"]);
  });

  it("translates common metrics and units", () => {
    expect(metricLabel("electrical.power.active")).toBe("Активна потужність");
    expect(unitLabel("kWh")).toBe("кВт·год");
    expect(unitLabel("rpm")).toBe("об/хв");
  });
});

describe("bound sensors without data (#1989)", () => {
  it("lists sensors silent for a day and removes them in one change", () => {
    const bindings = [
      binding("rs485-sdm120:1-S01", "102/1", "front-01"),
      binding("126-04", "200", "front-02"),
      binding("131-06", "232", "front-03"),
    ];
    const channels = [
      channel("rs485-sdm120:1-S01"),
      channel("126-04", {
        latestValue: null,
        quality: "communication_error",
        capturedAt: "2026-11-05T14:15:38Z",
      }),
      channel("131-06", { capturedAt: new Date(NOW - 2 * 60 * 60 * 1000).toISOString() }),
    ];
    const rows = cabinetSensorRows(bindings, channels, NOW);
    // two hours without data is an outage to watch, not obsolete equipment
    expect(silentCabinetSensors(rows, NOW).map((row) => row.channelId)).toEqual(["126-04"]);

    const current = buildStagedSensorConfiguration(bindings, channels, []);
    const next = applyCabinetSensorChange(
      current,
      { kind: "remove-many", channelIds: ["126-04", "131-06"] },
      { totalSlots: 48, equipmentId: "cab-1" },
    );
    expect(next.map((sensor) => sensor.id)).toEqual(["rs485-sdm120:1-S01"]);
  });
});

describe("#2108 review: names never guess the metric", () => {
  it("keeps the stored label while a sensor has no reading", () => {
    expect(cabinetSensorRows([binding("106-03", "106-03")], [], NOW)[0].label).toBe("106-03");
  });

  it("names an unnamed non-temperature input by its own metric", () => {
    const humidity = channel("106-03", { metric: "humidity", unit: "%RH" });
    expect(cabinetSensorRows([binding("106-03", "106-03")], [humidity], NOW)[0].label).toBe("Вологість 3");
  });
});
