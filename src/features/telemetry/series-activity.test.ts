import { describe, expect, it } from "vitest";

import { isSeriesReporting, latestByEquipment, partitionByActivity } from "./series-activity";

const NOW = Date.parse("2026-12-01T12:53:25Z");

describe("equipment activity in working lists (#1989)", () => {
  it("keeps equipment that reported within a day, including communication errors", () => {
    expect(isSeriesReporting({ captured_at: "2026-12-01T12:53:21Z" }, NOW)).toBe(true);
    expect(isSeriesReporting({ captured_at: "2026-11-30T13:00:00Z" }, NOW)).toBe(true);
    expect(isSeriesReporting({ captured_at: "2026-11-05T14:17:06Z" }, NOW)).toBe(false);
    expect(isSeriesReporting({ captured_at: "not a date" }, NOW)).toBe(false);
  });

  it("partitions series and finds the last record per equipment", () => {
    const samples = [
      { node_id: "edge-01", equipment_id: "LE01MP-200", captured_at: "2026-11-05T14:17:06Z" },
      {
        node_id: "edge-01",
        equipment_id: "SDM120M:commissioning-0ae914347f704234:1",
        captured_at: "2026-12-01T12:53:21Z",
      },
      { node_id: "edge-01", equipment_id: "LE01MP-200", captured_at: "2026-11-05T14:17:00Z" },
    ];
    const { active, inactive } = partitionByActivity(samples, NOW);
    expect(active).toHaveLength(1);
    expect(inactive).toHaveLength(2);
    expect(latestByEquipment(samples).get("edge-01\nLE01MP-200")).toBe(Date.parse("2026-11-05T14:17:06Z"));
  });
});
