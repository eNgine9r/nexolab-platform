import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import http from "node:http";
import https from "node:https";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";

import { chromium, devices, expect, test, type Browser, type Page } from "@playwright/test";

const apiBaseUrl = requiredEnvironment("NEXT_PUBLIC_NEXOLAB_API_BASE_URL");
const organizationId = requiredEnvironment("NEXOLAB_LOCAL_AUTH_ORGANIZATION_ID");
const password = requiredEnvironment("NEXOLAB_LOCAL_AUTH_PASSWORD");
const evidenceDirectory = process.env.NEXOLAB_LOCAL_AUTH_EVIDENCE_DIR ?? "local-auth-acceptance-evidence";

const accounts = {
  viewer: requiredEnvironment("NEXOLAB_LOCAL_AUTH_VIEWER_USERNAME"),
  operator: requiredEnvironment("NEXOLAB_LOCAL_AUTH_OPERATOR_USERNAME"),
  administrator: requiredEnvironment("NEXOLAB_LOCAL_AUTH_ADMIN_USERNAME"),
};

type RoleName = keyof typeof accounts;

type BrowserLogin = {
  page: Page;
  accessToken: string;
  refreshToken: string;
};

function apiHeaders(accessToken: string): Record<string, string> {
  return {
    Authorization: `Bearer ${accessToken}`,
    "X-Organization-ID": organizationId,
    Accept: "application/json",
  };
}

async function loginWithCredentials(
  browser: Browser,
  username: string,
  accountPassword: string,
): Promise<BrowserLogin> {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto("/login", { waitUntil: "networkidle" });
  await page.getByLabel("Логін або email").fill(username);
  await page.getByLabel("Пароль", { exact: true }).fill(accountPassword);
  await page.getByRole("button", { name: "Увійти" }).click();
  await expect(page).not.toHaveURL(/\/login(?:\?|$)/);
  await expect(page.getByLabel("Вийти з NEXOLAB")).toBeVisible();

  const storage = await page.evaluate(() => ({
    accessToken: window.sessionStorage.getItem("nexolab.local-auth.access-token"),
    refreshToken: window.sessionStorage.getItem("nexolab.local-auth.refresh-token"),
    browserSessionBinding: window.localStorage.getItem("nexolab.local-auth.browser-session-binding"),
    localAuthPersistentKeys: Object.keys(window.localStorage)
      .filter((key) => key.startsWith("nexolab.local-auth."))
      .sort(),
  }));
  expect(storage.accessToken).toBeTruthy();
  expect(storage.refreshToken).toBeTruthy();
  expect(storage.localAuthPersistentKeys).toEqual(["nexolab.local-auth.browser-session-binding"]);
  expect(storage.browserSessionBinding).toBeTruthy();
  const binding = JSON.parse(storage.browserSessionBinding as string) as {
    subject?: unknown;
    sessionId?: unknown;
  };
  expect(typeof binding.subject).toBe("string");
  expect(typeof binding.sessionId).toBe("string");
  return {
    page,
    accessToken: storage.accessToken as string,
    refreshToken: storage.refreshToken as string,
  };
}

async function loginThroughBrowser(browser: Browser, role: RoleName): Promise<BrowserLogin> {
  return loginWithCredentials(browser, accounts[role], password);
}

test("authenticates local viewer, operator and administrator without an external identity service", async ({
  browser,
}) => {
  mkdirSync(evidenceDirectory, { recursive: true });
  const roleEvidence: Record<string, unknown> = {};

  for (const role of ["viewer", "operator", "administrator"] as const) {
    await test.step(`verify ${role} browser login and server session`, async () => {
      const { page, accessToken } = await loginThroughBrowser(browser, role);
      try {
        const sessionResponse = await page.request.get(`${apiBaseUrl}/api/v1/auth/session`, {
          headers: apiHeaders(accessToken),
        });
        expect(sessionResponse.status()).toBe(200);
        const session = (await sessionResponse.json()) as {
          identity: { provider: string; subject: string };
          memberships: Array<{
            organization_id: string;
            roles: string[];
            permissions: string[];
          }>;
        };
        expect(session.identity.provider).toBe("nexolab-local");
        expect(session.memberships).toHaveLength(1);
        expect(session.memberships[0]?.organization_id).toBe(organizationId);
        expect(session.memberships[0]?.roles).toContain(role);

        const auditResponse = await page.request.get(`${apiBaseUrl}/api/v1/audit/events`, {
          headers: apiHeaders(accessToken),
        });
        if (role === "administrator") {
          expect(auditResponse.status()).toBe(200);
          expect(session.memberships[0]?.permissions).toContain("audit.read");
        } else {
          expect(auditResponse.status()).toBe(403);
          expect(session.memberships[0]?.permissions).not.toContain("audit.read");
        }
        if (role === "operator") {
          expect(session.memberships[0]?.permissions).toContain("layout.draft.edit");
        }
        if (role === "viewer") {
          expect(session.memberships[0]?.permissions).not.toContain("layout.draft.edit");
        }

        roleEvidence[role] = {
          provider: session.identity.provider,
          subject: session.identity.subject,
          roles: session.memberships[0]?.roles,
          audit_status: auditResponse.status(),
        };
      } finally {
        await page.context().close();
      }
    });
  }

  writeFileSync(
    path.join(evidenceDirectory, "browser-role-evidence.json"),
    `${JSON.stringify(roleEvidence, null, 2)}\n`,
    { encoding: "utf-8", mode: 0o600 },
  );
});

