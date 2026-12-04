import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import {
  EnergyMeterLinksUnsupportedError,
  type CabinetEnergyMeter,
  type EnergyMeterBindingRepository,
} from "@/features/refrigeration/energy-meter-binding-repository";
import type { TelemetryAdapter, TelemetrySample } from "@/lib/telemetry/types";

import { CabinetEnergyMeters } from "./cabinet-energy-meters";

const METER = "SDM120M:commissioning-0ae914347f704234:1";

function sample(metric: string, value: number, equipment_id = METER): TelemetrySample {
  return {
    event_id: `${equipment_id}-${metric}`,
    node_id: "edge-01",
    equipment_id,
    channel_id: metric,
    metric,
    unit: metric.endsWith("energy.active") ? "kWh" : "W",
    value,
    quality: "valid",
    source: "sdm120",
    captured_at: new Date().toISOString(),
  } as TelemetrySample;
}

const linked: CabinetEnergyMeter = {
  id: "link-1",
  equipmentId: "cab",
  nodeId: "edge-01",
  meterEquipmentId: METER,
  label: "Лічильник вітрини",
  boundAt: "2026-12-01T13:00:00Z",
};

function telemetry(): TelemetryAdapter {
  return {
    latest: async (query?: { metric?: string }) => ({
      items: query?.metric
        ? [sample("electrical.power.active", 0, METER)]
        : [sample("electrical.power.active", 118.4), sample("electrical.energy.active", 56.307)],
      count: 2,
      limit: 50,
      offset: 0,
      next_offset: null,
    }),
  } as unknown as TelemetryAdapter;
}

describe("CabinetEnergyMeters (#1994)", () => {
  it("shows current power and energy of a linked meter and unlinks it", async () => {
    const repository: EnergyMeterBindingRepository = {
      list: async () => [linked],
      bind: vi.fn(),
      unbind: vi.fn(async () => undefined),
    };
    render(
      <CabinetEnergyMeters equipmentId="cab" repository={repository} telemetry={telemetry()} canManage />,
    );
    expect(await screen.findByText("✓ 118 Вт")).toBeInTheDocument();
    expect(screen.getByText(/56,31 кВт·год/)).toBeInTheDocument();
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    fireEvent.click(screen.getByRole("button", { name: "Відв’язати Лічильник вітрини" }));
    expect(confirm).toHaveBeenCalled();
    await waitFor(() => expect(repository.unbind).toHaveBeenCalledWith("cab", "link-1"));
    expect(await screen.findByText("До вітрини не прив’язано жодного лічильника.")).toBeInTheDocument();
  });

  it("shows no empty panel to a viewer who cannot link a meter (#2031)", async () => {
    const list = vi.fn(async () => []);
    const repository: EnergyMeterBindingRepository = { list, bind: vi.fn(), unbind: vi.fn() };
    render(
      <CabinetEnergyMeters
        equipmentId="cab"
        repository={repository}
        telemetry={telemetry()}
        canManage={false}
      />,
    );
    await waitFor(() => expect(list).toHaveBeenCalled());
    await waitFor(() =>
      expect(screen.queryByRole("region", { name: "Електролічильники вітрини" })).not.toBeInTheDocument(),
    );
    expect(screen.queryByText("До вітрини не прив’язано жодного лічильника.")).not.toBeInTheDocument();
  });

  it("links a meter that reports", async () => {
    const repository: EnergyMeterBindingRepository = {
      list: async () => [],
      bind: vi.fn(async () => linked),
      unbind: vi.fn(),
    };
    render(
      <CabinetEnergyMeters
        equipmentId="cab"
        cabinetNodeId="edge-01"
        repository={repository}
        telemetry={telemetry()}
        canManage
      />,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Прив’язати лічильник" }));
    fireEvent.click(await screen.findByRole("button", { name: "Прив’язати" }));
    await waitFor(() =>
      expect(repository.bind).toHaveBeenCalledWith("cab", {
        nodeId: "edge-01",
        meterEquipmentId: METER,
        label: "SDM120M · адреса 1 (0ae9)",
      }),
    );
  });

  it("stays hidden on a server without meter links", async () => {
    const list = vi.fn(async () => {
      throw new EnergyMeterLinksUnsupportedError();
    });
    const { container } = render(
      <CabinetEnergyMeters
        equipmentId="cab"
        repository={{ list, bind: vi.fn(), unbind: vi.fn() }}
        telemetry={telemetry()}
        canManage
      />,
    );
    await waitFor(() => expect(list).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
  });
});
