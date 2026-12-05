import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";

import { EnergyWorkspace } from "./energy-workspace";
import { ENERGY_METERS } from "@/features/energy/energy-telemetry";
import type { EnergyConsumptionLoader } from "@/features/energy/use-energy-consumption";
import type { EnergyTelemetryModel } from "@/hooks/use-energy-telemetry";
import type { CommissionedEnergyMeter } from "@/features/energy/energy-commissioned-meters";

vi.mock("@/components/charts/chart-renderer-host", () => ({
  ChartRendererHost: ({ scene }: { scene: { series: import("@/features/charts/domain").ChartSeries[] } }) => (
    <div data-testid="visible-energy-series">
      {scene.series
        .filter((series) => series.visible)
        .map((series) => series.identity.equipmentId)
        .join(",")}
    </div>
  ),
}));

const originalShowModal = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, "showModal");
const originalClose = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, "close");
beforeEach(() => {
  Object.defineProperty(HTMLDialogElement.prototype, "showModal", {
    configurable: true,
    value(this: HTMLDialogElement) {
      this.setAttribute("open", "");
    },
  });
  Object.defineProperty(HTMLDialogElement.prototype, "close", {
    configurable: true,
    value(this: HTMLDialogElement) {
      this.removeAttribute("open");
    },
  });
});
afterEach(() => {
  for (const [name, descriptor] of [
    ["showModal", originalShowModal],
    ["close", originalClose],
  ] as const) {
    if (descriptor) Object.defineProperty(HTMLDialogElement.prototype, name, descriptor);
    else Reflect.deleteProperty(HTMLDialogElement.prototype, name);
  }
});

function setup(
  overrides: Partial<EnergyTelemetryModel> = {},
  meters: readonly CommissionedEnergyMeter[] = [],
  options: { includeLegacy?: boolean; nodeId?: string; consumption?: EnergyConsumptionLoader } = {},
) {
  const telemetry: EnergyTelemetryModel = {
    mode: "live",
    status: "live",
    samples: [],
    freshSamples: [],
    lastCapturedAt: null,
    ageMs: null,
    cadenceAuthority: null,
    selectedMetrics: ["electrical.voltage"],
    setSelectedMetrics: vi.fn(),
    selectedMetric: "electrical.voltage",
    setSelectedMetric: vi.fn(),
    historyRange: "7d",
    setHistoryRange: vi.fn(),
    applyCustomHistoryRange: vi.fn(),
    historyWindow: null,
    historySamples: [],
    historyStatus: "ready",
    historyError: null,
    retryHistory: vi.fn(),
    error: null,
    retry: vi.fn(),
    ...overrides,
  };
  const { consumption = { enabled: false, load: vi.fn() }, ...workspaceOptions } = options;
  render(
    <EnergyWorkspace telemetry={telemetry} consumption={consumption} meters={meters} {...workspaceOptions} />,
  );
  return { telemetry, consumption };
}

function toggle(label: string, selected = true) {
  return screen.getByRole("button", {
    name: `${selected ? "Виключити" : "Додати"} лічильник ${label} з порівняння`,
  });
}

