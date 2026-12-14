import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { standFilter } from "@/features/test-sessions/door-journal";
import { loadDoorStand } from "./door-stand-history";
import { SessionTemperatureHistory } from "./session-temperature-history";

const account = vi.hoisted(() => ({
  org: "11111111-1111-4111-8111-111111111111",
  permissions: ["telemetry.read"],
  id: "user-a",
}));
vi.mock("@/components/dashboard/platform-account-boundary", () => ({
  usePlatformAccount: () => ({
    security: {
      state: "ready",
      mode: "live",
      session: { identity: { id: account.id } },
      membership: { organizationId: account.org, permissions: account.permissions },
    },
  }),
}));
vi.mock("@/components/dashboard/overview-chart-panel", () => ({
  OverviewChartPanel: () => <div>Перший вимір</div>,
}));
vi.mock("@/lib/sessions/api-client", () => ({
  createSessionCredentialProvider: (organizationId: string) => async () => ({
    organizationId,
    accessToken: null,
  }),
}));

const start = "2026-12-14T08:00:00Z";
const range = { fromMs: Date.parse(start), toMs: Date.parse(start) + 3600000 };
const session = { id: "session-a", organization_id: account.org, state: "completed" as const };
const view = (id = session.id) => (
  <SessionTemperatureHistory session={{ ...session, id }} samples={[]} historyWindow={range} />
);
const snapshot = JSON.stringify({
  cycles: { door1: 162, door2: 0, door3: 0, door4: 0, door5: 0, door6: 0 },
  events: [
    { door: "door1", action: "open", timestamp: "14/12/26 08:00:00" },
    { door: "door1", action: "close", timestamp: "14/12/26 09:00:00" },
  ],
});
const row = {
  ...standFilter(account.org),
  event_id: "sample",
  node_id: "stand-01",
  captured_at: start,
  unit: "state",
  channel_id: "door1",
  value: 1,
  quality: "valid",
  source: "iso23953-journal",
  raw_status: null,
  raw_value: null,
  alarm: null,
};
function page(offset: number) {
  return Response.json({
    items: [row],
    limit: 1000,
    offset,
    count: 1,
    next_offset: offset === 0 ? 1 : null,
    snapshot_at: "2026-12-14T12:00:00Z",
  });
}
async function expand() {
  const details = screen.getByTestId("door-stand");
  fireEvent.click(screen.getByText("Стенд дверей"));
  return screen.findByTestId("stand-zone").then(() => details);
}
function selectFile(text: string) {
  const file = new File([text], "cycles.json");
  fireEvent.change(screen.getByTestId("stand-zone"), { target: { value: "UTC" } });
  fireEvent.change(screen.getByLabelText("Обрати cycles.json"), { target: { files: [file] } });
}
afterEach(() => {
  account.permissions = ["telemetry.read"];
  account.id = "user-a";
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("session door comparison", () => {
  it("requires telemetry permission and verified matching organization", () => {
    account.permissions = [];
    const ui = render(view());
    expect(screen.queryByTestId("door-stand")).toBeNull();
    account.permissions = ["telemetry.read"];
    ui.rerender(
      <SessionTemperatureHistory
        session={{ ...session, organization_id: "other" }}
        samples={[]}
        historyWindow={range}
      />,
    );
    expect(screen.queryByTestId("door-stand")).toBeNull();
  });
  it("keeps files local, restricts the interval, drops invalid replacements and clears on account or session change", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    const ui = render(view());
    await expand();
    selectFile(snapshot);
    await screen.findByText("162");
    expect(screen.getByText(/Поза сесією · 1/)).toBeVisible();
    expect(screen.getByText(/Немає підтверджених вимірювань/)).toBeVisible();
    selectFile("{");
    await screen.findByRole("alert");
    expect(screen.queryByText("162")).toBeNull();
    selectFile(snapshot);
    await screen.findByText("162");
    account.id = "user-b";
    ui.rerender(view());
    expect(screen.queryByText("162")).toBeNull();
    await expand();
    selectFile(snapshot);
    await screen.findByText("162");
    ui.rerender(view("session-b"));
    expect(screen.queryByTestId("door-timeline")).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });
  it("keeps an open archive when the first sample arrives and flags identical commands within one second", async () => {
    const ui = render(view());
    await expand();
    const repeated = { door: "door1", action: "open", timestamp: "14/12/26 08:06:32" };
    const data = JSON.parse(snapshot);
    data.events.push(repeated, repeated);
    selectFile(JSON.stringify(data));
    await screen.findByText("162");
    expect(screen.queryByText(/Від попередньої команди/)).toBeNull();
    expect(screen.getByText(/Кілька однакових команд/)).toBeVisible();
    const sample = {
      ...row,
      channel_id: "106-01",
      equipment_id: "K106",
      source: "xjp60d",
      node_id: "edge-01",
      metric: "temperature.probe",
      quality: "valid" as const,
      unit: "degC",
      captured_at: "2026-12-14T08:06:34Z",
      value: 2.5,
    };
    ui.rerender(<SessionTemperatureHistory session={session} samples={[sample]} historyWindow={range} />);
    expect(screen.getByText("Перший вимір")).toBeVisible();
    expect(screen.getByText("162")).toBeVisible();
    expect(screen.getByText("+2 с")).toBeVisible();
  });
  it("uses authenticated history for only the selected stand, pins snapshot, deduplicates and handles denied access", async () => {
    vi.stubEnv("NEXT_PUBLIC_NEXOLAB_DATA_MODE", "live");
    vi.stubEnv("NEXT_PUBLIC_NEXOLAB_API_BASE_URL", "same-origin");
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(page(0))
      .mockResolvedValueOnce(page(1))
      .mockResolvedValueOnce(new Response(null, { status: 403 }));
    vi.stubGlobal("fetch", fetch);
    const signal = new AbortController().signal;
    await expect(loadDoorStand("node/+", account.org, range, signal)).rejects.toThrow();
    expect(fetch).not.toHaveBeenCalled();
    render(view());
    await expand();
    fireEvent.change(screen.getByPlaceholderText("door-stand-01"), { target: { value: "stand-01" } });
    fireEvent.click(screen.getByText("З вузла"));
    await screen.findByTestId("door-timeline");
    expect(screen.getByText(/Команди за період сесії · 1/)).toBeVisible();
    expect(fetch).toHaveBeenCalledTimes(2);
    const [path, options] = fetch.mock.calls[1];
    const url = new URL(path);
    expect(url.pathname).toBe("/api/v1/telemetry/history");
    expect(url.searchParams.get("equipment_id")).toBe(row.equipment_id);
    expect(url.searchParams.get("node_id")).toBe("stand-01");
    expect(url.searchParams.get("snapshot_at")).toBe("2026-12-14T12:00:00Z");
    expect(options.method).toBe("GET");
    expect(options.headers.get("X-Organization-ID")).toBe(account.org);
    fireEvent.click(screen.getByText("З вузла"));
    await waitFor(() => expect(screen.getByRole("alert")).toBeVisible());
    expect(screen.queryByTestId("door-timeline")).toBeNull();
  });
});
