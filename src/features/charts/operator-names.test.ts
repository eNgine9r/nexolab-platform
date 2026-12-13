import { describe, expect, it } from "vitest";

import {
  autoChannelName,
  autoDeviceName,
  commissionedEquipmentNames,
  metricLabel,
  operatorName,
  seriesOperatorName,
  technicalDetail,
  uniqueDeviceNames,
  uniqueSeriesNames,
  unitLabel,
} from "./operator-names";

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

describe("one naming system (#1852, audit 2026-12-04)", () => {
  const probe = {
    nodeId: "kk1",
    equipmentId: "XJP60D-S:rs485-sdm120:1",
    channelId: "rs485-sdm120:1-S06",
    metric: "temperature.probe",
  };

  it("turns the technical example into a short name and keeps the source for details", () => {
    const name = seriesOperatorName(probe);
    expect(name).toEqual({
      name: "Датчик 6",
      device: "XJP60D · адреса 1",
      source: "auto",
      technical: "XJP60D-S:rs485-sdm120:1 · rs485-sdm120:1-S06 · temperature.probe",
    });
  });

  it("prefers the user's name, then the commissioned name", () => {
    const key = "kk1/rs485-sdm120:1-S06";
    expect(
      seriesOperatorName(probe, {
        userNames: { [key]: "Верхня полиця" },
        commissionedNames: { [key]: "XJP60D · Вхід 6" },
      }).name,
    ).toBe("Верхня полиця");
    expect(seriesOperatorName(probe, { commissionedNames: { [key]: "XJP60D · Вхід 6" } })).toMatchObject({
      name: "XJP60D · Вхід 6",
      source: "commissioned",
    });
    expect(seriesOperatorName(probe, { userNames: { [key]: "  " } }).source).toBe("auto");
  });

  it("names energy and controller quantities by what they measure", () => {
    const meter = {
      nodeId: "kk1",
      equipmentId: "SDM120M:commissioning-7503ba85cecba753:1",
      channelId: "power",
      metric: "active_power",
    };
    expect(seriesOperatorName(meter)).toMatchObject({ name: "Потужність", device: "Електролічильник 1" });
    expect(autoChannelName({ channelId: "v", metric: "voltage" })).toBe("Напруга");
    expect(autoChannelName({ channelId: "e", metric: "energy.import" })).toBe("Споживання енергії");
    expect(autoDeviceName("EMBRACO-2")).toBe("Контролер Embraco 2");
    expect(autoDeviceName("SDM120M-7")).toBe("Електролічильник 7");
    expect(autoDeviceName("SDM120M-1")).toBe("Електролічильник 1");
    expect(metricLabel("power_factor")).toBe("Коефіцієнт потужності");
    expect(
      ["electrical.power.active", "electrical.power.reactive", "electrical.power.apparent"].map(metricLabel),
    ).toEqual(["Активна потужність", "Реактивна потужність", "Повна потужність"]);
    // #2099 review: the two Embraco temperatures stay distinguishable without a commissioned name
    const cabinet = {
      nodeId: "kk1",
      equipmentId: "EMBRACO-2",
      channelId: "2-cabinet-temperature",
      metric: "temperature.cabinet",
    };
    const evaporator = {
      ...cabinet,
      channelId: "2-evaporator-temperature",
      metric: "temperature.evaporator",
    };
    expect(seriesOperatorName(cabinet).name).toBe("Температура вітрини");
    expect(seriesOperatorName(evaporator).name).toBe("Температура випарника");
    expect(metricLabel("temperature.probe")).toBe("Температура");
    expect(metricLabel("temperature.evaporator_2")).toBe("Температура випарника 2");
    expect(unitLabel("degC")).toBe("°C");
    expect(unitLabel("W")).toBe("Вт");
    expect(unitLabel("rpm")).toBe("об/хв");
    // #2121: one table with the charts; a name says «%» for humidity
    expect(unitLabel("var")).toBe("вар");
    expect(unitLabel("%RH")).toBe("%");
    expect(unitLabel("C")).toBe("°C");
  });

  it("tells several metrics of one named channel apart by the metric (#2107 review)", () => {
    const sources = { userNames: { "kk1/rs485-sdm120:1-S06": "Камера 1" } };
    const named = uniqueSeriesNames(
      [
        { key: "t", identity: probe },
        { key: "h", identity: { ...probe, metric: "humidity" } },
      ],
      sources,
    );
    expect(named.get("t")?.label).toBe("Камера 1 · Температура");
    expect(named.get("h")?.label).toBe("Камера 1 · Вологість");
  });

  it("tells equal names apart with the device, then the channel", () => {
    const other = { ...probe, equipmentId: "XJP60D-S:rs485:7", channelId: "rs485:7-S06" };
    const named = uniqueSeriesNames([
      { key: "a", identity: probe },
      { key: "b", identity: other },
      { key: "c", identity: { ...probe, channelId: "rs485-sdm120:1-S01" } },
    ]);
    expect(named.get("c")?.label).toBe("Датчик 1");
    // two controllers: the device (with its address) tells them apart
    expect(named.get("a")?.label).toBe("Датчик 6 · XJP60D · адреса 1");
    expect(named.get("b")?.label).toBe("Датчик 6 · XJP60D · адреса 7");
    const devices = uniqueSeriesNames(
      [
        { key: "a", identity: probe },
        { key: "b", identity: { ...other, equipmentId: "LE01MP-200" } },
      ],
      {},
    );
    expect(devices.get("a")?.label).toBe("Датчик 6 · XJP60D · адреса 1");
    expect(devices.get("b")?.label).toBe("Датчик 6 · LE01MP-200");
    const nodes = uniqueSeriesNames([
      { key: "a", identity: { ...probe, nodeId: "edge-01" } },
      { key: "b", identity: { ...probe, nodeId: "edge-02" } },
    ]);
    expect(nodes.get("a")?.label).toBe("Датчик 6 · edge-01");
    expect(nodes.get("b")?.label).toBe("Датчик 6 · edge-02");
    // analog inputs of one device keep their numbers
    expect(autoChannelName({ channelId: "1-ai-3", metric: "analog.input" })).toBe("Аналоговий вхід 3");
    // equal device names get the address
    const devices2 = uniqueDeviceNames(["XJP60D-S:rs485-sdm120:1", "XJP60D-S:rs485-sdm120:7", "EMBRACO-2"]);
    expect([...devices2.values()]).toEqual(["XJP60D · адреса 1", "XJP60D · адреса 7", "Контролер Embraco 2"]);
    // a model without a recognised address keeps the ID head; equal heads still get the address
    expect([...uniqueDeviceNames(["K104", "K104:7"]).values()]).toEqual(["K104", "K104 · адреса 7"]);
  });
});
