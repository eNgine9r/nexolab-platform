import { describe, expect, it } from "vitest";

import { commissionedEquipmentNames, operatorName, technicalDetail } from "./operator-names";

describe("operatorName (#1852)", () => {
  it("prefers the registry name, then the commissioned name, then the technical ID", () => {
    expect(
      operatorName({ registryName: "Камера 1", commissionedName: "XR75 №3", technicalId: "eq-7" }).label,
    ).toBe("Камера 1");
    expect(operatorName({ registryName: "  ", commissionedName: "XR75 №3", technicalId: "eq-7" }).label).toBe(
      "XR75 №3",
    );
    const fallback = operatorName({ registryName: null, commissionedName: undefined, technicalId: "eq-7" });
    expect(fallback).toEqual({ label: "eq-7", technicalId: "eq-7", isTechnical: true });
  });

  it("always keeps the technical ID for tooltips", () => {
    const name = operatorName({ commissionedName: "XR75 №3", technicalId: "eq-7" });
    expect(name.isTechnical).toBe(false);
    expect(technicalDetail(name, "equipment")).toBe("Технічний ID обладнання: eq-7");
    expect(technicalDetail(operatorName({ technicalId: "ch-2" }), "channel")).toBe("Технічний канал: ch-2");
  });
});

describe("commissionedEquipmentNames", () => {
  it("names equipment only when all of its channels agree", () => {
    expect(
      commissionedEquipmentNames([
        { equipmentId: "eq-1", controllerLabel: "XR75 №1" },
        { equipmentId: "eq-1", controllerLabel: " XR75 №1 " },
        { equipmentId: "eq-2", controllerLabel: "A" },
        { equipmentId: "eq-2", controllerLabel: "B" },
        { equipmentId: "eq-3", controllerLabel: "" },
      ]),
    ).toEqual({ "eq-1": "XR75 №1" });
  });
});
