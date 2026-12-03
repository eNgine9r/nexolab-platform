import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { liveChannelKey } from "@/features/live/live-telemetry";
import type { SensorBinding } from "@/features/refrigeration/equipment-lifecycle-repository";
import type { TelemetrySample } from "@/lib/telemetry/types";

import { CabinetComparisonScreen } from "./cabinet-comparison-screen";

function sample(channel_id: string): TelemetrySample {
  return {
    event_id: channel_id,
    node_id: "edge-01",
    equipment_id: "K101",
    channel_id,
    metric: "temperature.probe",
    unit: "degC",
    value: 4,
    quality: "valid",
    captured_at: "2026-12-01T08:00:00Z",
  } as TelemetrySample;
}

function binding(equipmentId: string, channelId: string, label: string): SensorBinding {
  return {
    id: `${equipmentId}-${channelId}`,
    equipmentId,
    nodeId: "edge-01",
    channelId,
    slotKey: "front-01",
    label,
    side: "front",
    shelf: 1,
    position: 1,
    version: 1,
    boundBy: "operator",
    boundAt: "2026-11-01T00:00:00Z",
    unboundBy: null,
    unboundAt: null,
  };
}

const compressor = {
  ...sample("2-compressor-speed"),
  equipment_id: "EMBRACO-2",
  metric: "compressor.speed",
  unit: "rpm",
  value: 3000,
} as TelemetrySample;
const temperatureSamples = [sample("101-04"), sample("102-01")];
const samples = [...temperatureSamples, compressor];
const mock = vi.hoisted(() => ({
  query: "cabinet=a&cabinet=b",
  replace: vi.fn(),
  setSelectedKeys: vi.fn(),
  explorerNames: undefined as Record<string, string> | undefined,
}));

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(mock.query),
  usePathname: () => "/refrigeration/compare",
  useRouter: () => ({ replace: mock.replace }),
}));
vi.mock("@/hooks/use-live-telemetry", () => ({
  useLiveTelemetry: () => ({
    samples,
    historySamples: [],
    selectedKeys: [],
    setSelectedKeys: mock.setSelectedKeys,
  }),
}));
vi.mock("@/components/live/live-telemetry-explorer", () => ({
  LiveTelemetryExplorer: ({ seriesDisplayNames }: { seriesDisplayNames?: Record<string, string> }) => {
    mock.explorerNames = seriesDisplayNames;
    return <div data-testid="live-explorer" />;
  },
  baseHistoryRange: () => "1h",
  canonicalRangeFromParams: () => "1h",
}));
vi.mock("@/components/dashboard/sidebar", () => ({ Sidebar: () => null }));
vi.mock("./refrigeration-security-boundary", () => ({
  useRefrigerationAccount: () => null,
  RefrigerationAccountTopbar: ({ title }: { title: string }) => <header>{title}</header>,
}));
vi.mock("@/features/refrigeration/equipment-repository-runtime", () => {
  const runtime = {
    mode: "live",
    error: null,
    equipmentRepository: {
      list: async () => [
        { id: "a", name: "Вітрина 1", lifecycleStatus: "active" },
        { id: "b", name: "Вітрина 2", lifecycleStatus: "active" },
        { id: "c", name: "Списана", lifecycleStatus: "retired" },
      ],
    },
    structuralSnapshotRepository: null,
    lifecycleRepository: {
      listBindings: async (id: string) =>
        id === "a" ? [binding("a", "101-04", "Верх")] : [binding("b", "102-01", "Середина")],
    },
    // #2036: cabinet b has an Embraco controller; no energy-meter links on this server
    controllerBindingRepository: {
      get: async (id: string) =>
        id === "b"
          ? {
              id: "cb",
              equipmentId: "b",
              nodeId: "edge-01",
              controllerFamily: "embraco",
              controllerEquipmentId: "EMBRACO-2",
              unitId: 2,
              profileVersion: "embraco-sync-fc03-v1.00.04",
              boundAt: "2026-11-15T00:00:00Z",
              verifiedFromTelemetry: true,
            }
          : null,
      listSummaries: async () => [],
    },
    energyMeterBindingRepository: null,
  };
  return { createRefrigerationEquipmentRuntime: () => runtime };
});

describe("CabinetComparisonScreen (#1982)", () => {
  it("shows the temperature sensors of the chosen cabinets on one chart, named by cabinet", async () => {
    render(<CabinetComparisonScreen />);
    await waitFor(() =>
      expect(mock.setSelectedKeys).toHaveBeenLastCalledWith(temperatureSamples.map(liveChannelKey).sort()),
    );
    expect(screen.getByTestId("live-explorer")).toBeInTheDocument();
    expect(mock.explorerNames).toEqual({
      "edge-01/101-04": "Вітрина 1 · Верх",
      "edge-01/102-01": "Вітрина 2 · Середина",
    });
    // retired cabinets are not offered
    expect(screen.queryByRole("button", { name: /Списана/ })).toBeNull();
    expect(screen.getByRole("button", { name: /Вітрина 1/ })).toHaveAttribute("aria-pressed", "true");
  });

  it("keeps the selection in the URL when a cabinet is removed", async () => {
    render(<CabinetComparisonScreen />);
    fireEvent.click(await screen.findByRole("button", { name: /Вітрина 1/ }));
    expect(mock.replace).toHaveBeenCalledWith("/refrigeration/compare?cabinet=b", { scroll: false });
  });

  it("compares the compressors of the chosen cabinets on the same chart (#2036)", async () => {
    render(<CabinetComparisonScreen />);
    const button = await screen.findByRole("button", { name: "Компресор" });
    expect(screen.getByRole("button", { name: "Температура" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.queryByRole("button", { name: "Потужність" })).not.toBeInTheDocument();
    fireEvent.click(button);
    await waitFor(() => expect(mock.setSelectedKeys).toHaveBeenLastCalledWith([liveChannelKey(compressor)]));
    expect(mock.explorerNames?.["edge-01/2-compressor-speed"]).toBe("Вітрина 2 · Компресор");
    expect(button).toHaveAttribute("aria-pressed", "true");
  });

  it("offers the CSV export of the compared series (#2038)", async () => {
    render(<CabinetComparisonScreen />);
    expect(await screen.findByRole("button", { name: "Експорт CSV" })).toBeDisabled(); // nothing selected yet
  });
});
