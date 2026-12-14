import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { LaboratorySession } from "@/lib/sessions/types";
import { SESSION_HISTORY_MAX_PAGES } from "@/components/sessions/session-history-loader";
import { DoorEvidence } from "./door-evidence";

const mock = vi.hoisted(() => ({
  actor: "engineer",
  permissions: ["telemetry.read"],
  history: vi.fn(),
  create: vi.fn(),
  stand: vi.fn(),
}));
vi.mock("@/components/dashboard/platform-account-boundary", () => ({
  usePlatformAccount: () => ({
    security: {
      mode: "live",
      state: "ready",
      session: { identity: { id: mock.actor } },
      membership: { organizationId: "lab", permissions: mock.permissions },
    },
  }),
}));
vi.mock("@/lib/sessions/api-client", () => ({
  createSessionApiClient: (options: unknown) => {
    mock.create(options);
    return { historyTelemetry: mock.history };
  },
}));
vi.mock("@/components/sessions/door-stand-history", () => ({ loadDoorStand: mock.stand }));
vi.mock("@/components/dashboard/overview-chart-panel", () => ({
  OverviewChartPanel: ({ group }: { group: { scene: { series: { freshness: string }[] } } }) => (
    <div data-testid="series">{group.scene.series.map((s) => s.freshness).join(",")}</div>
  ),
}));

const start = "2025-07-01T11:00:00Z";
const end = "2025-07-01T13:00:00Z";
const session = {
  id: "A",
  organization_id: "lab",
  node_id: "edge-01",
  state: "completed",
  started_at: start,
  completed_at: end,
  cancelled_at: null,
} as LaboratorySession;
const sample = {
  event_id: "temperature-1",
  session_id: "A",
  node_id: "edge-01",
  equipment_id: "cabinet",
  channel_id: "106-01",
  metric: "temperature.probe",
  unit: "degC",
  captured_at: start,
  value: 4.2,
  quality: "valid",
  source: "xjp60d",
  raw_status: null,
  raw_value: null,
  alarm: null,
};

function view(overrides: Partial<LaboratorySession> = {}) {
  return <DoorEvidence session={{ ...session, ...overrides }} />;
}
function toggle() {
  fireEvent.click(screen.getByText("Журнал дверей і температура"));
}

beforeEach(() => {
  mock.actor = "engineer";
  mock.permissions = ["telemetry.read"];
  mock.create.mockReset();
  mock.history.mockReset().mockResolvedValue({ items: [sample], next_offset: null });
  mock.stand.mockReset().mockResolvedValue({ events: [], limited: false });
});

