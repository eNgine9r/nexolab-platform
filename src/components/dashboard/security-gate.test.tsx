import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { SecurityGate } from "./security-gate";

vi.mock("next/navigation", () => ({ usePathname: () => window.location.pathname }));

beforeEach(() => {
  window.history.replaceState(null, "", "/");
});

const diagnostics = {
  apiOrigin: "http://192.168.1.50:8082",
  browserOrigin: "http://192.168.1.20:3000",
  endpointPath: "/api/v1/auth/session" as const,
  timeoutMs: 8_000,
  httpStatus: null,
};

describe("SecurityGate", () => {
  it("carries the protected path, query and fragment into login and follows route changes", async () => {
    const initial = "/settings?tab=general#display";
    window.history.replaceState(null, "", initial);
    const view = render(
      <SecurityGate
        state="unauthenticated"
        error="Потрібен вхід."
        errorCode={null}
        diagnostics={null}
        onRetry={() => undefined}
      />,
    );
    await waitFor(() =>
      expect(screen.getByRole("link", { name: "Увійти" })).toHaveAttribute(
        "href",
        `/login?returnTo=${encodeURIComponent(initial)}`,
      ),
    );
    const next = "/reports?session=example#protocol";
    window.history.replaceState(null, "", next);
    view.rerender(
      <SecurityGate
        state="unauthenticated"
        error="Потрібен вхід."
        errorCode={null}
        diagnostics={null}
        onRetry={() => undefined}
      />,
    );
    await waitFor(() =>
      expect(screen.getByRole("link", { name: "Увійти" })).toHaveAttribute(
        "href",
        `/login?returnTo=${encodeURIComponent(next)}`,
      ),
    );
  });

  it("does not create a nested login return loop", async () => {
    window.history.replaceState(null, "", "/login?returnTo=https%3A%2F%2Fexample.com");
    render(
      <SecurityGate
        state="unauthenticated"
        error="Потрібен вхід."
        errorCode={null}
        diagnostics={null}
        onRetry={() => undefined}
      />,
    );
    await waitFor(() =>
      expect(screen.getByRole("link", { name: "Увійти" })).toHaveAttribute("href", "/login"),
    );
  });

  it("keeps loading neutral without diagnostics, network details or actions", () => {
    render(
      <SecurityGate
        state="loading"
        error="Server error"
        errorCode={null}
        diagnostics={diagnostics}
        onRetry={vi.fn()}
      />,
    );
    expect(screen.getByRole("heading", { name: "Перевіряємо доступ" })).toBeVisible();
    expect(screen.getByRole("status")).toHaveTextContent("Перевіряємо доступ");
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.queryByRole("link")).toBeNull();
    expect(document.body.textContent).not.toMatch(/API|JWT|Server error|192\.168/);
  });

  it("keeps the same paused waves when the check ends and a retry starts", () => {
    const props = { error: null, errorCode: null, diagnostics: null, onRetry: vi.fn() };
    const view = render(<SecurityGate {...props} state="loading" />);
    const status = screen.getByRole("status");
    expect(status.querySelector("svg")).not.toBeNull();
    const toggle = view.container.querySelector("summary")!;
    fireEvent.click(toggle);
    expect(toggle.parentElement).toHaveAttribute("open");
    view.rerender(<SecurityGate {...props} state="error" />);
    expect(screen.getByRole("status")).toBe(status);
    expect(status).toHaveTextContent("Не вдалося перевірити доступ");
    expect(status.querySelector("svg")).toBeNull();
    expect(view.container.querySelector("summary")).toBe(toggle);
    fireEvent.click(screen.getByRole("button", { name: "Повторити перевірку" }));
    expect(props.onRetry).toHaveBeenCalledOnce();
    view.rerender(<SecurityGate {...props} state="loading" />);
    expect(screen.getByRole("status")).toBeVisible();
    expect(view.container.querySelector("details")).toHaveAttribute("open");
    fireEvent.click(toggle);
    expect(toggle.parentElement).not.toHaveAttribute("open");
  });

  it("offers a local sign-in without printing the server's 401 error", () => {
    render(
      <SecurityGate
        state="unauthenticated"
        error="Authorization bearer token is required"
        errorCode="AUTHENTICATION_REQUIRED"
        diagnostics={{ ...diagnostics, httpStatus: 401 }}
        onRetry={vi.fn()}
      />,
    );
    expect(screen.getByRole("heading", { name: "Потрібен вхід до системи" })).toBeVisible();
    expect(screen.getByRole("link", { name: "Увійти" })).toHaveAttribute("href", "/login");
    expect(document.body.textContent).not.toMatch(
      /Google|API|401|HTTP|AUTHENTICATION_REQUIRED|Authorization|192\.168/,
    );
  });

  it("offers explicit Google continuation when automatic navigation is blocked", () => {
    render(
      <SecurityGate
        state="unauthenticated"
        error={null}
        errorCode="GOOGLE_SIGN_IN_REQUIRED"
        diagnostics={{ ...diagnostics, httpStatus: 401 }}
        onRetry={vi.fn()}
      />,
    );
    expect(screen.getByRole("link", { name: "Продовжити з Google" })).toHaveAttribute(
      "href",
      "/login/google",
    );
    expect(document.body.textContent).not.toMatch(/401|HTTP|GOOGLE_SIGN_IN_REQUIRED|192\.168/);
  });

  it("#2505 keeps the open page in the Google continuation link", async () => {
    window.history.replaceState(null, "", "/live?workspace=explorer&range=24h#temperature");
    try {
      render(
        <SecurityGate
          state="unauthenticated"
          error={null}
          errorCode="GOOGLE_SIGN_IN_REQUIRED"
          diagnostics={{ ...diagnostics, httpStatus: 401 }}
          onRetry={vi.fn()}
        />,
      );
      await waitFor(() =>
        expect(screen.getByRole("link", { name: "Продовжити з Google" })).toHaveAttribute(
          "href",
          "/login/google?returnTo=%2Flive%3Fworkspace%3Dexplorer%26range%3D24h%23temperature",
        ),
      );
    } finally {
      window.history.replaceState(null, "", "/");
    }
  });

  it("#2505 asks for one confirmation when the entry gateway ended its own sign-in", () => {
    const reload = vi.fn();
    vi.stubGlobal(
      "window",
      new Proxy(window, {
        get(target, key) {
          return key === "location" ? { reload } : Reflect.get(target, key, target);
        },
      }),
    );
    try {
      render(
        <SecurityGate
          state="unauthenticated"
          error="Сеанс входу завершився."
          errorCode="GATEWAY_SIGN_IN_REQUIRED"
          diagnostics={null}
          onRetry={vi.fn()}
        />,
      );
      expect(screen.getByRole("status")).toHaveTextContent("Сеанс входу завершився");
      expect(screen.getByText("Підтвердьте вхід, щоб повернутися до цієї сторінки.")).toBeVisible();
      // One action that reloads this address. No password form and no link to another page.
      expect(screen.queryByRole("link")).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: "Продовжити" }));
      expect(reload).toHaveBeenCalledOnce();
      expect(document.body.textContent).not.toMatch(/Google|401|HTTP|GATEWAY_SIGN_IN_REQUIRED/);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("does not present a browser transport failure as an authorization denial", () => {
    render(
      <SecurityGate
        state="error"
        error="API NEXOLAB недоступний з цього браузера або поточний browser origin не дозволений CORS."
        errorCode="SESSION_API_UNREACHABLE_OR_ORIGIN_BLOCKED"
        diagnostics={diagnostics}
        onRetry={() => undefined}
      />,
    );

    // #2505: no answer is «Немає зв’язку» with a retry, never a sign-in link.
    expect(screen.getByRole("heading", { name: "Немає зв’язку" })).toBeVisible();
    expect(screen.getByRole("status")).toHaveTextContent("Спроба повториться автоматично");
    expect(screen.getByRole("button", { name: "Спробувати ще раз" })).toBeVisible();
    expect(screen.queryByRole("link")).toBeNull();
    expect(document.body.textContent).not.toMatch(/Доступ обмежено|API|CORS|http|192\.168|SESSION_/);
  });

  it("keeps a verified forbidden response as an authorization denial", () => {
    render(
      <SecurityGate
        state="forbidden"
        error="Поточний користувач не має доступу до вибраної організації."
        errorCode="ACCESS_DENIED"
        diagnostics={{ ...diagnostics, httpStatus: 403 }}
        onRetry={() => undefined}
      />,
    );

    expect(screen.getByRole("heading", { name: "Доступ обмежено" })).toBeVisible();
    expect(screen.getByRole("link", { name: "Змінити обліковий запис" })).toHaveAttribute("href", "/login");
    expect(document.body.textContent).not.toMatch(/403|HTTP|dashboard|ACCESS_DENIED|192\.168/);
  });

  it("retries the session bootstrap on operator request", () => {
    const onRetry = vi.fn();
    render(
      <SecurityGate
        state="error"
        error="API NEXOLAB не відповідає."
        errorCode="SESSION_REQUEST_TIMEOUT"
        diagnostics={diagnostics}
        onRetry={onRetry}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Спробувати ще раз" }));

    expect(onRetry).toHaveBeenCalledOnce();
  });

  it.each([
    ["SESSION_RESTORE_UNAVAILABLE", null, true],
    ["SESSION_API_ERROR", 503, true],
    ["SESSION_API_ERROR", 429, true],
    ["SESSION_API_ERROR", 400, false],
    ["INVALID_RESPONSE", 200, false],
    ["SESSION_MIXED_CONTENT", null, false],
  ] as const)("treats %s with status %s as a lost connection: %s", (errorCode, httpStatus, lost) => {
    render(
      <SecurityGate
        state="error"
        error="internal"
        errorCode={errorCode}
        diagnostics={{ ...diagnostics, httpStatus }}
        onRetry={() => undefined}
      />,
    );

    expect(screen.queryByRole("heading", { name: "Немає зв’язку" }) !== null).toBe(lost);
    expect(screen.getByRole("button").textContent).toBe(lost ? "Спробувати ще раз" : "Повторити перевірку");
    expect(screen.queryByRole("link")).toBeNull();
  });
});
