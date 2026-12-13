import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { overviewSensorGroups } from "@/features/dashboard/overview-sensor-rows";
import type { TelemetrySample } from "@/lib/telemetry/types";

import { OverviewDeviations, OverviewSensorList, OverviewSensorSummary } from "./overview-sensor-list";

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
      "Датчиків: 4 · актуальних: 2 · без достовірного виміру: 1 · застарілих: 1 · поза межею: 1",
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

  it("names each deviation with its cabinet, reason and last valid reading, and links to the history", () => {
    const groups = overviewSensorGroups(
      [sample("106-01", 3.8), sample("106-02", null), sample("107-01", 9.4, { alarm: "high" })],
      NOW,
      {
        cabinets: { "edge-01/106-02": { id: "cab-a", name: "Вітрина А" } },
        sources: { userNames: { "edge-01/106-02": "Повітря на виході" } },
        lastValidFor: (key) => (key.includes("106-02") ? { value: 3.8, atMs: NOW - 9 * 60_000 } : null),
      },
    );
    render(<OverviewDeviations groups={groups} now={NOW} timeZone="UTC" />);
    const items = screen.getAllByTestId("overview-deviation");
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveTextContent("Вітрина А · Повітря на виході");
    expect(items[0]).toHaveTextContent("Помилка датчика");
    expect(items[0]).toHaveTextContent("останній достовірний вимір 3,8 °C о 14:32");
    expect(items[0].getAttribute("href")).toContain("/refrigeration/cab-a?tab=graphs&range=24h");
    // a reading outside its limit keeps its value next to the reason
    expect(items[1]).toHaveTextContent("Вище межі · 9,4 °C");
  });

  it("#2186 keeps a placed sensor without a measurement: no number, the reason in words, in the attention list", () => {
    const reply = [
      sample("106-01", 3.8),
      // the last measurement of this sensor is older than a day
      sample("106-03", 5.1, { captured_at: "2026-12-02T09:00:00Z" }),
    ];
    const groups = overviewSensorGroups(reply, NOW, {
      cabinets: {
        "edge-01/106-01": { id: "cab-a", name: "Вітрина А" },
        "edge-01/106-02": { id: "cab-a", name: "Вітрина А" },
        "edge-01/106-03": { id: "cab-a", name: "Вітрина А" },
      },
      sources: { userNames: { "edge-01/106-02": "Випарник", "edge-01/106-03": "Нижня полиця" } },
      placed: { known: reply },
    });
    render(
      <>
        <OverviewSensorSummary groups={groups} />
        <OverviewSensorList groups={groups} now={NOW} timeZone="Europe/Kyiv" />
        <OverviewDeviations groups={groups} now={NOW} timeZone="Europe/Kyiv" />
      </>,
    );

    expect(screen.getByTestId("overview-sensor-summary")).toHaveTextContent(
      "Датчиків: 3 · актуальних: 1 · без достовірного виміру: 2",
    );
    const rows = screen.getAllByTestId("overview-sensor-row");
    const never = rows.find((row) => row.getAttribute("data-series-key") === "placed:edge-01/106-02");
    // a sensor that measured before keeps the key of its series
    const longAgo = rows.find((row) => row.textContent?.includes("Нижня полиця"));
    expect(longAgo?.getAttribute("data-series-key")).not.toContain("placed:");
    expect(longAgo).toHaveAttribute("data-state", "no_data");
    expect(never).toHaveAttribute("data-state", "no_data");
    expect(never).toHaveTextContent("Випарник");
    expect(never).toHaveTextContent("—");
    expect(never).toHaveTextContent("Немає вимірів · від датчика ще не було жодного виміру");
    expect(never).not.toHaveTextContent(/\d °C/);
    expect(longAgo).toHaveTextContent("Немає вимірів · останній достовірний вимір 5,1 °C о 02.12");
    // both are named in «Потребує уваги» with their cabinet
    const deviations = screen.getAllByTestId("overview-deviation");
    expect(deviations).toHaveLength(2);
    const neverCard = deviations.find(
      (item) => item.getAttribute("data-series-key") === "placed:edge-01/106-02",
    );
    expect(neverCard).toHaveTextContent("Вітрина А · Випарник");
    // nothing to preselect for a sensor without a series: the cabinet's charts for 24 hours
    expect(neverCard).toHaveAttribute("href", "/refrigeration/cab-a?tab=graphs&range=24h&returnTo=%2F");
    const longAgoCard = deviations.find((item) => item !== neverCard);
    expect(longAgoCard).toHaveTextContent("Вітрина А · Нижня полиця");
    expect(longAgoCard?.getAttribute("href")).toContain("compare=");
  });

  it("shows nothing when every sensor is fine", () => {
    const groups = overviewSensorGroups([sample("106-01", 3.8)], NOW);
    const { container } = render(<OverviewDeviations groups={groups} now={NOW} timeZone="UTC" />);
    expect(container).toBeEmptyDOMElement();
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

  it("#2224 shows the module's number of deviation cards and reaches the rest without the sensor list", () => {
    const groups = overviewSensorGroups(
      ["101-01", "101-02", "101-03", "101-04", "101-05"].map((channelId) => sample(channelId, null)),
      NOW,
    );
    const { rerender } = render(<OverviewDeviations groups={groups} now={NOW} timeZone="UTC" limit={2} />);
    expect(screen.getAllByTestId("overview-deviation")).toHaveLength(2);
    const toggle = screen.getByRole("button", { name: /Показати всі відхилення · ще 3/ });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(toggle);
    expect(screen.getAllByTestId("overview-deviation")).toHaveLength(5);
    expect(screen.getByRole("button", { name: "Згорнути відхилення" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    fireEvent.click(screen.getByRole("button", { name: "Згорнути відхилення" }));
    expect(screen.getAllByTestId("overview-deviation")).toHaveLength(2);
    // a larger limit of the module shows everything and needs no button
    rerender(<OverviewDeviations groups={groups} now={NOW} timeZone="UTC" limit={8} />);
    expect(screen.getAllByTestId("overview-deviation")).toHaveLength(5);
    expect(screen.queryByTestId("overview-deviations-toggle")).toBeNull();
  });

  it("#2239: names a cabinet declared «Поза роботою» next to its rows and drops only its high/low flag", () => {
    const until = "2026-12-04T16:30:00Z";
    const groups = overviewSensorGroups(
      [
        sample("106-01", 12.4, { alarm: "high" }),
        sample("106-02", null, { quality: "communication_error" }),
        sample("107-01", 9.4, { alarm: "high" }),
      ],
      NOW,
      {
        cabinets: {
          "edge-01/106-01": { id: "cab-a", name: "Вітрина А", outOfServiceUntil: until },
          "edge-01/106-02": { id: "cab-a", name: "Вітрина А", outOfServiceUntil: until },
          "edge-01/107-01": { id: "cab-b", name: "Вітрина Б" },
        },
      },
    );
    render(
      <>
        <OverviewSensorList groups={groups} now={NOW} timeZone="UTC" />
        <OverviewDeviations groups={groups} now={NOW} timeZone="UTC" />
        <OverviewSensorSummary groups={groups} />
      </>,
    );

    // the declared state stands with the cabinet, in words
    const notes = screen.getAllByTestId("overview-group-out-of-service");
    expect(notes).toHaveLength(1);
    expect(notes[0]).toHaveTextContent("поза роботою до 16:30");
    expect(notes[0]).toHaveTextContent("Сигнали «Вище межі» й «Нижче межі» цієї вітрини призупинено");
    const section = notes[0].closest('[data-testid="overview-sensor-group"]');
    expect(section).toHaveAttribute("aria-label", "Вітрина А");

    // the reading stays, without the flag; the lost connection stays a deviation; the other cabinet is untouched
    const rows = screen.getAllByTestId("overview-sensor-row");
    const hot = rows.find((row) => row.getAttribute("data-series-key")?.includes("106-01"));
    expect(hot).toHaveTextContent("12,4");
    expect(hot).not.toHaveTextContent("Вище межі");
    const deviations = screen.getAllByTestId("overview-deviation").map((item) => item.textContent ?? "");
    expect(deviations).toHaveLength(2);
    expect(deviations.some((text) => text.includes("Вітрина А") && text.includes("Немає зв’язку"))).toBe(
      true,
    );
    expect(deviations.some((text) => text.includes("Вітрина Б") && text.includes("Вище межі"))).toBe(true);
    expect(deviations.some((text) => text.includes("106-01"))).toBe(false);
    expect(screen.getByTestId("overview-sensor-summary")).toHaveTextContent("поза межею: 1");
  });
});
