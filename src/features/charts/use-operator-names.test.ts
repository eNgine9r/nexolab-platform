import { describe, expect, it } from "vitest";

import type { SensorBinding } from "@/features/refrigeration/equipment-lifecycle-repository";

import { cabinetMembership, cabinetUserNames } from "./use-operator-names";

function binding(
  channelId: string,
  label: string,
  boundAt: string,
  unboundAt: string | null = null,
): SensorBinding {
  return {
    id: `${channelId}-${boundAt}`,
    equipmentId: "cabinet",
    nodeId: "kk1",
    channelId,
    slotKey: "front-01",
    label,
    side: "front",
    shelf: 1,
    position: 1,
    version: 1,
    boundBy: "operator",
    boundAt,
    unboundBy: null,
    unboundAt,
  } as SensorBinding;
}

describe("#1852 the user's sensor names from cabinets", () => {
  it("uses open bindings, the newest label wins, and a technical default label is not a name", () => {
    expect(
      cabinetUserNames([
        binding("rs485:1-S01", "Верхня полиця", "2026-12-01T08:00:00Z"),
        binding("rs485:1-S02", "rs485:1-S02", "2026-12-01T08:00:00Z"),
        binding("rs485:1-S03", "Стара назва", "2026-11-01T08:00:00Z", "2026-11-02T08:00:00Z"),
        binding("rs485:1-S04", "  ", "2026-12-01T08:00:00Z"),
      ]),
    ).toEqual({ "kk1/rs485:1-S01": "Верхня полиця" });
  });
});

describe("#2113 the cabinet a placed sensor belongs to", () => {
  it("uses open bindings and the newest placement of a channel", () => {
    expect(
      cabinetMembership([
        {
          id: "cab-a",
          name: "Вітрина А",
          bindings: [
            binding("rs485:1-S01", "Верх", "2026-12-01T08:00:00Z"),
            binding("rs485:1-S02", "Низ", "2026-11-01T08:00:00Z", "2026-11-20T08:00:00Z"),
            binding("rs485:1-S03", "Зал", "2026-11-01T08:00:00Z"),
          ],
        },
        {
          id: "cab-b",
          name: "Вітрина Б",
          bindings: [
            binding("rs485:1-S02", "Низ", "2026-11-20T08:00:00Z"),
            binding("rs485:1-S03", "Зал", "2026-12-02T08:00:00Z"),
          ],
        },
      ]),
    ).toEqual({
      "kk1/rs485:1-S01": { id: "cab-a", name: "Вітрина А" },
      "kk1/rs485:1-S02": { id: "cab-b", name: "Вітрина Б" },
      "kk1/rs485:1-S03": { id: "cab-b", name: "Вітрина Б" },
    });
  });
});
