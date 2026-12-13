import { useState } from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import {
  defaultEnergyConsumptionPeriod,
  EnergyConsumptionPeriodSelect,
  EnergyConsumptionValue,
} from "./energy-consumption-panel";
import type { EnergyConsumptionResult } from "@/features/energy/energy-consumption";
import type { EnergyConsumptionLoader } from "@/features/energy/use-energy-consumption";
import type { TelemetrySample } from "@/lib/telemetry/types";

const cumulative: TelemetrySample = {
  event_id: "energy-200",
  node_id: "edge-01",
  captured_at: new Date().toISOString(),
  metric: "electrical.energy.active",
  value: 100.5,
  unit: "kWh",
  quality: "valid",
  source: "modbus",
  equipment_id: "LE01MP-200",
  channel_id: "200-energy-active",
  alarm: null,
  raw_value: 10050,
  raw_status: null,
};

function result(overrides: Partial<EnergyConsumptionResult>): EnergyConsumptionResult {
  return {
    status: "ready",
    valueKwh: 1,
    startSample: cumulative,
    endSample: cumulative,
    message: null,
    ...overrides,
  };
}

/** The page: one period selector and a consumption figure for each of two meters. */
function TwoMeters({ loader }: { loader: EnergyConsumptionLoader }) {
  const [period, setPeriod] = useState(() => defaultEnergyConsumptionPeriod());
  return (
    <>
      <EnergyConsumptionPeriodSelect period={period} onChange={setPeriod} />
      <EnergyConsumptionValue unitId={200} currentCumulative={cumulative} loader={loader} period={period} />
      <EnergyConsumptionValue unitId={201} currentCumulative={null} loader={loader} period={period} />
    </>
  );
}

describe("energy consumption for one page period (#2123)", () => {
  it("shows the consumption of every meter and recalculates all of them for a new period", async () => {
    const load = vi.fn().mockResolvedValue(result({ valueKwh: 2.5 }));
    render(<TwoMeters loader={{ enabled: true, load }} />);

    // the two meters settle independently, so wait for both figures
    await waitFor(() => expect(screen.getAllByText("2,50 кВт·год")).toHaveLength(2));
    expect(screen.getAllByTestId("energy-consumption-period")).toHaveLength(1);
    expect(screen.getByTestId("energy-consumption-period")).toHaveTextContent(/останні 24 години/);
    expect(screen.queryByText(/Накопичена енергія/i)).not.toBeInTheDocument();

    fireEvent.click(screen.getByText("останні 24 години"));
    fireEvent.click(screen.getByRole("button", { name: "Сьогодні" }));

    await waitFor(() => expect(load).toHaveBeenCalledTimes(4));
    expect(screen.getByTestId("energy-consumption-period")).toHaveTextContent(/з 00:00 до зараз/);
    // both meters are asked for the same period
    const [first, second] = load.mock.calls.slice(-2);
    expect(first[1].from.getTime()).toBe(second[1].from.getTime());
    expect(new Set(load.mock.calls.slice(-2).map((call) => call[0]))).toEqual(new Set([200, 201]));
  });

  it("validates a custom range before applying it", async () => {
    const load = vi.fn().mockResolvedValue(result({ valueKwh: 1 }));
    render(<TwoMeters loader={{ enabled: true, load }} />);
    await waitFor(() => expect(screen.getAllByText("1,00 кВт·год")).toHaveLength(2));

    fireEvent.click(screen.getByText("останні 24 години"));
    fireEvent.click(screen.getByRole("button", { name: "Власний період…" }));

    const from = screen.getByLabelText("Від");
    const to = screen.getByLabelText("До");
    fireEvent.change(from, { target: { value: "2026-08-17T20:00" } });
    fireEvent.change(to, { target: { value: "2026-08-17T08:00" } });
    fireEvent.click(screen.getByRole("button", { name: "Застосувати" }));

    expect(
      screen.getByText("Вкажіть коректний початок і кінець: початок має бути раніше завершення."),
    ).toBeInTheDocument();
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("shows the reason instead of a number when the period has no confirmed readings", async () => {
    const load = vi.fn().mockResolvedValue(result({ status: "unavailable", valueKwh: null }));
    render(<TwoMeters loader={{ enabled: true, load }} />);

    await waitFor(() =>
      expect(screen.getAllByText("Недостатньо підтверджених даних для вибраного періоду.")).toHaveLength(2),
    );
    expect(screen.queryByText(/кВт·год/)).not.toBeInTheDocument();
    for (const value of screen.getAllByTestId("energy-consumption-value")) {
      expect(value).toHaveAttribute("data-state", "unavailable");
      expect(value).toHaveTextContent("—");
    }
  });

  it("names a counter reset or replacement instead of showing a number", async () => {
    const load = vi
      .fn()
      .mockResolvedValue(
        result({ status: "discontinuity", valueKwh: null, message: "Показ лічильника зменшився у періоді." }),
      );
    render(<TwoMeters loader={{ enabled: true, load }} />);

    await waitFor(() => expect(screen.getAllByText("Показ лічильника зменшився у періоді.")).toHaveLength(2));
    expect(screen.queryByText(/кВт·год/)).not.toBeInTheDocument();
    expect(screen.getAllByTestId("energy-consumption-value")[0]).toHaveAttribute(
      "data-state",
      "discontinuity",
    );
  });

  it("does not invent a figure without the local server", () => {
    render(<TwoMeters loader={{ enabled: false, load: vi.fn() }} />);
    expect(screen.getAllByText("Споживання недоступне: немає зв’язку з локальним сервером.")).toHaveLength(2);
  });
});
