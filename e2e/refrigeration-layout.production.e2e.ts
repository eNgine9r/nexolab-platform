import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

import { expect, test, type APIRequestContext, type Locator, type Page } from "@playwright/test";

const apiBaseUrl = process.env.NEXT_PUBLIC_NEXOLAB_API_BASE_URL ?? "http://127.0.0.1:18082";
const webBaseUrl = process.env.NEXOLAB_ACCEPTANCE_WEB_URL ?? "http://127.0.0.1:13000";
const evidenceDirectory = process.env.NEXOLAB_ACCEPTANCE_EVIDENCE_DIR ?? "acceptance-evidence";
const climateChamberCode = "KK2";
const channelIds = {
  replacement: "101-03",
  temperatureOne: "101-01",
  temperatureTwo: "101-02",
} as const;
const equipmentPhoto = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAABAAAAAKCAIAAAAy3EnLAAAAF0lEQVR4nGPkUbJgIAUwkaR6VMOg0QAA11IAejJlKAQAAAAASUVORK5CYII=",
  "base64",
);
const oversizedImage = Buffer.alloc(1536 * 1024 + 1, 0);
const imageLimitMessage =
  "Розмір зображення перевищує допустимі 1,5 МБ. Стисніть файл або завантажте інше зображення.";

type ClimateChamberPayload = {
  id: string;
  code: string;
  node_id: string;
  bus_key: string;
  name: string;
};

type EquipmentPayload = {
  id: string;
  code: string;
  name: string;
  climate_chamber_id: string | null;
  node_id: string | null;
  version: number;
};

type EquipmentListPayload = {
  items: EquipmentPayload[];
};

type BindingPayload = {
  channel_id: string;
  slot_key: string;
  label: string;
  side: "front" | "rear";
  shelf: number;
  position: number;
};

type BindingListPayload = {
  items: BindingPayload[];
};

type DraftPayload = {
  version: number;
  placements: Array<{ sensor_id: string; x: number; y: number }>;
  image: { id: string; original_filename: string; content_url: string } | null;
};

type HistoryPayload = {
  items: Array<{
    revision: number;
    source_draft_version: number;
    placements: Array<{ sensor_id: string; x: number; y: number }>;
  }>;
};

type ImageListPayload = {
  items: Array<{ id: string; original_filename: string }>;
};

type AuditPayload = {
  items: Array<{ action: string; entity_id: string; actor_subject: string }>;
};

function absoluteRoute(route: string): string {
  return `${webBaseUrl}${route}`;
}

function editor(page: Page) {
  return page.locator("#layout-editor");
}

function sensorMarker(page: Page, label: string) {
  return page.getByRole("button", { name: `Вибрати датчик ${label} на схемі` });
}

function sensorConfigurationPath(equipmentId: string): string {
  return `/api/v1/equipment/${equipmentId}/sensor-configuration`;
}

async function resolveClimateChamber(
  request: APIRequestContext,
  code = climateChamberCode,
): Promise<ClimateChamberPayload> {
  const response = await request.get(`${apiBaseUrl}/api/v1/climate-chambers`);
  expect(response.status()).toBe(200);
  const payload = (await response.json()) as { items: ClimateChamberPayload[] };
  const chamber = payload.items.find((item) => item.code === code);
  expect(chamber).toBeDefined();
  expect(chamber?.node_id).toBe("edge-01");
  expect(chamber?.bus_key).toBe("rs485-main-01");
  return chamber as ClimateChamberPayload;
}

async function createEquipmentViaApi(
  request: APIRequestContext,
  chamber: ClimateChamberPayload,
  options: { code: string; name: string; serialNumber: string; totalSensors?: number },
): Promise<EquipmentPayload> {
  const response = await request.post(`${apiBaseUrl}/api/v1/equipment`, {
    headers: { "X-Audit-Reason": "Refrigeration browser camera-scoped fixture" },
    data: {
      code: options.code,
      name: options.name,
      location: "Лабораторія acceptance · КК2",
      laboratory: "Лабораторія acceptance",
      zone: "КК2",
      climate_chamber_id: chamber.id,
      equipment_type: "Холодильна вітрина",
      manufacturer: "NEXOLAB",
      model: "NX-CAMERA-SCOPED",
      serial_number: options.serialNumber,
      temperature_class: "3M1 (0…+5 °C)",
      installed_at: "2026-07-29",
      serviced_at: null,
      lifecycle_status: "active",
      total_sensors: options.totalSensors ?? 4,
    },
  });
  expect(response.status()).toBe(201);
  expect(response.headers().etag).toBe('W/"equipment-v1"');
  const equipment = (await response.json()) as EquipmentPayload;
  expect(equipment.climate_chamber_id).toBe(chamber.id);
  expect(equipment.node_id).toBe("edge-01");
  return equipment;
}

async function openProductionEquipment(page: Page, equipment: EquipmentPayload, draftVersion: number) {
  await page.goto(absoluteRoute(`/refrigeration/${equipment.id}`), {
    waitUntil: "domcontentloaded",
  });
  await expect(page.getByRole("heading", { name: equipment.name })).toBeVisible();
  await page.getByRole("button", { name: "Схема", exact: true }).click();
  await expect(editor(page).getByText(`Чернетка v${draftVersion}`, { exact: true })).toBeVisible();
}

async function enterEditMode(page: Page) {
  await editor(page).getByRole("button", { name: "Редагувати схему та датчики" }).click();
  await expect(
    editor(page).getByRole("region", {
      name: "Редагування складу датчиків кліматичної камери",
    }),
  ).toBeVisible();
  await expect(editor(page).getByRole("button", { name: "Зберегти всі зміни" })).toBeVisible();
}

async function openQuickSensorPicker(page: Page) {
  const picker = editor(page).getByTestId("equipment-map-quick-sensor-picker");
  if (!(await picker.isVisible())) {
    await editor(page).getByRole("button", { name: "Додати датчик" }).click();
  }
  await expect(picker).toBeVisible();
  return picker;
}

async function chooseQuickSensor(picker: ReturnType<Page["locator"]>, channelId: string) {
  const search = picker.getByRole("searchbox", { name: "Пошук датчика" });
  await search.fill(channelId);
  const point = picker.getByRole("button", { name: new RegExp(`канал ${channelId}$`) });
  await expect(point).toHaveCount(1);
  await point.click();
}

async function placePendingSensor(page: Page, xRatio = 0.5, yRatio = 0.5) {
  const stage = editor(page).getByTestId("equipment-image-stage");
  await expect(stage).toHaveAttribute("data-placement-mode", "active");
  const bounds = await stage.boundingBox();
  expect(bounds).not.toBeNull();
  if (!bounds) throw new Error("Equipment image stage bounds are unavailable");
  await stage.click({ position: { x: bounds.width * xRatio, y: bounds.height * yRatio } });
  await expect(stage).toHaveAttribute("data-placement-mode", "idle");
}

async function addChannel(page: Page, channelId: string, xRatio = 0.5, yRatio = 0.5) {
  const picker = await openQuickSensorPicker(page);
  await chooseQuickSensor(picker, channelId);
  await placePendingSensor(page, xRatio, yRatio);
}

async function ensureAdvancedSensorParametersOpen(page: Page) {
  const summary = editor(page).getByText("Додаткові параметри", { exact: true });
  const details = summary.locator("..");
  if ((await details.getAttribute("open")) === null) {
    await summary.click();
  }
  await expect(details).toHaveAttribute("open", "");
}

async function replaceChannel(page: Page, channelId: string) {
  await editor(page).getByRole("button", { name: "Замінити датчик" }).click();
  const selector = editor(page).getByTestId("equipment-map-replace-telemetry-selector");
  await expect(selector).toBeVisible();
  await chooseQuickSensor(selector, channelId);
  await expect(selector).toHaveCount(0);
}

async function expectNoDocumentOverflow(page: Page, width: number): Promise<void> {
  await page.setViewportSize({ width, height: width === 360 ? 800 : 1000 });
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(1);
}

async function readDraft(request: APIRequestContext, equipmentId: string): Promise<DraftPayload> {
  const response = await request.get(`${apiBaseUrl}/api/v1/equipment/${equipmentId}/layout/draft`);
  expect(response.status()).toBe(200);
  return (await response.json()) as DraftPayload;
}

/**
 * #2186: the Overview lists every sensor placed on a cabinet, also one that never sent a measurement. A scenario
 * that measures the Overview of exactly its own cabinets first removes the cabinets left by earlier tests — the
 * way an operator would, through the API, which ends their sensor bindings and keeps the records as history.
 */
async function removeOtherCabinets(request: APIRequestContext, keepIds: readonly string[]): Promise<number> {
  const response = await request.get(`${apiBaseUrl}/api/v1/equipment`);
  expect(response.status()).toBe(200);
  const { items } = (await response.json()) as EquipmentListPayload;
  let removed = 0;
  for (const item of items) {
    if (keepIds.includes(item.id)) continue;
    const answer = await request.delete(`${apiBaseUrl}/api/v1/equipment/${item.id}`, {
      headers: {
        "If-Match": `W/"equipment-v${item.version}"`,
        "X-Audit-Reason": "Browser acceptance: the Overview scenario starts with its own cabinets only",
      },
    });
    expect(answer.status()).toBe(204);
    removed += 1;
  }
  return removed;
}

async function readBindings(request: APIRequestContext, equipmentId: string): Promise<BindingListPayload> {
  const response = await request.get(`${apiBaseUrl}/api/v1/equipment/${equipmentId}/sensor-bindings`);
  expect(response.status()).toBe(200);
  return (await response.json()) as BindingListPayload;
}

