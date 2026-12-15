import { afterEach, describe, expect, it } from "vitest";

import {
  clearGoogleReturnTo,
  googleLoginHref,
  localLoginHref,
  replaceAfterLogin,
  resolveGoogleReturnTo,
  safeLocalReturnTo,
} from "./login-navigation";

describe("safe local login destination", () => {
  it.each([
    "/",
    "/settings?tab=general#display",
    "/reports?session=00000000-0000-0000-0000-000000000001",
    "/equipment-layouts?search=%D0%9A%D0%B0%D0%BC%D0%B5%D1%80%D0%B0%201",
    "/live?compare=edge%7Cequipment%7Cchannel&range=24h",
  ])("preserves local path, query and fragment: %s", (path) => {
    expect(safeLocalReturnTo(path)).toBe(path);
    const href = localLoginHref(path);
    expect(href).toBe(path === "/" ? "/login" : `/login?returnTo=${encodeURIComponent(path)}`);
  });

  it.each([
    undefined,
    null,
    [" /settings", "/reports"],
    "",
    "settings",
    "https://example.com/settings",
    "//example.com/settings",
    "/\\example.com",
    "/settings\n",
    "/settings\u0000",
    "/%2Fexample.com",
    "/%252Fexample.com",
    "/%5Cexample.com",
    "/%255Cexample.com",
    "/%0Asettings",
    "/%250Asettings",
    "/%ZZ",
    "/%2525252Fexample.com",
    "/login",
    "/login?returnTo=/reports",
    "/LOGIN/",
    "/login/anything",
    "/%6cogin",
    "/%256cogin",
    "/settings/../login",
    "/settings/%2e%2e/login",
    "/%2E%2E/login",
    "/settings".repeat(300),
  ])("falls back for unsafe, malformed, repeated or looping targets: %s", (value) => {
    expect(safeLocalReturnTo(value)).toBe("/");
    expect(localLoginHref(value)).toBe("/login");
  });

  it("normalizes local dot segments without changing the local origin", () => {
    const path = "/settings/../reports?session=example#detail";
    expect(safeLocalReturnTo(path)).toBe("/reports?session=example#detail");
  });
});

describe("authentication document boundary", () => {
  it.each([
    ["/reports?filter=completed#versions", "/reports?filter=completed#versions"],
    [
      "/reports/00000000-0000-0000-0000-000000000001#protocol",
      "/reports/00000000-0000-0000-0000-000000000001#protocol",
    ],
    ["https://example.com/settings", "/"],
    ["//example.com/settings", "/"],
    ["/login?returnTo=/reports", "/"],
  ])("replaces the document with a rechecked local target: %s", (returnTo, expected) => {
    const destinations: string[] = [];
    replaceAfterLogin(returnTo, { replace: (destination) => destinations.push(String(destination)) });
    expect(destinations).toEqual([expected]);
  });
});

describe("#2505 the page to return to after Google sign-in", () => {
  const chart = "/live?workspace=explorer&range=24h#temperature";
  const key = "nexolab.google-sign-in.return-to";

  afterEach(() => window.sessionStorage.clear());

  it("puts only a safe local address into the handoff link", () => {
    expect(googleLoginHref(chart)).toBe(
      "/login/google?returnTo=%2Flive%3Fworkspace%3Dexplorer%26range%3D24h%23temperature",
    );
    for (const unsafe of ["/", "//example.com/live", "https://example.com/live", "/login/google", "/a\\b"]) {
      expect(googleLoginHref(unsafe)).toBe("/login/google");
    }
  });

  it("keeps the address for this tab while Google asks for one more action", () => {
    const search = "?returnTo=" + encodeURIComponent(chart);
    expect(resolveGoogleReturnTo(search, 1_000)).toBe(chart);
    // Google returns to the fixed handoff address, without the query.
    expect(resolveGoogleReturnTo("", 1_000 + 9 * 60_000)).toBe(chart);
    clearGoogleReturnTo();
    expect(resolveGoogleReturnTo("", 2_000)).toBe("/");
  });

  it("drops an old, foreign or malformed address", () => {
    resolveGoogleReturnTo("?returnTo=" + encodeURIComponent(chart), 1_000);
    expect(resolveGoogleReturnTo("", 1_000 + 10 * 60_000 + 1)).toBe("/");
    expect(window.sessionStorage.getItem(key)).toBeNull();

    for (const kept of [
      JSON.stringify({ path: "//example.com/live", at: 1_000 }),
      JSON.stringify({ path: "https://example.com/", at: 1_000 }),
      JSON.stringify({ path: chart, at: 5_000 }),
      JSON.stringify({ path: chart }),
      JSON.stringify([chart]),
      "not json",
    ]) {
      window.sessionStorage.setItem(key, kept);
      expect(resolveGoogleReturnTo("", 2_000)).toBe("/");
    }
    expect(resolveGoogleReturnTo("?returnTo=//example.com/live", 2_000)).toBe("/");
    expect(resolveGoogleReturnTo("?returnTo=/live&returnTo=/reports", 2_000)).toBe("/");
  });
});
