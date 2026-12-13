import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  addDashboardDraftItem,
  createEmptyLiveDashboardDraft,
  draftToWrite,
  validateLiveDashboardDraft,
} from "@/features/live-dashboards/model";
import type { LiveDashboardDraft, LiveDashboardInventoryItem } from "@/features/live-dashboards/types";

import { DashboardEditor } from "./dashboard-editor";

const INVENTORY_SIZE = 162;
const QUALITIES = ["valid", "sensor_error", "communication_error", "unknown"] as const;

function createInventoryItem(index: number): LiveDashboardInventoryItem {
  const unit = 101 + Math.floor(index / 6);
  const channel = (index % 6) + 1;
  const channelId = `${unit}-${String(channel).padStart(2, "0")}`;
  const quality = QUALITIES[index % QUALITIES.length];
  const alarm = index % 11 === 0 ? "high" : index % 13 === 0 ? "low" : null;

  return {
    key: `${encodeURIComponent(channelId)}|temperature.probe`,
    channel_ref_id: `channel-ref-${index + 1}`,
    node_id: "edge-01",
    equipment_id: `K${unit}`,
    equipment_name: `Dixell XJP60D K${unit}`,
    climate_chamber_id: "chamber-1",
    climate_chamber_code: "KK1",
    climate_chamber_name: "Кліматична камера 1",
    equipment_type: "temperature_controller",
    laboratory: "Лабораторія А",
    zone: "Зона 1",
    channel_id: channelId,
    channel_name: `Sensor ${index + 1}`,
    metric: "temperature.probe",
    native_unit: "degC",
    source: "dixell-xjp60d",
    quality,
    alarm,
    latest: null,
  };
}

function EditorHarness({
  inventory,
  onSave,
  initialDraft,
  organizationId = null,
}: {
  organizationId?: string | null;
  inventory: LiveDashboardInventoryItem[];
  onSave: (draft: LiveDashboardDraft) => void;
  initialDraft?: LiveDashboardDraft;
}) {
  const [draft, setDraft] = useState<LiveDashboardDraft>(() => ({
    ...createEmptyLiveDashboardDraft(),
    name: "Raspberry Pi 162-channel acceptance",
    ...initialDraft,
  }));

  return (
    <DashboardEditor
      organizationId={organizationId}
      draft={draft}
      setDraft={setDraft}
      inventory={{
        items: inventory,
        status: "ready",
        error: null,
        retry: vi.fn(),
      }}
      validation={validateLiveDashboardDraft(draft)}
      conflict={null}
      saving={false}
      saveError={null}
      onSave={() => onSave(draft)}
      onCancel={vi.fn()}
      onUseServerVersion={vi.fn()}
      onSaveAsCopy={vi.fn()}
    />
  );
}