test("shares the explicit local browser session with a new same-origin tab", async ({ browser }) => {
  const { page } = await loginThroughBrowser(browser, "viewer");
  const secondPage = await page.context().newPage();
  try {
    await secondPage.goto("/", { waitUntil: "networkidle" });
    await expect(secondPage).not.toHaveURL(/\/login(?:\?|$)/);
    await expect(secondPage.getByLabel("Вийти з NEXOLAB")).toBeVisible();

    const adopted = await secondPage.evaluate(() => ({
      accessToken: window.sessionStorage.getItem("nexolab.local-auth.access-token"),
      refreshToken: window.sessionStorage.getItem("nexolab.local-auth.refresh-token"),
      browserSessionBinding: window.localStorage.getItem("nexolab.local-auth.browser-session-binding"),
    }));
    expect(adopted.accessToken).toBeTruthy();
    expect(adopted.refreshToken).toBeTruthy();
    expect(adopted.browserSessionBinding).toBeTruthy();

    await secondPage.reload({ waitUntil: "networkidle" });
    await expect(secondPage.getByLabel("Вийти з NEXOLAB")).toBeVisible();

    await page.getByLabel("Вийти з NEXOLAB").click();
    await expect
      .poll(() =>
        secondPage.evaluate(() => ({
          accessToken: window.sessionStorage.getItem("nexolab.local-auth.access-token"),
          refreshToken: window.sessionStorage.getItem("nexolab.local-auth.refresh-token"),
        })),
      )
      .toEqual({ accessToken: null, refreshToken: null });
  } finally {
    await page.context().close();
  }
});

test("administrator provisions every product role with bounded server-side access", async ({ browser }) => {
  mkdirSync(evidenceDirectory, { recursive: true });
  const username = "issue385.engineer";
  const { page: adminPage, accessToken: adminToken } = await loginThroughBrowser(browser, "administrator");
  try {
    await adminPage.goto("/settings/users", { waitUntil: "networkidle" });
    await expect(adminPage.getByRole("heading", { name: "Користувачі та права" })).toBeVisible();
    const adminSession = await adminPage.request.get(`${apiBaseUrl}/api/v1/auth/session`, {
      headers: apiHeaders(adminToken),
    });
    expect(adminSession.status()).toBe(200);
    const adminPermissions = (await adminSession.json()).memberships[0]?.permissions as string[];
    expect(adminPermissions).toContain("memberships.manage");
    expect(adminPermissions).toContain("project_versions.manage");
    await adminPage.getByRole("button", { name: "Новий користувач" }).click();

    const createPanel = adminPage
      .getByRole("heading", { name: "Створити локального користувача" })
      .locator("..");
    await createPanel.getByLabel("Логін").fill(username);
    await createPanel.getByLabel("Ім’я").fill("Issue 385 Engineer");
    await createPanel.getByLabel("Початковий пароль").fill(password);
    await createPanel.getByRole("combobox", { name: "Роль", exact: true }).selectOption("engineer");
    await createPanel.getByRole("checkbox", { name: /Огляд/ }).check();
    await createPanel.getByRole("checkbox", { name: /Перегляд телеметрії/ }).check();
    await createPanel.getByRole("button", { name: "Створити" }).click();

    await expect(adminPage.getByText(`Користувача ${username} створено.`)).toBeVisible();
    await expect(adminPage.getByRole("heading", { name: "Issue 385 Engineer", exact: true })).toBeVisible();

    for (const fixture of [
      {
        username: "issue385.manager",
        role: "laboratory_manager",
        permissions: ["dashboard.read", "reports.read"],
      },
      {
        username: "issue385.technician",
        role: "laboratory_technician",
        permissions: ["telemetry.read"],
      },
    ]) {
      const created = await adminPage.request.post(`${apiBaseUrl}/api/v1/admin/users`, {
        headers: apiHeaders(adminToken),
        data: {
          username: fixture.username,
          password,
          display_name: `Issue 385 ${fixture.role}`,
          role: fixture.role,
          permissions: fixture.permissions,
          reason: "deterministic local-auth production acceptance",
        },
      });
      expect(created.status()).toBe(201);
      const payload = await created.json();
      expect(payload.role).toBe(fixture.role);
      expect(payload.effective_permissions).toEqual(fixture.permissions);
      expect(JSON.stringify(payload)).not.toContain(password);
    }
  } finally {
    await adminPage.context().close();
  }

  for (const fixture of [
    {
      username: "issue385.manager",
      role: "laboratory_manager",
      permissions: ["dashboard.read", "reports.read"],
    },
    {
      username: "issue385.technician",
      role: "laboratory_technician",
      permissions: ["telemetry.read"],
    },
  ]) {
    const { page, accessToken } = await loginWithCredentials(browser, fixture.username, password);
    try {
      const session = await page.request.get(`${apiBaseUrl}/api/v1/auth/session`, {
        headers: apiHeaders(accessToken),
      });
      expect(session.status()).toBe(200);
      expect((await session.json()).memberships[0]).toMatchObject({
        roles: [fixture.role],
        permissions: fixture.permissions,
      });
      const denied = await page.request.get(`${apiBaseUrl}/api/v1/admin/users`, {
        headers: apiHeaders(accessToken),
      });
      expect(denied.status()).toBe(403);
    } finally {
      await page.context().close();
    }
  }

  const { page: engineerPage, accessToken } = await loginWithCredentials(browser, username, password);
  try {
    const sessionResponse = await engineerPage.request.get(`${apiBaseUrl}/api/v1/auth/session`, {
      headers: apiHeaders(accessToken),
    });
    expect(sessionResponse.status()).toBe(200);
    const session = (await sessionResponse.json()) as {
      memberships: Array<{ roles: string[]; permissions: string[] }>;
    };
    expect(session.memberships[0]?.roles).toEqual(["engineer"]);
    expect(session.memberships[0]?.permissions).toEqual(["dashboard.read", "telemetry.read"]);

    const adminApiResponse = await engineerPage.request.get(`${apiBaseUrl}/api/v1/admin/users`, {
      headers: apiHeaders(accessToken),
    });
    expect(adminApiResponse.status()).toBe(403);

    await engineerPage.goto("/settings/users", { waitUntil: "networkidle" });
    await expect(engineerPage.getByRole("heading", { name: "Доступ заборонено" })).toBeVisible();
  } finally {
    await engineerPage.context().close();
  }

  writeFileSync(
    path.join(evidenceDirectory, "user-admin-evidence.json"),
    `${JSON.stringify(
      {
        username,
        role: "engineer",
        permissions: ["dashboard.read", "telemetry.read"],
        non_admin_admin_api_status: 403,
      },
      null,
      2,
    )}\n`,
    { encoding: "utf-8", mode: 0o600 },
  );
});

