import { describe, expect, it } from "vitest";

import type { MeasurementChannel } from "@/features/refrigeration/climate-catalog-repository";
import type { AvailableSensor, SensorBinding } from "@/features/refrigeration/equipment-lifecycle-repository";

import {
  addChannelToConfiguration,
  attachPhysicalSensorInventory,
  availableSensorSnapPoints,
  buildStagedSensorConfiguration,
  channelTelemetryLabel,
  defaultMarkerLabel,
  refreshStagedSensorChannelMetadata,
  replaceConfiguredChannel,
  restoreRemovedConfiguredSensor,
  sensorSlotCapacity,
} from "./sensor-configuration";

function available(channelId: string, inventoryNumber?: string | null): AvailableSensor {
  return {
    channelId,
    inventoryNumber,
    metric: "temperature",
    unit: "degC",
    latestValue: 4.2,
    quality: "valid",
    capturedAt: "2026-09-10T07:00:00.000Z",
    isBound: false,
    boundEquipmentId: null,
    boundSlotKey: null,
  };
}
function catalogChannel(channelId: string, inventoryNumber: string): MeasurementChannel {
  return {
    id: `catalog-${channelId}`,
    channelId,
    sourceChannelId: channelId,
    deviceId: "dixell-106",
    controllerUnitId: 106,
    channelNumber: 3,
    logicalSensorNumber: 1,
    displayName: `K${channelId}`,
    physicalSensorCount: 1,
    physicalSensors: [
      {
        id: `physical-${inventoryNumber}`,
        sensorPosition: "A",
        inventoryNumber,
        serialNumber: null,
        calibrationStatus: "current",
        status: "active",
        version: 1,
      },
    ],
    metricType: "temperature",
    unit: "degC",
    status: "active",
  };
}
describe("sensor configuration marker identity", () => {
  it("uses physical inventory number as the deterministic default marker label", () => {
    const channel = available("106-03", "441");
    const next = addChannelToConfiguration([], channel, 48, "showcase-kk2");

    expect(defaultMarkerLabel(channel)).toBe("441");
    expect(next).toHaveLength(1);
    expect(next[0]).toMatchObject({
      id: "106-03",
      label: "441",
      slotKey: "front-01",
      side: "front",
      shelf: 1,
      position: 1,
    });
  });

  it("classifies communication errors as «Немає зв’язку» before generic error quality", () => {
    const channel = {
      ...available("106-03", "441"),
      latestValue: null,
      quality: "communication_error",
    };

    expect(channelTelemetryLabel(channel)).toBe("Немає зв’язку");
  });

  it.each(["stale", "unknown", "sensor_error"])(
    "does not label a recent non-null %s sample as Live",
    (quality) => {
      const now = Date.parse("2026-09-11T13:55:00.000Z");
      const channel = {
        ...available("106-03", "441"),
        latestValue: 4.2,
        quality,
        capturedAt: "2026-09-11T13:54:55.000Z",
      };

      expect(channelTelemetryLabel(channel, now)).toBe("Дані застаріли");
    },
  );

  it.each(["good", "ok", "valid"])("labels a recent %s sample as Live", (quality) => {
    const now = Date.parse("2026-09-11T13:55:00.000Z");
    const channel = {
      ...available("106-03", "441"),
      quality,
      capturedAt: "2026-09-11T13:54:55.000Z",
    };

    expect(channelTelemetryLabel(channel, now)).toBe("Актуально");
  });

  it("rejects a good-quality sample beyond the allowed future clock-skew window", () => {
    const now = Date.parse("2026-09-11T13:55:00.000Z");
    const channel = {
      ...available("106-03", "441"),
      quality: "valid",
      capturedAt: "2026-09-11T13:55:30.001Z",
    };

    expect(channelTelemetryLabel(channel, now)).toBe("Дані застаріли");
  });

  it("accepts a good-quality sample exactly at the future clock-skew boundary", () => {
    const now = Date.parse("2026-09-11T13:55:00.000Z");
    const channel = {
      ...available("106-03", "441"),
      quality: "valid",
      capturedAt: "2026-09-11T13:55:30.000Z",
    };

    expect(channelTelemetryLabel(channel, now)).toBe("Актуально");
  });

  it("recovers legacy zero capacity consistently for actual placement", () => {
    expect(sensorSlotCapacity(0)).toBe(48);
    expect(sensorSlotCapacity(72)).toBe(48);

    const next = addChannelToConfiguration([], available("106-03", "441"), 0, "showcase-kk2");
    expect(next[0]).toMatchObject({ slotKey: "front-01", side: "front", shelf: 1, position: 1 });
  });

  it("offers only free deterministic snap points for newly placed sensors", () => {
    const [existing] = addChannelToConfiguration([], available("106-03", "441"), 48, "showcase-kk2");
    if (!existing) throw new Error("Expected configured sensor");

    const movedOntoNextSlot = { ...existing, x: 0.268, y: 0.21 };
    const points = availableSensorSnapPoints([movedOntoNextSlot], 0);

    expect(points).toHaveLength(46);
    expect(points).not.toContainEqual({ x: 0.138, y: 0.21 });
    expect(points).not.toContainEqual({ x: 0.268, y: 0.21 });
    expect(points[0]).toEqual({ x: 0.398, y: 0.21 });
  });

  it("refreshes channel metadata without overwriting staged layout edits", () => {
    const [existing] = addChannelToConfiguration([], available("106-03", "441"), 48, "showcase-kk2");
    if (!existing) throw new Error("Expected configured sensor");
    const staged = { ...existing, label: "Operator label", x: 0.77, y: 0.66, shelf: 3, position: 4 };
    const refreshedChannel = {
      ...available("106-03", "441"),
      latestValue: 7.5,
      capturedAt: "2026-09-10T16:45:00.000Z",
      metric: "temperature",
      unit: "degC",
    };

    const [refreshed] = refreshStagedSensorChannelMetadata([staged], [refreshedChannel]);
    expect(refreshed).toMatchObject({
      id: "106-03",
      label: "Operator label",
      x: 0.77,
      y: 0.66,
      shelf: 3,
      position: 4,
      temperatureC: 7.5,
      updatedAt: "2026-09-10T16:45:00.000Z",
    });
  });

  it("falls back to canonical channel ID when physical inventory metadata is unavailable", () => {
    const channel = available("106-04", null);
    const next = addChannelToConfiguration([], channel, 48, "showcase-kk2");

    expect(defaultMarkerLabel(channel)).toBe("106-04");
    expect(next[0]?.label).toBe("106-04");
  });

  it("promotes an untouched fallback label when delayed inventory metadata arrives", () => {
    const [fallback] = addChannelToConfiguration([], available("106-04", null), 48, "showcase-kk2");
    if (!fallback) throw new Error("Expected fallback sensor");

    const [enriched] = refreshStagedSensorChannelMetadata([fallback], [available("106-04", "442")]);

    expect(enriched).toMatchObject({
      id: "106-04",
      label: "442",
      automaticLabelSource: "physical_inventory",
    });
  });

  it("does not overwrite an operator label when delayed inventory metadata arrives", () => {
    const [fallback] = addChannelToConfiguration([], available("106-04", null), 48, "showcase-kk2");
    if (!fallback) throw new Error("Expected fallback sensor");
    const operatorNamed = { ...fallback, label: "Мій датчик", automaticLabelSource: undefined };

    const [enriched] = refreshStagedSensorChannelMetadata([operatorNamed], [available("106-04", "442")]);

    expect(enriched).toMatchObject({
      id: "106-04",
      label: "Мій датчик",
    });
  });

  it("preserves the label and coordinates when an automatically named marker gets a new channel", () => {
    const [configured] = addChannelToConfiguration([], available("101-01", "471"), 48, "showcase-kk2");
    if (!configured) throw new Error("Expected configured sensor");

    const [replaced] = replaceConfiguredChannel(
      [configured],
      "101-01",
      available("101-03", "473"),
      "showcase-kk2",
    );

    expect(replaced).toMatchObject({
      id: "101-03",
      label: "471",
      x: configured.x,
      y: configured.y,
      automaticLabelSource: undefined,
    });
  });

  it("reconstructs automatic physical marker identity after reload and delayed inventory enrichment", () => {
    const binding: SensorBinding = {
      id: "binding-101-01",
      equipmentId: "showcase-kk2",
      nodeId: "edge-01",
      channelId: "101-01",
      slotKey: "front-01",
      label: "471",
      side: "front",
      shelf: 1,
      position: 1,
      version: 1,
      boundBy: "operator",
      boundAt: "2026-09-10T07:00:00.000Z",
      unboundBy: null,
      unboundAt: null,
    };
    const loadedWithoutInventory = buildStagedSensorConfiguration([binding], [available("101-01", null)], []);
    expect(loadedWithoutInventory[0]?.automaticLabelSource).toBeUndefined();

    const enriched = refreshStagedSensorChannelMetadata(loadedWithoutInventory, [available("101-01", "471")]);
    expect(enriched[0]?.automaticLabelSource).toBe("physical_inventory");

    const [replaced] = replaceConfiguredChannel(
      enriched,
      "101-01",
      available("101-03", "473"),
      "showcase-kk2",
    );

    expect(replaced).toMatchObject({
      id: "101-03",
      label: "471",
      automaticLabelSource: undefined,
    });
  });

  it("preserves an operator marker label when its channel is deliberately replaced", () => {
    const [configured] = addChannelToConfiguration([], available("101-01", "471"), 48, "showcase-kk2");
    if (!configured) throw new Error("Expected configured sensor");
    const operatorNamed = { ...configured, label: "T-03", automaticLabelSource: undefined };

    const [replaced] = replaceConfiguredChannel(
      [operatorNamed],
      "101-01",
      available("101-03", "473"),
      "showcase-kk2",
    );

    expect(replaced).toMatchObject({
      id: "101-03",
      label: "T-03",
      automaticLabelSource: undefined,
    });
  });

  it("enriches current-chamber channels without changing their canonical IDs", () => {
    const channels = [available("106-03"), available("106-04", "legacy")];
    const enriched = attachPhysicalSensorInventory(channels, [catalogChannel("106-03", "441")]);

    expect(enriched).toEqual([
      expect.objectContaining({ channelId: "106-03", inventoryNumber: "441" }),
      expect.objectContaining({ channelId: "106-04", inventoryNumber: "legacy" }),
    ]);
  });

  it("preserves an existing persisted marker label during load", () => {
    const binding: SensorBinding = {
      id: "binding-106-03",
      equipmentId: "showcase-kk2",
      nodeId: "edge-01",
      channelId: "106-03",
      slotKey: "front-01",
      label: "Мій маркер",
      side: "front",
      shelf: 1,
      position: 1,
      version: 1,
      boundBy: "operator",
      boundAt: "2026-09-10T07:00:00.000Z",
      unboundBy: null,
      unboundAt: null,
    };
    const loaded = buildStagedSensorConfiguration([binding], [available("106-03", "441")], []);
    expect(loaded[0]).toMatchObject({
      id: "106-03",
      label: "Мій маркер",
      slotKey: "front-01",
    });
  });
});

