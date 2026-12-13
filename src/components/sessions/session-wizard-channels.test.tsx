import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";

import type { LiveDashboardInventoryItem } from "@/features/live-dashboards/types";
import type { SessionBindingOption } from "@/lib/sessions/types";

import { SessionWizard } from "./session-wizard";

const bus = "commissioning-0123456789abcdef";
const probe: SessionBindingOption = {
  node_id: "edge-02",
  equipment_id: `XJP60D-S:${bus}:7`,
  channel_id: `${bus}:7-S01`,
  metric: "temperature.probe",
  unit: "degC",
  device_type: "dixell-xjp60d-sections",
  profile_version: "dixell-xjp60d-sections-v1-6",
  register_key: "section-01",
  register_address: 256,
};
const meter: SessionBindingOption = {
  node_id: probe.node_id,
  equipment_id: `SDM120M:${bus}:20`,
  channel_id: `${bus}:20-active-power`,
  metric: "electrical.power.active",
  unit: "W",
  device_type: "eastron-sdm120m",
  profile_version: "eastron-sdm120m-fc04-v1",
  register_key: "active_power",
  register_address: 12,
};
const analog: SessionBindingOption = {
  node_id: probe.node_id,
  equipment_id: `WAVESHARE-8AI:${bus}:30`,
  channel_id: `${bus}:30-ai-1`,
  metric: "analog.input",
  unit: "uA",
  device_type: "waveshare-analog-input-8ch-b-v3",
  profile_version: "waveshare-modbus-rtu-analog-input-8ch-b-v3-readonly-v1",
  register_key: "ai-1",
  register_address: 0,
  analog_mode: 2,
};

function observed(option: SessionBindingOption): LiveDashboardInventoryItem {
  return {
    key: option.channel_id,
    channel_ref_id: null,
    node_id: option.node_id,
    equipment_id: option.equipment_id,
    equipment_name: option.device_type,
    equipment_type: option.device_type,
    climate_chamber_id: null,
    climate_chamber_code: null,
    climate_chamber_name: null,
    laboratory: "Лабораторія",
    zone: "Зона",
    channel_id: option.channel_id,
    channel_name: option.register_key,
    metric: option.metric,
    native_unit: option.unit,
    source: option.device_type,
    quality: "valid",
    alarm: null,
    latest: null,
  };
}

const inventory = vi.fn();
const options = vi.fn();
const create = vi.fn();
const bind = vi.fn();
const limits = vi.fn();
const push = vi.fn();

vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));
vi.mock("@/components/dashboard/platform-account-boundary", () => ({
  usePlatformAccount: () => ({
    security: { membership: { organizationId: "org" }, session: { identity: { id: "operator" } } },
  }),
}));
vi.mock("@/hooks/use-live-dashboard-inventory", () => ({
  useLiveDashboardInventory: (args: unknown) => inventory(args),
}));
vi.mock("@/lib/sessions/api-client", async (original) => ({
  ...(await original<object>()),
  createSessionCredentialProvider: () => vi.fn(),
  createSessionApiClient: () => ({
    listProductionBindingOptions: options,
    createSession: create,
    addBinding: bind,
    addLimitSet: limits,
  }),
}));

beforeEach(() => {
  vi.resetAllMocks();
  localStorage.clear();
  create.mockResolvedValue({ session: { id: "session" } });
});

function next() {
  fireEvent.click(screen.getByRole("button", { name: "Далі" }));
}

async function select(allowed: SessionBindingOption[]) {
  options.mockResolvedValue(allowed);
  inventory.mockReturnValue({
    items: [
      ...allowed.map(observed),
      { ...observed(probe), channel_id: "disabled", channel_name: "Disabled probe" },
      { ...observed(meter), channel_id: "unknown", channel_name: "Unknown meter" },
    ],
    status: "ready",
    error: null,
    retry: vi.fn(),
  });
  const view = render(<SessionWizard />);
  for (const label of ["Замовник", "Оператор", "Відповідальний інженер"]) {
    fireEvent.change(screen.getByLabelText(`${label} *`), { target: { value: label } });
  }
  next();
  for (const label of ["Модель", "Серійний номер"]) {
    fireEvent.change(screen.getByLabelText(`${label} *`), { target: { value: label } });
  }
  next();
  next();
  fireEvent.click(await screen.findByRole("treeitem", { name: /Лабораторія/ }));
  expect(screen.getByTestId("telemetry-selection-count")).toHaveTextContent(`Обрано ${allowed.length} /`);
  fireEvent.click(screen.getByRole("button", { name: "Підтвердити вибір" }));
  next();
  next();
  return view;
}

function review() {
  next();
  next();
  return screen.getByRole("button", { name: "Створити чернетку" });
}