test("revokes sessions across access and account lifecycle changes", async ({ browser }) => {
  test.setTimeout(300_000);
  mkdirSync(evidenceDirectory, { recursive: true });
  const replacementPassword = `Reset-${password}`;
  const { page: adminPage, accessToken: adminToken } = await loginThroughBrowser(browser, "administrator");
  const lifecycleEvidence: Record<string, unknown> = {};

  try {
    const usersResponse = await adminPage.request.get(`${apiBaseUrl}/api/v1/admin/users`, {
      headers: apiHeaders(adminToken),
    });
    expect(usersResponse.status()).toBe(200);
    const users = (await usersResponse.json()) as {
      items: Array<{ id: string; username: string; role: string; is_active: boolean }>;
    };
    const engineer = users.items.find((item) => item.username === "issue385.engineer");
    const administrator = users.items.find((item) => item.username === accounts.administrator);
    expect(engineer).toBeTruthy();
    expect(administrator).toBeTruthy();

    let engineerLogin = await loginWithCredentials(browser, "issue385.engineer", password);
    const permissionsChanged = await adminPage.request.put(
      `${apiBaseUrl}/api/v1/admin/users/${engineer?.id}/permissions`,
      {
        headers: apiHeaders(adminToken),
        data: {
          permissions: ["dashboard.read", "nodes.read"],
          reason: "local production acceptance permission change",
        },
      },
    );
    expect(permissionsChanged.status()).toBe(200);
    expect((await permissionsChanged.json()).effective_permissions).toEqual(["dashboard.read", "nodes.read"]);
    expect(
      (
        await engineerLogin.page.request.get(`${apiBaseUrl}/api/v1/auth/session`, {
          headers: apiHeaders(engineerLogin.accessToken),
        })
      ).status(),
    ).toBe(401);
    expect(
      (
        await engineerLogin.page.request.post(`${apiBaseUrl}/api/v1/auth/local/refresh`, {
          data: { refresh_token: engineerLogin.refreshToken },
        })
      ).status(),
    ).toBe(401);
    await engineerLogin.page.context().close();

    engineerLogin = await loginWithCredentials(browser, "issue385.engineer", password);
    const updatedSession = await engineerLogin.page.request.get(`${apiBaseUrl}/api/v1/auth/session`, {
      headers: apiHeaders(engineerLogin.accessToken),
    });
    expect(updatedSession.status()).toBe(200);
    expect((await updatedSession.json()).memberships[0]?.permissions).toEqual([
      "dashboard.read",
      "nodes.read",
    ]);

    const roleChanged = await adminPage.request.patch(`${apiBaseUrl}/api/v1/admin/users/${engineer?.id}`, {
      headers: apiHeaders(adminToken),
      data: {
        role: "laboratory_technician",
        reason: "local production acceptance role change",
      },
    });
    expect(roleChanged.status()).toBe(200);
    expect((await roleChanged.json()).role).toBe("laboratory_technician");
    expect(
      (
        await engineerLogin.page.request.get(`${apiBaseUrl}/api/v1/auth/session`, {
          headers: apiHeaders(engineerLogin.accessToken),
        })
      ).status(),
    ).toBe(401);
    await engineerLogin.page.context().close();

    engineerLogin = await loginWithCredentials(browser, "issue385.engineer", password);
    const deactivated = await adminPage.request.patch(`${apiBaseUrl}/api/v1/admin/users/${engineer?.id}`, {
      headers: apiHeaders(adminToken),
      data: { is_active: false, reason: "local production acceptance deactivation" },
    });
    expect(deactivated.status()).toBe(200);
    expect((await deactivated.json()).is_active).toBe(false);
    expect(
      (
        await engineerLogin.page.request.get(`${apiBaseUrl}/api/v1/auth/session`, {
          headers: apiHeaders(engineerLogin.accessToken),
        })
      ).status(),
    ).toBe(401);
    expect(
      (
        await engineerLogin.page.request.post(`${apiBaseUrl}/api/v1/auth/local/refresh`, {
          data: { refresh_token: engineerLogin.refreshToken },
        })
      ).status(),
    ).toBe(401);
    await engineerLogin.page.context().close();
    const inactiveLogin = await adminPage.request.post(`${apiBaseUrl}/api/v1/auth/local/login`, {
      data: { username: "issue385.engineer", password },
    });
    expect([401, 403]).toContain(inactiveLogin.status());

    const reactivated = await adminPage.request.patch(`${apiBaseUrl}/api/v1/admin/users/${engineer?.id}`, {
      headers: apiHeaders(adminToken),
      data: { is_active: true, reason: "local production acceptance reactivation" },
    });
    expect(reactivated.status()).toBe(200);
    expect((await reactivated.json()).is_active).toBe(true);
    engineerLogin = await loginWithCredentials(browser, "issue385.engineer", password);

    const passwordReset = await adminPage.request.post(
      `${apiBaseUrl}/api/v1/admin/users/${engineer?.id}/reset-password`,
      {
        headers: apiHeaders(adminToken),
        data: {
          password: replacementPassword,
          reason: "local production acceptance password reset",
        },
      },
    );
    expect(passwordReset.status()).toBe(204);
    expect(await passwordReset.body()).toHaveLength(0);
    expect(
      (
        await engineerLogin.page.request.get(`${apiBaseUrl}/api/v1/auth/session`, {
          headers: apiHeaders(engineerLogin.accessToken),
        })
      ).status(),
    ).toBe(401);
    await engineerLogin.page.context().close();
    const oldPasswordLogin = await adminPage.request.post(`${apiBaseUrl}/api/v1/auth/local/login`, {
      data: { username: "issue385.engineer", password },
    });
    expect(oldPasswordLogin.status()).toBe(401);
    const replacementLogin = await loginWithCredentials(browser, "issue385.engineer", replacementPassword);
    await replacementLogin.page.context().close();

    for (const data of [
      { is_active: false, reason: "local production acceptance final administrator deactivation" },
      { role: "engineer", reason: "local production acceptance final administrator demotion" },
    ]) {
      const protectedResponse = await adminPage.request.patch(
        `${apiBaseUrl}/api/v1/admin/users/${administrator?.id}`,
        { headers: apiHeaders(adminToken), data },
      );
      expect(protectedResponse.status()).toBe(409);
    }

    const auditResponse = await adminPage.request.get(`${apiBaseUrl}/api/v1/audit/events`, {
      headers: apiHeaders(adminToken),
    });
    expect(auditResponse.status()).toBe(200);
    const auditText = await auditResponse.text();
    expect(auditText).not.toContain(password);
    expect(auditText).not.toContain(replacementPassword);
    expect(auditText).not.toMatch(/scrypt\$|access_token|refresh_token|private_key/i);

    Object.assign(lifecycleEvidence, {
      username: "issue385.engineer",
      permission_change_revoked_access_and_refresh: true,
      effective_permissions_after_relogin: ["dashboard.read", "nodes.read"],
      role_change_revoked_session: true,
      role_after_change: "laboratory_technician",
      deactivation_revoked_session_and_denied_login: true,
      reactivation_restored_login: true,
      password_reset_revoked_session: true,
      old_password_denied: true,
      new_password_accepted: true,
      final_administrator_deactivation_status: 409,
      final_administrator_demotion_status: 409,
      audit_redaction: true,
    });
  } finally {
    await adminPage.context().close();
  }

  writeFileSync(
    path.join(evidenceDirectory, "user-lifecycle-evidence.json"),
    `${JSON.stringify(lifecycleEvidence, null, 2)}\n`,
    { encoding: "utf-8", mode: 0o600 },
  );
});

