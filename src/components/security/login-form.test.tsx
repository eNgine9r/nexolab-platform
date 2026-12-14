import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  replace: vi.fn(),
  signIn: vi.fn(),
}));
vi.mock("@/features/security/login-navigation", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/features/security/login-navigation")>()),
  replaceAfterLogin: state.replace,
}));
vi.mock("@/features/security/auth-runtime", () => ({ signInWithPassword: state.signIn }));
vi.mock("@/lib/telemetry/runtime-config", () => ({
  getTelemetryRuntimeConfig: () => ({ mode: "live", apiBaseUrl: "http://localhost:8082" }),
}));

import { LoginForm } from "./login-form";

beforeEach(() => {
  state.replace.mockReset();
  state.signIn.mockReset();
  state.signIn.mockResolvedValue({ ok: true });
  localStorage.clear();
  sessionStorage.clear();
});

function fillCredentials() {
  fireEvent.change(screen.getByLabelText("Логін або email"), { target: { value: "operator" } });
  fireEvent.change(screen.getByLabelText("Пароль", { exact: true }), {
    target: { value: "unit-test-password" },
  });
}

describe("operator login form", () => {
  it("keeps local sign-in independent of Google and hides diagnostics", async () => {
    state.signIn.mockRejectedValueOnce(new Error("AUTH_FAILURE https://internal.invalid"));
    state.signIn.mockResolvedValueOnce({ ok: false, message: "AUTH_FAILURE https://internal.invalid" });
    render(<LoginForm />);
    expect(screen.getByRole("heading", { name: "Вхід оператора" })).toBeVisible();
    expect(screen.queryByText(/Google|RBAC|backend|API/)).toBeNull();
    fillCredentials();
    for (let attempt = 0; attempt < 2; attempt++) {
      fireEvent.click(screen.getByRole("button", { name: "Увійти" }));
      await expect(screen.findByRole("alert")).resolves.toHaveTextContent("Не вдалося увійти.");
      expect(document.body.textContent).not.toMatch(/internal|AUTH_FAILURE/);
      expect(state.replace).not.toHaveBeenCalled();
    }
  });

  it("shows the pending signal only while the real submission is outstanding", async () => {
    const pending = Promise.withResolvers<{ ok: false; status: number }>();
    state.signIn.mockReturnValueOnce(pending.promise);
    render(<LoginForm />);
    fillCredentials();
    const submit = screen.getByRole("button", { name: "Увійти" });
    fireEvent.click(submit);
    expect(submit).toBeDisabled();
    expect(submit).toHaveAccessibleName("Перевірка…");
    expect(submit.querySelector('svg[aria-hidden="true"]')).not.toBeNull();
    fireEvent.click(submit);
    expect(state.signIn).toHaveBeenCalledOnce();
    pending.resolve({ ok: false, status: 401 });
    await screen.findByRole("alert");
    expect(submit).toBeEnabled();
    expect(submit.querySelector("svg")).toBeNull();
    expect(submit).toHaveAccessibleName("Увійти");
  });

  it("temporarily reveals the same password through a non-submit accessible button", () => {
    render(<LoginForm returnTo="/settings" />);
    fillCredentials();
    const password = screen.getByLabelText("Пароль", { exact: true });
    const toggle = screen.getByRole("button", { name: "Показати пароль" });
    expect(password).toHaveAttribute("type", "password");
    expect(password).toHaveAttribute("autocomplete", "current-password");
    expect(toggle).toHaveAttribute("type", "button");
    expect(toggle).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(toggle);
    expect(password).toHaveAttribute("type", "text");
    expect(password).toHaveValue("unit-test-password");
    expect(toggle).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(screen.getByRole("button", { name: "Приховати пароль" }));
    expect(password).toHaveAttribute("type", "password");
    expect(state.signIn).not.toHaveBeenCalled();
    expect(Object.keys(localStorage)).toEqual([]);
    expect(Object.keys(sessionStorage)).toEqual([]);
  });

  it("returns to the protected local destination after successful authentication", async () => {
    const destination = "/reports?session=example#protocol";
    render(<LoginForm returnTo={destination} />);
    fillCredentials();
    fireEvent.click(screen.getByRole("button", { name: "Показати пароль" }));
    fireEvent.click(screen.getByRole("button", { name: "Увійти" }));
    await waitFor(() => expect(state.replace).toHaveBeenCalledWith(destination));
    expect(state.signIn).toHaveBeenCalledWith("http://localhost:8082", "operator", "unit-test-password");
    expect(screen.getByLabelText("Пароль", { exact: true })).toHaveAttribute("type", "password");
  });

  it.each([undefined, "https://example.com", "//example.com", "/login?returnTo=/reports"])(
    "uses Overview for an absent or unsafe destination: %s",
    async (returnTo) => {
      render(<LoginForm returnTo={returnTo} />);
      fillCredentials();
      fireEvent.click(screen.getByRole("button", { name: "Увійти" }));
      await waitFor(() => expect(state.replace).toHaveBeenCalledWith("/"));
    },
  );

  it("retains return intent after a rejected login and navigates only after successful retry", async () => {
    state.signIn.mockResolvedValueOnce({ ok: false, status: 401 });
    const destination = "/settings?tab=general#display";
    render(<LoginForm returnTo={destination} />);
    fillCredentials();
    fireEvent.click(screen.getByRole("button", { name: "Увійти" }));
    await expect(screen.findByRole("alert")).resolves.toHaveTextContent("Перевірте логін і пароль.");
    expect(state.replace).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Увійти" }));
    await waitFor(() => expect(state.replace).toHaveBeenCalledWith(destination));
  });
});
