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

  it("opens the sensor picker right away for a cabinet created a moment ago (#2036)", () => {
    const props = {
      equipment,
      bindings: [],
      channels: [channel("106-03")],
      bindingsReady: true,
      repository: repository(),
      onEquipmentChange: () => {},
      onBindingsChange: () => {},
      onSaved: () => {},
      openPickerOnStart: true,
    };
    const { unmount } = render(<CabinetSensorsPanel {...props} canManage />);
    expect(screen.getByText("Підключені датчики, які можна додати")).toBeInTheDocument();
    unmount();
    // a viewer who cannot add sensors never sees the picker
    render(<CabinetSensorsPanel {...props} canManage={false} />);
    expect(screen.queryByText("Підключені датчики, які можна додати")).not.toBeInTheDocument();
  });

  it("re-reads connected sensors when «Додати датчики» opens (#2031)", () => {
    const onRefreshChannels = vi.fn(async () => undefined);
    render(
      <CabinetSensorsPanel
        equipment={equipment}
        bindings={[]}
        channels={[channel("106-03")]}
        bindingsReady
        canManage
        repository={repository()}
        onEquipmentChange={() => {}}
        onBindingsChange={() => {}}
        onSaved={() => {}}
        onRefreshChannels={onRefreshChannels}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Додати датчики" }));
    expect(onRefreshChannels).toHaveBeenCalledTimes(1);
    // closing the picker does not refresh again
    fireEvent.click(screen.getByRole("button", { name: "Додати датчики" }));
    expect(onRefreshChannels).toHaveBeenCalledTimes(1);
  });

  it("moves a sensor from another cabinet in one confirmed step (#2021)", async () => {
    const repo = repository();
    const onMoveSensor = vi.fn(async () => undefined);
    const onSaved = vi.fn();
    render(
      <CabinetSensorsPanel
        equipment={equipment}
        bindings={[binding]}
        channels={[
          channel("106-03"),
          channel("106-06", { isBound: true, boundEquipmentId: "cab-2", boundSlotKey: "front-04" }),
        ]}
        bindingsReady
        canManage
        repository={repo}
        onEquipmentChange={() => {}}
        onBindingsChange={() => {}}
        onSaved={onSaved}
        equipmentNames={new Map([["cab-2", "Вітрина біля входу"]])}
        onMoveSensor={onMoveSensor}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Додати датчики" }));
    fireEvent.click(screen.getByRole("button", { name: "Перенести на цю вітрину" }));
    expect(screen.getByText(/Прибрати з вітрини «Вітрина біля входу» і додати сюди\?/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Перенести" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(onMoveSensor).toHaveBeenCalledWith(expect.objectContaining({ channelId: "106-06" }));
    const payload = vi.mocked(repo.replaceSensorConfiguration).mock.calls[0][3];
    expect(payload.map((item) => item.channelId)).toEqual(["106-03", "106-06"]);
    expect(screen.getByText(/Датчик перенесено з вітрини «Вітрина біля входу»/)).toBeInTheDocument();
  });

  it("changes nothing here when the sensor cannot be removed from the other cabinet (#2021)", async () => {
    const repo = repository();
    render(
      <CabinetSensorsPanel
        equipment={equipment}
        bindings={[binding]}
        channels={[channel("106-06", { isBound: true, boundEquipmentId: "cab-2", boundSlotKey: "front-04" })]}
        bindingsReady
        canManage
        repository={repo}
        onEquipmentChange={() => {}}
        onBindingsChange={() => {}}
        onSaved={() => {}}
        equipmentNames={new Map([["cab-2", "Вітрина біля входу"]])}
        onMoveSensor={vi.fn(async () => {
          throw new Error("недостатньо прав");
        })}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Додати датчики" }));
    fireEvent.click(screen.getByRole("button", { name: "Перенести на цю вітрину" }));
    fireEvent.click(screen.getByRole("button", { name: "Перенести" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Не вдалося прибрати датчик з вітрини «Вітрина біля входу»: недостатньо прав. На цій вітрині нічого не змінено.",
    );
    expect(repo.replaceSensorConfiguration).not.toHaveBeenCalled();
  });

  it("keeps a released sensor addable here when the second move step fails (#2022 review)", async () => {
    const repo = repository();
    vi.mocked(repo.replaceSensorConfiguration).mockRejectedValueOnce(new Error("мережа недоступна"));
    const onSaved = vi.fn();
    render(
      <CabinetSensorsPanel
        equipment={equipment}
        bindings={[binding]}
        channels={[channel("106-06", { isBound: true, boundEquipmentId: "cab-2", boundSlotKey: "front-04" })]}
        bindingsReady
        canManage
        repository={repo}
        onEquipmentChange={() => {}}
        onBindingsChange={() => {}}
        onSaved={onSaved}
        equipmentNames={new Map([["cab-2", "Вітрина біля входу"]])}
        onMoveSensor={vi.fn(async () => undefined)}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Додати датчики" }));
    fireEvent.click(screen.getByRole("button", { name: "Перенести на цю вітрину" }));
    fireEvent.click(screen.getByRole("button", { name: "Перенести" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Датчик прибрано з вітрини «Вітрина біля входу», але не додано сюди: мережа недоступна.",
    );
    expect(onSaved).toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Перенести на цю вітрину" })).not.toBeInTheDocument();
    expect(screen.queryByText(/Уже використовується/)).not.toBeInTheDocument();
    const checkbox = screen.getByRole("checkbox", { name: /106-06/ });
    expect(checkbox).not.toBeDisabled();
  });

  it("does not detach a sensor from another cabinet when this cabinet is full (#2021 review)", () => {
    const onMoveSensor = vi.fn(async () => undefined);
    const full = Array.from({ length: 48 }, (_, index) => ({
      ...binding,
      id: `b-${index}`,
      channelId: `200-${index}`,
      slotKey: `front-${String(index + 1).padStart(2, "0")}`,
      label: `Датчик ${index + 1}`,
    }));
    render(
      <CabinetSensorsPanel
        equipment={equipment}
        bindings={full}
        channels={[channel("106-06", { isBound: true, boundEquipmentId: "cab-2", boundSlotKey: "front-04" })]}
        bindingsReady
        canManage
        repository={repository()}
        onEquipmentChange={() => {}}
        onBindingsChange={() => {}}
        onSaved={() => {}}
        equipmentNames={new Map([["cab-2", "Вітрина біля входу"]])}
        onMoveSensor={onMoveSensor}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Додати датчики" }));
    fireEvent.click(screen.getByRole("button", { name: "Перенести на цю вітрину" }));
    fireEvent.click(screen.getByRole("button", { name: "Перенести" }));
    expect(screen.getByRole("alert")).toHaveTextContent("На цій вітрині немає вільних позицій");
    expect(onMoveSensor).not.toHaveBeenCalled();
  });

  it("opens the passport from the no-location notice in one click (#2043)", () => {
    const onOpenPassport = vi.fn();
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
        onOpenPassport={onOpenPassport}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Відкрити паспорт" }));
    expect(onOpenPassport).toHaveBeenCalledOnce();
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
