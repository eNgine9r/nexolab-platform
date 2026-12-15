import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { DeviceEntry, DeviceList } from "@/features/security/trusted-devices";

const API = "https://lab.example.test";
const state = vi.hoisted(() => ({
  load: vi.fn(),
  revoke: vi.fn(),
  revokeOthers: vi.fn(),
  remember: vi.fn(),
  supported: vi.fn(),
}));
vi.mock("@/features/security/trusted-devices", () => ({
  loadDeviceList: state.load,
  revokeDeviceEntry: state.revoke,
  revokeOtherDevices: state.revokeOthers,
}));
vi.mock("@/features/security/local-auth", () => ({
  rememberThisDevice: state.remember,
  deviceTrustSupported: state.supported,
}));
vi.mock("@/features/security/auth-runtime", () => ({
  createRuntimeCredentialProvider: () => () => ({ accessToken: "access", organizationId: "org-1" }),
}));

import { MyDevicesDialog } from "./my-devices-dialog";

const previousShowModal = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, "showModal");
const previousClose = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, "close");

const desk: DeviceEntry = {
  kind: "device",
  id: "11111111-1111-4111-8111-111111111111",
  browser: "Chrome",
  platform: "Windows",
  current: true,
  status: "active",
  lastActiveAt: "2026-12-15T09:00:00+00:00",
  trustedUntil: "2027-01-14T09:00:00+00:00",
};
const phone: DeviceEntry = {
  kind: "device",
  id: "22222222-2222-4222-8222-222222222222",
  browser: "Chrome",
  platform: "Android",
  current: false,
  status: "remembered",
  lastActiveAt: "2026-12-12T16:30:00+00:00",
  trustedUntil: "2027-01-11T16:30:00+00:00",
};
const shared: DeviceEntry = {
  kind: "session",
  id: "33333333-3333-4333-8333-333333333333",
  browser: null,
  platform: null,
  current: false,
  status: "active",
  lastActiveAt: "2026-12-15T08:00:00+00:00",
  trustedUntil: null,
};

function list(items: DeviceEntry[], overrides: Partial<DeviceList> = {}): DeviceList {
  return {
    trustEnabled: true,
    trustDays: 30,
    currentRemembered: true,
    rememberAvailable: false,
    rememberUnavailableReason: "already_remembered",
    items,
    ...overrides,
  };
}

function open() {
  const onClose = vi.fn();
  const onCurrentEnded = vi.fn();
  render(
    <MyDevicesDialog
      apiBaseUrl={API}
      organizationId="org-1"
      onClose={onClose}
      onCurrentEnded={onCurrentEnded}
    />,
  );
  return { onClose, onCurrentEnded };
}

function row(title: string): HTMLElement {
  const item = screen.getByText(title).closest("li");
  if (!item) throw new Error(`row ${title} was not found`);
  return item;
}

beforeEach(() => {
  vi.clearAllMocks();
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
  state.load.mockResolvedValue({ ok: true, value: list([desk, phone, shared]) });
  state.revoke.mockResolvedValue({ ok: true, value: { current: false } });
  state.revokeOthers.mockResolvedValue({ ok: true, value: { ended: 2 } });
  state.remember.mockResolvedValue(null);
  state.supported.mockReturnValue(true);
});

afterEach(() => {
  cleanup();
  for (const [name, descriptor] of [
    ["showModal", previousShowModal],
    ["close", previousClose],
  ] as const) {
    if (descriptor) Object.defineProperty(HTMLDialogElement.prototype, name, descriptor);
    else Reflect.deleteProperty(HTMLDialogElement.prototype, name);
  }
});

