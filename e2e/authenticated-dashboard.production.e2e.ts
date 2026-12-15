import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

import { expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";

import { captureCompactLegend } from "./chart-legend-evidence";

const organizationId = requiredEnvironment("NEXOLAB_DASHBOARD_ORGANIZATION_ID");
const otherOrganizationId = requiredEnvironment("NEXOLAB_DASHBOARD_OTHER_ORGANIZATION_ID");
const viewerToken = requiredEnvironment("NEXOLAB_DASHBOARD_VIEWER_TOKEN");
const evidenceDirectory = process.env.NEXOLAB_DASHBOARD_EVIDENCE_DIR ?? "dashboard-acceptance-evidence";
const composeProject = requiredEnvironment("COMPOSE_PROJECT_NAME");
const baseCompose = requiredEnvironment("NEXOLAB_DASHBOARD_BASE_COMPOSE");
const acceptanceCompose = requiredEnvironment("NEXOLAB_DASHBOARD_ACCEPTANCE_COMPOSE");
const mqttTopic = process.env.MQTT_TOPIC ?? "nexolab/telemetry";

type ObservedRequest = {
  url: string;
  method: string;
  authorization: boolean;
  organization: string | null;
};

type RuntimeRequest = { url: string; method: string };

type WebSocketEvidence = {
  urls: string[];
  sentTypes: string[];
  sentKeys: string[][];
  receivedTypes: string[];
};

async function authenticatedContext(
  browser: Browser,
  selectedOrganizationId = organizationId,
): Promise<BrowserContext> {
  const context = await browser.newContext();
  await context.addInitScript(
    ({ accessToken, organization }) => {
      if (window.location.protocol === "about:") return;
      window.sessionStorage.setItem("nexolab.acceptance.access-token", accessToken);
      window.sessionStorage.setItem("nexolab.acceptance.organization-id", organization);
    },
    { accessToken: viewerToken, organization: selectedOrganizationId },
  );
  return context;
}

function observeTelemetryRequests(page: Page): ObservedRequest[] {
  const requests: ObservedRequest[] = [];
  page.on("request", (request) => {
    const url = request.url();
    if (!url.includes("/api/v1/telemetry/")) return;
    const headers = request.headers();
    requests.push({
      url,
      method: request.method(),
      authorization: headers.authorization?.startsWith("Bearer ") ?? false,
      organization: headers["x-organization-id"] ?? null,
    });
  });
  return requests;
}

function observeAlertsDomainRequests(page: Page): RuntimeRequest[] {
  const requests: RuntimeRequest[] = [];
  page.on("request", (request) => {
    const pathname = new URL(request.url()).pathname;
    if (pathname.startsWith("/api/v1/alerts") || pathname === "/api/v1/live-dashboards/channel-inventory") {
      requests.push({ url: request.url(), method: request.method() });
    }
  });
  return requests;
}

async function expectNoDocumentOverflow(page: Page, width: number): Promise<void> {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow, `Horizontal overflow at ${width}px`).toBeLessThanOrEqual(1);
}

function observeAcquisitionMutations(page: Page): RuntimeRequest[] {
  const mutations: RuntimeRequest[] = [];
  page.on("request", (request) => {
    if (["GET", "HEAD", "OPTIONS"].includes(request.method())) return;
    const url = new URL(request.url());
    const pathname = url.pathname.toLowerCase();
    if (
      pathname.includes("device-agent") ||
      pathname.includes("/discovery") ||
      pathname.includes("/configuration") ||
      pathname.includes("/config/")
    ) {
      mutations.push({ url: request.url(), method: request.method() });
    }
  });
  return mutations;
}

function observePublicRuntimeRequests(page: Page): RuntimeRequest[] {
  const publicRequests: RuntimeRequest[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (!url.protocol.startsWith("http")) return;
    const host = url.hostname;
    const local =
      host === "localhost" ||
      host === "127.0.0.1" ||
      host === "::1" ||
      host.startsWith("10.") ||
      host.startsWith("192.168.") ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(host);
    if (!local) publicRequests.push({ url: request.url(), method: request.method() });
  });
  return publicRequests;
}

function observeWebSockets(page: Page): WebSocketEvidence {
  const evidence: WebSocketEvidence = {
    urls: [],
    sentTypes: [],
    sentKeys: [],
    receivedTypes: [],
  };
  page.on("websocket", (socket) => {
    evidence.urls.push(socket.url());
    socket.on("framesent", (event) => {
      try {
        const payload = JSON.parse(String(event.payload)) as Record<string, unknown>;
        evidence.sentTypes.push(typeof payload.type === "string" ? payload.type : "unknown");
        evidence.sentKeys.push(Object.keys(payload).sort());
      } catch {
        evidence.sentTypes.push("non-json");
      }
    });
    socket.on("framereceived", (event) => {
      try {
        const payload = JSON.parse(String(event.payload)) as Record<string, unknown>;
        evidence.receivedTypes.push(typeof payload.type === "string" ? payload.type : "telemetry");
      } catch {
        evidence.receivedTypes.push("non-json");
      }
    });
  });
  return evidence;
}

function publishLiveTemperature(value: number): void {
  const payload = JSON.stringify({
    event_id: randomUUID(),
    node_id: "edge-live-01",
    captured_at: new Date().toISOString(),
    metric: "temperature.probe",
    value,
    unit: "degC",
    quality: "valid",
    source: "dashboard-acceptance",
    equipment_id: "K106",
    channel_id: "106-03",
    alarm: null,
    raw_value: Math.round(value * 10),
    raw_status: 4354,
  });
  execFileSync(
    "docker",
    [
      "compose",
      "--project-name",
      composeProject,
      "--file",
      baseCompose,
      "--file",
      acceptanceCompose,
      "exec",
      "-T",
      "mqtt",
      "mosquitto_pub",
      "-h",
      "127.0.0.1",
      "-t",
      mqttTopic,
      "-m",
      payload,
    ],
    { stdio: "pipe" },
  );
}

function rangeMilliseconds(requestUrl: string): number {
  const url = new URL(requestUrl);
  const from = url.searchParams.get("from");
  const to = url.searchParams.get("to");
  if (!from || !to) throw new Error("History request is missing from/to query parameters");
  return Date.parse(to) - Date.parse(from);
}

