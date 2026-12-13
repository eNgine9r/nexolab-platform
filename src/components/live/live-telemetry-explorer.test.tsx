import { fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { LiveTelemetryModel } from "@/hooks/use-live-telemetry";

import { LiveTelemetryExplorer } from "./live-telemetry-explorer";

const navigationState = vi.hoisted(() => ({ search: "workspace=explorer", replace: vi.fn() }));

vi.mock("next/navigation", () => ({
  usePathname: () => "/live",
  useRouter: () => ({ replace: navigationState.replace }),
  useSearchParams: () => new URLSearchParams(navigationState.search),
}));

vi.mock("@/features/equipment/channel-name-repository", () => ({
  HttpChannelNameRepository: class {
    async list() {
      return {
        state: "available",
        items: [
          {
            nodeId: "edge-01",
            equipmentId: "K106",
            channelId: "106-03",
            controllerLabel: "XR75 камера 106",
            displayName: "Подача повітря",
          },
        ],
      };
    }
  },
}));
vi.mock("@/lib/telemetry/runtime-config", () => ({
  getTelemetryRuntimeConfig: () => ({ mode: "live", apiBaseUrl: "http://localhost:8082" }),
}));
vi.mock("@/features/security/security-session", () => ({ createAuthenticatedFetch: () => fetch }));
vi.mock("@/features/security/supabase-auth", () => ({ createRuntimeCredentialProvider: () => () => null }));

afterEach(() => {
  navigationState.search = "workspace=explorer";
  navigationState.replace.mockClear();
});

vi.mock("@/components/live/live-chart-panel", () => ({
  LiveChartPanel: ({
    resetDomain,
    onResetView,
    onXDomainChange,
    equipmentName,
  }: {
    resetDomain: { fromMs: number; toMs: number };
    onResetView: () => void;
    onXDomainChange: (domain: { fromMs: number; toMs: number }) => void;
    equipmentName?: string | null;
  }) => (
    <div data-testid="mock-live-chart" data-equipment-name={equipmentName ?? ""}>
      <button type="button" data-testid="mock-reset-view" onClick={onResetView}>
        reset
      </button>
      <button
        type="button"
        data-testid="mock-manual-zoom"
        onClick={() =>
          onXDomainChange({
            fromMs: resetDomain.fromMs + 60_000,
            toMs: resetDomain.toMs - 60_000,
          })
        }
      >
        manual zoom
      </button>
    </div>
  ),
}));

function model(): LiveTelemetryModel {
  const sample = {
    event_id: "event-1",
    node_id: "edge-01",
    captured_at: new Date().toISOString(),
    metric: "temperature.probe",
    value: 4.25,
    unit: "degC",
    quality: "valid" as const,
    source: "unit-test",
    equipment_id: "K106",
    channel_id: "106-03",
    alarm: null,
    raw_value: 43,
    raw_status: null,
  };

  return {
    mode: "live",
    status: "live",
    connectionState: "connected",
    samples: [sample],
    freshSamples: [sample],
    lastCapturedAt: sample.captured_at,
    selectedKeys: [],
    setSelectedKeys: vi.fn(),
    historyRange: "1h",
    setHistoryRange: vi.fn(),
    historyWindow: null,
    historySamples: [],
    historyStatus: "idle",
    historySnapshotAt: null,
    historyError: null,
    rejectedFutureSamples: 0,
    error: null,
    retry: vi.fn(),
    retryHistory: vi.fn(),
  };
}

function modelWithChart(): LiveTelemetryModel {
  const telemetry = model();
  const sample = telemetry.samples[0];
  const to = new Date(sample.captured_at);
  const from = new Date(to.getTime() - 60 * 60_000);
  const selectedKey = [sample.node_id, sample.equipment_id, sample.channel_id, sample.metric, sample.unit]
    .map((part) => encodeURIComponent(part))
    .join("|");

  return {
    ...telemetry,
    selectedKeys: [selectedKey],
    historyWindow: { from, to },
    historySamples: [sample],
    historyStatus: "ready",
    historySnapshotAt: to.toISOString(),
  };
}

function appearsBefore(left: Element, right: Element): boolean {
  return Boolean(left.compareDocumentPosition(right) & Node.DOCUMENT_POSITION_FOLLOWING);
}

it("finds authorized channel names and shows them in the selected chart context", async () => {
  const telemetry = modelWithChart();
  render(<LiveTelemetryExplorer telemetry={telemetry} organizationId="lab-org" />);

  const chart = screen.getByTestId("live-selected-context");
  expect(await within(chart).findByText(/Подача повітря/)).toBeVisible();
  // #1852: the commissioned equipment name leads; the technical IDs stay in the tooltip
  // #1852: the chip is the sensor name with its unit; device and technical IDs stay in the tooltip
  expect(within(chart).getByText(/Подача повітря · °C/)).toBeVisible();
  expect(within(chart).queryByText(/K106 ·/)).not.toBeInTheDocument();
  expect(within(chart).getByTitle("XR75 камера 106 · K106 · 106-03 · temperature.probe")).toBeVisible();

  const search = screen.getByPlaceholderText("Назва датчика, прилад або технічний ID");
  fireEvent.change(search, { target: { value: "подача" } });
  expect(screen.getAllByTestId("live-channel-row")).toHaveLength(1);
  fireEvent.change(search, { target: { value: "невідоме ім'я" } });
  expect(screen.queryByTestId("live-channel-row")).not.toBeInTheDocument();
  expect(telemetry.setSelectedKeys).not.toHaveBeenCalled();
});

describe("LiveTelemetryExplorer embedded in a cabinet (#2023)", () => {
  it("shows no global Live parts and offers only the cabinet's own sensors", () => {
    const telemetry = model();
    const key = [telemetry.samples[0].node_id, "K106", "106-03", "temperature.probe", "degC"]
      .map((part) => encodeURIComponent(part))
      .join("|");
    render(<LiveTelemetryExplorer telemetry={telemetry} embedded selectableKeys={[key]} />);

    expect(screen.queryByRole("heading", { name: "Графіки" })).not.toBeInTheDocument();
    expect(screen.queryByPlaceholderText("Назва датчика, прилад або технічний ID")).not.toBeInTheDocument();
    expect(screen.queryByTestId("live-inventory-panel")).not.toBeInTheDocument();
    const selection = screen.getByTestId("embedded-sensor-selection");
    expect(selection).toHaveTextContent("Датчики на графіку: 0 із 1");
    expect(within(selection).getByTestId("live-channel-picker")).toBeInTheDocument();
  });

  it("has no sensor selection when the host gives no scope", () => {
    render(<LiveTelemetryExplorer telemetry={model()} embedded />);
    expect(screen.queryByTestId("embedded-sensor-selection")).not.toBeInTheDocument();
    expect(screen.queryByTestId("live-channel-picker")).not.toBeInTheDocument();
  });
});

describe("LiveTelemetryExplorer address state", () => {
  it("writes its conditions to the address without asking the router for a navigation", () => {
    const replaceState = vi.spyOn(window.history, "replaceState");
    try {
      render(<LiveTelemetryExplorer telemetry={model()} />);
      // opening the page normalises the address once
      expect(replaceState).toHaveBeenLastCalledWith(null, "", "/live?workspace=explorer");

      fireEvent.change(screen.getByRole("textbox", { name: "Пошук" }), { target: { value: "K106" } });

      expect(replaceState).toHaveBeenLastCalledWith(null, "", "/live?workspace=explorer&search=K106");
      // one write per change, and never a navigation: several at once reloaded the page and lost the text
      expect(replaceState).toHaveBeenCalledTimes(2);
      expect(navigationState.replace).not.toHaveBeenCalled();
      expect(screen.getByRole("textbox", { name: "Пошук" })).toHaveValue("K106");
    } finally {
      replaceState.mockRestore();
    }
  });
});

describe("LiveTelemetryExplorer progressive filtering", () => {
  it("keeps search visible, remembers hidden advanced selections and clears all filter conditions", () => {
    const telemetry = model();
    render(<LiveTelemetryExplorer telemetry={telemetry} />);
    const search = screen.getByPlaceholderText("Назва датчика, прилад або технічний ID");
    const expand = screen.getByRole("button", { name: /Додаткові фільтри/ });
    const node = screen.getByLabelText("Вузол");

    expect(search).toBeVisible();
    expect(screen.getByRole("textbox", { name: "Пошук" })).toBe(search);
    expect(expand).toHaveAttribute("aria-expanded", "false");
    expect(node).not.toBeVisible();
    fireEvent.change(search, { target: { value: "K106" } });
    expect(screen.getByText(/Активних умов: 1 · Обрано для графіка: 0/)).toBeVisible();

    fireEvent.click(expand);
    expect(expand).toHaveAttribute("aria-expanded", "true");
    expect(node).toBeVisible();
    fireEvent.change(node, { target: { value: "edge-01" } });
    expect(screen.getByText(/Активних умов: 2 · Обрано для графіка: 0/)).toBeVisible();

    fireEvent.click(expand);
    expect(expand).toHaveAttribute("aria-expanded", "false");
    expect(node).not.toBeVisible();
    fireEvent.click(expand);
    expect(node).toHaveValue("edge-01");
    fireEvent.click(screen.getByRole("button", { name: "Очистити" }));
    expect(screen.getByText(/Активних умов: 0 · Обрано для графіка: 0/)).toBeVisible();
    expect(node).toHaveValue("all");
    expect(search).toHaveValue("");
    expect(telemetry.setHistoryRange).not.toHaveBeenCalled();
    expect(telemetry.setSelectedKeys).not.toHaveBeenCalled();
  });

  it("expands active advanced filters from a shared URL and leaves acquisition untouched", () => {
    navigationState.search = "workspace=explorer&node=edge-01&quality=valid";
    const telemetry = model();
    render(<LiveTelemetryExplorer telemetry={telemetry} />);
    const expand = screen.getByRole("button", { name: /Додаткові фільтри/ });
    expect(expand).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByLabelText("Вузол")).toHaveValue("edge-01");
    expect(screen.getByLabelText("Якість")).toHaveValue("valid");
    expect(screen.getByText(/Активних умов: 2/)).toBeVisible();
    fireEvent.click(expand);
    expect(screen.getByLabelText("Якість")).not.toBeVisible();
    expect(screen.getByText(/Активних умов: 2/)).toBeVisible();
    expect(telemetry.retry).not.toHaveBeenCalled();
    expect(telemetry.setHistoryRange).not.toHaveBeenCalled();
  });
});

