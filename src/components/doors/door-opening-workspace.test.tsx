import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_PROGRAM } from "@/lib/sessions/door-program";
import { DoorOpeningWorkspace } from "./door-opening-workspace";

const mock = vi.hoisted(() => ({
  user: "tech",
  org: "lab",
  mode: "live",
  permissions: [] as string[],
  pending: false,
  paired: "unavailable",
  list: vi.fn(),
  get: vi.fn(),
  save: vi.fn(),
  verify: vi.fn(),
  send: vi.fn(),
  begin: vi.fn(),
  client: vi.fn(),
}));
vi.mock("@/components/dashboard/platform-account-boundary", () => ({
  usePlatformAccount: () => {
    const membership = { organizationId: mock.org, permissions: mock.permissions, roles: [] };
    return {
      operationPending: mock.pending,
      beginOperation: mock.begin,
      security: {
        mode: mock.mode,
        state: "ready",
        membership,
        session: { identity: { id: mock.user }, memberships: [membership] },
      },
    };
  },
}));
vi.mock("@/lib/sessions/api-client", () => ({
  createSessionApiClient: (opts: unknown) => {
    mock.client(opts);
    return {
      listSessions: mock.list,
      getSession: mock.get,
      saveDoorProgram: mock.save,
      getDoorProgramForKiosk: mock.verify,
    };
  },
}));
vi.mock("@/components/sessions/use-door-kiosk", () => ({
  useDoorKiosk: (id: string) => ({ status: id ? mock.paired : "unavailable", send: mock.send }),
}));
vi.mock("@/components/sessions/session-wizard", () => ({
  SessionWizard: ({ onCreated }: { onCreated: (id: string) => void }) => (
    <button onClick={() => onCreated("new")}>Створити чернетку</button>
  ),
}));
const row = (id: string = "a", program = true) => ({
  id,
  organization_id: "lab",
  title: "Вітрина " + id,
  session_number: "LAB-" + id,
  test_object: "Об’єкт " + id,
  state: "draft",
  lock_version: 1,
  metadata_payload: program ? { iso23953_door_program: DEFAULT_PROGRAM } : {},
});
const page = { items: [row(), row("b", false)], next_offset: null };
const click = (id: string) => fireEvent.click(screen.getByTestId(id));
const change = (id: string, value: string) => fireEvent.change(screen.getByTestId(id), { target: { value } });
async function pick(id = "a") {
  fireEvent.click(await screen.findByTestId("door-target-" + id));
}
beforeEach(() => {
  vi.resetAllMocks();
  localStorage.clear();
  mock.user = "tech";
  mock.org = "lab";
  mock.mode = "live";
  mock.pending = false;
  mock.paired = "unavailable";
  mock.permissions = ["dashboard.read", "sessions.manage"];
  mock.list.mockResolvedValue(page);
  mock.get.mockImplementation(async (id: string) => row(id, id === "a"));
  mock.begin.mockReturnValue(vi.fn());
});
afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
});

