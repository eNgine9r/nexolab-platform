import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { TelemetrySample } from "@/lib/telemetry/types";

import { TemperatureChart } from "./temperature-chart";

vi.mock("@/components/dashboard/overview-chart-panel", () => ({
  OverviewChartPanel: () => <div data-testid="overview-chart-panel" />,
}));

function sample(
  channelId: string,
  value: number | null,
  quality: TelemetrySample["quality"] = "valid",
): TelemetrySample {
  return {
    event_id: `event-${channelId}`,
    node_id: "edge-01",
    // #2017: the Overview lists equipment that still reports; live fixtures are a minute old
    captured_at: new Date(Date.now() - 60_000).toISOString(),
    metric: "temperature.probe",
    value,
    unit: "degC",
    quality,
    source: "dashboard-acceptance",
    equipment_id: `K${channelId.split("-")[0]}`,
    channel_id: channelId,
    alarm: null,
    raw_value: value === null ? null : Math.round(value * 10),
    raw_status: quality === "sensor_error" ? 0x1103 : 0x1100,
  };
}

describe("TemperatureChart live discovery", () => {
  it("shows an active channel as initializing before its first sample", () => {
    render(
      <TemperatureChart
        mode="live"
        status="connecting"
        samples={[]}
        targetDiagnostics={[
          {
            target_id: "xjp60d:126-04",
            channel_id: "126-04",
            state: "initializing",
            recovery_state: "initializing",
            last_attempt_at: null,
            last_success_at: null,
            last_error: null,
            consecutive_failures: 0,
            cooldown: false,
            cooldown_remaining_seconds: 0,
            next_due_in_seconds: 0.5,
            outcomes: {
              attempts: 0,
              successes: 0,
              communication_failures: 0,
            },
          },
        ]}
      />,
    );

    expect(screen.getByTitle("126-04")).toBeInTheDocument();
    expect(screen.getByText("Очікується перший вимір")).toBeInTheDocument();
    expect(screen.queryByText("Датчиків температури ще немає.")).not.toBeInTheDocument();
  });

  it("describes a hide-all Overview selection without implying acquisition stopped", () => {
    render(
      <TemperatureChart
        mode="live"
        status="live"
        samples={[]}
        historySamples={[]}
        historyStatus="ready"
        allMonitoredChannelsHidden
      />,
    );

    expect(screen.getByText("Усі температурні канали приховані на Огляді.")).toBeInTheDocument();
    expect(screen.getByText(/Безперервний збір даних продовжується/)).toBeInTheDocument();
    expect(screen.queryByText("Датчиків температури ще немає.")).not.toBeInTheDocument();
    expect(screen.queryByText("Немає валідної температурної історії.")).not.toBeInTheDocument();
  });

  it("names a tile with the operator's sensor name and keeps the channel id as its tooltip (#2031)", () => {
    const named = sample("126-01", 4.5);
    render(
      <TemperatureChart
        mode="live"
        status="live"
        samples={[named]}
        channelNames={{ [`${named.node_id}/126-01`]: "Верхня полиця" }}
      />,
    );
    const grid = screen.getByTestId("overview-live-value-grid");
    expect(within(grid).getByText("Верхня полиця")).toHaveAttribute("title", "126-01");
    expect(within(grid).queryByText("126-01")).not.toBeInTheDocument();
  });

  it("renders a proven sensor error instead of hiding the channel", () => {
    render(<TemperatureChart mode="live" status="live" samples={[sample("126-01", null, "sensor_error")]} />);

    expect(screen.getByTitle("126-01")).toBeInTheDocument();
    expect(
      within(screen.getByTestId("overview-live-value-grid")).getByText("Помилка датчика"),
    ).toBeInTheDocument();
  });

  it("renders current and persisted temperatures from replacement units 1 and 7", async () => {
    const samples = [
      { ...sample("rs485-sdm120:1-S01", 4.5), equipment_id: "XJP60D-S:rs485-sdm120:1" },
      { ...sample("rs485-sdm120:7-S02", 5.5), equipment_id: "XJP60D-S:rs485-sdm120:7" },
    ];
    await act(async () => {
      render(
        <TemperatureChart
          mode="live"
          status="live"
          samples={samples}
          historySamples={samples}
          historyStatus="ready"
          onHistoryRangeChange={vi.fn()}
          onHistoryRetry={vi.fn()}
        />,
      );
    });
    expect(screen.getByTitle("rs485-sdm120:1-S01")).toBeInTheDocument();
    expect(screen.getByTitle("rs485-sdm120:7-S02")).toBeInTheDocument();
    expect(screen.getByText("4,5 °C")).toBeInTheDocument();
    expect(screen.getByTestId("overview-chart-panel")).toBeVisible();
  });

  it("renders newly valid KK2 and KK1 channels without a source allowlist", () => {
    const samples = [
      sample("106-03", 4.5),
      sample("110-06", 5.5),
      sample("126-04", 6.5),
      sample("101-01", null, "sensor_error"),
    ];

    render(
      <TemperatureChart
        mode="live"
        status="live"
        samples={samples}
        historySamples={samples}
        historyStatus="ready"
        onHistoryRangeChange={vi.fn()}
        onHistoryRetry={vi.fn()}
      />,
    );

    expect(screen.getByTitle("106-03")).toBeInTheDocument();
    expect(screen.getByTitle("110-06")).toBeInTheDocument();
    expect(screen.getByTitle("126-04")).toBeInTheDocument();
    expect(screen.getByText("4,5 °C")).toBeInTheDocument();
    expect(screen.getByText("6,5 °C")).toBeInTheDocument();
    expect(screen.getByTitle("101-01")).toBeInTheDocument();
    expect(
      within(screen.getByTestId("overview-live-value-grid")).getByText("Помилка датчика"),
    ).toBeInTheDocument();
    expect(screen.getByTestId("overview-chart-panel")).toBeVisible();
  });

  it("bounds many live values by default and expands only on operator request", async () => {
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
      "102-04",
    ];

    await act(async () => {
      render(
        <TemperatureChart
          mode="live"
          status="live"
          samples={channels.map((channelId, index) =>
            sample(
              channelId,
              channelId === "102-04" ? null : 3 + index / 10,
              channelId === "102-04" ? "sensor_error" : "valid",
            ),
          )}
        />,
      );
      await Promise.resolve();
    });

    // #2113: the device with the failed sensor comes first, and the failed row is never hidden
    const groupNames = screen
      .getAllByTestId("overview-sensor-group")
      .map((group) => group.getAttribute("aria-label"));
    expect(groupNames).toEqual(["K102", "K101"]);
    expect(screen.getByTitle("101-01")).toBeInTheDocument();
    expect(screen.getByTitle("102-04")).toBeInTheDocument();
    expect(
      within(screen.getByTestId("overview-live-value-grid")).getByText("Помилка датчика"),
    ).toBeInTheDocument();
    expect(screen.queryByTitle("101-05")).not.toBeInTheDocument();
    expect(screen.queryByTitle("101-06")).not.toBeInTheDocument();

    const expand = screen.getByRole("button", { name: /Показати всі датчики · ще 2/ });
    expect(expand).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(expand);

    expect(screen.getByTitle("101-05")).toBeInTheDocument();
    expect(screen.getByTitle("101-06")).toBeInTheDocument();
    expect(screen.getByTitle("102-04")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Згорнути" })).toHaveAttribute("aria-expanded", "true");
  });
});