describe("LiveTelemetryExplorer graph-first composition", () => {
  it("shows only evidenced Waveshare channel modes", () => {
    const telemetry = model();
    const sample = {
      ...telemetry.samples[0],
      source: "waveshare-analog-input-8ch-b-v3",
      metric: "analog.input",
      unit: "uA",
      value: 12000,
      raw_status: 3,
    };
    telemetry.samples = [sample];
    telemetry.freshSamples = [sample];
    const { rerender } = render(<LiveTelemetryExplorer telemetry={telemetry} />);
    expect(screen.getByText("Останній режим: 4–20 мА")).toBeVisible();
    expect(screen.getByText("12 мА")).toBeVisible();
    rerender(
      <LiveTelemetryExplorer
        telemetry={{ ...telemetry, samples: [{ ...sample, quality: "unknown", value: 0 }], freshSamples: [] }}
      />,
    );
    expect(screen.getByText("Останній режим: 4–20 мА")).toBeVisible();
    expect(screen.getByText("0 мА")).toBeVisible();
    rerender(
      <LiveTelemetryExplorer
        telemetry={{
          ...telemetry,
          samples: [{ ...sample, quality: "communication_error", value: null }],
          freshSamples: [],
        }}
      />,
    );
    expect(screen.queryByText("Останній режим: 4–20 мА")).not.toBeInTheDocument();
  });

  it("places the canonical chart before filters and inventory in reading and focus order", () => {
    render(<LiveTelemetryExplorer telemetry={model()} />);

    const chart = screen.getByTestId("live-primary-chart");
    const filters = screen.getByTestId("live-filter-panel");
    const inventory = screen.getByTestId("live-inventory-panel");

    expect(appearsBefore(chart, filters)).toBe(true);
    expect(appearsBefore(filters, inventory)).toBe(true);

    const liveRange = within(chart).getByRole("button", { name: "Наживо" });
    const search = screen.getByPlaceholderText("Назва датчика, прилад або технічний ID");
    const compare = screen.getByRole("checkbox", { name: /Порівнювати/ });

    expect(appearsBefore(liveRange, search)).toBe(true);
    expect(appearsBefore(search, compare)).toBe(true);
    expect(within(chart).getByText("Жодного каналу не обрано")).toBeVisible();
    expect(within(chart).getByText("Оберіть датчики для графіка")).toBeVisible();
    expect(inventory.querySelector("table")).not.toBeNull();
  });
});

