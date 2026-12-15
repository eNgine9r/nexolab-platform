import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { expect, test, type APIRequestContext, type BrowserContext, type Page } from "@playwright/test";

// #2505: the whole path an operator walks, in the real interface, over one HTTPS address:
// open a chart, sign in once with «Запам’ятати цей пристрій», close the browser, open the same link.
// Each project is another browser build. A phone project is an emulated phone, not a handset.

const entry = requiredEnvironment("NEXOLAB_LOCAL_AUTH_HTTPS_URL");
const password = requiredEnvironment("NEXOLAB_LOCAL_AUTH_PASSWORD");
const accounts = {
  viewer: requiredEnvironment("NEXOLAB_LOCAL_AUTH_VIEWER_USERNAME"),
  operator: requiredEnvironment("NEXOLAB_LOCAL_AUTH_OPERATOR_USERNAME"),
};

const CHART = "/live?workspace=explorer&range=24h";
const DEVICE_COOKIE = "__Host-nexolab_device";
const THIRTY_DAYS_SECONDS = 30 * 24 * 60 * 60;

type EntryState = {
  apiDown: boolean;
  dropDeviceCookie: boolean;
  olderService: boolean;
  restoreRequests: number;
  restoreWithCookie: number;
  liveStreams: number;
};

type Profile = {
  viewport: { width: number; height: number } | null;
  userAgent: string | undefined;
  isMobile: boolean;
  hasTouch: boolean;
  deviceScaleFactor: number | undefined;
};

