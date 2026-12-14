// @vitest-environment jsdom
// @vitest-environment-options {"url":"https://monitor.example.test/doors"}

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { setSecurityCredentials } from "@/features/security/security-session";
import { DoorWifi } from "./door-wifi";

declare const jsdom: { reconfigure(config: { url: string }): void };
const monitor = "https://monitor.example.test/doors";
const page = { items: [], count: 0, limit: 1, offset: 0, next_offset: null };
const request = vi.fn<typeof fetch>();
const button = () => screen.getByRole("button", { name: "Перевірити доступ" });

beforeEach(() => {
  request.mockReset().mockResolvedValue(Response.json(page));
  vi.stubGlobal("fetch", request);
  vi.stubEnv("NEXT_PUBLIC_NEXOLAB_AUTH_PROVIDER", "acceptance");
  vi.stubEnv("NEXT_PUBLIC_NEXOLAB_DATA_MODE", "live");
  vi.stubEnv("NEXT_PUBLIC_NEXOLAB_API_BASE_URL", "same-origin");
  setSecurityCredentials({ organizationId: "org-a", accessToken: "synthetic" });
});

afterEach(() => {
  cleanup();
  setSecurityCredentials({ organizationId: null, accessToken: null });
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  jsdom.reconfigure({ url: monitor });
});

it("offers both WLANs and only checks session access from this browser on demand", async () => {
  render(<DoorWifi organizationId="org-a" />);
  expect(screen.getByText("LAB KK1")).toBeVisible();
  expect(screen.getByText("LAB KK2")).toBeVisible();
  expect(screen.getByText(/Ethernet/)).toBeVisible();
  expect(screen.getByText(/SSID/)).toHaveTextContent("готовність стенда перевірте окремо");
  expect(screen.getByRole("status")).toBeEmptyDOMElement();
  expect(request).not.toHaveBeenCalled();
  fireEvent.click(button());
  expect(button()).toBeDisabled();
  expect(await screen.findByText(/Цей браузер отримав список сесій/)).toBeVisible();
  expect(screen.getByRole("status")).toHaveTextContent("Сторінку відкрито через HTTPS.");
  expect(request).toHaveBeenCalledOnce();
  const [url, init] = request.mock.calls[0]!;
  expect(url).toBe("https://monitor.example.test/api/v1/sessions?limit=1&offset=0");
  expect(init).toMatchObject({ cache: "no-store", method: "GET" });
  expect(new Headers(init?.headers).get("X-Organization-ID")).toBe("org-a");
  expect(new Headers(init?.headers).get("Authorization")).toBe("Bearer synthetic");
});

it("warns about HTTP even if the browser can read the session list", async () => {
  jsdom.reconfigure({ url: "http://monitor.example.test/doors" });
  render(<DoorWifi organizationId="org-a" />);
  fireEvent.click(button());
  expect(await screen.findByText(/через HTTP\. Для стенда потрібен довірений HTTPS/)).toBeVisible();
});

it("keeps session data out of the result and clears it when the organization changes", async () => {
  request.mockResolvedValueOnce(
    Response.json({ ...page, count: 1, items: [{ organization_id: "org-a", title: "Private session" }] }),
  );
  const { rerender } = render(<DoorWifi organizationId="org-a" />);
  fireEvent.click(button());
  expect(await screen.findByText(/Цей браузер отримав список сесій/)).toBeVisible();
  expect(screen.queryByText(/Private session/)).not.toBeInTheDocument();
  rerender(<DoorWifi organizationId="org-b" />);
  expect(screen.getByRole("status")).toBeEmptyDOMElement();
  expect(request).toHaveBeenCalledOnce();
});

it.each([401, 403])("distinguishes HTTP %i from network failure without exposing details", async (status) => {
  request.mockResolvedValueOnce(Response.json({ detail: "private" }, { status }));
  render(<DoorWifi organizationId="org-a" />);
  fireEvent.click(button());
  expect(await screen.findByText(/Доступ відхилено/)).toBeVisible();
  expect(screen.getByRole("status")).not.toHaveTextContent("private");
});

it("does not confirm access for an invalid or cross-organization payload or a failed retry", async () => {
  request
    .mockResolvedValueOnce(Response.json({ ok: true }))
    .mockResolvedValueOnce(Response.json({ ...page, count: 1, items: [{ organization_id: "org-b" }] }))
    .mockRejectedValueOnce(new Error("offline"));
  render(<DoorWifi organizationId="org-a" />);
  for (let i = 0; i < 3; i++) {
    fireEvent.click(button());
    expect(await screen.findByText(/Доступ не підтверджено/)).toBeVisible();
  }
  expect(request).toHaveBeenCalledTimes(3);
});

it("aborts a timeout and ignores a late result after a new check", async () => {
  vi.useFakeTimers();
  let resolve!: (value: Response) => void;
  request.mockImplementationOnce(() => new Promise<Response>((done) => (resolve = done)));
  request.mockResolvedValueOnce(Response.json({ detail: "denied" }, { status: 403 }));
  render(<DoorWifi organizationId="org-a" />);
  fireEvent.click(button());
  await act(() => vi.advanceTimersByTimeAsync(8_000));
  expect(request.mock.calls[0]![1]?.signal?.aborted).toBe(true);
  expect(screen.getByRole("status")).toHaveTextContent("Час очікування вичерпано");
  await act(async () => {
    fireEvent.click(button());
  });
  await act(async () => {
    resolve(Response.json(page));
  });
  expect(screen.getByRole("status")).toHaveTextContent("Доступ відхилено");
});

it("aborts pending reads and clears their state on organization change or unmount", async () => {
  request.mockImplementation(() => new Promise<Response>(() => {}));
  const { rerender, unmount } = render(<DoorWifi organizationId="org-a" />);
  await act(async () => {
    fireEvent.click(button());
  });
  rerender(<DoorWifi organizationId="org-b" />);
  expect(request.mock.calls[0]![1]?.signal?.aborted).toBe(true);
  expect(screen.getByRole("status")).toBeEmptyDOMElement();
  await act(async () => {
    fireEvent.click(button());
  });
  unmount();
  expect(request.mock.calls[1]![1]?.signal?.aborted).toBe(true);
});