it("binds observed channels only through confirmed session options with their exact native units", async () => {
  await select([probe, meter, analog]);
  expect(inventory).toHaveBeenCalledWith(
    expect.objectContaining({ includeObserved: true, organizationId: "org" }),
  );
  expect(screen.getByLabelText("Нижня, °C")).toBeVisible();
  expect(screen.getByLabelText("Верхня межа, Вт")).toBeVisible();
  expect(screen.queryByText(/106-03|LE-01MP/)).not.toBeInTheDocument();
  const submit = review();
  expect(screen.getByText("Обрано каналів: 3")).toBeVisible();
  expect(screen.getByText(/Аналоговий вхід.*мкА/)).toBeVisible();
  expect(screen.queryByText(/34 канал/)).not.toBeInTheDocument();
  fireEvent.click(submit);
  await waitFor(() => expect(push).toHaveBeenCalledWith("/sessions/session"));
  expect(create.mock.calls[0][0].node_id).toBe("edge-02");
  expect(bind).toHaveBeenCalledTimes(3);
  expect(bind.mock.calls.filter((call) => "analog_mode" in call[1])).toHaveLength(1);
  for (const { node_id, equipment_id, channel_id, metric, unit } of [probe, meter, analog]) {
    expect(bind.mock.calls.map((call) => call[1])).toContainEqual(
      expect.objectContaining({
        node_id,
        equipment_id,
        channel_id,
        metric,
        unit,
        binding_metadata: {
          source: "nexolab-dashboard-wizard-v2",
          selection_mode: "telemetry-point-selector",
        },
      }),
    );
  }
  expect(limits.mock.calls[0][1].limits).toEqual([
    expect.objectContaining({ metric: probe.metric, unit: "degC" }),
    expect.objectContaining({ metric: meter.metric, unit: "W" }),
  ]);
});

it.each([
  { unit: "mV", analog_mode: 0, label: "0–10 В" },
  { unit: "mV", analog_mode: 1, label: "2–10 В" },
  { unit: "uA", analog_mode: 2, label: "0–20 мА" },
  { unit: "uA", analog_mode: 3, label: "4–20 мА" },
  { unit: "count", analog_mode: 4, label: "Код АЦП" },
] as const)(
  "keeps analog-only $unit mode $analog_mode readings in native units without invented limits",
  async ({ unit, analog_mode, label }) => {
    await select([{ ...analog, unit, analog_mode }]);
    expect(screen.queryByRole("spinbutton")).not.toBeInTheDocument();
    const submit = review();
    expect(screen.getByText(new RegExp(label))).toBeVisible();
    expect(screen.queryByText(/°C|Вт|версія 1/)).not.toBeInTheDocument();
    fireEvent.click(submit);
    await waitFor(() => expect(push).toHaveBeenCalled());
    expect(bind.mock.calls[0][1]).toMatchObject({ metric: "analog.input", unit, analog_mode });
    expect(limits).not.toHaveBeenCalled();
  },
);

it("requires a new selection after a mode change even when both modes use uA", async () => {
  await select([analog]);
  options.mockResolvedValue([{ ...analog, analog_mode: 3 }]);
  fireEvent.click(review());
  await screen.findByRole("heading", { name: "Обладнання" });
  expect(create).not.toHaveBeenCalled();
  expect(screen.getByRole("button", { name: "Далі" })).toBeDisabled();
});

it("keeps the original mode and idempotency key when resuming an interrupted binding", async () => {
  bind.mockRejectedValueOnce(new Error("Interrupted binding"));
  const view = await select([analog]);
  fireEvent.click(review());
  await screen.findByText("Interrupted binding");
  view.unmount();
  options.mockResolvedValue([]);
  render(<SessionWizard />);
  expect(screen.getByText(/0–20 мА/)).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Повторити без дублювання" }));
  await waitFor(() => expect(push).toHaveBeenCalled());
  expect(create).toHaveBeenCalledOnce();
  expect(bind.mock.calls[1][1]).toMatchObject({ unit: "uA", analog_mode: 2 });
  expect(bind.mock.calls[1][2]).toBe(bind.mock.calls[0][2]);
});

it("does not create a draft when the service withdraws a channel after selection", async () => {
  await select([meter]);
  expect(screen.queryByLabelText("Нижня, °C")).not.toBeInTheDocument();
  options.mockResolvedValue([]);
  fireEvent.click(review());
  await screen.findByRole("heading", { name: "Обладнання" });
  expect(create).not.toHaveBeenCalled();
  expect(bind).not.toHaveBeenCalled();
  expect(screen.getByRole("button", { name: "Далі" })).toBeDisabled();
});

it("stops before creation when option verification is unavailable", async () => {
  await select([probe]);
  options.mockRejectedValueOnce(new Error("Registry unavailable"));
  fireEvent.click(review());
  await screen.findByText("Registry unavailable");
  expect(screen.getByRole("button", { name: "Далі" })).toBeDisabled();
  expect(create).not.toHaveBeenCalled();
  expect(bind).not.toHaveBeenCalled();
});