function requiredEnvironment(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is required for the trusted-browser acceptance.`);
  return value;
}

async function entryState(request: APIRequestContext, change?: Partial<EntryState>): Promise<EntryState> {
  const response = change
    ? await request.post(`${entry}/__entry/state`, { data: change })
    : await request.get(`${entry}/__entry/state`);
  expect(response.ok()).toBe(true);
  return (await response.json()) as EntryState;
}

function addressOf(page: Page): string {
  const url = new URL(page.url());
  return `${url.pathname}${url.search}${url.hash}`;
}

async function expectChartOpen(page: Page, timeout = 30_000): Promise<void> {
  await expect(page.getByLabel("Вийти з NEXOLAB")).toBeVisible({ timeout });
  expect(addressOf(page)).toBe(CHART);
  await expect(page.getByRole("link", { name: "Увійти", exact: true })).toHaveCount(0);
}

async function deviceCookie(context: BrowserContext) {
  return (await context.cookies(entry)).find((cookie) => cookie.name === DEVICE_COOKIE);
}

async function firstPage(context: BrowserContext): Promise<Page> {
  return context.pages()[0] ?? (await context.newPage());
}

/** Sign in on the form the gate links to. The choice is made with the keyboard or with a finger. */
async function signIn(page: Page, username: string, remember: boolean, touch: boolean): Promise<void> {
  await page.getByLabel("Логін або email", { exact: true }).fill(username);
  await page.getByLabel("Пароль", { exact: true }).fill(password);
  const choice = page.getByRole("checkbox", { name: /Запам’ятати цей пристрій на 30 днів/ });
  await expect(choice).toBeVisible();
  await expect(choice).toBeEnabled();
  // Off unless the operator asks.
  await expect(choice).not.toBeChecked();
  await expect(page.getByText("Вмикайте лише на особистому ПК або телефоні.")).toBeVisible();
  if (remember) {
    if (touch) {
      await choice.tap();
    } else {
      await choice.focus();
      await page.keyboard.press("Space");
    }
    await expect(choice).toBeChecked();
  }
  const submit = page.getByRole("button", { name: "Увійти", exact: true });
  if (touch) await submit.tap();
  else await submit.click();
}

// One worker runs these in order. A failure in one must not hide the result of the others.

test.beforeEach(async ({ request }) => {
  await entryState(request, { apiDown: false, dropDeviceCookie: false, olderService: false });
});

test.afterEach(async ({ request }) => {
  await entryState(request, { apiDown: false, dropDeviceCookie: false, olderService: false });
});

test("a remembered browser reopens the same chart after it was closed, through an outage and until sign-out", async ({
  playwright,
  browserName,
  request,
  viewport,
  userAgent,
  isMobile,
  hasTouch,
  deviceScaleFactor,
}) => {
  test.setTimeout(360_000);
  const profile: Profile = { viewport, userAgent, isMobile, hasTouch, deviceScaleFactor };
  const directory = mkdtempSync(path.join(os.tmpdir(), "nexolab-remembered-browser-"));
  const open = () =>
    playwright[browserName].launchPersistentContext(directory, {
      ...profile,
      baseURL: entry,
      ignoreHTTPSErrors: true,
    });

  let context = await open();
  try {
    // Friday: the link to the chart, one sign-in, the choice made once.
    let page = await firstPage(context);
    await page.goto(CHART, { waitUntil: "domcontentloaded" });
    const gateLink = page.getByRole("link", { name: "Увійти", exact: true });
    await expect(gateLink).toHaveAttribute("href", `/login?returnTo=${encodeURIComponent(CHART)}`);
    if (hasTouch) await gateLink.tap();
    else await gateLink.click();
    await signIn(page, accounts.operator, true, hasTouch);
    await expectChartOpen(page);

    const issued = await deviceCookie(context);
    expect(issued).toMatchObject({
      domain: "127.0.0.1",
      path: "/",
      httpOnly: true,
      secure: true,
      sameSite: "Strict",
    });
    const lifetime = (issued?.expires ?? 0) - Date.now() / 1000;
    expect(lifetime).toBeGreaterThan(THIRTY_DAYS_SECONDS - 300);
    expect(lifetime).toBeLessThanOrEqual(THIRTY_DAYS_SECONDS + 5);
    const secret = issued?.value.split(".")[2] ?? "";
    expect(secret.length).toBeGreaterThanOrEqual(43);
    // The secret is out of reach of any script: not in cookies it can read, not in web storage.
    const exposed = await page.evaluate((value) => {
      const stores = [window.localStorage, window.sessionStorage].map((store) =>
        JSON.stringify(Object.entries(store)),
      );
      return document.cookie.includes("nexolab_device") || stores.some((text) => text.includes(value));
    }, secret);
    expect(exposed).toBe(false);

    // «Мої пристрої» shows this browser once, marked as the current one.
    const devicesButton = page.getByRole("button", { name: "Мої пристрої", exact: true });
    if (hasTouch) await devicesButton.tap();
    else {
      await devicesButton.focus();
      await page.keyboard.press("Enter");
    }
    const devices = page.getByRole("dialog", { name: "Мої пристрої" });
    await expect(devices.getByText("Цей пристрій", { exact: true })).toHaveCount(1);
    await expect(devices.getByText(/Запам’ятати пристрій можна лише за адресою з HTTPS/)).toHaveCount(0);
    await devices.getByLabel("Закрити список пристроїв").click();
    await expect(devices).toBeHidden();

    // The browser process ends. Nothing of the short session is left: it lived in the tab.
    await context.close();
    const before = await entryState(request);

    // Monday: the same link. No form, not even for a moment, and the same chart with its parameters.
    context = await open();
    page = await firstPage(context);
    const visitedLogin: string[] = [];
    page.on("framenavigated", (frame) => {
      if (frame === page.mainFrame() && new URL(frame.url()).pathname.startsWith("/login")) {
        visitedLogin.push(frame.url());
      }
    });
    await page.goto(CHART, { waitUntil: "domcontentloaded" });
    await expectChartOpen(page);
    expect(visitedLogin).toEqual([]);
    const restored = await entryState(request);
    expect(restored.restoreWithCookie).toBeGreaterThan(before.restoreWithCookie);
    // One rotation: a new secret, the same deadline. Use does not extend the trust.
    const rotated = await deviceCookie(context);
    expect(rotated?.value).not.toBe(issued?.value);
    expect(Math.abs((rotated?.expires ?? 0) - (issued?.expires ?? 0))).toBeLessThan(120);
    // The page holds a fresh short session again, and one live stream goes through the same address.
    expect(
      await page.evaluate(() => window.sessionStorage.getItem("nexolab.local-auth.refresh-token")),
    ).toBeTruthy();
    await expect
      .poll(async () => (await entryState(request)).liveStreams)
      .toBeGreaterThan(before.liveStreams);

    // A second tab of the same browser joins without another sign-in and without another rotation.
    const second = await context.newPage();
    await second.goto(CHART, { waitUntil: "domcontentloaded" });
    await expectChartOpen(second);
    expect((await deviceCookie(context))?.value).toBe(rotated?.value);
    await second.close();
    await context.close();

    // The service is restarting when the browser opens next: no form, the trust is kept, and the page
    // recovers by itself as soon as the API answers again.
    await entryState(request, { apiDown: true });
    context = await open();
    page = await firstPage(context);
    await page.goto(CHART, { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("heading", { name: "Немає зв’язку" })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole("button", { name: "Спробувати ще раз" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Увійти", exact: true })).toHaveCount(0);
    expect(addressOf(page)).toBe(CHART);
    expect(await deviceCookie(context)).toBeTruthy();
    await entryState(request, { apiDown: false });
    await expectChartOpen(page, 60_000);

    // «Вийти» on this browser ends its trust too. The same link then asks for a sign-in, and so does
    // the browser's Back button.
    const signOut = page.getByLabel("Вийти з NEXOLAB");
    if (hasTouch) await signOut.tap();
    else await signOut.click();
    await expect.poll(async () => Boolean(await deviceCookie(context))).toBe(false);
    // Sign-out leaves the operator on the sign-in form.
    await expect(page.getByRole("heading", { name: "Вхід оператора" })).toBeVisible();
    expect(new URL(page.url()).pathname).toBe("/login");
    await page.goto(CHART, { waitUntil: "domcontentloaded" });
    const signInAgain = page.getByRole("link", { name: "Увійти", exact: true });
    await expect(signInAgain).toBeVisible();
    if (hasTouch) await signInAgain.tap();
    else await signInAgain.click();
    await expect(page.getByRole("heading", { name: "Вхід оператора" })).toBeVisible();
    await page.goBack({ waitUntil: "domcontentloaded" });
    await expect(page.getByRole("link", { name: "Увійти", exact: true })).toBeVisible();
    await expect(page.getByLabel("Вийти з NEXOLAB")).toHaveCount(0);
    expect(addressOf(page)).toBe(CHART);
    await context.close();

    context = await open();
    page = await firstPage(context);
    await page.goto(CHART, { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("link", { name: "Увійти", exact: true })).toHaveAttribute(
      "href",
      `/login?returnTo=${encodeURIComponent(CHART)}`,
    );
    await expect(page.getByLabel("Вийти з NEXOLAB")).toHaveCount(0);
  } finally {
    await context.close().catch(() => undefined);
  }
});

test("nothing is remembered without the choice, and a private window leaves nothing behind", async ({
  browser,
  hasTouch,
}) => {
  // A browser context is a private window: nothing of it is written to a profile.
  for (const remember of [false, true]) {
    const first = await browser.newContext({ ignoreHTTPSErrors: true, baseURL: entry });
    try {
      const page = await first.newPage();
      await page.goto(`/login?returnTo=${encodeURIComponent(CHART)}`, { waitUntil: "domcontentloaded" });
      await signIn(page, accounts.viewer, remember, hasTouch);
      await expectChartOpen(page);
      expect(Boolean(await deviceCookie(first))).toBe(remember);
    } finally {
      await first.close();
    }

    const next = await browser.newContext({ ignoreHTTPSErrors: true, baseURL: entry });
    try {
      const page = await next.newPage();
      await page.goto(CHART, { waitUntil: "domcontentloaded" });
      await expect(page.getByRole("link", { name: "Увійти", exact: true })).toBeVisible();
      await expect(page.getByLabel("Вийти з NEXOLAB")).toHaveCount(0);
      expect(await deviceCookie(next)).toBeUndefined();
    } finally {
      await next.close();
    }
  }
});

test("a browser that does not keep the cookie is told so and is asked to sign in next time", async ({
  browser,
  request,
  hasTouch,
}) => {
  // Staged at the entry: the cookie never reaches the browser. A browser's own blocking setting is
  // not exercised here.
  await entryState(request, { dropDeviceCookie: true });
  const context = await browser.newContext({ ignoreHTTPSErrors: true, baseURL: entry });
  try {
    const page = await context.newPage();
    await page.goto(`/login?returnTo=${encodeURIComponent(CHART)}`, { waitUntil: "domcontentloaded" });
    await signIn(page, accounts.viewer, true, hasTouch);
    await expect(page.getByRole("heading", { name: "Вхід виконано" })).toBeVisible();
    await expect(
      page.getByText("Браузер не зберіг позначку довіреного пристрою, бо cookie заблоковано.", {
        exact: false,
      }),
    ).toBeVisible();
    expect(await deviceCookie(context)).toBeUndefined();
    const proceed = page.getByRole("button", { name: "Продовжити", exact: true });
    if (hasTouch) await proceed.tap();
    else await proceed.click();
    // Signed in for this visit only.
    await expectChartOpen(page);

    await entryState(request, { dropDeviceCookie: false });
    await page.evaluate(() => window.sessionStorage.clear());
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.getByRole("link", { name: "Увійти", exact: true })).toBeVisible();
    // The server keeps no trust for a browser that never confirmed the cookie.
    const reply = await page.evaluate(async () => {
      const response = await fetch("/api/v1/auth/device/restore", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      });
      return response.status;
    });
    expect(reply).toBe(401);
  } finally {
    await context.close();
  }
});

test("a service released before this feature keeps the ordinary sign-in and loses nothing", async ({
  browser,
  request,
  hasTouch,
}) => {
  // The first release on site may be the interface alone. Staged at the entry: the device routes
  // answer 404, as they do on the service installed there. Its other answers are not replayed.
  await entryState(request, { olderService: true });
  const before = await entryState(request);
  const context = await browser.newContext({ ignoreHTTPSErrors: true, baseURL: entry });
  try {
    const page = await context.newPage();
    const policy = page.waitForResponse((reply) => reply.url().endsWith("/api/v1/auth/device/policy"));
    await page.goto(`/login?returnTo=${encodeURIComponent(CHART)}`, { waitUntil: "domcontentloaded" });
    expect((await policy).status()).toBe(404);
    // No choice is offered, and no reason is shown for something this server never had.
    await page.getByLabel("Логін або email", { exact: true }).fill(accounts.viewer);
    await page.getByLabel("Пароль", { exact: true }).fill(password);
    await expect(page.getByRole("checkbox")).toHaveCount(0);
    await expect(page.getByText(/Запам’ятати цей пристрій/)).toHaveCount(0);
    const submit = page.getByRole("button", { name: "Увійти", exact: true });
    if (hasTouch) await submit.tap();
    else await submit.click();
    await expectChartOpen(page);
    expect(await deviceCookie(context)).toBeUndefined();

    // The device list says so plainly and does not break the page.
    const devicesButton = page.getByRole("button", { name: "Мої пристрої", exact: true });
    if (hasTouch) await devicesButton.tap();
    else await devicesButton.click();
    const devices = page.getByRole("dialog", { name: "Мої пристрої" });
    await expect(devices.getByText("Список пристроїв на цьому сервері ще недоступний.")).toBeVisible();
    await devices.getByLabel("Закрити список пристроїв").click();
    await expect(devices).toHaveCount(0);

    // A reload keeps the session of this tab, and sign-out ends it as before.
    await page.reload({ waitUntil: "domcontentloaded" });
    await expectChartOpen(page);
    const signOut = page.getByLabel("Вийти з NEXOLAB");
    if (hasTouch) await signOut.tap();
    else await signOut.click();
    await expect(page.getByRole("heading", { name: "Вхід оператора" })).toBeVisible();
    await page.goto(CHART, { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("link", { name: "Увійти", exact: true })).toBeVisible();
    await expect(page.getByLabel("Вийти з NEXOLAB")).toHaveCount(0);
    // Nothing asked this server to restore anyone.
    expect((await entryState(request)).restoreRequests).toBe(before.restoreRequests);
  } finally {
    await context.close();
  }
});
