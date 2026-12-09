import { execFile, execFileSync } from "node:child_process";
import { createHmac, randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import path from "node:path";

import { expect, test, type Browser, type BrowserContext, type Locator } from "@playwright/test";

// Acceptance A9 (#2183): add a standalone instrument on an isolated bench, with a failed save, a retry and a
// corrected address. The page, the API and the database are the real ones of the acceptance stack. The Device
// Agent is SIMULATED by this file: an HTTP server that answers the commissioning contract and publishes the
// readings of an instrument that does not exist. Nothing here proves the real Device Agent, an RS-485 bus or a
// real instrument, and no Modbus request of any kind is sent.

const organizationId = requiredEnvironment("NEXOLAB_DASHBOARD_ORGANIZATION_ID");
const jwtSecret = requiredEnvironment("AUTH_JWT_PUBLIC_KEY");
const jwtIssuer = requiredEnvironment("AUTH_JWT_ISSUER");
const jwtAudience = requiredEnvironment("AUTH_JWT_AUDIENCE");
const composeProject = requiredEnvironment("COMPOSE_PROJECT_NAME");
const baseCompose = requiredEnvironment("NEXOLAB_DASHBOARD_BASE_COMPOSE");
const acceptanceCompose = requiredEnvironment("NEXOLAB_DASHBOARD_ACCEPTANCE_COMPOSE");
const agentPort = Number(requiredEnvironment("NEXOLAB_ACCEPTANCE_COMMISSIONING_AGENT_PORT"));
const evidenceDirectory = process.env.NEXOLAB_DASHBOARD_EVIDENCE_DIR ?? "dashboard-acceptance-evidence";
const postgresDatabase = process.env.POSTGRES_DB?.trim() || "nexolab";
const postgresUser = process.env.POSTGRES_USER?.trim() || "nexolab";
const mqttTopic = process.env.MQTT_TOPIC ?? "nexolab/telemetry";

const operatorSubject = "instrument-add-acceptance";
const operatorToken = acceptanceToken(operatorSubject, "Instrument Add Acceptance");

/** The one simulated adapter and the one simulated instrument on it. */
const bench = {
  nodeId: "edge-01",
  busId: "commissioning-a9be0c4000000001",
  adapter: "/dev/serial/by-id/usb-SIMULATED_A9_BENCH_RS485-if00-port0",
  instrumentAddress: 7,
  wrongAddress: 9,
  profileId: "eastron-sdm120m",
  profileVersion: "eastron-sdm120m-fc04-v1",
  telemetrySource: "eastron-sdm120m",
} as const;
const benchEquipmentId = `SDM120M:${bench.busId}:${bench.instrumentAddress}`;

type AgentRequest = { method: string; path: string; unitId?: number; action?: string; answer: string };

function requiredEnvironment(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is required by the instrument-add acceptance`);
  return value;
}

function acceptanceToken(subject: string, name: string): string {
  const now = Math.floor(Date.now() / 1000);
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const header = encode({ alg: "HS256", typ: "JWT" });
  const payload = encode({
    sub: subject,
    email: `${subject}@example.test`,
    name,
    iss: jwtIssuer,
    aud: jwtAudience,
    iat: now,
    exp: now + 1800,
  });
  const signature = createHmac("sha256", jwtSecret).update(`${header}.${payload}`).digest("base64url");
  return `${header}.${payload}.${signature}`;
}

async function authenticatedContext(browser: Browser): Promise<BrowserContext> {
  const context = await browser.newContext();
  await context.addInitScript(
    ({ accessToken, organization }) => {
      if (window.location.protocol === "about:") return;
      window.sessionStorage.setItem("nexolab.acceptance.access-token", accessToken);
      window.sessionStorage.setItem("nexolab.acceptance.organization-id", organization);
    },
    { accessToken: operatorToken, organization: organizationId },
  );
  return context;
}

function composeArguments(): string[] {
  return ["compose", "--project-name", composeProject, "--file", baseCompose, "--file", acceptanceCompose];
}

function psql(sql: string, flags: string[] = []): string {
  if (!composeProject.startsWith("nexolab-dashboard-acceptance-"))
    throw new Error(
      "The instrument-add acceptance writes only into the isolated dashboard acceptance namespace",
    );
  return execFileSync(
    "docker",
    [
      ...composeArguments(),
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
      "-v",
      `organization_id=${organizationId}`,
      ...flags,
    ],
    { input: sql, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] },
  ).trim();
}

function seedOperator(): void {
  psql(`
INSERT INTO security_identities (id, provider, subject, email, display_name, is_active)
VALUES (
  'cccccccc-cccc-cccc-cccc-ccccccccccc9', 'acceptance-oidc',
  '${operatorSubject}', '${operatorSubject}@example.test', 'Instrument Add Acceptance', true
)
ON CONFLICT (provider, subject) DO UPDATE SET
  email = EXCLUDED.email, display_name = EXCLUDED.display_name, is_active = true;

INSERT INTO security_organization_memberships (id, organization_id, identity_id, is_active)
VALUES (
  'dddddddd-dddd-dddd-dddd-ddddddddddd9', :'organization_id',
  'cccccccc-cccc-cccc-cccc-ccccccccccc9', true
)
ON CONFLICT (organization_id, identity_id) DO UPDATE SET is_active = true;

INSERT INTO security_membership_roles (membership_id, role, assigned_by)
VALUES ('dddddddd-dddd-dddd-dddd-ddddddddddd9', 'engineer', 'instrument-add-acceptance')
ON CONFLICT (membership_id, role) DO NOTHING;

INSERT INTO security_membership_permissions (membership_id, permission, assigned_by)
VALUES
  ('dddddddd-dddd-dddd-dddd-ddddddddddd9', 'dashboard.read', 'instrument-add-acceptance'),
  ('dddddddd-dddd-dddd-dddd-ddddddddddd9', 'telemetry.read', 'instrument-add-acceptance'),
  ('dddddddd-dddd-dddd-dddd-ddddddddddd9', 'equipment.manage', 'instrument-add-acceptance')
ON CONFLICT (membership_id, permission) DO NOTHING;
`);
}

/** Rows of the instrument on the server: «count|lifecycle|address» for the given name. */
function storedInstrument(name: string): string {
  return psql(
    `SELECT COUNT(*) || '|' || COALESCE(MAX(lifecycle), '') || '|' || COALESCE(MAX(unit_id)::text, '')
       FROM equipment_commissioning_sessions
      WHERE organization_id = :'organization_id' AND display_name = '${name.replaceAll("'", "''")}';`,
    ["-tA"],
  );
}