describe("new chart choices with retained history", () => {
  const item = { ...createInventoryItem(0), channel_ref_id: null };
  const registry = {
    schema_version: 2,
    revision: 8,
    buses: [{ bus_id: "bus", protocol: "modbus_rtu", read_only: true }],
    devices: [
      {
        device_id: "xjp60d-101",
        bus_id: "bus",
        device_family: "xjp60d",
        unit_id: 101,
        lifecycle: "retired",
        profile_version: "dixell-xjp60d-fc03-v1",
      },
      {
        device_id: "embraco-2",
        bus_id: "bus",
        device_family: "embraco",
        unit_id: 2,
        lifecycle: "retired",
        profile_version: "embraco-sync-fc03-v1.00.04",
      },
    ],
    targets: [
      {
        device_id: "xjp60d-101",
        target_id: "xjp60d:101-01",
        telemetry_channel_id: "101-01",
        metric: "temperature.probe",
        profile_version: "dixell-xjp60d-fc03-v1",
        key: "channel-01",
        kind: "channel",
        lifecycle: "disabled",
        poll_eligible: false,
        function: 3,
      },
      {
        device_id: "embraco-2",
        target_id: "embraco:2-cabinet-temperature",
        telemetry_channel_id: "2-cabinet-temperature",
        metric: "temperature.cabinet",
        profile_version: "embraco-sync-fc03-v1.00.04",
        key: "cabinet_temperature",
        kind: "metric",
        lifecycle: "active",
        poll_eligible: false,
        function: 3,
      },
    ],
  };
  const embraco = {
    ...item,
    equipment_id: "EMBRACO-2",
    channel_id: "2-cabinet-temperature",
    channel_name: "Old cabinet",
    metric: "temperature.cabinet",
    source: "embraco-sync",
    native_unit: "°C",
  };
  function responses(data = registry, revision = 8) {
    vi.stubEnv("NEXT_PUBLIC_NEXOLAB_DATA_MODE", "live");
    vi.stubEnv("NEXT_PUBLIC_NEXOLAB_API_BASE_URL", "http://localhost:8000");
    vi.stubEnv("NEXT_PUBLIC_NEXOLAB_WEBSOCKET_URL", "ws://localhost:8000");
    vi.stubEnv("NEXT_PUBLIC_NEXOLAB_AUTH_PROVIDER", "acceptance");
    const get = vi.fn<typeof fetch>(async (url) =>
      Response.json(
        url === "/api/device-agent/xjp60d" ? { node_id: "edge-01", registry_revision: revision } : data,
      ),
    );
    vi.stubGlobal("fetch", get);
    return get;
  }
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("suppresses only retired local identities and keeps saved channels removable", async () => {
    const get = responses();
    const onSave = vi.fn();
    const draft = addDashboardDraftItem({ ...createEmptyLiveDashboardDraft(), name: "Existing" }, item).draft;
    const inventory = [
      item,
      embraco,
      { ...embraco, node_id: "edge-02", channel_name: "Other node" },
      { ...embraco, metric: "temperature.ambient", channel_name: "Another metric" },
      {
        ...item,
        equipment_id: "XJP60D-S:other:101",
        channel_id: "other:101-S01",
        source: "dixell-xjp60d-sections",
        channel_name: "Other bus",
      },
    ];
    render(
      <EditorHarness inventory={inventory} organizationId="org-a" initialDraft={draft} onSave={onSave} />,
    );
    await waitFor(() => expect(get).toHaveBeenCalledTimes(2));
    expect(get.mock.calls.map(([url]) => url).sort()).toEqual([
      "/api/device-agent/acquisition-registry",
      "/api/device-agent/xjp60d",
    ]);
    for (const [, init] of get.mock.calls) {
      expect(init?.method).toBe("GET");
      expect(new Headers(init?.headers).get("X-Organization-ID")).toBe("org-a");
    }
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: /Old cabinet/ })).not.toBeInTheDocument(),
    );
    for (const name of [/Other node/, /Other bus/, /Another metric/])
      expect(screen.getByRole("button", { name })).toBeVisible();
    expect(screen.getByText("Доступний")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Зберегти" }));
    expect(onSave).toHaveBeenCalledWith(draft);
    fireEvent.click(screen.getByRole("button", { name: "Видалити 101-01 temperature.probe" }));
    expect(screen.queryByRole("button", { name: /Sensor 1/ })).not.toBeInTheDocument();
  });

  it("keeps devices available with disabled lifecycle, mismatched revisions or an unavailable registry", async () => {
    const get = responses({
      ...registry,
      devices: registry.devices.map((device) => ({ ...device, lifecycle: "disabled" })),
    });
    render(<EditorHarness inventory={[item]} organizationId="org-a" onSave={vi.fn()} />);
    await waitFor(() => expect(get).toHaveBeenCalledTimes(2));
    expect(await screen.findByRole("button", { name: /Sensor 1/ })).toBeEnabled();
    get.mockImplementation(async (url) =>
      Response.json(
        url === "/api/device-agent/xjp60d" ? { node_id: "edge-01", registry_revision: 7 } : registry,
      ),
    );
    fireEvent.click(screen.getByRole("button", { name: "Оновити" }));
    await waitFor(() => expect(get).toHaveBeenCalledTimes(4));
    expect(await screen.findByRole("button", { name: /Sensor 1/ })).toBeEnabled();
    get.mockRejectedValue(new Error("Offline"));
    fireEvent.click(screen.getByRole("button", { name: "Оновити" }));
    await waitFor(() => expect(get).toHaveBeenCalledTimes(6));
    expect(await screen.findByRole("button", { name: /Sensor 1/ })).toBeEnabled();
  });

  it("discards delayed responses from the previous organization", async () => {
    const get = responses();
    let resolve!: (response: Response) => void;
    get.mockImplementationOnce(
      () =>
        new Promise<Response>((done) => {
          resolve = done;
        }),
    );
    const ui = (organizationId: string) => (
      <EditorHarness inventory={[item]} organizationId={organizationId} onSave={vi.fn()} />
    );
    const view = render(ui("org-a"));
    await waitFor(() => expect(get).toHaveBeenCalledTimes(2));
    get.mockRejectedValue(new Error("Unavailable"));
    view.rerender(ui("org-b"));
    await waitFor(() => expect(get).toHaveBeenCalledTimes(4));
    expect(get.mock.calls[0][1]?.signal?.aborted).toBe(true);
    await act(async () => resolve(Response.json(registry)));
    expect(screen.getByRole("button", { name: /Sensor 1/ })).toBeEnabled();
  });
});

