import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { refrigerationEquipment } from "@/data/refrigeration";
import type {
  AvailableSensor,
  EquipmentLifecycleRepository,
  SensorBinding,
} from "@/features/refrigeration/equipment-lifecycle-repository";
import { createLayoutDraft } from "@/features/refrigeration/layout-repository";

import { CabinetSensorsPanel } from "./cabinet-sensors-panel";

const draft = createLayoutDraft({
  id: "draft-1",
  equipmentId: refrigerationEquipment[0].id,
  placements: [],
  createdAt: "2026-12-01T08:00:00Z",
});
vi.mock("@/features/refrigeration/layout-repository-runtime", () => ({
  createRefrigerationLayoutRuntime: () => ({
    mode: "demo",
    repository: { getDraft: async () => ({ ok: true, value: draft }) },
  }),
}));

const equipment = { ...refrigerationEquipment[0], climateChamberId: "kk1" };
const now = new Date().toISOString();

function channel(channelId: string, overrides: Partial<AvailableSensor> = {}): AvailableSensor {
  return {
    channelId,
    metric: "temperature.probe",
    unit: "degC",
    latestValue: 4.2,
    quality: "valid",
    capturedAt: now,
    isBound: false,
    boundEquipmentId: null,
    boundSlotKey: null,
    ...overrides,
  };
}

const binding: SensorBinding = {
  id: "b-1",
  equipmentId: equipment.id,
  nodeId: "edge-01",
  channelId: "106-03",
  slotKey: "front-01",
  label: "Верхня полиця",
  side: "front",
  shelf: 1,
  position: 1,
  version: 1,
  boundBy: "operator",
  boundAt: now,
  unboundBy: null,
  unboundAt: null,
};

function repository(): EquipmentLifecycleRepository {
  return {
    replaceSensorConfiguration: vi.fn(async () => ({ equipment, bindings: [], draft })),
  } as unknown as EquipmentLifecycleRepository;
}

describe("CabinetSensorsPanel (#1954)", () => {
  it("shows the cabinet sensors with their current reading and state", () => {
    render(
      <CabinetSensorsPanel
        equipment={equipment}
        bindings={[binding]}
        channels={[channel("106-03")]}
        bindingsReady
        canManage={false}
        repository={null}
        onEquipmentChange={() => {}}
        onBindingsChange={() => {}}
        onSaved={() => {}}
      />,
    );
    expect(screen.getByText("Верхня полиця")).toBeInTheDocument();
    expect(screen.getByText("4.2")).toBeInTheDocument();
    expect(screen.getByText("Актуально")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Додати датчики" })).not.toBeInTheDocument();
  });

  it("adds an already connected sensor without the layout editor", async () => {
    const repo = repository();
    const onSaved = vi.fn();
    render(
      <CabinetSensorsPanel
        equipment={equipment}
        bindings={[binding]}
        channels={[channel("106-03"), channel("106-05", { displayName: "Камера 2" })]}
        bindingsReady
        canManage
        repository={repo}
        onEquipmentChange={() => {}}
        onBindingsChange={() => {}}
        onSaved={onSaved}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Додати датчики" }));
    fireEvent.click(screen.getByLabelText(/Камера 2 \(106-05\)/));
    fireEvent.click(screen.getByRole("button", { name: "Додати вибрані (1)" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    const payload = vi.mocked(repo.replaceSensorConfiguration).mock.calls[0][3];
    expect(payload.map((item) => [item.channelId, item.label])).toEqual([
      ["106-03", "Верхня полиця"],
      ["106-05", "Камера 2"],
    ]);
  });

  it("offers commissioned sensors even without a climate chamber (#1954 review)", () => {
    render(
      <CabinetSensorsPanel
        equipment={{ ...equipment, climateChamberId: null, totalSensors: 1 }}
        bindings={[binding]}
        channels={[channel("106-03"), channel("S01", { inputNumber: 1 })]}
        bindingsReady
        canManage
        repository={repository()}
        onEquipmentChange={() => {}}
        onBindingsChange={() => {}}
        onSaved={() => {}}
      />,
    );
    expect(screen.getByRole("button", { name: "Додати датчики" })).toBeInTheDocument();
    expect(screen.queryByText(/Датчики для цієї вітрини ще недоступні/)).not.toBeInTheDocument();
  });

  it("hides silent legacy channels until asked and names the cabinet that uses a sensor (#1962/#1963)", () => {
    render(
      <CabinetSensorsPanel
        equipment={equipment}
        bindings={[binding]}
        channels={[
          channel("106-03"),
          channel("106-05", { displayName: "Камера 2" }),
          channel("106-17", { latestValue: null, quality: "no-data" }),
          channel("106-06", { isBound: true, boundEquipmentId: "cab-2" }),
        ]}
        bindingsReady
        canManage
        repository={repository()}
        onEquipmentChange={() => {}}
        onBindingsChange={() => {}}
        onSaved={() => {}}
        equipmentNames={new Map([["cab-2", "Вітрина біля входу"]])}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Додати датчики" }));
    expect(screen.queryByText("106-17")).not.toBeInTheDocument();
    expect(screen.getByText(/«Вітрина біля входу»/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Показати неактивні канали без свіжих даних \(1\)/ }));
    expect(screen.getByText("106-17")).toBeInTheDocument();
  });

  it("explains how to add sensors when the cabinet has no source and none are added", () => {
    render(
      <CabinetSensorsPanel
        equipment={{ ...equipment, climateChamberId: null }}
        bindings={[]}
        channels={[]}
        bindingsReady
        canManage
        repository={repository()}
        onEquipmentChange={() => {}}
        onBindingsChange={() => {}}
        onSaved={() => {}}
      />,
    );
    expect(screen.getByText(/Датчики для цієї вітрини ще недоступні/)).toBeInTheDocument();
    expect(screen.getByText(/ще не додано датчиків/)).toBeInTheDocument();
  });
});
