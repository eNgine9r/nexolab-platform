// @vitest-environment node
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
import { useDashboardSecurity } from "./use-dashboard-security";

function Probe() {
  const security = useDashboardSecurity();
  return createElement("p", null, security.state);
}

afterEach(() => vi.unstubAllEnvs());

it("prerenders the live same-origin dashboard in a neutral loading state", () => {
  vi.stubEnv("NEXT_PUBLIC_NEXOLAB_DATA_MODE", "live");
  vi.stubEnv("NEXT_PUBLIC_NEXOLAB_API_BASE_URL", "same-origin");
  vi.stubEnv("NEXT_PUBLIC_NEXOLAB_WEBSOCKET_URL", "same-origin");
  expect(renderToStaticMarkup(createElement(Probe))).toBe("<p>loading</p>");
});

it("still rejects a live build missing its endpoints", () => {
  vi.stubEnv("NEXT_PUBLIC_NEXOLAB_DATA_MODE", "live");
  vi.stubEnv("NEXT_PUBLIC_NEXOLAB_API_BASE_URL", "");
  vi.stubEnv("NEXT_PUBLIC_NEXOLAB_WEBSOCKET_URL", "");
  expect(renderToStaticMarkup(createElement(Probe))).toBe("<p>error</p>");
});
