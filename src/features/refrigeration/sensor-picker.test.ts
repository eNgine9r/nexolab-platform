import { describe, expect, it } from "vitest";

import type { AvailableSensor } from "./equipment-lifecycle-repository";
import { boundElsewhereReason, partitionPickerChannels } from "./sensor-picker";

const NOW = Date.parse("2026-12-01T08:00:00Z");

function channel(channelId: string, overrides: Partial<AvailableSensor> = {}): AvailableSensor {
  return {
    channelId,
    metric: "temperature.probe",
    unit: "degC",
    latestValue: 4,
    quality: "valid",
    capturedAt: new Date(NOW - 5_000).toISOString(),
    isBound: false,
    boundEquipmentId: null,
    boundSlotKey: null,
    ...overrides,
  };
}

describe("sensor picker (#1962/#1963)", () => {
  it("lists connected instruments first and hides silent legacy catalog channels", () => {
    const { current, inactive } = partitionPickerChannels(
      [
        channel("edge:1-S01", {
          controllerLabel: "Dixell XR · 1",
          latestValue: null,
          quality: "communication_error",
        }),
        channel("106-03"),
        channel("106-17", { latestValue: null, quality: "no-data" }),
        channel("106-18", { capturedAt: new Date(NOW - 3_600_000).toISOString() }),
        channel("106-19", { capturedAt: new Date(NOW - 2 * 24 * 3_600_000).toISOString() }),
      ],
      NOW,
    );
    // an offline commissioned input is a real device, and an hour-old reading is a short outage: both stay
    expect(current.map((item) => item.channelId)).toEqual(["edge:1-S01", "106-03", "106-18"]);
    expect(inactive.map((item) => item.channelId)).toEqual(["106-17", "106-19"]);
  });

  it("names the other cabinet when a sensor is already in use", () => {
    const bound = { isBound: true, boundEquipmentId: "cab-2" };
    expect(boundElsewhereReason(bound, "cab-1", new Map([["cab-2", "Вітрина біля входу"]]))).toContain(
      "«Вітрина біля входу»",
    );
    expect(boundElsewhereReason(bound, "cab-1")).toContain("іншій вітрині");
    expect(boundElsewhereReason(bound, "cab-2")).toBeNull();
    expect(boundElsewhereReason({ isBound: false, boundEquipmentId: null }, "cab-1")).toBeNull();
  });
});