test("creates and copies refrigeration equipment without a climate chamber", async ({ page }) => {
  mkdirSync(evidenceDirectory, { recursive: true });
  const name = "Вітрина acceptance №108-01";
  const code = "ACCEPTANCE-CS-108-01";
  const copyName = `${name} — копія`;
  const copyCode = `${code}-COPY`;

  await page.goto(absoluteRoute("/refrigeration"), { waitUntil: "networkidle" });
  const addButton = page.getByRole("button", { name: "Додати вітрину" });
  await expect(addButton).toBeVisible();
  await expect(addButton).toHaveText("Додати вітрину");
  await addButton.click();

  await expect(page.getByLabel(/^Назва/)).toBeEnabled();

  await page.getByLabel(/^Назва/).fill(name);
  // #1953: only the name is required; the passport details are optional and collapsed
  await page.getByText("Додаткові відомості (необов’язково)").click();
  await page.getByLabel(/^Код обладнання/).fill(code);
  await page.getByLabel(/^Лабораторія/).fill("Лабораторія acceptance");
  await page.getByLabel(/^Зона/).fill("КК2");
  await page.getByLabel(/^Розташування/).fill("Лабораторія acceptance · КК2");
  await page.getByLabel(/^Виробник/).fill("NEXOLAB");
  await page.getByLabel(/^Модель/).fill("NX-1250-A");
  await page.getByLabel(/^Серійний номер/).fill("NX-ACCEPTANCE-10801");
  await page.getByLabel(/^Температурний клас/).fill("3M1 (0…+5 °C)");
  const createButton = page.getByRole("button", { name: "Створити", exact: true });
  await expect(createButton).toBeEnabled();
  await createButton.click();

  await expect(page.getByRole("status")).toContainText(`${name} додано до каталогу.`);
  await expect(page.getByRole("heading", { name })).toBeVisible();

  const openLink = page.getByRole("link", { name: `Відкрити ${name}` });
  await expect(openLink).toHaveText("Відкрити");
  const href = await openLink.getAttribute("href");
  expect(href).toMatch(/^\/refrigeration\/[0-9a-f-]{36}$/);
  const createdEquipmentId = href?.split("/").at(-1);
  expect(createdEquipmentId).toBeTruthy();

  const copyButton = page.getByRole("button", { name: `Копіювати ${name}` });
  await expect(copyButton).toHaveAttribute("title", `Копіювати ${name}`);
  await copyButton.click();
  await expect(page.getByRole("heading", { name: "Копія холодильного обладнання" })).toBeVisible();
  await expect(page.getByLabel(/^Місце розташування/)).toHaveValue("");
  await expect(page.getByLabel(/^Назва/)).toBeEnabled();
  await expect(page.getByText(/датчики, фото, схеми, історія й аудит не копіюються/i)).toBeVisible();

  await expect(page.getByLabel(/^Назва/)).toHaveValue(copyName);
  await expect(page.getByLabel(/^Код обладнання/)).toHaveValue(copyCode);
  await expect(page.getByLabel(/^Серійний номер/)).toHaveValue("");
  await page.getByLabel(/^Серійний номер/).fill("NX-ACCEPTANCE-COPY-10801");
  await page.getByRole("button", { name: "Створити копію", exact: true }).click();

  await expect(page.getByRole("status")).toContainText(`${copyName} створено як незалежну копію.`);
  await expect(page.getByRole("heading", { name: copyName })).toBeVisible();
  const copyOpenLink = page.getByRole("link", { name: `Відкрити ${copyName}` });
  const copyHref = await copyOpenLink.getAttribute("href");
  expect(copyHref).toMatch(/^\/refrigeration\/[0-9a-f-]{36}$/);
  const copiedEquipmentId = copyHref?.split("/").at(-1);
  expect(copiedEquipmentId).toBeTruthy();
  expect(copiedEquipmentId).not.toBe(createdEquipmentId);

  await page.getByRole("button", { name: `Видалити ${copyName}` }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Видалити", exact: true }).click();
  await expect(page.getByRole("status")).toContainText(`${copyName} видалено з каталогу.`);

  const deleteButton = page.getByRole("button", { name: `Видалити ${name}` });
  await expect(deleteButton).toHaveAttribute("title", `Видалити ${name}`);
  await deleteButton.click();
  const confirmation = page.getByRole("alertdialog");
  await expect(confirmation).toContainText(name);
  await expect(confirmation).toContainText("Історичні схеми та аудит залишаться збереженими");
  await confirmation.getByRole("button", { name: "Видалити", exact: true }).click();

  await expect(page.getByRole("status")).toContainText(`${name} видалено з каталогу.`);
  await expect(page.getByRole("heading", { name })).toHaveCount(0);

  const listResponse = await page.request.get(`${apiBaseUrl}/api/v1/equipment`);
  expect(listResponse.status()).toBe(200);
  const list = (await listResponse.json()) as EquipmentListPayload;
  expect(list.items.some((item) => item.id === createdEquipmentId)).toBe(false);
  expect(list.items.some((item) => item.id === copiedEquipmentId)).toBe(false);

  const deletedResponse = await page.request.get(`${apiBaseUrl}/api/v1/equipment/${createdEquipmentId}`);
  expect(deletedResponse.status()).toBe(404);

  const preservedDraft = await readDraft(page.request, createdEquipmentId ?? "");
  expect(preservedDraft.version).toBe(1);
  expect(preservedDraft.placements).toEqual([]);

  const auditResponse = await page.request.get(
    `${apiBaseUrl}/api/v1/audit/events?entity_type=refrigeration_equipment&entity_id=${createdEquipmentId}`,
  );
  expect(auditResponse.status()).toBe(200);
  const audit = (await auditResponse.json()) as AuditPayload;
  expect(audit.items.map((item) => item.action)).toEqual(["equipment.deleted", "equipment.created"]);
  expect(audit.items.every((item) => item.actor_subject === "development-system")).toBe(true);

  await page.screenshot({
    path: path.join(evidenceDirectory, "camera-scoped-catalog-after-safe-delete.png"),
    fullPage: true,
  });
});

test("renders the read-only Embraco digital twin without fabricating temperature scaling", async ({
  page,
}) => {
  mkdirSync(evidenceDirectory, { recursive: true });
  const chamber = await resolveClimateChamber(page.request);
  const equipment = await createEquipmentViaApi(page.request, chamber, {
    code: "ACCEPTANCE-EMBRACO-729",
    name: "Cool jet acceptance",
    serialNumber: "NX-EMBRACO-729",
    totalSensors: 4,
  });

  const bindingResponse = await page.request.put(
    `${apiBaseUrl}/api/v1/equipment/${equipment.id}/controller-binding`,
    {
      headers: { "X-Audit-Reason": "Issue 729 read-only Embraco browser acceptance" },
      data: {
        node_id: "edge-01",
        controller_family: "embraco",
        controller_equipment_id: "EMBRACO-2",
        unit_id: 2,
        profile_version: "embraco-sync-fc03-v1.00.04",
      },
    },
  );
  expect(bindingResponse.status()).toBe(200);
  const newBinding = (await bindingResponse.json()) as { bound_at: string };
  expect(Number.isFinite(Date.parse(newBinding.bound_at))).toBe(true);

  await page.goto(absoluteRoute("/refrigeration"), { waitUntil: "networkidle" });
  const controllerSummary = page.getByTestId(`controller-summary-${equipment.id}`);
  await expect(controllerSummary).toBeVisible();
  await expect(controllerSummary).toContainText("Embraco");
  await expect(controllerSummary).toContainText("Швидке охолодження");
  await expect(controllerSummary).toContainText("4500 об/хв");
  await expect(controllerSummary).toContainText("Збережений стан Embraco");
  await expect(controllerSummary).toContainText("Останній збережений запис:");
  await expect(controllerSummary.locator("time")).toHaveAttribute("datetime", /\d{4}-\d{2}-\d{2}T/);

  const originalCatalogViewport = page.viewportSize();
  for (const width of [375, 768, 1440, 1920]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(controllerSummary).toBeVisible();
    await expect(page.getByRole("heading", { name: equipment.name })).toBeVisible();
    await expect
      .poll(() =>
        page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1),
      )
      .toBe(true);
  }
  if (originalCatalogViewport) await page.setViewportSize(originalCatalogViewport);

  await page.goto(absoluteRoute(`/refrigeration/${equipment.id}`), { waitUntil: "networkidle" });
  await expect(page.getByRole("heading", { name: equipment.name })).toBeVisible();
  for (const tab of ["Огляд", "Схема", "Графіки", "Контролер"]) {
    await expect(page.getByRole("button", { name: tab, exact: true })).toBeVisible();
  }

  const overview = page.getByTestId("refrigeration-controller-overview");
  await expect(overview).toBeVisible();
  await expect(overview).toContainText("4500 об/хв");
  await expect(overview).toContainText("Швидке охолодження");
  await expect(overview).toContainText("Активних тривог контролера немає");
  await expect(overview.getByText("Масштаб не підтверджено", { exact: true })).toHaveCount(3);

  // #2041: the controller history is on the Контролер tab
  await page.getByRole("button", { name: "Контролер", exact: true }).click();
  const history = page.getByTestId("refrigeration-controller-history");
  await expect(history).toBeVisible();
  for (const period of ["1 година", "6 годин", "24 години", "7 днів", "Власний період"]) {
    await expect(history.getByRole("button", { name: period, exact: true })).toBeVisible();
  }
  // This equipment is bound *after* the preloaded controller samples were captured.
  // Historical KK2 readings must never appear as fresh/owned by this new asset.
  const duty = history.getByText("Коефіцієнт роботи", { exact: true }).locator("..");
  await expect(duty).toBeVisible();
  await expect(history.getByText(/У вибраному періоді немає показників двох датчиків/)).toBeVisible();
  await expect(history.getByTestId("embraco-unverified-scale-note")).toContainText(
    "попередній коефіцієнт ×0,01",
  );
  await expect(history.getByTestId("embraco-unverified-scale-note")).toContainText(
    "відповідність датчика на дисплеї та калібрування ще не підтверджені",
  );
  await expect(
    history.locator(
      '[data-testid="refrigeration-controller-chart"][data-chart-title="Діагностика · вихідні raw"]',
    ),
  ).toBeVisible();
  await expect(history.getByTestId("refrigeration-controller-chart")).toHaveCount(3);
  await expect(history.getByText("Тривалість відтайки", { exact: true })).toBeVisible();
  await expect(history.getByTestId("relay-transition-journal")).toContainText("Журнал перемикань реле");

  // Export is still available for the selected interval, but must not leak
  // old controller rows into the newly bound refrigeration equipment history.
  const downloadPromise = page.waitForEvent("download");
  await history.getByRole("button", { name: "Експорт CSV", exact: true }).click();
  const csvDownload = await downloadPromise;
  expect(csvDownload.suggestedFilename()).toMatch(/-Контролер_\d{8}T\d{6}Z-\d{8}T\d{6}Z\.csv$/);
  const controllerExportPath = path.join(evidenceDirectory, "issue-792-controller-analysis.csv");
  await csvDownload.saveAs(controllerExportPath);
  const controllerCsv = readFileSync(controllerExportPath, "utf8");
  expect(controllerCsv).toContain("selected_from_utc,selected_to_utc");
  expect(controllerCsv).toContain("compressor.start_count");
  expect(controllerCsv).toContain(
    "raw_value,raw_signed,operator_celsius_degC,operator_scale_degC_per_count,operator_scale_basis,raw_status",
  );
  // The seed may include fresh samples during browser acceptance, but no event
  // captured while the controller belonged to a previous refrigeration asset.
  const exportedTelemetry = controllerCsv
    .replace(/^\uFEFF/, "")
    .split(/\r?\n/)
    .map((line) => line.split(","))
    .filter((cells) => cells[4] === "telemetry");
  for (const cells of exportedTelemetry) {
    expect(Date.parse(cells[2] ?? "")).toBeGreaterThanOrEqual(Date.parse(newBinding.bound_at));
  }
  await expect(history.getByTestId("compressor-analysis-range")).toContainText("Повний період");

  await history.getByRole("button", { name: "Власний період", exact: true }).click();
  await expect(history.getByLabel("Від", { exact: true })).toBeVisible();
  await expect(history.getByLabel("До", { exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Контролер", exact: true }).click();
  const controller = page.getByTestId("refrigeration-controller-detail");
  await expect(controller).toBeVisible();
  await expect(controller).toContainText("embraco-sync-fc03-v1.00.04");
  await expect(controller).toContainText("Modbus RTU · FC03, лише читання");
  await expect(controller).toContainText("Керування вимкнене");
  await expect(controller).toContainText("не містить FC06/FC16");
  await expect(controller.getByText(/Сире значення 82 · масштаб не підтверджено/)).toBeVisible();

  await page.reload({ waitUntil: "networkidle" });
  await expect(page.getByRole("button", { name: "Контролер", exact: true })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await expect(page.getByTestId("refrigeration-controller-detail")).toBeVisible();

  const otherEquipment = await createEquipmentViaApi(page.request, chamber, {
    code: "ACCEPTANCE-TAB-1222",
    name: "Independent tab acceptance",
    serialNumber: "NX-TAB-1222",
    totalSensors: 4,
  });
  const navigationMutations: string[] = [];
  const pageErrors: string[] = [];
  page.on("request", (request) => {
    if (
      new URL(request.url()).pathname.startsWith("/api/") &&
      !["GET", "HEAD", "OPTIONS"].includes(request.method())
    ) {
      navigationMutations.push(`${request.method()} ${new URL(request.url()).pathname}`);
    }
  });
  page.on("pageerror", (error) => pageErrors.push(error.message));

  await page.goto(absoluteRoute(`/refrigeration/${otherEquipment.id}`), { waitUntil: "networkidle" });
  await expect(page.getByRole("button", { name: "Огляд", exact: true })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await page.getByRole("button", { name: "Контур", exact: true }).click();
  await page.goto(absoluteRoute(`/refrigeration/${equipment.id}`), { waitUntil: "networkidle" });
  await expect(page.getByRole("button", { name: "Контролер", exact: true })).toHaveAttribute(
    "aria-current",
    "page",
  );
  for (const width of [390, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    const overviewTab = page.getByRole("button", { name: "Огляд", exact: true });
    await overviewTab.focus();
    await page.keyboard.press("Enter");
    await expect(overviewTab).toHaveAttribute("aria-current", "page");
    await page.getByRole("button", { name: "Контролер", exact: true }).click();
  }
  await page.goto(absoluteRoute(`/refrigeration/${otherEquipment.id}`), { waitUntil: "networkidle" });
  await expect(page.getByRole("button", { name: "Контур", exact: true })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await page.goto(absoluteRoute(`/refrigeration/${equipment.id}`), { waitUntil: "networkidle" });
  await expect(page.getByRole("button", { name: "Контролер", exact: true })).toHaveAttribute(
    "aria-current",
    "page",
  );

  await page.getByRole("button", { name: "Схема", exact: true }).click();
  await expect(editor(page).getByText("Чернетка v1", { exact: true })).toBeVisible();

  await page.screenshot({
    path: path.join(evidenceDirectory, "issue-729-embraco-digital-twin.png"),
    fullPage: true,
  });

  await page.addInitScript(() => {
    const originalRead = Storage.prototype.getItem;
    const originalWrite = Storage.prototype.setItem;
    Storage.prototype.getItem = function (key) {
      if (key.startsWith("nexolab:refrigeration-detail-tab")) {
        throw new DOMException("blocked", "SecurityError");
      }
      return originalRead.call(this, key);
    };
    Storage.prototype.setItem = function (key, value) {
      if (key.startsWith("nexolab:refrigeration-detail-tab")) {
        throw new DOMException("blocked", "QuotaExceededError");
      }
      return originalWrite.call(this, key, value);
    };
  });
  await page.reload({ waitUntil: "networkidle" });
  await expect(page.getByRole("button", { name: "Огляд", exact: true })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await page.getByRole("button", { name: "Контролер", exact: true }).click();
  await expect(page.getByRole("button", { name: "Контролер", exact: true })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await expect(page.getByTestId("refrigeration-controller-history")).toBeVisible();
  expect(navigationMutations).toEqual([]);
  expect(pageErrors).toEqual([]);
});

test("stages multiple chamber sensors and persists them in one atomic transaction", async ({
  browser,
  request,
}) => {
  mkdirSync(evidenceDirectory, { recursive: true });
  const chamber = await resolveClimateChamber(request);
  const equipment = await createEquipmentViaApi(request, chamber, {
    code: "ACCEPTANCE-CAMERA-BATCH-01",
    name: "Вітрина camera-scoped batch",
    serialNumber: "NX-CAMERA-BATCH-0001",
    totalSensors: 4,
  });

  const operatorA = await browser.newContext();
  const operatorB = await browser.newContext();
  const pageA = await operatorA.newPage();
  const pageB = await operatorB.newPage();

  try {
    await openProductionEquipment(pageA, equipment, 1);
    await openProductionEquipment(pageB, equipment, 1);

    await expect(pageA.getByText("Паспорт і стан", { exact: true })).toHaveCount(0);
    await expect(pageA.getByText("Датчики в реальному часі", { exact: true })).toHaveCount(0);
    const canvasWorkspace = pageA.getByTestId("equipment-image-workspace");
    await expect(canvasWorkspace).toHaveAttribute("data-expanded", "false");
    await pageA.getByRole("button", { name: "Збільшити підкладку" }).click();
    await expect(canvasWorkspace).toHaveAttribute("data-expanded", "true");

    await enterEditMode(pageA);
    await enterEditMode(pageB);

    await addChannel(pageB, channelIds.temperatureTwo, 0.32, 0.32);
    await expect(editor(pageB).getByText("Незбережені зміни")).toBeVisible();

    let configurationWrites = 0;
    pageA.on("request", (pending) => {
      if (
        pending.method() === "PUT" &&
        new URL(pending.url()).pathname === sensorConfigurationPath(equipment.id)
      ) {
        configurationWrites += 1;
      }
    });

    const cancelledSelector = await openQuickSensorPicker(pageA);
    await chooseQuickSensor(cancelledSelector, channelIds.temperatureOne);
    await expect(editor(pageA).getByText("Незбережені зміни")).toHaveCount(0);
    expect(configurationWrites).toBe(0);
    await expectNoDocumentOverflow(pageA, 360);
    await expectNoDocumentOverflow(pageA, 1440);
    await expectNoDocumentOverflow(pageA, 1920);
    await cancelledSelector.getByRole("button", { name: "Закрити" }).click();
    await expect(cancelledSelector).toHaveCount(0);
    await expect(editor(pageA).getByText("Незбережені зміни")).toHaveCount(0);

    await addChannel(pageA, channelIds.temperatureOne, 0.3, 0.3);
    await addChannel(pageA, channelIds.temperatureTwo, 0.62, 0.62);
    expect(configurationWrites).toBe(0);

    const preSaveBindings = await readBindings(operatorA.request, equipment.id);
    const preSaveDraft = await readDraft(operatorA.request, equipment.id);
    expect(preSaveBindings.items).toEqual([]);
    expect(preSaveDraft.version).toBe(1);
    expect(preSaveDraft.placements).toEqual([]);

    const markerBeforeReplacement = sensorMarker(pageA, "471");
    const preservedX = await markerBeforeReplacement.getAttribute("data-x");
    const preservedY = await markerBeforeReplacement.getAttribute("data-y");
    await pageA.getByRole("button", { name: "Редагувати датчик 471" }).click();
    await replaceChannel(pageA, channelIds.replacement);
    await expect(sensorMarker(pageA, "471")).toHaveAttribute("data-x", preservedX!);
    await expect(sensorMarker(pageA, "471")).toHaveAttribute("data-y", preservedY!);
    await ensureAdvancedSensorParametersOpen(pageA);
    await editor(pageA).getByRole("button", { name: "Перейменувати маркер 471" }).click();
    const renameInput = editor(pageA).getByRole("textbox", { name: "Нова назва маркера" });
    await renameInput.fill("T-03");
    await renameInput.press("Enter");
    await editor(pageA).getByLabel("Полиця датчика").selectOption("2");
    await editor(pageA).getByLabel("Позиція датчика").selectOption("3");

    await pageA.getByRole("button", { name: "Редагувати датчик 472" }).click();
    await ensureAdvancedSensorParametersOpen(pageA);
    let removalDialogs = 0;
    const rejectRemovalDialog = (dialog: import("@playwright/test").Dialog) => {
      removalDialogs += 1;
      void dialog.dismiss();
    };
    pageA.on("dialog", rejectRemovalDialog);
    for (const width of [390, 1280]) {
      await pageA.setViewportSize({ width, height: 900 });
      await editor(pageA).getByRole("button", { name: "Видалити датчик з підкладки" }).click();
      await expect(sensorMarker(pageA, "472")).toHaveCount(0);
      const undo = editor(pageA).getByRole("button", { name: "Скасувати видалення маркера 472" });
      await expect(undo).toBeFocused();
      await undo.press("Enter");
      await expect(sensorMarker(pageA, "472")).toBeVisible();
      expect(configurationWrites).toBe(0);
      await ensureAdvancedSensorParametersOpen(pageA);
    }
    await editor(pageA).getByRole("button", { name: "Видалити датчик з підкладки" }).click();
    expect(removalDialogs).toBe(0);
    expect(configurationWrites).toBe(0);
    pageA.off("dialog", rejectRemovalDialog);

    await addChannel(pageA, channelIds.temperatureOne, 0.78, 0.76);
    const replacementMarker = sensorMarker(pageA, "T-03");
    await expect(replacementMarker).toBeVisible();
    const xBefore = await replacementMarker.getAttribute("data-x");
    await replacementMarker.press("ArrowRight");
    const xAfter = await replacementMarker.getAttribute("data-x");
    expect(xBefore).not.toBe(xAfter);

    const availableSelector = await openQuickSensorPicker(pageA);
    const availableSearch = availableSelector.getByRole("searchbox", { name: "Пошук датчика" });
    await availableSearch.fill(channelIds.temperatureTwo);
    await expect(
      availableSelector.getByRole("button", { name: new RegExp(`канал ${channelIds.temperatureTwo}$`) }),
    ).toHaveCount(1);
    await availableSearch.fill(channelIds.replacement);
    await expect(availableSelector.getByText("Доступних датчиків не знайдено.")).toBeVisible();
    await availableSearch.fill(channelIds.temperatureOne);
    await expect(availableSelector.getByText("Доступних датчиків не знайдено.")).toBeVisible();
    await availableSelector.getByRole("button", { name: "Закрити" }).click();
    await expect(availableSelector).toHaveCount(0);
    expect(configurationWrites).toBe(0);

    const saveResponsePromise = pageA.waitForResponse(
      (response) =>
        response.request().method() === "PUT" &&
        new URL(response.url()).pathname === sensorConfigurationPath(equipment.id),
    );
    await editor(pageA).getByRole("button", { name: "Зберегти всі зміни" }).click();
    const saveResponse = await saveResponsePromise;
    expect(saveResponse.status()).toBe(200);
    expect(configurationWrites).toBe(1);

    await expect(editor(pageA).getByText("Чернетка v2", { exact: true })).toBeVisible();
    await expect(editor(pageA).getByRole("button", { name: "Редагувати схему та датчики" })).toBeVisible();
    await expect(
      editor(pageA).getByRole("region", {
        name: "Редагування складу датчиків кліматичної камери",
      }),
    ).toHaveCount(0);
    await expect(pageA.getByRole("button", { name: /^Редагувати датчик/ })).toHaveCount(0);

    const equipmentResponse = await operatorA.request.get(`${apiBaseUrl}/api/v1/equipment/${equipment.id}`);
    expect(equipmentResponse.status()).toBe(200);
    const equipmentAfterSave = (await equipmentResponse.json()) as EquipmentPayload;
    expect(equipmentAfterSave.version).toBe(2);
    expect(equipmentAfterSave.climate_chamber_id).toBe(chamber.id);
    expect(equipmentAfterSave.node_id).toBe("edge-01");

    const bindingsAfterSave = await readBindings(operatorA.request, equipment.id);
    const draftAfterSave = await readDraft(operatorA.request, equipment.id);
    expect(bindingsAfterSave.items).toHaveLength(2);
    expect(bindingsAfterSave.items.map((item) => item.channel_id).sort()).toEqual([
      channelIds.temperatureOne,
      channelIds.replacement,
    ]);
    expect(bindingsAfterSave.items.find((item) => item.channel_id === channelIds.replacement)).toMatchObject({
      label: "T-03",
      side: "front",
      shelf: 2,
      position: 3,
    });
    expect(draftAfterSave.version).toBe(2);
    expect(draftAfterSave.placements).toHaveLength(2);
    expect(draftAfterSave.placements.map((item) => item.sensor_id).sort()).toEqual([
      channelIds.temperatureOne,
      channelIds.replacement,
    ]);

    const staleSavePromise = pageB.waitForResponse(
      (response) =>
        response.request().method() === "PUT" &&
        new URL(response.url()).pathname === sensorConfigurationPath(equipment.id),
    );
    await editor(pageB).getByRole("button", { name: "Зберегти всі зміни" }).click();
    const staleSave = await staleSavePromise;
    expect(staleSave.status()).toBe(409);
    await expect(
      editor(pageB).getByText(/Конфігурацію змінив інший оператор.*актуальна версія 2/),
    ).toBeVisible();

    pageB.on("dialog", (dialog) => void dialog.accept());
    await pageB.reload({ waitUntil: "networkidle" });
    await expect(editor(pageB).getByText("Чернетка v2", { exact: true })).toBeVisible();
    await expect(sensorMarker(pageB, "T-03")).toBeVisible();
    await expect(sensorMarker(pageB, "471")).toBeVisible();
    await expect(pageB.getByRole("button", { name: /^Редагувати датчик/ })).toHaveCount(0);
    let cancelWrites = 0;
    pageB.on("request", (pending) => {
      if (
        pending.method() === "PUT" &&
        new URL(pending.url()).pathname === sensorConfigurationPath(equipment.id)
      )
        cancelWrites += 1;
    });
    await enterEditMode(pageB);
    await pageB.getByRole("button", { name: "Редагувати датчик T-03" }).click();
    await ensureAdvancedSensorParametersOpen(pageB);
    await editor(pageB).getByRole("button", { name: "Видалити датчик з підкладки" }).click();
    await expect(
      editor(pageB).getByRole("button", { name: "Скасувати видалення маркера T-03" }),
    ).toBeVisible();
    await editor(pageB).getByRole("button", { name: "Скасувати редагування" }).click();
    await expect(sensorMarker(pageB, "T-03")).toBeVisible();
    await enterEditMode(pageB);
    await expect(editor(pageB).getByRole("button", { name: /^Скасувати видалення маркера / })).toHaveCount(0);
    await editor(pageB).getByRole("button", { name: "Скасувати редагування" }).click();
    expect(cancelWrites).toBe(0);
    expect((await readDraft(operatorB.request, equipment.id)).version).toBe(2);

    let imageUploadWrites = 0;
    pageA.on("request", (pending) => {
      if (
        pending.method() === "POST" &&
        new URL(pending.url()).pathname === `/api/v1/equipment/${equipment.id}/images`
      ) {
        imageUploadWrites += 1;
      }
    });

    await pageA.getByRole("button", { name: "Відкрити версії та публікацію схеми" }).click();
    const lifecycleDialog = pageA.getByRole("dialog", {
      name: "Версії та публікація схеми",
    });
    await expect(lifecycleDialog).toBeVisible();

    await lifecycleDialog.getByLabel("Вибрати фото обладнання для схеми").setInputFiles({
      name: "too-large.png",
      mimeType: "image/png",
      buffer: oversizedImage,
    });
    await expect(lifecycleDialog.getByText(imageLimitMessage, { exact: true })).toBeVisible();
    expect(imageUploadWrites).toBe(0);
    expect((await readDraft(operatorA.request, equipment.id)).version).toBe(2);
    const noImagesResponse = await operatorA.request.get(
      `${apiBaseUrl}/api/v1/equipment/${equipment.id}/images`,
    );
    expect(noImagesResponse.status()).toBe(200);
    expect(((await noImagesResponse.json()) as ImageListPayload).items).toEqual([]);

    const uploadResponsePromise = pageA.waitForResponse(
      (response) =>
        response.request().method() === "POST" &&
        new URL(response.url()).pathname === `/api/v1/equipment/${equipment.id}/images`,
    );
    const attachResponsePromise = pageA.waitForResponse(
      (response) =>
        response.request().method() === "PUT" &&
        new URL(response.url()).pathname === `/api/v1/equipment/${equipment.id}/layout/draft`,
    );
    await lifecycleDialog.getByLabel("Вибрати фото обладнання для схеми").setInputFiles({
      name: "showcase-acceptance.png",
      mimeType: "image/png",
      buffer: equipmentPhoto,
    });
    expect((await uploadResponsePromise).status()).toBe(201);
    expect((await attachResponsePromise).status()).toBe(200);
    expect(imageUploadWrites).toBe(1);

    await lifecycleDialog.getByRole("button", { name: "Закрити версії схеми" }).click();
    await expect(lifecycleDialog).toHaveCount(0);
    await expect(editor(pageA).getByText("Чернетка v3", { exact: true })).toBeVisible();
    const image = pageA.locator(`img[alt="Фото обладнання ${equipment.id}"]`).first();
    await expect(image).toBeVisible();
    const signedUrl = await image.getAttribute("src");
    expect(signedUrl).not.toBeNull();
    const parsedSignedUrl = new URL(signedUrl ?? "");
    expect(parsedSignedUrl.origin).toBe(process.env.OBJECT_STORAGE_PUBLIC_ENDPOINT_URL);
    expect(parsedSignedUrl.searchParams.has("X-Amz-Signature")).toBe(true);
    expect(parsedSignedUrl.searchParams.has("X-Amz-Expires")).toBe(true);
    const signedResponse = await operatorA.request.get(parsedSignedUrl.toString());
    expect(signedResponse.status()).toBe(200);
    expect(signedResponse.headers()["content-type"]).toContain("image/png");

    await pageA.getByRole("button", { name: "Відкрити версії та публікацію схеми" }).click();
    await expect(lifecycleDialog).toBeVisible();
    const publishResponsePromise = pageA.waitForResponse(
      (response) =>
        response.request().method() === "POST" &&
        new URL(response.url()).pathname === `/api/v1/equipment/${equipment.id}/layout/publish`,
    );
    await lifecycleDialog.getByRole("button", { name: "Опублікувати поточну чернетку" }).click();
    expect((await publishResponsePromise).status()).toBe(201);
    await expect(lifecycleDialog.getByText("Ревізія r1", { exact: true })).toBeVisible();
    await lifecycleDialog.getByRole("button", { name: "Закрити версії схеми" }).click();
    await expect(lifecycleDialog).toHaveCount(0);
    await expect(editor(pageA).getByText("Чернетка v4", { exact: true })).toBeVisible();

    const finalDraft = await readDraft(operatorA.request, equipment.id);
    expect(finalDraft.version).toBe(4);
    expect(finalDraft.placements).toHaveLength(2);
    expect(finalDraft.image?.original_filename).toBe("showcase-acceptance.png");

    // Re-enter immediately: a pre-save structural cache previously hid both
    // persisted markers after photo publication until a full page reload.
    const writesBeforePublicationCheck = configurationWrites;
    for (const width of [390, 1280]) {
      await pageA.setViewportSize({ width, height: 900 });
      await enterEditMode(pageA);
      await expect(
        editor(pageA).getByRole("button", { name: "Редагувати датчик T-03", exact: true }),
      ).toBeVisible();
      await expect(
        editor(pageA).getByRole("button", { name: "Редагувати датчик 471", exact: true }),
      ).toBeVisible();
      await expect(sensorMarker(pageA, "T-03")).toBeVisible();
      await expect(sensorMarker(pageA, "471")).toBeVisible();
      await editor(pageA).getByRole("button", { name: "Скасувати редагування" }).click();
      await expect(sensorMarker(pageA, "T-03")).toBeVisible();
      await expect(sensorMarker(pageA, "471")).toBeVisible();
    }
    expect(configurationWrites).toBe(writesBeforePublicationCheck);
    expect(await readBindings(operatorA.request, equipment.id)).toEqual(bindingsAfterSave);
    expect(await readDraft(operatorA.request, equipment.id)).toMatchObject({
      version: finalDraft.version,
      placements: finalDraft.placements,
      image: { id: finalDraft.image!.id },
    });

    const historyResponse = await operatorA.request.get(
      `${apiBaseUrl}/api/v1/equipment/${equipment.id}/layout/history`,
    );
    expect(historyResponse.status()).toBe(200);
    const history = (await historyResponse.json()) as HistoryPayload;
    expect(history.items).toHaveLength(1);
    expect(history.items[0]).toMatchObject({
      revision: 1,
      source_draft_version: 3,
    });
    expect(history.items[0]?.placements).toHaveLength(2);

    await pageA.screenshot({
      path: path.join(evidenceDirectory, "camera-scoped-atomic-layout.png"),
      fullPage: true,
    });
    await pageB.screenshot({
      path: path.join(evidenceDirectory, "camera-scoped-stale-writer-reloaded.png"),
      fullPage: true,
    });
    writeFileSync(
      path.join(evidenceDirectory, "browser-acceptance-summary.json"),
      `${JSON.stringify(
        {
          equipmentId: equipment.id,
          climateChamberId: chamber.id,
          climateChamberCode: chamber.code,
          transportNodeId: chamber.node_id,
          busKey: chamber.bus_key,
          configuredChannels: bindingsAfterSave.items.map((item) => item.channel_id).sort(),
          sensorConfigurationWrites: configurationWrites,
          staleWriterStatus: staleSave.status(),
          finalDraftVersion: finalDraft.version,
          finalPlacementCount: finalDraft.placements.length,
          publishedRevision: history.items[0]?.revision,
          publishedSourceDraftVersion: history.items[0]?.source_draft_version,
          imageUploadWrites,
          postPublicationMarkersPreserved: true,
          postPublicationReentryViewports: [390, 1280],
          postPublicationConfigurationWrites: configurationWrites - writesBeforePublicationCheck,
          oversizedImageRejectedBeforeUpload: true,
        },
        null,
        2,
      )}\n`,
    );
  } finally {
    await Promise.allSettled([operatorB.close(), operatorA.close()]);
  }
});

test("places five sensors through the bounded quick-placement interaction budget", async ({ page }) => {
  mkdirSync(evidenceDirectory, { recursive: true });
  const chamber = await resolveClimateChamber(page.request);
  const equipment = await createEquipmentViaApi(page.request, chamber, {
    code: "ACCEPTANCE-QUICK-PLACEMENT-965",
    name: "Вітрина quick placement 965",
    serialNumber: "NX-QUICK-PLACEMENT-0965",
    totalSensors: 6,
  });
  const sequence = [
    { channelId: "102-01", label: "477", x: 0.18, y: 0.22 },
    { channelId: "102-02", label: "478", x: 0.34, y: 0.36 },
    { channelId: "102-03", label: "479", x: 0.5, y: 0.5 },
    { channelId: "102-04", label: "480", x: 0.66, y: 0.64 },
    { channelId: "102-05", label: "481", x: 0.82, y: 0.78 },
  ] as const;
  let configurationWrites = 0;
  page.on("request", (pending) => {
    if (
      pending.method() === "PUT" &&
      new URL(pending.url()).pathname === sensorConfigurationPath(equipment.id)
    ) {
      configurationWrites += 1;
    }
  });
  await openProductionEquipment(page, equipment, 1);
  await enterEditMode(page);
  const picker = await openQuickSensorPicker(page);
  await expect(picker.getByRole("searchbox", { name: "Пошук датчика" })).toBeFocused();
  await expectNoDocumentOverflow(page, 360);
  await expectNoDocumentOverflow(page, 1440);
  await expectNoDocumentOverflow(page, 1920);

  let primaryPointerActions = 1;
  const pointerActionsPerSensor: number[] = [];
  for (const [index, item] of sequence.entries()) {
    const before = primaryPointerActions;
    await chooseQuickSensor(picker, item.channelId);
    primaryPointerActions += 1;
    await expect(
      editor(page).getByText(new RegExp(`${item.channelId}: натисніть потрібну точку на фото`)),
    ).toBeVisible();
    await placePendingSensor(page, item.x, item.y);
    primaryPointerActions += 1;
    pointerActionsPerSensor.push(primaryPointerActions - before + (index === 0 ? 1 : 0));
    await expect(sensorMarker(page, item.label)).toBeVisible();
    await expect(editor(page).getByText("Додаткові параметри")).toHaveCount(0);
  }

  expect(pointerActionsPerSensor).toEqual([3, 2, 2, 2, 2]);
  expect(primaryPointerActions).toBe(11);
  expect(configurationWrites).toBe(0);
  const beforeSaveBindings = await readBindings(page.request, equipment.id);
  const beforeSaveDraft = await readDraft(page.request, equipment.id);
  expect(beforeSaveBindings.items).toEqual([]);
  expect(beforeSaveDraft.placements).toEqual([]);

  const saveResponsePromise = page.waitForResponse(
    (response) =>
      response.request().method() === "PUT" &&
      new URL(response.url()).pathname === sensorConfigurationPath(equipment.id),
  );
  await editor(page).getByRole("button", { name: "Зберегти всі зміни" }).click();
  const saveResponse = await saveResponsePromise;
  expect(saveResponse.status()).toBe(200);
  expect(configurationWrites).toBe(1);

  const bindings = await readBindings(page.request, equipment.id);
  const draft = await readDraft(page.request, equipment.id);
  expect(bindings.items).toHaveLength(5);
  expect(bindings.items.map((item) => item.channel_id).sort()).toEqual(
    sequence.map((item) => item.channelId).sort(),
  );
  expect(bindings.items.map((item) => item.label).sort()).toEqual(sequence.map((item) => item.label).sort());
  expect(draft.placements).toHaveLength(5);

  await page.screenshot({
    path: path.join(evidenceDirectory, "issue-965-five-sensor-quick-placement.png"),
    fullPage: true,
  });
  writeFileSync(
    path.join(evidenceDirectory, "issue-965-quick-placement-summary.json"),
    `${JSON.stringify(
      {
        equipmentId: equipment.id,
        climateChamberCode: chamber.code,
        firstSensorPrimaryPointerActions: pointerActionsPerSensor[0],
        nextSensorPrimaryPointerActions: pointerActionsPerSensor.slice(1),
        totalPrimaryPointerActionsForFiveSensors: primaryPointerActions,
        searchTypingExcludedFromPointerBudget: true,
        configuredChannels: bindings.items.map((item) => item.channel_id).sort(),
        persistedLabels: bindings.items.map((item) => item.label).sort(),
        sensorConfigurationWrites: configurationWrites,
        viewportWidthsVerified: [360, 1440, 1920],
      },
      null,
      2,
    )}\n`,
  );
});

test("configures a refrigeration circuit through canonical operator authority", async ({ page }) => {
  mkdirSync(evidenceDirectory, { recursive: true });
  const chamber = await resolveClimateChamber(page.request);
  const equipment = await createEquipmentViaApi(page.request, chamber, {
    code: "ACCEPTANCE-RFX10-CIRCUIT-01",
    name: "Вітрина RFX-10 circuit acceptance",
    serialNumber: "NX-RFX10-CIRCUIT-0001",
    totalSensors: 4,
  });

  const policyResponse = await page.request.post(`${apiBaseUrl}/api/v1/refrigeration/calculation-policies`, {
    headers: { "X-Audit-Reason": "RFX-10 browser acceptance policy fixture" },
    data: {
      schema_version: "refrigeration-calculation-policy/v1",
      version: "rfx10-browser-v1",
      maximum_age_ms: 60_000,
      maximum_future_clock_skew_ms: 5_000,
      maximum_cross_input_skew_ms: 60_000,
      calibration_vocabulary_version: "calibration-state/v1",
      accepted_calibration_states: ["valid"],
      require_calibration_at_observation: false,
      calibration_required_roles: [],
    },
  });
  expect(policyResponse.status()).toBe(201);

  const instrumentResponse = await page.request.post(`${apiBaseUrl}/api/v1/instrumentation/instruments`, {
    headers: { "X-Audit-Reason": "RFX-10 browser acceptance instrument fixture" },
    data: {
      inventory_key: "RFX10-PT-1",
      display_name: "RFX10 pressure transmitter",
      instrument_kind: "pressure_transmitter",
      pressure_reference: "gauge",
      lifecycle_state: "active",
      metadata: {},
    },
  });
  expect(instrumentResponse.status()).toBe(201);
  const instrument = (await instrumentResponse.json()) as { id: string };

  const acceptanceResponse = await page.request.post(
    `${apiBaseUrl}/api/v1/instrumentation/instruments/${instrument.id}/acceptance-history`,
    {
      headers: { "X-Audit-Reason": "RFX-10 browser acceptance authority fixture" },
      data: {
        accepted_for_calculation: true,
        effective_from: "2026-09-18T08:00:00Z",
        state_label: "browser-accepted",
      },
    },
  );
  expect(acceptanceResponse.status()).toBe(201);

  const signalResponse = await page.request.post(
    `${apiBaseUrl}/api/v1/instrumentation/instruments/${instrument.id}/signals`,
    {
      headers: { "X-Audit-Reason": "RFX-10 browser acceptance signal fixture" },
      data: {
        business_key: "rfx10.suction-pressure",
        display_name: "RFX10 suction pressure",
        physical_quantity: "pressure",
        engineering_unit: "bar",
        lifecycle_state: "active",
        metadata: {},
      },
    },
  );
  expect(signalResponse.status()).toBe(201);
  const signal = (await signalResponse.json()) as { id: string };

  await page.goto(absoluteRoute(`/refrigeration/${equipment.id}`), {
    waitUntil: "networkidle",
  });
  await expect(page.getByRole("heading", { name: equipment.name })).toBeVisible();
  await page.getByRole("button", { name: "Контур", exact: true }).click();

  const workspace = page.getByTestId("refrigeration-circuit-configuration");
  await expect(workspace).toBeVisible();
  await expect(workspace.getByText("Для цього обладнання контурів ще немає.")).toBeVisible();

  const createPanel = workspace.getByText("Новий контур", { exact: true }).locator("..");
  await createPanel.getByLabel("Business key").fill("main");
  await createPanel.getByLabel("Назва").fill("Основний контур");
  await createPanel.getByLabel("Початковий стан").selectOption("active");
  await createPanel.getByLabel("Діє з").fill("2026-09-18T10:00");
  await createPanel.getByRole("button", { name: "Створити контур" }).click();

  await expect(workspace.getByText("Основний контур", { exact: true }).first()).toBeVisible();
  await expect(workspace.getByText(/r1 · Активний/)).toBeVisible();

  const configurationSection = workspace
    .locator("section")
    .filter({ hasText: "Refrigerant + calculation policy" });
  await configurationSection.getByLabel("Холодоагент").fill("R290");
  await configurationSection.getByLabel("Calculation policy").selectOption("rfx10-browser-v1");
  await configurationSection.getByLabel("Діє з").fill("2026-09-18T10:05");
  await expect(configurationSection.getByLabel("Property provider")).toHaveValue("coolprop-heos/8.0.0");
  await configurationSection.getByRole("button", { name: "Додати версію конфігурації" }).click();
  await expect(configurationSection.getByText(/r1 · R290 · rfx10-browser-v1/)).toBeVisible();
  await expect(configurationSection).toContainText("Max age: 60 s");

  const bindingsSection = workspace.locator("section").filter({ hasText: "Semantic Signal → role bindings" });
  await bindingsSection.getByLabel("Час набуття чинності наступної зміни прив’язки").fill("2026-09-18T10:10");
  const suctionCard = bindingsSection.locator("article").filter({ hasText: "Тиск кипіння / всмоктування" });
  await suctionCard.getByRole("button", { name: "Обрати сигнал" }).click();
  await expect(suctionCard.getByRole("combobox")).toContainText(
    "RFX10 pressure transmitter · RFX10 suction pressure · bar",
  );
  await suctionCard.getByRole("button", { name: "Прив’язати" }).click();
  await expect(suctionCard.getByText(signal.id, { exact: true })).toBeVisible();
  await expect(suctionCard).toContainText("pressure · bar · gauge");

  const lifecycleSection = workspace.locator("section").filter({ hasText: /^Стан контуру/ });
  await lifecycleSection.getByLabel("Новий стан").selectOption("inactive");
  await lifecycleSection.getByLabel("Діє з").fill("2026-09-18T10:15");
  await lifecycleSection.getByRole("button", { name: "Додати стан" }).click();
  await expect(lifecycleSection.getByText(/r2 · Неактивний/)).toBeVisible();

  await bindingsSection.getByLabel("Час набуття чинності наступної зміни прив’язки").fill("2026-09-18T10:20");
  await suctionCard.getByRole("button", { name: "Завершити прив’язку" }).click();
  await expect(suctionCard.getByText("Прив’язку не задано.")).toBeVisible();

  const circuitsResponse = await page.request.get(`${apiBaseUrl}/api/v1/refrigeration/circuits`);
  expect(circuitsResponse.status()).toBe(200);
  const circuitsPayload = (await circuitsResponse.json()) as {
    items: Array<{ id: string; equipment_id: string; business_key: string }>;
  };
  const persistedCircuit = circuitsPayload.items.find(
    (item) => item.equipment_id === equipment.id && item.business_key === "main",
  );
  expect(persistedCircuit).toBeDefined();
  if (!persistedCircuit) throw new Error("RFX-10 circuit was not persisted");

  const configurationHistoryResponse = await page.request.get(
    `${apiBaseUrl}/api/v1/refrigeration/circuits/${persistedCircuit.id}/configuration-history`,
  );
  expect(configurationHistoryResponse.status()).toBe(200);
  const configurationHistory = (await configurationHistoryResponse.json()) as {
    items: Array<{
      refrigerant_code: string;
      calculation_policy_version: string;
      property_provider_profile: string | null;
      revision: number;
    }>;
  };
  expect(configurationHistory.items).toEqual([
    expect.objectContaining({
      refrigerant_code: "R290",
      calculation_policy_version: "rfx10-browser-v1",
      property_provider_profile: "coolprop-heos/8.0.0",
      revision: 1,
    }),
  ]);

  const lifecycleHistoryResponse = await page.request.get(
    `${apiBaseUrl}/api/v1/refrigeration/circuits/${persistedCircuit.id}/lifecycle-history`,
  );
  expect(lifecycleHistoryResponse.status()).toBe(200);
  const lifecycleHistory = (await lifecycleHistoryResponse.json()) as {
    items: Array<{ state: string; revision: number; valid_to: string | null }>;
  };
  expect(lifecycleHistory.items.map((item) => [item.revision, item.state])).toEqual([
    [1, "active"],
    [2, "inactive"],
  ]);

  const bindingHistoryResponse = await page.request.get(
    `${apiBaseUrl}/api/v1/refrigeration/circuits/${persistedCircuit.id}/bindings?include_history=true`,
  );
  expect(bindingHistoryResponse.status()).toBe(200);
  const bindingHistory = (await bindingHistoryResponse.json()) as {
    items: Array<{
      role: string;
      signal_id: string;
      valid_to: string | null;
      ended_by: string | null;
    }>;
  };
  expect(bindingHistory.items).toEqual([
    expect.objectContaining({
      role: "suction_pressure",
      signal_id: signal.id,
      valid_to: "2026-09-18T10:20:00Z",
      ended_by: "development-system",
    }),
  ]);

  await page.screenshot({
    path: path.join(evidenceDirectory, "issue-1077-circuit-configuration-workspace.png"),
    fullPage: true,
  });
  writeFileSync(
    path.join(evidenceDirectory, "issue-1077-circuit-configuration-summary.json"),
    `${JSON.stringify(
      {
        equipmentId: equipment.id,
        circuitId: persistedCircuit.id,
        policyVersion: "rfx10-browser-v1",
        refrigerantCode: "R290",
        propertyProviderProfile: "coolprop-heos/8.0.0",
        lifecycleRevisions: lifecycleHistory.items.length,
        bindingRole: "suction_pressure",
        bindingSignalId: signal.id,
        bindingEnded: bindingHistory.items[0]?.valid_to !== null,
        hardwareWrites: false,
        modbusWrites: false,
      },
      null,
      2,
    )}\n`,
  );
});

test("authors an accepted Instrument and Signal before binding it through RFX-10", async ({ page }) => {
  mkdirSync(evidenceDirectory, { recursive: true });
  const chamber = await resolveClimateChamber(page.request);
  const equipment = await createEquipmentViaApi(page.request, chamber, {
    code: "ACCEPTANCE-RFX11-REGISTRY-01",
    name: "Вітрина RFX-11 registry acceptance",
    serialNumber: "NX-RFX11-REGISTRY-0001",
    totalSensors: 4,
  });

  const otherInstrumentResponse = await page.request.post(
    `${apiBaseUrl}/api/v1/instrumentation/instruments`,
    {
      headers: { "X-Audit-Reason": "UX-30 organization-wide collision fixture" },
      data: {
        inventory_key: "UX30-OTHER-PT",
        display_name: "UX30 other pressure transmitter",
        instrument_kind: "pressure_transmitter",
        pressure_reference: "gauge",
        lifecycle_state: "active",
        metadata: {},
      },
    },
  );
  expect(otherInstrumentResponse.status()).toBe(201);
  const otherInstrument = (await otherInstrumentResponse.json()) as { id: string };
  const otherSignalResponse = await page.request.post(
    `${apiBaseUrl}/api/v1/instrumentation/instruments/${otherInstrument.id}/signals`,
    {
      headers: { "X-Audit-Reason": "UX-30 organization-wide collision fixture" },
      data: {
        business_key: "pressure",
        display_name: "UX30 existing pressure",
        physical_quantity: "pressure",
        engineering_unit: "bar",
        lifecycle_state: "active",
        metadata: {},
      },
    },
  );
  expect(otherSignalResponse.status()).toBe(201);

  await page.goto(absoluteRoute("/settings/instrumentation"), {
    waitUntil: "domcontentloaded",
  });
  const registry = page.getByTestId("instrumentation-registry-workspace");
  await expect(registry).toBeVisible();
  await expect(registry.getByRole("heading", { name: "Метрологічний реєстр сигналів" })).toBeVisible();

  await registry.getByRole("button", { name: "Новий прилад" }).click();
  await registry.getByLabel("Новий: інвентарний номер приладу").fill("RFX11-PT-1");
  await registry.getByLabel("Новий: назва приладу").fill("RFX11 pressure transmitter");
  await registry.getByLabel("Новий: тип приладу").fill("pressure_transmitter");
  await registry.getByLabel("Новий: відлік тиску приладу").selectOption("gauge");
  await registry.getByRole("button", { name: "Створити", exact: true }).click();

  await expect(registry.getByText(/Придатність для розрахунків ще не визначено/)).toBeVisible();
  await expect(registry.getByRole("heading", { name: "RFX11 pressure transmitter" }).first()).toBeVisible();

  const signalForm = registry.getByText("Новий сигнал", { exact: true }).locator("..");
  let signalWrites = 0;
  page.on("request", (request) => {
    if (
      request.method() === "POST" &&
      /\/api\/v1\/instrumentation\/instruments\/[^/]+\/signals$/.test(new URL(request.url()).pathname)
    ) {
      signalWrites += 1;
    }
  });
  for (const width of [390, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await signalForm.getByLabel("Новий: назва сигналу").fill("RFX11 suction pressure");
    const quantity = signalForm.getByLabel("Новий сигнал: фізична величина");
    await quantity.selectOption("");
    await quantity.focus();
    await page.keyboard.press("ArrowDown");
    await expect(quantity).toHaveValue("temperature");
    await expect(signalForm.getByLabel("Новий сигнал: одиниця вимірювання")).toHaveValue("degC");
    await expect(signalForm.getByLabel("Новий: ключ сигналу")).toHaveValue("temperature");
    await page.keyboard.press("ArrowDown");
    await expect(quantity).toHaveValue("pressure");
    await expect(signalForm.getByLabel("Новий: ключ сигналу")).toHaveValue("pressure.2");
    await expect(signalForm.getByLabel("Новий сигнал: одиниця вимірювання")).toHaveValue("");
    await expect(signalForm.getByRole("button", { name: "Створити сигнал" })).toBeDisabled();
    await signalForm.getByLabel("Новий сигнал: одиниця вимірювання").selectOption("bar");
    await expect(signalForm.getByRole("button", { name: "Створити сигнал" })).toBeEnabled();
    await expect
      .poll(() =>
        page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth),
      )
      .toBe(true);
    expect(signalWrites).toBe(0);
  }
  await signalForm.getByRole("button", { name: "Створити сигнал" }).click();
  await expect(registry.getByText("RFX11 suction pressure", { exact: true }).first()).toBeVisible();
  expect(signalWrites).toBe(1);

  const acceptanceSection = registry.locator("section").filter({ hasText: /^Придатність для розрахунків/ });
  await acceptanceSection.getByLabel("Придатність для розрахунків").selectOption("accepted");
  await acceptanceSection.getByLabel("Позначка стану").fill("rfx11-browser-accepted");
  await acceptanceSection.getByLabel("Діє з").fill("2026-09-18T10:00");
  await acceptanceSection.getByRole("button", { name: "Додати запис придатності" }).click();
  await expect(registry.getByText(/Прилад визнано придатним для розрахунків/)).toBeVisible();
  await expect(acceptanceSection.getByText(/Запис 1 · придатний/)).toBeVisible();

  const instrumentsResponse = await page.request.get(`${apiBaseUrl}/api/v1/instrumentation/instruments`);
  expect(instrumentsResponse.status()).toBe(200);
  const instruments = (await instrumentsResponse.json()) as {
    items: Array<{ id: string; inventory_key: string }>;
  };
  const persistedInstrument = instruments.items.find((item) => item.inventory_key === "RFX11-PT-1");
  expect(persistedInstrument).toBeDefined();
  if (!persistedInstrument) throw new Error("RFX-11 Instrument was not persisted");

  const signalsResponse = await page.request.get(
    `${apiBaseUrl}/api/v1/instrumentation/instruments/${persistedInstrument.id}/signals`,
  );
  expect(signalsResponse.status()).toBe(200);
  const signals = (await signalsResponse.json()) as {
    items: Array<{ id: string; business_key: string; physical_quantity: string; engineering_unit: string }>;
  };
  const persistedSignal = signals.items.find((item) => item.business_key === "pressure.2");
  expect(persistedSignal).toBeDefined();
  if (!persistedSignal) throw new Error("RFX-11 Signal was not persisted");
  expect(persistedSignal.physical_quantity).toBe("pressure");
  expect(persistedSignal.engineering_unit).toBe("bar");

  await page.goto(absoluteRoute(`/refrigeration/${equipment.id}`), {
    waitUntil: "domcontentloaded",
  });
  await expect(page.getByRole("heading", { name: equipment.name })).toBeVisible();
  await page.getByRole("button", { name: "Контур", exact: true }).click();

  const circuitWorkspace = page.getByTestId("refrigeration-circuit-configuration");
  await expect(circuitWorkspace.getByText("Для цього обладнання контурів ще немає.")).toBeVisible();
  const createPanel = circuitWorkspace.getByText("Новий контур", { exact: true }).locator("..");
  await createPanel.getByLabel("Business key").fill("rfx11-main");
  await createPanel.getByLabel("Назва").fill("RFX-11 основний контур");
  await createPanel.getByLabel("Початковий стан").selectOption("active");
  await createPanel.getByLabel("Діє з").fill("2026-09-18T10:05");
  await createPanel.getByRole("button", { name: "Створити контур" }).click();
  await expect(circuitWorkspace.getByText("RFX-11 основний контур", { exact: true }).first()).toBeVisible();

  const bindingsSection = circuitWorkspace
    .locator("section")
    .filter({ hasText: "Semantic Signal → role bindings" });
  await bindingsSection.getByLabel("Час набуття чинності наступної зміни прив’язки").fill("2026-09-18T10:10");
  const suctionCard = bindingsSection.locator("article").filter({ hasText: "Тиск кипіння / всмоктування" });
  await suctionCard.getByRole("button", { name: "Обрати сигнал" }).click();
  await expect(suctionCard.getByRole("combobox")).toContainText(
    "RFX11 pressure transmitter · RFX11 suction pressure · bar",
  );
  await suctionCard.getByRole("combobox").selectOption(persistedSignal.id);
  await suctionCard.getByRole("button", { name: "Прив’язати" }).click();
  await expect(suctionCard.getByText(persistedSignal.id, { exact: true })).toBeVisible();

  const acceptanceResponse = await page.request.get(
    `${apiBaseUrl}/api/v1/instrumentation/instruments/${persistedInstrument.id}/acceptance-history`,
  );
  expect(acceptanceResponse.status()).toBe(200);
  const acceptance = (await acceptanceResponse.json()) as {
    items: Array<{ accepted_for_calculation: boolean; state_label: string | null; revision: number }>;
  };
  expect(acceptance.items).toEqual([
    expect.objectContaining({
      accepted_for_calculation: true,
      state_label: "rfx11-browser-accepted",
      revision: 1,
    }),
  ]);

  const circuitsResponse = await page.request.get(`${apiBaseUrl}/api/v1/refrigeration/circuits`);
  expect(circuitsResponse.status()).toBe(200);
  const circuits = (await circuitsResponse.json()) as {
    items: Array<{ id: string; equipment_id: string; business_key: string }>;
  };
  const circuit = circuits.items.find(
    (item) => item.equipment_id === equipment.id && item.business_key === "rfx11-main",
  );
  expect(circuit).toBeDefined();
  if (!circuit) throw new Error("RFX-11 circuit fixture was not persisted");

  const bindingsResponse = await page.request.get(
    `${apiBaseUrl}/api/v1/refrigeration/circuits/${circuit.id}/bindings?include_history=true`,
  );
  expect(bindingsResponse.status()).toBe(200);
  const bindings = (await bindingsResponse.json()) as {
    items: Array<{ role: string; signal_id: string; valid_to: string | null }>;
  };
  expect(bindings.items).toEqual([
    expect.objectContaining({
      role: "suction_pressure",
      signal_id: persistedSignal.id,
      valid_to: null,
    }),
  ]);

  await page.screenshot({
    path: path.join(evidenceDirectory, "issue-1082-instrumentation-registry-workspace.png"),
    fullPage: true,
  });
  writeFileSync(
    path.join(evidenceDirectory, "issue-1082-instrumentation-registry-summary.json"),
    `${JSON.stringify(
      {
        equipmentId: equipment.id,
        instrumentId: persistedInstrument.id,
        signalId: persistedSignal.id,
        acceptedForCalculation: acceptance.items[0]?.accepted_for_calculation === true,
        bindingRole: "suction_pressure",
        bindingSignalId: bindings.items[0]?.signal_id ?? null,
        productionDeployment: false,
        hardwareWrites: false,
        modbusWrites: false,
      },
      null,
      2,
    )}\\n`,
  );
});

// #1967: the pilot flow uses its own KK2 probes, never touched by the tests above
const pilotChannels = { upper: "101-04", lower: "101-05" } as const;

/** Publishes one measurement through the fixture's MQTT broker, as a real device would. */
const PILOT_METER = "SDM120M:commissioning-e2e0000000000001:1";

/** #2004: an energy meter reading on edge-01, as a commissioned SDM120M publishes it. */
function publishMeterMeasurement(metric: string, value: number, unit: string): void {
  const composeDirectory = path.join(process.cwd(), "infrastructure", "compose");
  execFileSync(
    "docker",
    [
      "compose",
      "--project-name",
      process.env.COMPOSE_PROJECT_NAME ?? "",
      "--file",
      path.join(composeDirectory, "compose.central.yaml"),
      "--file",
      path.join(composeDirectory, "compose.browser-acceptance.yaml"),
      "exec",
      "-T",
      "mqtt",
      "mosquitto_pub",
      "-h",
      "127.0.0.1",
      "-t",
      process.env.MQTT_TOPIC ?? "nexolab/telemetry",
      "-m",
      JSON.stringify({
        event_id: randomUUID(),
        node_id: "edge-01",
        captured_at: new Date().toISOString(),
        metric,
        value,
        unit,
        quality: "valid",
        source: "pilot-browser-acceptance",
        equipment_id: PILOT_METER,
        channel_id: `commissioning-e2e0000000000001:1-${metric.replaceAll(".", "-")}`,
        alarm: null,
        raw_value: null,
        raw_status: null,
        stale_after_seconds: 60,
      }),
    ],
    { stdio: "pipe" },
  );
}

function publishPilotMeasurement(
  channelId: string,
  value: number,
  quality: "valid" | "sensor_error" = "valid",
  /** #2239: the controller's own «above/below limit» flag, as a device reports it. */
  alarm: "high" | "low" | null = null,
): void {
  const composeDirectory = path.join(process.cwd(), "infrastructure", "compose");
  execFileSync(
    "docker",
    [
      "compose",
      "--project-name",
      process.env.COMPOSE_PROJECT_NAME ?? "",
      "--file",
      path.join(composeDirectory, "compose.central.yaml"),
      "--file",
      path.join(composeDirectory, "compose.browser-acceptance.yaml"),
      "exec",
      "-T",
      "mqtt",
      "mosquitto_pub",
      "-h",
      "127.0.0.1",
      "-t",
      process.env.MQTT_TOPIC ?? "nexolab/telemetry",
      "-m",
      JSON.stringify({
        event_id: randomUUID(),
        node_id: "edge-01",
        captured_at: new Date().toISOString(),
        metric: "temperature.probe",
        value: quality === "valid" ? value : null,
        unit: "degC",
        quality,
        source: "pilot-browser-acceptance",
        equipment_id: "KK2-PROBES",
        channel_id: channelId,
        alarm: quality === "valid" ? alarm : null,
        raw_value: Math.round(value * 10),
        raw_status: 0,
      }),
    ],
    { stdio: "pipe" },
  );
}

test("pilot: create a cabinet by name, add and rename sensors, see readings, charts and export (#1967)", async ({
  page,
  request,
}) => {
  // one scenario of nine steps on a shared stack: it ran about 160 s under the file's 180 s limit, and every
  // acceptance check added to it since needs its own room. The limit is this test's own; the others keep theirs.
  test.setTimeout(360_000);
  mkdirSync(evidenceDirectory, { recursive: true });
  const chamber = await resolveClimateChamber(request);
  const name = `Пілотна вітрина ${Date.now()}`;

  // 1. Create: only the name is required; KK2 is an optional location, not a coupling
  await page.goto(absoluteRoute("/refrigeration"), { waitUntil: "networkidle" });
  await page.getByRole("button", { name: "Додати вітрину" }).click();
  await page.getByLabel(/^Назва/).fill(name);
  const location = page.getByLabel(/^Місце розташування/);
  await expect(location).toHaveValue("");
  const locationValue = await location
    .locator("option", { hasText: chamber.code })
    .first()
    .getAttribute("value");
  expect(locationValue).toBeTruthy();
  await location.selectOption(locationValue!);
  await page.getByRole("button", { name: "Створити", exact: true }).click();
  await expect(page.getByRole("status")).toContainText(`${name} додано до каталогу.`);
  const href = await page.getByRole("link", { name: `Відкрити ${name}` }).getAttribute("href");
  const equipmentId = href!.split("/").at(-1)!;

  // 2. Add two connected sensors from Огляд, without the layout editor
  await page.goto(absoluteRoute(`/refrigeration/${equipmentId}`), { waitUntil: "domcontentloaded" });
  const panel = page.getByRole("region", { name: "Датчики вітрини" });
  await expect(panel.getByText("До вітрини ще не додано датчиків.", { exact: false })).toBeVisible();
  await panel.getByRole("button", { name: "Додати датчики" }).click();
  for (const channelId of [pilotChannels.upper, pilotChannels.lower]) {
    await panel.getByRole("checkbox", { name: new RegExp(channelId) }).check();
  }
  await panel.getByRole("button", { name: "Додати вибрані (2)" }).click();
  await expect(panel.getByRole("status")).toContainText("Додано датчиків: 2.");
  let bindings = await readBindings(request, equipmentId);
  expect(bindings.items.map((item) => item.channel_id).sort()).toEqual([
    pilotChannels.upper,
    pilotChannels.lower,
  ]);

  // 3. Rename: the label changes, the channel (and its measurement history) stays
  const original = bindings.items.find((item) => item.channel_id === pilotChannels.upper)!;
  // acceptance A4 (#2150): one measurement taken in this cabinet under the old name; it must stay with the sensor
  const beforeRename = 4.4;
  publishPilotMeasurement(pilotChannels.upper, beforeRename);
  await expect(panel.getByText(`${beforeRename}°C`)).toBeVisible({ timeout: 30_000 });
  await panel.getByRole("button", { name: `Перейменувати ${original.label}` }).click();
  await panel.getByRole("textbox", { name: `Нова назва датчика ${original.label}` }).fill("Верхня полиця");
  await panel.getByRole("button", { name: "Зберегти", exact: true }).click();
  await expect(panel.getByRole("status")).toContainText("Історія вимірювань збережена.");
  await expect(panel.getByText("Верхня полиця", { exact: true })).toBeVisible();
  bindings = await readBindings(request, equipmentId);
  const renamed = bindings.items.find((item) => item.label === "Верхня полиця");
  expect(renamed?.channel_id).toBe(pilotChannels.upper);
  const history = await request.get(`${apiBaseUrl}/api/v1/telemetry/history`, {
    params: {
      node_id: "edge-01",
      channel_id: pilotChannels.upper,
      from: new Date(Date.now() - 2 * 3600_000).toISOString(),
      to: new Date(Date.now() + 60_000).toISOString(),
    },
  });
  expect(history.status()).toBe(200);
  expect(((await history.json()) as { items: unknown[] }).items.length).toBeGreaterThanOrEqual(4);

  // acceptance A3 (#2162): a negative reading keeps its sign and a measured zero is a number, never «—»
  publishPilotMeasurement(pilotChannels.lower, -2.5);
  await expect(panel.getByText("-2.5°C", { exact: true })).toBeVisible({ timeout: 30_000 });
  publishPilotMeasurement(pilotChannels.lower, 0);
  await expect(panel.getByText("0.0°C", { exact: true })).toBeVisible({ timeout: 30_000 });

  // 4. New measurements after the sensors joined the cabinet: current readings with their state
  for (const [channelId, value] of [
    [pilotChannels.upper, 5.1],
    [pilotChannels.lower, 6.2],
  ] as const) {
    publishPilotMeasurement(channelId, Math.round((value - 0.2) * 10) / 10);
    publishPilotMeasurement(channelId, value);
  }
  await expect(panel.getByText("Актуально").first()).toBeVisible({ timeout: 30_000 });
  // #2155: with its unit — «5.1» alone also matches a date such as «05.12.26» in the measurement time
  await expect(panel.getByText("5.1°C")).toBeVisible({ timeout: 30_000 });

  // 5. Charts of the cabinet sensors in the shared chart system, and the CSV export
  await page.getByRole("button", { name: "Графіки", exact: true }).click();
  const exportButton = page.getByRole("button", { name: "Експорт CSV" });
  // the live catalog and the cabinet's preselection take a while on a cold CI stack
  await expect(page.getByText("Живий потік підключено")).toBeVisible({ timeout: 60_000 });
  await expect(exportButton).toBeEnabled({ timeout: 60_000 });
  // acceptance A4: after the rename the chart legend of the cabinet shows the operator's name of the sensor
  await expect(page.getByTestId("chart-series-legend-row").filter({ hasText: "Верхня полиця" })).toHaveCount(
    1,
    { timeout: 60_000 },
  );
  // acceptance A4 (#2150): the series of the renamed sensor still starts with the measurement taken before the
  // rename — it is the minimum of the interval statistics, which are computed from the stored measurements
  const renamedStatistics = page.getByTestId("dashboard-statistics-row").filter({ hasText: "Верхня полиця" });
  await expect(renamedStatistics).toHaveCount(1, { timeout: 60_000 });
  await expect(renamedStatistics.locator("td").first()).toContainText(/4[.,]4/, { timeout: 60_000 });
  // acceptance A3 (#2162): the negative reading is the minimum of the other sensor's interval statistics
  const otherStatistics = page
    .getByTestId("dashboard-statistics-row")
    .filter({ hasNotText: "Верхня полиця" });
  await expect(otherStatistics).toHaveCount(1, { timeout: 60_000 });
  await expect(otherStatistics.locator("td").first()).toContainText(/[-−]2[.,]5/, { timeout: 60_000 });
  const downloadPromise = page.waitForEvent("download");
  await exportButton.click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(/\.csv$/);
  const csvPath = path.join(evidenceDirectory, "issue-1967-cabinet-export.csv");
  await download.saveAs(csvPath);
  const csv = readFileSync(csvPath, "utf8");
  expect(csv).toContain("Час (UTC);Датчик;Канал;Показник;Значення;Одиниця;Якість");
  // rows measured after the binding, for both sensors, under the operator's name for the renamed one
  expect(csv).toMatch(new RegExp(`;Верхня полиця;${pilotChannels.upper};temperature\\.probe;5,1;degC;valid`));
  expect(csv).toMatch(new RegExp(`;${pilotChannels.lower};temperature\\.probe;6,2;degC;valid`));
  // acceptance A4 (#2150): the row measured before the rename is in the file under the new name, not the old one
  expect(csv).toMatch(new RegExp(`;Верхня полиця;${pilotChannels.upper};temperature\\.probe;4,4;degC;valid`));
  expect(csv).not.toContain(`;${original.label};${pilotChannels.upper};`);
  // acceptance A3 (#2162): the negative reading and the measured zero are numbers in the file
  expect(csv).toMatch(new RegExp(`;${pilotChannels.lower};temperature\\.probe;-2,5;degC;valid`));
  expect(csv).toMatch(new RegExp(`;${pilotChannels.lower};temperature\\.probe;0;degC;valid`));

  // charts redraw after a resize (ResizeObserver), so the layout is checked once it has settled, as on Live
  for (const width of [360, 1440]) {
    await page.setViewportSize({ width, height: width === 360 ? 800 : 1000 });
    // diagnostics: the outermost elements that reach past the right edge (printed only when there are any)
    const offenders = await page.evaluate(() => {
      const limit = window.innerWidth + 1;
      return [...document.querySelectorAll<HTMLElement>("body *")]
        .filter((element) => element.getBoundingClientRect().right > limit)
        .filter(
          (element) =>
            !(element.parentElement && element.parentElement.getBoundingClientRect().right > limit),
        )
        .slice(0, 8)
        .map((element) => ({
          tag: element.tagName,
          testId: element.dataset.testid ?? null,
          className: String(element.className).slice(0, 120),
          right: Math.round(element.getBoundingClientRect().right),
          text: (element.textContent ?? "").trim().slice(0, 60),
        }));
    });
    if (offenders.length) console.log(`overflow at ${width}px:`, JSON.stringify(offenders));
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), {
        timeout: 10_000,
      })
      .toBeLessThanOrEqual(1);
  }

  // 6. #2004: link an energy meter that reports, see its current power, unlink it (history kept)
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.getByRole("button", { name: "Огляд", exact: true }).click();
  const meters = page.getByRole("region", { name: "Електролічильники вітрини" });
  await expect(meters).toBeVisible({ timeout: 30_000 });
  publishMeterMeasurement("electrical.power.active", 118.4, "W");
  publishMeterMeasurement("electrical.energy.active", 56.307, "kWh");
  // the reading must reach the latest projection before the picker can offer the meter
  await expect
    .poll(
      async () => {
        const response = await request.get(
          `${apiBaseUrl}/api/v1/telemetry/latest?node_id=edge-01&equipment_id=${encodeURIComponent(PILOT_METER)}&limit=20`,
        );
        if (!response.ok()) return `HTTP ${response.status()}`;
        const body = (await response.json()) as { items: { metric: string }[] };
        return body.items
          .map((item) => item.metric)
          .sort()
          .join(",");
      },
      { message: "SDM120M reading ingested into the latest projection", timeout: 60_000 },
    )
    .toContain("electrical.power.active");
  await expect
    .poll(
      async () => {
        const candidatesResponse = page
          .waitForResponse((response) => response.url().includes("metric=electrical.power.active"), {
            timeout: 15_000,
          })
          .then(async (response) =>
            console.log(
              "meter candidates:",
              response.status(),
              response.url(),
              (await response.text()).slice(0, 600),
            ),
          )
          .catch(() => console.log("meter candidates: no request observed"));
        await meters.getByRole("button", { name: "Прив’язати лічильник" }).click();
        await candidatesResponse;
        // the list is shown once the candidates are loaded; only then is the absence of an option meaningful
        const close = meters.getByRole("button", { name: "Закрити" });
        await expect(close).toBeVisible({ timeout: 20_000 });
        const option = meters.getByRole("button", { name: "Прив’язати", exact: true });
        const ready = await option.isVisible();
        if (!ready) {
          console.log("meter picker without option:", (await meters.innerText()).replace(/\s+/g, " "));
          await close.click();
        }
        return ready;
      },
      { timeout: 60_000, intervals: [2_000] },
    )
    .toBe(true);
  await meters.getByRole("button", { name: "Прив’язати", exact: true }).click();
  await expect(meters.getByText("SDM120M · адреса 1 (e2e0)").first()).toBeVisible({ timeout: 30_000 });
  publishMeterMeasurement("electrical.power.active", 118.4, "W");
  await expect(meters.getByText("✓ 118 Вт")).toBeVisible({ timeout: 30_000 });
  page.once("dialog", (dialog) => void dialog.accept()); // #2100: unlinking asks for confirmation
  await meters.getByRole("button", { name: /^Відв’язати / }).click();
  await expect(meters.getByText("До вітрини не прив’язано жодного лічильника.")).toBeVisible({
    timeout: 30_000,
  });

  // 7. #2054: a second cabinet — from «Додати датчики →» straight to the picker — takes a sensor from the first
  //    cabinet in one confirmed step; the binding moves, the first cabinet keeps its history
  const second = `Друга вітрина ${Date.now()}`;
  await page.goto(absoluteRoute("/refrigeration"), { waitUntil: "networkidle" });
  await page.getByRole("button", { name: "Додати вітрину" }).click();
  await page.getByLabel(/^Назва/).fill(second);
  await page.getByLabel(/^Місце розташування/).selectOption(locationValue!);
  await page.getByRole("button", { name: "Створити", exact: true }).click();
  await expect(page.getByRole("status")).toContainText(`${second} додано до каталогу.`);
  await page.getByRole("link", { name: "Додати датчики →" }).click();
  await expect(page).toHaveURL(/\/refrigeration\/[0-9a-f-]{36}\?add=sensors$/);
  const secondId = new URL(page.url()).pathname.split("/").at(-1)!;
  const secondPanel = page.getByRole("region", { name: "Датчики вітрини" });
  await expect(secondPanel.getByText("Підключені датчики, які можна додати")).toBeVisible({
    timeout: 30_000,
  });
  await expect(secondPanel.getByText(`Уже використовується на вітрині «${name}».`).first()).toBeVisible();
  const upperRow = secondPanel.getByRole("listitem").filter({ hasText: pilotChannels.upper });
  await upperRow.getByRole("button", { name: "Перенести на цю вітрину" }).click();
  await upperRow.getByRole("button", { name: "Перенести", exact: true }).click();
  await expect(secondPanel.getByRole("status")).toContainText(`Датчик перенесено з вітрини «${name}».`, {
    timeout: 30_000,
  });
  const secondBindings = await readBindings(request, secondId);
  expect(secondBindings.items.map((item) => item.channel_id)).toEqual([pilotChannels.upper]);
  const firstBindings = await readBindings(request, equipmentId);
  expect(firstBindings.items.map((item) => item.channel_id)).toEqual([pilotChannels.lower]);
  const firstHistory = await request.get(`${apiBaseUrl}/api/v1/equipment/${equipmentId}/sensor-bindings`, {
    params: { include_history: "true" },
  });
  expect(firstHistory.status()).toBe(200);
  const closed = (
    (await firstHistory.json()) as { items: Array<{ channel_id: string; unbound_at: string | null }> }
  ).items.filter((item) => item.channel_id === pilotChannels.upper);
  expect(closed.length).toBeGreaterThan(0);
  expect(closed.every((item) => item.unbound_at !== null)).toBe(true);

  // Acceptance A1 starts from «one cabinet with a deviation and one stale channel». Cabinets of the earlier tests
  // hold sensors that never measured; since #2186 the Overview lists those too, so they are removed first.
  await removeOtherCabinets(request, [equipmentId, secondId]);

  // 8. #2113 (UI redesign, pass 1): on the Overview the cabinet's sensor is a row with its reading and time; one
  //    navigation action opens its 24-hour history with the sensor already chosen; «Назад» returns to the Overview.
  //    Bench data; the screenshots are the «after» half of the before/after comparison (PC and phone).
  const firstWindow: Record<string, { viewport: string; sensorRows: number; visiblePlotPx: number }> = {};
  const cabinetChart: Record<string, { viewport: string; visiblePlotPx: number }> = {};
  for (const [device, width, height] of [
    ["pc", 1366, 768],
    ["phone", 390, 844],
  ] as const) {
    await page.setViewportSize({ width, height });
    publishPilotMeasurement(pilotChannels.upper, 5.3);
    await page.goto(absoluteRoute("/"), { waitUntil: "domcontentloaded" });
    const group = page.getByTestId("overview-sensor-group").filter({ hasText: second });
    await expect(group).toBeVisible({ timeout: 60_000 });
    // the moved sensor has a new binding (and label) on the second cabinet, so it is found by its series
    const row = group.locator(
      `[data-testid="overview-sensor-row"][data-series-key*="${pilotChannels.upper}"]`,
    );
    await expect(row).toContainText(/5[,.]3 °C/, { timeout: 30_000 });
    await expect(row).toContainText(/вимір о \d{2}:\d{2}/);
    // «Норма» is never claimed without a rule behind it
    await expect(
      page.getByTestId("overview-live-value-grid").getByText("Норма", { exact: true }),
    ).toHaveCount(0);
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth))
      .toBeLessThanOrEqual(1);
    // first window: how many sensor rows are shown and how much of the plot is visible before scrolling
    const plot = page.getByTestId("overview-history-chart-system").getByTestId("chart-renderer-host").first();
    await expect(plot).toBeAttached({ timeout: 60_000 });
    // #2224: the list and the chart are two modules of the default layout, the list above the chart
    const listModule = page.locator('[data-testid="overview-module"][data-module="sensors"]');
    const chartModule = page.locator('[data-testid="overview-module"][data-module="history"]');
    await expect(listModule.getByTestId("overview-sensor-row").first()).toBeVisible();
    await expect(chartModule.getByTestId("overview-history-chart-system")).toBeAttached();
    expect((await listModule.boundingBox())?.y ?? 0).toBeLessThan((await chartModule.boundingBox())?.y ?? 0);
    const plotBox = await plot.boundingBox();
    firstWindow[device] = {
      viewport: `${width}x${height}`,
      sensorRows: await page.getByTestId("overview-sensor-row").count(),
      visiblePlotPx: plotBox
        ? Math.max(0, Math.round(Math.min(height, plotBox.y + plotBox.height) - plotBox.y))
        : 0,
    };
    await page.screenshot({ path: path.join(evidenceDirectory, `issue-2113-overview-${device}.png`) });
    // brief target: at 1366 × 768 at least 200 px of the plot is visible before scrolling (up to eight rows)
    if (device === "pc" && firstWindow.pc.sensorRows <= 8) {
      expect(firstWindow.pc.visiblePlotPx).toBeGreaterThanOrEqual(200);
    }

    await row.click();
    await expect(page).toHaveURL(new RegExp(`/refrigeration/${secondId}\\?.*tab=graphs`));
    await expect(page.getByRole("button", { name: "24 години", exact: true })).toHaveAttribute(
      "aria-pressed",
      "true",
      { timeout: 60_000 },
    );
    const legendRows = page.getByTestId("chart-series-legend-row");
    await expect(legendRows).toHaveCount(1, { timeout: 60_000 });
    await expect(legendRows.first()).toHaveAttribute(
      "data-series-key",
      new RegExp(`\\|${pilotChannels.upper.length}:${pilotChannels.upper}\\|`),
    );
    // #2119: the curve itself is in the first window of the cabinet's «Графіки» (PC: at least 200 px of plot)
    const cabinetPlot = page.getByTestId("live-primary-chart").getByTestId("chart-renderer-host").first();
    await expect(cabinetPlot).toBeAttached({ timeout: 60_000 });
    const cabinetPlotBox = await cabinetPlot.boundingBox();
    cabinetChart[device] = {
      viewport: `${width}x${height}`,
      visiblePlotPx: cabinetPlotBox
        ? Math.max(
            0,
            Math.round(Math.min(height, cabinetPlotBox.y + cabinetPlotBox.height) - cabinetPlotBox.y),
          )
        : 0,
    };
    if (device === "pc") expect(cabinetChart.pc.visiblePlotPx).toBeGreaterThanOrEqual(200);
    else {
      // #2159: on a phone the periods are one row that scrolls sideways, with the chosen period inside it, and the
      // comparison link shares a row with the export button — so the plot keeps its place in the first window
      const chosenPeriodInsideRow = await page.getByTestId("live-period-row").evaluate((row) => {
        const chosen = row.querySelector('[aria-pressed="true"]');
        if (!chosen) return false;
        const rowBox = row.getBoundingClientRect();
        const chosenBox = chosen.getBoundingClientRect();
        return (
          row.getBoundingClientRect().height < 60 &&
          chosenBox.left >= rowBox.left - 1 &&
          chosenBox.right <= rowBox.right + 1
        );
      });
      expect(chosenPeriodInsideRow).toBe(true);
      expect(cabinetChart.phone.visiblePlotPx).toBeGreaterThanOrEqual(160);
    }
    await page.screenshot({ path: path.join(evidenceDirectory, `issue-2113-sensor-history-${device}.png`) });

    await page.getByRole("link", { name: "Назад до Огляду" }).click();
    await expect(page).toHaveURL(absoluteRoute("/"));
    await expect(page.getByTestId("overview-sensor-group").filter({ hasText: second })).toBeVisible({
      timeout: 60_000,
    });
  }

  // 8b. Acceptance A7: the same path by keyboard on a PC, and by pointer on the two narrowest phones.
  const historyRow = () =>
    page
      .getByTestId("overview-sensor-group")
      .filter({ hasText: second })
      .locator(`[data-testid="overview-sensor-row"][data-series-key*="${pilotChannels.upper}"]`);
  const pageScrollsSideways = () =>
    page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth > 1);
  const period = (name: string) => page.getByRole("button", { name, exact: true });

  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto(absoluteRoute("/"), { waitUntil: "domcontentloaded" });
  // a row holds two links: the cabinet and the sensor's 24-hour history
  const rowLink = historyRow().getByRole("link", { name: /графік за 24 години/ });
  await expect(rowLink).toBeVisible({ timeout: 60_000 });
  await rowLink.focus();
  await expect(rowLink).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(new RegExp(`/refrigeration/${secondId}\\?.*tab=graphs`));
  await expect(period("24 години")).toHaveAttribute("aria-pressed", "true", { timeout: 60_000 });
  await expect(page.getByTestId("chart-series-legend-row")).toHaveCount(1, { timeout: 60_000 });
  // a period is chosen and restored from the keyboard
  await period("1 година").focus();
  await page.keyboard.press("Enter");
  await expect(period("1 година")).toHaveAttribute("aria-pressed", "true");
  await period("24 години").focus();
  await page.keyboard.press("Space");
  await expect(period("24 години")).toHaveAttribute("aria-pressed", "true");
  const backLink = page.getByRole("link", { name: "Назад до Огляду" });
  await backLink.focus();
  await expect(backLink).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(absoluteRoute("/"));
  await expect(historyRow()).toBeVisible({ timeout: 60_000 });

  for (const width of [320, 360]) {
    await page.setViewportSize({ width, height: 740 });
    await page.goto(absoluteRoute("/"), { waitUntil: "domcontentloaded" });
    const narrowRow = historyRow();
    await expect(narrowRow).toContainText(/°C/, { timeout: 60_000 });
    expect(await pageScrollsSideways()).toBe(false);
    // the row with its reading is not cut off by the screen edge
    const rowBox = await narrowRow.boundingBox();
    expect(rowBox).not.toBeNull();
    expect(rowBox!.x).toBeGreaterThanOrEqual(0);
    expect(rowBox!.x + rowBox!.width).toBeLessThanOrEqual(width + 1);
    await narrowRow.click();
    await expect(page).toHaveURL(new RegExp(`/refrigeration/${secondId}\\?.*tab=graphs`));
    await expect(period("24 години")).toHaveAttribute("aria-pressed", "true", { timeout: 60_000 });
    await expect(page.getByTestId("chart-series-legend-row")).toHaveCount(1, { timeout: 60_000 });
    expect(await pageScrollsSideways()).toBe(false);
    // the chosen period is a whole control on the screen
    const periodBox = await period("24 години").boundingBox();
    expect(periodBox).not.toBeNull();
    expect(periodBox!.x).toBeGreaterThanOrEqual(0);
    expect(periodBox!.x + periodBox!.width).toBeLessThanOrEqual(width + 1);
    await page.screenshot({ path: path.join(evidenceDirectory, `issue-a7-sensor-history-${width}.png`) });
    await page.getByRole("link", { name: "Назад до Огляду" }).click();
    await expect(page).toHaveURL(absoluteRoute("/"));
  }

  // 9. #2113: a failed poll is never a number — the row names the failure and keeps the last valid reading
  await page.setViewportSize({ width: 1366, height: 768 });
  publishPilotMeasurement(pilotChannels.upper, 5.3, "sensor_error");
  const failedRow = page
    .getByTestId("overview-sensor-group")
    .filter({ hasText: second })
    .locator(`[data-testid="overview-sensor-row"][data-series-key*="${pilotChannels.upper}"]`);
  await expect(failedRow).toHaveAttribute("data-state", "sensor_error", { timeout: 30_000 });
  await expect(failedRow).toContainText("—");
  await expect(failedRow).toContainText("Помилка датчика");
  await expect(failedRow).toContainText(/останній достовірний вимір 5[,.]3 °C о \d{2}:\d{2}/, {
    timeout: 30_000,
  });
  // «Потребує уваги» names the same deviation — cabinet, reason, last valid reading — and links to its history
  const deviation = page
    .getByTestId("overview-deviation")
    .and(page.locator(`[data-series-key*="${pilotChannels.upper}"]`));
  await expect(deviation).toContainText(second);
  await expect(deviation).toContainText("Помилка датчика");
  await expect(deviation).toHaveAttribute("href", new RegExp(`/refrigeration/${secondId}\\?tab=graphs`));
  // acceptance A1 (#2152): at the same time the other cabinet's sensor is stale — its last measurement is from
  // step 4 — and says so with its age, keeping the last reading; the cabinet that needs attention comes first
  const staleRow = page.locator(
    `[data-testid="overview-sensor-row"][data-series-key*="${pilotChannels.lower}"]`,
  );
  await expect(staleRow).toHaveAttribute("data-state", "stale", { timeout: 60_000 });
  await expect(staleRow).toContainText(/Застаріло · \d+ (хв|год) тому/);
  await expect(staleRow).toContainText(/6[,.]2 °C/);
  await expect(page.getByTestId("overview-sensor-group").first()).toContainText(second);
  // the summary exists twice (panel header on a wide screen, above the list on a phone); one is shown
  await expect(page.getByTestId("overview-sensor-summary").filter({ visible: true })).toContainText(
    /без достовірного виміру: 1 · застарілих: 1/,
  );
  // all of it without scrolling: the failed row, the stale row and the «Потребує уваги» card
  const bottomOf = async (locator: Locator): Promise<number> => {
    const box = await locator.boundingBox();
    if (!box) throw new Error("The element is not rendered");
    return Math.round(box.y + box.height);
  };
  const deviationAndStale = {
    pc: {
      viewport: { width: 1366, height: 768 },
      failedRowBottom: await bottomOf(failedRow),
      staleRowBottom: await bottomOf(staleRow),
      attentionCardBottom: await bottomOf(deviation),
    },
    phone: { viewport: { width: 390, height: 844 }, failedRowBottom: 0, staleRowBottom: 0 },
  };
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
  expect(deviationAndStale.pc.failedRowBottom).toBeLessThanOrEqual(768);
  expect(deviationAndStale.pc.staleRowBottom).toBeLessThanOrEqual(768);
  expect(deviationAndStale.pc.attentionCardBottom).toBeLessThanOrEqual(768);
  await page.screenshot({ path: path.join(evidenceDirectory, "issue-2113-overview-sensor-error-pc.png") });
  await page.setViewportSize({ width: 390, height: 844 });
  // a fresh load at the phone width, so the screenshot is not taken during the responsive transition
  await page.goto(absoluteRoute("/"), { waitUntil: "domcontentloaded" });
  await expect(failedRow).toContainText("Помилка датчика", { timeout: 60_000 });
  // acceptance A1 (#2152): the same two facts on the phone, in the first window
  await expect(staleRow).toContainText(/Застаріло · \d+ (хв|год) тому/, { timeout: 60_000 });
  await expect(page.getByTestId("overview-sensor-group").first()).toContainText(second);
  deviationAndStale.phone.failedRowBottom = await bottomOf(failedRow);
  deviationAndStale.phone.staleRowBottom = await bottomOf(staleRow);
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
  expect(deviationAndStale.phone.failedRowBottom).toBeLessThanOrEqual(844);
  expect(deviationAndStale.phone.staleRowBottom).toBeLessThanOrEqual(844);
  await page.screenshot({ path: path.join(evidenceDirectory, "issue-2113-overview-sensor-error-phone.png") });
  writeFileSync(
    path.join(evidenceDirectory, "issue-2113-first-window.json"),
    `${JSON.stringify({ data: "bench (CI acceptance stack)", navigationActionsToHistory: 1, firstWindow, cabinetChart, deviationAndStale }, null, 2)}\n`,
  );
});

test.describe("acceptance A10 on a phone-width touch screen (#2148)", () => {
  test.use({ hasTouch: true, viewport: { width: 360, height: 800 } });

  test("places and moves a sensor by touch, keeps unsaved work when leaving is refused, saves and reopens", async ({
    page,
  }) => {
    mkdirSync(evidenceDirectory, { recursive: true });
    const chamber = await resolveClimateChamber(page.request);
    const equipment = await createEquipmentViaApi(page.request, chamber, {
      code: "ACCEPTANCE-TOUCH-2148",
      name: "Вітрина дотик 2148",
      serialNumber: "NX-TOUCH-2148",
      totalSensors: 4,
    });
    // KK2 controller 103 is not used by any other test of this file; channels are exclusive between cabinets
    const channelId = "103-01";
    const label = "483";
    const unsavedQuestion = "Є незбережені зміни. Залишити сторінку й відкинути їх?";

    await page.addInitScript(() => {
      const recorder = window as unknown as { nexolabPointerTypes: string[]; nexolabInput: string[] };
      recorder.nexolabPointerTypes = [];
      recorder.nexolabInput = [];
      document.addEventListener(
        "pointerup",
        (event) => recorder.nexolabPointerTypes.push(event.pointerType),
        true,
      );
      // diagnostics for a failed step: what the page received, in order
      for (const type of ["touchstart", "touchend", "touchcancel", "pointercancel", "click"]) {
        document.addEventListener(
          type,
          (event) => {
            const target = event.target instanceof Element ? event.target : null;
            const label =
              target?.closest("button, a")?.textContent?.trim().slice(0, 24) ?? target?.tagName ?? "?";
            recorder.nexolabInput.push(`${Math.round(performance.now())} ${type} ${label}`);
            if (recorder.nexolabInput.length > 40) recorder.nexolabInput.shift();
          },
          true,
        );
      }
    });
    const receivedInput = () =>
      page.evaluate(() => (window as unknown as { nexolabInput: string[] }).nexolabInput.join(" | "));
    // a finger does not land on another control a tenth of a second after it lifted; without the pause the
    // browser can read two quick synthetic touches as one gesture
    const fingerMoves = () => page.waitForTimeout(450);

    const openScheme = async (draftVersion: number) => {
      await expect(page.getByRole("heading", { name: equipment.name })).toBeVisible();
      await page.getByRole("button", { name: "Схема", exact: true }).tap();
      await expect(editor(page).getByText(`Чернетка v${draftVersion}`, { exact: true })).toBeVisible();
    };
    const stage = editor(page).getByTestId("equipment-image-stage");
    // the part of the photo a finger can reach right now: inside its frame, below the sticky top bar, on the screen
    const reachablePhoto = () =>
      stage.evaluate((element) => {
        const rect = element.getBoundingClientRect();
        const frame =
          element.closest('[data-testid="equipment-image-viewport"]')?.getBoundingClientRect() ?? rect;
        const barBottom =
          document.querySelector('[data-testid="platform-topbar"]')?.getBoundingClientRect().bottom ?? 0;
        const left = Math.max(rect.left, frame.left, 0);
        const right = Math.min(rect.right, frame.right, window.innerWidth);
        const top = Math.max(rect.top, frame.top, barBottom, 0);
        const bottom = Math.min(rect.bottom, frame.bottom, window.innerHeight);
        return {
          left,
          top,
          width: Math.max(0, right - left),
          height: Math.max(0, bottom - top),
          stageLeft: rect.left,
          stageTop: rect.top,
          stageWidth: rect.width,
          stageHeight: rect.height,
        };
      });

    await page.goto(absoluteRoute(`/refrigeration/${equipment.id}`), { waitUntil: "domcontentloaded" });
    await openScheme(1);
    // the scheme tools do not cut the cabinet's name at this width
    const nameCutPx = await page
      .getByRole("heading", { name: equipment.name })
      .evaluate((heading) => heading.scrollWidth - heading.clientWidth);
    expect(nameCutPx).toBeLessThanOrEqual(0);
    await editor(page).getByRole("button", { name: "Редагувати схему та датчики" }).tap();
    await expect(editor(page).getByRole("button", { name: "Зберегти всі зміни" })).toBeVisible();

    // 1. Choose the sensor. Typing is the on-screen keyboard; every pointer action is a tap.
    const picker = editor(page).getByTestId("equipment-map-quick-sensor-picker");
    if (!(await picker.isVisible())) {
      await editor(page).getByRole("button", { name: "Додати датчик" }).tap();
    }
    await expect(picker).toBeVisible();
    await picker.getByRole("searchbox", { name: "Пошук датчика" }).fill(channelId);
    const option = picker.getByRole("button", { name: new RegExp(`канал ${channelId}$`) });
    await expect(option).toHaveCount(1);
    await option.tap();
    await expect(stage).toHaveAttribute("data-placement-mode", "active");
    await expect(
      editor(page).getByText(new RegExp(`${channelId}: натисніть потрібну точку на фото`)),
    ).toBeVisible();

    // 2. What the operator sees at this moment: the page brings the photo into reach by itself (the sensor list
    //    sits above it on a phone) and names the pending sensor on the photo. The test scrolls nothing.
    await expect
      .poll(async () => (await reachablePhoto()).height, { timeout: 10_000 })
      .toBeGreaterThanOrEqual(200);
    await page.waitForTimeout(700); // the smooth scroll settles
    await expect(stage.getByText(/натисніть на фото/)).toBeInViewport();
    const photoAfterChoice = await reachablePhoto();
    const documentOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    await page.screenshot({ path: path.join(evidenceDirectory, "issue-2148-touch-sensor-chosen-360.png") });
    expect(documentOverflow).toBeLessThanOrEqual(1);
    expect(photoAfterChoice.height).toBeGreaterThanOrEqual(200);

    // 3. Tap the photo where it is visible; the sensor lands under the finger.
    const target = photoAfterChoice;
    const tapPoint = { x: target.left + target.width * 0.35, y: target.top + target.height * 0.5 };
    await page.touchscreen.tap(tapPoint.x, tapPoint.y);
    await expect(stage).toHaveAttribute("data-placement-mode", "idle");
    const marker = sensorMarker(page, label);
    await expect(marker).toBeVisible();
    const placed = {
      x: Number(await marker.getAttribute("data-x")),
      y: Number(await marker.getAttribute("data-y")),
    };
    expect(Math.abs(placed.x - (tapPoint.x - target.stageLeft) / target.stageWidth)).toBeLessThan(0.02);
    expect(Math.abs(placed.y - (tapPoint.y - target.stageTop) / target.stageHeight)).toBeLessThan(0.02);
    await expect(editor(page).getByText("Незбережені зміни")).toBeVisible();

    // 4. Drag the marker with a finger (touch start, moves, end) and expect it to follow without a page scroll.
    await fingerMoves();
    await marker.scrollIntoViewIfNeeded();
    const markerBox = await marker.boundingBox();
    if (!markerBox) throw new Error("Sensor marker bounds are unavailable");
    const stageBeforeDrag = await reachablePhoto();
    const scrollBeforeDrag = await page.evaluate(() => window.scrollY);
    const finger = { x: markerBox.x + markerBox.width / 2, y: markerBox.y + markerBox.height / 2 };
    const drag = { x: 48, y: 24 };
    const touch = await page.context().newCDPSession(page);
    await touch.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [finger] });
    for (const step of [1, 2, 3, 4]) {
      await touch.send("Input.dispatchTouchEvent", {
        type: "touchMove",
        touchPoints: [{ x: finger.x + (drag.x * step) / 4, y: finger.y + (drag.y * step) / 4 }],
      });
    }
    await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await touch.detach();
    const expectedAfterDrag = {
      x: placed.x + drag.x / stageBeforeDrag.stageWidth,
      y: placed.y + drag.y / stageBeforeDrag.stageHeight,
    };
    await expect
      .poll(async () => Math.abs(Number(await marker.getAttribute("data-x")) - expectedAfterDrag.x))
      .toBeLessThan(0.02);
    const moved = {
      x: Number(await marker.getAttribute("data-x")),
      y: Number(await marker.getAttribute("data-y")),
    };
    expect(Math.abs(moved.y - expectedAfterDrag.y)).toBeLessThan(0.02);
    expect(await page.evaluate(() => window.scrollY)).toBe(scrollBeforeDrag);
    await page.screenshot({ path: path.join(evidenceDirectory, "issue-2148-touch-sensor-moved-360.png") });

    // 5. Leaving with unsaved work: every refused question keeps the editor and the sensor where they are.
    const questions: string[] = [];
    const refuse = (dialog: import("@playwright/test").Dialog) => {
      questions.push(dialog.message());
      void dialog.dismiss();
    };
    page.on("dialog", refuse);
    const expectWorkKept = async () => {
      await expect(page).toHaveURL(new RegExp(`/refrigeration/${equipment.id}`));
      await expect(page.getByRole("button", { name: "Схема", exact: true })).toHaveAttribute(
        "aria-current",
        "page",
      );
      await expect(marker).toHaveAttribute("data-x", moved.x.toFixed(4));
      await expect(marker).toHaveAttribute("data-y", moved.y.toFixed(4));
      await expect(editor(page).getByText("Незбережені зміни")).toBeVisible();
    };

    // a tap becomes a click a moment after the finger lifts, so the question is awaited, not read at once
    const expectQuestions = async (count: number) => {
      try {
        await expect.poll(() => questions).toEqual(Array.from({ length: count }, () => unsavedQuestion));
      } catch (error) {
        throw new Error(`${String(error)}\nInput the page received: ${await receivedInput()}`);
      }
    };

    await fingerMoves();
    await page.getByRole("button", { name: "Графіки", exact: true }).tap();
    await expectQuestions(1);
    await expectWorkKept();

    await fingerMoves();
    await page.getByRole("button", { name: "Відкрити меню" }).tap();
    await page.waitForTimeout(700); // the drawer slides in
    await page
      .getByRole("navigation", { name: "Головна навігація" })
      .getByRole("link", { name: "Огляд", exact: true })
      .tap();
    await expectQuestions(2);
    await page.locator("aside").getByRole("button", { name: "Закрити меню" }).tap();
    await page.waitForTimeout(700);
    await expectWorkKept();

    // the top bar of this bench has no account session, so it may offer no exits; component tests cover them all
    const topBarExits = page.getByTestId("platform-topbar").getByRole("link");
    const topBarExitCount = await topBarExits.count();
    if (topBarExitCount > 0) {
      await fingerMoves();
      await topBarExits.first().tap();
      await expectQuestions(3);
      await expectWorkKept();
    }

    // #2208: the browser's own Back (the «back» gesture of a phone) asks the same question; a refusal keeps
    // the editor, the address and the sensor where they are
    const askedBeforeBack = questions.length;
    await page.evaluate(() => window.history.back());
    await expectQuestions(askedBeforeBack + 1);
    await expectWorkKept();
    // the guard is armed again: its own entry is the current one (the router keeps the mark on it)
    expect(
      await page.evaluate(
        () =>
          typeof (window.history.state as { __nexolabUnsavedGuard?: unknown } | null)?.__nexolabUnsavedGuard,
      ),
    ).toBe("string");
    page.off("dialog", refuse);

    const pointerTypes = await page.evaluate(
      () => (window as unknown as { nexolabPointerTypes: string[] }).nexolabPointerTypes,
    );
    expect(pointerTypes.length).toBeGreaterThan(0);
    expect([...new Set(pointerTypes)]).toEqual(["touch"]);

    // 6. Save, reopen, and find the sensor where the finger left it.
    expect((await readDraft(page.request, equipment.id)).placements).toEqual([]);
    const saveResponsePromise = page.waitForResponse(
      (response) =>
        response.request().method() === "PUT" &&
        new URL(response.url()).pathname === sensorConfigurationPath(equipment.id),
    );
    await editor(page).getByRole("button", { name: "Зберегти всі зміни" }).tap();
    expect((await saveResponsePromise).status()).toBe(200);
    await expect(editor(page).getByText("Чернетка v2", { exact: true })).toBeVisible();

    await page.reload({ waitUntil: "domcontentloaded" });
    await openScheme(2);
    const reopened = sensorMarker(page, label);
    await expect(reopened).toBeVisible();
    expect(Math.abs(Number(await reopened.getAttribute("data-x")) - moved.x)).toBeLessThan(0.0005);
    expect(Math.abs(Number(await reopened.getAttribute("data-y")) - moved.y)).toBeLessThan(0.0005);
    await reopened.scrollIntoViewIfNeeded();
    await page.screenshot({ path: path.join(evidenceDirectory, "issue-2148-touch-reopened-360.png") });

    const bindings = await readBindings(page.request, equipment.id);
    const draft = await readDraft(page.request, equipment.id);
    expect(bindings.items.map((item) => [item.channel_id, item.label])).toEqual([[channelId, label]]);
    expect(draft.placements).toHaveLength(1);
    expect(draft.placements[0].sensor_id).toBe(channelId);
    expect(Math.abs(draft.placements[0].x - moved.x)).toBeLessThan(0.0005);
    expect(Math.abs(draft.placements[0].y - moved.y)).toBeLessThan(0.0005);

    writeFileSync(
      path.join(evidenceDirectory, "issue-2148-touch-placement.json"),
      `${JSON.stringify(
        {
          viewport: { width: 360, height: 800 },
          pointerTypes: [...new Set(pointerTypes)],
          photoReachableAfterChoicePx: {
            width: Math.round(photoAfterChoice.width),
            height: Math.round(photoAfterChoice.height),
          },
          markerTouchTargetPx: { width: Math.round(markerBox.width), height: Math.round(markerBox.height) },
          placed,
          moved,
          stored: draft.placements[0],
          leaveQuestionsRefused: questions.length,
          topBarExitsOnThisBench: topBarExitCount,
        },
        null,
        2,
      )}\n`,
    );
  });
});

test("scheme conflict: the second operator views the saved version, keeps the own work, then takes it (#2173)", async ({
  browser,
  request,
}) => {
  test.setTimeout(300_000);
  mkdirSync(evidenceDirectory, { recursive: true });
  const chamber = await resolveClimateChamber(request);
  const equipment = await createEquipmentViaApi(request, chamber, {
    code: "ACCEPTANCE-CONFLICT-2173",
    name: "Вітрина конфлікт 2173",
    serialNumber: "NX-CONFLICT-2173",
    totalSensors: 4,
  });
  // KK2 controller 104 is not used by any other test of this file; channels are exclusive between cabinets
  const shared = { channelId: "104-01", label: "489" };
  const addedByColleague = { channelId: "104-02", label: "490" };
  const colleagueLabel = "Полиця колеги";
  const ownLabel = "Моя полиця";

  const operatorA = await browser.newContext();
  const operatorB = await browser.newContext();
  const pageA = await operatorA.newPage();
  const pageB = await operatorB.newPage();

  const saveAnswer = (page: Page) =>
    page.waitForResponse(
      (response) =>
        response.request().method() === "PUT" &&
        new URL(response.url()).pathname === sensorConfigurationPath(equipment.id),
    );
  const save = async (page: Page) => {
    const answer = saveAnswer(page);
    await editor(page).getByRole("button", { name: "Зберегти всі зміни" }).click();
    return (await answer).status();
  };
  const rename = async (page: Page, from: string, to: string) => {
    await page.getByRole("button", { name: `Редагувати датчик ${from}` }).click();
    await ensureAdvancedSensorParametersOpen(page);
    await editor(page)
      .getByRole("button", { name: `Перейменувати маркер ${from}` })
      .click();
    const input = editor(page).getByRole("textbox", { name: "Нова назва маркера" });
    await input.fill(to);
    await input.press("Enter");
    await expect(sensorMarker(page, to)).toBeVisible();
  };
  const placeOf = async (marker: Locator) => ({
    x: (await marker.getAttribute("data-x")) ?? "",
    y: (await marker.getAttribute("data-y")) ?? "",
  });
  const unsavedMark = (page: Page) => editor(page).getByText("Незбережені зміни", { exact: true });

  try {
    // 1. One saved scheme with one sensor that both operators then open.
    await openProductionEquipment(pageA, equipment, 1);
    await enterEditMode(pageA);
    await addChannel(pageA, shared.channelId, 0.3, 0.3);
    expect(await save(pageA)).toBe(200);
    await expect(editor(pageA).getByText("Чернетка v2", { exact: true })).toBeVisible();

    await openProductionEquipment(pageB, equipment, 2);
    await expect(sensorMarker(pageB, shared.label)).toBeVisible();
    await enterEditMode(pageA);
    await enterEditMode(pageB);

    // 2. The colleague renames the sensor, moves it, adds another one and saves first.
    await rename(pageA, shared.label, colleagueLabel);
    for (let step = 0; step < 3; step += 1) {
      await sensorMarker(pageA, colleagueLabel).press("Shift+ArrowRight");
    }
    const colleaguePlace = await placeOf(sensorMarker(pageA, colleagueLabel));
    await addChannel(pageA, addedByColleague.channelId, 0.7, 0.7);
    expect(await save(pageA)).toBe(200);
    await expect(editor(pageA).getByText("Чернетка v3", { exact: true })).toBeVisible();

    // 3. The second operator gave the same sensor another name; the save is refused, the work stays.
    const ownPlace = await placeOf(sensorMarker(pageB, shared.label));
    expect(ownPlace.x).not.toBe(colleaguePlace.x);
    await rename(pageB, shared.label, ownLabel);
    const writesB: string[] = [];
    pageB.on("request", (pending) => {
      if (
        pending.url().startsWith(`${apiBaseUrl}/api/`) &&
        !["GET", "HEAD", "OPTIONS"].includes(pending.method())
      ) {
        writesB.push(`${pending.method()} ${new URL(pending.url()).pathname}`);
      }
    });
    const configurationWrite = `PUT ${sensorConfigurationPath(equipment.id)}`;
    expect(await save(pageB)).toBe(409);
    const conflictPanel = editor(pageB).getByTestId("layout-version-conflict");
    await expect(conflictPanel).toContainText("Конфігурацію змінив інший оператор");
    await expect(conflictPanel).toContainText("Ваші зміни залишилися на екрані й ще не збережені.");
    await expect(conflictPanel).not.toContainText("оновіть сторінку");
    await expect(sensorMarker(pageB, ownLabel)).toBeVisible();

    // 4. The first read of the saved version fails: the panel says so and the same button reads again.
    let failBindingsRead = true;
    await pageB.route(
      (url) => url.pathname === `/api/v1/equipment/${equipment.id}/sensor-bindings` && url.search === "",
      (route) => (failBindingsRead ? route.abort("connectionrefused") : route.fallback()),
    );
    const toggle = conflictPanel.getByTestId("layout-current-version-toggle");
    await expect(toggle).toHaveText("Переглянути актуальну схему");
    await toggle.focus();
    await pageB.keyboard.press("Enter");
    await expect(conflictPanel.getByTestId("layout-current-version-error")).toContainText(
      "Не вдалося завантажити актуальну схему. Ваші зміни не втрачено",
    );
    await expect(toggle).toHaveText("Повторити завантаження");
    await expect(toggle).toBeFocused();
    await expect(sensorMarker(pageB, ownLabel)).toHaveAttribute("data-x", ownPlace.x);
    failBindingsRead = false;
    await pageB.keyboard.press("Enter");

    // 5. The saved version is on the photo, read-only, with the differences named.
    const look = conflictPanel.getByTestId("layout-current-version");
    await expect(look).toContainText("На фото зараз збережена схема · версія 3 · датчиків: 2.");
    const differences = conflictPanel.getByTestId("layout-current-version-differences").locator("li");
    await expect(differences).toHaveCount(2);
    const differenceTexts = await differences.allInnerTexts();
    expect(differenceTexts).toContain(
      `«${colleagueLabel}»: у вас підпис «${ownLabel}», у вас інше місце на фото`,
    );
    expect(differenceTexts).toContain(`«${addedByColleague.label}» є лише в актуальній версії`);
    const colleagueMarker = sensorMarker(pageB, colleagueLabel);
    await expect(colleagueMarker).toHaveAttribute("data-x", colleaguePlace.x);
    await expect(colleagueMarker).toHaveAttribute("data-y", colleaguePlace.y);
    await expect(sensorMarker(pageB, addedByColleague.label)).toBeVisible();
    await expect(sensorMarker(pageB, ownLabel)).toHaveCount(0);
    await colleagueMarker.press("Shift+ArrowRight");
    await expect(colleagueMarker).toHaveAttribute("data-x", colleaguePlace.x);
    await expect(pageB.getByRole("button", { name: /^Редагувати датчик/ })).toHaveCount(0);
    await expect(editor(pageB).getByRole("button", { name: "Зберегти всі зміни" })).toBeDisabled();
    await conflictPanel.scrollIntoViewIfNeeded();
    await pageB.screenshot({ path: path.join(evidenceDirectory, "issue-2173-current-version-pc.png") });

    // the same panel on a phone: both choices fit the width, nothing scrolls sideways
    await expectNoDocumentOverflow(pageB, 360);
    const take = conflictPanel.getByRole("button", { name: "Працювати з актуальною версією" });
    for (const control of [
      toggle,
      take,
      conflictPanel.getByRole("button", { name: "Зберегти мої зміни поверх" }),
    ]) {
      const box = await control.boundingBox();
      expect(box).not.toBeNull();
      expect(box!.x).toBeGreaterThanOrEqual(0);
      expect(box!.x + box!.width).toBeLessThanOrEqual(360);
    }
    // after the width changes the navigation drawer slides out for 0.3 s; the picture is taken once it is gone,
    // otherwise its last strip covers the left edge of the panel
    await expect
      .poll(async () => {
        const drawer = await pageB
          .locator("aside")
          .filter({ has: pageB.locator('button[aria-label="Закрити меню"]') })
          .boundingBox();
        return drawer ? drawer.x + drawer.width : 0;
      })
      .toBeLessThanOrEqual(0);
    await conflictPanel.scrollIntoViewIfNeeded();
    await pageB.screenshot({ path: path.join(evidenceDirectory, "issue-2173-current-version-360.png") });
    await pageB.setViewportSize({ width: 1280, height: 900 });

    // 6. Back to the own work by keyboard: the same name and place as before the look.
    await toggle.focus();
    await expect(toggle).toHaveText("Повернутися до моїх змін");
    await pageB.keyboard.press("Enter");
    await expect(look).toHaveCount(0);
    await expect(toggle).toHaveText("Переглянути актуальну схему");
    await expect(toggle).toBeFocused();
    await expect(sensorMarker(pageB, ownLabel)).toHaveAttribute("data-x", ownPlace.x);
    await expect(sensorMarker(pageB, ownLabel)).toHaveAttribute("data-y", ownPlace.y);
    await expect(sensorMarker(pageB, addedByColleague.label)).toHaveCount(0);
    await expect(unsavedMark(pageB)).toBeVisible();
    expect(writesB).toEqual([configurationWrite]);

    // 7. Taking the saved version asks first; a refusal keeps the own work.
    const questions: string[] = [];
    let reply: "dismiss" | "accept" = "dismiss";
    pageB.on("dialog", (dialog) => {
      questions.push(dialog.message());
      void (reply === "accept" ? dialog.accept() : dialog.dismiss());
    });
    await pageB.keyboard.press("Enter");
    await expect(look).toBeVisible();
    await take.click();
    await expect.poll(() => questions.length).toBe(1);
    expect(questions[0]).toContain("Ваші незбережені зміни датчиків цієї схеми буде відкинуто");
    await expect(look).toBeVisible();
    await toggle.click();
    await expect(sensorMarker(pageB, ownLabel)).toHaveAttribute("data-x", ownPlace.x);
    await expect(unsavedMark(pageB)).toBeVisible();

    // 8. Confirmed: the editor works on the saved version; nothing was written by looking or by taking it.
    await toggle.click();
    await expect(look).toBeVisible();
    reply = "accept";
    await take.click();
    await expect(conflictPanel).toHaveCount(0);
    expect(questions).toHaveLength(2);
    await expect(editor(pageB).getByText("Чернетка v3", { exact: true })).toBeVisible();
    await expect(
      editor(pageB).getByText(
        "Відкрито актуальну версію схеми v3. Ваші незбережені зміни відкинуто, на сервер нічого не записано.",
      ),
    ).toBeVisible();
    await expect(sensorMarker(pageB, colleagueLabel)).toHaveAttribute("data-x", colleaguePlace.x);
    await expect(sensorMarker(pageB, addedByColleague.label)).toBeVisible();
    await expect(sensorMarker(pageB, ownLabel)).toHaveCount(0);
    await expect(unsavedMark(pageB)).toHaveCount(0);
    expect(writesB).toEqual([configurationWrite]);
    expect((await readDraft(operatorB.request, equipment.id)).version).toBe(3);
    await pageB.screenshot({ path: path.join(evidenceDirectory, "issue-2173-current-version-taken-pc.png") });

    // 9. The versions are in step: the next change of this operator is saved at the first try.
    const movedMarker = sensorMarker(pageB, addedByColleague.label);
    const xBefore = await movedMarker.getAttribute("data-x");
    await movedMarker.press("Shift+ArrowRight");
    await expect(movedMarker).not.toHaveAttribute("data-x", xBefore ?? "");
    expect(await save(pageB)).toBe(200);
    await expect(editor(pageB).getByText("Чернетка v4", { exact: true })).toBeVisible();
    expect(writesB).toEqual([configurationWrite, configurationWrite]);
    const bindings = await readBindings(operatorB.request, equipment.id);
    expect(bindings.items.map((item) => item.label).sort()).toEqual(
      [addedByColleague.label, colleagueLabel].sort(),
    );
    const draft = await readDraft(operatorB.request, equipment.id);
    expect(draft.version).toBe(4);
    expect(draft.placements).toHaveLength(2);

    writeFileSync(
      path.join(evidenceDirectory, "issue-2173-scheme-conflict.json"),
      `${JSON.stringify(
        {
          savedByColleague: { version: 3, label: colleagueLabel, place: colleaguePlace },
          ownUnsavedWork: { label: ownLabel, place: ownPlace },
          differencesShown: differenceTexts,
          questionsBeforeTakingTheSavedVersion: questions.length,
          writesOfTheSecondOperator: writesB,
          firstReadFailedAndWasRepeated: true,
          savedAfterTakingTheVersion: { status: 200, draftVersion: draft.version },
        },
        null,
        2,
      )}\n`,
    );
  } finally {
    await operatorA.close();
    await operatorB.close();
  }
});

test("acceptance A6: the Overview names a lost connection, keeps the last readings and recovers (#2158)", async ({
  context,
  page,
}) => {
  // the page gives up on the stream after its reconnect attempts, and a reading turns stale by its own contract;
  // both are waited for in real time
  test.setTimeout(360_000);
  mkdirSync(evidenceDirectory, { recursive: true });
  // the pilot left two cabinets with one sensor each; this test brings both to a known state itself
  const rowOf = (channelId: string) =>
    page.locator(`[data-testid="overview-sensor-row"][data-series-key*="${channelId}"]`);
  const upper = rowOf(pilotChannels.upper);
  const lower = rowOf(pilotChannels.lower);
  const status = page.getByRole("region", { name: "Стан вимірювань наживо" });

  let outage = false;
  type StreamRoute = import("@playwright/test").WebSocketRoute;
  const stream: { client: StreamRoute | null; server: StreamRoute | null } = { client: null, server: null };
  await context.routeWebSocket(/\/api\/v1\/telemetry\/live(?:\?|$)/, async (socket) => {
    if (outage) {
      await socket.close({ code: 1012, reason: "acceptance-a6-outage" });
      return;
    }
    stream.client = socket;
    stream.server = socket.connectToServer();
  });
  await context.route(
    (url) => url.href.startsWith(`${apiBaseUrl}/api/`),
    (route) => (outage ? route.abort("connectionrefused") : route.fallback()),
  );

  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto(absoluteRoute("/"), { waitUntil: "domcontentloaded" });
  await expect(lower).toBeVisible({ timeout: 60_000 });

  // 0. A partial reply (#2186): the pilot's sensors answered, the sensor that the touch scenario placed on its
  //    cabinet never sent a measurement. It is still on the Overview: no number, the reason in words, counted as
  //    «без достовірного виміру» and named in «Потребує уваги». Nothing calls it current and nothing is a zero.
  const silentChannel = "103-01";
  const silent = rowOf(silentChannel);
  await expect(silent).toHaveAttribute("data-state", "no_data", { timeout: 60_000 });
  await expect(silent).toContainText("—");
  await expect(silent).toContainText("Немає вимірів · від датчика ще не було жодного виміру");
  await expect(silent).not.toContainText("°C");
  const silentDeviation = page
    .getByTestId("overview-deviation")
    .and(page.locator(`[data-series-key*="${silentChannel}"]`));
  await expect(silentDeviation).toContainText("Немає вимірів");
  await expect(page.getByTestId("overview-sensor-summary").filter({ visible: true })).toContainText(
    /без достовірного виміру: [1-9]/,
  );
  await page.screenshot({ path: path.join(evidenceDirectory, "issue-2186-overview-silent-sensor-pc.png") });
  // its first measurement turns the row into an ordinary one
  publishPilotMeasurement(silentChannel, 4.6);
  await expect(silent).toHaveAttribute("data-state", "current", { timeout: 30_000 });
  await expect(silent).toContainText(/4[,.]6 °C/);
  await expect(silentDeviation).toHaveCount(0);

  // 1. Recovery after a sensor error: the next valid reading replaces «Помилка датчика» and its card.
  publishPilotMeasurement(pilotChannels.upper, 5.4, "sensor_error");
  await expect(upper).toHaveAttribute("data-state", "sensor_error", { timeout: 30_000 });
  await expect(upper).toContainText("Помилка датчика");
  const upperDeviation = page
    .getByTestId("overview-deviation")
    .and(page.locator(`[data-series-key*="${pilotChannels.upper}"]`));
  await expect(upperDeviation).toHaveCount(1);
  publishPilotMeasurement(pilotChannels.upper, 5.5);
  await expect(upper).toHaveAttribute("data-state", "current", { timeout: 30_000 });
  await expect(upper).toContainText(/5[,.]5 °C/);
  await expect(upper).not.toContainText("Помилка датчика");
  await expect(upperDeviation).toHaveCount(0);

  publishPilotMeasurement(pilotChannels.lower, 6.5);
  await expect(lower).toHaveAttribute("data-state", "current", { timeout: 30_000 });
  await expect(lower).toContainText(/6[,.]5 °C/);
  await expect(status).toContainText("Наживо", { timeout: 30_000 });

  // 2. The API is lost: the stream closes and every request to the server fails.
  outage = true;
  await Promise.all([
    stream.server?.close({ code: 1012, reason: "acceptance-a6-outage" }),
    stream.client?.close({ code: 1012, reason: "acceptance-a6-outage" }),
  ]);
  await expect(status).toContainText("Немає з’єднання", { timeout: 60_000 });
  // the state is explained in operator words; the client's own message is not in front of the operator
  await expect(status).toContainText(
    "Сервер вимірювань тривалий час недоступний; останні значення збережено",
  );
  await expect(status.getByText(/Telemetry|WebSocket|Failed to/)).toBeHidden();
  await expect(status.getByRole("button", { name: "Повторити", exact: true })).toBeVisible();
  // nothing keeps spinning once the page has given up
  await expect(status.locator(".animate-spin")).toHaveCount(0);
  // the last readings stay and are named stale with their age; no reading turns into a zero, nothing says «Норма»
  await expect(lower).toHaveAttribute("data-state", "stale", { timeout: 120_000 });
  await expect(lower).toContainText(/Застаріло · \d+ (хв|год) тому/);
  await expect(lower).toContainText(/6[,.]5 °C/);
  await expect(upper).toContainText(/5[,.]5 °C/);
  const readings = (await page.getByTestId("overview-sensor-row").allInnerTexts()).join("\n");
  expect(readings).not.toMatch(/(^|\s)0(?:[,.]0+)? °C/);
  await expect(page.getByTestId("overview-live-value-grid").getByText("Норма", { exact: true })).toHaveCount(
    0,
  );
  // the alerts card names the same outage in operator words, not with the client's own message
  await expect(page.getByText("Немає зв’язку із сервером тривог. Список не оновлюється.")).toBeVisible({
    timeout: 60_000,
  });
  await expect(page.getByText(/Alerts API|request failed/)).toHaveCount(0);
  await page.screenshot({ path: path.join(evidenceDirectory, "issue-2158-overview-outage-pc.png") });

  // 3. The server is back: one «Повторити» reconnects, and a new measurement makes the row current again.
  outage = false;
  await status.getByRole("button", { name: "Повторити", exact: true }).click();
  await expect(status).not.toContainText("Немає з’єднання", { timeout: 30_000 });
  await expect(async () => {
    publishPilotMeasurement(pilotChannels.lower, 6.7);
    await expect(lower).toContainText(/6[,.]7 °C/, { timeout: 10_000 });
  }).toPass({ timeout: 60_000 });
  await expect(lower).toHaveAttribute("data-state", "current");
  await expect(status).toContainText("Наживо", { timeout: 30_000 });
  await expect(status.getByTestId("telemetry-status-technical")).toHaveCount(0);
  await page.screenshot({ path: path.join(evidenceDirectory, "issue-2158-overview-recovered-pc.png") });
});

test("«Поза роботою»: one cabinet's high/low flags leave the Overview for a declared time and return (#2239)", async ({
  page,
  request,
}) => {
  test.setTimeout(420_000);
  mkdirSync(evidenceDirectory, { recursive: true });
  const rowOf = (channelId: string) =>
    page.locator(`[data-testid="overview-sensor-row"][data-series-key*="${channelId}"]`);
  const deviationOf = (channelId: string) =>
    page.getByTestId("overview-deviation").and(page.locator(`[data-series-key*="${channelId}"]`));
  const groupOf = (channelId: string) =>
    page.getByTestId("overview-sensor-group").filter({ has: rowOf(channelId) });
  const upper = rowOf(pilotChannels.upper);
  const lower = rowOf(pilotChannels.lower);
  const upperNote = groupOf(pilotChannels.upper).getByTestId("overview-group-out-of-service");
  const lowerNote = groupOf(pilotChannels.lower).getByTestId("overview-group-out-of-service");
  // a fresh flagged reading of both pilot cabinets, as a controller reports it; repeated, because a reading
  // turns stale by its own contract while the scenario waits
  const publishFlagged = () => {
    publishPilotMeasurement(pilotChannels.upper, 12.4, "valid", "high");
    publishPilotMeasurement(pilotChannels.lower, -31.5, "valid", "low");
  };
  const openOverview = async () => {
    await page.goto(absoluteRoute("/"), { waitUntil: "domcontentloaded" });
    await expect(lower).toBeVisible({ timeout: 60_000 });
  };

  await page.setViewportSize({ width: 1366, height: 768 });
  await openOverview();

  // 1. Before: both cabinets are flagged, each with its words, its reading and a card in «Потребує уваги».
  await expect(async () => {
    publishFlagged();
    await expect(upper).toContainText("Вище межі", { timeout: 10_000 });
    await expect(lower).toContainText("Нижче межі", { timeout: 10_000 });
  }).toPass({ timeout: 90_000 });
  await expect(upper).toContainText(/12[,.]4 °C/);
  await expect(deviationOf(pilotChannels.upper)).toHaveCount(1);
  await expect(deviationOf(pilotChannels.lower)).toHaveCount(1);
  await expect(page.getByTestId("overview-group-out-of-service")).toHaveCount(0);

  // the cabinet of the upper sensor, by the link the Overview gives it
  const cabinetHref = await groupOf(pilotChannels.upper).getByRole("link").first().getAttribute("href");
  const cabinetId = decodeURIComponent(/\/refrigeration\/([^/?]+)/.exec(cabinetHref ?? "")?.[1] ?? "");
  expect(cabinetId).not.toBe("");
  const readCabinets = async () => {
    const response = await request.get(`${apiBaseUrl}/api/v1/equipment`);
    expect(response.status()).toBe(200);
    return (
      (await response.json()) as { items: Array<EquipmentPayload & { out_of_service_until?: string | null }> }
    ).items;
  };
  for (const item of await readCabinets()) expect(item.out_of_service_until ?? null).toBeNull();

  // 2. The operator declares «Поза роботою» for one hour on the cabinet screen.
  await page.goto(absoluteRoute(`/refrigeration/${encodeURIComponent(cabinetId)}`), {
    waitUntil: "domcontentloaded",
  });
  const passport = page.getByRole("button", { name: "Відкрити паспорт обладнання" });
  const banner = page.getByTestId("equipment-out-of-service-banner");
  await expect(passport).toBeVisible({ timeout: 60_000 });
  await expect(banner).toHaveCount(0);
  await passport.click();
  const panel = page.getByTestId("equipment-out-of-service");
  await expect(panel).toHaveAttribute("data-state", "inactive", { timeout: 60_000 });
  await panel.getByTestId("equipment-out-of-service-open").click();
  await expect(panel.getByTestId("equipment-out-of-service-submit")).toBeDisabled();
  await panel.getByTestId("equipment-out-of-service-preset").first().click();
  await expect(panel.getByTestId("equipment-out-of-service-preview")).toContainText("Режим діятиме до");
  await panel.getByTestId("equipment-out-of-service-submit").click();
  await expect(panel).toHaveAttribute("data-state", "active", { timeout: 30_000 });
  await expect(panel.getByTestId("equipment-out-of-service-status")).toContainText(
    /Поза роботою до (\d{2}\.\d{2}, )?\d{2}:\d{2}/,
  );
  await expect(panel.getByTestId("equipment-out-of-service-status")).toContainText(
    "сигнали «Вище межі» й «Нижче межі» цієї вітрини призупинено",
  );
  await page.screenshot({ path: path.join(evidenceDirectory, "issue-2239-cabinet-out-of-service-pc.png") });

  // only this cabinet carries the deadline, about an hour ahead; the other cabinets are untouched
  const declared = await readCabinets();
  const deadline = Date.parse(declared.find((item) => item.id === cabinetId)?.out_of_service_until ?? "");
  expect(deadline).toBeGreaterThan(Date.now() + 55 * 60_000);
  expect(deadline).toBeLessThan(Date.now() + 62 * 60_000);
  for (const item of declared.filter((entry) => entry.id !== cabinetId))
    expect(item.out_of_service_until ?? null).toBeNull();

  // 3. The Overview: the declared state stands with the cabinet; its «Вище межі» flag and card are gone, the
  //    reading is still there; the other cabinet keeps «Нижче межі» and its card.
  await openOverview();
  await expect(upperNote).toContainText(/поза роботою до (\d{2}\.\d{2}, )?\d{2}:\d{2}/i, {
    timeout: 60_000,
  });
  await expect(upperNote).toContainText("Сигнали «Вище межі» й «Нижче межі» цієї вітрини призупинено");
  await expect(lowerNote).toHaveCount(0);
  await expect(async () => {
    publishFlagged();
    await expect(upper).toContainText(/12[,.]4 °C/, { timeout: 10_000 });
    await expect(upper).toHaveAttribute("data-state", "current");
    await expect(lower).toContainText("Нижче межі", { timeout: 10_000 });
  }).toPass({ timeout: 90_000 });
  await expect(upper).not.toContainText("Вище межі");
  await expect(deviationOf(pilotChannels.upper)).toHaveCount(0);
  await expect(deviationOf(pilotChannels.lower)).toHaveCount(1);
  await page.screenshot({ path: path.join(evidenceDirectory, "issue-2239-overview-out-of-service-pc.png") });

  // a sensor fault of the paused cabinet is still shown and still asks for attention
  publishPilotMeasurement(pilotChannels.upper, 12.4, "sensor_error");
  await expect(upper).toHaveAttribute("data-state", "sensor_error", { timeout: 30_000 });
  await expect(upper).toContainText("Помилка датчика");
  await expect(deviationOf(pilotChannels.upper)).toHaveCount(1);
  await expect(upperNote).toBeVisible();

  // 4. A reload keeps the declared state: it lives on the server, not in the page.
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(upperNote).toBeVisible({ timeout: 60_000 });
  await expect(async () => {
    publishFlagged();
    await expect(upper).toContainText(/12[,.]4 °C/, { timeout: 10_000 });
    await expect(upper).toHaveAttribute("data-state", "current");
  }).toPass({ timeout: 90_000 });
  await expect(upper).not.toContainText("Вище межі");
  await expect(deviationOf(pilotChannels.upper)).toHaveCount(0);

  // 5. The cabinet screen names the declared window above the scheme; ending it there brings the flag and its
  //    card back.
  await page.goto(absoluteRoute(`/refrigeration/${encodeURIComponent(cabinetId)}`), {
    waitUntil: "domcontentloaded",
  });
  await expect(banner).toContainText(/Поза роботою до (\d{2}\.\d{2}, )?\d{2}:\d{2}/, { timeout: 60_000 });
  await banner.getByTestId("equipment-out-of-service-end").click();
  await expect(banner).toHaveCount(0, { timeout: 30_000 });
  await openOverview();
  await expect(async () => {
    publishFlagged();
    await expect(upper).toContainText("Вище межі", { timeout: 10_000 });
  }).toPass({ timeout: 90_000 });
  await expect(deviationOf(pilotChannels.upper)).toHaveCount(1);
  await expect(page.getByTestId("overview-group-out-of-service")).toHaveCount(0);

  // 6. The window ends by itself: a deadline a few seconds ahead, then no reload — the flag returns in the page
  //    that was already open.
  const current = await request.get(`${apiBaseUrl}/api/v1/equipment/${encodeURIComponent(cabinetId)}`);
  expect(current.status()).toBe(200);
  const soon = new Date(Date.now() + 45_000).toISOString();
  const brief = await request.put(
    `${apiBaseUrl}/api/v1/equipment/${encodeURIComponent(cabinetId)}/out-of-service`,
    {
      headers: { "If-Match": current.headers().etag, "X-Audit-Reason": "Browser acceptance: automatic end" },
      data: { until: soon },
    },
  );
  expect(brief.status()).toBe(200);
  // a deadline in the past and a stale version are refused, and change nothing
  const past = await request.put(
    `${apiBaseUrl}/api/v1/equipment/${encodeURIComponent(cabinetId)}/out-of-service`,
    {
      headers: { "If-Match": brief.headers().etag },
      data: { until: new Date(Date.now() - 1_000).toISOString() },
    },
  );
  expect(past.status()).toBe(422);
  const stale = await request.put(
    `${apiBaseUrl}/api/v1/equipment/${encodeURIComponent(cabinetId)}/out-of-service`,
    { headers: { "If-Match": current.headers().etag }, data: { until: null } },
  );
  expect(stale.status()).toBe(409);
  await openOverview();
  await expect(upperNote).toBeVisible({ timeout: 30_000 });
  publishFlagged();
  await expect(upperNote).toHaveCount(0, { timeout: 90_000 });
  await expect(async () => {
    publishFlagged();
    await expect(upper).toContainText("Вище межі", { timeout: 10_000 });
  }).toPass({ timeout: 60_000 });
  await expect(deviationOf(pilotChannels.upper)).toHaveCount(1);
  await expectNoDocumentOverflow(page, 1366);

  // leave the bench as the other scenarios expect it: ordinary readings without a flag
  publishPilotMeasurement(pilotChannels.upper, 5.5);
  publishPilotMeasurement(pilotChannels.lower, 6.5);
});

test("a denied session on a direct cabinet link offers account recovery without exposing the cabinet (#2365)", async ({
  page,
}) => {
  const destination = "/refrigeration/" + randomUUID();
  const equipmentRequests: string[] = [];
  page.on("request", (request) => {
    const pathname = new URL(request.url()).pathname;
    if (pathname.startsWith("/api/v1/equipment")) equipmentRequests.push(pathname);
  });
  // Inject a denial only in this isolated browser context. The real service
  // and the live cabinet acceptance cases keep their normal authentication.
  await page.route("**/api/v1/auth/session", async (route) => {
    await route.fulfill({
      status: 403,
      headers: { "access-control-allow-origin": new URL(webBaseUrl).origin },
      json: { detail: { code: "ACCESS_DENIED", message: "private diagnostic" } },
    });
  });
  await page.goto(absoluteRoute(destination));
  await expect(page.getByRole("heading", { name: "Доступ обмежено" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Змінити обліковий запис" })).toHaveAttribute(
    "href",
    "/login?returnTo=" + encodeURIComponent(destination),
  );
  await expect(page.locator("body")).not.toContainText(
    /private diagnostic|ACCESS_DENIED|HTTP status|Session API/i,
  );
  await expect(editor(page)).toHaveCount(0);
  expect(equipmentRequests).toEqual([]);
});
