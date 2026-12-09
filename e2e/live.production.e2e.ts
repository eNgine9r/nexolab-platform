import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

import { expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";

import { captureCompactLegend } from "./chart-legend-evidence";

const organizationId = requiredEnvironment("NEXOLAB_DASHBOARD_ORGANIZATION_ID");
const sessionCredential = requiredEnvironment("NEXOLAB_DASHBOARD_VIEWER_TOKEN");
const evidenceDirectory = process.env.NEXOLAB_DASHBOARD_EVIDENCE_DIR ?? "dashboard-acceptance-evidence";
const composeProject = requiredEnvironment("COMPOSE_PROJECT_NAME");
const baseCompose = requiredEnvironment("NEXOLAB_DASHBOARD_BASE_COMPOSE");
const acceptanceCompose = requiredEnvironment("NEXOLAB_DASHBOARD_ACCEPTANCE_COMPOSE");
const postgresUser = requiredEnvironment("POSTGRES_USER");
const postgresDatabase = requiredEnvironment("POSTGRES_DB");
const apiBaseUrl = requiredEnvironment("NEXT_PUBLIC_NEXOLAB_API_BASE_URL");
const mqttTopic = process.env.MQTT_TOPIC ?? "nexolab/telemetry";

type ObservedRequest = { url: string; method: string };
type SocketEvidence = { opened: number; closed: number; active: number; maximum: number };

async function authenticatedContext(browser: Browser): Promise<BrowserContext> {
  const context = await browser.newContext();
  await context.addInitScript(
    ({ accessToken, organization }) => {
      if (window.location.protocol === "about:") return;
      window.sessionStorage.setItem("nexolab.acceptance.access-token", accessToken);
      window.sessionStorage.setItem("nexolab.acceptance.organization-id", organization);
    },
    { accessToken: sessionCredential, organization: organizationId },
  );
  return context;
}

async function enableEditorFixture(page: Page): Promise<void> {
  await page.route("**/api/v1/auth/session", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        authenticated: true,
        identity: {
          id: "acceptance-editor-identity",
          provider: "acceptance-oidc",
          subject: "viewer-acceptance",
          email: "viewer@example.test",
          display_name: "Editor Acceptance",
        },
        memberships: [
          {
            organization_id: organizationId,
            organization_slug: "dashboard-acceptance",
            organization_name: "NEXOLAB Dashboard Acceptance",
            roles: ["operator"],
            permissions: [
              "dashboard.read",
              "live_dashboards.manage",
              "telemetry.read",
              "alerts.read",
              "reports.read",
              "nodes.read",
            ],
          },
        ],
      }),
    });
  });
}