describe("EnergyWorkspace comparison selection", () => {
  it("on a different node shows only its commissioned meters, not primary-node legacy labels", async () => {
    const meter: CommissionedEnergyMeter = {
      nodeId: "edge-02",
      busId: "commissioning-0123456789abcdef",
      unitId: 1,
      equipmentId: "SDM120M:commissioning-0123456789abcdef:1",
      label: "Remote meter",
      modelLabel: "SDM",
      family: "sdm120",
    };
    const item = {
      event_id: "remote",
      node_id: meter.nodeId,
      equipment_id: meter.equipmentId,
      channel_id: "1-voltage",
      captured_at: new Date().toISOString(),
      metric: "electrical.voltage",
      value: 227,
      unit: "V",
      quality: "valid" as const,
      source: "eastron-sdm120m",
      alarm: null,
      raw_value: null,
      raw_status: null,
    };
    setup({ samples: [item], freshSamples: [item], historySamples: [item] }, [meter], {
      includeLegacy: false,
      nodeId: "edge-02",
    });
    expect(screen.queryByRole("button", { name: /лічильник W1/ })).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: `Виключити лічильник Remote meter · ${meter.busId} з порівняння` }),
    ).toBeDisabled();
    await waitFor(() =>
      expect(screen.getByTestId("visible-energy-series")).toHaveTextContent(meter.equipmentId),
    );
    fireEvent.click(screen.getByRole("button", { name: "+ Додати параметр" }));
    expect(screen.queryByRole("checkbox", { name: /W1/ })).not.toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: `Remote meter · ${meter.busId} · Напруга` })).toBeChecked();
    fireEvent.click(screen.getByRole("button", { name: "Закрити вибір параметрів" }));
  });
  it("shows and selects two commissioned Unit 1 meters separately", async () => {
    const meters: CommissionedEnergyMeter[] = ["0123456789abcdef", "fedcba9876543210"].map((id, index) => ({
      nodeId: "edge-01",
      busId: `commissioning-${id}`,
      unitId: 1,
      equipmentId: `SDM120M:commissioning-${id}:1`,
      label: `Meter ${index + 1}`,
      modelLabel: "SDM",
      family: "sdm120",
    }));
    const samples = meters.map((meter, index) => ({
      event_id: `scoped-${index}`,
      node_id: meter.nodeId,
      equipment_id: meter.equipmentId,
      channel_id: "1-voltage",
      captured_at: new Date().toISOString(),
      metric: "electrical.voltage",
      value: 225 + index,
      unit: "V",
      quality: "valid" as const,
      source: "eastron-sdm120m",
      alarm: null,
      raw_value: null,
      raw_status: null,
    }));
    setup({ samples, freshSamples: samples, historySamples: samples }, meters);
    expect(
      screen.getByRole("button", { name: `Додати лічильник Meter 1 · ${meters[0].busId} з порівняння` }),
    ).toBeVisible();
    const table = screen.getByRole("columnheader", { name: "Meter 1" }).closest("table")!;
    expect(within(table).getByText("225,0 В")).toBeVisible();
    expect(within(table).getByText("226,0 В")).toBeVisible();
    fireEvent.click(
      screen.getByRole("button", { name: `Додати лічильник Meter 1 · ${meters[0].busId} з порівняння` }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: `Додати лічильник Meter 2 · ${meters[1].busId} з порівняння` }),
    );
    await waitFor(() => {
      const scene = screen.getByTestId("visible-energy-series");
      expect(scene).toHaveTextContent(meters[0].equipmentId);
      expect(scene).toHaveTextContent(meters[1].equipmentId);
    });
    fireEvent.click(
      screen.getByRole("button", { name: `Показати лише лічильник Meter 1 · ${meters[0].busId}` }),
    );
    await waitFor(() => {
      const scene = screen.getByTestId("visible-energy-series");
      expect(scene).toHaveTextContent(meters[0].equipmentId);
      expect(scene).not.toHaveTextContent(meters[1].equipmentId);
    });
  });
  it("explains why the final meter cannot be removed and permits adding another", () => {
    setup();
    for (const meter of ENERGY_METERS) expect(toggle(meter.label)).toHaveAttribute("aria-pressed", "true");
    for (const meter of ENERGY_METERS.slice(0, -1)) fireEvent.click(toggle(meter.label));
    const last = ENERGY_METERS.at(-1)!;
    const finalToggle = toggle(last.label);
    expect(finalToggle).toBeDisabled();
    expect(finalToggle).toHaveAccessibleDescription(/Для порівняння потрібен хоча б один лічильник/);
    expect(screen.getByText(/Додайте інший, щоб виключити цей/)).toBeVisible();
    fireEvent.click(finalToggle);
    expect(finalToggle).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(toggle(ENERGY_METERS[0].label, false));
    expect(finalToggle).toBeEnabled();
    expect(screen.queryByText(/Додайте інший, щоб виключити цей/)).not.toBeInTheDocument();
    fireEvent.click(finalToggle);
    expect(toggle(ENERGY_METERS[0].label)).toBeDisabled();
  });

  it("selects only a previously unselected meter without changing range, metric or loaders", () => {
    const { telemetry, consumption } = setup();
    const [first, second] = ENERGY_METERS;
    fireEvent.click(screen.getByRole("button", { name: `Показати лише лічильник ${first.label}` }));
    expect(toggle(first.label)).toBeDisabled();
    expect(toggle(second.label, false)).toBeEnabled();
    fireEvent.click(screen.getByRole("button", { name: `Показати лише лічильник ${second.label}` }));
    expect(toggle(second.label)).toBeDisabled();
    expect(toggle(first.label, false)).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByText(/1 вибрано/)).toBeVisible();
    expect(screen.getByLabelText("Вибрані параметри графіка")).toHaveTextContent("Напруга, В");
    expect(screen.queryByRole("combobox", { name: "Показник" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "7 днів" })).toHaveAttribute("aria-pressed", "true");
    // #2123: every meter has its consumption figure, and the page has one period for all of them
    expect(screen.getAllByTestId("energy-consumption-value")).toHaveLength(ENERGY_METERS.length);
    expect(screen.getAllByTestId("energy-consumption-period")).toHaveLength(1);
    expect(telemetry.setSelectedMetric).not.toHaveBeenCalled();
    expect(telemetry.setHistoryRange).not.toHaveBeenCalled();
    expect(telemetry.retry).not.toHaveBeenCalled();
    expect(consumption.load).not.toHaveBeenCalled();
  });
});

