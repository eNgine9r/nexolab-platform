import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { overviewSensorGroups } from "@/features/dashboard/overview-sensor-rows";
import type { TelemetrySample } from "@/lib/telemetry/types";

import { OverviewSensorList, OverviewSensorSummary } from "./overview-sensor-list";

const NOW = Date.parse("2026-12-04T14:41:00Z");

function sample(
  channelId: string,
  value: number | null,
  overrides: Partial<TelemetrySample> = {},
): TelemetrySample {
  return {
    event_id: `event-${channelId}`,
    node_id: "edge-01",
    captured_at: "2026-12-04T14:40:55Z",
    metric: "temperature.probe",
    value,
    unit: "degC",
    quality: value === null ? "sensor_error" : "valid",
    source: "test",
    equipment_id: `K${channelId.split("-")[0]}`,
    channel_id: channelId,
    alarm: null,
    raw_value: null,
    raw_status: null,
    ...overrides,
  } as TelemetrySample;
}

describe("#2113 Overview sensor list", () => {
  it("summarises current, failed, stale and alarmed sensors in words", () => {
    const groups = overviewSensorGroups(
      [
        sample("106-01", 3.8),
        sample("106-02", 0, { captured_at: "2026-12-04T14:20:00Z" }),
        sample("106-03", null),
        sample("107-01", 9.4, { alarm: "high" }),
      ],
      NOW,
    );
    render(<OverviewSensorSummary groups={groups} />);
    expect(screen.getByTestId("overview-sensor-summary")).toHaveTextContent(
      "4 датчиків · 2 актуальних · 1 без достовірного виміру · 1 застарілих · 1 поза межею",
    );
  });

  it("names the alarm next to its sign and keeps a zero reading as zero", () => {
    const groups = overviewSensorGroups([sample("106-01", 0), sample("107-01", 9.4, { alarm: "high" })], NOW);
    render(<OverviewSensorList groups={groups} now={NOW} timeZone="UTC" />);
    const rows = screen.getAllByTestId("overview-sensor-row");
    expect(rows[0]).toHaveTextContent("9,4 °C");
    expect(rows[0]).toHaveTextContent("Вище межі");
    expect(rows[1]).toHaveTextContent("0,0 °C");
    expect(rows[1]).toHaveTextContent("Актуально");
    expect(rows[1]).toHaveTextContent("вимір о 14:40");
  });

  it("finds a sensor by the cabinet or sensor name when the list is long", () => {
    const channels = [
      "101-01",
      "101-02",
      "101-03",
      "101-04",
      "101-05",
      "101-06",
      "102-01",
      "102-02",
      "102-03",
    ];
    const groups = overviewSensorGroups(
      [...channels.map((channelId, index) => sample(channelId, index)), sample("126-04", 4.5)],
      NOW,
      { cabinets: { "edge-01/126-04": { id: "cab-a", name: "Вітрина А" } } },
    );
    render(<OverviewSensorList groups={groups} now={NOW} timeZone="UTC" />);
    // ten sensors: eight rows until the operator asks for all of them
    expect(screen.getAllByTestId("overview-sensor-row")).toHaveLength(8);
    const search = screen.getByRole("searchbox", { name: "Знайти вітрину або датчик" });
    fireEvent.change(search, { target: { value: "вітрина а" } });
    expect(screen.getAllByTestId("overview-sensor-row")).toHaveLength(1);
    expect(screen.getByText("Знайдено: 1")).toBeInTheDocument();
    fireEvent.change(search, { target: { value: "немає такого" } });
    expect(screen.getByText("За запитом «немає такого» нічого не знайдено.")).toBeInTheDocument();
    fireEvent.change(search, { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: /Показати всі датчики · ще 2/ }));
    expect(screen.getAllByTestId("overview-sensor-row")).toHaveLength(10);
  });

  it("keeps the search available while a query is active, even after the list becomes short (#2114 review)", () => {
    const channels = [
      "101-01",
      "101-02",
      "101-03",
      "101-04",
      "101-05",
      "101-06",
      "102-01",
      "102-02",
      "102-03",
    ];
    const long = overviewSensorGroups(
      channels.map((channelId, index) => sample(channelId, index)),
      NOW,
    );
    const short = overviewSensorGroups([sample("101-01", 1), sample("102-01", 2)], NOW);
    const { rerender } = render(<OverviewSensorList groups={long} now={NOW} timeZone="UTC" />);
    fireEvent.change(screen.getByRole("searchbox", { name: "Знайти вітрину або датчик" }), {
      target: { value: "немає такого" },
    });
    rerender(<OverviewSensorList groups={short} now={NOW} timeZone="UTC" />);
    // the filter still hides the rows, and the operator can clear it
    expect(screen.queryAllByTestId("overview-sensor-row")).toHaveLength(0);
    const search = screen.getByRole("searchbox", { name: "Знайти вітрину або датчик" });
    fireEvent.change(search, { target: { value: "" } });
    expect(screen.getAllByTestId("overview-sensor-row")).toHaveLength(2);
  });
});
