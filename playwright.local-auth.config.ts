import path from "node:path";

import { defineConfig, devices } from "@playwright/test";

const evidenceDirectory = process.env.NEXOLAB_LOCAL_AUTH_EVIDENCE_DIR ?? "local-auth-acceptance-evidence";
const webUrl = process.env.NEXOLAB_LOCAL_AUTH_WEB_URL ?? "http://127.0.0.1:13011";
const webPort = new URL(webUrl).port || "13011";

// #2505: the second profile of this acceptance. The dashboard is built for one address that serves
// pages, API and live stream, and every browser reaches it over HTTPS, as an operator does on site.
const sameOrigin = process.env.NEXOLAB_LOCAL_AUTH_PROFILE === "same-origin";
const httpsUrl = process.env.NEXOLAB_LOCAL_AUTH_HTTPS_URL ?? "https://127.0.0.1:13443";
const evidenceFolder = sameOrigin ? path.join(evidenceDirectory, "trusted-browser") : evidenceDirectory;
const dashboard = {
  command: `npm run start -- --hostname 127.0.0.1 --port ${webPort}`,
  url: webUrl,
  timeout: 120_000,
  reuseExistingServer: !process.env.CI,
  stdout: "pipe" as const,
  stderr: "pipe" as const,
};

export default defineConfig({
  testDir: "./e2e",
  testMatch: sameOrigin
    ? ["trusted-browser.production.e2e.ts"]
    : [
        "local-auth.production.e2e.ts",
        "local-auth-persistence.production.e2e.ts",
        "settings-version.production.e2e.ts",
      ],
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 180_000,
  expect: {
    timeout: 20_000,
  },
  reporter: [
    ["line"],
    [
      "html",
      {
        outputFolder: path.join(evidenceFolder, "playwright-report"),
        open: "never",
      },
    ],
  ],
  outputDir: path.join(evidenceFolder, "test-results"),
  use: {
    baseURL: sameOrigin ? httpsUrl : webUrl,
    ignoreHTTPSErrors: sameOrigin,
    headless: true,
    viewport: { width: 1440, height: 900 },
    screenshot: "only-on-failure",
    trace: "retain-on-failure",
    video: "retain-on-failure",
  },
  projects: sameOrigin
    ? [
        { name: "desktop-chromium", use: { ...devices["Desktop Chrome"] } },
        { name: "desktop-webkit", use: { ...devices["Desktop Safari"] } },
        // Emulated phones: a touch screen, a phone viewport and a mobile engine build, not a handset.
        { name: "phone-chromium", use: { ...devices["Pixel 7"] } },
        { name: "phone-webkit", use: { ...devices["iPhone 14"] } },
      ]
    : [
        {
          name: "chromium-local-auth",
          use: {
            ...devices["Desktop Chrome"],
            viewport: { width: 1440, height: 900 },
          },
        },
      ],
  webServer: sameOrigin
    ? [
        dashboard,
        {
          command: "node e2e/support/trusted-browser-entry.mjs",
          url: `${httpsUrl}/__entry/ready`,
          ignoreHTTPSErrors: true,
          timeout: 60_000,
          reuseExistingServer: !process.env.CI,
          stdout: "pipe",
          stderr: "pipe",
        },
      ]
    : dashboard,
});