describe("door workspace evidence", () => {
  it("does not expose evidence or read data without a started session and telemetry access", () => {
    const ui = render(view({ organization_id: "other" }));
    expect(screen.queryByTestId("door-evidence")).toBeNull();
    ui.rerender(view({ state: "ready", started_at: null }));
    expect(screen.queryByTestId("door-evidence")).toBeNull();
    mock.permissions = [];
    ui.rerender(view());
    expect(screen.queryByTestId("door-evidence")).toBeNull();
    expect(mock.create).not.toHaveBeenCalled();
  });

  it("loads one scoped history on demand and reuses the historical chart and local comparison", async () => {
    const ui = render(view());
    expect(mock.create).not.toHaveBeenCalled();
    toggle();
    const zone = await screen.findByTestId("stand-zone", {}, { timeout: 5000 });
    expect(mock.create).toHaveBeenCalledExactlyOnceWith({
      organizationId: "lab",
      fetch: expect.any(Function),
    });
    expect(mock.history).toHaveBeenCalledExactlyOnceWith(
      "A",
      {
        from: new Date(start),
        to: new Date(end),
        limit: 1000,
        offset: 0,
      },
      expect.any(AbortSignal),
    );
    expect(screen.getByTestId("series")).toHaveTextContent("historical");
    expect(mock.stand).not.toHaveBeenCalled();
    fireEvent.change(zone, { target: { value: "UTC" } });
    const file = new File(
      [
        JSON.stringify({
          cycles: { door1: 24, door2: 0, door3: 0, door4: 0, door5: 0 },
          events: [{ door: "door1", action: "open", timestamp: "01/07/25 11:00:00" }],
        }),
      ],
      "cycles.json",
    );
    fireEvent.change(screen.getByLabelText("Обрати cycles.json"), { target: { files: [file] } });
    await screen.findByTestId("door-timeline");
    expect(screen.getByText("24")).toBeVisible();
    ui.rerender(view({ title: "Updated title" }));
    expect(mock.history).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Оновити історію" }));
    await waitFor(() => expect(mock.history).toHaveBeenCalledTimes(2));
    expect(screen.getByText("24")).toBeVisible();
    expect(mock.stand).not.toHaveBeenCalled();
    toggle();
    await waitFor(() => expect(screen.queryByTestId("door-timeline")).toBeNull());
  });

  it("allows manual stand retrieval even on an empty chart, keeping both intervals identical", async () => {
    mock.history.mockResolvedValueOnce({ items: [], next_offset: null });
    const recent = new Date(Date.now() - 3_600_000).toISOString();
    render(view({ state: "running", started_at: recent, completed_at: null }));
    toggle();
    await screen.findByTestId("session-temperature-history-empty");
    fireEvent.change(screen.getByPlaceholderText("door-stand-01"), { target: { value: "stand-02" } });
    fireEvent.click(screen.getByRole("button", { name: "З вузла" }));
    await screen.findByTestId("door-timeline");
    const query = mock.history.mock.calls[0][1];
    expect(mock.stand).toHaveBeenCalledExactlyOnceWith(
      "stand-02",
      "lab",
      {
        fromMs: Date.parse(recent),
        toMs: query.to.getTime(),
      },
      expect.any(AbortSignal),
    );
    expect(screen.queryByText(/запит кожні/)).toBeNull();
  });

  it("refuses invalid ranges before any API request", async () => {
    render(view({ completed_at: "2025-06-30T08:00:00Z" }));
    toggle();
    await screen.findByRole("alert");
    expect(mock.create).not.toHaveBeenCalled();
  });

  it("surfaces truncation at the shared page limit", async () => {
    mock.history.mockImplementation(async (_id, { offset }) => ({
      items: [sample],
      next_offset: offset + 1,
    }));
    render(view());
    toggle();
    await screen.findByText(/Досягнуто межі завантаження/);
    expect(mock.history).toHaveBeenCalledTimes(SESSION_HISTORY_MAX_PAGES);
  });

  it.each([
    { items: [{ ...sample, node_id: "other" }], next_offset: null },
    { items: [{ ...sample, captured_at: end }], next_offset: null },
    { items: [sample], next_offset: 0.5 },
  ])("stops after an out-of-scope row or malformed page", async (page) => {
    mock.history.mockResolvedValueOnce(page);
    render(view());
    toggle();
    await screen.findByRole("alert");
    expect(mock.history).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId("door-stand")).toBeNull();
  });

  it("rejects other session data, suppresses raw failure details and retries explicitly", async () => {
    mock.history
      .mockResolvedValueOnce({ items: [{ ...sample, session_id: "B" }], next_offset: null })
      .mockRejectedValueOnce(new Error("private error detail"));
    render(view());
    toggle();
    await screen.findByRole("alert");
    expect(screen.queryByTestId("door-stand")).toBeNull();
    const retry = screen.getByRole("button", { name: "Оновити історію" });
    fireEvent.click(retry);
    await screen.findByRole("alert");
    expect(screen.queryByText(/private error/)).toBeNull();
    fireEvent.click(retry);
    await screen.findByTestId("series");
    expect(mock.history).toHaveBeenCalledTimes(3);
  });

  it.each(["close", "session", "actor", "revoked"])(
    "aborts requests on %s and ignores late pages",
    async (action) => {
      let complete!: (page: unknown) => void;
      mock.history.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            complete = resolve;
          }),
      );
      const ui = render(view());
      toggle();
      await waitFor(() => expect(mock.history).toHaveBeenCalledTimes(1));
      const signal: AbortSignal = mock.history.mock.calls[0][2];
      if (action === "close") toggle();
      else if (action === "session") ui.rerender(view({ id: "B" }));
      else {
        if (action === "actor") mock.actor = "someone-else";
        else mock.permissions = [];
        ui.rerender(view());
      }
      await waitFor(() => expect(signal.aborted).toBe(true));
      await act(async () => complete({ items: [sample], next_offset: 1 }));
      expect(mock.history).toHaveBeenCalledTimes(1);
      expect(screen.queryByTestId("door-stand")).toBeNull();
      expect(screen.queryByRole("alert")).toBeNull();
    },
  );
});