it("Only this clears stale Solo and Hide overrides, including a repeat selection", async () => {
  const samples = [ENERGY_METERS[0], ENERGY_METERS.at(-1)!].map((meter) => ({
    event_id: `voltage-${meter.unitId}`,
    node_id: "edge-01",
    equipment_id: meter.equipmentId,
    channel_id: `${meter.unitId}-voltage`,
    captured_at: new Date().toISOString(),
    metric: "electrical.voltage",
    value: 230,
    unit: "V",
    quality: "valid" as const,
    source: "modbus",
    alarm: null,
    raw_value: 230,
    raw_status: null,
  }));
  setup({ historySamples: samples });
  await waitFor(() => expect(screen.getAllByRole("button", { name: /^Приховати / })).toHaveLength(2));
  fireEvent.click(screen.getAllByRole("button", { name: /^Лише / })[0]);
  fireEvent.click(screen.getByRole("button", { name: "Показати лише лічильник SDM120M" }));
  await waitFor(() => expect(screen.getByTestId("visible-energy-series")).toHaveTextContent("SDM120M-1"));
  expect(screen.getByRole("button", { name: /^Приховати / })).toHaveAttribute("aria-pressed", "true");
  fireEvent.click(screen.getByRole("button", { name: /^Приховати / }));
  expect(screen.getByTestId("visible-energy-series")).toBeEmptyDOMElement();
  fireEvent.click(screen.getByRole("button", { name: "Показати лише лічильник SDM120M" }));
  await waitFor(() => expect(screen.getByTestId("visible-energy-series")).toHaveTextContent("SDM120M-1"));
});

it("selects distinct meter/parameter pairs and rejects unsupported SDM temperature", () => {
  const { telemetry } = setup();
  fireEvent.click(screen.getByRole("button", { name: "+ Додати параметр" }));
  const dialog = screen.getByRole("dialog", { name: "Параметри на графіку" });
  expect(dialog).toBeVisible();
  expect(screen.getByRole("checkbox", { name: "SDM120M · Температура лічильника" })).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "Очистити вибір" }));
  fireEvent.click(screen.getByRole("checkbox", { name: "W1 · Активна потужність" }));
  fireEvent.click(screen.getByRole("checkbox", { name: "W1 · Струм" }));
  fireEvent.click(screen.getByRole("checkbox", { name: "SDM120M · Напруга" }));
  fireEvent.click(screen.getByRole("button", { name: "Застосувати" }));
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(telemetry.setSelectedMetrics).toHaveBeenCalledWith([
    "electrical.power.active",
    "electrical.current",
    "electrical.voltage",
  ]);
  expect(screen.getByRole("button", { name: "Прибрати W1 · Активна потужність" })).toBeVisible();
  expect(screen.getByRole("button", { name: "Прибрати W1 · Струм" })).toBeVisible();
  expect(screen.getByRole("button", { name: "Прибрати SDM120M · Напруга" })).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Прибрати W1 · Струм" }));
  expect(telemetry.setSelectedMetrics).toHaveBeenLastCalledWith([
    "electrical.power.active",
    "electrical.voltage",
  ]);
  expect(telemetry.setHistoryRange).not.toHaveBeenCalled();
  expect(telemetry.retry).not.toHaveBeenCalled();
});

