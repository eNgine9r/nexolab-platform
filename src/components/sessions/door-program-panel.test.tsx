import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_PROGRAM, doorTiming, isDoorProgram } from "@/lib/sessions/door-program";
import type { LaboratorySession } from "@/lib/sessions/types";
import { DoorProgramPanel } from "./door-program-panel";

const mock = vi.hoisted(() => ({
  permissions: [] as string[],
  send: vi.fn(),
  fetch: vi.fn(),
  refresh: vi.fn(),
  release: vi.fn(),
}));
vi.mock("@/components/dashboard/platform-account-boundary", () => ({
  usePlatformAccount: () => ({
    beginOperation: () => mock.release,
    security: {
      membership: { organizationId: "org" },
      session: {
        identity: { id: "engineer" },
        memberships: [{ organizationId: "org", permissions: mock.permissions }],
      },
    },
  }),
}));
vi.mock("./use-door-kiosk", () => ({
  useDoorKiosk: (org: string) => ({ status: org ? "ready" : "unavailable", send: mock.send }),
}));
vi.mock("@/lib/sessions/api-client", async (original) => {
  const api = await original<typeof import("@/lib/sessions/api-client")>();
  return {
    ...api,
    createSessionApiClient: () => new api.SessionApiClient("https://lab.test", { fetch: mock.fetch }),
  };
});
const mt = { ...DEFAULT_PROGRAM, mode: "MT" as const };
const session = (p: unknown = mt, version = 1): LaboratorySession => ({
  id: "sample",
  organization_id: "org",
  session_number: "LAB-32",
  lock_version: version,
  state: "draft",
  node_id: "edge-01",
  title: "Lab",
  customer: null,
  test_object: "Cabinet",
  model: null,
  serial_number: null,
  standard: null,
  method: null,
  operator_id: null,
  responsible_engineer_id: null,
  current_stage_id: null,
  active_config_snapshot_id: null,
  active_limit_version: null,
  prepared_at: null,
  started_at: null,
  paused_at: null,
  completed_at: null,
  cancelled_at: null,
  archived_at: null,
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
  metadata_payload: p === null ? { custom: "preserved" } : { iso23953_door_program: p, custom: "preserved" },
});
function panel(s: LaboratorySession, offline = false) {
  return <DoorProgramPanel session={s} busy={false} offline={offline} refresh={mock.refresh} />;
}
const change = (id: string, value: string) => fireEvent.change(screen.getByTestId(id), { target: { value } });
beforeEach(() => {
  vi.clearAllMocks();
  mock.fetch.mockReset();
  mock.permissions = ["dashboard.read", "sessions.manage", "sessions.operate"];
});
describe("stand timing and validation", () => {
  it("accounts for the per-door motion and startup from the upstream controller", () => {
    expect(doorTiming(mt)).toMatchObject({ period: 392, nominal: 360, hold: 15, startupMinutes: 14 });
    expect(doorTiming(DEFAULT_PROGRAM)).toMatchObject({ period: 614, nominal: 600, hold: 6 });
    expect(doorTiming({ ...mt, door_count: 1 }).period).toBe(360);
    expect(
      doorTiming({ ...DEFAULT_PROGRAM, door_count: 5, door_open_time_sec: 0.7, door_close_time_sec: 0.9 })
        .period,
    ).toBe(630.4);
  });
  it("rejects invalid values, extra keys and coercion", () => {
    for (const patch of [
      { mode: "mt" },
      { door_count: "1" },
      { door_count: 0 },
      { door_count: 6 },
      { door_count: 1.5 },
      { door_close_time_sec: 0.12 },
      { door_open_time_sec: -1 },
      { door_close_time_sec: 61 },
      { door_open_time_sec: Infinity },
      { door_open_time_sec: NaN },
      { test_duration_hours: 169 },
      { test_duration_hours: 0 },
      { debug: true },
      { schedule_enabled: false },
    ]) {
      expect(isDoorProgram({ ...mt, ...patch })).toBe(false);
    }
    expect(
      isDoorProgram({
        ...mt,
        door_count: 5,
        door_open_time_sec: 0,
        door_close_time_sec: 60,
        test_duration_hours: 168,
      }),
    ).toBe(true);
  });
});
describe("saved programmes", () => {
  it("writes only the five fields and expected version and does not transmit on save", async () => {
    mock.fetch.mockResolvedValueOnce(Response.json(session(mt, 2)));
    render(panel(session(null)));
    change("door-count", "6");
    expect(screen.getByTestId("door-save")).toBeDisabled();
    change("door-count", "3");
    change("door-mode", "MT");
    expect(screen.getByText("392 с")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("door-save"));
    await screen.findByText(/Збережено в NEXOLAB · версія сесії 2/);
    expect(mock.fetch).toHaveBeenCalledOnce();
    const [url, init] = mock.fetch.mock.calls[0];
    expect(url).toBe("https://lab.test/api/v1/sessions/sample");
    expect(init.method).toBe("PATCH");
    expect(JSON.parse(init.body)).toEqual({ expected_lock_version: 1, door_program: mt });
    expect(mock.send).not.toHaveBeenCalled();
    expect(mock.release).toHaveBeenCalledOnce();
  });
  it("does not trust an old server which ignored the new fields", async () => {
    render(panel(session(null)));
    mock.fetch.mockResolvedValueOnce(Response.json(session(null)));
    fireEvent.click(screen.getByTestId("door-save"));
    await screen.findByText(/Версію програми не підтверджено/);
    expect(screen.queryByTestId("door-send")).toBeNull();
  });
  it("does not replace a local edit on a background update or clear a changed version", () => {
    const view = render(panel(session()));
    fireEvent.click(screen.getByText("Прибрати із сесії"));
    expect(screen.getByText("Підтвердити вилучення")).toBeInTheDocument();
    view.rerender(panel(session(mt, 2)));
    expect(screen.queryByText("Підтвердити вилучення")).toBeNull();
    change("door-duration", "18");
    view.rerender(panel(session(mt, 3)));
    expect(screen.getByTestId("door-duration")).toHaveValue(18);
    expect(screen.getByTestId("door-save")).toBeDisabled();
    expect(screen.getByTestId("door-send")).toBeDisabled();
    fireEvent.click(screen.getByText("Скинути зміни"));
    expect(screen.getByTestId("door-duration")).toHaveValue(12);
  });
  it("can clear the reviewed version explicitly", async () => {
    mock.fetch.mockResolvedValueOnce(Response.json(session(null, 2)));
    render(panel(session()));
    fireEvent.click(screen.getByText("Прибрати із сесії"));
    fireEvent.click(screen.getByText("Підтвердити вилучення"));
    await screen.findByText("Програму ще не збережено");
    expect(JSON.parse(mock.fetch.mock.calls[0][1].body)).toEqual({
      expected_lock_version: 1,
      door_program: null,
    });
  });
  it("hides controls outside the verified organization and for a viewer or a started session", () => {
    const view = render(panel({ ...session(), organization_id: "other" }));
    expect(screen.queryByTestId("door-program")).toBeNull();
    view.rerender(panel({ ...session(), state: "running" }));
    expect(screen.getByTestId("door-mode")).toBeDisabled();
    expect(screen.queryByTestId("door-send")).toBeNull();
    mock.permissions = ["dashboard.read"];
    view.rerender(panel(session()));
    expect(screen.queryByTestId("door-save")).toBeNull();
    expect(screen.queryByTestId("door-send")).toBeNull();
    view.rerender(panel(session(null)));
    expect(screen.queryByTestId("door-program")).toBeNull();
  });
  it("blocks explicit handoff on offline, unauthorized, changed or malformed data", async () => {
    const view = render(panel(session({ ...mt, debug: true })));
    expect(screen.queryByTestId("door-mode")).toBeNull();
    view.rerender(panel(session(), true));
    expect(screen.getByTestId("door-send")).toBeDisabled();
    view.rerender(panel(session()));
    for (const res of [
      Response.json({}, { status: 403 }),
      Response.json(session(mt, 2)),
      Response.json(session(DEFAULT_PROGRAM)),
      Response.json({ ...session(), organization_id: "another" }),
      Response.json({ ...session(), state: "running" }),
    ]) {
      mock.fetch.mockResolvedValueOnce(res);
      const count = mock.release.mock.calls.length;
      fireEvent.click(screen.getByTestId("door-send"));
      await waitFor(() => expect(mock.release).toHaveBeenCalledTimes(count + 1));
      expect(mock.send).not.toHaveBeenCalled();
    }
  });
  it("a permitted operator rechecks the current programme and sends only its narrow envelope", async () => {
    mock.permissions = ["dashboard.read", "sessions.operate"];
    mock.fetch.mockResolvedValueOnce(Response.json(session()));
    render(panel(session()));
    expect(screen.queryByTestId("door-save")).toBeNull();
    fireEvent.click(screen.getByTestId("door-send"));
    await waitFor(() => expect(mock.send).toHaveBeenCalledOnce());
    expect(mock.fetch).toHaveBeenCalledWith(
      "https://lab.test/api/v1/sessions/sample/door-program",
      expect.objectContaining({ method: "GET", cache: "no-store" }),
    );
    expect(mock.send).toHaveBeenCalledWith({
      session_id: "sample",
      organization_id: "org",
      session_number: "LAB-32",
      lock_version: 1,
      program: mt,
    });
  });
});
