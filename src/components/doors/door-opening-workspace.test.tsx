import { fireEvent, render, screen, waitFor, cleanup } from "@testing-library/react";
import { beforeEach, afterEach, expect, it, vi } from "vitest";
import { DEFAULT_PROGRAM } from "@/lib/sessions/door-program";
import { DoorOpeningWorkspace } from "./door-opening-workspace";

const mock = vi.hoisted(() => ({
  rights: ["dashboard.read", "sessions.manage", "sessions.operate"],
  send: vi.fn(),
}));
vi.mock("@/components/dashboard/platform-account-boundary", () => ({
  usePlatformAccount: () => {
    const membership = { organizationId: "org", permissions: mock.rights, roles: [] };
    return {
      operationPending: false,
      security: {
        mode: "live",
        state: "ready",
        membership,
        session: { identity: { id: "test" }, memberships: [membership] },
      },
    };
  },
}));
vi.mock("@/lib/sessions/api-client", () => ({
  createSessionCredentialProvider: () => async () => ({ accessToken: "synthetic", organizationId: "org" }),
}));
const fixture = {
  online: true,
  editable: true,
  lightReady: true,
  light: false,
  wifi: "Test",
  modbus: true,
  version: "abcd",
  state: "READY",
  seen: 1700000000,
  program: DEFAULT_PROGRAM,
};
const answer = (patch = {}) => ({ ok: true, json: async () => ({ ...fixture, ...patch }) });
beforeEach(() => {
  mock.rights = ["dashboard.read", "sessions.manage", "sessions.operate"];
  mock.send.mockReset().mockResolvedValue(answer());
  vi.stubGlobal("fetch", mock.send);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
it("edits a paired stand without creating or selecting a session", async () => {
  render(<DoorOpeningWorkspace />);
  const count = await screen.findByTestId("door-count");
  expect(screen.queryByText("Сесії випробувань")).toBeNull();
  expect(screen.queryByText("Створити сесію")).toBeNull();
  fireEvent.change(count, { target: { value: "4" } });
  fireEvent.click(screen.getByTestId("door-debug"));
  fireEvent.click(screen.getByText("Застосувати на стенді"));
  await waitFor(() => expect(mock.send.mock.calls.some((c) => c[1].method === "POST")).toBe(true));
  const posted = mock.send.mock.calls.find((c) => c[1].method === "POST")!;
  expect(posted[0]).toBe("/doors/link");
  expect(JSON.parse(posted[1].body)).toMatchObject({
    type: "program",
    version: "abcd",
    value: { door_count: 4, review: { debug_10x: true } },
  });
  expect(mock.send.mock.calls.every((c) => c[0] === "/doors/link")).toBe(true);
});
it("keeps light actions explicit and respects a cancelled choice", async () => {
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
  render(<DoorOpeningWorkspace />);
  await screen.findByTestId("door-count");
  fireEvent.click(screen.getByText("Увімкнути"));
  expect(confirm).toHaveBeenCalledOnce();
  expect(mock.send.mock.calls.every((c) => c[1].method !== "POST")).toBe(true);
  confirm.mockReturnValue(true);
  fireEvent.click(screen.getByText("Увімкнути"));
  await waitFor(() => expect(mock.send.mock.calls.some((c) => c[1].method === "POST")).toBe(true));
  const posted = mock.send.mock.calls.find((c) => c[1].method === "POST")!;
  expect(JSON.parse(posted[1].body)).toMatchObject({ type: "light", value: true, version: "abcd" });
});
it("rejects stale edits after a change at the kiosk", async () => {
  render(<DoorOpeningWorkspace />);
  fireEvent.change(await screen.findByTestId("door-count"), { target: { value: "4" } });
  mock.send.mockResolvedValue(answer({ version: "other" }));
  fireEvent.click(screen.getByText("Оновити"));
  await screen.findByText(/На стенді змінилися/);
  expect((screen.getByText("Застосувати на стенді").closest("button") as HTMLButtonElement).disabled).toBe(
    true,
  );
});
it.each([{ lightReady: false, editable: false }, { online: false }])(
  "blocks output when unavailable %j",
  async (patch) => {
    mock.send.mockResolvedValue(answer(patch));
    render(<DoorOpeningWorkspace />);
    await waitFor(() => expect(mock.send).toHaveBeenCalled());
    expect((screen.getByText("Увімкнути") as HTMLButtonElement).disabled).toBe(true);
  },
);
it("does not give configuration editors implicit light access", async () => {
  mock.rights = ["dashboard.read", "sessions.manage"];
  render(<DoorOpeningWorkspace />);
  await screen.findByTestId("door-count");
  expect((screen.getByText("Увімкнути") as HTMLButtonElement).disabled).toBe(true);
});