describe("standalone door preparation", () => {
  it.each([
    ["live", ["dashboard.read"]],
    ["live", ["sessions.operate"]],
    ["demo", ["dashboard.read", "sessions.manage"]],
  ])("does not load session data without live workspace access (%s %o)", (mode, permissions) => {
    mock.mode = mode;
    mock.permissions = permissions;
    render(<DoorOpeningWorkspace />);
    expect(screen.queryByTestId("door-workspace")).toBeNull();
    expect(mock.client).not.toHaveBeenCalled();
  });

  it("saves only a validated private template then applies and persists it in two explicit steps", async () => {
    render(<DoorOpeningWorkspace />);
    await screen.findByTestId("door-target-a");
    expect(mock.get).not.toHaveBeenCalled();
    expect(mock.client).toHaveBeenCalledWith(expect.objectContaining({ organizationId: "lab" }));
    change("door-count", "7");
    expect(screen.getByTestId("door-save-template")).toBeDisabled();
    change("door-count", "4");
    click("door-save-template");
    const program = { ...DEFAULT_PROGRAM, door_count: 4 };
    const key = Object.keys(localStorage).find((k) => k.startsWith("nexolab.doors.template."))!;
    expect(JSON.parse(localStorage.getItem(key)!)).toEqual(program);
    await pick();
    expect(await screen.findByTestId("door-program")).toHaveAttribute("open");
    expect(screen.getByTestId("door-count")).toHaveValue(3);
    click("door-apply-template");
    expect(screen.getByTestId("door-count")).toHaveValue(4);
    expect(mock.save).not.toHaveBeenCalled();
    const result = { ...row(), lock_version: 2, metadata_payload: { iso23953_door_program: program } };
    mock.save.mockResolvedValueOnce(result);
    mock.get.mockResolvedValueOnce(result);
    click("door-save");
    await screen.findByText(/версія сесії 2/);
    expect(mock.save).toHaveBeenCalledWith("a", 1, program, expect.any(AbortSignal));
    expect(mock.send).not.toHaveBeenCalled();
    expect(screen.queryByTestId("door-send")).toBeNull();
  });
  it("guards a dirty template and an unsaved session when changing the target", async () => {
    const ask = vi.spyOn(window, "confirm").mockReturnValue(false);
    render(<DoorOpeningWorkspace />);
    change("door-duration", "8");
    await pick();
    expect(mock.get).not.toHaveBeenCalled();
    expect(screen.getByTestId("door-duration")).toHaveValue(8);
    ask.mockReturnValueOnce(true);
    await pick();
    await screen.findByTestId("door-program");
    change("door-count", "1");
    await pick("b");
    expect(mock.get).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("door-count")).toHaveValue(1);
    expect(ask).toHaveBeenCalledTimes(3);
  });
  it("ignores foreign preferences, malformed templates, unavailable storage and revoked roles", async () => {
    const view = render(<DoorOpeningWorkspace />);
    await screen.findByTestId("door-target-a");
    change("door-count", "2");
    click("door-save-template");
    const key = Object.keys(localStorage).find((k) => k.startsWith("nexolab.doors.template."))!;
    mock.user = "other";
    view.rerender(<DoorOpeningWorkspace />);
    expect(screen.getByTestId("door-count")).toHaveValue(3);
    mock.user = "tech";
    mock.org = "other";
    mock.list.mockResolvedValue({ items: [], next_offset: null });
    view.rerender(<DoorOpeningWorkspace />);
    expect(screen.getByTestId("door-count")).toHaveValue(3);
    mock.org = "lab";
    view.rerender(<DoorOpeningWorkspace />);
    expect(screen.getByTestId("door-count")).toHaveValue(2);
    mock.permissions = ["dashboard.read"];
    view.rerender(<DoorOpeningWorkspace />);
    expect(screen.queryByTestId("door-count")).toBeNull();
    localStorage.setItem(key, JSON.stringify({ ...DEFAULT_PROGRAM, door_count: 5, extras: true }));
    mock.permissions = ["dashboard.read", "sessions.manage"];
    view.rerender(<DoorOpeningWorkspace />);
    await screen.findByText("Сесій за цими умовами немає.");
    expect(screen.getByTestId("door-count")).toHaveValue(3);
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    click("door-save-template");
    expect(screen.getByRole("alert")).toHaveTextContent("Браузер не зберіг шаблон");
  });

  it("selects a newly created session without copying a template or leaving the workspace", async () => {
    render(<DoorOpeningWorkspace />);
    click("door-save-template");
    click("door-new");
    fireEvent.click(await screen.findByText("Створити чернетку"));
    await screen.findByTestId("door-program");
    expect(mock.get).toHaveBeenCalledWith("new", expect.any(AbortSignal));
    expect(mock.save).not.toHaveBeenCalled();
  });
  it("supports search, paging and server state changes without selecting a target", async () => {
    mock.list
      .mockResolvedValueOnce({ ...page, next_offset: 25 })
      .mockResolvedValueOnce({ items: [row("c")], next_offset: null });
    render(<DoorOpeningWorkspace />);
    await screen.findByTestId("door-target-a");
    const input = screen.getByRole("searchbox");
    fireEvent.change(input, { target: { value: "об’єкт b" } });
    expect(screen.queryByTestId("door-target-a")).toBeNull();
    expect(screen.getByTestId("door-target-b")).toBeVisible();
    fireEvent.change(input, { target: { value: "" } });
    fireEvent.click(screen.getByLabelText("Наступна сторінка"));
    await screen.findByTestId("door-target-c");
    expect(mock.list).toHaveBeenLastCalledWith(expect.objectContaining({ offset: 25 }), expect.anything());
    fireEvent.change(screen.getByLabelText("Стан сесії"), { target: { value: "draft" } });
    await screen.findByTestId("door-target-a");
    expect(mock.list).toHaveBeenLastCalledWith(
      expect.objectContaining({ offset: 0, state: "draft" }),
      expect.anything(),
    );
    expect(mock.get).not.toHaveBeenCalled();
  });
  it("discards late detail responses and keeps a failed refresh read-only", async () => {
    let resolve!: (value: unknown) => void;
    mock.get.mockImplementationOnce(
      () =>
        new Promise((r) => {
          resolve = r;
        }),
    );
    render(<DoorOpeningWorkspace />);
    await pick();
    const signal = mock.get.mock.calls[0][1];
    await pick("b");
    await screen.findByText("Програму ще не збережено");
    expect(signal.aborted).toBe(true);
    await act(async () => resolve(row()));
    expect(screen.getByText(/LAB-b ·/)).toBeVisible();
    mock.get.mockRejectedValueOnce(new Error("private"));
    fireEvent.click(screen.getByText("Оновити сесію"));
    await screen.findByText(/Немає підтвердження/);
    expect(screen.getByTestId("door-save")).toBeDisabled();
    expect(screen.queryByText("private")).toBeNull();
  });
  it("rejects crossed organization lists and mismatched details and permits retry", async () => {
    mock.list.mockResolvedValueOnce({ items: [{ ...row(), organization_id: "foreign" }], next_offset: null });
    mock.get.mockResolvedValueOnce(row("unexpected"));
    render(<DoorOpeningWorkspace />);
    await screen.findByText(/Не вдалося отримати сесії/);
    expect(screen.queryByTestId("door-target-a")).toBeNull();
    fireEvent.click(screen.getByLabelText("Оновити список сесій"));
    await pick();
    await screen.findByText(/Немає підтвердження/);
    expect(screen.queryByTestId("door-program")).toBeNull();
    fireEvent.click(screen.getByText("Оновити сесію"));
    await screen.findByTestId("door-program");
  });

  it("keeps one kiosk return and permits operators to transmit only a freshly checked saved version", async () => {
    mock.permissions = ["dashboard.read", "sessions.operate"];
    mock.paired = "ready";
    mock.verify.mockResolvedValueOnce(row());
    const view = render(<DoorOpeningWorkspace />);
    expect(screen.getByText("Повернутися на стенд")).toBeVisible();
    expect(screen.queryByTestId("door-save-template")).toBeNull();
    expect(screen.queryByTestId("door-new")).toBeNull();
    await pick("b");
    await screen.findByText(/програму не збережено/);
    expect(screen.queryByTestId("door-send")).toBeNull();
    await pick();
    await screen.findByTestId("door-send");
    expect(screen.getByTestId("door-mode")).toBeDisabled();
    expect(screen.queryByTestId("door-save")).toBeNull();
    click("door-send");
    await waitFor(() =>
      expect(mock.send).toHaveBeenCalledWith(
        expect.objectContaining({ session_id: "a", program: DEFAULT_PROGRAM }),
      ),
    );
    expect(mock.verify).toHaveBeenCalledWith("a", expect.any(AbortSignal));
    mock.paired = "received";
    view.rerender(<DoorOpeningWorkspace />);
    expect(screen.getByText(/Кіоск отримав версію 1/)).toBeVisible();
    expect(screen.getByTestId("door-target-b")).toBeDisabled();
    expect(screen.getAllByText("Повернутися на стенд")).toHaveLength(1);
  });
  it.each([true, false])(
    "preserves the frozen draft across a concurrent start (stored programme %s)",
    async (hasPlan) => {
      const id = hasPlan ? "a" : "b";
      render(<DoorOpeningWorkspace />);
      await pick(id);
      await screen.findByTestId("door-count");
      change("door-count", "5");
      mock.get.mockResolvedValueOnce({ ...row(id, hasPlan), state: "running", lock_version: 2 });
      fireEvent.click(screen.getByText("Оновити сесію"));
      await screen.findByText(/вашу локальну чернетку/);
      expect(screen.getByTestId("door-count")).toHaveValue(5);
      expect(screen.getByTestId("door-count")).toBeDisabled();
      expect(screen.queryByTestId("door-send")).toBeNull();
      expect(screen.queryByTestId("door-save")).toBeNull();
      fireEvent.click(screen.getByText("Скинути зміни"));
      if (hasPlan) expect(screen.getByTestId("door-count")).toHaveValue(3);
      else expect(screen.queryByTestId("door-program")).toBeNull();
      expect(mock.save).not.toHaveBeenCalled();
    },
  );
  it("exposes a past program read-only and gates historical data by permission", async () => {
    mock.get.mockResolvedValue({ ...row(), state: "completed", started_at: "2026-01-01T00:00:00Z" });
    const view = render(<DoorOpeningWorkspace />);
    await pick();
    expect(await screen.findByTestId("door-count")).toBeDisabled();
    expect(screen.queryByTestId("door-save")).toBeNull();
    expect(screen.queryByTestId("door-evidence")).toBeNull();
    mock.permissions.push("telemetry.read");
    view.rerender(<DoorOpeningWorkspace />);
    await pick();
    await screen.findByTestId("door-evidence");
  });
});