describe("undo a staged marker removal", () => {
  const removed = addChannelToConfiguration([], available("106-03", "441"), 48, "showcase-kk2")[0]!;
  it("restores identity, label and coordinates while preserving a later unrelated edit", () => {
    const other = {
      ...removed,
      id: "106-04",
      label: "Changed later",
      slotKey: "front-02",
      position: 2,
      x: 0.87,
    };
    const restored = restoreRemovedConfiguredSensor([other], removed, 48, [], "showcase-kk2");
    expect(restored).toContainEqual(removed);
    expect(restored).toContainEqual(other);
    expect(other.x).toBe(0.87);
  });
  it("rejects a reused channel", () => {
    expect(() => restoreRemovedConfiguredSensor([removed], removed, 48, [], "showcase-kk2")).toThrow(
      "канал уже є",
    );
  });
  it("preserves an existing non-derived slot identity without making the editor dirty", () => {
    const original = { ...removed, slotKey: "front-1-1" };
    const restored = restoreRemovedConfiguredSensor([], original, 48, [], "showcase-kk2");
    expect(restored).toEqual([original]);
    expect(restored[0]).toBe(original);
  });
  it("rejects the same physical position even when its slot identity differs", () => {
    const original = { ...removed, slotKey: "front-1-1" };
    expect(() =>
      restoreRemovedConfiguredSensor([{ ...removed, id: "106-04" }], original, 48, [], "showcase-kk2"),
    ).toThrow("позиція вже зайнята");
  });
  it("rejects an occupied slot", () => {
    expect(() =>
      restoreRemovedConfiguredSensor([{ ...removed, id: "106-04" }], removed, 48, [], "showcase-kk2"),
    ).toThrow("позиція вже зайнята");
  });
  it("rejects a full schema", () => {
    expect(() =>
      restoreRemovedConfiguredSensor(
        [{ ...removed, id: "106-04", slotKey: "front-02", position: 2 }],
        removed,
        1,
        [],
        "showcase-kk2",
      ),
    ).toThrow("немає вільного місця");
  });
  it("rejects a channel now known to belong to another equipment", () => {
    const channel = {
      ...available(removed.id),
      isBound: true,
      boundEquipmentId: "other-equipment",
      boundSlotKey: "front-01",
    };
    expect(() => restoreRemovedConfiguredSensor([], removed, 48, [channel], "showcase-kk2")).toThrow(
      "іншого обладнання",
    );
  });
});
