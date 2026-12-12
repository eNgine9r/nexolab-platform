import { beginAccountOperation } from "@/features/security/account-operations";
import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import * as refrigerationCache from "@/features/refrigeration/refrigeration-structural-cache";
import {
  getSecurityCredentials,
  SECURITY_CREDENTIALS_INVALIDATED_EVENT,
  SECURITY_CREDENTIALS_UPDATED_EVENT,
  setSecurityCredentials,
} from "@/features/security/security-session";
import * as readModelCache from "@/lib/monitoring-read-model-cache";

const authState = vi.hoisted(() => ({
  apiBaseUrl: "https://api.example.test",
  signOut: vi.fn(),
  credentials: vi.fn(),
}));

vi.mock("@/lib/telemetry/runtime-config", () => ({
  getTelemetryRuntimeConfig: () => ({
    mode: "live",
    apiBaseUrl: authState.apiBaseUrl,
    websocketUrl: "wss://api.example.test/api/v1/telemetry/live",
  }),
}));

vi.mock("@/features/security/supabase-auth", () => ({
  createRuntimeCredentialProvider: () => authState.credentials,
  signOut: authState.signOut,
}));

import { useDashboardSecurity } from "./use-dashboard-security";

const sessionPayload = {
  authenticated: true,
  identity: {
    id: "identity-1",
    provider: "test-oidc",
    subject: "engineer-user",
    email: "engineer@example.test",
    display_name: "Engineer User",
  },
  memberships: [
    {
      organization_id: "org-1",
      organization_slug: "lab-one",
      organization_name: "Laboratory One",
      roles: ["engineer"],
      permissions: ["dashboard.read", "telemetry.read", "sessions.manage"],
    },
    {
      organization_id: "org-2",
      organization_slug: "lab-two",
      organization_name: "Laboratory Two",
      roles: ["viewer"],
      permissions: ["dashboard.read", "telemetry.read"],
    },
  ],
};

