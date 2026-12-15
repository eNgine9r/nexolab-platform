import { StrictMode } from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import GoogleLoginPage from "@/app/login/google/page";
import {
  getSecurityCredentials,
  GOOGLE_HANDOFF_KEY,
  SECURITY_CREDENTIALS_UPDATED_EVENT,
  SELECTED_ORGANIZATION_KEY,
  setSecurityCredentials,
} from "@/features/security/security-session";

const replace = vi.hoisted(() => vi.fn());
vi.mock("@/features/security/login-navigation", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/features/security/login-navigation")>()),
  replaceAfterLogin: replace,
}));

const request = vi.fn<typeof fetch>();
const bindingKey = "nexolab.local-auth.browser-session-binding";
const tokenPair = {
  access_token: "access-after-handoff",
  refresh_token: "refresh-after-handoff",
  subject: "operator-2",
  session_id: "session-2",
  expires_in: 300,
  refresh_expires_in: 3600,
};

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_NEXOLAB_AUTH_PROVIDER", "local");
  vi.stubEnv("NEXT_PUBLIC_NEXOLAB_DATA_MODE", "live");
  vi.stubEnv("NEXT_PUBLIC_NEXOLAB_API_BASE_URL", "same-origin");
  vi.stubEnv("NEXT_PUBLIC_NEXOLAB_WEBSOCKET_URL", "same-origin");
  vi.stubGlobal("BroadcastChannel", undefined);
  vi.stubGlobal("fetch", request);
  history.replaceState(null, "", "/login/google?returnTo=//untrusted.invalid");
  sessionStorage.setItem("nexolab.local-auth.access-token", "old-access");
  sessionStorage.setItem("nexolab.local-auth.refresh-token", "old-refresh");
  localStorage.setItem(SELECTED_ORGANIZATION_KEY, "other-org");
  localStorage.setItem(bindingKey, JSON.stringify({ subject: "operator-1", sessionId: "session-1" }));
  setSecurityCredentials({ accessToken: "old-access", organizationId: "other-org" });
});

afterEach(() => {
  vi.useRealTimers();
  history.replaceState(null, "", "/");
  request.mockReset();
  replace.mockReset();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  localStorage.clear();
  sessionStorage.clear();
  setSecurityCredentials({ accessToken: null, organizationId: null });
});

function mount() {
  return render(
    <StrictMode>
      <GoogleLoginPage />
    </StrictMode>,
  );
}

