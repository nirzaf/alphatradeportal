import { expect, test } from "@playwright/test";
import {
  ADMIN_URL,
  BUYER_URL,
  API_URL,
  E2E_PASSWORD,
  accessToken,
  browserAdminSignIn,
  browserSignIn,
  latestOtp,
} from "./helpers";

test("@regression Admin manages restricted Catalog Staff and disable blocks an existing JWT", async ({
  page,
  browser,
}) => {
  test.setTimeout(90_000);
  const email = `catalog-${Date.now()}@e2e.example.com`;
  await browserAdminSignIn(page, "admin@e2e.example.com");
  await page.getByRole("button", { name: "Catalog Staff", exact: true }).click();
  await page.getByLabel("Staff name", { exact: true }).fill("Catalog permission fixture");
  await page.getByLabel("Email address", { exact: true }).fill(email);
  await page.getByLabel("Initial password", { exact: true }).fill(E2E_PASSWORD);
  const createdResponse = page.waitForResponse(
    (response) => response.url().endsWith("/admin/staff") && response.request().method() === "POST",
  );
  await page.getByRole("button", { name: "Create staff account", exact: true }).click();
  const created = await createdResponse;
  expect(created.status()).toBe(201);
  await page.setViewportSize({ width: 390, height: 844 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
    ),
  ).toBe(true);
  await expect(page.getByLabel("Staff name", { exact: true })).toBeVisible();
  await page.setViewportSize({ width: 1280, height: 720 });
  const staffId = (await created.json()).id as number;
  const staffContext = await browser.newContext();
  const staffPage = await staffContext.newPage();
  try {
    const requestedAfter = Date.now() - 1000;
    await browserSignIn(staffPage, ADMIN_URL, email);
    await expect(staffPage.getByLabel("Verification code", { exact: true })).toBeVisible();
    await staffPage
      .getByLabel("Verification code", { exact: true })
      .fill(await latestOtp(email, requestedAfter, "admin-email-verification"));
    await staffPage.getByRole("button", { name: "Verify and continue", exact: true }).click();
    await expect(
      staffPage.getByRole("heading", { name: "Catalog management", exact: true }),
    ).toBeVisible();
    await expect(
      staffPage.getByRole("button", { name: "Buyer management", exact: true }),
    ).toHaveCount(0);
    await expect(staffPage.getByRole("button", { name: "Catalog Staff", exact: true })).toHaveCount(
      0,
    );
    await staffPage.goto(`${ADMIN_URL}/?section=staff`);
    await expect(staffPage).toHaveURL(/section=catalog/);
    await staffPage.goto(BUYER_URL);
    await expect(
      staffPage.getByRole("heading", { name: "Catalog Staff", exact: true }),
    ).toBeVisible();
    await expect(
      staffPage.getByRole("link", { name: "ADMIN CONSOLE", exact: true }),
    ).toHaveAttribute("href", new URL(ADMIN_URL).origin);
    await staffPage.getByRole("link", { name: "ADMIN CONSOLE", exact: true }).click();
    await expect(
      staffPage.getByRole("heading", { name: "Catalog management", exact: true }),
    ).toBeVisible();
    const token = await staffPage.evaluate(async () => {
      const response = await fetch("/api/auth/token");
      const payload = (await response.json()) as { token?: string };
      return payload.token;
    });
    expect(typeof token).toBe("string");
    const headers = { Authorization: `Bearer ${token}` };
    for (const path of [
      "/admin/staff",
      "/admin/buyers",
      "/admin/orders",
      "/admin/reporting/retention",
      "/super-admin/settings",
    ]) {
      const denied = await staffContext.request.get(`${API_URL}/api/v1${path}`, { headers });
      expect(denied.status(), path).toBe(403);
    }
    const content = await staffContext.request.get(`${API_URL}/api/v1/admin/business-content`, {
      headers,
    });
    expect(content.status()).toBe(200);
    expect(Object.keys((await content.json()).values).sort()).toEqual([
      "campaign_type",
      "promo_banner_active",
      "promo_banner_link_url",
      "promo_banner_url",
    ]);
    const policyDenied = await staffContext.request.patch(
      `${API_URL}/api/v1/admin/business-content`,
      {
        headers,
        data: { values: { delivery_enabled: false }, reason: "Attempted policy change from staff" },
      },
    );
    expect(policyDenied.status()).toBe(422);
    const published = await staffContext.request.patch(`${API_URL}/api/v1/admin/business-content`, {
      headers,
      data: {
        values: { promo_banner_active: false },
        reason: "Restricted staff banner permission test",
      },
    });
    expect(published.status()).toBe(200);
    const staffCard = page.getByRole("article").filter({ hasText: email });
    await staffCard.getByRole("button", { name: "Disable account", exact: true }).click();
    await expect(staffCard).toContainText("Disabled");
    const revoked = await staffContext.request.get(`${API_URL}/api/v1/admin/products`, { headers });
    expect(revoked.status()).toBe(403);
    await staffCard.getByRole("button", { name: "Reactivate account", exact: true }).click();
    await expect(staffCard).toContainText("Active");
    // A staff account-management attempt cannot change its own role or status.
    const escalation = await staffContext.request.patch(
      `${API_URL}/api/v1/admin/staff/${staffId}`,
      { headers, data: { role: "admin" } },
    );
    expect(escalation.status()).toBe(403);
  } finally {
    await staffContext.close();
  }
});