test("rotates refresh tokens and rejects the previous access token after browser logout", async ({
  browser,
}) => {
  const { page, accessToken } = await loginThroughBrowser(browser, "administrator");
  try {
    const refreshBefore = await page.evaluate(() =>
      window.sessionStorage.getItem("nexolab.local-auth.refresh-token"),
    );
    expect(refreshBefore).toBeTruthy();

    await page.evaluate(() => {
      window.sessionStorage.setItem("nexolab.local-auth.access-expires-at", "1");
    });
    await page.reload({ waitUntil: "networkidle" });
    await expect(page.getByLabel("Вийти з NEXOLAB")).toBeVisible();

    const refreshAfter = await page.evaluate(() =>
      window.sessionStorage.getItem("nexolab.local-auth.refresh-token"),
    );
    expect(refreshAfter).toBeTruthy();
    expect(refreshAfter).not.toBe(refreshBefore);

    const currentAccessToken = await page.evaluate(() =>
      window.sessionStorage.getItem("nexolab.local-auth.access-token"),
    );
    expect(currentAccessToken).toBeTruthy();
    const activeResponse = await page.request.get(`${apiBaseUrl}/api/v1/auth/session`, {
      headers: apiHeaders(currentAccessToken as string),
    });
    expect(activeResponse.status()).toBe(200);

    await page.getByLabel("Вийти з NEXOLAB").click();
    await expect
      .poll(
        async () =>
          await page.evaluate(() => ({
            access: window.sessionStorage.getItem("nexolab.local-auth.access-token"),
            refresh: window.sessionStorage.getItem("nexolab.local-auth.refresh-token"),
          })),
      )
      .toEqual({ access: null, refresh: null });

    const revokedCurrentResponse = await page.request.get(`${apiBaseUrl}/api/v1/auth/session`, {
      headers: apiHeaders(currentAccessToken as string),
    });
    expect(revokedCurrentResponse.status()).toBe(401);
    expect((await revokedCurrentResponse.json()).detail.code).toBe("local_session_invalid");

    const preRefreshResponse = await page.request.get(`${apiBaseUrl}/api/v1/auth/session`, {
      headers: apiHeaders(accessToken),
    });
    expect(preRefreshResponse.status()).toBe(401);
  } finally {
    await page.context().close();
  }
});