describe("Google session handoff", () => {
  it("posts once in Strict Mode, resets scope and navigates to the fixed overview", async () => {
    request.mockResolvedValueOnce(Response.json(tokenPair));
    const updated = vi.fn();
    window.addEventListener(SECURITY_CREDENTIALS_UPDATED_EVENT, updated);
    try {
      mount();
      expect(screen.getByRole("status")).toHaveTextContent("Завершуємо вхід");
      await waitFor(() => expect(replace).toHaveBeenCalledWith("/"));
      expect(replace).toHaveBeenCalledOnce();
      expect(request).toHaveBeenCalledOnce();
      const [url, init] = request.mock.calls[0];
      expect(url).toBe("/api/v1/auth/google/session");
      expect(init).toMatchObject({
        method: "POST",
        credentials: "same-origin",
        mode: "same-origin",
        cache: "no-store",
        redirect: "error",
        referrerPolicy: "origin",
      });
      expect(init?.headers).toEqual({ Accept: "application/json", "X-Nexolab-SSO": "1" });
      expect(init?.body).toBeUndefined();
      expect(updated).toHaveBeenCalledOnce();
      expect(getSecurityCredentials()).toEqual({ accessToken: tokenPair.access_token, organizationId: null });
      expect(localStorage.getItem(SELECTED_ORGANIZATION_KEY)).toBeNull();
      expect(sessionStorage.getItem(GOOGLE_HANDOFF_KEY)).toBe("1");
      expect(sessionStorage.getItem("nexolab.local-auth.refresh-token")).toBe(tokenPair.refresh_token);
      expect(JSON.parse(localStorage.getItem(bindingKey)!)).toEqual({
        subject: "operator-2",
        sessionId: "session-2",
      });
      expect(JSON.stringify(localStorage)).not.toMatch(/access-after|refresh-after/);
    } finally {
      window.removeEventListener(SECURITY_CREDENTIALS_UPDATED_EVENT, updated);
    }
  });

  it.each([
    ["NEXT_PUBLIC_NEXOLAB_DATA_MODE", "demo"],
    ["NEXT_PUBLIC_NEXOLAB_AUTH_PROVIDER", "supabase"],
    ["NEXT_PUBLIC_NEXOLAB_API_BASE_URL", "https://other.invalid"],
    ["NEXT_PUBLIC_NEXOLAB_API_BASE_URL", "invalid"],
  ])("does not exchange for %s = %s", async (key, value) => {
    vi.stubEnv(key, value);
    mount();
    await expect(screen.findByRole("alert")).resolves.toHaveTextContent("Вхід через Google тут недоступний");
    expect(screen.getByRole("link")).toHaveAttribute("href", "/login");
    expect(request).not.toHaveBeenCalled();
    expect(sessionStorage.getItem("nexolab.local-auth.refresh-token")).toBe("old-refresh");
    expect(replace).not.toHaveBeenCalled();
  });

  it.each([
    [401, "Час для входу минув"],
    [403, "не має доступу до моніторингу"],
  ] as const)(
    "provides explicit account selection for %i without looping or reusing credentials",
    async (status, message) => {
      request.mockResolvedValueOnce(
        Response.json({ detail: { message: "internal API failure", code: "AUTH_ERROR" } }, { status }),
      );
      mount();
      await expect(screen.findByRole("alert")).resolves.toHaveTextContent(message);
      expect(document.body.textContent).not.toMatch(/internal|API|AUTH_ERROR|40[13]/);
      const form = screen.getByRole("button").closest("form");
      expect(form).toHaveAttribute("action", "/auth/google/switch");
      expect(form).toHaveAttribute("method", "post");
      expect(getSecurityCredentials()).toEqual({ accessToken: null, organizationId: null });
      expect(sessionStorage.getItem("nexolab.local-auth.refresh-token")).toBeNull();
      expect(sessionStorage.getItem("nexolab.local-auth.peer-adoption-blocked")).toBe("1");
      expect(localStorage.getItem(bindingKey)).toBeNull();
      expect(request).toHaveBeenCalledOnce();
      expect(replace).not.toHaveBeenCalled();
    },
  );

  it.each(["network", "unavailable", "invalid response"])(
    "permits an explicit retry after %s",
    async (cause) => {
      if (cause === "network") request.mockRejectedValueOnce(new Error("internal URL"));
      else if (cause === "unavailable")
        request.mockResolvedValueOnce(new Response("internal URL", { status: 503 }));
      else request.mockResolvedValueOnce(Response.json({ access_token: "partial" }));
      request.mockResolvedValueOnce(Response.json(tokenPair));
      mount();
      await expect(screen.findByRole("alert")).resolves.toHaveTextContent("Не вдалося завершити вхід");
      expect(document.body.textContent).not.toContain("internal URL");
      expect(sessionStorage.getItem(GOOGLE_HANDOFF_KEY)).toBeNull();
      if (cause !== "invalid response") {
        expect(localStorage.getItem(bindingKey)).toContain("session-1");
        expect(sessionStorage.getItem("nexolab.local-auth.refresh-token")).toBe("old-refresh");
      }
      expect(request).toHaveBeenCalledOnce();
      expect(replace).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole("button", { name: "Спробувати ще раз" }));
      await waitFor(() => expect(replace).toHaveBeenCalledWith("/"));
      expect(request).toHaveBeenCalledTimes(2);
    },
  );

  it("discards a late response after leaving the page", async () => {
    let finish!: (response: Response) => void;
    request.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    const page = mount();
    await waitFor(() => expect(request).toHaveBeenCalledOnce());
    page.unmount();
    expect(request.mock.calls[0][1]?.signal?.aborted).toBe(true);
    await act(async () => finish(Response.json(tokenPair)));
    expect(replace).not.toHaveBeenCalled();
    expect(sessionStorage.getItem("nexolab.local-auth.refresh-token")).toBe("old-refresh");
  });

  it("stops a stalled request and offers a manual retry", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    request.mockImplementationOnce(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")));
        }),
    );
    mount();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_001);
    });
    expect(screen.getByRole("button", { name: "Спробувати ще раз" })).toBeEnabled();
    expect(request).toHaveBeenCalledOnce();
    expect(replace).not.toHaveBeenCalled();
  });
});
