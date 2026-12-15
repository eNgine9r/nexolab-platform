import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { gatewayAsksForSignIn, restartThroughGatewayOnce } from "./gateway-sign-in";

const request = vi.fn<typeof fetch>();
const KEY = "nexolab.gateway-sign-in.restarted";

function answer(type: ResponseType): Response {
  return { type, status: type === "opaqueredirect" ? 0 : 200 } as Response;
}

beforeEach(() => {
  vi.stubGlobal("fetch", request);
});

afterEach(() => {
  request.mockReset();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  window.sessionStorage.clear();
});

describe("#2505 an entry gateway that asks for its own sign-in", () => {
  it("is recognised by a redirect answer to a same-origin request that changes nothing", async () => {
    request.mockResolvedValueOnce(answer("opaqueredirect"));

    await expect(gatewayAsksForSignIn(window.location.origin)).resolves.toBe(true);

    const [url, init] = request.mock.calls[0];
    expect(url).toBe(window.location.origin + "/api/v1/auth/device/policy");
    expect(init).toMatchObject({
      method: "GET",
      credentials: "same-origin",
      redirect: "manual",
      cache: "no-store",
    });
    expect(init?.body).toBeUndefined();
  });

  it("is not assumed from an ordinary answer, a failed request or a missing network", async () => {
    request.mockResolvedValueOnce(answer("basic"));
    await expect(gatewayAsksForSignIn(window.location.origin)).resolves.toBe(false);

    request.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    await expect(gatewayAsksForSignIn(window.location.origin)).resolves.toBe(false);

    vi.spyOn(window.navigator, "onLine", "get").mockReturnValue(false);
    await expect(gatewayAsksForSignIn(window.location.origin)).resolves.toBe(false);
    expect(request).toHaveBeenCalledTimes(2);
  });

  it("is never asked of another origin or without a configured server", async () => {
    await expect(gatewayAsksForSignIn("https://api.example.test")).resolves.toBe(false);
    await expect(gatewayAsksForSignIn(null)).resolves.toBe(false);
    await expect(gatewayAsksForSignIn("http://[bad")).resolves.toBe(false);
    expect(request).not.toHaveBeenCalled();
  });

  it("reloads the same address at most once in five minutes for a tab", () => {
    const reload = vi.fn();
    vi.stubGlobal(
      "window",
      new Proxy(window, {
        get(target, key) {
          return key === "location" ? { reload } : Reflect.get(target, key, target);
        },
      }),
    );

    expect(restartThroughGatewayOnce(1_000_000)).toBe(true);
    expect(restartThroughGatewayOnce(1_000_000 + 299_999)).toBe(false);
    expect(reload).toHaveBeenCalledOnce();
    expect(restartThroughGatewayOnce(1_000_000 + 300_000)).toBe(true);
    expect(reload).toHaveBeenCalledTimes(2);
  });

  it("leaves the decision to the operator when tab storage is blocked", () => {
    const reload = vi.fn();
    vi.stubGlobal(
      "window",
      new Proxy(window, {
        get(target, key) {
          return key === "location" ? { reload } : Reflect.get(target, key, target);
        },
      }),
    );
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("denied", "SecurityError");
    });

    expect(restartThroughGatewayOnce(1_000_000)).toBe(false);
    expect(reload).not.toHaveBeenCalled();
    expect(window.sessionStorage.getItem(KEY)).toBeNull();
  });
});
