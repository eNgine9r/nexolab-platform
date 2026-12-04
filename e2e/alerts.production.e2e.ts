import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";

import { expect, request, test, type APIRequestContext, type Page } from "@playwright/test";

const apiBaseUrl = process.env.NEXOLAB_ALERTS_API_BASE_URL ?? "http://127.0.0.1:8083";
const mqttHost = process.env.NEXOLAB_ALERTS_MQTT_HOST ?? "127.0.0.1";
const mqttPort = process.env.NEXOLAB_ALERTS_MQTT_PORT ?? "1885";
const mqttTopic = process.env.NEXOLAB_ALERTS_MQTT_TOPIC ?? "nexolab/telemetry";
const organizationA = required("NEXOLAB_ALERTS_ORGANIZATION_A");
const organizationB = required("NEXOLAB_ALERTS_ORGANIZATION_B");
const managerAToken = required("NEXOLAB_ALERTS_MANAGER_A_TOKEN");
const managerBToken = required("NEXOLAB_ALERTS_MANAGER_B_TOKEN");
const viewerAToken = required("NEXOLAB_ALERTS_VIEWER_A_TOKEN");

const inventoryFixture = {
  items: [
    {
      key: "106-03|temperature.probe",
      channel_ref_id: "alerts-selector-106-03",
      node_id: "edge-01",
      equipment_id: "K106",
      equipment_name: "K106",
      climate_chamber_id: "alerts-selector-chamber",
      climate_chamber_code: "LAB-ALERTS",
      climate_chamber_name: "Alerts acceptance laboratory",
      equipment_type: "temperature_controller",
      laboratory: "Alerts acceptance laboratory",
      zone: "Alert zone",
      channel_id: "106-03",
      channel_name: "Probe 106-03",
      metric: "temperature.probe",
      native_unit: "degC",
      source: "alerts-selector-browser-fixture",
      quality: "valid",
      alarm: "high",
      latest: null,
    },
    {
      key: "200-01|energy.active_power",
      channel_ref_id: "alerts-selector-200-01",
      node_id: "edge-02",
      equipment_id: "M200",
      equipment_name: "Energy meter 200",
      climate_chamber_id: "alerts-selector-chamber",
      climate_chamber_code: "LAB-ALERTS",
      climate_chamber_name: "Alerts acceptance laboratory",
      equipment_type: "energy_meter",
      laboratory: "Alerts acceptance laboratory",
      zone: "Alert zone",
      channel_id: "200-01",
      channel_name: "Power M200",
      metric: "energy.active_power",
      native_unit: "W",
      source: "alerts-selector-browser-fixture",
      quality: "valid",
      alarm: null,
      latest: null,
    },
  ],
  total: 2,
  limit: 200,
  offset: 0,
  has_more: false,
};

interface AlertRuleResponse {
  id: string;
  organization_id: string;
  current_version: number;
  version: {
    id: string;
    version: number;
  };
}

interface AlertResponse {
  id: string;
  organization_id: string;
  rule_id: string;
  state: "active" | "acknowledged" | "resolved" | "closed";
  node_id: string;
  equipment_id: string;
  channel_id: string;
  metric: string;
  maximum_deviation: number;
}

interface AlertPageResponse {
  items: AlertResponse[];
  count: number;
}

interface TransitionResponse {
  id: string;
  event_type: string;
  actor_id: string;
  actor_source: string;
  idempotency_key: string;
}

interface TransitionPageResponse {
  items: TransitionResponse[];
  count: number;
}

