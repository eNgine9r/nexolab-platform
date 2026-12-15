import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const API = "https://lab.example.test";
const state = vi.hoisted(() => ({
  replace: vi.fn(),
  signIn: vi.fn(),
  policy: vi.fn(),
  supported: vi.fn(),
  unconfirmed: vi.fn(),
  settle: vi.fn(),
}));
vi.mock("@/features/security/login-navigation", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/features/security/login-navigation")>()),
  replaceAfterLogin: state.replace,
}));
vi.mock("@/features/security/auth-runtime", () => ({ signInWithPassword: state.signIn }));
vi.mock("@/features/security/local-auth", () => ({
  deviceTrustSupported: state.supported,
  loadDeviceTrustPolicy: state.policy,
  isSignOutUnconfirmed: state.unconfirmed,
  settlePendingSignOut: state.settle,
}));
vi.mock("@/lib/telemetry/runtime-config", () => ({
  getTelemetryRuntimeConfig: () => ({ mode: "live", apiBaseUrl: "https://lab.example.test" }),
}));

import { LoginForm } from "./login-form";

const HINT = "Вмикайте лише на особистому ПК або телефоні.";

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("NEXT_PUBLIC_NEXOLAB_AUTH_PROVIDER", "local");
  state.signIn.mockResolvedValue({ ok: true });
  state.policy.mockResolvedValue({ enabled: true, trustDays: 30 });
  state.supported.mockReturnValue(true);
  state.unconfirmed.mockReturnValue(false);
  state.settle.mockResolvedValue(true);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

function fillCredentials() {
  fireEvent.change(screen.getByLabelText("Логін або email"), { target: { value: "operator" } });
  fireEvent.change(screen.getByLabelText("Пароль", { exact: true }), {
    target: { value: "unit-test-password" },
  });
}

function rememberBox() {
  return screen.findByRole("checkbox", { name: /Запам’ятати цей пристрій на 30 днів/ });
}

describe("#2505 remembering this device at sign-in", () => {
  it("offers the choice switched off, with the personal-device hint", async () => {
    render(<LoginForm returnTo="/live?range=24h" />);
    const box = await rememberBox();

    expect(box).not.toBeChecked();
    expect(box).toBeEnabled();
    expect(box).toHaveAccessibleDescription(HINT);
    expect(state.policy).toHaveBeenCalledWith(API, expect.anything());

    fillCredentials();
    fireEvent.click(screen.getByRole("button", { name: "Увійти" }));

    await waitFor(() => expect(state.replace).toHaveBeenCalledWith("/live?range=24h"));
    // Without the tick the sign-in is exactly the ordinary one.
    expect(state.signIn).toHaveBeenCalledWith(API, "operator", "unit-test-password");
  });

  it("sends the choice only when the operator ticks it", async () => {
    render(<LoginForm />);
    const box = await rememberBox();
    fireEvent.click(box);
    expect(box).toBeChecked();
    fillCredentials();

    fireEvent.click(screen.getByRole("button", { name: "Увійти" }));

    await waitFor(() => expect(state.replace).toHaveBeenCalledWith("/"));
    expect(state.signIn).toHaveBeenCalledWith(API, "operator", "unit-test-password", {
      rememberDevice: true,
    });
  });

  it("explains why remembering is unavailable on a plain-HTTP address", async () => {
    state.supported.mockReturnValue(false);
    render(<LoginForm />);
    const box = await rememberBox();

    expect(box).toBeDisabled();
    expect(box).not.toBeChecked();
    expect(box).toHaveAccessibleDescription(
      "Запам’ятати пристрій можна лише за адресою з HTTPS. Тут діє звичайний сеанс до закриття браузера.",
    );
    fillCredentials();
    fireEvent.click(screen.getByRole("button", { name: "Увійти" }));

    await waitFor(() => expect(state.replace).toHaveBeenCalled());
    expect(state.signIn).toHaveBeenCalledWith(API, "operator", "unit-test-password");
  });

  it.each([[{ enabled: false, trustDays: 0 }], [null]])(
    "does not offer the choice when the server policy is %o",
    async (policy) => {
      state.policy.mockResolvedValue(policy);
      render(<LoginForm />);

      await waitFor(() => expect(state.policy).toHaveBeenCalled());
      await Promise.resolve();
      expect(screen.queryByRole("checkbox")).toBeNull();
      expect(screen.getByRole("button", { name: "Увійти" })).toBeEnabled();
    },
  );

  it("uses the server's number of days in the label", async () => {
    state.policy.mockResolvedValue({ enabled: true, trustDays: 3 });
    render(<LoginForm />);

    expect(await screen.findByRole("checkbox", { name: /Запам’ятати цей пристрій на 3 дні/ })).toBeVisible();
  });

  it("says why the browser was not remembered and continues only on request", async () => {
    state.signIn.mockResolvedValue({ ok: true, deviceTrustNotice: "storage_blocked" });
    render(<LoginForm returnTo="/energy" />);
    fireEvent.click(await rememberBox());
    fillCredentials();

    fireEvent.click(screen.getByRole("button", { name: "Увійти" }));

    expect(await screen.findByRole("status")).toHaveTextContent("cookie заблоковано");
    expect(screen.getByRole("heading", { name: "Вхід виконано" })).toBeVisible();
    expect(state.replace).not.toHaveBeenCalled();
    expect(document.body.textContent).not.toMatch(/HttpOnly|__Host|token|API/);

    fireEvent.click(screen.getByRole("button", { name: "Продовжити" }));
    expect(state.replace).toHaveBeenCalledWith("/energy");
  });

  it("reports an unconfirmed sign-out until the server confirms the revocation", async () => {
    state.unconfirmed.mockReturnValue(true);
    const settled = Promise.withResolvers<boolean>();
    state.settle.mockReturnValue(settled.promise);
    render(<LoginForm />);

    expect(await screen.findByText(/сервер ще не підтвердив відкликання/)).toBeVisible();
    expect(state.settle).toHaveBeenCalledWith(API);

    settled.resolve(true);
    await waitFor(() => expect(screen.queryByText(/сервер ще не підтвердив відкликання/)).toBeNull());
  });

  it("keeps the notice when the server still does not answer", async () => {
    state.unconfirmed.mockReturnValue(true);
    state.settle.mockResolvedValue(false);
    render(<LoginForm />);

    expect(await screen.findByText(/Автоматичний вхід вимкнено/)).toBeVisible();
    await waitFor(() => expect(state.settle).toHaveBeenCalled());
    await Promise.resolve();
    expect(screen.getByText(/Автоматичний вхід вимкнено/)).toBeVisible();
  });

  it("asks the server nothing for another identity provider", async () => {
    vi.stubEnv("NEXT_PUBLIC_NEXOLAB_AUTH_PROVIDER", "supabase");
    render(<LoginForm />);

    await Promise.resolve();
    expect(state.policy).not.toHaveBeenCalled();
    expect(state.unconfirmed).not.toHaveBeenCalled();
    expect(screen.queryByRole("checkbox")).toBeNull();
  });
});
