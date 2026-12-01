import { render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { liveChannelKey } from "@/features/live/live-telemetry";
import type { SensorBinding } from "@/features/refrigeration/equipment-lifecycle-repository";
import type { TelemetrySample } from "@/lib/telemetry/types";

import { CabinetSensorCharts } from "./cabinet-sensor-charts";

const sample = {
  event_id: "e1",
  node_id: "edge-01",
  equipment_id: "K106",
  channel_id: "106-03",
  metric: "temperature.probe",
  unit: "degC",
  value: 4,
  quality: "valid",
  captured_at: "2026-12-01T08:00:00Z",
} as TelemetrySample;

const mock = vi.hoisted(() => ({ setSelectedKeys: vi.fn() }));
vi.mock("@/hooks/use-live-telemetry", () => ({
  useLiveTelemetry: () => ({ samples: [sample], selectedKeys: [], setSelectedKeys: mock.setSelectedKeys }),
}));
vi.mock("@/components/live/live-telemetry-explorer", () => ({
  LiveTelemetryExplorer: () => <div data-testid="live-explorer" />,
}));

const binding: SensorBinding = {
  id: "b-1",
  equipmentId: "cab-1",
  nodeId: "edge-01",
  channelId: "106-03",
  slotKey: "front-01",
  label: "Верхня полиця",
  side: "front",
  shelf: 1,
  position: 1,
  version: 1,
  boundBy: "operator",
  boundAt: "2026-12-01T08:00:00Z",
  unboundBy: null,
  unboundAt: null,
};

describe("CabinetSensorCharts (#1955)", () => {
  it("preselects the cabinet sensors in the shared chart system", async () => {
    render(<CabinetSensorCharts bindings={[binding]} />);
    expect(screen.getByTestId("live-explorer")).toBeInTheDocument();
    await waitFor(() => expect(mock.setSelectedKeys).toHaveBeenCalledWith([liveChannelKey(sample)]));
  });

  it("explains where to add sensors when the cabinet has none", () => {
    render(<CabinetSensorCharts bindings={[]} />);
    expect(screen.getByText(/Додайте датчики на вкладці «Огляд»/)).toBeInTheDocument();
    expect(screen.queryByTestId("live-explorer")).not.toBeInTheDocument();
  });
});