function requiredEnvironment(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is required`);
  return value;
}

for (const width of [390, 1280]) {
  test(`protected local destination survives browser login at ${width}px`, async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width, height: 900 } });
    const page = await context.newPage();
    const destination = "/settings?tab=general#display";
    try {
      await page.goto(destination, { waitUntil: "domcontentloaded" });
      await expect(page.getByRole("heading", { name: "Потрібен вхід до системи" })).toBeVisible();
      const login = page.getByRole("link", { name: "Увійти", exact: true });
      await expect(login).toHaveAttribute("href", `/login?returnTo=${encodeURIComponent(destination)}`);
      await login.click();
      await expect(page.getByRole("heading", { name: "Вхід оператора" })).toBeVisible();

      await page.getByLabel("Логін або email", { exact: true }).fill(accounts.viewer);
      const passwordInput = page.getByLabel("Пароль", { exact: true });
      await passwordInput.fill(password);
      await expect(passwordInput).toHaveAttribute("type", "password");
      const toggle = page.getByRole("button", { name: "Показати пароль", exact: true });
      await expect(toggle).toHaveAttribute("aria-pressed", "false");
      await toggle.focus();
      await page.keyboard.press("Space");
      await expect(passwordInput).toHaveAttribute("type", "text");
      const hidePassword = page.getByRole("button", { name: "Приховати пароль", exact: true });
      await expect(hidePassword).toHaveAttribute("aria-pressed", "true");
      await hidePassword.click();
      await expect(passwordInput).toHaveAttribute("type", "password");

      if (width === 1280) {
        await passwordInput.fill("invalid-password-for-return-test");
        await page.getByRole("button", { name: "Увійти", exact: true }).click();
        await expect(page.getByRole("alert")).toBeVisible();
        await expect.poll(() => new URL(page.url()).searchParams.get("returnTo")).toBe(destination);
        await passwordInput.fill(password);
      }
      await page.getByRole("button", { name: "Увійти", exact: true }).click();
      await expect
        .poll(() => {
          const url = new URL(page.url());
          return `${url.pathname}${url.search}${url.hash}`;
        })
        .toBe(destination);
      await expect(page.getByLabel("Вийти з NEXOLAB")).toBeVisible();
      await expect(page.getByLabel("Часові позначки")).toBeVisible();
      await expect
        .poll(() =>
          page.evaluate(() => ({
            viewport: document.documentElement.clientWidth,
            content: document.documentElement.scrollWidth,
          })),
        )
        .toEqual({ viewport: width, content: width });
    } finally {
      await context.close();
    }
  });
}

test("browser login rejects unsafe and repeated return targets", async ({ browser }) => {
  const targets = [
    "/login",
    `/login?returnTo=${encodeURIComponent("https://example.com/settings")}`,
    `/login?returnTo=${encodeURIComponent("//example.com/settings")}`,
    `/login?returnTo=${encodeURIComponent("/%2Fexample.com/settings")}`,
    "/login?returnTo=/settings&returnTo=/reports",
    `/login?returnTo=${encodeURIComponent("/login?returnTo=/settings")}`,
  ];
  for (const target of targets) {
    const context = await browser.newContext();
    const page = await context.newPage();
    try {
      await page.goto(target, { waitUntil: "domcontentloaded" });
      await page.getByLabel("Логін або email", { exact: true }).fill(accounts.viewer);
      await page.getByLabel("Пароль", { exact: true }).fill(password);
      await page.getByRole("button", { name: "Увійти", exact: true }).click();
      await expect
        .poll(() => {
          const url = new URL(page.url());
          return `${url.pathname}${url.search}${url.hash}`;
        })
        .toBe("/");
      await expect(page.getByLabel("Вийти з NEXOLAB")).toBeVisible();
    } finally {
      await context.close();
    }
  }
});

test("specialized protected-page gates retain their own local destination through real login", async ({
  browser,
}) => {
  const destinations = [
    { path: "/nodes?filter=attention#inventory", label: "Увійти" },
    { path: "/live?workspace=explorer&range=24h", label: "Увійти" },
    { path: "/energy?period=24h#chart", label: "Увійти" },
    { path: "/reports?filter=completed#versions", label: "Увійти" },
    { path: "/reports/00000000-0000-0000-0000-000000000001#protocol", label: "Увійти" },
  ];
  for (const destination of destinations) {
    const context = await browser.newContext();
    const page = await context.newPage();
    try {
      await page.goto(destination.path, { waitUntil: "domcontentloaded" });
      const login = page.getByRole("link", { name: destination.label, exact: true });
      await expect(login).toHaveAttribute("href", `/login?returnTo=${encodeURIComponent(destination.path)}`);
      await login.click();
      await page.getByLabel("Логін або email", { exact: true }).fill(accounts.viewer);
      await page.getByLabel("Пароль", { exact: true }).fill(password);
      await page.getByRole("button", { name: "Увійти", exact: true }).click();
      await expect
        .poll(() => {
          const url = new URL(page.url());
          return `${url.pathname}${url.search}${url.hash}`;
        })
        .toBe(destination.path);
      await expect(page.getByLabel("Вийти з NEXOLAB")).toBeVisible();
    } finally {
      await context.close();
    }
  }
});

test("changing a denied account uses the newly verified session after login", async ({ browser }) => {
  for (const destination of [
    { path: "/live?workspace=explorer&range=24h", denied: "Немає доступу до графіків" },
    { path: "/energy?period=24h#chart", denied: "Немає доступу до телеметрії" },
  ]) {
    const { page, accessToken } = await loginWithCredentials(browser, "issue385.manager", password);
    try {
      const previousSession = await page.request.get(`${apiBaseUrl}/api/v1/auth/session`, {
        headers: apiHeaders(accessToken),
      });
      expect(previousSession.status()).toBe(200);
      const previousIdentity = (await previousSession.json()).identity.subject;
      await page.goto(destination.path, { waitUntil: "domcontentloaded" });
      await expect(page.getByRole("heading", { name: destination.denied, exact: true })).toBeVisible();
      const changeUser = page.getByRole("link", { name: "Змінити користувача", exact: true });
      await expect(changeUser).toHaveAttribute(
        "href",
        `/login?returnTo=${encodeURIComponent(destination.path)}`,
      );
      await changeUser.click();
      await page.getByLabel("Логін або email", { exact: true }).fill(accounts.viewer);
      await page.getByLabel("Пароль", { exact: true }).fill(password);
      await page.getByRole("button", { name: "Увійти", exact: true }).click();
      await expect
        .poll(() => {
          const url = new URL(page.url());
          return `${url.pathname}${url.search}${url.hash}`;
        })
        .toBe(destination.path);
      await expect(page.getByLabel("Вийти з NEXOLAB")).toBeVisible();
      await expect(page.getByRole("heading", { name: destination.denied, exact: true })).toHaveCount(0);
      const currentAccessToken = await page.evaluate(() =>
        window.sessionStorage.getItem("nexolab.local-auth.access-token"),
      );
      expect(currentAccessToken).toBeTruthy();
      const currentSession = await page.request.get(`${apiBaseUrl}/api/v1/auth/session`, {
        headers: apiHeaders(currentAccessToken as string),
      });
      expect(currentSession.status()).toBe(200);
      const session = await currentSession.json();
      expect(session.identity.subject).not.toBe(previousIdentity);
      expect(session.memberships[0]?.roles).toContain("viewer");
      expect(session.memberships[0]?.permissions).toContain("telemetry.read");
    } finally {
      await page.context().close();
    }
  }
});

// #2505 ---------------------------------------------------------------------------------------------
// The acceptance stack is plain HTTP with the API on its own port, which is exactly where a browser
// must not be remembered. A throwaway TLS entry in front of the same API gives one HTTPS origin, the
// only place where the device cookie may exist, so a real browser profile can be closed and reopened.

const DEVICE_COOKIE = "__Host-nexolab_device";

type HttpsEntry = {
  origin: string;
  siblingOrigin: string;
  /** For every restore request that reached the entry: did the browser attach the device cookie? */
  restoreCarriedCookie: boolean[];
  close: () => Promise<void>;
};

type DeviceRow = {
  kind: "device" | "session";
  id: string;
  current: boolean;
  browser: string | null;
  platform: string | null;
};

/** The fields these scenarios read from the service's JSON answers. */
type InPageBody = {
  access_token: string;
  refresh_token: string;
  subject: string;
  session_id: string;
  device_trust: { status: string };
  items: DeviceRow[];
};

type InPageReply = { status: number; body: InPageBody; visibleCookies: string };

async function startHttpsEntry(): Promise<HttpsEntry> {
  const directory = mkdtempSync(path.join(os.tmpdir(), "nexolab-https-entry-"));
  const keyFile = path.join(directory, "key.pem");
  const certificateFile = path.join(directory, "cert.pem");
  execFileSync(
    "openssl",
    [
      "req",
      "-x509",
      "-newkey",
      "rsa:2048",
      "-nodes",
      "-days",
      "2",
      "-subj",
      "/CN=127.0.0.1",
      "-addext",
      "subjectAltName=IP:127.0.0.1,DNS:localhost",
      "-keyout",
      keyFile,
      "-out",
      certificateFile,
    ],
    { stdio: "ignore" },
  );
  const api = new URL(apiBaseUrl);
  const restoreCarriedCookie: boolean[] = [];
  const server = https.createServer(
    { key: readFileSync(keyFile), cert: readFileSync(certificateFile) },
    (request, response) => {
      if (!request.url?.startsWith("/api/v1/")) {
        response
          .writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" })
          .end("<!doctype html><title>NEXOLAB HTTPS entry</title>");
        return;
      }
      if (request.url === "/api/v1/auth/device/restore") {
        restoreCarriedCookie.push((request.headers.cookie ?? "").includes(`${DEVICE_COOKIE}=`));
      }
      // Host and Origin reach the service exactly as the browser sent them.
      const upstream = http.request(
        {
          hostname: api.hostname,
          port: api.port,
          path: request.url,
          method: request.method,
          headers: request.headers,
        },
        (reply) => {
          response.writeHead(reply.statusCode ?? 502, reply.headers);
          reply.pipe(response);
        },
      );
      upstream.on("error", () => {
        if (!response.headersSent) response.writeHead(502);
        response.end();
      });
      request.pipe(upstream);
    },
  );
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    origin: `https://127.0.0.1:${port}`,
    siblingOrigin: `https://localhost:${port}`,
    restoreCarriedCookie,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}

