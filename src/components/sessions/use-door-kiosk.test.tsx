// @vitest-environment jsdom
// @vitest-environment-options {"url":"https://monitor.example.test/"}

import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useDoorKiosk } from "./use-door-kiosk";

declare const jsdom: { reconfigure(config: { url: string }): void };
const monitor = "https://monitor.example.test/";
const kiosk = "http://127.0.0.1:5000";
const organization = "00000000-0000-4000-8000-000000000001";
const otherOrganization = "00000000-0000-4000-8000-000000000003";
const nonce = "0123456789abcdef".repeat(2);
const ready = { type: "nexolab.door.ready", nonce, organization_id: organization };
const receipt = { type: "nexolab.door.received", nonce };
const plan = {
  organization_id: organization,
  session_id: "00000000-0000-4000-8000-000000000002",
  session_number: "LAB-100",
  lock_version: 2,
  program: {
    mode: "MT" as const,
    door_count: 3,
    test_duration_hours: 12,
    door_open_time_sec: 0.5,
    door_close_time_sec: 0.5,
  },
};

let frame: HTMLIFrameElement;
const post = vi.fn();

beforeEach(() => {
  vi.useFakeTimers();
  post.mockReset();
  frame = document.createElement("iframe");
  document.body.append(frame);
  Object.defineProperty(frame.contentWindow, "postMessage", { value: post });
  vi.stubGlobal("opener", frame.contentWindow);
  vi.stubGlobal("isSecureContext", true);
  vi.spyOn(document, "referrer", "get").mockReturnValue(kiosk + "/");
});
afterEach(() => {
  cleanup();
  frame.remove();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  jsdom.reconfigure({ url: monitor });
});

function message(data: unknown, origin = kiosk, source: Window | null = frame.contentWindow) {
  act(() => {
    window.dispatchEvent(new MessageEvent("message", { data, origin, source }));
  });
}