function required(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is required`);
  return value;
}

function authHeaders(token: string, organizationId: string): Record<string, string> {
  return {
    Authorization: `Bearer ${token}`,
    "X-Organization-ID": organizationId,
    Accept: "application/json",
  };
}

async function apiContext(token?: string, organizationId?: string): Promise<APIRequestContext> {
  return request.newContext({
    baseURL: apiBaseUrl,
    extraHTTPHeaders:
      token && organizationId
        ? authHeaders(token, organizationId)
        : {
            Accept: "application/json",
          },
  });
}

function rulePayload(name: string): Record<string, unknown> {
  return {
    name,
    description: "Controlled production alert acceptance",
    severity: "critical",
    node_id: "edge-01",
    equipment_id: "K106",
    channel_id: "106-03",
    metric: "temperature.probe",
    condition: "threshold_high",
    trigger_threshold: 8,
    clear_threshold: 7,
    minimum_duration_seconds: 2,
    clear_duration_seconds: 2,
    debounce_seconds: 0,
    cooldown_seconds: 1,
    configuration: {
      acceptance: true,
      standard: "ISO 23953",
    },
  };
}

function publishTelemetry(
  capturedAt: Date,
  value: number,
  eventId: string = randomUUID(),
): { eventId: string; payload: Record<string, unknown> } {
  const payload = {
    event_id: eventId,
    node_id: "edge-01",
    captured_at: capturedAt.toISOString(),
    metric: "temperature.probe",
    value,
    unit: "degC",
    quality: "valid",
    source: "alerts-browser-acceptance",
    equipment_id: "K106",
    channel_id: "106-03",
    organization_id: organizationA,
  };
  execFileSync(
    "mosquitto_pub",
    ["-h", mqttHost, "-p", mqttPort, "-t", mqttTopic, "-m", JSON.stringify(payload), "-q", "1"],
    { stdio: "inherit" },
  );
  return { eventId, payload };
}

async function expectAlertCount(
  context: APIRequestContext,
  path: string,
  expected: number,
  ruleId?: string,
): Promise<AlertPageResponse> {
  let body: AlertPageResponse | null = null;
  let matchingItems: AlertPageResponse["items"] = [];
  await expect
    .poll(
      async () => {
        const response = await context.get(path);
        expect(response.status()).toBe(200);
        body = (await response.json()) as AlertPageResponse;
        matchingItems = ruleId ? body.items.filter((item) => item.rule_id === ruleId) : body.items;
        return matchingItems.length;
      },
      { timeout: 30_000 },
    )
    .toBe(expected);
  if (!body) throw new Error(`No response body returned for ${path}`);
  return { items: matchingItems, count: matchingItems.length };
}

async function expectAlertState(
  context: APIRequestContext,
  alertId: string,
  expected: AlertResponse["state"],
): Promise<AlertResponse> {
  let alert: AlertResponse | null = null;
  await expect
    .poll(
      async () => {
        const response = await context.get(`/api/v1/alerts/${alertId}`);
        expect(response.status()).toBe(200);
        alert = (await response.json()) as AlertResponse;
        return alert.state;
      },
      { timeout: 30_000 },
    )
    .toBe(expected);
  if (!alert) throw new Error(`Alert ${alertId} was not returned`);
  return alert;
}

async function installBrowserCredentials(
  page: Page,
  accessToken: string,
  organizationId: string,
): Promise<void> {
  await page.addInitScript(
    ({ token, organization }) => {
      if (window.location.protocol === "about:") return;
      window.sessionStorage.setItem("nexolab.acceptance.access-token", token);
      window.sessionStorage.setItem("nexolab.acceptance.organization-id", organization);
    },
    { token: accessToken, organization: organizationId },
  );
}

async function expectNoDocumentOverflow(page: Page, width: number): Promise<void> {
  await page.setViewportSize({ width, height: width === 360 ? 800 : 1000 });
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(1);
}

test("production alerts enforce deterministic lifecycle on Next.js, FastAPI, PostgreSQL and MQTT", async ({
  page,
}) => {
  const anonymous = await apiContext();
  const managerA = await apiContext(managerAToken, organizationA);
  const managerB = await apiContext(managerBToken, organizationB);
  const viewerA = await apiContext(viewerAToken, organizationA);

  try {
    const anonymousResponse = await anonymous.get("/api/v1/alerts/latest", {
      headers: { "X-Organization-ID": organizationA },
    });
    expect(anonymousResponse.status()).toBe(401);

    const ruleName = `Acceptance high temperature ${randomUUID()}`;
    const createA = await managerA.post("/api/v1/alerts/rules", {
      data: rulePayload(ruleName),
    });
    expect(createA.status()).toBe(201);
    const ruleA = (await createA.json()) as AlertRuleResponse;
    expect(ruleA.organization_id).toBe(organizationA);
    expect(ruleA.current_version).toBe(1);

    const createB = await managerB.post("/api/v1/alerts/rules", {
      data: rulePayload(ruleName),
    });
    expect(createB.status()).toBe(201);
    const ruleB = (await createB.json()) as AlertRuleResponse;
    expect(ruleB.organization_id).toBe(organizationB);
    expect(ruleB.id).not.toBe(ruleA.id);

    const viewerCreate = await viewerA.post("/api/v1/alerts/rules", {
      data: rulePayload(`Viewer denied ${randomUUID()}`),
    });
    expect(viewerCreate.status()).toBe(403);

    const foreignRule = await managerB.get(`/api/v1/alerts/rules/${ruleA.id}`);
    expect(foreignRule.status()).toBe(404);

    const revised = await managerA.put(`/api/v1/alerts/rules/${ruleA.id}`, {
      data: {
        ...rulePayload(ruleName),
        enabled: true,
      },
    });
    expect(revised.status()).toBe(200);
    const revisedRule = (await revised.json()) as AlertRuleResponse;
    expect(revisedRule.current_version).toBe(2);
    expect(revisedRule.version.id).not.toBe(ruleA.version.id);

    const base = new Date();
    publishTelemetry(base, 8.6);
    publishTelemetry(new Date(base.getTime() + 1_000), 7.5);
    await expectAlertCount(managerA, "/api/v1/alerts/latest", 0, ruleA.id);

    publishTelemetry(new Date(base.getTime() + 10_000), 8.7);
    const sustained = publishTelemetry(new Date(base.getTime() + 13_000), 9.4);
    const latest = await expectAlertCount(managerA, "/api/v1/alerts/latest", 1, ruleA.id);
    const alert = latest.items[0];
    expect(alert.organization_id).toBe(organizationA);
    expect(alert.node_id).toBe("edge-01");
    expect(alert.equipment_id).toBe("K106");
    expect(alert.channel_id).toBe("106-03");
    expect(alert.metric).toBe("temperature.probe");
    expect(alert.maximum_deviation).toBeCloseTo(1.4);

    publishTelemetry(new Date(base.getTime() + 13_000), 9.4, sustained.eventId);
    publishTelemetry(new Date(base.getTime() + 11_000), 12.5);
    await expectAlertCount(managerA, "/api/v1/alerts/latest", 1, ruleA.id);

    const foreignAlert = await managerB.get(`/api/v1/alerts/${alert.id}`);
    expect(foreignAlert.status()).toBe(404);

    const viewerList = await viewerA.get("/api/v1/alerts/latest");
    expect(viewerList.status()).toBe(200);
    const viewerAcknowledge = await viewerA.post(`/api/v1/alerts/${alert.id}/acknowledge`, {
      headers: { "Idempotency-Key": `viewer-denied-${randomUUID()}` },
      data: { reason: "Viewer must not mutate alerts" },
    });
    expect(viewerAcknowledge.status()).toBe(403);

    await installBrowserCredentials(page, managerAToken, organizationA);
    let inventoryFixtureHits = 0;
    await page.route(/\/api\/v1\/live-dashboards\/channel-inventory(?:\?.*)?$/, async (route) => {
      inventoryFixtureHits += 1;
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(inventoryFixture),
      });
    });
    const pageErrors: string[] = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));
    await page.setViewportSize({ width: 360, height: 800 });
    await page.goto("/alerts", { waitUntil: "networkidle" });
    await expect(page.getByTestId("alerts-workspace")).toBeVisible();
    // #2128: the list comes first; the sensor filter is one line until it is opened
    const sensorFilter = page.getByTestId("alerts-sensor-filter");
    await expect(sensorFilter.locator("summary")).toContainText("усі датчики");
    expect(await sensorFilter.evaluate((element) => (element as HTMLDetailsElement).open)).toBe(false);
    await expect(page.getByTestId("alert-reason")).toHaveText("Температура 9,4 °C — вище межі 8 °C");
    await sensorFilter.locator("summary").click();
    await expect(page.getByTestId("alerts-telemetry-scope")).toBeVisible();
    await expect.poll(() => inventoryFixtureHits).toBeGreaterThan(0);
    // #1852: the heading is the operator name; the technical identity stays in the detail
    await expect(page.getByTestId("alert-technical-id")).toContainText("K106 · 106-03");
    await expect(page.getByTestId("alert-detail").getByText("9,4 °C", { exact: true })).toBeVisible();
    await expect(page.getByTestId("alert-detail")).not.toContainText("degC");
    expect(page.url()).not.toContain(managerAToken);

    const selectionCount = page.getByTestId("telemetry-selection-count");
    await expect(selectionCount).toContainText("Обрано 2");
    const selectorSearch = page.getByRole("searchbox", { name: "Пошук" });
    await selectorSearch.fill("M200");
    const powerPoint = page.getByRole("treeitem").filter({ hasText: "Power M200" });
    await expect(powerPoint).toHaveCount(1);
    await powerPoint.click();
    await expect(selectionCount).toContainText("Обрано 1");
    await page.getByRole("button", { name: "Скасувати" }).click();
    await expect(selectionCount).toContainText("Обрано 2");

    await selectorSearch.fill("M200");
    await powerPoint.click();
    const scopedRequestPromise = page.waitForRequest((requestDetails) => {
      const url = new URL(requestDetails.url());
      return (
        requestDetails.method() === "GET" &&
        url.pathname.endsWith("/api/v1/alerts") &&
        url.searchParams.has("telemetry_point")
      );
    });
    await page.getByRole("button", { name: "Підтвердити вибір" }).click();
    const scopedRequest = await scopedRequestPromise;
    const scopedUrl = new URL(scopedRequest.url());
    expect(scopedUrl.searchParams.getAll("telemetry_point")).toEqual([
      "edge-01|K106|106-03|temperature.probe|degC",
    ]);
    await expect(page.getByText("Показано тривоги вибраних датчиків: 1.")).toBeVisible();
    await expect(sensorFilter.locator("summary")).toContainText("обрано датчиків: 1");
    // #1852: the heading is the operator name; the technical identity stays in the detail
    await expect(page.getByTestId("alert-technical-id")).toContainText("K106 · 106-03");

    await expectNoDocumentOverflow(page, 360);
    await expectNoDocumentOverflow(page, 1440);
    await expectNoDocumentOverflow(page, 1920);

    // #2128 (UI redesign, pass 3): with the filter closed the first alert row is in the first window
    await sensorFilter.locator("summary").click();
    expect(await sensorFilter.evaluate((element) => (element as HTMLDetailsElement).open)).toBe(false);
    const firstWindow: Record<string, { viewport: string; firstRowTopPx: number; firstRowBottomPx: number }> =
      {};
    for (const [device, width, height] of [
      ["pc", 1366, 768],
      ["phone", 390, 844],
    ] as const) {
      await page.setViewportSize({ width, height });
      await page.evaluate(() => window.scrollTo(0, 0));
      // the navigation drawer animates when the width crosses its breakpoint; measure the settled layout
      await page.waitForTimeout(700);
      // the search field is part of the first window (it used to collapse to zero width on a wide screen)
      const searchBox = await page.getByTestId("alerts-search").boundingBox();
      expect(searchBox?.width ?? 0).toBeGreaterThanOrEqual(120);
      const rowBox = await page.getByTestId(`alert-row-${alert.id}`).boundingBox();
      firstWindow[device] = {
        viewport: `${width}x${height}`,
        firstRowTopPx: rowBox ? Math.round(rowBox.y) : -1,
        firstRowBottomPx: rowBox ? Math.round(rowBox.y + rowBox.height) : -1,
      };
      expect(rowBox).not.toBeNull();
      expect(firstWindow[device].firstRowBottomPx).toBeLessThanOrEqual(height);
      await page.screenshot({ path: `test-results-alerts/issue-2128-alerts-${device}.png` });
    }
    writeFileSync("test-results-alerts/issue-2128-first-window.json", JSON.stringify(firstWindow, null, 2));
    await page.setViewportSize({ width: 1440, height: 1000 });

    // #2130: one action from the alert to the chart of its sensor at the time of the event. The alert has just
    // started, so the rolling «1 година» contains it and keeps following new data.
    const historyHref = await page.getByTestId("alert-history-link").getAttribute("href");
    expect(historyHref).toContain("/live?workspace=explorer&range=1h");
    expect(historyHref).toContain(
      `compare=${encodeURIComponent("edge-01|K106|106-03|temperature.probe|degC")}`,
    );
    const chartPage = await page.context().newPage();
    try {
      // the acceptance session lives in the page, so the second page gets the same credentials
      await installBrowserCredentials(chartPage, managerAToken, organizationA);
      await chartPage.goto(historyHref!, { waitUntil: "domcontentloaded" });
      await expect(chartPage.getByRole("button", { name: "1 година", exact: true })).toHaveAttribute(
        "aria-pressed",
        "true",
        { timeout: 60_000 },
      );
      await expect(chartPage.getByTestId("chart-series-legend-row")).toHaveCount(1, { timeout: 60_000 });
      await chartPage.screenshot({ path: "test-results-alerts/issue-2130-alert-chart.png" });
    } finally {
      await chartPage.close();
    }

    await page
      .getByPlaceholder("Що перевірено оператором…")
      .fill("Operator inspected K106 and confirmed the excursion");
    await page.getByTestId("acknowledge-alert").click();
    await expect(page.getByTestId("alert-detail").getByText("Підтверджена")).toBeVisible();
    await expectAlertState(managerA, alert.id, "acknowledged");

    const transitionsAfterAck = await managerA.get(`/api/v1/alerts/${alert.id}/transitions`);
    expect(transitionsAfterAck.status()).toBe(200);
    const transitionPage = (await transitionsAfterAck.json()) as TransitionPageResponse;
    const acknowledgedTransition = transitionPage.items.find(
      (item) => item.event_type === "alert_acknowledged",
    );
    expect(acknowledgedTransition?.actor_id).toBe("manager-a-alerts-acceptance");
    expect(acknowledgedTransition?.actor_source).toBe("alerts-acceptance");

    publishTelemetry(new Date(base.getTime() + 14_000), 7.5);
    await expectAlertState(managerA, alert.id, "acknowledged");
    publishTelemetry(new Date(base.getTime() + 15_000), 6.9);
    publishTelemetry(new Date(base.getTime() + 18_000), 6.8);
    await expectAlertState(managerA, alert.id, "resolved");

    await expect(page.getByTestId("close-alert")).toBeVisible({ timeout: 20_000 });
    await page
      .getByPlaceholder("Чому тривогу можна закрити…")
      .fill("Stable clear condition verified against the configured hysteresis");
    let closeIdempotencyKey: string | null = null;
    page.on("request", (requestDetails) => {
      if (
        requestDetails.method() === "POST" &&
        requestDetails.url().endsWith(`/api/v1/alerts/${alert.id}/close`)
      ) {
        closeIdempotencyKey = requestDetails.headers()["idempotency-key"] ?? null;
      }
    });
    await page.getByTestId("close-alert").click();
    await expectAlertState(managerA, alert.id, "closed");
    await expect(page.getByTestId("alert-detail").getByText("Закрита")).toBeVisible();
    expect(closeIdempotencyKey).not.toBeNull();

    const closeReplay = await managerA.post(`/api/v1/alerts/${alert.id}/close`, {
      headers: { "Idempotency-Key": closeIdempotencyKey ?? "missing" },
      data: {
        reason: "Stable clear condition verified against the configured hysteresis",
        occurred_at: new Date().toISOString(),
      },
    });
    expect(closeReplay.status()).toBe(200);
    expect((await closeReplay.json()).replayed).toBe(true);

    await expectAlertCount(managerA, "/api/v1/alerts/latest", 0, ruleA.id);
    const history = await expectAlertCount(managerA, "/api/v1/alerts/history", 1, ruleA.id);
    expect(history.items[0].id).toBe(alert.id);

    const evidenceResponse = await managerA.get(`/api/v1/alerts/${alert.id}/evidence`);
    expect(evidenceResponse.status()).toBe(200);
    const evidence = (await evidenceResponse.json()) as { count: number };
    expect(evidence.count).toBeGreaterThanOrEqual(2);

    const finalTransitionsResponse = await managerA.get(`/api/v1/alerts/${alert.id}/transitions`);
    const finalTransitions = (await finalTransitionsResponse.json()) as TransitionPageResponse;
    expect(finalTransitions.items.filter((item) => item.event_type === "alert_triggered")).toHaveLength(1);
    expect(finalTransitions.items.filter((item) => item.event_type === "alert_resolved")).toHaveLength(1);
    expect(finalTransitions.items.filter((item) => item.event_type === "alert_closed")).toHaveLength(1);
    expect(pageErrors).toEqual([]);

    await page.screenshot({
      path: "test-results-alerts/alerts-lifecycle.png",
      fullPage: true,
    });
  } finally {
    await anonymous.dispose();
    await managerA.dispose();
    await managerB.dispose();
    await viewerA.dispose();
  }
});