describe("LiveTelemetryExplorer viewport semantics", () => {
  it("keeps reset in Live Follow while manual zoom still pauses the view", () => {
    const telemetry = modelWithChart();
    const setHistoryRange = telemetry.setHistoryRange as ReturnType<typeof vi.fn>;
    render(<LiveTelemetryExplorer telemetry={telemetry} />);

    expect(screen.getByText("Стеження наживо", { exact: true })).toBeVisible();
    fireEvent.click(screen.getByTestId("mock-reset-view"));
    expect(screen.getByText("Стеження наживо", { exact: true })).toBeVisible();
    expect(setHistoryRange).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId("mock-manual-zoom"));
    expect(screen.getByText("Призупинений перегляд", { exact: true })).toBeVisible();

    fireEvent.click(screen.getByTestId("mock-reset-view"));
    expect(screen.getByText("Стеження наживо", { exact: true })).toBeVisible();
    expect(setHistoryRange).not.toHaveBeenCalled();
  });
});

describe("Live channel selection shortcut", () => {
  it("moves keyboard focus from the empty chart to channel search without selecting or requesting history", () => {
    const telemetry = model();
    render(<LiveTelemetryExplorer telemetry={telemetry} />);
    const chart = screen.getByTestId("live-primary-chart");
    fireEvent.click(within(chart).getByRole("button", { name: "Обрати датчики" }));
    expect(screen.getByPlaceholderText("Назва датчика, прилад або технічний ID")).toHaveFocus();
    expect(telemetry.setSelectedKeys).not.toHaveBeenCalled();
    expect(telemetry.setHistoryRange).not.toHaveBeenCalled();
  });
  it("keeps the channel-change action next to an existing chart", () => {
    render(<LiveTelemetryExplorer telemetry={modelWithChart()} />);
    fireEvent.click(
      within(screen.getByTestId("live-primary-chart")).getByRole("button", { name: "Змінити датчики" }),
    );
    expect(screen.getByPlaceholderText("Назва датчика, прилад або технічний ID")).toHaveFocus();
  });
});