describe("door kiosk handoff", () => {
  it.each([
    "",
    "null",
    "not a URL",
    "http://localhost:5000/",
    "http://127.0.0.1:5001/",
    "https://127.0.0.1:5000/",
    "http://127.0.0.1:5000.example.test/",
    "http://user@127.0.0.1:5000/",
    "http://127.0.0.1:5000@example.test/",
    "http://127.1:5000/",
    "blob:http://127.0.0.1:5000/example",
    monitor,
  ])("sends nothing for an absent or untrusted referrer %s", (referrer) => {
    vi.spyOn(document, "referrer", "get").mockReturnValue(referrer);
    const { result } = renderHook(() => useDoorKiosk(organization));
    message(ready);
    act(() => result.current.send(plan));
    expect(result.current.status).toBe("unavailable");
    expect(post).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(300_000));
    message({ type: "nexolab.door.discover" });
    expect(post).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("reconnects after login only on a payload-free invitation from the same kiosk window", () => {
    vi.spyOn(document, "referrer", "get").mockReturnValue(monitor + "login?returnTo=%2Fdoors");
    const { result } = renderHook(() => useDoorKiosk(organization));
    const invite = { type: "nexolab.door.discover" };
    message(ready);
    message(invite, kiosk, window);
    message(invite, kiosk, null);
    message({ ...invite, extra: true });
    for (const bad of ["null", "", "http://localhost:5000", "http://127.0.0.1:5001", kiosk + "/"]) {
      message(invite, bad);
    }
    expect(post).not.toHaveBeenCalled();
    message(invite);
    message(invite);
    expect(post).toHaveBeenCalledExactlyOnceWith({ type: "nexolab.door.hello" }, kiosk);
    expect(result.current.status).toBe("unavailable");
    message({ ...ready, organization_id: otherOrganization });
    expect(result.current.status).toBe("unavailable");
    message(ready);
    expect(post).toHaveBeenCalledTimes(1);
    act(() => result.current.send(plan));
    expect(post).toHaveBeenLastCalledWith({ type: "nexolab.door.plan", nonce, ...plan }, kiosk);
    message(receipt);
    expect(result.current.status).toBe("received");
  });

  it("targets only the local origin and never echoes referrer paths or parameters", () => {
    vi.spyOn(document, "referrer", "get").mockReturnValue(kiosk + "/dashboard?view=1");
    const { result } = renderHook(() => useDoorKiosk(organization));
    expect(post).toHaveBeenCalledExactlyOnceWith({ type: "nexolab.door.hello" }, kiosk);
    message(ready);
    act(() => result.current.send(plan));
    expect(post).toHaveBeenLastCalledWith({ type: "nexolab.door.plan", nonce, ...plan }, kiosk);
  });

  it("requires the exact origin, window, organization and nonce format", () => {
    const { result } = renderHook(() => useDoorKiosk(organization));
    expect(post).toHaveBeenCalledExactlyOnceWith({ type: "nexolab.door.hello" }, kiosk);
    message(ready, "http://localhost:5000");
    message(ready, "http://127.0.0.1:5001");
    message(ready, kiosk, null);
    message(ready, kiosk, window);
    message({ ...ready, scope: "unknown" });
    message({ ...ready, organization_id: otherOrganization });
    for (const bad of [null, nonce.toUpperCase(), nonce.slice(1), nonce + "1", [nonce]]) {
      message({ ...ready, nonce: bad });
    }
    message(receipt);
    act(() => result.current.send(plan));
    expect(result.current.status).toBe("unavailable");
    expect(post).toHaveBeenCalledTimes(1);
    message(ready);
    expect(result.current.status).toBe("ready");
  });

  it("sends only the explicit plan once and accepts one bound receipt", () => {
    const { result } = renderHook(() => useDoorKiosk(organization));
    message(ready);
    message({ ...ready, nonce: "1".repeat(32) });
    message(receipt);
    expect(result.current.status).toBe("ready");
    const extra = { ...plan, notes: "private", type: "other", nonce: "wrong" };
    act(() => {
      result.current.send(extra);
      result.current.send(plan);
    });
    expect(post).toHaveBeenLastCalledWith({ type: "nexolab.door.plan", nonce, ...plan }, kiosk);
    message({ ...receipt, nonce: "1".repeat(32) });
    message(receipt, "https://127.0.0.1:5000");
    message(receipt, kiosk, null);
    message({ ...receipt, ignored: true });
    expect(result.current.status).toBe("sending");
    message(receipt);
    message(ready);
    act(() => result.current.send(plan));
    expect(post).toHaveBeenCalledTimes(2);
    expect(result.current.status).toBe("received");
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each([
    { ...plan, organization_id: otherOrganization },
    { ...plan, session_id: "not-a-session" },
    { ...plan, session_number: "LAB-\u202e01" },
    { ...plan, lock_version: 0 },
    { ...plan, program: { ...plan.program, door_count: 6 } },
    { ...plan, program: { ...plan.program, debug: true } },
  ])("rejects a mismatched or invalid plan %#", (invalid) => {
    const { result } = renderHook(() => useDoorKiosk(organization));
    message(ready);
    act(() => result.current.send(invalid));
    expect(result.current.status).toBe("failed");
    expect(post).toHaveBeenCalledTimes(1);
  });

  it("checks expiry before sending even when timers have been suspended", () => {
    const { result } = renderHook(() => useDoorKiosk(organization));
    message(ready);
    vi.setSystemTime(Date.now() + 300_000);
    act(() => result.current.send(plan));
    expect(result.current.status).toBe("expired");
    expect(post).toHaveBeenCalledTimes(1);
  });

  it("discards late acknowledgements and prevents replay", () => {
    const { result } = renderHook(() => useDoorKiosk(organization));
    message(ready);
    act(() => result.current.send(plan));
    act(() => vi.advanceTimersByTime(8_000));
    message(receipt);
    message(ready);
    act(() => result.current.send(plan));
    expect(result.current.status).toBe("failed");
    expect(post).toHaveBeenCalledTimes(2);
  });

  it("fails closed if the bound opener disappears or is replaced", () => {
    const { result } = renderHook(() => useDoorKiosk(organization));
    message(ready);
    vi.stubGlobal("opener", null);
    act(() => result.current.send(plan));
    expect(result.current.status).toBe("failed");
    expect(post).toHaveBeenCalledTimes(1);
  });

  it("invalidates stale callbacks across organization switches and unmount", () => {
    const { result, rerender, unmount } = renderHook((id) => useDoorKiosk(id), {
      initialProps: organization,
    });
    message(ready);
    const old = result.current.send;
    rerender(otherOrganization);
    message(ready);
    expect(result.current.status).toBe("unavailable");
    message({ ...ready, organization_id: otherOrganization });
    expect(result.current.status).toBe("ready");
    const other = result.current.send;
    act(() => old(plan));
    unmount();
    other({ ...plan, organization_id: otherOrganization });
    expect(post).toHaveBeenCalledTimes(2);
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each(["http://monitor.example.test/", "http://localhost:3000", "http://127.0.0.1:3001"])(
    "rejects cleartext monitor %s",
    (url) => {
      jsdom.reconfigure({ url });
      renderHook(() => useDoorKiosk(organization));
      expect(post).not.toHaveBeenCalled();
    },
  );
  it("does not initiate a handoff for an insecure context, disabled account or absent kiosk", () => {
    vi.stubGlobal("isSecureContext", false);
    renderHook(() => useDoorKiosk(organization));
    vi.stubGlobal("isSecureContext", true);
    renderHook(() => useDoorKiosk(""));
    vi.stubGlobal("opener", null);
    renderHook(() => useDoorKiosk(organization));
    expect(post).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("destroys a pending challenge on page navigation", () => {
    const { result } = renderHook(() => useDoorKiosk(organization));
    message(ready);
    act(() => {
      window.dispatchEvent(new Event("pagehide"));
    });
    act(() => result.current.send(plan));
    expect(result.current.status).toBe("expired");
    expect(post).toHaveBeenCalledTimes(1);
  });

  it("allows the exact isolated development origin", () => {
    jsdom.reconfigure({ url: "http://127.0.0.1:3000" });
    const { result } = renderHook(() => useDoorKiosk(organization));
    message(ready);
    expect(result.current.status).toBe("ready");
  });
});