/** A same-origin request made by the page itself, so the browser decides which cookies travel. */
async function fromPage(
  page: Page,
  pathName: string,
  options: { method?: "GET" | "POST"; body?: unknown; token?: string } = {},
): Promise<InPageReply> {
  return page.evaluate(
    async ({ pathName, options }) => {
      const method = options.method ?? "POST";
      const response = await fetch(pathName, {
        method,
        credentials: "same-origin",
        cache: "no-store",
        headers: {
          Accept: "application/json",
          ...(method === "POST" ? { "Content-Type": "application/json" } : {}),
          ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}),
        },
        ...(method === "POST" ? { body: JSON.stringify(options.body ?? {}) } : {}),
      });
      const text = await response.text();
      return {
        status: response.status,
        body: text ? JSON.parse(text) : null,
        visibleCookies: document.cookie,
      };
    },
    { pathName, options },
  );
}

test("#2505 the plain-HTTP entry says why this device cannot be remembered and issues no secret", async ({
  browser,
}) => {
  const context = await browser.newContext();
  const page = await context.newPage();
  try {
    await page.goto("/login", { waitUntil: "networkidle" });
    const choice = page.getByRole("checkbox", { name: /Запам’ятати цей пристрій на 30 днів/ });
    await expect(choice).toBeVisible();
    await expect(choice).toBeDisabled();
    await expect(choice).not.toBeChecked();
    await expect(
      page.getByText("Запам’ятати пристрій можна лише за адресою з HTTPS.", { exact: false }),
    ).toBeVisible();

    // Even a client that asks for it over HTTP gets an ordinary session and nothing persistent.
    const response = await page.request.post(`${apiBaseUrl}/api/v1/auth/local/login`, {
      data: { username: accounts.viewer, password, remember_device: true },
      headers: { Origin: new URL(page.url()).origin },
    });
    expect(response.status()).toBe(200);
    const tokens = await response.json();
    expect(tokens.device_trust).toEqual({ status: "unavailable", reason: "insecure_origin" });
    expect(response.headersArray().filter((header) => header.name.toLowerCase() === "set-cookie")).toEqual(
      [],
    );
    const restore = await page.request.post(`${apiBaseUrl}/api/v1/auth/device/restore`, {
      data: {},
      headers: { Origin: new URL(page.url()).origin },
    });
    expect(restore.status()).toBe(403);
    await page.request.post(`${apiBaseUrl}/api/v1/auth/local/logout`, {
      data: { refresh_token: tokens.refresh_token },
    });
  } finally {
    await context.close();
  }
});

