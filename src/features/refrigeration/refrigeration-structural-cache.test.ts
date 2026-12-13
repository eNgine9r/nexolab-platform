import { beforeEach, describe, expect, it, vi } from "vitest";

import { refrigerationEquipment, type RefrigerationEquipment } from "@/data/refrigeration";

import type { RefrigerationEquipmentRepository } from "./equipment-repository";
import type { EquipmentLifecycleRepository } from "./equipment-lifecycle-repository";
import type {
  RefrigerationLayoutDraft,
  RefrigerationLayoutRepository,
  RepositoryResult,
} from "./layout-repository";
import {
  clearAllRefrigerationStructuralCaches,
  createCachedEquipmentLifecycleRepository,
  createCachedLayoutRepository,
  createCachedRefrigerationEquipmentRepository,
  inspectRefrigerationStructuralCache,
} from "./refrigeration-structural-cache";

const scope = "http://nexolab.local|org-a";
const equipment = refrigerationEquipment[0];

beforeEach(() => {
  clearAllRefrigerationStructuralCaches();
});

describe("refrigeration structural cache sharing", () => {
  it("deduplicates the equipment catalog across separately created runtime repositories", async () => {
    const firstRaw = equipmentRepository([equipment]);
    const secondRaw = equipmentRepository([equipment]);
    const first = createCachedRefrigerationEquipmentRepository(firstRaw, scope);
    const second = createCachedRefrigerationEquipmentRepository(secondRaw, scope);

    const [firstResult, secondResult] = await Promise.all([first.list(), second.list()]);

    expect(firstResult).toEqual([equipment]);
    expect(secondResult).toEqual([equipment]);
    expect(firstRaw.list).toHaveBeenCalledTimes(1);
    expect(secondRaw.list).not.toHaveBeenCalled();
  });

  it("retains the shared equipment catalog while per-equipment layout entries stay bounded", async () => {
    const catalog = Array.from({ length: 40 }, (_, index) => ({
      ...equipment,
      id: `equipment-${index + 1}`,
      code: `CACHE-${String(index + 1).padStart(3, "0")}`,
    }));
    const firstRaw = equipmentRepository(catalog);
    const secondRaw = equipmentRepository(catalog);
    const first = createCachedRefrigerationEquipmentRepository(firstRaw, scope);
    const second = createCachedRefrigerationEquipmentRepository(secondRaw, scope);
    const layouts = createCachedLayoutRepository(layoutRepository(layoutDraft(catalog[0].id)), scope);

    await first.list();
    for (const item of catalog) {
      await layouts.getDraft(item.id);
      await layouts.getPublished(item.id);
    }
    await second.list();

    expect(firstRaw.list).toHaveBeenCalledTimes(1);
    expect(secondRaw.list).not.toHaveBeenCalled();
    expect(inspectRefrigerationStructuralCache()).toMatchObject({ scopes: 1, entries: 32 });
  });

  it("does not cache climate-chamber channel telemetry snapshots", async () => {
    const listClimateChamberChannels = vi
      .fn()
      .mockResolvedValueOnce([{ channelId: "106-03", capturedAt: "2026-09-11T10:00:00Z" }])
      .mockResolvedValueOnce([{ channelId: "106-03", capturedAt: "2026-09-11T10:00:10Z" }]);
    const raw = { listClimateChamberChannels } as unknown as EquipmentLifecycleRepository;
    const cached = createCachedEquipmentLifecycleRepository(raw, scope);

    const first = await cached.listClimateChamberChannels("kk2");
    const second = await cached.listClimateChamberChannels("kk2");

    expect(first[0]?.capturedAt).toBe("2026-09-11T10:00:00Z");
    expect(second[0]?.capturedAt).toBe("2026-09-11T10:00:10Z");
    expect(listClimateChamberChannels).toHaveBeenCalledTimes(2);
  });

  it("invalidates the shared equipment catalog after a mutation", async () => {
    const firstRaw = equipmentRepository([equipment]);
    const secondRaw = equipmentRepository([equipment]);
    const first = createCachedRefrigerationEquipmentRepository(firstRaw, scope);
    const second = createCachedRefrigerationEquipmentRepository(secondRaw, scope);

    await first.list();
    await second.update(equipment.id, equipmentInput(equipment), equipment.version);
    await first.list();

    expect(secondRaw.update).toHaveBeenCalledTimes(1);
    expect(firstRaw.list).toHaveBeenCalledTimes(2);
  });

  it("#2239: offers the «Поза роботою» write only when the wrapped repository has it", () => {
    const plain = createCachedRefrigerationEquipmentRepository(equipmentRepository([equipment]), scope);
    const capable = createCachedRefrigerationEquipmentRepository(
      { ...equipmentRepository([equipment]), setOutOfService: vi.fn() },
      scope,
    );

    expect(plain.setOutOfService).toBeUndefined();
    expect(typeof capable.setOutOfService).toBe("function");
  });

  it("#2239: reads the record from the server again after a declared or a refused «Поза роботою» write", async () => {
    const raw = equipmentRepository([equipment]);
    const until = "2099-01-01T00:00:00.000Z";
    const setOutOfService = vi
      .fn()
      .mockResolvedValueOnce({ ...equipment, version: equipment.version + 1, outOfServiceUntil: until })
      .mockRejectedValueOnce(Object.assign(new Error("conflict"), { code: "equipment_version_conflict" }))
      .mockRejectedValueOnce(Object.assign(new Error("offline"), { code: "request_failed" }));
    const repository = createCachedRefrigerationEquipmentRepository({ ...raw, setOutOfService }, scope);

    await repository.get(equipment.id);
    await repository.get(equipment.id);
    expect(raw.get).toHaveBeenCalledTimes(1);

    // a successful write: the cached record and catalogue are outdated
    await repository.setOutOfService!(equipment.id, until, equipment.version);
    await repository.get(equipment.id);
    expect(raw.get).toHaveBeenCalledTimes(2);

    // a version conflict: someone else changed the record, so the recovery read must reach the server
    await expect(repository.setOutOfService!(equipment.id, null, equipment.version)).rejects.toThrow(
      "conflict",
    );
    await repository.get(equipment.id);
    expect(raw.get).toHaveBeenCalledTimes(3);

    // any other failure changed nothing: the cached record is still good
    await expect(repository.setOutOfService!(equipment.id, null, equipment.version)).rejects.toThrow(
      "offline",
    );
    await repository.get(equipment.id);
    expect(raw.get).toHaveBeenCalledTimes(3);
    expect(setOutOfService).toHaveBeenCalledTimes(3);
  });

  it("deduplicates layout reads across runtime repositories and invalidates after save", async () => {
    const draft = layoutDraft(equipment.id);
    const firstRaw = layoutRepository(draft);
    const secondRaw = layoutRepository(draft);
    const first = createCachedLayoutRepository(firstRaw, scope);
    const second = createCachedLayoutRepository(secondRaw, scope);

    const [firstPublished, secondPublished] = await Promise.all([
      first.getPublished(equipment.id),
      second.getPublished(equipment.id),
    ]);

    expect(firstPublished).toEqual({ ok: true, value: null });
    expect(secondPublished).toEqual({ ok: true, value: null });
    expect(firstRaw.getPublished).toHaveBeenCalledTimes(1);
    expect(secondRaw.getPublished).not.toHaveBeenCalled();

    await second.saveDraft({
      equipmentId: equipment.id,
      expectedVersion: draft.version,
      imageId: null,
      placements: [],
    });
    await first.getPublished(equipment.id);

    expect(secondRaw.saveDraft).toHaveBeenCalledTimes(1);
    expect(firstRaw.getPublished).toHaveBeenCalledTimes(2);
  });

  it("reads the current scheme past the cache when a fresh read is asked for (#2173)", async () => {
    const opened = layoutDraft(equipment.id);
    const savedByColleague = { ...opened, version: 2, placements: [{ sensorId: "101-01", x: 0.4, y: 0.3 }] };
    const getDraft = vi
      .fn<RefrigerationLayoutRepository["getDraft"]>()
      .mockResolvedValueOnce({ ok: true, value: opened })
      .mockResolvedValue({ ok: true, value: savedByColleague });
    const cachedRepository = createCachedLayoutRepository({ ...layoutRepository(opened), getDraft }, scope);

    expect(await cachedRepository.getDraft(equipment.id)).toEqual({ ok: true, value: opened });
    // the ordinary read is still the cached one
    expect(await cachedRepository.getDraft(equipment.id)).toEqual({ ok: true, value: opened });
    expect(getDraft).toHaveBeenCalledTimes(1);

    expect(await cachedRepository.getDraft(equipment.id, { fresh: true })).toEqual({
      ok: true,
      value: savedByColleague,
    });
    expect(getDraft).toHaveBeenCalledTimes(2);
    // the cached read is not handed the options of the caller
    expect(getDraft.mock.calls[1]).toEqual([equipment.id]);
    // nothing older stays behind: the next ordinary read asks the server too
    expect(await cachedRepository.getDraft(equipment.id)).toEqual({ ok: true, value: savedByColleague });
    expect(getDraft).toHaveBeenCalledTimes(3);
  });

  it("reads the current bindings past the cache when a fresh read is asked for (#2173)", async () => {
    const listBindings = vi
      .fn<EquipmentLifecycleRepository["listBindings"]>()
      .mockResolvedValueOnce([])
      .mockResolvedValue([{ id: "binding-saved-by-colleague" } as never]);
    const lifecycle = createCachedEquipmentLifecycleRepository(
      { listBindings } as unknown as EquipmentLifecycleRepository,
      scope,
    );

    expect(await lifecycle.listBindings(equipment.id)).toEqual([]);
    expect(await lifecycle.listBindings(equipment.id)).toEqual([]);
    expect(listBindings).toHaveBeenCalledTimes(1);

    expect(await lifecycle.listBindings(equipment.id, false, { fresh: true })).toHaveLength(1);
    expect(listBindings).toHaveBeenCalledTimes(2);
    expect(listBindings.mock.calls[1]).toEqual([equipment.id, false]);
  });

  it("drops what is cached for the equipment when a save is refused for its version (#2173)", async () => {
    const draft = layoutDraft(equipment.id);
    const rawLayout = layoutRepository(draft);
    const layout = createCachedLayoutRepository(rawLayout, scope);
    const refusal = Object.assign(new Error("version conflict"), {
      code: "equipment_version_conflict",
      actualVersion: 7,
    });
    const replaceSensorConfiguration = vi
      .fn<EquipmentLifecycleRepository["replaceSensorConfiguration"]>()
      .mockRejectedValueOnce(refusal)
      .mockRejectedValueOnce(new Error("network"));
    const lifecycle = createCachedEquipmentLifecycleRepository(
      { replaceSensorConfiguration } as unknown as EquipmentLifecycleRepository,
      scope,
    );

    await layout.getDraft(equipment.id);
    const refused = await lifecycle
      .replaceSensorConfiguration(equipment.id, 1, 1, [])
      .catch((cause: unknown) => cause);
    // the caller still gets the refusal with the version the server named
    expect(refused).toBe(refusal);
    await layout.getDraft(equipment.id);
    expect(rawLayout.getDraft).toHaveBeenCalledTimes(2);

    // a failure that says nothing about versions leaves the cache alone
    const failed = await lifecycle
      .replaceSensorConfiguration(equipment.id, 1, 1, [])
      .catch((cause: unknown) => cause);
    expect((failed as Error).message).toBe("network");
    await layout.getDraft(equipment.id);
    expect(rawLayout.getDraft).toHaveBeenCalledTimes(2);
  });

  it("does not let a read that started before an invalidation come back into the cache (#2173)", async () => {
    const opened = layoutDraft(equipment.id);
    const saved = { ...opened, version: 2 };
    const answers: Array<(value: RepositoryResult<RefrigerationLayoutDraft>) => void> = [];
    const getDraft = vi.fn<RefrigerationLayoutRepository["getDraft"]>().mockImplementation(
      () =>
        new Promise<RepositoryResult<RefrigerationLayoutDraft>>((resolve) => {
          answers.push(resolve);
        }),
    );
    const cachedRepository = createCachedLayoutRepository({ ...layoutRepository(opened), getDraft }, scope);

    const beforeTheChange = cachedRepository.getDraft(equipment.id);
    const current = cachedRepository.getDraft(equipment.id, { fresh: true });
    expect(answers).toHaveLength(2);
    answers[1]({ ok: true, value: saved });
    expect(await current).toEqual({ ok: true, value: saved });
    answers[0]({ ok: true, value: opened });
    // the earlier caller still gets its answer
    expect(await beforeTheChange).toEqual({ ok: true, value: opened });

    // but the cache did not keep it: the next read asks the server
    const next = cachedRepository.getDraft(equipment.id);
    expect(answers).toHaveLength(3);
    answers[2]({ ok: true, value: saved });
    expect(await next).toEqual({ ok: true, value: saved });
  });
});