it("permits empty selection and cancels draft changes", () => {
  const { telemetry } = setup();
  fireEvent.click(screen.getByRole("button", { name: "+ Додати параметр" }));
  fireEvent.click(screen.getByRole("button", { name: "Очистити вибір" }));
  fireEvent.click(screen.getByRole("button", { name: "Закрити вибір параметрів" }));
  expect(telemetry.setSelectedMetrics).not.toHaveBeenCalled();
  expect(screen.getAllByRole("button", { name: /^Прибрати/ })).toHaveLength(5);
  fireEvent.click(screen.getByRole("button", { name: "+ Додати параметр" }));
  fireEvent.click(screen.getByRole("button", { name: "Очистити вибір" }));
  fireEvent.click(screen.getByRole("button", { name: "Застосувати" }));
  expect(telemetry.setSelectedMetrics).toHaveBeenCalledWith([]);
  expect(screen.getByText("Додайте параметри для порівняння.")).toBeVisible();
  expect(screen.getByRole("button", { name: "24 години" })).toBeVisible();
});

it("retains a hidden meter's distinct parameters when applying the dialog", () => {
  setup();
  fireEvent.click(screen.getByRole("button", { name: "+ Додати параметр" }));
  fireEvent.click(screen.getByRole("button", { name: "Очистити вибір" }));
  fireEvent.click(screen.getByRole("checkbox", { name: "W1 · Активна потужність" }));
  fireEvent.click(screen.getByRole("checkbox", { name: "W2 · Струм" }));
  fireEvent.click(screen.getByRole("button", { name: "Застосувати" }));
  fireEvent.click(toggle("W1"));
  fireEvent.click(screen.getByRole("button", { name: "+ Додати параметр" }));
  expect(screen.getByRole("checkbox", { name: "W1 · Активна потужність" })).toBeChecked();
  expect(screen.getByRole("checkbox", { name: "W1 · Напруга" })).not.toBeChecked();
  fireEvent.click(screen.getByRole("checkbox", { name: "W2 · Напруга" }));
  fireEvent.click(screen.getByRole("button", { name: "Застосувати" }));
  expect(toggle("W1", false)).toHaveAttribute("aria-pressed", "false");
  expect(screen.queryByRole("button", { name: "Прибрати W1 · Активна потужність" })).not.toBeInTheDocument();
  fireEvent.click(toggle("W1", false));
  expect(screen.getByRole("button", { name: "Прибрати W1 · Активна потужність" })).toBeVisible();
  expect(screen.queryByRole("button", { name: "Прибрати W1 · Напруга" })).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Прибрати W2 · Струм" })).toBeVisible();
  expect(screen.getByRole("button", { name: "Прибрати W2 · Напруга" })).toBeVisible();
  fireEvent.click(toggle("W1"));
  fireEvent.click(screen.getByRole("button", { name: "+ Додати параметр" }));
  fireEvent.click(screen.getByRole("checkbox", { name: "W1 · Струм" }));
  fireEvent.click(screen.getByRole("button", { name: "Застосувати" }));
  expect(toggle("W1")).toHaveAttribute("aria-pressed", "true");
  expect(screen.getByRole("button", { name: "Прибрати W1 · Активна потужність" })).toBeVisible();
  expect(screen.getByRole("button", { name: "Прибрати W1 · Струм" })).toBeVisible();
});

it("removing the Solo parameter reveals the remaining selected series", async () => {
  const samples = [ENERGY_METERS[0], ENERGY_METERS.at(-1)!].map((meter) => ({
    event_id: `solo-removal-${meter.unitId}`,
    node_id: "edge-01",
    equipment_id: meter.equipmentId,
    channel_id: `${meter.unitId}-voltage`,
    captured_at: new Date().toISOString(),
    metric: "electrical.voltage",
    value: 230,
    unit: "V",
    quality: "valid" as const,
    source: "modbus",
    alarm: null,
    raw_value: 230,
    raw_status: null,
  }));
  setup({ historySamples: samples });
  await waitFor(() => expect(screen.getAllByRole("button", { name: /^Лише / })).toHaveLength(2));
  fireEvent.click(screen.getAllByRole("button", { name: /^Лише / })[0]);
  fireEvent.click(screen.getByRole("button", { name: "Прибрати W1 · Напруга" }));
  await waitFor(() => expect(screen.getByTestId("visible-energy-series")).toHaveTextContent("SDM120M-1"));
});