test("#2505 a remembered browser survives a restart on an HTTPS entry, and nothing else gets in", async ({
  browser,
}) => {
  const entry = await startHttpsEntry();
  const profile = mkdtempSync(path.join(os.tmpdir(), "nexolab-browser-profile-"));
  const credentials = { username: accounts.operator, password, remember_device: true };
  // The desk reports itself as desktop Chrome on Windows, stated here so the row label is known.
  const deskBrowser = { ignoreHTTPSErrors: true, userAgent: devices["Desktop Chrome"].userAgent };
  try {
    // Friday: an explicit sign-in with the choice, in a real browser profile.
    let desk = await chromium.launchPersistentContext(profile, deskBrowser);
    let page = desk.pages()[0] ?? (await desk.newPage());
    await page.goto(`${entry.origin}/`);
    const signedIn = await fromPage(page, "/api/v1/auth/local/login", { body: credentials });
    expect(signedIn.status).toBe(200);
    expect(signedIn.body.device_trust.status).toBe("active");
    // The secret is not in the response and not readable by script.
    expect(signedIn.visibleCookies).toBe("");
    expect(JSON.stringify(signedIn.body)).not.toContain(DEVICE_COOKIE);
    const issued = (await desk.cookies(entry.origin)).find((cookie) => cookie.name === DEVICE_COOKIE);
    expect(issued).toMatchObject({
      domain: "127.0.0.1",
      path: "/",
      httpOnly: true,
      secure: true,
      sameSite: "Strict",
    });
    const lifetimeDays = ((issued?.expires ?? 0) - Date.now() / 1000) / 86_400;
    expect(lifetimeDays).toBeGreaterThan(29.9);
    expect(lifetimeDays).toBeLessThanOrEqual(30);
    const kept = await fromPage(page, "/api/v1/auth/device/confirm", { token: signedIn.body.access_token });
    expect(kept.body).toEqual({ stored: true });
    // Every tab and the browser process are gone.
    await desk.close();

    // Monday: the same profile in a new browser process. No tab state survived, the cookie did.
    desk = await chromium.launchPersistentContext(profile, deskBrowser);
    page = desk.pages()[0] ?? (await desk.newPage());
    await page.goto(`${entry.origin}/`);
    expect(await page.evaluate(() => window.sessionStorage.length)).toBe(0);
    const restored = await fromPage(page, "/api/v1/auth/device/restore");
    expect(restored.status).toBe(200);
    expect(restored.body.subject).toBe(signedIn.body.subject);
    expect(restored.body.session_id).not.toBe(signedIn.body.session_id);
    expect(restored.visibleCookies).toBe("");
    expect(
      (await fromPage(page, "/api/v1/auth/session", { method: "GET", token: restored.body.access_token }))
        .status,
    ).toBe(200);
    const rotated = (await desk.cookies(entry.origin)).find((cookie) => cookie.name === DEVICE_COOKIE);
    expect(rotated?.value).not.toBe(issued?.value);
    // Rotation does not move the absolute limit.
    expect(Math.abs((rotated?.expires ?? 0) - (issued?.expires ?? 0))).toBeLessThan(120);

    // Another site opened in the same browser cannot make the cookie travel.
    const sibling = await desk.newPage();
    await sibling.goto(`${entry.siblingOrigin}/`);
    const attempts = entry.restoreCarriedCookie.length;
    await sibling.evaluate(async (target) => {
      await fetch(target, { method: "POST", mode: "no-cors", credentials: "include" }).catch(() => undefined);
    }, `${entry.origin}/api/v1/auth/device/restore`);
    await expect.poll(() => entry.restoreCarriedCookie.length).toBe(attempts + 1);
    expect(entry.restoreCarriedCookie.at(-1)).toBe(false);
    await sibling.close();
    expect((await fromPage(page, "/api/v1/auth/device/restore")).status).toBe(200);

    // Another profile (a new browser, a private window, a phone) starts with nothing. The phone is
    // an emulated mobile Chromium: this proves the flow in that engine, not on a physical device.
    const other = await browser.newContext({ ...devices["Pixel 5"], ignoreHTTPSErrors: true });
    const phone = await other.newPage();
    await phone.goto(`${entry.origin}/`);
    expect((await fromPage(phone, "/api/v1/auth/device/restore")).status).toBe(401);

    // The phone signs in and ends the desk browser from «Мої пристрої».
    const onPhone = await fromPage(phone, "/api/v1/auth/local/login", { body: credentials });
    expect(onPhone.status).toBe(200);
    const listing = await fromPage(phone, "/api/v1/auth/device/entries", {
      method: "GET",
      token: onPhone.body.access_token,
    });
    const remembered = listing.body.items.filter((item) => item.kind === "device");
    expect(remembered).toHaveLength(2);
    expect(remembered.filter((item) => item.current)).toHaveLength(1);
    const deskRow = remembered.find((item) => !item.current);
    // One row per browser, labelled for the operator from what each browser reported at sign-in.
    expect(deskRow).toMatchObject({ browser: "Chrome", platform: "Windows" });
    expect(remembered.find((item) => item.current)).toMatchObject({ browser: "Chrome", platform: "Android" });

    // Another operator, in their own browser, sees none of these rows and cannot end them.
    const colleagueContext = await browser.newContext({ ignoreHTTPSErrors: true });
    const colleague = await colleagueContext.newPage();
    await colleague.goto(`${entry.origin}/`);
    const asColleague = await fromPage(colleague, "/api/v1/auth/local/login", {
      body: { username: accounts.viewer, password },
    });
    expect(asColleague.status).toBe(200);
    const theirs = await fromPage(colleague, "/api/v1/auth/device/entries", {
      method: "GET",
      token: asColleague.body.access_token,
    });
    expect(theirs.body.items.filter((item) => item.kind === "device")).toEqual([]);
    expect(theirs.body.items.some((item) => item.id === deskRow?.id)).toBe(false);
    const refused = await fromPage(colleague, "/api/v1/auth/device/entries/revoke", {
      token: asColleague.body.access_token,
      body: { kind: "device", id: deskRow?.id },
    });
    expect(refused.status).toBe(404);
    expect((await fromPage(page, "/api/v1/auth/device/restore")).status).toBe(200);
    await fromPage(colleague, "/api/v1/auth/local/logout", {
      body: { refresh_token: asColleague.body.refresh_token },
    });
    await colleagueContext.close();
    const ended = await fromPage(phone, "/api/v1/auth/device/entries/revoke", {
      token: onPhone.body.access_token,
      body: { kind: "device", id: deskRow?.id },
    });
    expect(ended.body).toEqual({ revoked: true, current: false });

    // The desk loses the API at once and its cookie on the next visit. The phone keeps working.
    expect(
      (await fromPage(page, "/api/v1/auth/session", { method: "GET", token: restored.body.access_token }))
        .status,
    ).toBe(401);
    expect((await fromPage(page, "/api/v1/auth/device/restore")).status).toBe(401);
    expect((await desk.cookies(entry.origin)).some((cookie) => cookie.name === DEVICE_COOKIE)).toBe(false);
    expect(
      (await fromPage(phone, "/api/v1/auth/session", { method: "GET", token: onPhone.body.access_token }))
        .status,
    ).toBe(200);

    // Signing out on the phone removes its trust too, and a later private window inherits nothing.
    const signedOut = await fromPage(phone, "/api/v1/auth/local/logout", {
      body: { refresh_token: onPhone.body.refresh_token },
    });
    expect(signedOut.status).toBe(204);
    expect((await other.cookies(entry.origin)).some((cookie) => cookie.name === DEVICE_COOKIE)).toBe(false);
    expect((await fromPage(phone, "/api/v1/auth/device/restore")).status).toBe(401);
    await other.close();
    await desk.close();
  } finally {
    await entry.close();
  }
});