function sessionResponse(): Response {
  return new Response(JSON.stringify(sessionPayload), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

function mockNavigation() {
  const replace = vi.fn();
  const { origin, protocol } = window.location;
  vi.stubGlobal(
    "window",
    new Proxy(window, {
      get(target, key) {
        return key === "location" ? { origin, protocol, replace } : Reflect.get(target, key, target);
      },
    }),
  );
  return replace;
}

function googleRequiredResponse(status = 401) {
  return new Response(null, { status, headers: { "X-Nexolab-SSO": "required" } });
}

describe("useDashboardSecurity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    authState.apiBaseUrl = "https://api.example.test";
    readModelCache.clearAllMonitoringReadModels();
    refrigerationCache.clearAllRefrigerationStructuralCaches();
    window.localStorage.clear();
    window.sessionStorage.clear();
    setSecurityCredentials({ accessToken: null, organizationId: null });
    authState.credentials.mockResolvedValue({
      accessToken: "access-token",
      organizationId: null,
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => sessionResponse()),
    );
  });

  afterEach(() => {
    readModelCache.clearAllMonitoringReadModels();
    refrigerationCache.clearAllRefrigerationStructuralCaches();
    vi.unstubAllGlobals();
  });

  it("hands off a same-origin SSO challenge only once per tab until a verified session succeeds", async () => {
    authState.apiBaseUrl = window.location.origin;
    const replace = mockNavigation();
    const fetchMock = vi.fn(async () => googleRequiredResponse());
    vi.stubGlobal("fetch", fetchMock);
    const first = renderHook(() => useDashboardSecurity());
    await waitFor(() => expect(replace).toHaveBeenCalledExactlyOnceWith("/login/google"));
    expect(first.result.current.state).toBe("loading");
    first.unmount();

    const { result } = renderHook(() => useDashboardSecurity());
    await waitFor(() => expect(result.current.state).toBe("unauthenticated"));
    expect(result.current.errorCode).toBe("GOOGLE_SIGN_IN_REQUIRED");
    expect(replace).toHaveBeenCalledOnce();

    fetchMock.mockResolvedValueOnce(sessionResponse());
    act(() => result.current.retry());
    await waitFor(() => expect(result.current.state).toBe("ready"));
    act(() => result.current.retry());
    await waitFor(() => expect(replace).toHaveBeenCalledTimes(2));
  });

  it("offers manual sign-in instead of redirecting if tab storage is blocked", async () => {
    authState.apiBaseUrl = window.location.origin;
    const replace = mockNavigation();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => googleRequiredResponse()),
    );
    const blocked = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("denied", "SecurityError");
    });
    try {
      const { result } = renderHook(() => useDashboardSecurity());
      await waitFor(() => expect(result.current.state).toBe("unauthenticated"));
      expect(result.current.errorCode).toBe("GOOGLE_SIGN_IN_REQUIRED");
      expect(replace).not.toHaveBeenCalled();
    } finally {
      blocked.mockRestore();
    }
  });

  it.each([
    ["ordinary LAN 401", () => new Response(null, { status: 401 }), "unauthenticated"],
    ["403 with an SSO header", () => googleRequiredResponse(403), "forbidden"],
    ["server error", () => googleRequiredResponse(503), "error"],
    [
      "network error",
      () => {
        throw new TypeError("offline");
      },
      "error",
    ],
  ] as const)("does not redirect on %s", async (_scenario, response, expected) => {
    authState.apiBaseUrl = window.location.origin;
    const replace = mockNavigation();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => response()),
    );
    const { result } = renderHook(() => useDashboardSecurity());
    await waitFor(() => expect(result.current.state).toBe(expected));
    expect(result.current.errorCode).not.toBe("GOOGLE_SIGN_IN_REQUIRED");
    expect(replace).not.toHaveBeenCalled();
  });

  it("ignores SSO headers from another origin", async () => {
    const replace = mockNavigation();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => googleRequiredResponse()),
    );
    const { result } = renderHook(() => useDashboardSecurity());
    await waitFor(() => expect(result.current.state).toBe("unauthenticated"));
    expect(result.current.errorCode).toBe("AUTHENTICATION_REQUIRED");
    expect(replace).not.toHaveBeenCalled();
  });

  it("deduplicates the verified session across rapid route consumers", async () => {
    const fetchMock = vi.fn(async () => sessionResponse());
    vi.stubGlobal("fetch", fetchMock);

    const first = renderHook(() => useDashboardSecurity());
    const second = renderHook(() => useDashboardSecurity());

    await waitFor(() => {
      expect(first.result.current.state).toBe("ready");
      expect(second.result.current.state).toBe("ready");
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    first.unmount();
    second.unmount();
  });

  it("loads the verified session and switches only between returned memberships", async () => {
    window.localStorage.setItem("nexolab.selectedOrganizationId", "org-2");
    const clearReadModels = vi.spyOn(readModelCache, "clearAllMonitoringReadModels");
    const clearRefrigeration = vi.spyOn(refrigerationCache, "clearAllRefrigerationStructuralCaches");
    const { result } = renderHook(() => useDashboardSecurity());

    await waitFor(() => {
      expect(result.current.state).toBe("ready");
    });
    expect(result.current.membership?.organizationId).toBe("org-2");
    expect(result.current.errorCode).toBeNull();
    expect(result.current.diagnostics).toBeNull();
    expect(getSecurityCredentials()).toEqual({
      accessToken: "access-token",
      organizationId: "org-2",
    });

    act(() => {
      result.current.selectOrganization("org-1");
    });
    expect(result.current.membership?.organizationId).toBe("org-1");
    expect(getSecurityCredentials().organizationId).toBe("org-1");
    expect(clearReadModels).toHaveBeenCalledTimes(1);
    expect(clearRefrigeration).toHaveBeenCalledTimes(1);

    act(() => {
      result.current.selectOrganization("foreign-org");
    });
    expect(result.current.state).toBe("forbidden");
    expect(result.current.errorCode).toBe("ORGANIZATION_NOT_AVAILABLE");
    expect(result.current.error).toContain("відсутня");
  });

  it("rejects an explicitly selected organization that is not in the verified session", async () => {
    setSecurityCredentials({ accessToken: "access-token", organizationId: "foreign-org" });
    authState.credentials.mockResolvedValue({
      accessToken: "access-token",
      organizationId: "foreign-org",
    });

    const { result } = renderHook(() => useDashboardSecurity());

    await waitFor(() => {
      expect(result.current.state).toBe("forbidden");
    });
    expect(result.current.membership).toBeNull();
    expect(result.current.errorCode).toBe("ORGANIZATION_NOT_AVAILABLE");
    expect(result.current.error).toContain("відсутня");
  });

  it("retries with a fresh request after a browser transport failure", async () => {
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValueOnce(sessionResponse());
    vi.stubGlobal("fetch", fetchMock);

    const { result } = renderHook(() => useDashboardSecurity());

    await waitFor(() => {
      expect(result.current.state).toBe("error");
    });
    expect(result.current.errorCode).toBe("SESSION_API_UNREACHABLE_OR_ORIGIN_BLOCKED");
    expect(result.current.diagnostics).toMatchObject({
      apiOrigin: "https://api.example.test",
      browserOrigin: window.location.origin,
      endpointPath: "/api/v1/auth/session",
    });

    act(() => {
      result.current.retry();
    });

    expect(result.current.state).toBe("loading");
    expect(result.current.errorCode).toBeNull();
    expect(result.current.diagnostics).toBeNull();
    await waitFor(() => {
      expect(result.current.state).toBe("ready");
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("drops cached authenticated UI immediately when a peer invalidates credentials", async () => {
    window.localStorage.setItem("nexolab.selectedOrganizationId", "org-1");
    const clearReadModels = vi.spyOn(readModelCache, "clearAllMonitoringReadModels");
    const clearRefrigeration = vi.spyOn(refrigerationCache, "clearAllRefrigerationStructuralCaches");
    const { result } = renderHook(() => useDashboardSecurity());
    await waitFor(() => expect(result.current.state).toBe("ready"));

    clearReadModels.mockClear();
    clearRefrigeration.mockClear();
    act(() => {
      window.dispatchEvent(new Event(SECURITY_CREDENTIALS_INVALIDATED_EVENT));
    });

    expect(result.current.state).toBe("unauthenticated");
    expect(result.current.session).toBeNull();
    expect(result.current.membership).toBeNull();
    expect(window.localStorage.getItem("nexolab.selectedOrganizationId")).toBeNull();
    expect(getSecurityCredentials()).toEqual({
      accessToken: null,
      organizationId: null,
    });
    expect(clearReadModels).toHaveBeenCalledTimes(1);
    expect(clearRefrigeration).toHaveBeenCalledTimes(1);
  });

  it("retries the session load when late peer credentials become available", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ detail: { message: "authentication required" } }), {
          status: 401,
          headers: { "Content-Type": "application/json" },
        }),
      )
      .mockResolvedValueOnce(sessionResponse());
    vi.stubGlobal("fetch", fetchMock);
    const { result } = renderHook(() => useDashboardSecurity());

    await waitFor(() => expect(result.current.state).toBe("unauthenticated"));
    act(() => {
      window.dispatchEvent(new Event(SECURITY_CREDENTIALS_UPDATED_EVENT));
    });

    await waitFor(() => expect(result.current.state).toBe("ready"));
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("starts a distinct authenticated session load when peer credentials arrive during an inflight 401", async () => {
    let resolveFirst!: (response: Response) => void;
    const firstResponse = new Promise<Response>((resolve) => {
      resolveFirst = resolve;
    });
    const fetchMock = vi.fn().mockReturnValueOnce(firstResponse).mockResolvedValueOnce(sessionResponse());
    vi.stubGlobal("fetch", fetchMock);
    const { result } = renderHook(() => useDashboardSecurity());

    await waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
    act(() => {
      window.dispatchEvent(new Event(SECURITY_CREDENTIALS_UPDATED_EVENT));
    });
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));

    resolveFirst(
      new Response(JSON.stringify({ detail: { message: "authentication required" } }), {
        status: 401,
        headers: { "Content-Type": "application/json" },
      }),
    );

    await waitFor(() => expect(result.current.state).toBe("ready"));
    expect(result.current.membership?.organizationId).toBe("org-1");
  });

  it("does not restore ready state from a session response that predates peer logout", async () => {
    let resolveFirst!: (response: Response) => void;
    const firstResponse = new Promise<Response>((resolve) => {
      resolveFirst = resolve;
    });
    const fetchMock = vi
      .fn()
      .mockReturnValueOnce(firstResponse)
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ detail: { message: "authentication required" } }), {
          status: 401,
          headers: { "Content-Type": "application/json" },
        }),
      );
    vi.stubGlobal("fetch", fetchMock);
    const { result } = renderHook(() => useDashboardSecurity());

    await waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
    act(() => {
      window.dispatchEvent(new Event(SECURITY_CREDENTIALS_INVALIDATED_EVENT));
    });
    resolveFirst(sessionResponse());

    await waitFor(() => expect(result.current.state).toBe("unauthenticated"));
    expect(result.current.session).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("clears credentials, persisted organization and retained read models on logout", async () => {
    window.localStorage.setItem("nexolab.selectedOrganizationId", "org-1");
    const clearReadModels = vi.spyOn(readModelCache, "clearAllMonitoringReadModels");
    const clearRefrigeration = vi.spyOn(refrigerationCache, "clearAllRefrigerationStructuralCaches");
    const { result } = renderHook(() => useDashboardSecurity());
    await waitFor(() => expect(result.current.state).toBe("ready"));

    clearReadModels.mockClear();
    clearRefrigeration.mockClear();
    await act(async () => {
      await result.current.signOut();
    });

    expect(authState.signOut).toHaveBeenCalledOnce();
    expect(clearReadModels).toHaveBeenCalledTimes(1);
    expect(clearRefrigeration).toHaveBeenCalledTimes(1);
    expect(result.current.state).toBe("unauthenticated");
    expect(result.current.errorCode).toBeNull();
    expect(window.localStorage.getItem("nexolab.selectedOrganizationId")).toBeNull();
    expect(getSecurityCredentials()).toEqual({
      accessToken: null,
      organizationId: null,
    });
  });
  it("guards account actions against a mutation owned by an unmounted route", async () => {
    const { result } = renderHook(() => useDashboardSecurity());
    await waitFor(() => expect(result.current.state).toBe("ready"));
    const release = beginAccountOperation();
    try {
      act(() => result.current.selectOrganization("org-2"));
      expect(result.current.membership?.organizationId).toBe("org-1");
      await expect(result.current.signOut()).rejects.toThrow("Дочекайтеся завершення");
      expect(authState.signOut).not.toHaveBeenCalled();
    } finally {
      release();
    }
    act(() => result.current.selectOrganization("org-2"));
    expect(result.current.membership?.organizationId).toBe("org-2");
  });
});
