import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type {
  RefrigerationControllerBinding,
  RefrigerationControllerBindingRepository,
} from "@/features/refrigeration/controller-binding-repository";
import type { TelemetryAdapter, TelemetrySample } from "@/lib/telemetry/types";

import { ControllerBindingPicker } from "./controller-binding-picker";

function sample(equipment_id: string): TelemetrySample {
  return {
    event_id: equipment_id,
    node_id: "edge-01",
    equipment_id,
    channel_id: "1-control-state",
    metric: "refrigeration.control_state",
    unit: "state",
    value: 1,
    quality: "valid",
    source: "embraco-sync",
    captured_at: "2026-12-01T08:00:00Z",
  } as TelemetrySample;
}

const bound: RefrigerationControllerBinding = {
  id: "binding-1",
  equipmentId: "cab",
  nodeId: "edge-01",
  controllerFamily: "embraco",
  controllerEquipmentId: "EMBRACO-1",
  unitId: 1,
  profileVersion: "embraco-sync-fc03-v1.00.04",
  boundAt: "2026-12-01T09:00:00Z",
  verifiedFromTelemetry: true,
};

function setup(bind: RefrigerationControllerBindingRepository["bind"]) {
  const repository: RefrigerationControllerBindingRepository = {
    get: async (id) =>
      id === "other"
        ? { ...bound, id: "binding-2", equipmentId: "other", controllerEquipmentId: "EMBRACO-2", unitId: 2 }
        : null,
    listSummaries: async () => [
      {
        equipmentId: "other",
        controllerFamily: "embraco",
        controllerEquipmentId: "EMBRACO-2",
        unitId: 2,
        profileVersion: "embraco-sync-fc03-v1.00.04",
        controlState: 1,
        compressorSpeedRpm: null,
        lastSeenAt: null,
      },
    ],
    bind,
  };
  const telemetry = {
    latest: async () => ({
      items: [sample("EMBRACO-1"), sample("EMBRACO-2")],
      count: 2,
      limit: 200,
      offset: 0,
      next_offset: null,
    }),
  } as unknown as TelemetryAdapter;
  const onBound = vi.fn();
  render(
    <ControllerBindingPicker
      equipmentId="cab"
      cabinetNodeId="edge-01"
      repository={repository}
      telemetry={telemetry}
      equipmentNames={new Map([["other", "Вітрина 2"]])}
      onBound={onBound}
    />,
  );
  return onBound;
}

describe("ControllerBindingPicker (#1950)", () => {
  it("binds a connected controller in two clicks and offers taken ones as taken", async () => {
    const bind = vi.fn(async () => bound);
    const onBound = setup(bind);
    fireEvent.click(screen.getByRole("button", { name: /Прив’язати підключений контролер/ }));
    expect(await screen.findByText("Контролер Embraco · адреса 1")).toBeInTheDocument();
    expect(screen.getByText("Уже прив’язаний до «Вітрина 2»")).toBeInTheDocument();
    const buttons = screen.getAllByRole("button", { name: "Прив’язати" });
    expect(buttons[1]).toBeDisabled();
    fireEvent.click(buttons[0]);
    await waitFor(() => expect(onBound).toHaveBeenCalledWith(bound));
    expect(bind).toHaveBeenCalledWith("cab", {
      nodeId: "edge-01",
      controllerEquipmentId: "EMBRACO-1",
      unitId: 1,
      profileVersion: "embraco-sync-fc03-v1.00.04",
    });
  });

  it("names the node only when it tells two candidates apart (#2031 review)", async () => {
    const repository: RefrigerationControllerBindingRepository = {
      get: async () => null,
      listSummaries: async () => [],
      bind: vi.fn(async () => bound),
    };
    const telemetry = {
      latest: async () => ({
        items: [sample("EMBRACO-1"), { ...sample("EMBRACO-1"), event_id: "second", node_id: "edge-02" }],
        count: 2,
        limit: 200,
        offset: 0,
        next_offset: null,
      }),
    } as unknown as TelemetryAdapter;
    render(
      <ControllerBindingPicker
        equipmentId="cab"
        cabinetNodeId={null}
        repository={repository}
        telemetry={telemetry}
        onBound={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /Прив’язати підключений контролер/ }));
    expect(await screen.findByText(/адреса 1 · вузол edge-01/)).toBeInTheDocument();
    expect(screen.getByText(/адреса 1 · вузол edge-02/)).toBeInTheDocument();
  });

  it("shows why the server refused the binding", async () => {
    const onBound = setup(async () => {
      throw new Error("Контролер не надсилає даних на цьому вузлі. Перевірте підключення.");
    });
    fireEvent.click(screen.getByRole("button", { name: /Прив’язати підключений контролер/ }));
    fireEvent.click((await screen.findAllByRole("button", { name: "Прив’язати" }))[0]);
    expect(await screen.findByRole("alert")).toHaveTextContent("не надсилає даних");
    expect(onBound).not.toHaveBeenCalled();
  });

  it("is hidden when the server cannot bind controllers", () => {
    render(
      <ControllerBindingPicker
        equipmentId="cab"
        repository={{ get: async () => null, listSummaries: async () => [] }}
        telemetry={null}
        onBound={vi.fn()}
      />,
    );
    expect(screen.queryByRole("button")).toBeNull();
  });
});