test("protects and renders authenticated REST, history and WebSocket telemetry", async ({ browser }) => {
  mkdirSync(evidenceDirectory, { recursive: true });

  await test.step("block anonymous dashboard before telemetry requests", async () => {
    const context = await browser.newContext();
    const page = await context.newPage();
    const requests = observeTelemetryRequests(page);
    try {
      await page.goto("/", { waitUntil: "domcontentloaded" });
      await expect(page.getByRole("heading", { name: "Потрібен вхід до системи" })).toBeVisible();
      await expect(page.getByRole("link", { name: "Увійти", exact: true })).toHaveAttribute("href", "/login");
      await expect(page.getByRole("main")).not.toContainText(
        /bearer|AUTHENTICATION_REQUIRED|HTTP status|Session API|Dashboard origin/i,
      );
      expect(requests).toHaveLength(0);
    } finally {
      await context.close();
    }
  });

  await test.step("block anonymous Alerts before Alerts or inventory requests", async () => {
    for (const width of [360, 390, 430, 1440]) {
      const context = await browser.newContext({ viewport: { width, height: width < 1024 ? 844 : 900 } });
      const page = await context.newPage();
      const requests = observeAlertsDomainRequests(page);
      try {
        await page.goto("/alerts", { waitUntil: "domcontentloaded" });
        await expect(page.getByRole("heading", { name: "Потрібен вхід до системи" })).toBeVisible();
        await expect(page.getByTestId("alerts-workspace")).toHaveCount(0);
        const login = page.getByRole("link", { name: "Увійти", exact: true });
        await expect(login).toHaveAttribute("href", "/login?returnTo=%2Falerts");
        await expectNoDocumentOverflow(page, width);
        expect(requests).toHaveLength(0);
      } finally {
        await context.close();
      }
    }
  });

  await test.step("keep primary mobile Topbar hit areas at 44px without desktop growth", async () => {
    const context = await authenticatedContext(browser);
    const page = await context.newPage();
    try {
      for (const route of ["/", "/live"]) {
        await page.goto(route, { waitUntil: "domcontentloaded" });
        await expect(page.getByTestId("platform-topbar")).toBeVisible();

        for (const width of [360, 390, 430, 1440]) {
          await page.setViewportSize({ width, height: 900 });
          const menu = page.getByRole("button", { name: "Відкрити меню" });
          const primaryActions = [
            page.getByRole("link", { name: "Відкрити тривоги" }),
            page.getByRole("button", { name: "Вийти з NEXOLAB" }),
          ];
          if (width < 1024) {
            await expect(menu).toBeVisible();
            primaryActions.unshift(menu);
          } else {
            await expect(menu).toBeHidden();
          }

          for (const action of primaryActions) {
            const bounds = await action.boundingBox();
            expect(bounds).not.toBeNull();
            expect(bounds!.width).toBeGreaterThanOrEqual(width < 1024 ? 44 : 39);
            expect(bounds!.height).toBeGreaterThanOrEqual(width < 1024 ? 44 : 39);
            if (width === 1440) {
              expect(bounds!.width).toBeLessThanOrEqual(41);
              expect(bounds!.height).toBeLessThanOrEqual(41);
            }
          }
          await expectNoDocumentOverflow(page, width);
        }
      }
    } finally {
      await context.close();
    }
  });

  await test.step("load verified viewer inventory and canonical Overview history without leaking credentials", async () => {
    const context = await authenticatedContext(browser);
    const page = await context.newPage();
    const requests = observeTelemetryRequests(page);
    const acquisitionMutations = observeAcquisitionMutations(page);
    const publicRequests = observePublicRuntimeRequests(page);
    const sockets = observeWebSockets(page);
    try {
      await page.goto("/", { waitUntil: "domcontentloaded" });
      await expect(page.getByText("Viewer Acceptance", { exact: true })).toBeVisible();
      await expect(page.getByTestId("platform-topbar").locator("[data-organization-id]")).toHaveAttribute(
        "data-organization-id",
        organizationId,
      );
      await expect(page.getByText("edge-live-01", { exact: true })).toBeVisible();
      await expect(page.getByText("edge-live-02", { exact: true })).toBeVisible();
      // #2113: the sensor list also names the device; the inventory entry is the one checked here
      await expect(
        page
          .locator('[data-testid="overview-module"][data-module="infrastructure"]')
          .getByText("K106", { exact: true }),
      ).toBeVisible();
      await expect(page.getByText("M200", { exact: true })).toBeVisible();
      await expect(page.getByText("Історія температур", { exact: true })).toBeVisible();
      await expect(page.getByText(/4[,.]5 °C/).first()).toBeVisible();

      const panel = page.getByTestId("overview-chart-panel");
      await expect(panel).toHaveCount(1);
      const host = panel.getByTestId("chart-renderer-host");
      await expect(host).toBeVisible();
      await expect(panel.getByTestId("chart-accessible-summary")).toContainText("Історія температур");
      await expect.poll(() => panel.locator("canvas").count()).toBeGreaterThan(0);
      await expect(host.locator("svg")).toHaveCount(0);

      await expect.poll(() => sockets.sentTypes.includes("authenticate"), { timeout: 20_000 }).toBe(true);
      await expect
        .poll(() => sockets.receivedTypes.includes("authenticated"), { timeout: 20_000 })
        .toBe(true);
      expect(sockets.urls).toHaveLength(1);
      expect(sockets.urls[0]).not.toContain("access_token");
      expect(sockets.urls[0]).not.toContain("Bearer");
      expect(sockets.sentKeys[0]).toEqual(["access_token", "organization_id", "type"]);

      await expect.poll(() => requests.filter((item) => item.url.includes("/latest")).length).toBe(1);
      // P0 charts (#1833): the 24 h Overview window loads as four 6 h time slices.
      await expect.poll(() => requests.filter((item) => item.url.includes("/history")).length).toBe(4);
      expect(requests.every((item) => item.authorization)).toBe(true);
      expect(requests.every((item) => item.organization === organizationId)).toBe(true);
      expect(requests.every((item) => !item.url.includes("Bearer"))).toBe(true);
      expect(requests.every((item) => !item.url.includes("access_token"))).toBe(true);

      await page.getByRole("button", { name: "1 година", exact: true }).click();
      await expect.poll(() => requests.filter((item) => item.url.includes("/history")).length).toBe(5);
      const oneHourRequest = requests.filter((item) => item.url.includes("/history")).at(-1);
      expect(oneHourRequest).toBeDefined();
      expect(rangeMilliseconds(oneHourRequest?.url ?? "")).toBe(60 * 60 * 1000);
      await expect(panel).toHaveCount(1);
      await expect.poll(() => panel.locator("canvas").count()).toBeGreaterThan(0);

      const historyRequestsBeforeInteraction = requests.filter((item) =>
        item.url.includes("/history"),
      ).length;
      const hostBeforeLivePoint = panel.getByTestId("chart-renderer-host");
      await hostBeforeLivePoint.evaluate((element) => {
        element.setAttribute("data-overview-continuity-token", "issue-413-stable-host");
      });
      const canvasBeforeLivePoint = panel.locator("canvas").first();
      await canvasBeforeLivePoint.evaluate((element) => {
        element.setAttribute("data-overview-canvas-token", "issue-413-stable-canvas");
      });

      publishLiveTemperature(5.7);
      await expect(page.getByText(/5[,.]7 °C/).first()).toBeVisible();
      await page.waitForTimeout(750);
      await expect(hostBeforeLivePoint).toHaveAttribute(
        "data-overview-continuity-token",
        "issue-413-stable-host",
      );
      await expect(canvasBeforeLivePoint).toHaveAttribute(
        "data-overview-canvas-token",
        "issue-413-stable-canvas",
      );
      expect(requests.filter((item) => item.url.includes("/history")).length).toBe(
        historyRequestsBeforeInteraction,
      );

      await captureCompactLegend(page, panel, evidenceDirectory, "overview-desktop");
      await panel
        .getByRole("button", { name: /^Приховати / })
        .first()
        .click();
      await expect(panel.getByRole("button", { name: /^Показати / })).toHaveCount(1);
      await panel
        .getByRole("button", { name: /^Лише / })
        .first()
        .click();

      await host.scrollIntoViewIfNeeded();
      const box = await host.boundingBox();
      if (!box) throw new Error("Overview chart host has no bounding box");
      const cursorLayoutBefore = {
        y: box.y,
        height: box.height,
        scrollY: await page.evaluate(() => window.scrollY),
      };
      for (const xFraction of [0.68, 0.75, 0.83, 0.91]) {
        await page.mouse.move(box.x + box.width * xFraction, box.y + box.height * 0.5);
        await page.waitForTimeout(75);
        const cursorBox = await host.boundingBox();
        if (!cursorBox) throw new Error("Overview chart host disappeared during cursor inspection");
        expect(Math.abs(cursorBox.y - cursorLayoutBefore.y)).toBeLessThanOrEqual(1);
        expect(Math.abs(cursorBox.height - cursorLayoutBefore.height)).toBeLessThanOrEqual(1);
        expect(await page.evaluate(() => window.scrollY)).toBe(cursorLayoutBefore.scrollY);
      }

      await page.mouse.wheel(0, -500);
      await page.mouse.move(box.x + box.width * 0.7, box.y + box.height * 0.5);
      await page.mouse.down();
      await page.mouse.move(box.x + box.width * 0.45, box.y + box.height * 0.5, { steps: 5 });
      await page.mouse.up();
      await panel.getByRole("button", { name: "Скинути масштаб" }).click();
      await expect(host).toBeVisible();
      expect(requests.filter((item) => item.url.includes("/history")).length).toBe(
        historyRequestsBeforeInteraction,
      );

      // #2224: the Overview is a grid of modules; the default layout keeps the earlier arrangement
      const commandGrid = page.getByTestId("overview-command-grid");
      const primaryWorkspace = page.locator('[data-testid="overview-module"][data-module="sensors"]');
      const attentionWorkspace = page.locator('[data-testid="overview-module"][data-module="attention"]');
      const secondaryGrid = page.locator('[data-testid="overview-module"][data-module="infrastructure"]');
      await expect(commandGrid).toBeVisible();
      await expect(primaryWorkspace).toBeVisible();
      await expect(attentionWorkspace).toBeVisible();
      await expect(secondaryGrid).toBeVisible();
      await expect(page.getByRole("heading", { name: "Потребує уваги" })).toBeVisible();
      expect(
        await page.evaluate(() => {
          const primary = document.querySelector('[data-testid="overview-module"][data-module="sensors"]');
          const attention = document.querySelector(
            '[data-testid="overview-module"][data-module="attention"]',
          );
          const secondary = document.querySelector(
            '[data-testid="overview-module"][data-module="infrastructure"]',
          );
          if (!primary || !attention || !secondary) return false;
          const primaryBeforeAttention = Boolean(
            primary.compareDocumentPosition(attention) & Node.DOCUMENT_POSITION_FOLLOWING,
          );
          const attentionBeforeSecondary = Boolean(
            attention.compareDocumentPosition(secondary) & Node.DOCUMENT_POSITION_FOLLOWING,
          );
          return primaryBeforeAttention && attentionBeforeSecondary;
        }),
      ).toBe(true);

      await expect(page.getByRole("heading", { name: "Камери", exact: true })).toHaveCount(0);
      await expect(page.getByText("Камери не налаштовані", { exact: true })).toHaveCount(0);
      await expect(
        page
          .locator('[data-testid="overview-module"][data-module="sessions"]')
          .getByRole("heading", { name: "Активні лабораторні сесії" }),
      ).toBeVisible();
      await expect(
        page
          .locator('[data-testid="overview-module"][data-module="layouts"]')
          .getByRole("heading", { name: "Схеми обладнання" }),
      ).toBeVisible();

      for (const width of [360, 1440, 1920]) {
        await page.setViewportSize({ width, height: 900 });
        await expect(host).toBeVisible();
        await expect
          .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
          .toBe(true);

        const commandBox = await commandGrid.boundingBox();
        const primaryBox = await primaryWorkspace.boundingBox();
        const attentionBox = await attentionWorkspace.boundingBox();
        const secondaryBox = await secondaryGrid.boundingBox();
        if (!commandBox || !primaryBox || !attentionBox || !secondaryBox) {
          throw new Error(`Overview layout missing at ${width}px`);
        }

        // Overview V2: stacked on mobile; temperature 8/12 and insights 4/12 on desktop.
        if (width < 1280) {
          expect(primaryBox.y).toBeLessThan(attentionBox.y);
          expect(attentionBox.y).toBeLessThan(secondaryBox.y);
          expect(Math.abs(primaryBox.x - attentionBox.x)).toBeLessThanOrEqual(2);
          expect(Math.abs(primaryBox.width - attentionBox.width)).toBeLessThanOrEqual(2);
          expect(Math.abs(primaryBox.width - commandBox.width)).toBeLessThanOrEqual(2);
        } else {
          // #2113: the one-line healthy status sits above «Потребує уваги», so the list starts at the top
          expect(attentionBox.y).toBeGreaterThanOrEqual(primaryBox.y - 2);
          expect(attentionBox.y - primaryBox.y).toBeLessThanOrEqual(140);
          expect(primaryBox.x + primaryBox.width).toBeLessThan(attentionBox.x + 4);
          expect(primaryBox.width).toBeGreaterThan(attentionBox.width);
          expect(attentionBox.y).toBeLessThan(secondaryBox.y);
          expect(Math.abs(attentionBox.x - secondaryBox.x)).toBeLessThanOrEqual(2);
          expect(Math.abs(attentionBox.width - secondaryBox.width)).toBeLessThanOrEqual(2);
        }
      }

      expect(acquisitionMutations).toEqual([]);
      expect(publicRequests).toEqual([]);

      await page.screenshot({
        path: path.join(evidenceDirectory, "authenticated-live-dashboard.png"),
        fullPage: true,
      });

      writeFileSync(
        path.join(evidenceDirectory, "authenticated-dashboard-summary.json"),
        `${JSON.stringify(
          {
            anonymousTelemetryRequests: 0,
            identity: "viewer-acceptance",
            organizationId,
            inventoryNodes: ["edge-live-01", "edge-live-02"],
            inventoryEquipment: ["K106", "M200"],
            initialHistoryRangeHours: 24,
            selectedHistoryRangeHours: 1,
            canonicalOverviewChart: true,
            overviewHistorySvg: false,
            overviewGraphFirst: true,
            overviewPrimaryFullWidth: false,
            overviewAttentionBelowGraph: false,
            overviewSupportingStateBelow: true,
            overviewResponsiveSideBySide: true,
            overviewResponsiveWidths: [360, 1440, 1920],
            cursorLayoutStable: true,
            liveCanvasIdentityStable: true,
            historyRequestsAfterChartInteractions: historyRequestsBeforeInteraction,
            acquisitionMutations,
            publicRequests,
            websocketUrls: sockets.urls.map((value) => {
              const url = new URL(value);
              return { origin: url.origin, pathname: url.pathname, queryKeys: [...url.searchParams.keys()] };
            }),
            websocketSentTypes: sockets.sentTypes,
            websocketSentKeys: sockets.sentKeys,
            websocketReceivedTypes: sockets.receivedTypes,
            restAuthorizationObserved: requests.every((item) => item.authorization),
            liveValueAfterWebSocket: 5.7,
          },
          null,
          2,
        )}\n`,
      );

      await page.getByRole("button", { name: "Вийти з NEXOLAB" }).click();
      await expect(page).toHaveURL(/\/login$/);
      const clearedCredentials = await page.evaluate(() => ({
        accessToken: window.sessionStorage.getItem("nexolab.acceptance.access-token"),
        organizationId: window.sessionStorage.getItem("nexolab.acceptance.organization-id"),
        selectedOrganizationId: window.localStorage.getItem("nexolab.selectedOrganizationId"),
      }));
      expect(clearedCredentials).toEqual({
        accessToken: null,
        organizationId: null,
        selectedOrganizationId: null,
      });
      writeFileSync(
        path.join(evidenceDirectory, "logout-state.json"),
        `${JSON.stringify(clearedCredentials, null, 2)}\n`,
      );
    } finally {
      await context.close();
    }
  });

  await test.step("deny a viewer that selects an organization without membership", async () => {
    const context = await authenticatedContext(browser, otherOrganizationId);
    const page = await context.newPage();
    const requests = observeTelemetryRequests(page);
    try {
      await page.goto("/", { waitUntil: "domcontentloaded" });
      await expect(page.getByRole("heading", { name: "Доступ обмежено" })).toBeVisible();
      expect(requests).toHaveLength(0);
    } finally {
      await context.close();
    }
  });
});

