import { describe, expect, it } from "vitest";

import { compareLayoutVersions, layoutVersionDifferenceText } from "./layout-version-comparison";

const sensor = (id: string, label: string, x: number, y: number, shelf = 1) => ({
  id,
  label,
  slotKey: `front-0${shelf}`,
  side: "front" as const,
  shelf,
  position: 1,
  x,
  y,
});

describe("compareLayoutVersions (#2173)", () => {
  it("reports nothing when both versions hold the same sensors, labels and places", () => {
    const mine = [sensor("101-01", "Верх", 0.2, 0.3), sensor("101-02", "Низ", 0.6, 0.7, 2)];
    const current = [sensor("101-02", "Низ ", 0.6004, 0.7, 2), sensor("101-01", "Верх", 0.2, 0.3)];
    expect(compareLayoutVersions(mine, current)).toEqual([]);
  });

  it("names a different label and a different place of the same sensor", () => {
    const differences = compareLayoutVersions(
      [sensor("101-01", "Моя полиця", 0.2, 0.3)],
      [sensor("101-01", "Полиця колеги", 0.5, 0.3)],
    );
    expect(differences).toEqual([
      {
        kind: "changed",
        sensorId: "101-01",
        currentLabel: "Полиця колеги",
        mineLabel: "Моя полиця",
        labelDiffers: true,
        positionDiffers: true,
        slotDiffers: false,
      },
    ]);
    expect(layoutVersionDifferenceText(differences[0])).toBe(
      "«Полиця колеги»: у вас підпис «Моя полиця», у вас інше місце на фото",
    );
  });

  it("names a sensor that only one of the versions has", () => {
    const differences = compareLayoutVersions(
      [sensor("101-01", "Спільний", 0.2, 0.3), sensor("101-03", "Мій новий", 0.4, 0.4, 3)],
      [sensor("101-01", "Спільний", 0.2, 0.3), sensor("101-02", "Доданий колегою", 0.6, 0.7, 2)],
    );
    expect(differences.map(layoutVersionDifferenceText)).toEqual([
      "«Доданий колегою» є лише в актуальній версії",
      "«Мій новий» є лише у ваших змінах",
    ]);
  });

  it("reports a moved shelf and falls back to the channel when a label is empty", () => {
    const differences = compareLayoutVersions(
      [sensor("101-01", "  ", 0.2, 0.3, 1)],
      [sensor("101-01", "", 0.2, 0.3, 2)],
    );
    expect(differences.map(layoutVersionDifferenceText)).toEqual(["«101-01»: у вас інша сторона чи полиця"]);
  });
});
