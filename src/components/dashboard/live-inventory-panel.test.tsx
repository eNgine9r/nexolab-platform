import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { LiveInventoryPanel } from "./live-inventory-panel";

vi.mock("@/hooks/use-display-time-zone", () => ({
  useDisplayTimeZone: () => "Europe/Kyiv",
}));

vi.mock("@/lib/telemetry/dashboard-inventory", () => ({
  CHANNEL_STATUS_ISSUE_ORDER: ["out_of_limits", "communication_error", "sensor_error", "unknown"],
  deriveTelemetryInventory: () => ({
    nodes: [
      {
        nodeId: "edge-01",
        state: "warning",
        equipmentCount: 2,
        channelCount: 8,
        validCount: 6,
        issueCount: 2,
        statusCounts: { active: 6, out_of_limits: 1, sensor_error: 0, communication_error: 1, unknown: 0 },
        lastCapturedAt: "2026-11-06T12:00:00Z",
      },
    ],
    equipment: [
      {
        nodeId: "edge-01",
        equipmentId: "dixell-01",
        channelCount: 6,
        validCount: 4,
        issueCount: 2,
        statusCounts: { active: 4, out_of_limits: 1, sensor_error: 0, communication_error: 1, unknown: 0 },
        lastCapturedAt: "2026-11-06T12:00:00Z",
      },
    ],
  }),
}));

describe("LiveInventoryPanel", () => {
  it("shows clear Ukrainian node, equipment and quality labels without dropping counts", () => {
    render(<LiveInventoryPanel samples={[]} status="live" />);

    expect(screen.getByText("edge-01")).toBeVisible();
    expect(screen.getByText("Потребує уваги")).toBeVisible();
    expect(screen.getByText(/2 приладів · 8 каналів/)).toBeVisible();
    // #1845: counts state their denominator (all latest values, including inactive channels).
    expect(screen.getByText(/6 з 8 останніх значень коректні/)).toBeVisible();
    expect(screen.getByText(/2 з помилкою якості або тривогою/)).toBeVisible();
    // #1853: distinct categories, the alarm first and never hidden
    expect(screen.getAllByText("1 поза межами (тривога) · 1 немає зв'язку")).toHaveLength(2);
    expect(screen.getByText(/зокрема неактуальні/)).toBeVisible();
    expect(screen.getByText("dixell-01")).toBeVisible();
    expect(screen.getByText(/6 каналів/)).toBeVisible();
    expect(screen.getByText("Прилади за останніми даними API")).toBeVisible();
  });

  it("#1852 names commissioned equipment and keeps the technical ID as detail", () => {
    render(
      <LiveInventoryPanel samples={[]} status="live" equipmentNames={{ "dixell-01": "XR75 камера 106" }} />,
    );

    const name = screen.getByText("XR75 камера 106");
    expect(name).toBeVisible();
    expect(name).toHaveAttribute("title", "Технічний ID обладнання: dixell-01");
    expect(screen.getByText(/dixell-01 · edge-01 · 6 каналів/)).toBeVisible();
  });
});