describe("DashboardEditor Raspberry Pi-sized inventory", () => {
  it("shows a standalone device and selects its channel immediately", () => {
    const item = {
      ...createInventoryItem(0),
      channel_ref_id: null,
      equipment_id: "WAVESHARE-8AI:bus-test:1",
      climate_chamber_id: null,
      climate_chamber_code: null,
      climate_chamber_name: null,
      source: "waveshare-analog-input-8ch-b-v3",
      channel_name: "Вхід 1",
    };
    const onSave = vi.fn();
    render(<EditorHarness inventory={[createInventoryItem(0), item]} onSave={onSave} />);
    fireEvent.click(screen.getByRole("button", { name: "Поза камерами" }));
    expect(screen.getByRole("heading", { name: "Waveshare 8AI · 1" })).toBeVisible();
    const button = screen.getByRole("button", { name: /Вхід 1/ });
    fireEvent.click(button);
    expect(button).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("telemetry-selection-count")).toHaveTextContent("1 / 64");
    fireEvent.click(screen.getByRole("button", { name: "Зберегти" }));
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        items: [expect.objectContaining({ observed: true, equipment_id: item.equipment_id })],
      }),
    );
  });

  it("renders, searches, selects, reorders and validates against 162 channels", () => {
    const inventory = Array.from({ length: INVENTORY_SIZE }, (_, index) => createInventoryItem(index));
    const onSave = vi.fn();
    render(<EditorHarness inventory={inventory} onSave={onSave} />);

    expect(screen.getByText("0 / 64 вибрано", { exact: true })).toBeVisible();

    const search = screen.getByRole("searchbox", { name: "Пошук" });
    fireEvent.change(search, { target: { value: "126-04" } });
    fireEvent.click(screen.getByRole("button", { name: /Sensor 154/ }));
    expect(screen.getByText("1 / 64 вибрано", { exact: true })).toBeVisible();

    fireEvent.change(search, { target: { value: "126-05" } });
    fireEvent.click(screen.getByRole("button", { name: /Sensor 155/ }));
    expect(screen.getByText("2 / 64 вибрано", { exact: true })).toBeVisible();

    fireEvent.click(screen.getByRole("button", { name: "Перемістити 126-05 вище" }));
    expect(screen.getByRole("button", { name: "Перемістити 126-05 вище" })).toBeDisabled();
    expect(screen.getByLabelText("Конфігурація валідна")).toBeVisible();

    fireEvent.click(screen.getByRole("button", { name: "Зберегти" }));
    expect(onSave).toHaveBeenCalledTimes(1);
  });
});

describe("DashboardEditor supported visualizations", () => {
  it("offers supported types for a new item without offering an incomplete Gauge", () => {
    const inventory = [createInventoryItem(0)];
    const draft = addDashboardDraftItem(
      { ...createEmptyLiveDashboardDraft(), name: "New monitoring" },
      inventory[0],
    ).draft;
    render(<EditorHarness inventory={inventory} initialDraft={draft} onSave={vi.fn()} />);
    const visualization = screen.getByLabelText("Візуалізація");
    expect(screen.queryByRole("option", { name: "Індикатор" })).not.toBeInTheDocument();
    for (const value of ["line", "area", "value"]) {
      fireEvent.change(visualization, { target: { value } });
      expect(visualization).toHaveValue(value);
      expect(screen.getByLabelText("Конфігурація валідна")).toBeVisible();
    }
  });

  it("preserves a legacy Gauge through unrelated edits and converts only on explicit choice", () => {
    const inventory = [createInventoryItem(0)];
    const draft = addDashboardDraftItem(
      { ...createEmptyLiveDashboardDraft(), id: "legacy-dashboard", name: "Legacy indicator" },
      inventory[0],
    ).draft;
    draft.items[0].visualization = "gauge";
    const onSave = vi.fn();
    render(<EditorHarness inventory={inventory} initialDraft={draft} onSave={onSave} />);
    const visualization = screen.getByLabelText("Візуалізація");
    expect(visualization).toHaveValue("gauge");
    expect(screen.getByRole("option", { name: "Значення (старий індикатор)" })).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Назва"), { target: { value: "Renamed legacy" } });
    fireEvent.click(screen.getByRole("button", { name: "Зберегти" }));
    const retained = onSave.mock.calls.at(-1)![0] as LiveDashboardDraft;
    expect(draftToWrite(retained).items[0].visualization).toBe("gauge");
    expect(retained.items[0]).toEqual(draft.items[0]);
    fireEvent.change(visualization, { target: { value: "value" } });
    expect(screen.queryByRole("option", { name: "Значення (старий індикатор)" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Зберегти" }));
    const converted = onSave.mock.calls.at(-1)![0] as LiveDashboardDraft;
    expect(converted.items[0]).toEqual({ ...draft.items[0], visualization: "value" });
    expect(draftToWrite(converted).items[0].visualization).toBe("value");
  });
});