function requiredEnvironment(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is required for authenticated dashboard acceptance`);
  return value;
}

test("shared header keeps account actions usable on mobile and desktop", async ({ browser }) => {
  const context = await authenticatedContext(browser);
  const page = await context.newPage();
  try {
    await page.goto("/", { waitUntil: "domcontentloaded" });
    await expect(page.getByText("Viewer Acceptance", { exact: true })).toBeVisible();
    const header = page.getByTestId("platform-topbar");
    const assistantOn = process.env.NEXT_PUBLIC_NEXOLAB_ASSISTANT?.trim().toLowerCase() === "on";
    const launcher = header.getByRole("button", { name: "Відкрити AI Асистента для цієї сторінки" });
    const alerts = header.getByRole("link", { name: "Відкрити тривоги" });
    for (const width of [320, 375, 768, 1024, 1279, 1280, 1920]) {
      await page.setViewportSize({ width, height: 900 });
      const logout = header.getByRole("button", { name: "Вийти з NEXOLAB" });
      await expect(logout).toBeVisible();
      await expect(header.locator("[data-organization-id]")).toBeVisible();
      await expect(alerts).toHaveAttribute("href", "/alerts");
      if (assistantOn) {
        // #2497: a wrapped label can cover the bell without increasing the header's scrollWidth.
        await expect(launcher).toBeVisible();
        await expect(async () => {
          const [button, icon, label, bell] = await Promise.all([
            launcher.boundingBox(),
            launcher.locator("svg").boundingBox(),
            launcher.getByText("AI Асистент", { exact: true }).boundingBox(),
            alerts.boundingBox(),
          ]);
          if (!button || !icon || !label || !bell) throw new Error(`Missing header geometry at ${width}px`);
          expect(icon.width).toBeGreaterThanOrEqual(18);
          expect(button.x + button.width).toBeLessThan(bell.x);
          if (width >= 1280) {
            expect(label.width).toBeGreaterThan(1);
            expect(label.x).toBeGreaterThan(icon.x + icon.width);
            expect(label.x + label.width).toBeLessThan(button.x + button.width);
            expect(label.height).toBeLessThanOrEqual(icon.height);
          } else {
            expect(label.width).toBeLessThanOrEqual(1);
            expect(Math.min(button.width, button.height)).toBeGreaterThanOrEqual(width < 1024 ? 44 : 40);
            expect(icon.x + icon.width / 2).toBeCloseTo(button.x + button.width / 2, 0);
          }
        }).toPass({ timeout: 3000 });
      }
      await expect(header.getByRole("searchbox")).toHaveCount(0);
      const selector = header.getByRole("combobox", { name: "Організація" });
      if (await selector.count()) await expect(selector).toBeVisible();
      const bounds = await header.evaluate((element) => ({
        client: element.clientWidth,
        scroll: element.scrollWidth,
      }));
      expect(bounds.scroll).toBeLessThanOrEqual(bounds.client);
    }
    await page.setViewportSize({ width: 375, height: 900 });
    await header.getByRole("button", { name: "Відкрити меню" }).focus();
    // #2224: the Overview's own action is the first of the header's actions, then the account actions
    await page.keyboard.press("Tab");
    await expect(header.getByRole("button", { name: "Налаштувати Огляд" })).toBeFocused();
    // #2441: with the assistant on (as on the installation) its button follows the page's own action
    if (assistantOn) {
      await page.keyboard.press("Tab");
      await expect(launcher).toBeFocused();
    }
    await page.keyboard.press("Tab");
    await expect(header.getByRole("link", { name: "Відкрити тривоги" })).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(header.getByRole("button", { name: "Вийти з NEXOLAB" })).toBeFocused();
    const organizationSelector = header.getByRole("combobox", { name: "Організація" });
    if (await organizationSelector.count()) {
      await page.keyboard.press("Tab");
      await expect(organizationSelector).toBeFocused();
    }
    await header.getByRole("link", { name: "Відкрити тривоги" }).click();
    await expect(page).toHaveURL(/\/alerts$/);
    await page.goto("/");
    await page.getByTestId("platform-topbar").getByRole("button", { name: "Вийти з NEXOLAB" }).click();
    await expect(page).toHaveURL(/\/login$/);
  } finally {
    await context.close();
  }
});

test("refrigeration uses verified account context and blocks anonymous equipment reads", async ({
  browser,
}) => {
  const anonymous = await browser.newContext();
  try {
    const page = await anonymous.newPage();
    const equipmentReads: string[] = [];
    page.on("request", (request) => {
      if (request.url().includes("/api/v1/equipment")) equipmentReads.push(request.url());
    });
    await page.goto("/refrigeration/missing-account-fixture", { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("heading", { name: "Потрібен вхід до системи" })).toBeVisible();
    expect(equipmentReads).toHaveLength(0);
  } finally {
    await anonymous.close();
  }

  const context = await authenticatedContext(browser);
  try {
    const page = await context.newPage();
    await page.setViewportSize({ width: 375, height: 900 });
    await page.goto("/refrigeration/missing-account-fixture", { waitUntil: "domcontentloaded" });
    const header = page.getByTestId("platform-topbar");
    await expect(header.getByText("Viewer Acceptance", { exact: true })).toBeVisible();
    await expect(header.locator("[data-organization-id]")).toHaveAttribute(
      "data-organization-id",
      organizationId,
    );
    await expect(page.getByRole("heading", { name: "Обладнання недоступне" })).toBeVisible();
    await expect(header.getByRole("link", { name: "Нова сесія" })).toHaveCount(0);
    await expect(header.getByRole("button", { name: "Вийти з NEXOLAB" })).toBeVisible();
    await page.goto("/refrigeration", { waitUntil: "domcontentloaded" });
    await expect(
      page.getByTestId("platform-topbar").getByText("Viewer Acceptance", { exact: true }),
    ).toBeVisible();
    const createEquipment = page.getByRole("button", { name: "Додати вітрину" });
    if (await createEquipment.count()) await expect(createEquipment).toBeDisabled();
    await page.getByTestId("platform-topbar").getByRole("button", { name: "Вийти з NEXOLAB" }).click();
    await expect(page).toHaveURL(/\/login$/);
  } finally {
    await context.close();
  }
});

test("Overview visibility dialog contains keyboard focus and restores its opener", async ({ browser }) => {
  const context = await authenticatedContext(browser);
  const page = await context.newPage();
  const mutations = observeAcquisitionMutations(page);
  try {
    await page.goto("/", { waitUntil: "domcontentloaded" });
    const opener = page.getByRole("button", { name: "Налаштувати датчики на графіку Огляду" });
    await expect(opener).toBeEnabled();
    for (const width of [320, 390, 1280]) {
      await page.setViewportSize({ width, height: 900 });
      await opener.focus();
      await page.keyboard.press("Enter");
      const dialog = page.getByRole("dialog", { name: "Датчики на графіку Огляду" });
      await expect(dialog).toBeVisible();
      await expect
        .poll(() => dialog.evaluate((element) => element.contains(document.activeElement)))
        .toBe(true);
      const controls = await dialog
        .locator(
          "button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href]",
        )
        .count();
      for (const key of ["Tab", "Shift+Tab"]) {
        for (let index = 0; index < controls + 2; index++) {
          await page.keyboard.press(key);
          expect(await dialog.evaluate((element) => element.contains(document.activeElement))).toBe(true);
        }
      }
      // Native modal inertness also prevents programmatic background focus.
      await opener.evaluate((element) => element.focus());
      expect(await dialog.evaluate((element) => element.contains(document.activeElement))).toBe(true);
      expect(await dialog.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
      await page.keyboard.press("Escape");
      await expect(dialog).toHaveCount(0);
      await expect(opener).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(dialog).toBeVisible();
      await dialog.getByRole("button", { name: "Застосувати відображення" }).click();
      await expect(dialog).toHaveCount(0);
      await expect(opener).toBeFocused();
    }
    expect(mutations).toEqual([]);
  } finally {
    await context.close();
  }
});

test("Overview groups real catalog sensors and preserves display-only choices", async ({ browser }) => {
  const context = await authenticatedContext(browser);
  const page = await context.newPage();
  const mutations = observeAcquisitionMutations(page);
  const catalogRequests: Array<{ method: string; organization: string | undefined; authenticated: boolean }> =
    [];
  page.on("request", (request) => {
    if (!new URL(request.url()).pathname.startsWith("/api/v1/climate-chambers")) return;
    const headers = request.headers();
    catalogRequests.push({
      method: request.method(),
      organization: headers["x-organization-id"],
      authenticated: Boolean(headers.authorization?.startsWith("Bearer ")),
    });
  });
  // The controlled Device Agent fixture uses edge-live-01, whereas the real seeded
  // climate catalog uses edge-01. Only this read response supplies the matching test identity.
  await page.route("**/api/device-agent/xjp60d", async (route) => {
    expect(route.request().method()).toBe("GET");
    const response = await route.fetch();
    expect(response.status()).toBe(200);
    await route.fulfill({
      response,
      json: { ...(await response.json()), node_id: "edge-01", active_points: ["106-03", "106-04"] },
    });
  });
  try {
    await page.goto("/", { waitUntil: "domcontentloaded" });
    const opener = page.getByRole("button", { name: "Налаштувати датчики на графіку Огляду" });
    const dialog = page.getByRole("dialog", { name: "Датчики на графіку Огляду" });
    for (const width of [320, 375, 390, 768, 1280, 1440, 1920]) {
      await page.setViewportSize({ width, height: 900 });
      await expect(opener).toBeEnabled();
      await opener.click();
      const device = dialog.getByRole("checkbox", { name: /Показувати всі датчики приладу:.*106/ });
      await expect(dialog.getByText("Розташування: Кліматична камера №2")).toBeVisible();
      await expect(
        dialog.getByRole("checkbox", { name: "Показувати всі датчики камери: Кліматична камера №2" }),
      ).toHaveCount(0);
      await expect(device).toBeChecked();
      await dialog.getByRole("checkbox", { name: "Показувати 106-03 на Огляді", exact: true }).uncheck();
      await expect(device).toHaveAttribute("aria-checked", "mixed");
      await dialog.getByRole("searchbox").fill("106-03");
      await expect(
        dialog.getByRole("checkbox", { name: "Показувати 106-04 на Огляді", exact: true }),
      ).toHaveCount(0);
      await device.focus();
      await page.keyboard.press("Space");
      await expect(device).toBeChecked();
      await page.keyboard.press("Space");
      await expect(device).not.toBeChecked();
      await page.keyboard.press("Escape");
      await expect(opener).toBeFocused();
      await opener.click();
      const first = dialog.getByRole("checkbox", { name: "Показувати 106-03 на Огляді", exact: true });
      const second = dialog.getByRole("checkbox", { name: "Показувати 106-04 на Огляді", exact: true });
      await expect(first).toBeChecked();
      await expect(second).toBeChecked();
      await first.uncheck();
      await dialog.getByRole("button", { name: "Застосувати відображення" }).click();
      await page.reload({ waitUntil: "domcontentloaded" });
      await expect(opener).toBeEnabled();
      await opener.click();
      await expect(first).not.toBeChecked();
      await expect(second).toBeChecked();
      await expect(device).toHaveAttribute("aria-checked", "mixed");
      expect(await dialog.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
        ),
      ).toBe(true);
      await dialog.getByRole("button", { name: "Показати всі" }).click();
      await dialog.getByRole("button", { name: "Застосувати відображення" }).click();
    }
    await page.route("**/api/v1/climate-chambers", (route) =>
      route.fulfill({
        status: 503,
        json: { detail: { message: "catalog unavailable", code: "unavailable" } },
      }),
    );
    await opener.click();
    await expect(dialog.getByRole("status")).toContainText("Каталог камер недоступний");
    await expect(
      dialog.getByRole("checkbox", { name: "Показувати 106-03 на Огляді", exact: true }),
    ).toBeChecked();
    await expect(
      dialog.getByRole("checkbox", { name: "Показувати 106-04 на Огляді", exact: true }),
    ).toBeChecked();
    await page.keyboard.press("Escape");
    expect(catalogRequests.length).toBeGreaterThan(0);
    expect(
      catalogRequests.every(
        (request) =>
          request.method === "GET" && request.organization === organizationId && request.authenticated,
      ),
    ).toBe(true);
    expect(mutations).toEqual([]);
  } finally {
    await context.close();
  }
});

// #2224: the personal Overview — the nine checks of the brief that a browser on the bench can show.
const overviewModule = (page: Page, type: string) =>
  page.locator(`[data-testid="overview-module"][data-module="${type}"]`);

/**
 * The order of the modules in view mode without the stream state: that module is shown while the stream is
 * healthy and gives its place to the page's own status line otherwise, so it comes and goes with the stream.
 */
async function overviewViewOrder(page: Page): Promise<string[]> {
  return (await overviewOrder(page)).filter((type) => type !== "telemetry");
}

async function overviewOrder(page: Page): Promise<string[]> {
  return page
    .getByTestId("overview-module")
    .evaluateAll((slots) => slots.map((slot) => slot.getAttribute("data-module") ?? ""));
}

/** True when no two modules overlap on the screen. */
async function overviewModulesDoNotOverlap(page: Page): Promise<boolean> {
  return page.getByTestId("overview-module").evaluateAll((slots) => {
    const boxes = slots.map((slot) => slot.getBoundingClientRect());
    return boxes.every((a, i) =>
      boxes.every(
        (b, j) =>
          i >= j ||
          a.right <= b.left + 1 ||
          b.right <= a.left + 1 ||
          a.bottom <= b.top + 1 ||
          b.bottom <= a.top + 1,
      ),
    );
  });
}

test("personal Overview: arrange, resize, save, reload; no new subscription or history read (#2224)", async ({
  browser,
}) => {
  // several reloads of the page with its history: more than the default three minutes on a slow runner
  test.setTimeout(360_000);
  mkdirSync(evidenceDirectory, { recursive: true });
  const context = await authenticatedContext(browser);
  const page = await context.newPage();
  const requests = observeTelemetryRequests(page);
  const sockets = observeWebSockets(page);
  const mutations = observeAcquisitionMutations(page);
  const publicRequests = observePublicRuntimeRequests(page);
  const historyReads = () => requests.filter((item) => item.url.includes("/history")).length;
  const firstWindow: Record<string, { sensorRows: number; listTop: number; attentionTop: number }> = {};
  try {
    // 1. first sign-in, no saved layout: the default panel in view mode, the list and «Потребує уваги» in the
    //    first window, and «Налаштувати Огляд» inside the existing header row
    for (const [width, height] of [
      [1366, 768],
      [1920, 1080],
    ] as const) {
      await page.setViewportSize({ width, height });
      await page.goto("/", { waitUntil: "domcontentloaded" });
      await expect(overviewModule(page, "sensors")).toBeVisible();
      await expect(page.getByTestId("overview-sensor-row").first()).toBeVisible({ timeout: 60_000 });
      await expect(page.getByTestId("overview-module-editor")).toHaveCount(0);
      await expect(page.getByTestId("overview-editor-panel")).toHaveCount(0);
      const topbar = page.getByTestId("platform-topbar");
      await expect(topbar.getByTestId("overview-customize")).toBeVisible();
      const topbarBox = await topbar.boundingBox();
      const listBox = await overviewModule(page, "sensors").boundingBox();
      const attentionBox = await overviewModule(page, "attention").boundingBox();
      if (!topbarBox || !listBox || !attentionBox) throw new Error("Overview modules are not rendered");
      // the header is still one row (its minimum height), nothing was added above the list
      expect(topbarBox.height).toBeLessThanOrEqual(80);
      expect(listBox.y).toBeLessThan(height);
      expect(attentionBox.y).toBeLessThan(height);
      const rows = await page
        .getByTestId("overview-sensor-row")
        .evaluateAll(
          (items, limit) => items.filter((item) => item.getBoundingClientRect().bottom <= limit).length,
          height,
        );
      expect(rows).toBeGreaterThan(0);
      firstWindow[`${width}x${height}`] = {
        sensorRows: rows,
        listTop: Math.round(listBox.y),
        attentionTop: Math.round(attentionBox.y),
      };
      expect(await overviewModulesDoNotOverlap(page)).toBe(true);
      await page.screenshot({
        path: path.join(evidenceDirectory, `issue-2224-overview-view-${width}x${height}.png`),
      });
    }

    await page.setViewportSize({ width: 1366, height: 1200 });
    const plot = page.getByTestId("overview-history-chart-system").getByTestId("chart-renderer-host").first();
    await expect(plot).toBeVisible({ timeout: 60_000 });
    // the chart's canvas is marked: after the moves it must still be this very element
    await plot
      .locator("canvas")
      .first()
      .evaluate((canvas) => canvas.setAttribute("data-kept-through-moves", "yes"));
    const historyBefore = historyReads();
    const socketsBefore = sockets.urls.length;

    // 2. the chart moves without the list, changes its width, and both are kept after a reload
    await page.getByTestId("overview-customize").click();
    await expect(page.getByTestId("overview-editor-panel")).toBeVisible();
    await expect(page.getByTestId("overview-module-editor").first()).toBeVisible();
    await page.screenshot({ path: path.join(evidenceDirectory, "issue-2224-overview-edit-pc.png") });

    const up = page.getByRole("button", { name: "Вище: «Історія температур»" });
    await up.focus();
    await page.keyboard.press("Enter");
    await expect(
      page.getByTestId("overview-main-column").first().getByTestId("overview-module").first(),
    ).toHaveAttribute("data-module", "history");
    // the focus stays on the module that moved; the move is announced
    await expect
      .poll(() => overviewModule(page, "history").evaluate((slot) => slot.contains(document.activeElement)))
      .toBe(true);
    await expect(page.getByTestId("overview-layout-announcement")).toHaveText(
      "«Історія температур»: переміщено вище.",
    );
    await page.getByLabel("Розмір модуля «Історія температур»").selectOption("full");
    await expect(overviewModule(page, "history")).toHaveAttribute("data-size", "full");
    expect(await overviewModulesDoNotOverlap(page)).toBe(true);

    // dragging by the handle: the place of insertion is marked, Esc cancels, a drop is unambiguous
    const handle = page.getByRole("button", { name: "Перемістити модуль «Стан інфраструктури»" });
    await handle.scrollIntoViewIfNeeded();
    const orderBeforeDrag = await overviewOrder(page);
    const dragTo = async (release: boolean) => {
      const from = await handle.boundingBox();
      const to = await overviewModule(page, "attention").boundingBox();
      if (!from || !to) throw new Error("Drag geometry is not available");
      await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
      await page.mouse.down();
      await page.mouse.move(to.x + to.width / 2, to.y + 12, { steps: 8 });
      await expect(page.getByTestId("overview-drop-marker")).toBeVisible();
      if (release) await page.mouse.up();
    };
    await dragTo(false);
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("overview-drop-marker")).toHaveCount(0);
    await page.mouse.up();
    expect(await overviewOrder(page)).toEqual(orderBeforeDrag);
    await dragTo(true);
    await expect(page.getByTestId("overview-drop-marker")).toHaveCount(0);
    const afterDrag = await overviewOrder(page);
    expect(afterDrag.indexOf("infrastructure")).toBe(afterDrag.indexOf("attention") - 1);
    expect(await overviewModulesDoNotOverlap(page)).toBe(true);
    await page.screenshot({ path: path.join(evidenceDirectory, "issue-2224-overview-moved-pc.png") });

    await page.getByTestId("overview-editor-save").click();
    await expect(page.getByTestId("overview-editor-panel")).toHaveCount(0);
    // rearranging made no new history read, no new WebSocket, and the chart canvas is the same element
    expect(historyReads()).toBe(historyBefore);
    expect(sockets.urls.length).toBe(socketsBefore);
    await expect(plot.locator("canvas").first()).toHaveAttribute("data-kept-through-moves", "yes");

    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(overviewModule(page, "history")).toHaveAttribute("data-size", "full");
    const reloaded = await overviewViewOrder(page);
    expect(reloaded.indexOf("history")).toBeLessThan(reloaded.indexOf("sensors"));
    expect(reloaded.indexOf("infrastructure")).toBe(reloaded.indexOf("attention") - 1);
    expect(await overviewModulesDoNotOverlap(page)).toBe(true);
    await expect(page.getByTestId("overview-sensor-row").first()).toBeVisible({ timeout: 60_000 });
    await page.screenshot({ path: path.join(evidenceDirectory, "issue-2224-overview-saved-layout-pc.png") });

    // 3. remove the list: the chart works on its own; the list comes back from the catalogue, once
    await page.getByTestId("overview-customize").click();
    await page.getByRole("button", { name: "Прибрати з Огляду: «Вітрини й датчики»" }).click();
    await expect(overviewModule(page, "sensors")).toHaveCount(0);
    await expect(page.getByTestId("overview-removed-notice")).toContainText("залишилися без змін");
    await expect(plot).toBeVisible();
    await page.getByTestId("overview-add-module").click();
    const catalog = page.getByTestId("overview-module-catalog");
    await expect(catalog).toBeVisible();
    await page.screenshot({ path: path.join(evidenceDirectory, "issue-2224-overview-catalogue-pc.png") });
    await expect(
      catalog.locator('[data-testid="overview-catalog-item"][data-module="history"]'),
    ).toContainText("Уже на Огляді");
    await catalog.getByRole("button", { name: "Додати модуль «Вітрини й датчики»" }).click();
    await expect(overviewModule(page, "sensors")).toHaveCount(1);
    await expect
      .poll(() => overviewModule(page, "sensors").evaluate((slot) => slot.contains(document.activeElement)))
      .toBe(true);
    await expect(page.getByTestId("overview-sensor-row").first()).toBeVisible();

    // 4. settings: cancel returns the saved view; a saved setting survives the reload; the default layout
    //    applies only after it is saved
    await page.getByRole("button", { name: "Налаштування модуля «Історія температур»" }).click();
    await page.getByLabel("Початковий період графіка").selectOption("6h");
    await page.getByTestId("overview-editor-cancel").click();
    await expect(page.getByTestId("overview-editor-panel")).toHaveCount(0);
    expect(await overviewViewOrder(page)).toEqual(reloaded);

    await page.getByTestId("overview-customize").click();
    await page.getByRole("button", { name: "Налаштування модуля «Історія температур»" }).click();
    await page.getByLabel("Початковий період графіка").selectOption("6h");
    await page.getByTestId("overview-editor-save").click();
    await expect(page.getByTestId("overview-editor-panel")).toHaveCount(0);
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(
      page.getByTestId("overview-history-chart-system").getByRole("button", { name: "6 годин" }),
    ).toHaveAttribute("aria-pressed", "true", { timeout: 60_000 });

    await page.getByTestId("overview-customize").click();
    await page.getByTestId("overview-restore-default").click();
    await expect(page.getByTestId("overview-default-preview")).toBeVisible();
    await expect(overviewModule(page, "history")).toHaveAttribute("data-size", "two_thirds");
    await page.getByTestId("overview-editor-cancel").click();
    await expect(overviewModule(page, "history")).toHaveAttribute("data-size", "full");
    await page.getByTestId("overview-customize").click();
    await page.getByTestId("overview-restore-default").click();
    await page.getByTestId("overview-editor-save").click();
    await expect(overviewModule(page, "history")).toHaveAttribute("data-size", "two_thirds");
    const restored = await overviewViewOrder(page);
    expect(restored.indexOf("sensors")).toBeLessThan(restored.indexOf("history"));

    // one click from a sensor row to its 24-hour history
    const sensorLink = page.getByTestId("overview-sensor-row").first().locator("a[title]");
    const href = await sensorLink.getAttribute("href");
    expect(href).toContain("range=24h");
    await sensorLink.click();
    await expect.poll(() => new URL(page.url()).searchParams.get("range")).toBe("24h");

    expect(mutations).toEqual([]);
    expect(publicRequests).toEqual([]);
    writeFileSync(
      path.join(evidenceDirectory, "issue-2224-overview-layout-summary.json"),
      `${JSON.stringify(
        {
          firstWindow,
          historyReadsBeforeEditing: historyBefore,
          historyReadsAfterRearranging: historyBefore,
          webSocketsBeforeEditing: socketsBefore,
          webSocketsAfterRearranging: socketsBefore,
          chartCanvasKeptAcrossMoves: true,
          reloadKeepsOrderAndSize: true,
          publicRequests,
          acquisitionMutations: mutations,
        },
        null,
        2,
      )}\n`,
    );
  } finally {
    await context.close();
  }
});

test("personal Overview on a phone: every edit action without dragging, no horizontal scroll (#2224)", async ({
  browser,
}) => {
  mkdirSync(evidenceDirectory, { recursive: true });
  const context = await authenticatedContext(browser);
  const page = await context.newPage();
  try {
    for (const [width, height] of [
      [390, 844],
      [360, 800],
    ] as const) {
      await page.setViewportSize({ width, height });
      await page.goto("/", { waitUntil: "domcontentloaded" });
      await expect(overviewModule(page, "sensors")).toBeVisible();
      // one column: the phone shows the list order. The stream state is its first block: the module while
      // the stream is healthy, the page's own status line (and no second copy of it) otherwise.
      const viewOrder = await overviewViewOrder(page);
      expect(viewOrder.slice(0, 2)).toEqual(["sensors", "history"]);
      // the stream state is on the screen once: as the module, or as the page's status line
      await expect(page.getByLabel("Стан вимірювань наживо")).toHaveCount(1);
      await expectNoDocumentOverflow(page, width);

      const customize = page.getByTestId("overview-customize");
      const customizeBox = await customize.boundingBox();
      expect(customizeBox?.width ?? 0).toBeGreaterThanOrEqual(44);
      expect(customizeBox?.height ?? 0).toBeGreaterThanOrEqual(44);
      await customize.click();
      await expect(page.getByTestId("overview-editor-panel")).toBeVisible();
      await expectNoDocumentOverflow(page, width);

      // touch targets of the card controls
      const controls = overviewModule(page, "history")
        .getByTestId("overview-module-editor")
        .getByRole("button");
      for (let index = 0; index < (await controls.count()); index++) {
        const box = await controls.nth(index).boundingBox();
        expect(box?.width ?? 0).toBeGreaterThanOrEqual(44);
        expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
      }

      // move by buttons, by keyboard, resize, remove, add back — no dragging
      await page.getByRole("button", { name: "Вище: «Історія температур»" }).click();
      expect((await overviewOrder(page)).slice(0, 3)).toEqual(["telemetry", "history", "sensors"]);
      await page.getByRole("button", { name: "Перемістити модуль «Історія температур»" }).focus();
      await page.keyboard.press("ArrowDown");
      expect((await overviewOrder(page)).slice(0, 3)).toEqual(["telemetry", "sensors", "history"]);
      await expect
        .poll(() => overviewModule(page, "history").evaluate((slot) => slot.contains(document.activeElement)))
        .toBe(true);
      await page.getByLabel("Розмір модуля «Зведення»").selectOption("two_thirds");
      await page.getByRole("button", { name: "Прибрати з Огляду: «Зведення»" }).click();
      await expect(overviewModule(page, "summary")).toHaveCount(0);
      await page.getByTestId("overview-add-module").click();
      await page
        .getByTestId("overview-module-catalog")
        .getByRole("button", { name: "Додати модуль «Зведення»" })
        .click();
      await expect(overviewModule(page, "summary")).toHaveCount(1);
      await expectNoDocumentOverflow(page, width);
      if (width === 390) {
        await page.screenshot({ path: path.join(evidenceDirectory, "issue-2224-overview-edit-phone.png") });
      }

      // «Зберегти» and «Скасувати» are on the screen without scrolling to them
      for (const id of ["overview-editor-save", "overview-editor-cancel"]) {
        const box = await page.getByTestId(id).boundingBox();
        if (!box) throw new Error(`${id} is not rendered`);
        expect(box.y).toBeGreaterThanOrEqual(0);
        expect(box.y + box.height).toBeLessThanOrEqual(height + 1);
        expect(box.height).toBeGreaterThanOrEqual(44);
      }
      // the page still scrolls vertically while editing
      await page.mouse.wheel(0, 400);
      await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
      await page.getByTestId("overview-editor-cancel").click();
      await expect(page.getByTestId("overview-editor-panel")).toHaveCount(0);
      expect(await overviewViewOrder(page)).toEqual(viewOrder);
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/", { waitUntil: "domcontentloaded" });
    await expect(overviewModule(page, "sensors")).toBeVisible();
    await page.screenshot({ path: path.join(evidenceDirectory, "issue-2224-overview-view-phone.png") });
  } finally {
    await context.close();
  }
});

test("personal Overview: profiles are isolated, closed modules stay closed, bad records are survived (#2224)", async ({
  browser,
}) => {
  const context = await authenticatedContext(browser);
  let identityId = "";
  let secondUser = false;
  let restricted = false;
  await context.route("**/api/v1/auth/session", async (route) => {
    if (route.request().method() !== "GET") {
      await route.continue();
      return;
    }
    const response = await route.fetch();
    const payload = await response.json();
    identityId = String(payload.identity.id);
    // the same browser, another signed-in person
    if (secondUser) payload.identity.id = `${identityId}-second`;
    if (restricted) {
      for (const membership of payload.memberships)
        membership.permissions = ["dashboard.read", "reports.read"];
    }
    await route.fulfill({ response, json: payload });
  });
  const page = await context.newPage();
  const storageKey = (id: string) =>
    `nexolab.overview.layout.v1:live:${encodeURIComponent(organizationId)}:${encodeURIComponent(id)}`;
  try {
    await page.setViewportSize({ width: 1366, height: 900 });
    await page.goto("/", { waitUntil: "domcontentloaded" });
    await expect(overviewModule(page, "sensors")).toBeVisible();

    // the first user removes «Зведення» and saves
    await page.getByTestId("overview-customize").click();
    await page.getByRole("button", { name: "Прибрати з Огляду: «Зведення»" }).click();
    await page.getByTestId("overview-editor-save").click();
    await expect(overviewModule(page, "summary")).toHaveCount(0);
    expect(
      await page.evaluate((key) => window.localStorage.getItem(key) !== null, storageKey(identityId)),
    ).toBe(true);

    // 6. another user in the same browser starts from the default layout and does not touch the first one's
    secondUser = true;
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(overviewModule(page, "summary")).toBeVisible();
    secondUser = false;
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(overviewModule(page, "sensors")).toBeVisible();
    await expect(overviewModule(page, "summary")).toHaveCount(0);

    // 6. a restricted role: closed modules are not in the catalogue, and a record naming them opens nothing
    restricted = true;
    await page.evaluate((key) => {
      window.localStorage.setItem(
        key,
        JSON.stringify({
          version: 1,
          revision: 9,
          savedAt: "forged",
          modules: [
            { type: "attention", size: "third", settings: {} },
            { type: "infrastructure", size: "third", settings: {} },
            { type: "sensors", size: "two_thirds", settings: {} },
          ],
        }),
      );
    }, storageKey(identityId));
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(overviewModule(page, "sensors")).toBeVisible();
    await expect(overviewModule(page, "attention")).toHaveCount(0);
    await expect(overviewModule(page, "infrastructure")).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "Потребує уваги" })).toHaveCount(0);
    await page.getByTestId("overview-customize").click();
    await page.getByTestId("overview-add-module").click();
    const catalog = page.getByTestId("overview-module-catalog");
    await expect(catalog.locator('[data-module="attention"]')).toHaveCount(0);
    await expect(catalog.locator('[data-module="infrastructure"]')).toHaveCount(0);
    await expect(catalog.locator('[data-module="summary"]')).toHaveCount(1);
    await page.getByTestId("overview-editor-cancel").click();
    restricted = false;

    // 7. a broken record: the page works with the default layout
    await page.evaluate((key) => window.localStorage.setItem(key, "{broken"), storageKey(identityId));
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(overviewModule(page, "sensors")).toBeVisible();
    await expect(overviewModule(page, "summary")).toBeVisible();

    // 7. an empty layout is a valid saved choice, with the way back
    await page.getByTestId("overview-customize").click();
    for (const title of [
      "Стан телеметрії",
      "Вітрини й датчики",
      "Історія температур",
      "Потребує уваги",
      "Стан інфраструктури",
      "Зведення",
      "Активні лабораторні сесії",
      "Схеми обладнання",
    ]) {
      await page.getByRole("button", { name: `Прибрати з Огляду: «${title}»` }).click();
    }
    await expect(page.getByTestId("overview-module")).toHaveCount(0);
    await page.getByTestId("overview-editor-save").click();
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.getByTestId("overview-empty-layout")).toBeVisible();
    await expect(page.getByTestId("overview-module")).toHaveCount(0);

    // 7. a conflict between tabs: the draft is kept and nothing is overwritten without a choice
    await page
      .getByTestId("overview-empty-layout")
      .getByRole("button", { name: "Повернути типову розкладку" })
      .click();
    await expect(page.getByTestId("overview-default-preview")).toBeVisible();
    const otherTab = await context.newPage();
    await otherTab.setViewportSize({ width: 1366, height: 900 });
    await otherTab.goto("/", { waitUntil: "domcontentloaded" });
    await otherTab
      .getByTestId("overview-empty-layout")
      .getByRole("button", { name: "Додати модуль" })
      .click();
    await otherTab
      .getByTestId("overview-module-catalog")
      .getByRole("button", { name: "Додати модуль «Зведення»" })
      .click();
    await otherTab.getByTestId("overview-editor-save").click();
    await expect(overviewModule(otherTab, "summary")).toBeVisible();
    await otherTab.close();

    await expect(page.getByTestId("overview-layout-conflict")).toBeVisible();
    await expect(page.getByTestId("overview-editor-save")).toBeDisabled();
    // the draft (the default layout) is still on the screen
    await expect(overviewModule(page, "sensors")).toBeVisible();
    await page.screenshot({ path: path.join(evidenceDirectory, "issue-2224-overview-tab-conflict-pc.png") });
    await page.getByRole("button", { name: "Зберегти мою чернетку замість новішої" }).click();
    await expect(page.getByTestId("overview-editor-panel")).toHaveCount(0);
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(overviewModule(page, "sensors")).toBeVisible();
    await expect(overviewModule(page, "history")).toBeVisible();

    // 7. the browser refuses the write: the failure is shown and the draft can be saved again
    await page.getByTestId("overview-customize").click();
    await page.getByRole("button", { name: "Прибрати з Огляду: «Схеми обладнання»" }).click();
    await page.evaluate(() => {
      const original = Storage.prototype.setItem;
      (window as unknown as { restoreSetItem: () => void }).restoreSetItem = () => {
        Storage.prototype.setItem = original;
      };
      Storage.prototype.setItem = () => {
        throw new DOMException("quota", "QuotaExceededError");
      };
    });
    await page.getByTestId("overview-editor-save").click();
    await expect(page.getByTestId("overview-layout-save-failed")).toBeVisible();
    await expect(overviewModule(page, "layouts")).toHaveCount(0);
    await page.evaluate(() => (window as unknown as { restoreSetItem: () => void }).restoreSetItem());
    await page.getByTestId("overview-editor-save").click();
    await expect(page.getByTestId("overview-editor-panel")).toHaveCount(0);
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(overviewModule(page, "sensors")).toBeVisible();
    await expect(overviewModule(page, "layouts")).toHaveCount(0);

    // 8. the signal of the page stays after «Потребує уваги» is removed: a real open alert or deviation is
    //    named in the shell; in the ordinary state the shell shows nothing extra
    const deviations = await overviewModule(page, "attention").getByTestId("overview-deviation").count();
    await page.getByTestId("overview-customize").click();
    await page.getByRole("button", { name: "Прибрати з Огляду: «Потребує уваги»" }).click();
    await page.getByTestId("overview-editor-save").click();
    await expect(overviewModule(page, "attention")).toHaveCount(0);
    const signal = page.getByTestId("overview-attention-signal");
    if (deviations > 0) {
      await expect(signal).toBeVisible();
      await expect(signal).toContainText("Потребує уваги");
      await expect(signal).toContainText(/відхилень датчиків — \d+/);
    }
    writeFileSync(
      path.join(evidenceDirectory, "issue-2224-overview-profiles-summary.json"),
      `${JSON.stringify(
        {
          secondUserStartsFromDefault: true,
          restrictedRoleCatalogueHidesClosedModules: true,
          forgedRecordOpensNothing: true,
          brokenRecordFallsBackToDefault: true,
          emptyLayoutSavedAndShown: true,
          tabConflictNeedsAChoice: true,
          refusedSaveKeepsTheDraft: true,
          shellSignalShownForDeviations: deviations > 0 ? (await signal.count()) > 0 : null,
        },
        null,
        2,
      )}\n`,
    );
  } finally {
    await context.close();
  }
});

test("grouped navigation shows destinations allowed for the viewer", async ({ browser }) => {
  const context = await authenticatedContext(browser);
  const page = await context.newPage();
  const mutations = observeAcquisitionMutations(page);
  // #1956: cabinets right after Overview; the scheme catalog is an administration tool
  const destinations = [
    "/",
    "/refrigeration",
    "/live",
    "/alerts",
    "/energy",
    // #2288: the AI assistant is listed only in builds that turn it on; #2441: this acceptance build does, as the
    // installation does, and the viewer has its permissions
    ...(process.env.NEXT_PUBLIC_NEXOLAB_ASSISTANT?.trim().toLowerCase() === "on" ? ["/assistant"] : []),
    "/sessions",
    "/reports",
    "/nodes",
    // #2054: «Обладнання» and «Схеми обладнання» need equipment.manage / layout.draft.edit (viewer: read-only URL)
    "/settings",
  ];
  try {
    for (const width of [320, 390, 1280]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto("/", { waitUntil: "domcontentloaded" });
      await expect(page.getByText("Viewer Acceptance", { exact: true })).toBeVisible();
      if (width < 1024)
        await page.getByTestId("platform-topbar").getByRole("button", { name: "Відкрити меню" }).click();
      const navigation = page.getByRole("navigation", { name: "Головна навігація" });
      for (const group of ["Моніторинг", "Випробування", "Адміністрування"])
        await expect(navigation.getByRole("region", { name: group })).toBeVisible();
      const links = navigation.getByRole("link");
      await expect(links).toHaveCount(destinations.length);
      await links.first().focus();
      for (let index = 0; index < destinations.length; index++) {
        await expect(links.nth(index)).toHaveAttribute("href", destinations[index]);
        await expect(links.nth(index)).toBeFocused();
        await expect(links.nth(index)).toBeInViewport();
        if (index < destinations.length - 1) await page.keyboard.press("Tab");
      }
      await expect(navigation.locator('[aria-current="page"]')).toHaveCount(1);
      await expect(navigation.getByRole("link", { name: "Поштомати", exact: true })).toHaveCount(0);
      await expect(navigation.getByRole("link", { name: "Камери", exact: true })).toHaveCount(0);
      const sessions = navigation.getByRole("link", { name: "Сесії випробувань", exact: true });
      await sessions.focus();
      await page.keyboard.press("Enter");
      await expect(page).toHaveURL(/\/sessions$/);
      await expect(
        page.getByTestId("platform-topbar").getByText("Viewer Acceptance", { exact: true }),
      ).toBeVisible();
      if (width < 1024)
        await expect
          .poll(() => navigation.evaluate((element) => element.getBoundingClientRect().right))
          .toBeLessThanOrEqual(0);
    }
    expect(mutations).toEqual([]);
  } finally {
    await context.close();
  }
});

test("navigation follows a restricted selected membership on mobile and desktop", async ({ browser }) => {
  const context = await authenticatedContext(browser);
  await context.route("**/api/v1/auth/session", async (route) => {
    if (route.request().method() !== "GET") {
      await route.continue();
      return;
    }
    const response = await route.fetch();
    const payload = await response.json();
    for (const membership of payload.memberships) {
      membership.permissions = ["dashboard.read", "reports.read"];
    }
    await route.fulfill({ response, json: payload });
  });
  const page = await context.newPage();
  try {
    for (const width of [390, 1280]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto("/", { waitUntil: "domcontentloaded" });
      await expect(page.getByText("Viewer Acceptance", { exact: true })).toBeVisible();
      if (width < 1024) {
        await page.getByTestId("platform-topbar").getByRole("button", { name: "Відкрити меню" }).click();
      }
      const navigation = page.getByRole("navigation", { name: "Головна навігація" });
      for (const name of ["Огляд", "Сесії випробувань", "Звіти", "Налаштування"]) {
        await expect(navigation.getByRole("link", { name, exact: true })).toBeVisible();
      }
      for (const name of [
        "Графіки",
        "Енергомоніторинг",
        "AI Асистент",
        "Тривоги",
        "Вузли",
        "Камери",
        "Поштомати",
      ]) {
        await expect(navigation.getByRole("link", { name, exact: true })).toHaveCount(0);
      }
      await expect(page.getByRole("link", { name: "Відкрити тривоги" })).toHaveCount(0);
    }
  } finally {
    await context.close();
  }
});

test("desktop sidebar keeps its icon mode and viewer access without shrinking the mobile drawer", async ({
  browser,
}) => {
  const context = await authenticatedContext(browser);
  const page = await context.newPage();
  const navigation = page.getByRole("navigation", { name: "Головна навігація" });
  const sidebar = page.locator("aside").filter({ has: navigation });
  const content = page.locator(".platform-content");
  const charts = navigation.getByRole("link", { name: "Графіки", exact: true });
  const chartsLabel = charts.getByText("Графіки", { exact: true });
  const collapse = page.getByRole("button", { name: "Згорнути бічну панель", exact: true });
  const expand = page.getByRole("button", { name: "Розгорнути бічну панель", exact: true });
  const desktop = { width: 1280, height: 900 };
  const expectDesktopWidth = async (width: number) => {
    await expect(sidebar).toHaveCSS("width", `${width}px`);
    await expect(content).toHaveCSS("padding-left", `${width}px`);
  };
  try {
    await page.setViewportSize(desktop);
    await page.goto("/", { waitUntil: "domcontentloaded" });
    await expect(charts).toBeVisible();
    await expectDesktopWidth(264);
    await collapse.press("Enter");
    await expectDesktopWidth(76);
    await expect(navigation.getByRole("link", { name: "Огляд", exact: true })).toHaveAttribute(
      "aria-current",
      "page",
    );
    await expect(charts).toHaveAttribute("href", "/live");
    for (const name of ["Камери", "Поштомати", "Обладнання"]) {
      await expect(navigation.getByRole("link", { name, exact: true })).toHaveCount(0);
    }
    await charts.focus();
    const tooltip = page.getByRole("tooltip");
    await expect(tooltip).toHaveText("Графіки");
    await expect(tooltip).toBeInViewport();
    await page.keyboard.press("Escape");
    await expect(tooltip).toBeHidden();
    await expect(charts).toBeFocused();

    await page.reload({ waitUntil: "domcontentloaded" });
    await expectDesktopWidth(76);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole("button", { name: "Відкрити меню", exact: true }).click();
    await expect(sidebar).toHaveCSS("width", "264px");
    await expect(content).toHaveCSS("padding-left", "0px");
    await expect(expand).toBeHidden();
    await expect(chartsLabel).toBeInViewport();
    // A visually hidden label can still intersect the viewport as a single pixel.
    await expect.poll(() => chartsLabel.evaluate((label) => label.clientWidth)).toBeGreaterThan(20);
    await sidebar.getByRole("button", { name: "Закрити меню", exact: true }).click();

    await page.setViewportSize(desktop);
    await expectDesktopWidth(76);
    await expand.click();
    await expectDesktopWidth(264);
    await expect(chartsLabel).toBeVisible();
  } finally {
    await context.close();
  }
});
