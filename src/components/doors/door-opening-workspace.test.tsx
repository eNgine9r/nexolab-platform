import { act, fireEvent, render, screen, waitFor, cleanup } from "@testing-library/react";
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
  program: DEFAULT_PROGRAM,
};
const answer = (patch = {}) => ({
  ok: true,
  json: async () => ({ ...fixture, seen: Date.now() / 1000, ...patch }),
});
beforeEach(() => {
  mock.rights = ["dashboard.read", "sessions.manage", "sessions.operate"];
  mock.send.mockReset().mockResolvedValue(answer());
  vi.stubGlobal("fetch", mock.send);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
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

const now = 1_800_000_000;
const lightOn = () => screen.getByText("Увімкнути");
const posted = () => mock.send.mock.calls.filter(([, init]) => init.method === "POST");
async function mountWithClock() {
  vi.useFakeTimers({ now: now * 1000 });
  await act(async () => {
    render(<DoorOpeningWorkspace />);
  });
}
async function advance(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}
async function requestLight(post: () => Promise<unknown>) {
  vi.spyOn(window, "confirm").mockReturnValue(true);
  mock.send.mockImplementation((_url, init) => (init.method === "POST" ? post() : answer()));
  await mountWithClock();
  await act(async () => {
    fireEvent.click(lightOn());
  });
  expect(posted()).toHaveLength(1);
  return JSON.parse(posted()[0][1].body).id as string;
}

it.each([now - 7, now + 0.01, NaN, null, String(now)])(
  "does not treat an online flag as fresh with seen=%s",
  async (seen) => {
    mock.send.mockResolvedValue(answer({ seen }));
    await mountWithClock();
    expect(screen.getByText("Немає зв’язку")).toBeInTheDocument();
    expect(lightOn()).toBeDisabled();
    expect(screen.getByText("Застосувати на стенді")).toBeDisabled();
  },
);

it("uses the Pi's HTTP Date when the client clock is seven seconds behind", async () => {
  const piNow = now + 7;
  const headers = new Headers({ date: new Date(piNow * 1000).toUTCString() });
  mock.send.mockResolvedValueOnce({ ...answer({ seen: piNow + 0.25 }), headers });
  mock.send.mockResolvedValue({ ...answer({ seen: now }), headers });
  await mountWithClock();
  expect(lightOn()).toBeEnabled();
  await act(async () => {
    fireEvent.click(screen.getByText("Оновити"));
  });
  expect(screen.getByText("Немає зв’язку")).toBeInTheDocument();
  expect(lightOn()).toBeDisabled();
  expect(posted()).toHaveLength(0);
});

it("expires at the original timestamp even if the next poll repeats it", async () => {
  mock.send.mockResolvedValue(answer({ seen: now - 2 }));
  await mountWithClock();
  fireEvent.change(screen.getByTestId("door-count"), { target: { value: "4" } });
  await advance(4999);
  expect(mock.send).toHaveBeenCalledTimes(2);
  expect(lightOn()).toBeEnabled();
  expect(screen.getByText("Застосувати на стенді")).toBeEnabled();
  await advance(1);
  expect(screen.queryByText("На зв’язку")).toBeNull();
  expect(lightOn()).toBeDisabled();
  expect(screen.getByText("Застосувати на стенді")).toBeDisabled();
  expect(posted()).toHaveLength(0);
});

it("checks freshness after a blocking confirmation even before the expiry timer fires", async () => {
  await mountWithClock();
  vi.spyOn(window, "confirm").mockImplementation(() => {
    vi.setSystemTime((now + 7) * 1000);
    return true;
  });
  await act(async () => {
    fireEvent.click(lightOn());
  });
  expect(window.confirm).toHaveBeenCalledOnce();
  expect(posted()).toHaveLength(0);
});

it.each(["lost", 504, 503])(
  "reconciles uncertain delivery (%s) with a fresh matching receipt",
  async (status) => {
    const id = await requestLight(async () => {
      if (status === "lost") throw new TypeError("connection lost");
      return { status };
    });
    expect(lightOn()).toBeDisabled();
    expect(screen.getByText("Оновити")).toBeDisabled();
    fireEvent.click(lightOn());
    mock.send.mockResolvedValue(answer({ receipt: { id: "other", status: "applied" } }));
    await advance(1100);
    expect(lightOn()).toBeDisabled();
    const receipt = { id, status: "applied" };
    mock.send.mockResolvedValue(answer({ seen: now - 7, receipt, light: true }));
    await advance(1100);
    expect(screen.getByText("Оновити")).toBeDisabled();
    expect(screen.queryByText(/Контролер підтвердив/)).toBeNull();
    mock.send.mockResolvedValue(answer({ receipt, light: true }));
    await advance(1100);
    expect(screen.getByText(/Контролер підтвердив/)).toBeInTheDocument();
    expect(screen.getByText("Вимкнути")).toBeEnabled();
    expect(posted()).toHaveLength(1);
  },
);

it("keeps an uncertain command locked for 22 seconds without retrying", async () => {
  await requestLight(async () => ({ status: 504 }));
  await advance(21999);
  expect(lightOn()).toBeDisabled();
  await advance(1);
  expect(lightOn()).toBeEnabled();
  expect(screen.queryByText(/Контролер підтвердив/)).toBeNull();
  expect(posted()).toHaveLength(1);
});

it("releases the controls immediately on an explicit 409", async () => {
  await requestLight(async () => ({ status: 409 }));
  expect(screen.getByText(/Стан змінився/)).toBeInTheDocument();
  expect(lightOn()).toBeEnabled();
});

it("does not report success for an applied receipt with the wrong light value", async () => {
  const id = await requestLight(async () => ({ status: 503 }));
  mock.send.mockResolvedValue(answer({ receipt: { id, status: "applied" }, light: false }));
  await advance(1100);
  expect(screen.queryByText(/Контролер підтвердив/)).toBeNull();
  expect(posted()).toHaveLength(1);
});

it("ignores a late POST rejection after a matching receipt", async () => {
  const reply = Promise.withResolvers<{ status: number }>();
  const id = await requestLight(() => reply.promise);
  mock.send.mockResolvedValue(answer({ receipt: { id, status: "applied" }, light: true }));
  await advance(1100);
  expect(screen.getByText(/Контролер підтвердив/)).toBeInTheDocument();
  await act(async () => reply.resolve({ status: 409 }));
  expect(screen.getByText(/Контролер підтвердив/)).toBeInTheDocument();
  expect(posted()).toHaveLength(1);
});