/** One reading of the simulated instrument, published the way an edge node publishes it. */
function publishSimulatedReading(voltage: number): void {
  const payload = JSON.stringify({
    event_id: randomUUID(),
    node_id: bench.nodeId,
    captured_at: new Date().toISOString(),
    metric: "electrical.voltage",
    value: voltage,
    unit: "V",
    quality: "valid",
    source: bench.telemetrySource,
    equipment_id: benchEquipmentId,
    channel_id: `${bench.instrumentAddress}-voltage`,
    alarm: null,
    raw_value: voltage,
    raw_status: null,
  });
  execFile(
    "docker",
    [
      ...composeArguments(),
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
    () => undefined,
  );
}

/**
 * The simulated Device Agent. It follows the contract the telemetry service validates: one free adapter, a
 * read-only check that only the instrument's own address answers, an activation that reports its scheduler
 * target, and a health reply. Its evidence is marked as partial with a warning — never «hardware verified».
 */
function startSimulatedAgent(): { server: Server; requests: AgentRequest[]; stop: () => Promise<void> } {
  const requests: AgentRequest[] = [];
  const targetId = `sim-target-${bench.instrumentAddress}`;
  let active = false;
  let readings: ReturnType<typeof setInterval> | null = null;
  let voltage = 230.1;

  const reply = (response: ServerResponse, status: number, body: unknown) => {
    const text = JSON.stringify(body);
    response.writeHead(status, {
      "Content-Type": "application/json",
      "Content-Length": Buffer.byteLength(text),
    });
    response.end(text);
  };
  const readBody = (request: IncomingMessage) =>
    new Promise<Record<string, unknown>>((resolve) => {
      const chunks: Buffer[] = [];
      request.on("data", (chunk: Buffer) => chunks.push(chunk));
      request.on("end", () => {
        try {
          resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")) as Record<string, unknown>);
        } catch {
          resolve({});
        }
      });
    });
  const echo = (command: Record<string, unknown>) => ({
    schema_version: 1,
    node_id: command.node_id,
    bus_id: command.bus_id,
    stable_transport_identifier: command.stable_transport_identifier,
    unit_id: command.unit_id,
    profile_id: command.profile_id,
    profile_version: command.profile_version,
    modbus_writes: "none",
    hardware_writes: "none",
  });

  const server = createServer((request, response) => {
    void (async () => {
      const pathname = new URL(request.url ?? "/", "http://agent").pathname;
      if (request.method === "GET" && pathname === "/api/v1/commissioning/connections") {
        requests.push({ method: "GET", path: pathname, answer: "one free adapter" });
        return reply(response, 200, {
          schema_version: 1,
          node_id: bench.nodeId,
          connections: [
            {
              bus_id: bench.busId,
              stable_transport_identifier: bench.adapter,
              ownership: "available_commissioning",
              present: true,
              available_for_preflight: true,
              available_for_isolated_search: false,
              available_for_read_search: false,
              serial: null,
            },
          ],
        });
      }
      if (request.method === "POST" && pathname === "/api/v1/commissioning/preflight") {
        const command = await readBody(request);
        const known =
          command.node_id === bench.nodeId &&
          command.bus_id === bench.busId &&
          command.stable_transport_identifier === bench.adapter &&
          command.profile_id === bench.profileId &&
          command.profile_version === bench.profileVersion;
        const answers = known && command.unit_id === bench.instrumentAddress;
        requests.push({
          method: "POST",
          path: pathname,
          unitId: Number(command.unit_id),
          answer: answers ? "passed" : "failed: no response",
        });
        return reply(response, 200, {
          ...echo(command),
          result: answers ? "passed" : "failed",
          code: answers ? "preflight_passed" : "no_response",
          evidence_level: answers ? "partially_verified" : "unverified",
          read_method: "modbus_rtu_fc04",
          function_codes: [4],
          checks: [
            {
              key: "profile_read",
              state: answers ? "passed" : "failed",
              detail: answers
                ? "Simulated instrument answered the fixed read-only requests"
                : "No instrument answers at this address on the simulated bus",
            },
          ],
          observations: [],
          warnings: ["Simulated instrument on a CI bench: not hardware evidence"],
          duration_ms: 12,
        });
      }
      if (request.method === "POST" && pathname === "/api/v1/commissioning/activation") {
        const command = await readBody(request);
        const activate = command.action === "activate";
        active = activate;
        if (readings) clearInterval(readings);
        readings = null;
        if (activate) {
          // the simulated instrument starts to «measure»: a reading now and one every two seconds
          const measure = () => {
            voltage = Math.round((voltage + 0.1) * 10) / 10;
            publishSimulatedReading(voltage);
          };
          measure();
          readings = setInterval(measure, 2_000);
        }
        requests.push({
          method: "POST",
          path: pathname,
          unitId: Number(command.unit_id),
          action: String(command.action),
          answer: activate ? "active" : "rolled_back",
        });
        return reply(response, 200, {
          ...echo(command),
          activation_id: command.activation_id,
          state: activate ? "active" : "rolled_back",
          polling_mode: "read_only_fc04",
          device_id: `sim-sdm120m-${bench.instrumentAddress}`,
          target_ids: [targetId],
          registry_revision: 1,
          telemetry_source: bench.telemetrySource,
          telemetry_equipment_id: `SDM120M:${String(command.bus_id)}:${String(command.unit_id)}`,
          reason: "Simulated Device Agent on a CI bench",
        });
      }
      if (request.method === "GET" && pathname === "/health") {
        requests.push({ method: "GET", path: pathname, answer: active ? "target running" : "no target" });
        return reply(response, 200, {
          status: "ok",
          node_id: bench.nodeId,
          mqtt_connected: true,
          acquisition: {
            scheduler: {
              workers_healthy: true,
              targets: active ? [{ target_id: targetId, bus_id: bench.busId, cooldown: false }] : [],
            },
          },
        });
      }
      requests.push({ method: request.method ?? "?", path: pathname, answer: "404" });
      return reply(response, 404, { detail: "not simulated" });
    })();
  });
  server.listen(agentPort, "0.0.0.0");
  return {
    server,
    requests,
    stop: () =>
      new Promise<void>((resolve) => {
        if (readings) clearInterval(readings);
        server.close(() => resolve());
      }),
  };
}

test("acceptance A9: a standalone instrument is added after a failed save and a corrected address (#2183)", async ({
  browser,
}) => {
  test.setTimeout(300_000);
  mkdirSync(evidenceDirectory, { recursive: true });
  seedOperator();
  const instrumentName = `Лічильник стенда A9 ${randomUUID().slice(0, 8)}`;
  const agent = startSimulatedAgent();
  const context = await authenticatedContext(browser);
  const page = await context.newPage();
  try {
    await page.setViewportSize({ width: 1366, height: 768 });
    await page.goto("/equipment/onboarding/new", { waitUntil: "domcontentloaded" });
    const form = page.getByRole("region", { name: "Швидке додавання приладу" });
    await expect(form.getByRole("heading", { name: "Додати прилад" })).toBeVisible({ timeout: 60_000 });

    // 1. The operator describes the instrument: model, adapter, address, name. No cabinet is asked for.
    await form.getByLabel("Модель приладу").selectOption(bench.profileId);
    const adapter = form.getByLabel("USB–RS485");
    await expect(adapter.locator(`option[value="${bench.busId}"]`)).toHaveCount(1, { timeout: 30_000 });
    await adapter.selectOption(bench.busId);
    await form.getByText("Знаю адресу — ввести вручну", { exact: true }).click();
    const address = form.getByLabel("Адреса приладу");
    await address.fill(String(bench.wrongAddress));
    const name = form.getByLabel("Назва приладу");
    await name.fill(instrumentName);
    await expect(form.getByText("Вітрину обирати не потрібно", { exact: false })).toBeVisible();

    // #2197: the same filled form on a phone (375 px): nothing scrolls sideways and nothing is cut
    await page.setViewportSize({ width: 375, height: 812 });
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth))
      .toBeLessThanOrEqual(1);
    const insidePhoneWidth = async (control: Locator, label: string) => {
      await control.scrollIntoViewIfNeeded();
      const box = await control.boundingBox();
      expect(box, `${label} is rendered`).not.toBeNull();
      expect(box!.x, `${label} starts inside the screen`).toBeGreaterThanOrEqual(0);
      expect(box!.x + box!.width, `${label} ends inside the screen`).toBeLessThanOrEqual(375);
    };
    await insidePhoneWidth(form.getByLabel("Модель приладу"), "the model field");
    await insidePhoneWidth(adapter, "the adapter field");
    await insidePhoneWidth(address, "the address field");
    await insidePhoneWidth(name, "the name field");
    await insidePhoneWidth(
      form.getByRole("button", { name: "Додати прилад", exact: true }),
      "the add button",
    );
    await insidePhoneWidth(form.getByRole("button", { name: "Розширені налаштування" }), "the advanced link");
    // the hint about missing input is readable at this width too
    await name.fill("");
    const missing = form.getByTestId("quick-add-missing");
    await expect(missing).toHaveText("Щоб додати прилад: дайте приладу назву.");
    await insidePhoneWidth(missing, "the hint about missing input");
    await name.fill(instrumentName);
    await expect(missing).toHaveCount(0);
    // after the width changes the navigation drawer slides out for 0.3 s; the picture is taken once it is gone
    await expect
      .poll(async () => {
        const drawer = await page
          .locator("aside")
          .filter({ has: page.locator('button[aria-label="Закрити меню"]') })
          .boundingBox();
        return drawer ? drawer.x + drawer.width : 0;
      })
      .toBeLessThanOrEqual(0);
    await page.screenshot({ path: path.join(evidenceDirectory, "issue-2197-instrument-form-375.png") });
    await page.setViewportSize({ width: 1366, height: 768 });

    // 2. The first save fails on the way to the server: the reason is shown, the input stays, nothing is stored.
    let failNextSave = true;
    await page.route(
      (url) => url.pathname === "/api/v1/equipment/commissioning/sessions",
      (route) => {
        if (route.request().method() === "POST" && failNextSave) {
          failNextSave = false;
          return route.abort("connectionrefused");
        }
        return route.fallback();
      },
    );
    const add = form.getByRole("button", { name: "Додати прилад", exact: true });
    await add.click();
    const failure = form.getByRole("alert");
    await expect(failure).toBeVisible();
    await expect(failure).not.toBeEmpty();
    const saveFailureText = (await failure.innerText()).trim();
    await expect(name).toHaveValue(instrumentName);
    await expect(address).toHaveValue(String(bench.wrongAddress));
    await expect(adapter).toHaveValue(bench.busId);
    await expect(name).toBeEditable();
    expect(storedInstrument(instrumentName)).toBe("0||");
    await page.screenshot({ path: path.join(evidenceDirectory, "issue-2183-a9-failed-save.png") });

    // 3. The retry stores the instrument once; at the wrong address nothing answers and the form says so.
    await add.click();
    await expect(failure).toContainText("не відповідає", { timeout: 60_000 });
    expect(storedInstrument(instrumentName)).toBe(`1|ready_for_preflight|${bench.wrongAddress}`);
    await page.screenshot({ path: path.join(evidenceDirectory, "issue-2183-a9-no-answer.png") });

    // 4. The operator corrects the address in the same record; the check passes and the readings are switched on.
    await expect(address).toBeEditable();
    await address.fill(String(bench.instrumentAddress));
    await form.getByRole("button", { name: "Зберегти зміни й перевірити", exact: true }).click();
    await expect(form.getByRole("status")).toContainText("Прилад додано. Моніторинг увімкнено.", {
      timeout: 90_000,
    });
    // exactly one record on the server, active, with the corrected address
    expect(storedInstrument(instrumentName)).toBe(`1|active|${bench.instrumentAddress}`);
    await page.screenshot({ path: path.join(evidenceDirectory, "issue-2183-a9-added.png") });

    // 5. «Показати показники» opens the readings of this instrument, and a current reading is there.
    const readings = form.getByRole("link", { name: "Показати показники", exact: true });
    const href = (await readings.getAttribute("href")) ?? "";
    const target = new URL(href, "http://dashboard");
    expect(target.pathname).toBe("/live");
    expect(target.searchParams.get("node")).toBe(bench.nodeId);
    expect(target.searchParams.get("equipment")).toBe(benchEquipmentId);
    await readings.click();
    await expect(page).toHaveURL(/\/live\?/);
    const rows = page.getByTestId("live-channel-row");
    await expect(rows.first()).toBeVisible({ timeout: 60_000 });
    await expect(rows.filter({ hasText: "Актуально" }).first()).toBeVisible({ timeout: 60_000 });
    await page.screenshot({ path: path.join(evidenceDirectory, "issue-2183-a9-readings.png") });

    // What the simulated agent was asked: two read-only checks (wrong, then right address) and one activation.
    const checks = agent.requests.filter((item) => item.path.endsWith("/preflight"));
    expect(checks.map((item) => [item.unitId, item.answer])).toEqual([
      [bench.wrongAddress, "failed: no response"],
      [bench.instrumentAddress, "passed"],
    ]);
    const activations = agent.requests.filter((item) => item.path.endsWith("/activation"));
    expect(activations.map((item) => [item.unitId, item.action, item.answer])).toEqual([
      [bench.instrumentAddress, "activate", "active"],
    ]);

    writeFileSync(
      path.join(evidenceDirectory, "issue-2183-a9-instrument-add.json"),
      `${JSON.stringify(
        {
          bench:
            "CI acceptance stack; the Device Agent, the adapter and the instrument are simulated by the test",
          notVerified: ["real Device Agent", "RS-485 bus", "real instrument", "Raspberry Pi"],
          instrumentName,
          failedSaveMessage: saveFailureText,
          storedAfterFailedSave: "0 records",
          storedAfterRetry: `1 record, ready_for_preflight, address ${bench.wrongAddress}`,
          storedAfterCorrection: `1 record, active, address ${bench.instrumentAddress}`,
          readingsLink: href,
          simulatedAgentRequests: agent.requests.filter((item) => item.path !== "/health"),
          simulatedAgentHealthRequests: agent.requests.filter((item) => item.path === "/health").length,
        },
        null,
        2,
      )}\n`,
    );
  } finally {
    await agent.stop();
    await context.close();
  }
});