function compose(args: string[]): string {
  return execFileSync(
    "docker",
    [
      "compose",
      "--project-name",
      composeProject,
      "--file",
      baseCompose,
      "--file",
      acceptanceCompose,
      ...args,
    ],
    { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
  );
}

function postgres(sql: string): string {
  return compose([
    "exec",
    "-T",
    "postgres",
    "psql",
    "-U",
    postgresUser,
    "-d",
    postgresDatabase,
    "-v",
    "ON_ERROR_STOP=1",
    "-tAc",
    sql,
  ]);
}

function sqlString(value: string): string {
  return `'${value.replaceAll("'", "''")}'`;
}

function publishSavedDashboardSample(dashboardId: string, channelId: string, value: number): void {
  const selection = postgres(`
SELECT item.metric || '|' || item.native_unit || '|' || bus.node_id || '|' ||
  CASE device.device_type
    WHEN 'temperature_controller' THEN 'K' || device.unit_id::text
    WHEN 'energy_meter' THEN 'LE01MP-' || device.unit_id::text
  END
FROM live_dashboard_items AS item
JOIN measurement_channels AS channel
  ON channel.organization_id = item.organization_id
 AND channel.id = item.channel_ref_id
JOIN measurement_devices AS device
  ON device.organization_id = channel.organization_id
 AND device.id = channel.device_id
JOIN measurement_buses AS bus
  ON bus.organization_id = channel.organization_id
 AND bus.id = channel.bus_id
WHERE item.dashboard_id = ${sqlString(dashboardId)}
  AND item.channel_id = ${sqlString(channelId)}
  AND device.device_type IN ('temperature_controller', 'energy_meter')
  AND device.unit_id BETWEEN 1 AND 247
ORDER BY item.position
LIMIT 1;
`).trim();
  const [metric, unit, nodeId, equipmentId] = selection.split("|");
  if (!metric || !unit || !nodeId || !equipmentId) {
    throw new Error("Saved Dashboard canonical live-point identity was not found");
  }

  const payload = JSON.stringify({
    event_id: randomUUID(),
    node_id: nodeId,
    captured_at: new Date().toISOString(),
    metric,
    value,
    unit,
    quality: "valid",
    source: "issue-404-visual-continuity-regression",
    equipment_id: equipmentId,
    channel_id: channelId,
    alarm: null,
    raw_value: Math.round(value * 10),
    raw_status: null,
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

function seedNoSampleChannel(): string {
  const channelRefId = randomUUID();
  const suffix = Date.now().toString();
  const channelId = `acceptance-no-sample-${suffix}`;
  const sourceChannelId = `acceptance-source-${suffix}`;
  const output = postgres(`
WITH candidate AS (
  SELECT
    channel.organization_id,
    channel.climate_chamber_id,
    channel.bus_id,
    channel.device_id,
    channel.metric_type,
    channel.unit,
    available.channel_number,
    (
      SELECT COALESCE(MAX(existing.logical_sensor_number), 0) + 1
      FROM measurement_channels AS existing
      WHERE existing.organization_id = channel.organization_id
    ) AS logical_sensor_number
  FROM measurement_channels AS channel
  CROSS JOIN LATERAL (
    SELECT slot AS channel_number
    FROM generate_series(1, 6) AS slot
    WHERE NOT EXISTS (
      SELECT 1
      FROM measurement_channels AS occupied
      WHERE occupied.device_id = channel.device_id
        AND occupied.channel_number = slot
    )
    ORDER BY slot
    LIMIT 1
  ) AS available
  WHERE channel.organization_id = ${sqlString(organizationId)}
    AND channel.status = 'active'
  ORDER BY channel.device_id, channel.channel_number
  LIMIT 1
)
INSERT INTO measurement_channels (
  id, organization_id, climate_chamber_id, bus_id, device_id, channel_id,
  source_channel_id, channel_number, logical_sensor_number, display_name,
  physical_sensor_count, metric_type, unit, status, created_at, updated_at
)
SELECT
  ${sqlString(channelRefId)}, candidate.organization_id, candidate.climate_chamber_id,
  candidate.bus_id, candidate.device_id, ${sqlString(channelId)},
  ${sqlString(sourceChannelId)}, candidate.channel_number, candidate.logical_sensor_number,
  'Acceptance channel without sample', 1, candidate.metric_type, candidate.unit,
  'active', NOW(), NOW()
FROM candidate;

SELECT COUNT(*) FROM measurement_channels WHERE id = ${sqlString(channelRefId)};
`);
  if (!output.trim().endsWith("1")) throw new Error("No-sample canonical channel was not seeded");
  return channelId;
}

function seedPersistedDashboard(): { dashboardId: string; dashboardName: string } {
  const dashboardId = randomUUID();
  const itemId = randomUUID();
  const dashboardName = `КК1 read-only ${Date.now()}`;
  const output = postgres(`
INSERT INTO live_dashboards (
  id, organization_id, name, description, owner_subject, refresh_seconds, time_window,
  version, status, created_by, updated_by, created_at, updated_at
)
VALUES (
  ${sqlString(dashboardId)}, ${sqlString(organizationId)}, ${sqlString(dashboardName)},
  'Persisted browser acceptance', 'acceptance-fixture', 2, '1h', 1, 'active',
  'acceptance-fixture', 'acceptance-fixture', NOW(), NOW()
);

INSERT INTO live_dashboard_items (
  id, organization_id, dashboard_id, position, channel_ref_id, channel_id, metric,
  native_unit, visualization, color, display_unit
)
SELECT
  ${sqlString(itemId)}, ${sqlString(organizationId)}, ${sqlString(dashboardId)}, 1,
  channel.id, channel.channel_id, channel.metric_type, channel.unit, 'area', '#00C6E0', channel.unit
FROM measurement_channels AS channel
WHERE channel.organization_id = ${sqlString(organizationId)}
  AND channel.channel_id = '106-03'
  AND channel.metric_type = 'temperature.probe'
  AND channel.status = 'active'
LIMIT 1;

SELECT COUNT(*) FROM live_dashboard_items WHERE dashboard_id = ${sqlString(dashboardId)};
`);
  if (!output.trim().endsWith("1")) throw new Error("Canonical 106-03 dashboard item was not seeded");
  return { dashboardId, dashboardName };
}

function seedChartSystemDashboard(): {
  dashboardId: string;
  dashboardName: string;
  plottedChannels: string[];
} {
  const dashboardId = randomUUID();
  const dashboardName = `Chart System ${Date.now()}`;
  const itemIds = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
  const output = postgres(`
INSERT INTO live_dashboards (
  id, organization_id, name, description, owner_subject, refresh_seconds, time_window,
  version, status, created_by, updated_by, created_at, updated_at
)
VALUES (
  ${sqlString(dashboardId)}, ${sqlString(organizationId)}, ${sqlString(dashboardName)},
  'Issue 404 canonical renderer acceptance', 'acceptance-fixture', 2, '1h', 1, 'active',
  'acceptance-fixture', 'acceptance-fixture', NOW(), NOW()
);

WITH group_choice AS (
  SELECT metric_type, unit
  FROM measurement_channels
  WHERE organization_id = ${sqlString(organizationId)}
    AND status = 'active'
  GROUP BY metric_type, unit
  HAVING COUNT(*) >= 4
  ORDER BY CASE WHEN metric_type = 'temperature.probe' THEN 0 ELSE 1 END, metric_type, unit
  LIMIT 1
),
ranked AS (
  SELECT
    channel.id,
    channel.channel_id,
    channel.metric_type,
    channel.unit,
    ROW_NUMBER() OVER (ORDER BY channel.channel_id, channel.id) AS position
  FROM measurement_channels AS channel
  JOIN group_choice
    ON group_choice.metric_type = channel.metric_type
   AND group_choice.unit = channel.unit
  WHERE channel.organization_id = ${sqlString(organizationId)}
    AND channel.status = 'active'
)
INSERT INTO live_dashboard_items (
  id, organization_id, dashboard_id, position, channel_ref_id, channel_id, metric,
  native_unit, visualization, color, display_unit
)
SELECT
  CASE ranked.position
    WHEN 1 THEN ${sqlString(itemIds[0])}
    WHEN 2 THEN ${sqlString(itemIds[1])}
    WHEN 3 THEN ${sqlString(itemIds[2])}
    ELSE ${sqlString(itemIds[3])}
  END,
  ${sqlString(organizationId)},
  ${sqlString(dashboardId)},
  ranked.position,
  ranked.id,
  ranked.channel_id,
  ranked.metric_type,
  ranked.unit,
  CASE ranked.position WHEN 1 THEN 'line' WHEN 2 THEN 'area' WHEN 3 THEN 'value' ELSE 'gauge' END,
  CASE ranked.position WHEN 1 THEN '#00C6E0' WHEN 2 THEN '#7ED321' WHEN 3 THEN '#0077FF' ELSE '#A855F7' END,
  ranked.unit
FROM ranked
WHERE ranked.position <= 4;

INSERT INTO telemetry_samples (
  event_id, node_id, captured_at, metric, value, unit, quality, source,
  equipment_id, channel_id, alarm, raw_value, raw_status, raw_payload
)
SELECT
  md5(item.id || ':' || sample_index::text),
  bus.node_id,
  NOW() - ((5 - sample_index) * INTERVAL '5 minutes'),
  item.metric,
  (item.position * 10 + sample_index)::double precision,
  item.native_unit,
  'valid',
  'issue-404-e2e',
  CASE device.device_type
    WHEN 'temperature_controller' THEN 'K' || device.unit_id::text
    WHEN 'energy_meter' THEN 'LE01MP-' || device.unit_id::text
  END,
  item.channel_id,
  CASE WHEN item.position = 1 AND sample_index = 3 THEN 'high' ELSE NULL END,
  item.position * 100 + sample_index,
  NULL,
  '{}'::json
FROM live_dashboard_items AS item
JOIN measurement_channels AS channel
  ON channel.organization_id = item.organization_id
 AND channel.id = item.channel_ref_id
JOIN measurement_devices AS device
  ON device.organization_id = channel.organization_id
 AND device.id = channel.device_id
JOIN measurement_buses AS bus
  ON bus.organization_id = channel.organization_id
 AND bus.id = channel.bus_id
CROSS JOIN generate_series(1, 4) AS sample_index
WHERE item.dashboard_id = ${sqlString(dashboardId)}
  AND device.device_type IN ('temperature_controller', 'energy_meter')
  AND device.unit_id BETWEEN 1 AND 247;

INSERT INTO telemetry_latest (
  sample_id, event_id, node_id, captured_at, metric, value, unit, quality, source,
  equipment_id, channel_id, alarm, raw_value, raw_status, stale_after_seconds, received_at
)
SELECT DISTINCT ON (sample.channel_id, sample.metric)
  sample.id, sample.event_id, sample.node_id, sample.captured_at, sample.metric, sample.value,
  sample.unit, sample.quality, sample.source, sample.equipment_id, sample.channel_id, sample.alarm,
  sample.raw_value, sample.raw_status, NULL, sample.received_at
FROM telemetry_samples AS sample
JOIN live_dashboard_items AS item
  ON item.dashboard_id = ${sqlString(dashboardId)}
 AND item.channel_id = sample.channel_id
 AND item.metric = sample.metric
WHERE sample.source = 'issue-404-e2e'
ORDER BY sample.channel_id, sample.metric, sample.captured_at DESC, sample.id DESC;

SELECT
  COUNT(*)::text || '|' ||
  COALESCE(string_agg(channel_id, ',' ORDER BY position) FILTER (WHERE position <= 2), '')
FROM live_dashboard_items
WHERE dashboard_id = ${sqlString(dashboardId)};
`);
  const summary = output.trim().split(/\n/).at(-1)?.trim() ?? "";
  const [count, channels = ""] = summary.split("|");
  if (count !== "4") throw new Error(`Chart System dashboard seeded ${count || "0"} items instead of 4`);
  const plottedChannels = channels.split(",").filter(Boolean);
  if (plottedChannels.length !== 2)
    throw new Error("Chart System dashboard did not seed two plotted channels");
  return { dashboardId, dashboardName, plottedChannels };
}

function persistTemperature(value: number, minutesAgo: number): void {
  const eventId = randomUUID();
  const capturedAt = new Date(Date.now() - minutesAgo * 60_000).toISOString();
  postgres(`
INSERT INTO telemetry_samples (
  event_id, node_id, captured_at, metric, value, unit, quality, source,
  equipment_id, channel_id, alarm, raw_value, raw_status, raw_payload
)
VALUES (
  ${sqlString(eventId)}, 'edge-live-01', ${sqlString(capturedAt)}::timestamptz,
  'temperature.probe', ${value}, 'degC', 'valid', 'dixell-xjp60d',
  'K106', '106-03', NULL, ${Math.round(value * 10)}, 4354, '{}'::json
);
`);
}

function observeRequests(page: Page): {
  dashboard: ObservedRequest[];
  telemetry: ObservedRequest[];
  acquisitionMutations: ObservedRequest[];
} {
  const dashboard: ObservedRequest[] = [];
  const telemetry: ObservedRequest[] = [];
  const acquisitionMutations: ObservedRequest[] = [];
  page.on("request", (request) => {
    const observed = { url: request.url(), method: request.method() };
    const pathname = new URL(observed.url).pathname.toLowerCase();
    if (pathname.includes("/api/v1/live-dashboards")) dashboard.push(observed);
    if (pathname.includes("/api/v1/telemetry/")) telemetry.push(observed);
    const mutating = !["GET", "HEAD", "OPTIONS"].includes(observed.method);
    const acquisitionPath =
      pathname.includes("device-agent") ||
      pathname.includes("/discovery") ||
      pathname.includes("/configuration") ||
      pathname.includes("/config/");
    if (mutating && acquisitionPath) acquisitionMutations.push(observed);
  });
  return { dashboard, telemetry, acquisitionMutations };
}

function observePublicRuntimeRequests(page: Page): ObservedRequest[] {
  const publicRequests: ObservedRequest[] = [];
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

function observeSockets(page: Page): SocketEvidence {
  const evidence: SocketEvidence = { opened: 0, closed: 0, active: 0, maximum: 0 };
  page.on("websocket", (socket) => {
    evidence.opened += 1;
    evidence.active += 1;
    evidence.maximum = Math.max(evidence.maximum, evidence.active);
    socket.on("close", () => {
      evidence.closed += 1;
      evidence.active = Math.max(0, evidence.active - 1);
    });
  });
  return evidence;
}

async function waitForApiReady(): Promise<void> {
  await expect
    .poll(
      async () => {
        try {
          return (await fetch(`${apiBaseUrl}/health/ready`)).ok;
        } catch {
          return false;
        }
      },
      { timeout: 60_000 },
    )
    .toBe(true);
}

test("editor loads the canonical catalog and selects a channel without telemetry history", async ({
  browser,
}) => {
  mkdirSync(evidenceDirectory, { recursive: true });
  const noSampleChannelId = seedNoSampleChannel();
  const context = await authenticatedContext(browser);
  const page = await context.newPage();
  const requests = observeRequests(page);

  await enableEditorFixture(page);

  try {
    await page.goto("/live?workspace=dashboards", { waitUntil: "domcontentloaded" });
    await page.getByRole("button", { name: "Створити Dashboard" }).click();
    await expect(page.getByRole("heading", { name: "Нова панель", exact: true })).toBeVisible();
    await expect
      .poll(() => requests.dashboard.some((item) => item.url.includes("/channel-inventory")))
      .toBe(true);

    const selectorSearch = page.getByRole("searchbox", { name: "Пошук" });
    await selectorSearch.fill(noSampleChannelId);
    const pointRow = page.getByRole("button", { name: /Acceptance channel without sample/ });
    await expect(pointRow).toHaveCount(1);
    await expect(pointRow).toHaveAttribute("aria-pressed", "false");
    await pointRow.click();
    await expect(pointRow).toHaveAttribute("aria-pressed", "true");
    await pointRow.click();
    await expect(page.getByTestId("telemetry-selection-count")).toContainText("0 / 64");

    await pointRow.click();
    await expect(page.getByTestId("telemetry-selection-count")).toContainText("1 / 64");
    await expect(page.getByText("1 / 64 вибрано", { exact: true })).toBeVisible();
    const visualization = page.getByLabel("Візуалізація");
    await expect(visualization.locator('option[value="gauge"]')).toHaveCount(0);
    for (const value of ["line", "area", "value"]) {
      await visualization.selectOption(value);
      await expect(visualization).toHaveValue(value);
    }

    for (const width of [360, 1440, 1920]) {
      await page.setViewportSize({ width, height: 900 });
      await expect
        .poll(() =>
          page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth),
        )
        .toBe(true);
    }

    expect(requests.telemetry).toEqual([]);
    expect(requests.acquisitionMutations).toEqual([]);
    expect(
      requests.dashboard
        .filter((item) => item.url.includes("/channel-inventory"))
        .every((item) => item.method === "GET"),
    ).toBe(true);

    await page.screenshot({
      path: path.join(evidenceDirectory, "live-dashboard-no-sample-editor.png"),
      fullPage: true,
    });
    writeFileSync(
      path.join(evidenceDirectory, "live-dashboard-inventory-summary.json"),
      `${JSON.stringify(
        {
          noSampleChannelId,
          dashboardRequests: requests.dashboard,
          telemetryRequests: requests.telemetry,
          acquisitionMutations: requests.acquisitionMutations,
        },
        null,
        2,
      )}\n`,
    );
  } finally {
    await context.close();
  }
});

test("opens a persisted selected-series dashboard after service restart without write controls", async ({
  browser,
}) => {
  mkdirSync(evidenceDirectory, { recursive: true });
  persistTemperature(3.8, 40);
  persistTemperature(4.1, 15);
  persistTemperature(4.4, 1);
  const fixture = seedPersistedDashboard();

  const context = await authenticatedContext(browser);
  const page = await context.newPage();
  const requests = observeRequests(page);
  const sockets = observeSockets(page);

  try {
    await page.goto("/live?workspace=dashboards", { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("heading", { name: "Збережені панелі", exact: true })).toBeVisible();
    await expect(page.getByText(fixture.dashboardName, { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Створити Dashboard" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: /Редагувати/ })).toHaveCount(0);

    const telemetryBeforeOpen = requests.telemetry.length;
    await page
      .locator("article")
      .filter({ hasText: fixture.dashboardName })
      .getByRole("button", { name: "Відкрити" })
      .click();
    await expect(page.getByRole("heading", { name: fixture.dashboardName, exact: true })).toBeVisible();
    // #1852: the cell shows the operator name; the technical channel is in its tooltip
    const selectedChannelRow = page.getByRole("row").filter({ has: page.locator('td[title*="106-03"]') });
    await expect(selectedChannelRow).toBeVisible();
    await expect(selectedChannelRow).toContainText(/-?\d+(?:[,.]\d+)?\s(?:°C|degC)/);
    await expect.poll(() => sockets.maximum).toBe(1);

    await expect
      .poll(() => requests.telemetry.slice(telemetryBeforeOpen).some((item) => item.url.includes("/latest")))
      .toBe(true);
    await expect
      .poll(() => requests.telemetry.slice(telemetryBeforeOpen).some((item) => item.url.includes("/history")))
      .toBe(true);
    const selectedRequests = requests.telemetry.slice(telemetryBeforeOpen);
    expect(
      selectedRequests
        .filter((item) => item.url.includes("/latest") || item.url.includes("/history"))
        .every((item) => {
          const url = new URL(item.url);
          // Raw pages and latest name the selected series by channel_id; aggregated history (P0
          // charts) by its node|equipment|channel|metric series parameters.
          if (url.pathname.endsWith("/history/aggregate")) {
            const series = url.searchParams.getAll("series");
            return (
              series.length > 0 &&
              series.every((value) => {
                const [, , channelId, metric] = value.split("|");
                return channelId === "106-03" && metric === "temperature.probe";
              })
            );
          }
          return (
            url.searchParams.get("channel_id") === "106-03" &&
            url.searchParams.get("metric") === "temperature.probe"
          );
        }),
    ).toBe(true);
    expect(requests.acquisitionMutations).toEqual([]);

    await page.getByRole("button", { name: "До library" }).click();
    compose(["restart", "telemetry-service"]);
    await waitForApiReady();
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.getByText(fixture.dashboardName, { exact: true })).toBeVisible();

    await page.screenshot({
      path: path.join(evidenceDirectory, "live-dashboard-persisted-library.png"),
      fullPage: true,
    });
    writeFileSync(
      path.join(evidenceDirectory, "live-dashboard-summary.json"),
      `${JSON.stringify(
        {
          dashboardId: fixture.dashboardId,
          dashboardName: fixture.dashboardName,
          dashboardRequests: requests.dashboard,
          selectedTelemetryRequests: selectedRequests,
          websocket: sockets,
          acquisitionMutations: requests.acquisitionMutations,
        },
        null,
        2,
      )}\n`,
    );
  } finally {
    await context.close();
  }
});

test("persisted Saved Dashboard uses canonical charts without renderer leaks or runtime mutation", async ({
  browser,
}) => {
  mkdirSync(evidenceDirectory, { recursive: true });
  const fixture = seedChartSystemDashboard();
  const context = await authenticatedContext(browser);
  const page = await context.newPage();
  const requests = observeRequests(page);
  const sockets = observeSockets(page);
  const publicRequests = observePublicRuntimeRequests(page);

  try {
    await page.goto("/live?workspace=dashboards", { waitUntil: "domcontentloaded" });
    await expect(page.getByText(fixture.dashboardName, { exact: true })).toBeVisible();
    await page
      .locator("article")
      .filter({ hasText: fixture.dashboardName })
      .getByRole("button", { name: "Відкрити" })
      .click();
    await expect(page.getByRole("heading", { name: fixture.dashboardName, exact: true })).toBeVisible();

    const panel = page.getByTestId("saved-dashboard-chart-panel");
    await expect(panel).toHaveCount(1);
    await expect(panel.getByTestId("chart-renderer-host")).toBeVisible();
    await expect(panel.getByTestId("chart-accessible-summary")).toContainText("Видимих серій 2");
    const surface = panel.getByTestId("chart-renderer-surface");
    await expect.poll(() => surface.locator("canvas").count()).toBeGreaterThan(0);
    await expect(surface.locator("svg")).toHaveCount(0);
    // #1852: the legend shows operator names; the technical channel stays in the series identity
    for (const channelId of fixture.plottedChannels) {
      await expect(
        panel.locator(
          `[data-testid="chart-series-legend-row"][data-series-key*="|${channelId.length}:${channelId}|"]`,
        ),
      ).toHaveCount(1);
    }
    await expect(page.getByTestId("saved-dashboard-value-card")).toHaveCount(1);
    await expect(page.getByTestId("saved-dashboard-gauge-card")).toHaveCount(1);
    await expect(page.getByTestId("saved-dashboard-gauge-card")).toContainText("Поточне значення");
    await expect(page.getByTestId("saved-dashboard-gauge-card")).toContainText("без шкали");
    await expect(page.getByTestId("saved-dashboard-value-card")).not.toContainText("—");
    await expect(page.getByTestId("saved-dashboard-gauge-card")).not.toContainText("—");
    // One history read per series on raw backends; aggregated history reads the series together.
    await expect
      .poll(() => {
        const history = requests.telemetry.filter((item) => item.url.includes("/history"));
        return history.length >= 4 || history.some((item) => item.url.includes("/history/aggregate"));
      })
      .toBe(true);
    await expect(page.getByRole("button", { name: "1 година", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "30 днів", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Власний період", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Експорт CSV", exact: true })).toBeEnabled();

    const historyRequestsBeforeRangeChange = requests.telemetry.filter((item) =>
      item.url.includes("/history"),
    ).length;
    await page.getByRole("button", { name: "6 годин", exact: true }).click();
    await expect
      .poll(() => requests.telemetry.filter((item) => item.url.includes("/history")).length)
      .toBeGreaterThan(historyRequestsBeforeRangeChange);

    await page.getByRole("button", { name: "Власний період", exact: true }).click();
    await expect(page.getByLabel("Від · локальний час")).toBeVisible();
    await expect(page.getByLabel("До · локальний час")).toBeVisible();
    await page.getByRole("button", { name: "Скасувати", exact: true }).click();
    await expect(page.getByLabel("Від · локальний час")).toHaveCount(0);

    const exportPath = path.join(evidenceDirectory, "saved-dashboard-export.csv");
    const downloadPromise = page.waitForEvent("download");
    await page.getByRole("button", { name: "Експорт CSV", exact: true }).click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toMatch(/\.csv$/);
    expect(await download.failure()).toBeNull();
    await download.saveAs(exportPath);
    const csv = readFileSync(exportPath, "utf8");
    expect(csv.split("\n")[0]).toBe(
      "timestamp_utc,timestamp_local,node,device,channel,metric,value,unit,quality,event_id," +
        "raw_value,raw_signed_int16,operator_celsius_degC,operator_scale_degC_per_count," +
        "operator_scale_basis",
    );
    expect(csv.trim().split("\n").length).toBeGreaterThan(1);
    expect(
      requests.dashboard.some(
        (item) =>
          item.method === "GET" &&
          item.url.includes(`/api/v1/live-dashboards/${fixture.dashboardId}/telemetry.csv`),
      ),
    ).toBe(true);
    expect(requests.acquisitionMutations).toEqual([]);

    const historyRequestsBeforeInteraction = requests.telemetry.filter((item) =>
      item.url.includes("/history"),
    ).length;
    const hostBeforeLivePoint = panel.getByTestId("chart-renderer-host");
    await hostBeforeLivePoint.evaluate((element) => {
      element.setAttribute("data-continuity-token", "issue-404-stable-host");
    });
    const canvasBeforeLivePoint = panel.locator("canvas").first();
    await canvasBeforeLivePoint.evaluate((element) => {
      element.setAttribute("data-canvas-continuity-token", "issue-404-stable-canvas");
    });
    publishSavedDashboardSample(fixture.dashboardId, fixture.plottedChannels[0], 19.75);
    await page.waitForTimeout(2_500);
    await expect(panel).toHaveCount(1);
    await expect(hostBeforeLivePoint).toBeVisible();
    await expect(hostBeforeLivePoint).toHaveAttribute("data-continuity-token", "issue-404-stable-host");
    await expect(canvasBeforeLivePoint).toHaveAttribute(
      "data-canvas-continuity-token",
      "issue-404-stable-canvas",
    );
    await expect.poll(() => panel.locator("canvas").count()).toBeGreaterThan(0);
    expect(requests.telemetry.filter((item) => item.url.includes("/history")).length).toBe(
      historyRequestsBeforeInteraction,
    );

    const dashboardMutationsBeforeInteraction = requests.dashboard.filter(
      (item) => !["GET", "HEAD", "OPTIONS"].includes(item.method),
    ).length;

    await panel
      .getByRole("button", { name: /^Приховати / })
      .first()
      .click();
    await expect(panel.getByRole("button", { name: /^Показати / })).toHaveCount(1);
    await panel
      .getByRole("button", { name: /^Лише / })
      .first()
      .click();

    const host = panel.getByTestId("chart-renderer-host");
    await host.scrollIntoViewIfNeeded();
    const box = await host.boundingBox();
    if (!box) throw new Error("Saved Dashboard chart host has no bounding box");
    const cursorLayoutBefore = {
      y: box.y,
      height: box.height,
      scrollY: await page.evaluate(() => window.scrollY),
    };
    for (const xFraction of [0.68, 0.75, 0.83, 0.91]) {
      await page.mouse.move(box.x + box.width * xFraction, box.y + box.height * 0.5);
      await page.waitForTimeout(75);
      const cursorBox = await host.boundingBox();
      if (!cursorBox) throw new Error("Saved Dashboard chart host disappeared during cursor inspection");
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

    for (const width of [360, 1440, 1920]) {
      await page.setViewportSize({ width, height: 900 });
      await expect(host).toBeVisible();
      await expect(panel.getByTestId("chart-series-legend")).toBeVisible();
      await captureCompactLegend(page, panel, evidenceDirectory, `saved-dashboard-${width}`);
      await expect
        .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
        .toBe(true);
    }

    expect(
      requests.dashboard.filter((item) => !["GET", "HEAD", "OPTIONS"].includes(item.method)).length,
    ).toBe(dashboardMutationsBeforeInteraction);
    expect(requests.acquisitionMutations).toEqual([]);
    expect(publicRequests).toEqual([]);
    expect(requests.telemetry.filter((item) => item.url.includes("/history")).length).toBe(
      historyRequestsBeforeInteraction,
    );

    const maximumSocketsAfterOpen = sockets.maximum;
    expect(maximumSocketsAfterOpen).toBeGreaterThan(0);
    expect(maximumSocketsAfterOpen).toBeLessThanOrEqual(4);
    await page.getByRole("button", { name: "До library" }).click();
    await expect(panel).toHaveCount(0);
    await expect.poll(() => sockets.active).toBe(0);

    await page
      .locator("article")
      .filter({ hasText: fixture.dashboardName })
      .getByRole("button", { name: "Відкрити" })
      .click();
    await expect(page.getByTestId("saved-dashboard-chart-panel")).toHaveCount(1);
    await expect.poll(() => sockets.active).toBeGreaterThan(0);
    expect(sockets.maximum).toBeLessThanOrEqual(maximumSocketsAfterOpen);

    await page.screenshot({
      path: path.join(evidenceDirectory, "saved-dashboard-chart-system.png"),
      fullPage: true,
    });
    writeFileSync(
      path.join(evidenceDirectory, "saved-dashboard-chart-system-summary.json"),
      `${JSON.stringify(
        {
          dashboardId: fixture.dashboardId,
          dashboardName: fixture.dashboardName,
          plottedChannels: fixture.plottedChannels,
          websocket: sockets,
          publicRequests,
          acquisitionMutations: requests.acquisitionMutations,
          dashboardRequests: requests.dashboard,
          telemetryRequests: requests.telemetry,
        },
        null,
        2,
      )}\n`,
    );
  } finally {
    await context.close();
  }
});

function requiredEnvironment(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is required for Live Dashboard acceptance`);
  return value;
}

test("Live inventory remains readable and keyboard-operable at mobile widths", async ({ browser }) => {
  const context = await authenticatedContext(browser);
  const page = await context.newPage();
  const requests = observeRequests(page);
  try {
    await page.goto("/live", { waitUntil: "domcontentloaded" });
    const inventory = page.getByTestId("live-inventory-panel");
    const row = inventory.getByTestId("live-channel-row").first();
    await expect(row).toBeVisible();
    const compare = row.getByRole("checkbox", { name: /Порівнювати/ });
    for (const width of [320, 360, 390, 430]) {
      await page.setViewportSize({ width, height: 900 });
      await expect(compare).toBeVisible();
      await expect(page.getByTestId("live-workspace-guidance")).toContainText("до 24 точок");
      await expect(page.getByTestId("live-workspace-guidance")).toContainText("до 64 точок");
      await expect(page.getByRole("button", { name: "Відкрити збережені панелі" })).toBeVisible();
      await expect(row.locator("time")).toBeVisible();
      await expect
        .poll(() => inventory.evaluate((element) => element.scrollWidth <= element.clientWidth))
        .toBe(true);
      const summary = row.locator("summary");
      await summary.focus();
      await page.keyboard.press("Enter");
      await expect(row.locator("details")).toHaveAttribute("open", "");
      await expect(row.locator("details dd").first()).toBeVisible();
      await expect
        .poll(() => inventory.evaluate((element) => element.scrollWidth <= element.clientWidth))
        .toBe(true);
      await page.keyboard.press("Enter");
      await expect(row.locator("details")).not.toHaveAttribute("open", "");
    }
    await compare.focus();
    await page.keyboard.press("Space");
    await expect(compare).toBeChecked();
    await page.setViewportSize({ width: 1280, height: 900 });
    await expect(compare).toBeChecked();
    await expect(row.locator("summary")).toBeHidden();
    await expect(inventory.getByRole("columnheader", { name: "Час вимірювання" })).toBeVisible();
    await expect.poll(() => new URL(page.url()).searchParams.getAll("compare").length).toBe(1);
    const selected = new URL(page.url()).searchParams.getAll("compare");
    await page.getByRole("button", { name: "Відкрити збережені панелі" }).focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("heading", { name: "Збережені панелі", exact: true })).toBeVisible();
    expect(new URL(page.url()).searchParams.getAll("compare")).toEqual(selected);
    await expect(page.getByTestId("live-workspace-guidance")).toHaveCount(0);
    await expect(page.getByText("До 64 точок вимірювання на одній панелі")).toBeVisible();
    await page.getByRole("button", { name: "Швидке порівняння", exact: true }).click();
    await expect(compare).toBeChecked();
    expect(new URL(page.url()).searchParams.getAll("compare")).toEqual(selected);
    await compare.uncheck();
    expect(requests.acquisitionMutations).toEqual([]);
  } finally {
    await context.close();
  }
});

test("legacy Gauge remains unchanged until an explicit supported editor choice", async ({ browser }) => {
  const fixture = seedPersistedDashboard();
  postgres(
    `UPDATE live_dashboard_items SET visualization = 'gauge' WHERE dashboard_id = ${sqlString(fixture.dashboardId)};`,
  );
  const context = await authenticatedContext(browser);
  const page = await context.newPage();
  const requests = observeRequests(page);
  // Reuse the existing frontend editor permission fixture; this scenario performs no API writes.
  await enableEditorFixture(page);
  try {
    await page.goto("/live?workspace=dashboards", { waitUntil: "domcontentloaded" });
    await page.getByRole("button", { name: `Редагувати ${fixture.dashboardName}` }).click();
    const legacy = page.getByLabel("Візуалізація").filter({ has: page.locator('option[value="gauge"]') });
    await expect(legacy).toHaveValue("gauge");
    const legacyOption = legacy.locator('option[value="gauge"]');
    const isLegacyDisabled = await legacyOption.evaluate((option) => (option as HTMLOptionElement).disabled);
    expect(isLegacyDisabled).toBe(true);
    await page.getByLabel("Назва").fill("Renamed legacy dashboard");
    await expect(legacy).toHaveValue("gauge");
    await legacy.selectOption("value");
    await expect(page.locator('option[value="gauge"]')).toHaveCount(0);
    for (const width of [390, 1280]) {
      await page.setViewportSize({ width, height: 900 });
      await expect
        .poll(() =>
          page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth),
        )
        .toBe(true);
    }
    expect(
      requests.dashboard.filter((request) => !["GET", "HEAD", "OPTIONS"].includes(request.method)),
    ).toEqual([]);
    expect(requests.acquisitionMutations).toEqual([]);
    expect(
      postgres(
        `SELECT visualization FROM live_dashboard_items WHERE dashboard_id = ${sqlString(fixture.dashboardId)};`,
      ).trim(),
    ).toBe("gauge");
  } finally {
    await context.close();
  }
});
