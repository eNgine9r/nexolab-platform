import { describe, expect, it, vi } from "vitest";

import {
  HttpChannelNameRepository,
  type CommissionedChannel,
  type ChannelNameRepository,
} from "./channel-name-repository";
import {
  isActiveCommissionedControllerAsset,
  isCommissionedInputAsset,
  loadEquipmentRegistry,
} from "./asset-registry";
import type { RefrigerationEquipmentRepository } from "@/features/refrigeration/equipment-repository";
import type { ClimateCatalogRepository } from "@/features/refrigeration/climate-catalog-repository";

const channel = (unit: number, input: number): CommissionedChannel => ({
  nodeId: "edge-01",
  equipmentId: "XJP60D-S:rs485-sdm120:" + unit,
  channelId: "rs485-sdm120:" + unit + "-S0" + input,
  controllerLabel: "Dixell №" + unit + " · rs485-sdm120",
  inputNumber: input,
  displayName: "Dixell №" + unit + " · Вхід " + input,
  customName: null,
});

const active = [
  ...Array.from({ length: 6 }, (_, i) => channel(1, i + 1)),
  ...Array.from({ length: 2 }, (_, i) => channel(7, i + 1)),
];

describe("Commissioned input inventory", () => {
  it("uses canonical commissioned 6+2 inputs without any climate-chamber assignment", async () => {
    const equipmentRepository = {
      list: vi.fn(async () => []),
    } as unknown as RefrigerationEquipmentRepository;
    const climateCatalogRepository = {
      listChambers: vi.fn(async () => []),
    } as unknown as ClimateCatalogRepository;
    const channelNameRepository = {
      list: vi.fn(async () => ({ state: "available", nodeId: "edge-01", items: active })),
      setName: vi.fn(),
    } as unknown as ChannelNameRepository;
    const result = await loadEquipmentRegistry({
      equipmentRepository,
      climateCatalogRepository,
      channelNameRepository,
    });
    expect(result.commissionedState).toBe("available");
    expect(result.failures).toEqual([]);
    expect(result.assets.filter(isActiveCommissionedControllerAsset)).toHaveLength(2);
    expect(result.assets.filter(isCommissionedInputAsset)).toHaveLength(8);
    expect(result.assets.filter(isCommissionedInputAsset).every((item) => item.chamberId === null)).toBe(
      true,
    );
    expect(result.assets.filter(isCommissionedInputAsset).map((item) => item.primaryIdentifier)).toContain(
      "rs485-sdm120:1-S01",
    );
  });

  it("reports missing canonical source as unavailable, not inactive", async () => {
    const result = await loadEquipmentRegistry({
      equipmentRepository: { list: async () => [] } as unknown as RefrigerationEquipmentRepository,
      climateCatalogRepository: { listChambers: async () => [] } as unknown as ClimateCatalogRepository,
      channelNameRepository: {
        list: async () => ({ state: "unavailable", nodeId: null, items: [] }),
      } as unknown as ChannelNameRepository,
    });
    expect(result.commissionedState).toBe("unavailable");
    expect(result.failures.some((failure) => failure.chamberId === "active-dixell")).toBe(true);
    expect(result.assets.filter(isActiveCommissionedControllerAsset)).toHaveLength(0);
  });

  it("persists only display name in the API payload, not canonical identity", async () => {
    const fetchImpl = vi.fn(async (_url, init?: RequestInit) => {
      if (init?.method === "PUT") {
        const body = JSON.parse(String(init.body));
        expect(body).toEqual({ node_id: "edge-01", display_name: "Продукт зліва" });
      }
      return new Response(
        JSON.stringify({
          node_id: "edge-01",
          equipment_id: active[0].equipmentId,
          channel_id: active[0].channelId,
          controller_label: active[0].controllerLabel,
          input_number: 1,
          display_name: "Продукт зліва",
          custom_name: "Продукт зліва",
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });
    const repository = new HttpChannelNameRepository("http://127.0.0.1:8082", fetchImpl as typeof fetch);
    const saved = await repository.setName("edge-01", active[0].channelId, "Продукт зліва");
    expect(saved.channelId).toBe(active[0].channelId);
    expect(saved.displayName).toBe("Продукт зліва");
    expect(fetchImpl).toHaveBeenCalledOnce();
    expect(String(fetchImpl.mock.calls[0][0])).toContain(encodeURIComponent(active[0].channelId));
  });
});

describe("Dixell controllers without probes (#2265)", () => {
  const bases = [1, 7, 13, 19, 25, 31, 37, 43, 49, 55, 61];
  const attached: Record<number, number> = { 1: 6, 31: 2 };
  const controllers = bases.map((base) => ({
    equipmentId: "XJP60D-S:rs485-sdm120:" + base,
    controllerLabel: "Dixell №" + base + " · rs485-sdm120",
    busId: "rs485-sdm120",
    firstAddress: base,
    lastAddress: base + 5,
    attachedProbes: attached[base] ?? 0,
  }));
  const channels = [
    ...Array.from({ length: 6 }, (_, i) => channel(1, i + 1)),
    ...Array.from({ length: 2 }, (_, i) => channel(31, i + 1)),
  ];

  it("shows eleven controllers, nine of them «Без датчиків», and only eight inputs", async () => {
    const markings = [
      "К.115",
      "К.116",
      "К.117",
      "К.118",
      "К.119",
      "К.120",
      "К.121",
      "К.122",
      "К.123",
      "К.124",
      "К.125",
    ];
    const sessions = bases.map((base, index) => ({
      id: "session-" + base,
      lifecycle: "active",
      displayName: markings[index],
      profileId: "dixell-xjp60d-sections-" + (attached[base] ?? 0),
      nodeId: "edge-01",
      busId: "rs485-sdm120",
      unitId: base,
    }));
    const result = await loadEquipmentRegistry({
      equipmentRepository: { list: vi.fn(async () => []) } as unknown as RefrigerationEquipmentRepository,
      climateCatalogRepository: {
        listChambers: vi.fn(async () => []),
      } as unknown as ClimateCatalogRepository,
      commissioningRepository: {
        listSessions: vi.fn(async () => sessions),
        listProfiles: vi.fn(async () => []),
      } as never,
      channelNameRepository: {
        list: vi.fn(async () => ({ state: "available", nodeId: "edge-01", items: channels, controllers })),
        setName: vi.fn(),
      } as unknown as ChannelNameRepository,
    });
    const rows = result.assets.filter(isActiveCommissionedControllerAsset);
    expect(rows).toHaveLength(11);
    const withoutProbes = rows.filter((row) => row.statusKeys.includes("no_probes"));
    expect(withoutProbes).toHaveLength(9);
    expect(withoutProbes.every((row) => row.source.length === 0 && row.connectionStatus === null)).toBe(true);
    expect(result.assets.filter(isCommissionedInputAsset)).toHaveLength(8);
    const k117 = rows.find((row) => row.section?.firstAddress === 13);
    expect(k117?.locationLabel).toBe("rs485-sdm120 · адреси 13–18");
    expect(rows.find((row) => row.section?.firstAddress === 31)?.source).toHaveLength(2);
    // no duplicate controller rows
    expect(new Set(rows.map((row) => row.key)).size).toBe(11);
  });

  it("names a moved controller by the identity reported at activation, not by its old address (#2261)", async () => {
    // К.120 keeps the identity of address 7 at address 31; К.116 now answers at 7 with its own identity
    const moved = [
      { ...controllers[5], equipmentId: "XJP60D-S:rs485-sdm120:7", firstAddress: 31, lastAddress: 36 },
      { ...controllers[1], equipmentId: "XJP60D-S:rs485-sdm120:7.2", firstAddress: 7, lastAddress: 12 },
    ];
    const sessions = [
      {
        id: "k120",
        lifecycle: "active",
        displayName: "К.120",
        profileId: "dixell-xjp60d-sections-2",
        nodeId: "edge-01",
        busId: "rs485-sdm120",
        unitId: 31,
        telemetryEquipmentId: "XJP60D-S:rs485-sdm120:7",
      },
      {
        id: "k116",
        lifecycle: "active",
        displayName: "К.116",
        profileId: "dixell-xjp60d-sections-0",
        nodeId: "edge-01",
        busId: "rs485-sdm120",
        unitId: 7,
        telemetryEquipmentId: "XJP60D-S:rs485-sdm120:7.2",
      },
    ];
    const result = await loadEquipmentRegistry({
      equipmentRepository: { list: vi.fn(async () => []) } as unknown as RefrigerationEquipmentRepository,
      climateCatalogRepository: {
        listChambers: vi.fn(async () => []),
      } as unknown as ClimateCatalogRepository,
      commissioningRepository: {
        listSessions: vi.fn(async () => sessions),
        listProfiles: vi.fn(async () => []),
      } as never,
      channelNameRepository: {
        list: vi.fn(async () => ({ state: "available", nodeId: "edge-01", items: [], controllers: moved })),
        setName: vi.fn(),
      } as unknown as ChannelNameRepository,
    });
    const rows = result.assets.filter(isActiveCommissionedControllerAsset);
    expect(rows.find((row) => row.id === "XJP60D-S:rs485-sdm120:7")?.displayName).toBe("К.120");
    expect(rows.find((row) => row.id === "XJP60D-S:rs485-sdm120:7.2")?.displayName).toBe("К.116");
  });

  it("parses the controller list and rejects a malformed block", async () => {
    const body = (controller: Record<string, unknown>) => ({
      state: "available",
      node_id: "edge-01",
      items: [],
      controllers: [controller],
    });
    const good = {
      equipment_id: "XJP60D-S:rs485-sdm120:13",
      controller_label: "Dixell №13 · rs485-sdm120",
      bus_id: "rs485-sdm120",
      first_address: 13,
      last_address: 18,
      attached_probes: 0,
    };
    const fetchFor = (payload: unknown) =>
      vi.fn(async () => new Response(JSON.stringify(payload), { status: 200 })) as unknown as typeof fetch;
    const parsed = await new HttpChannelNameRepository("", fetchFor(body(good))).list();
    expect(parsed.controllers).toEqual([
      {
        equipmentId: "XJP60D-S:rs485-sdm120:13",
        controllerLabel: "Dixell №13 · rs485-sdm120",
        busId: "rs485-sdm120",
        firstAddress: 13,
        lastAddress: 18,
        attachedProbes: 0,
      },
    ]);
    let refused = false;
    try {
      await new HttpChannelNameRepository("", fetchFor(body({ ...good, last_address: 20 }))).list();
    } catch {
      refused = true;
    }
    expect(refused).toBe(true);
    const older = await new HttpChannelNameRepository(
      "",
      fetchFor({ state: "available", node_id: "edge-01", items: [] }),
    ).list();
    expect(older.controllers).toEqual([]);
  });
});
