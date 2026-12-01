import { describe, expect, it } from "vitest";

import type { RefrigerationEquipmentCreateInput } from "./equipment-repository";
import {
  NOT_SPECIFIED,
  completeEquipmentInput,
  defaultSensorSource,
  editableDetailValue,
  generateEquipmentCode,
} from "./simple-equipment-input";

const blank: RefrigerationEquipmentCreateInput = {
  code: "",
  name: "  Вітрина біля входу ",
  location: "",
  laboratory: "",
  zone: "",
  nodeId: "",
  type: "Холодильна вітрина",
  manufacturer: "",
  model: "",
  serialNumber: "",
  temperatureClass: "",
  installedAt: "",
  servicedAt: "",
  lifecycleStatus: "active",
  totalSensors: 48,
};

describe("simple cabinet creation (#1953)", () => {
  it("needs only a name: blanks become «Не вказано» and the code is generated", () => {
    const completed = completeEquipmentInput(blank, { existingCodes: [], nowMs: 1_000_000 });
    expect(completed.name).toBe("Вітрина біля входу");
    expect(completed.code).toBe(`ВТ-${(1_000_000).toString(36).toUpperCase()}`);
    expect([
      completed.location,
      completed.manufacturer,
      completed.model,
      completed.serialNumber,
      completed.temperatureClass,
    ]).toEqual(Array(5).fill(NOT_SPECIFIED));
  });

  it("keeps everything the user entered", () => {
    const completed = completeEquipmentInput(
      { ...blank, code: "KK-1", model: "P1250", location: "Зал 1" },
      { existingCodes: ["KK-1"], nowMs: 5 },
    );
    expect(completed).toMatchObject({
      code: "KK-1",
      model: "P1250",
      location: "Зал 1",
      manufacturer: NOT_SPECIFIED,
    });
  });

  it("generates a code that is not taken", () => {
    const base = `ВТ-${(42).toString(36).toUpperCase()}`;
    expect(generateEquipmentCode([base, `${base}-2`], 42)).toBe(`${base}-3`);
  });

  it("preselects the only active sensor source and shows placeholders as empty", () => {
    expect(
      defaultSensorSource([
        { nodeId: "kk1", state: "active" },
        { nodeId: "kk2", state: "retired" },
      ]),
    ).toBe("kk1");
    expect(
      defaultSensorSource([
        { nodeId: "kk1", state: "active" },
        { nodeId: "kk2", state: "active" },
      ]),
    ).toBe("");
    expect(editableDetailValue(NOT_SPECIFIED)).toBe("");
    expect(editableDetailValue("P1250")).toBe("P1250");
  });
});