function equipmentRepository(items: RefrigerationEquipment[]): RefrigerationEquipmentRepository {
  const list = vi.fn(async () => items);
  const get = vi.fn(async (equipmentId: string) => {
    const found = items.find((item) => item.id === equipmentId);
    if (!found) throw new Error("not found");
    return found;
  });
  const create = vi.fn(async () => items[0]);
  const update = vi.fn(async () => ({ ...items[0], version: items[0].version + 1 }));
  const remove = vi.fn(async () => undefined);
  return { list, get, create, update, remove };
}

function layoutRepository(draft: RefrigerationLayoutDraft): RefrigerationLayoutRepository {
  const success = <T>(value: T): RepositoryResult<T> => ({ ok: true, value });
  return {
    getDraft: vi.fn(async () => success(draft)),
    getPublished: vi.fn(async () => success(null)),
    saveDraft: vi.fn(async () => success({ ...draft, version: draft.version + 1 })),
    publishDraft: vi.fn(async () => ({
      ok: false as const,
      error: { code: "LAYOUT_NOT_FOUND" as const, equipmentId: draft.equipmentId },
    })),
    listHistory: vi.fn(async () => success([])),
    restoreRevision: vi.fn(async () => success(draft)),
    uploadImage: vi.fn(async () => ({
      ok: false as const,
      error: { code: "LAYOUT_NOT_FOUND" as const, equipmentId: draft.equipmentId },
    })),
  };
}

function layoutDraft(equipmentId: string): RefrigerationLayoutDraft {
  return {
    id: "draft-1",
    equipmentId,
    version: 1,
    etag: 'W/"layout-draft-v1"',
    imageId: null,
    image: null,
    placements: [],
    createdAt: "2026-08-13T06:00:00Z",
    updatedAt: "2026-08-13T06:00:00Z",
  };
}

function equipmentInput(item: RefrigerationEquipment) {
  return {
    code: item.code,
    name: item.name,
    location: item.location,
    laboratory: item.laboratory ?? "",
    zone: item.zone ?? "",
    climateChamberId: item.climateChamberId ?? undefined,
    nodeId: item.nodeId ?? "",
    type: item.type,
    manufacturer: item.manufacturer,
    model: item.model,
    serialNumber: item.serialNumber,
    temperatureClass: item.temperatureClass,
    installedAt: item.installedAt,
    servicedAt: item.servicedAt,
    lifecycleStatus: item.lifecycleStatus,
    totalSensors: item.totalSensors,
  };
}