describe("TemperatureChart custom history period (#1683)", () => {
  it("offers the unified presets plus a custom period and applies the entered window", async () => {
    const onHistoryCustomRange = vi.fn();
    const samples = [sample("104-03", 4.1)];
    await act(async () => {
      render(
        <TemperatureChart
          mode="live"
          status="live"
          samples={samples}
          historySamples={samples}
          historyStatus="ready"
          onHistoryRangeChange={vi.fn()}
          onHistoryCustomRange={onHistoryCustomRange}
          onHistoryRetry={vi.fn()}
        />,
      );
    });

    for (const label of ["1 година", "6 годин", "24 години", "7 днів", "Власний період"]) {
      expect(screen.getByRole("button", { name: label })).toBeInTheDocument();
    }
    fireEvent.click(screen.getByRole("button", { name: "Власний період" }));
    fireEvent.change(screen.getByLabelText("Від"), { target: { value: "2026-11-10T08:00" } });
    fireEvent.change(screen.getByLabelText("До"), { target: { value: "2026-11-10T09:30" } });
    fireEvent.click(screen.getByRole("button", { name: "Застосувати" }));

    expect(onHistoryCustomRange).toHaveBeenCalledOnce();
    const [fromMs, toMs] = onHistoryCustomRange.mock.calls[0] as [number, number];
    expect(toMs - fromMs).toBe(90 * 60 * 1000);
    expect(screen.queryByTestId("overview-custom-range-form")).not.toBeInTheDocument();
  });

  it("marks a selected custom period as fixed", async () => {
    const samples = [sample("104-03", 4.1)];
    await act(async () => {
      render(
        <TemperatureChart
          mode="live"
          status="live"
          samples={samples}
          historySamples={samples}
          historyRange="custom"
          historyWindow={{ from: "2026-07-31T06:00:00.000Z", to: "2026-07-31T09:00:00.000Z" }}
          historyStatus="ready"
          onHistoryRangeChange={vi.fn()}
          onHistoryCustomRange={vi.fn()}
          onHistoryRetry={vi.fn()}
        />,
      );
    });

    expect(screen.getByRole("button", { name: "Власний період" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("overview-custom-range-notice")).toHaveTextContent(
      "Фіксований період: нові вимірювання не додаються",
    );
  });
});

describe("#2113 Overview rows lead to the sensor's 24-hour history", () => {
  it("shows the reading, its state and time, and links a cabinet sensor to its cabinet chart", () => {
    const fresh = { ...sample("106-01", 3.8), captured_at: new Date(Date.now() - 5_000).toISOString() };
    const failed = sample("107-01", null, "sensor_error");
    render(
      <TemperatureChart
        mode="live"
        status="live"
        samples={[fresh, failed]}
        nameSources={{
          userNames: { "edge-01/106-01": "Повітря на виході" },
          cabinets: { "edge-01/106-01": { id: "cab-a", name: "Вітрина А" } },
        }}
      />,
    );

    const rows = screen.getAllByTestId("overview-sensor-row");
    // the device with the failed sensor comes first; its reading is a dash, never a number
    expect(rows[0]).toHaveAttribute("data-state", "sensor_error");
    expect(rows[0]).toHaveTextContent("—");
    expect(rows[0]).toHaveTextContent("Помилка датчика");
    expect(rows[0]).toHaveTextContent("достовірних вимірів за вибраний період немає");
    expect(
      within(rows[0])
        .getByRole("link", { name: /графік за 24 години/ })
        .getAttribute("href"),
    ).toContain("/live?workspace=explorer&range=24h&compare=");

    expect(rows[1]).toHaveTextContent("Повітря на виході");
    expect(rows[1]).toHaveTextContent("3,8 °C");
    expect(rows[1]).toHaveTextContent("Актуально");
    expect(rows[1]).toHaveTextContent(/вимір о \d{2}:\d{2}/);
    expect(
      within(rows[1])
        .getByRole("link", { name: "Повітря на виході, графік за 24 години" })
        .getAttribute("href"),
    ).toContain("/refrigeration/cab-a?tab=graphs&range=24h&returnTo=%2F&compare=");
    // the cabinet itself is a separate link (first column on wide screens, heading on a phone)
    for (const link of screen.getAllByRole("link", { name: "Вітрина А" })) {
      expect(link).toHaveAttribute("href", "/refrigeration/cab-a?returnTo=%2F");
    }
    // «Норма» is never claimed without a rule
    expect(screen.queryByText("Норма")).not.toBeInTheDocument();
  });

  it("lets the operator show one cabinet on the chart", async () => {
    const a = sample("106-01", 3.8);
    const b = sample("107-01", 1.9);
    await act(async () => {
      render(
        <TemperatureChart
          mode="live"
          status="live"
          samples={[a, b]}
          historySamples={[a, b]}
          historyStatus="ready"
          nameSources={{ cabinets: { "edge-01/106-01": { id: "cab-a", name: "Вітрина А" } } }}
        />,
      );
    });
    const scope = screen.getByTestId("overview-chart-scope");
    expect(within(scope).getByRole("button", { name: "Усі датчики" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.getByText("Історія температур")).toBeInTheDocument();
    fireEvent.click(within(scope).getByRole("button", { name: "Вітрина А" }));
    expect(within(scope).getByRole("button", { name: "Вітрина А" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText("Вітрина А · історія температур")).toBeInTheDocument();
    expect(screen.getByText(/1 записів · 1 каналів/)).toBeInTheDocument();
  });
});
