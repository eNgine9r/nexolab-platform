import path from "node:path";

import { defineConfig, devices } from "@playwright/test";

const browserExecutablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH?.trim();

const evidenceDirectory = process.env.NEXOLAB_DASHBOARD_EVIDENCE_DIR ?? "dashboard-acceptance-evidence";
const webUrl = process.env.NEXOLAB_DASHBOARD_WEB_URL ?? "http://127.0.0.1:13020";
const webPort = new URL(webUrl).port || "13020";
const focusedTestMatch = process.env.NEXOLAB_DASHBOARD_TEST_MATCH?.trim();

// The focused registry flow runs first against the seeded organization and waits for its settled global total.
// Authenticated operator flows then reuse the shared production stack without parallel fixture races.
export default defineConfig({
  testDir: "./e2e",
  testMatch: focusedTestMatch
    ? [focusedTestMatch]
    : [
        "authenticated-dashboard.production.e2e.ts",
        "energy.production.e2e.ts",
        "live.production.e2e.ts",
        "live-terminal-offline-retry.production.e2e.ts",
        "live-chart-system.production.e2e.ts",
        "equipment-multi-axis-chart.production.e2e.ts",
        "equipment-layouts.production.e2e.ts",
        "equipment-registry.production.e2e.ts",
        "equipment-discovery.production.e2e.ts",
        "equipment-instrument-add.production.e2e.ts",
        "settings.production.e2e.ts",
        "cameras.production.e2e.ts",
        "telegram-miniapp.production.e2e.ts",
        "telemetry-acquisition-invariant.production.e2e.ts",
        "telemetry-navigation.production.e2e.ts",
        "saved-analysis-view.production.e2e.ts",
        "custom-range.production.e2e.ts",
        // #2441: the assistant launcher and panel of the build that ships with the assistant on
        "assistant-panel.production.e2e.ts",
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
        outputFolder: path.join(evidenceDirectory, "playwright-report"),
        open: "never",
      },
    ],
  ],
  outputDir: path.join(evidenceDirectory, "test-results"),
  use: {
    baseURL: webUrl,
    headless: true,
    screenshot: "only-on-failure",
    trace: "retain-on-failure",
    video: "retain-on-failure",
  },
  projects: [
    {
      name: "equipment-registry-production",
      testMatch: "equipment-registry.production.e2e.ts",
      use: {
        ...devices["Desktop Chrome"],
        ...(browserExecutablePath ? { launchOptions: { executablePath: browserExecutablePath } } : {}),
      },
    },
    {
      name: "chromium-authenticated-dashboard",
      testIgnore: ["equipment-registry.production.e2e.ts", "chart-performance.production.e2e.ts"],
      dependencies: ["equipment-registry-production"],
      use: {
        ...devices["Desktop Chrome"],
        ...(browserExecutablePath ? { launchOptions: { executablePath: browserExecutablePath } } : {}),
      },
    },
    // #1813 performance evidence loads the shared stack for minutes; it runs after every other spec
    // and only for full runs or focused chart/live runs.
    {
      name: "chart-performance",
      testMatch:
        !focusedTestMatch || /chart|live/.test(focusedTestMatch)
          ? "chart-performance.production.e2e.ts"
          : "__no-chart-performance-run__",
      dependencies: ["chromium-authenticated-dashboard"],
      use: {
        ...devices["Desktop Chrome"],
        ...(browserExecutablePath ? { launchOptions: { executablePath: browserExecutablePath } } : {}),
      },
    },
  ],
  webServer: {
    command: `npm run start -- --hostname 127.0.0.1 --port ${webPort}`,
    url: webUrl,
    timeout: 120_000,
    reuseExistingServer: !process.env.CI,
    stdout: "pipe",
    stderr: "pipe",
  },
});
