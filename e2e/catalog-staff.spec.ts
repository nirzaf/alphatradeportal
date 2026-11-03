import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";
import {
  ADMIN_URL,
  MAILPIT_URL,
  BUYER_URL,
  API_URL,
  E2E_PASSWORD,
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
  await expect(
    page.getByRole("link", { name: "Manage existing users", exact: true }),
  ).toHaveAttribute("aria-current", "page");
  await page.getByRole("link", { name: "Add Catalog Staff", exact: true }).click();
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
  await expect(
    page.getByRole("heading", { name: "Manage existing users", exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("article").filter({ hasText: email })).toBeVisible();
  await page.setViewportSize({ width: 1280, height: 720 });
  const createdBody = await created.json();
  expect(createdBody.invitation_sent).toBe(true);
  const staffId = createdBody.id as number;
  const mailbox = await page.request.get(`${MAILPIT_URL}/api/v1/messages`);
  const welcome = (await mailbox.json()).messages.find(
    (message: { ID: string; Subject: string; To: Array<{ Address: string }> }) =>
      message.Subject.includes("Catalog Staff invitation") &&
      message.To.some((to) => to.Address === email),
  );
  expect(welcome).toBeTruthy();
  const welcomeDetail = await page.request.get(`${MAILPIT_URL}/api/v1/message/${welcome.ID}`);
  const welcomeText = (await welcomeDetail.json()).Text as string;
  expect(welcomeText).toContain(E2E_PASSWORD);
  expect(welcomeText).toContain(email);
  expect(welcomeText).toContain("Sign in to your dashboard: http://localhost:5174/");

  const staffContext = await browser.newContext();
  const staffPage = await staffContext.newPage();
  try {
    const requestedAfter = Date.now() - 1000;
    await browserSignIn(staffPage, ADMIN_URL, email);
    await expect(staffPage.getByLabel("Verification code", { exact: true })).toBeVisible();
    const noOtp = await staffContext.request.post(
      `${ADMIN_URL}/api/auth/catalog-staff/complete-password`,
      {
        headers: { Origin: new URL(ADMIN_URL).origin },
        data: { currentPassword: E2E_PASSWORD, newPassword: "StaffOwnPassword12!" },
      },
    );
    expect(noOtp.status()).toBe(403);

    await staffPage
      .getByLabel("Verification code", { exact: true })
      .fill(await latestOtp(email, requestedAfter, "admin-email-verification"));
    await staffPage.getByRole("button", { name: "Verify and continue", exact: true }).click();
    await expect(staffPage.getByLabel("New password", { exact: true })).toBeVisible();
    const preSetupToken = await staffPage.evaluate(
      async () => (await (await fetch("/api/auth/token")).json()).token as string,
    );
    const preSetupDenied = await staffContext.request.get(`${API_URL}/api/v1/admin/products`, {
      headers: { Authorization: `Bearer ${preSetupToken}` },
    });
    expect(preSetupDenied.status()).toBe(403);
    expect((await preSetupDenied.json()).detail).toBe("PASSWORD_CHANGE_REQUIRED");
    const unchanged = await staffContext.request.post(
      `${ADMIN_URL}/api/auth/catalog-staff/complete-password`,
      {
        headers: { Origin: new URL(ADMIN_URL).origin },
        data: { currentPassword: E2E_PASSWORD, newPassword: E2E_PASSWORD },
      },
    );
    expect(unchanged.status()).toBe(422);
    await staffPage.getByLabel("Initial password", { exact: true }).fill(E2E_PASSWORD);
    await staffPage.getByLabel("New password", { exact: true }).fill("StaffOwnPassword12!");
    await staffPage.getByLabel("Confirm password", { exact: true }).fill("StaffOwnPassword12!");
    await staffPage
      .getByRole("button", { name: "Set password and open dashboard", exact: true })
      .click();
    await expect(
      staffPage.getByRole("heading", { name: "Catalog management", exact: true }),
    ).toBeVisible();
    const [catalogDownload] = await Promise.all([
      staffPage.waitForEvent("download"),
      staffPage.getByRole("button", { name: "Download catalog (CSV)" }).click(),
    ]);
    expect(catalogDownload.suggestedFilename()).toBe("catalog.csv");
    const catalogPath = await catalogDownload.path();
    expect(catalogPath).toBeTruthy();
    expect(await readFile(catalogPath!, "utf8")).toContain("sku,name,description");
    const oldCredential = await staffContext.request.post(`${ADMIN_URL}/api/auth/sign-in/email`, {
      headers: { Origin: new URL(ADMIN_URL).origin },
      data: { email, password: E2E_PASSWORD },
    });
    expect(oldCredential.status()).toBe(401);
    const passwordContext = await browser.newContext();
    try {
      const newCredential = await passwordContext.request.post(
        `${ADMIN_URL}/api/auth/sign-in/email`,
        {
          headers: { Origin: new URL(ADMIN_URL).origin },
          data: { email, password: "StaffOwnPassword12!" },
        },
      );
      expect(newCredential.status()).toBe(200);
    } finally {
      await passwordContext.close();
    }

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
    await expect(staffPage).toHaveURL(/section=staff/);
    await expect(staffPage.getByRole("alert")).toContainText(
      "You do not have access to this section",
    );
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
    await staffPage.getByRole("button", { name: "Add product", exact: true }).click();
    const staffProductForm = staffPage.getByRole("dialog", { name: "Add to catalog", exact: true });
    await staffProductForm
      .getByRole("textbox", { name: /^SKU/ })
      .fill(`STAFF-PRODUCT-${Date.now()}`);
    await staffProductForm
      .getByRole("textbox", { name: "Product name", exact: true })
      .fill("Catalog Staff commercial fixture");
    await staffProductForm
      .getByRole("textbox", { name: /^Product description/ })
      .fill("Staff-authored product description");
    await staffProductForm
      .getByRole("combobox", { name: "Main category (required)", exact: true })
      .selectOption({ index: 1 });
    await staffProductForm
      .getByRole("spinbutton", { name: "Price (Rs.)", exact: true })
      .fill("12.34");
    await staffProductForm
      .getByRole("spinbutton", { name: "Previous price (Rs.)", exact: true })
      .fill("15.00");
    await staffProductForm
      .getByRole("textbox", { name: "Badge", exact: true })
      .fill("Staff promotion");
    await staffProductForm
      .getByRole("spinbutton", { name: "Minimum order", exact: true })
      .fill("2");
    await staffProductForm
      .getByRole("spinbutton", { name: "Maximum quantity", exact: true })
      .fill("8");
    const staffProductSaved = staffPage.waitForResponse(
      (response) =>
        response.url().endsWith("/admin/products") && response.request().method() === "POST",
    );
    await staffProductForm.getByRole("button", { name: "Add product", exact: true }).click();
    const staffProductResponse = await staffProductSaved;
    expect(staffProductResponse.status()).toBe(201);
    expect((await staffProductResponse.json()).product).toMatchObject({
      description: "Staff-authored product description",
      price: 12.34,
      oldPrice: 15,
      badge: "Staff promotion",
      min: 2,
      maxQuantity: 8,
    });
    await staffPage
      .getByRole("dialog")
      .getByRole("button", { name: "Close", exact: true })
      .last()
      .click();
    await staffPage.getByRole("button", { name: "Send feedback", exact: true }).click();
    const feedbackDialog = staffPage.getByRole("dialog", { name: "Send feedback", exact: true });
    await expect(feedbackDialog).toBeVisible();
    await feedbackDialog
      .getByLabel("Subject", { exact: true })
      .fill("Catalog Staff feedback regression");
    await feedbackDialog
      .getByRole("textbox", { name: /^Message/ })
      .fill("Catalog Staff can report product-management issues through their feedback dialog.");
    await feedbackDialog.getByRole("checkbox").check();
    const submitted = staffPage.waitForResponse(
      (response) =>
        response.url().endsWith("/admin/feedback") && response.request().method() === "POST",
    );
    await feedbackDialog.getByRole("button", { name: "Submit feedback", exact: true }).click();
    expect((await submitted).status()).toBe(201);
    await expect(feedbackDialog).not.toBeVisible();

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
    const legacyBannerChange = await staffContext.request.patch(
      `${API_URL}/api/v1/admin/business-content`,
      {
        headers,
        data: {
          values: { promo_banner_active: false },
          reason: "Restricted staff banner permission test",
        },
      },
    );
    expect(legacyBannerChange.status()).toBe(409);
    expect(await legacyBannerChange.json()).toMatchObject({
      detail: "PROMOTION_WORKFLOW_REQUIRED",
    });
    // Ownership denial is tested while the signed session is still valid;
    // after restriction, the stronger live-session gate rejects the old JWT.
    const escalation = await staffContext.request.patch(
      `${API_URL}/api/v1/admin/staff/${staffId}`,
      { headers, data: { role: "admin" } },
    );
    expect(escalation.status()).toBe(403);
    // Completing setup is a security mutation and advances access_version.
    // Review the current account snapshot before opening a lifecycle command.
    const currentStaff = page.waitForResponse(
      (response) =>
        response.url().endsWith("/admin/staff") && response.request().method() === "GET",
    );
    await page.getByRole("button", { name: "Refresh", exact: true }).click();
    expect((await currentStaff).status()).toBe(200);
    const staffCard = page.getByRole("article").filter({ hasText: email });
    await staffCard.getByRole("button", { name: "Disable account", exact: true }).click();
    const disableDialog = page.getByRole("dialog", { name: "Disable Catalog Staff account?" });
    await expect(
      disableDialog.getByRole("button", { name: "Disable account", exact: true }),
    ).toBeDisabled();
    await disableDialog
      .getByLabel("Reason (10–500 characters)")
      .fill("Disable isolated staff after reviewed access change");
    await disableDialog.getByRole("button", { name: "Disable account", exact: true }).click();
    await expect(staffCard).toContainText("Disabled");
    const revoked = await staffContext.request.get(`${API_URL}/api/v1/admin/products`, { headers });
    expect(revoked.status()).toBe(401);
    expect((await revoked.json()).detail).toBe("SESSION_REVOKED");
    await staffCard.getByRole("button", { name: "Reactivate account", exact: true }).click();
    const activateDialog = page.getByRole("dialog", { name: "Reactivate Catalog Staff account?" });
    await activateDialog
      .getByLabel("Reason (10–500 characters)")
      .fill("Reactivate isolated staff with a required fresh login");
    await activateDialog.getByRole("button", { name: "Reactivate account", exact: true }).click();
    await expect(staffCard).toContainText("Active");
    const oldSessionAfterRestore = await staffContext.request.get(
      `${API_URL}/api/v1/admin/products`,
      { headers },
    );
    expect(oldSessionAfterRestore.status()).toBe(401);
    const resent = page.waitForResponse((response) =>
      response.url().endsWith(`/admin/staff/${staffId}/invitation`),
    );
    await staffCard.getByRole("button", { name: "Resend invitation", exact: true }).click();
    const invitationDialog = page.getByRole("dialog", { name: "Resend invitation?" });
    await invitationDialog
      .getByRole("button", { name: "Rotate password and resend", exact: true })
      .click();
    expect((await resent).status()).toBe(200);
    await expect(
      page.getByText(
        "Welcome email sent with a new temporary password. Previous passwords and sessions are revoked.",
        { exact: true },
      ),
    ).toBeVisible();
    const resetGate = await staffContext.request.get(`${API_URL}/api/v1/admin/products`, {
      headers,
    });
    expect(resetGate.status()).toBe(401);
  } finally {
    await staffContext.close();
  }
});