describe("responsive Live inventory", () => {
  it("keeps one comparison control and collapsed technical details per channel", () => {
    const telemetry = model();
    render(<LiveTelemetryExplorer telemetry={telemetry} />);
    const row = screen.getByTestId("live-channel-row");
    const checkbox = within(row).getByRole("checkbox", { name: /^Порівнювати / });
    expect(within(row).getAllByRole("checkbox")).toHaveLength(1);
    expect(row.querySelector("details")).not.toHaveAttribute("open");
    expect(within(row).getByText("Деталі каналу")).toBeVisible();
    expect(row.querySelector("time")).toHaveAttribute("datetime", telemetry.samples[0].captured_at);
    fireEvent.click(checkbox);
    expect(telemetry.setSelectedKeys).toHaveBeenCalledWith(["edge-01|K106|106-03|temperature.probe|degC"]);
  });
  it.each([
    ["valid", "Застарілі дані"],
    ["sensor_error", "Помилка датчика"],
    ["communication_error", "Помилка зв’язку"],
    ["unknown", "Невідомий стан"],
  ] as const)("retains truthful %s state and null values", (quality, state) => {
    const telemetry = model();
    telemetry.samples = [
      {
        ...telemetry.samples[0],
        captured_at: new Date(0).toISOString(),
        value: null,
        quality,
        alarm: "high",
      },
    ];
    render(<LiveTelemetryExplorer telemetry={telemetry} />);
    const row = screen.getByTestId("live-channel-row");
    expect(within(row).getByText(state)).toBeVisible();
    expect(within(row).getByText("—")).toBeVisible();
    expect(within(row).getByText("Вище межі")).toBeVisible();
  });
});

it("exposes stable inventory loading readiness until an empty snapshot settles", () => {
  const telemetry = model();
  telemetry.status = "connecting";
  telemetry.samples = [];
  const { rerender } = render(<LiveTelemetryExplorer telemetry={telemetry} />);
  expect(screen.getByTestId("live-inventory-loading")).toBeVisible();
  rerender(<LiveTelemetryExplorer telemetry={{ ...telemetry, status: "live" }} />);
  expect(screen.queryByTestId("live-inventory-loading")).not.toBeInTheDocument();
  expect(screen.getByText("Каналів не знайдено")).toBeVisible();
});

describe("LiveTelemetryExplorer partial history reply (acceptance A6)", () => {
  it("marks a chart drawn from some of the selected series as still loading", () => {
    const telemetry: LiveTelemetryModel = {
      ...modelWithChart(),
      historyStatus: "loading",
      historyProgress: { loaded: 1, total: 3 },
    };
    render(<LiveTelemetryExplorer telemetry={telemetry} organizationId="lab-org" />);

    const workspace = screen.getByTestId("live-chart-workspace");
    expect(workspace).toHaveAttribute("data-history-progress", "1/3");
    expect(within(workspace).getByText(/Завантажено каналів: 1 з 3/)).toBeVisible();
  });

  it("never shows the series that did load when another series of the request failed", () => {
    // the history loader rejects the whole request when one series fails (history-reliability.test.ts);
    // the explorer then names the failure and offers a retry instead of a chart missing that series
    const retryHistory = vi.fn();
    const telemetry: LiveTelemetryModel = {
      ...modelWithChart(),
      historyStatus: "error",
      historyProgress: null,
      historyError: new Error("HTTP 503"),
      retryHistory,
    };
    render(<LiveTelemetryExplorer telemetry={telemetry} organizationId="lab-org" />);

    expect(screen.queryByTestId("live-chart-workspace")).not.toBeInTheDocument();
    expect(screen.getByText("Не вдалося завантажити історію")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: /Повторити завантаження історії/ }));
    expect(retryHistory).toHaveBeenCalledTimes(1);
  });
});