describe("#2505 «Мої пристрої»", () => {
  it("lists every browser once with its status, last activity and trust limit", async () => {
    open();
    expect(screen.getByRole("status")).toHaveTextContent("Завантажуємо список");

    const items = await screen.findAllByRole("listitem");
    expect(items).toHaveLength(3);
    expect(screen.getByRole("heading", { name: "Мої пристрої" })).toBeVisible();
    expect(state.load).toHaveBeenCalledWith(API, expect.any(Function));

    const own = within(row("Chrome · Windows"));
    expect(own.getByText("Цей пристрій")).toBeVisible();
    expect(own.getByText("Активний зараз")).toBeVisible();
    expect(own.getByText(/^Остання активність: /)).toBeVisible();
    expect(own.getByText(/^Довіра діє до /)).toBeVisible();

    const remembered = within(row("Chrome · Android"));
    expect(remembered.queryByText("Цей пристрій")).toBeNull();
    expect(remembered.getByText("Запам’ятовано. Короткий сеанс завершено")).toBeVisible();

    const plain = within(row("Невідомий браузер · невідома система"));
    expect(plain.getByText("Активний сеанс. Пристрій не запам’ятовано")).toBeVisible();
    expect(plain.getByText(/^Без запам’ятовування/)).toBeVisible();
    // Identifiers and technical detail never reach the operator.
    expect(document.body.textContent).not.toMatch(/11111111|22222222|33333333|session|cookie|token/i);
  });

  it("ends another device and reloads the list without leaving the page", async () => {
    const { onCurrentEnded } = open();
    await screen.findAllByRole("listitem");
    state.load.mockResolvedValue({ ok: true, value: list([desk, shared]) });

    fireEvent.click(screen.getByRole("button", { name: "Завершити сеанс: Chrome · Android" }));

    await waitFor(() => expect(screen.queryByText("Chrome · Android")).toBeNull());
    expect(state.revoke).toHaveBeenCalledWith(API, expect.any(Function), phone);
    expect(state.load).toHaveBeenCalledTimes(2);
    expect(onCurrentEnded).not.toHaveBeenCalled();
  });

  it("leaves the protected page when the operator ends this very device", async () => {
    state.revoke.mockResolvedValue({ ok: true, value: { current: true } });
    const { onCurrentEnded } = open();
    await screen.findAllByRole("listitem");

    fireEvent.click(screen.getByRole("button", { name: "Завершити сеанс: Chrome · Windows (цей пристрій)" }));

    await waitFor(() => expect(onCurrentEnded).toHaveBeenCalledOnce());
    expect(state.revoke).toHaveBeenCalledWith(API, expect.any(Function), desk);
  });

  it("asks before signing out on all other devices and keeps this one", async () => {
    const { onCurrentEnded } = open();
    await screen.findAllByRole("listitem");

    fireEvent.click(screen.getByRole("button", { name: "Вийти на всіх інших пристроях" }));
    const question = screen.getByRole("alertdialog");
    expect(question).toHaveTextContent("Цей пристрій залишиться");
    expect(state.revokeOthers).not.toHaveBeenCalled();

    fireEvent.click(within(question).getByRole("button", { name: "Скасувати" }));
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(state.revokeOthers).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Вийти на всіх інших пристроях" }));
    state.load.mockResolvedValue({ ok: true, value: list([desk]) });
    fireEvent.click(screen.getByRole("button", { name: "Так, вийти на інших" }));

    expect(await screen.findByText("Сеанси на всіх інших пристроях завершено.")).toBeVisible();
    expect(state.revokeOthers).toHaveBeenCalledWith(API, expect.any(Function));
    await waitFor(() => expect(screen.getAllByRole("listitem")).toHaveLength(1));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Вийти на всіх інших пристроях" })).toBeDisabled(),
    );
    expect(screen.getByText("Chrome · Windows")).toBeVisible();
    expect(onCurrentEnded).not.toHaveBeenCalled();
  });

  it("says «Немає зв’язку» and retries on request without losing the dialog", async () => {
    state.load.mockResolvedValueOnce({ ok: false, reason: "offline" });
    const { onClose } = open();

    expect(await screen.findByRole("alert")).toHaveTextContent("Немає зв’язку.");
    fireEvent.click(screen.getByRole("button", { name: "Спробувати ще раз" }));

    expect(await screen.findAllByRole("listitem")).toHaveLength(3);
    expect(onClose).not.toHaveBeenCalled();
  });

  it("does not call an older server a lost connection", async () => {
    state.load.mockResolvedValue({ ok: false, reason: "not_found" });
    open();

    expect(await screen.findByText("Список пристроїв на цьому сервері ще недоступний.")).toBeVisible();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByRole("button", { name: "Спробувати ще раз" })).toBeNull();
  });

  it("reports a failed revocation instead of pretending it worked", async () => {
    state.revoke.mockResolvedValue({ ok: false, reason: "offline" });
    open();
    await screen.findAllByRole("listitem");

    fireEvent.click(screen.getByRole("button", { name: "Завершити сеанс: Chrome · Android" }));

    expect(await screen.findByText("Немає зв’язку. Сеанс не завершено, спробуйте ще раз.")).toBeVisible();
    expect(screen.getByText("Chrome · Android")).toBeVisible();
  });

  it("lets a freshly signed-in browser be remembered, and explains when it cannot", async () => {
    state.load.mockResolvedValue({
      ok: true,
      value: list([{ ...shared, current: true, browser: "Firefox", platform: "Linux" }], {
        currentRemembered: false,
        rememberAvailable: true,
        rememberUnavailableReason: null,
      }),
    });
    open();

    fireEvent.click(await screen.findByRole("button", { name: "Запам’ятати цей пристрій на 30 днів" }));

    expect(await screen.findByText("Цей пристрій запам’ятовано.")).toBeVisible();
    expect(state.remember).toHaveBeenCalledWith(API);
    cleanup();

    state.load.mockResolvedValue({
      ok: true,
      value: list([{ ...shared, current: true }], {
        currentRemembered: false,
        rememberAvailable: false,
        rememberUnavailableReason: "sign_in_too_old",
      }),
    });
    open();
    expect(await screen.findByText(/вийдіть і ввійдіть ще раз із позначкою/)).toBeVisible();
    expect(screen.queryByRole("button", { name: /Запам’ятати цей пристрій/ })).toBeNull();
    cleanup();

    // The list request carries no address. The page itself knows that it is not on an HTTPS entry.
    state.supported.mockReturnValue(false);
    state.load.mockResolvedValue({
      ok: true,
      value: list([{ ...shared, current: true }], {
        currentRemembered: false,
        rememberAvailable: true,
        rememberUnavailableReason: null,
      }),
    });
    open();
    expect(await screen.findByText(/лише за адресою з HTTPS/)).toBeVisible();
    expect(screen.queryByRole("button", { name: /Запам’ятати цей пристрій/ })).toBeNull();
    expect(state.supported).toHaveBeenCalledWith(API);
  });

  it("closes from its button and from Escape", async () => {
    const { onClose } = open();
    await screen.findAllByRole("listitem");

    fireEvent.click(screen.getByRole("button", { name: "Закрити список пристроїв" }));
    expect(onClose).toHaveBeenCalledOnce();

    fireEvent(screen.getByRole("dialog"), new Event("cancel", { cancelable: true }));
    expect(onClose).toHaveBeenCalledTimes(2);
  });
});