describe("Energy custom history period (#1683)", () => {
  it("offers the unified presets plus a custom period and applies the entered window", () => {
    const applyCustomHistoryRange = vi.fn();
    setup({ applyCustomHistoryRange });

    for (const label of ["1 година", "6 годин", "24 години", "7 днів", "Власний період"]) {
      expect(screen.getByRole("button", { name: label })).toBeInTheDocument();
    }
    fireEvent.click(screen.getByRole("button", { name: "Власний період" }));
    fireEvent.change(screen.getByLabelText("Від"), { target: { value: "2026-11-10T08:00" } });
    fireEvent.change(screen.getByLabelText("До"), { target: { value: "2026-11-10T10:00" } });
    fireEvent.click(screen.getByRole("button", { name: "Застосувати" }));

    expect(applyCustomHistoryRange).toHaveBeenCalledOnce();
    const [fromMs, toMs] = applyCustomHistoryRange.mock.calls[0] as [number, number];
    expect(toMs - fromMs).toBe(2 * 60 * 60 * 1000);
    expect(screen.queryByTestId("energy-custom-range-form")).not.toBeInTheDocument();
  });

  it("shows the validation message and keeps the form open when the period is rejected", () => {
    const applyCustomHistoryRange = vi.fn(() => {
      throw new Error("Діапазон не може перевищувати 31 день.");
    });
    setup({ applyCustomHistoryRange });

    fireEvent.click(screen.getByRole("button", { name: "Власний період" }));
    fireEvent.click(screen.getByRole("button", { name: "Застосувати" }));

    expect(screen.getByRole("alert")).toHaveTextContent("Діапазон не може перевищувати 31 день.");
    expect(screen.getByTestId("energy-custom-range-form")).toBeInTheDocument();
  });

  it("marks a selected custom period as fixed so no one expects live samples in it", () => {
    setup({
      historyRange: "custom",
      historyWindow: { from: "2026-11-10T08:00:00.000Z", to: "2026-11-10T10:00:00.000Z" },
    });

    expect(screen.getByRole("button", { name: "Власний період" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "7 днів" })).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByTestId("energy-custom-range-notice")).toHaveTextContent(
      "Фіксований період: нові вимірювання не додаються",
    );
  });
});

describe("EnergyWorkspace total consumption (#2165)", () => {
  const figure = (valueKwh: number) => ({
    status: "ready" as const,
    valueKwh,
    startSample: null,
    endSample: null,
    message: null,
  });

  it("adds the figures of all meters for the page period", async () => {
    const load = vi.fn<EnergyConsumptionLoader["load"]>().mockResolvedValue(figure(1.25));
    setup({}, [], { consumption: { enabled: true, load } });

    const total = screen.getByTestId("energy-meter-total");
    expect(total).toHaveTextContent(`Разом · лічильників: ${ENERGY_METERS.length}`);
    expect(total).toHaveAttribute("data-state", "loading");
    await waitFor(() => expect(total).toHaveAttribute("data-state", "complete"), { timeout: 5000 });
    const expected = new Intl.NumberFormat("uk-UA", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(1.25 * ENERGY_METERS.length);
    expect(total).toHaveTextContent(`${expected} кВт·год`);
    expect(load).toHaveBeenCalledTimes(ENERGY_METERS.length);
  });

  it("shows no sum when one meter has a counter discontinuity, and says for how many a figure exists", async () => {
    const broken = ENERGY_METERS[0].unitId;
    const load = vi
      .fn<EnergyConsumptionLoader["load"]>()
      .mockImplementation(async (selection) =>
        selection === broken
          ? { status: "discontinuity", valueKwh: null, startSample: null, endSample: null, message: null }
          : figure(2),
      );
    setup({}, [], { consumption: { enabled: true, load } });

    const total = screen.getByTestId("energy-meter-total");
    await waitFor(() => expect(total).toHaveAttribute("data-state", "incomplete"), { timeout: 5000 });
    expect(total).toHaveTextContent(`є дані для ${ENERGY_METERS.length - 1} із ${ENERGY_METERS.length}`);
    expect(total).not.toHaveTextContent("кВт·год");
    expect(
      within(total)
        .getByText(/є дані для/)
        .closest("p"),
    ).toHaveAttribute("title", "Суму не показано: споживання за цей період відоме не для всіх лічильників.");
  });

  it("has no total row for a single meter", () => {
    const meter: CommissionedEnergyMeter = {
      nodeId: "edge-02",
      busId: "commissioning-0123456789abcdef",
      unitId: 1,
      equipmentId: "SDM120M:commissioning-0123456789abcdef:1",
      label: "Remote meter",
      modelLabel: "SDM",
      family: "sdm120",
    };
    setup({}, [meter], { includeLegacy: false, nodeId: "edge-02" });

    expect(screen.queryByTestId("energy-meter-total")).not.toBeInTheDocument();
  });
});
