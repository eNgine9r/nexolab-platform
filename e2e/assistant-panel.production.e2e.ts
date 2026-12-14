import { expect, test, type Browser, type BrowserContext } from "@playwright/test";

/**
 * #2441 (AI UX): the «AI Асистент» launcher and side panel on authorised pages of the production build, with the
 * assistant switch on as on the installation. Synthetic acceptance stack and the viewer's own session; the cabinet A → B
 * context switch and «no read before a question» are covered with synthetic fixtures in
 * `src/components/assistant/assistant-launcher.test.tsx`.
 */

const organizationId = requiredEnvironment("NEXOLAB_DASHBOARD_ORGANIZATION_ID");
const viewerToken = requiredEnvironment("NEXOLAB_DASHBOARD_VIEWER_TOKEN");

function requiredEnvironment(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is required for the assistant panel acceptance`);
  return value;
}

async function signedIn(
  browser: Browser,
  viewport?: { width: number; height: number },
): Promise<BrowserContext> {
  const context = await browser.newContext(viewport ? { viewport } : {});
  await context.addInitScript(
    ({ accessToken, organization }) => {
      if (window.location.protocol === "about:") return;
      window.sessionStorage.setItem("nexolab.acceptance.access-token", accessToken);
      window.sessionStorage.setItem("nexolab.acceptance.organization-id", organization);
    },
    { accessToken: viewerToken, organization: organizationId },
  );
  return context;
}

test.describe("AI Асистент on every authorised page (#2441)", () => {
  test("is on authorised routes, not on sign-in, and keeps the page's navigation", async ({ browser }) => {
    const context = await signedIn(browser);
    const page = await context.newPage();
    for (const [route, chip] of [
      ["/", "Огляд"],
      ["/live", "Графіки"],
      ["/alerts", "Тривоги"],
      ["/refrigeration", "Холодильне обладнання"],
      ["/settings", "Налаштування"],
    ] as const) {
      await page.goto(route, { waitUntil: "domcontentloaded" });
      const launcher = page.getByTestId("assistant-launcher");
      await expect(launcher, route).toBeVisible({ timeout: 30_000 });
      await launcher.click();
      const panel = page.getByTestId("assistant-panel");
      await expect(panel, route).toBeVisible();
      await expect(page.getByTestId("assistant-context"), route).toContainText(chip);
      // Escape closes it and focus returns to the launcher
      await page.keyboard.press("Escape");
      await expect(panel, route).toBeHidden();
      await expect(launcher, route).toBeFocused();
    }
    await page.goto("/login", { waitUntil: "domcontentloaded" });
    await expect(page.getByTestId("assistant-launcher")).toHaveCount(0);
    await context.close();
  });

  test("answers from the panel with the viewer's own access and labels the source", async ({ browser }) => {
    const context = await signedIn(browser);
    const page = await context.newPage();
    const assistantReads: string[] = [];
    page.on("request", (request) => {
      const url = new URL(request.url());
      if (url.pathname === "/api/v1/alerts") {
        assistantReads.push(
          `${request.method()} ${request.headers().authorization?.startsWith("Bearer ") ? "bearer" : "none"}`,
        );
      }
    });
    await page.goto("/settings", { waitUntil: "domcontentloaded" });
    await page.getByTestId("assistant-launcher").click();
    await expect(page.getByTestId("assistant-panel")).toBeVisible();
    await page.getByLabel("Запитання").fill("Які зараз активні тривоги?");
    await page.getByRole("button", { name: "Надіслати" }).click();
    const entry = page.getByTestId("assistant-panel-entry").last();
    await expect(entry.getByText("Асистент читає дані…")).toBeHidden({ timeout: 30_000 });
    await expect(entry).not.toContainText("Асистент читає дані");
    // the journal is read with the viewer's own bearer token, GET only
    expect(assistantReads.length).toBeGreaterThan(0);
    expect(new Set(assistantReads)).toEqual(new Set(["GET bearer"]));
    await expect(page.getByTestId("assistant-panel-status")).toContainText("без мовної моделі");
    await context.close();
  });

  test("fits a phone: full-width panel, no horizontal scroll, keyboard input", async ({ browser }) => {
    const context = await signedIn(browser, { width: 390, height: 844 });
    const page = await context.newPage();
    await page.goto("/", { waitUntil: "domcontentloaded" });
    const launcher = page.getByTestId("assistant-launcher");
    await expect(launcher).toBeVisible({ timeout: 30_000 });
    await launcher.click();
    const panel = page.getByTestId("assistant-panel");
    await expect(panel).toBeVisible();
    const box = await panel.boundingBox();
    expect(box?.width ?? 0).toBeGreaterThanOrEqual(380);
    const overflow = await page.evaluate(
      () => document.scrollingElement!.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(1);
    await expect(page.getByLabel("Запитання")).toBeFocused();
    await page.keyboard.type("Які зараз активні тривоги?");
    await expect(page.getByRole("button", { name: "Надіслати" })).toBeEnabled();
    await page.getByRole("button", { name: "Закрити AI Асистента" }).click();
    await expect(panel).toBeHidden();
    await context.close();
  });
});
