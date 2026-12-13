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

const mock = vi.hoisted(() => ({
  setSelectedKeys: vi.fn(),
  initialRange: undefined as string | undefined,
  initialSelectedKeys: undefined as string[] | undefined,
  query: "range=7d&returnTo=%2Fequipment-layouts",
}));
vi.mock("@/hooks/use-live-telemetry", () => ({
  useLiveTelemetry: (options: { initialRange?: string; initialSelectedKeys?: string[] }) => {
    mock.initialRange = options.initialRange;
    mock.initialSelectedKeys = options.initialSelectedKeys;
    return { samples: [sample], historySamples: [], selectedKeys: [], setSelectedKeys: mock.setSelectedKeys };
  },
}));
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(mock.query),
}));
vi.mock("@/components/live/live-telemetry-explorer", () => ({
  LiveTelemetryExplorer: ({
    preserveSearchParams,
    selectableKeys,
  }: {
    preserveSearchParams?: readonly string[];
    selectableKeys?: readonly string[];
  }) => (
    <div
      data-testid="live-explorer"
      data-preserve={preserveSearchParams?.join(",")}
      data-selectable={selectableKeys?.join(",")}
    />
  ),
  baseHistoryRange: (range: string) => (range === "7d" ? "7d" : "1h"),
  canonicalRangeFromParams: (params: URLSearchParams) => params.get("range") ?? "live",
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
    // the restored explorer range drives the loaded history; the cabinet navigation stays in the URL
    expect(mock.initialRange).toBe("7d");
    expect(screen.getByTestId("live-explorer")).toHaveAttribute("data-preserve", "returnTo,tab,mode");
    // #2025 review: every cabinet sensor stays selectable on the embedded chart (beyond the 24-line limit)
    expect(screen.getByTestId("live-explorer")).toHaveAttribute("data-selectable", liveChannelKey(sample));
  });

  it("keeps an explicit selection from the URL instead of the cabinet default", async () => {
    mock.setSelectedKeys.mockClear();
    mock.query = "compare=edge-01%7CK106%7C106-09%7Ctemperature.probe%7CdegC";
    render(<CabinetSensorCharts bindings={[binding]} />);
    expect(mock.initialSelectedKeys).toEqual(["edge-01|K106|106-09|temperature.probe|degC"]);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(mock.setSelectedKeys).not.toHaveBeenCalled();
    mock.query = "range=7d&returnTo=%2Fequipment-layouts";
  });

  it("offers a CSV export of the selected cabinet series (#1965)", () => {
    render(<CabinetSensorCharts bindings={[binding]} cabinetName="Вітрина 1" />);
    // nothing selected yet in the mocked model, so the export waits for a selection
    expect(screen.getByRole("button", { name: "Експорт CSV" })).toBeDisabled();
  });

  it("explains where to add sensors when the cabinet has none", () => {
    render(<CabinetSensorCharts bindings={[]} />);
    expect(screen.getByText(/Додайте датчики на вкладці «Огляд»/)).toBeInTheDocument();
    expect(screen.queryByTestId("live-explorer")).not.toBeInTheDocument();
  });

  it("links to the comparison of several cabinets with this cabinet preselected (#1982)", () => {
    render(<CabinetSensorCharts bindings={[binding]} equipmentId="cab 1" />);
    expect(screen.getByRole("link", { name: "Порівняти з іншими вітринами" })).toHaveAttribute(
      "href",
      "/refrigeration/compare?cabinet=cab%201",
    );
    // #2288: the assistant entry point exists only when the build turns the assistant on
    expect(screen.queryByRole("link", { name: "Запитати AI про цю вітрину" })).not.toBeInTheDocument();
  });

  it("opens the read-only assistant with this cabinet selected when it is on (#2284, #2288)", () => {
    vi.stubEnv("NEXT_PUBLIC_NEXOLAB_ASSISTANT", "on");
    try {
      render(<CabinetSensorCharts bindings={[binding]} equipmentId="cab 1" />);
      expect(screen.getByRole("link", { name: "Запитати AI про цю вітрину" })).toHaveAttribute(
        "href",
        "/assistant?equipment=cab%201",
      );
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
