import { describe, expect, it } from "vitest";

import { factoryUnitId } from "./factory-unit-id";

describe("factoryUnitId (#2199)", () => {
  it("knows the fixed address of Danfoss AK-CC25 Pro and nothing for the other models", () => {
    expect(factoryUnitId("danfoss-ak-cc25-pro")).toBe(35);
    expect(factoryUnitId("embraco-sync")).toBeNull();
    expect(factoryUnitId("eastron-sdm120m")).toBeNull();
    expect(factoryUnitId(null)).toBeNull();
    expect(factoryUnitId(undefined)).toBeNull();
    expect(factoryUnitId("toString")).toBeNull();
  });
});
