import { describe, expect, it } from "vitest";

import { InMemoryRefrigerationEquipmentRepository } from "@/features/refrigeration/equipment-repository";
import { outOfServiceState } from "@/features/refrigeration/out-of-service";

const HOUR = 60 * 60 * 1000;

const input = {
  code: "RM-900",
  name: "Нова вітрина",
  location: "Лабораторія",
  laboratory: "",
  zone: "",
  nodeId: "",
  type: "Вітрина",
  manufacturer: "Modern-Expo",
  model: "Test",
  serialNumber: "SN-900",
  temperatureClass: "0…+4 °C",
  installedAt: "2026-12-01",
  servicedAt: "2026-12-01",
  lifecycleStatus: "active" as const,
  totalSensors: 2,
};

describe("#2239 «Поза роботою» in the demo catalogue", () => {
  it("offers the control for a cabinet that was created after the start, not the older-server note", async () => {
    const repository = new InMemoryRefrigerationEquipmentRepository([]);

    const created = await repository.create(input);

    // an absent field would mean «the server cannot store it»
    expect(created.outOfServiceUntil).toBeNull();
    expect(outOfServiceState(created, Date.now())).toEqual({ kind: "inactive" });
    expect((await repository.list())[0].outOfServiceUntil).toBeNull();
    expect((await repository.get(created.id)).outOfServiceUntil).toBeNull();

    // and the window can be declared and ended for it
    const until = new Date(Date.now() + HOUR).toISOString();
    const declared = await repository.setOutOfService(created.id, until, created.version);
    expect(outOfServiceState(declared, Date.now()).kind).toBe("active");
    const ended = await repository.setOutOfService(created.id, null, declared.version);
    expect(outOfServiceState(ended, Date.now())).toEqual({ kind: "inactive" });
  });

  it("keeps the declared window when the passport of the cabinet is edited", async () => {
    const repository = new InMemoryRefrigerationEquipmentRepository([]);
    const created = await repository.create(input);
    const until = new Date(Date.now() + HOUR).toISOString();
    const declared = await repository.setOutOfService(created.id, until, created.version);

    const edited = await repository.update(created.id, { ...input, name: "Перейменована" }, declared.version);

    expect(edited.outOfServiceUntil).toBe(declared.outOfServiceUntil);
  });
});
