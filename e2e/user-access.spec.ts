import { expect, test, type Page } from "@playwright/test";
import {
  E2E_PASSWORD,
  MAILPIT_URL,
  latestOtp,
  ADMIN_URL,
  BUYER_URL,
  SUPER_ADMIN_URL,
  browserAdminSignIn,
  browserSignIn,
  browserSuperAdminSignIn,
} from "./helpers";

async function command(page: Page, path: string, method = "GET", body?: unknown) {
  return page.evaluate(
    async ({ path, method, body }) => {
      const tokenResponse = await fetch("/api/auth/token");
      const { token } = await tokenResponse.json();
      const response = await fetch(`/api/v1${path}`, {
        method,
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      return { status: response.status, body: await response.json() };
    },
    { path, method, body },
  );
}
test.beforeEach(() => {
  for (const url of [ADMIN_URL, BUYER_URL, SUPER_ADMIN_URL])
    expect(["localhost", "127.0.0.1"]).toContain(new URL(url).hostname);
});

test("@regression @navigation Access roles preserve a draft after a concurrent version conflict", async ({
  page,
}) => {
  test.setTimeout(90_000);
  await browserSuperAdminSignIn(page, "superadmin@e2e.example.com");
  await page.getByRole("link", { name: "Access roles", exact: true }).click();
  await page.getByRole("button", { name: "Create role", exact: true }).click();
  const name = `Access fixture ${Date.now()}`;
  await page.getByLabel("Name", { exact: true }).fill(name);
  await page
    .getByLabel("Reason (10–500 characters)", { exact: true })
    .fill("Create isolated role verification fixture");
  await page.getByLabel("I reviewed the permission changes and affected users.").check();
  const created = page.waitForResponse(
    (response) =>
      response.url().endsWith("/super-admin/access/roles") &&
      response.request().method() === "POST",
  );
  await page.getByRole("button", { name: "Save role", exact: true }).click();
  expect((await created).status()).toBe(201);
  const role = await (await created).json();
  await expect(page.getByLabel("Name", { exact: true })).toHaveValue(name);
  await page.getByLabel("Name", { exact: true }).fill(`${name} local draft`);
  await page
    .getByLabel("Reason (10–500 characters)", { exact: true })
    .fill("Review a concurrent update conflict");
  const concurrent = await command(page, `/super-admin/access/roles/${role.id}`, "PATCH", {
    expected_version: role.version,
    description: "Changed by second editor",
    reason: "Concurrent version conflict verification",
  });
  expect(concurrent.status).toBe(200);
  await page.getByLabel("I reviewed the permission changes and affected users.").check();
  await page.getByRole("button", { name: "Save role", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("draft is preserved");
  await expect(page.getByLabel("Name", { exact: true })).toHaveValue(`${name} local draft`);
  await page.getByRole("button", { name: "Reload current version and review draft" }).click();
  await expect(
    page.getByLabel("I reviewed the permission changes and affected users."),
  ).not.toBeChecked();
});

test("@regression @navigation Own session termination signs out that session and leaves another session usable", async ({
  page,
  browser,
}) => {
  test.setTimeout(90_000);
  await browserSignIn(page, BUYER_URL, "buyer@e2e.example.com");
  const otherContext = await browser.newContext();
  const otherPage = await otherContext.newPage();
  try {
    await browserSignIn(otherPage, BUYER_URL, "buyer@e2e.example.com");
    await otherPage.getByRole("button", { name: /Verified trade buyer Active Buyer/ }).click();
    await otherPage.getByRole("menuitem", { name: "Manage profile", exact: true }).click();
    const sessions = otherPage.getByRole("region", { name: "Sessions" });
    const current = sessions
      .getByRole("listitem")
      .filter({ has: otherPage.getByText("This session", { exact: true }) });
    await current.getByRole("button", { name: "End session", exact: true }).click();
    await otherPage
      .getByRole("dialog", { name: "Confirm session termination" })
      .getByRole("button", { name: "End session", exact: true })
      .click();
    await expect(
      otherPage.getByRole("button", { name: /Verified trade buyer Active Buyer/ }),
    ).toHaveCount(0);
    const stillSignedIn = await command(page, "/users/me/security");
    expect(stillSignedIn.status).toBe(200);
    const denied = await command(page, "/admin/staff/1/sessions");
    expect(denied.status).toBe(403);
  } finally {
    await otherContext.close();
  }
});

test("@regression @navigation Staff lifecycle requires reason/version and supports an explicit suspension", async ({
  page,
}) => {
  test.setTimeout(90_000);
  await browserAdminSignIn(page, "admin@e2e.example.com");
  await page.getByRole("button", { name: "Catalog Staff", exact: true }).click();
  await page.getByRole("link", { name: "Add Catalog Staff", exact: true }).click();
  const email = `access-${Date.now()}@e2e.example.com`;
  await page.getByLabel("Staff name", { exact: true }).fill("Isolated access operator");
  await page.getByLabel("Email address", { exact: true }).fill(email);
  await page.getByLabel("Initial password", { exact: true }).fill("AccessFixture123!");
  const created = page.waitForResponse(
    (response) => response.url().endsWith("/admin/staff") && response.request().method() === "POST",
  );
  await page.getByRole("button", { name: "Create staff account", exact: true }).click();
  const result = await created;
  expect(result.status()).toBe(201);
  const staff = await result.json();
  const legacy = await command(page, `/admin/staff/${staff.id}`, "PATCH", { status: "disabled" });
  expect(legacy.status).toBe(428);
  await page
    .getByRole("article")
    .filter({ hasText: email })
    .getByRole("button", { name: "Suspend account", exact: true })
    .click();
  const dialog = page.getByRole("dialog", { name: "Suspend account", exact: true });
  await expect(dialog.getByRole("button", { name: "Suspend account", exact: true })).toBeDisabled();
  await dialog
    .getByLabel("Reason (10–500 characters)")
    .fill("Suspend isolated operator after review");
  const suspended = page.waitForResponse((response) =>
    response.url().endsWith(`/admin/staff/${staff.id}/lifecycle`),
  );
  await dialog.getByRole("button", { name: "Suspend account", exact: true }).click();
  expect((await suspended).status()).toBe(200);
  expect((await command(page, `/admin/staff/${staff.id}/security`)).body.status).toBe("suspended");
});

test("@regression Group1 complete delegated staff journey, stale permissions, fresh reactivation and target revoke", async ({
  page,
  browser,
}) => {
  test.setTimeout(150_000);
  await browserSuperAdminSignIn(page, "superadmin@e2e.example.com");
  const roleName = `Read-only catalog ${Date.now()}`;
  const role = await command(page, "/super-admin/access/roles", "POST", {
    name: roleName,
    base_role: "catalog_staff",
    description: "Isolated delegated read access",
    permissions: ["inventory.read", "catalog.read", "feedback.submit"],
    reason: "Verify the complete delegated staff workflow",
  });
  expect(role.status).toBe(201);
  const adminContext = await browser.newContext();
  const staffContext = await browser.newContext();
  const admin = await adminContext.newPage();
  const staff = await staffContext.newPage();
  admin.setDefaultTimeout(10_000);
  staff.setDefaultTimeout(10_000);
  const email = `journey-${Date.now()}@e2e.example.com`;
  try {
    await browserAdminSignIn(admin, "admin@e2e.example.com");
    await admin.getByRole("button", { name: "Catalog Staff", exact: true }).click();
    await admin.getByRole("link", { name: "Add Catalog Staff", exact: true }).click();
    await admin.getByLabel("Staff name", { exact: true }).fill("Delegated journey operator");
    await admin.getByLabel("Email address", { exact: true }).fill(email);
    await admin.getByLabel("Initial password", { exact: true }).fill(E2E_PASSWORD);
    const assignable = await command(admin, "/admin/staff/access-roles?limit=100");
    expect(assignable.status).toBe(200);
    expect(assignable.body.items.map((item: { id: number }) => item.id)).toContain(role.body.id);
    await admin
      .getByRole("combobox", { name: "Access role", exact: true })
      .selectOption(String(role.body.id));
    const createdResponse = admin.waitForResponse(
      (response) =>
        response.url().endsWith("/admin/staff") && response.request().method() === "POST",
    );
    await admin.getByRole("button", { name: "Create staff account", exact: true }).click();
    const created = await createdResponse;
    expect(created.status()).toBe(201);
    const person = await created.json();
    expect(person.access_role_id).toBe(role.body.id);
    expect(person.invitation_sent).toBe(true);
    const mailbox = await admin.request.get(`${MAILPIT_URL}/api/v1/messages`);
    const messages = (await mailbox.json()).messages;
    expect(
      messages.some(
        (message: { To: Array<{ Address: string }>; Subject: string }) =>
          message.To.some((to) => to.Address === email) &&
          message.Subject.includes("Catalog Staff invitation"),
      ),
    ).toBe(true);
    const since = Date.now() - 1000;
    await browserSignIn(staff, ADMIN_URL, email);
    await expect(staff.getByLabel("Verification code", { exact: true })).toBeVisible();
    await staff
      .getByLabel("Verification code", { exact: true })
      .fill(await latestOtp(email, since, "admin-email-verification"));
    await staff.getByRole("button", { name: "Verify and continue", exact: true }).click();
    await expect(staff.getByLabel("New password", { exact: true })).toBeVisible();
    expect((await command(staff, "/admin/products")).status).toBe(403);
    await staff.getByLabel("Initial password", { exact: true }).fill(E2E_PASSWORD);
    await staff.getByLabel("New password", { exact: true }).fill("JourneyOwnPass12!");
    await staff.getByLabel("Confirm password", { exact: true }).fill("JourneyOwnPass12!");
    await staff
      .getByRole("button", { name: "Set password and open dashboard", exact: true })
      .click();
    await expect(
      staff.getByRole("heading", { name: "Catalog management", exact: true }),
    ).toBeVisible();
    await expect(staff.getByRole("button", { name: "Add product", exact: true })).toHaveCount(0);
    expect((await command(staff, "/admin/orders")).status).toBe(403);
    await staff.goto(`${ADMIN_URL}/?section=buyers`);
    await expect(staff.getByRole("alert")).toContainText("You do not have access to this section");
    await staff.goto(ADMIN_URL);
    await expect(
      staff.getByRole("heading", { name: "Catalog management", exact: true }),
    ).toBeVisible();
    const row = admin.getByRole("article").filter({ hasText: email });
    await row.getByRole("button", { name: "Account security", exact: true }).click();
    let details = admin.getByRole("dialog", { name: "Account security", exact: true });
    await details.getByRole("button", { name: "Access", exact: true }).click();
    const roles = await command(page, "/super-admin/access/roles?limit=100");
    const full = roles.body.items.find(
      (item: { key: string }) => item.key === "system_catalog_staff",
    );
    expect(full).toBeTruthy();
    await details
      .getByRole("combobox", { name: "Access role", exact: true })
      .selectOption(String(full.id));
    await details
      .getByLabel("Reason (10–500 characters)")
      .fill("Restore the default catalog workflow for verification");
    await details.getByLabel("Review changes").check();
    await details.getByRole("button", { name: "Save changes", exact: true }).click();
    await expect(details.getByRole("status")).toContainText("Access saved");
    await details.getByRole("button", { name: "Close", exact: true }).click();
    await staff.reload();
    await expect(staff.getByRole("button", { name: "Add product", exact: true })).toBeVisible();
    const access = await command(page, `/super-admin/users/${person.id}/access`);
    expect(access.status).toBe(200);
    // Restrict a live principal, then revalidate the same open session as it returns to the foreground.
    const restricted = await command(page, `/super-admin/users/${person.id}/access`, "PUT", {
      expected_version: access.body.access_version,
      access_role_id: role.body.id,
      overrides: [
        {
          permission: "catalog.read",
          effect: "deny",
          reason: "Verify permission removal while the catalog is open",
        },
      ],
      reason: "Verify stale permission invalidation across principals",
    });
    expect(restricted.status).toBe(200);
    await staff.bringToFront();
    await staff.evaluate(() => window.dispatchEvent(new Event("visibilitychange")));
    await expect(staff.getByRole("alert")).toContainText("You do not have access to this section");
    await expect(staff.getByRole("button", { name: "Add product", exact: true })).toHaveCount(0);
    expect((await command(staff, "/admin/products")).status).toBe(403);
    const version = await command(page, `/super-admin/users/${person.id}/access`);
    expect(
      (
        await command(page, `/super-admin/users/${person.id}/access`, "PUT", {
          expected_version: version.body.access_version,
          access_role_id: role.body.id,
          overrides: [],
          reason: "Restore bounded read access for lifecycle verification",
        })
      ).status,
    ).toBe(200);
    await admin
      .getByRole("region", { name: "Manage existing users", exact: true })
      .getByRole("button", { name: "Refresh", exact: true })
      .click();
    await row.getByRole("button", { name: "Suspend account", exact: true }).click();
    let lifecycle = admin.getByRole("dialog", { name: "Suspend account", exact: true });
    await lifecycle
      .getByLabel("Reason (10–500 characters)")
      .fill("Suspend the isolated account for lifecycle verification");
    await lifecycle.getByRole("button", { name: "Suspend account", exact: true }).click();
    await expect(row).toContainText("Suspended");
    expect((await command(staff, "/admin/products")).status).toBeGreaterThanOrEqual(400);
    await row.getByRole("button", { name: "Reactivate account", exact: true }).click();
    lifecycle = admin
      .getByRole("dialog")
      .filter({ has: admin.getByLabel("Reason (10–500 characters)") });
    await lifecycle
      .getByLabel("Reason (10–500 characters)")
      .fill("Reactivate after review; require a fresh staff login");
    await lifecycle.getByRole("button", { name: "Reactivate account", exact: true }).click();
    await expect(row).toContainText("Active");
    await staff.goto(ADMIN_URL);
    await staff.getByLabel("Business email", { exact: true }).fill(email);
    await staff.getByLabel("Password", { exact: true }).fill("JourneyOwnPass12!");
    const again = Date.now() - 1000;
    await staff.getByRole("button", { name: "Sign in to portal", exact: true }).click();
    await staff
      .getByLabel("Verification code", { exact: true })
      .fill(await latestOtp(email, again, "admin-email-verification"));
    await staff.getByRole("button", { name: "Verify and continue", exact: true }).click();
    await expect(
      staff.getByRole("heading", { name: "Catalog management", exact: true }),
    ).toBeVisible();
    await page.goto(
      `${SUPER_ADMIN_URL}/?section=users&userSearch=${encodeURIComponent(email)}&securityUserId=${person.id}`,
    );
    details = page.getByRole("dialog", { name: "User security and access", exact: true });
    await details.getByRole("button", { name: "Sessions", exact: true }).click();
    const active = details.getByRole("listitem").filter({ hasText: "Portal access valid" }).first();
    await active.getByRole("button", { name: "End session", exact: true }).click();
    const revoke = page.getByRole("dialog", { name: "Confirm session termination", exact: true });
    await revoke
      .getByLabel("Reason (10–500 characters)")
      .fill("Revoke the isolated target session after verification");
    await revoke.getByLabel(`Type USER ${person.id} to confirm`).fill(`USER ${person.id}`);
    await revoke.getByRole("button", { name: "End session", exact: true }).click();
    await expect(details.getByRole("status")).toContainText("Session termination confirmed");
    expect((await command(staff, "/users/me/security")).status).toBe(401);
    expect((await command(page, "/users/me/security")).status).toBe(200);
  } catch (error) {
    await staff.screenshot({ path: test.info().outputPath("staff-journey-failure.png") });
    await test.info().attach("staff-rendered-state", {
      body: await staff.locator("body").innerText(),
      contentType: "text/plain",
    });
    await admin.screenshot({ path: test.info().outputPath("admin-journey-failure.png") });
    await test.info().attach("admin-rendered-state", {
      body: await admin.locator("body").innerText(),
      contentType: "text/plain",
    });
    throw error;
  } finally {
    await staffContext.close();
    await adminContext.close();
  }
});

test("@regression @navigation Mobile localized security panels fit and support sessions reject security APIs", async ({
  page,
}) => {
  test.setTimeout(90_000);
  await browserAdminSignIn(page, "admin@e2e.example.com");
  await page.getByRole("button", { name: "Catalog Staff", exact: true }).click();
  await page
    .getByRole("article")
    .filter({ hasText: "catalogstaff@e2e.example.com" })
    .getByRole("button", { name: "Account security", exact: true })
    .click();
  let details = page.getByRole("dialog", { name: "Account security", exact: true });
  await details.getByRole("button", { name: "Access", exact: true }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await details.getByRole("button", { name: "Close", exact: true }).click();
  await page.getByRole("combobox", { name: "Language: English", exact: true }).selectOption("ta");
  await page
    .getByRole("article")
    .filter({ hasText: "catalogstaff@e2e.example.com" })
    .getByRole("button", { name: "கணக்குப் பாதுகாப்பு", exact: true })
    .click();
  details = page.getByRole("dialog");
  await details.getByRole("button", { name: "அணுகல்", exact: true }).click();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: test.info().outputPath("mobile-tamil-access.png") });
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.getByRole("combobox", { name: "மொழி: தமிழ்", exact: true }).selectOption("en");
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.getByRole("button", { name: "Logout", exact: true }).click();
  await browserSuperAdminSignIn(page, "superadmin@e2e.example.com");
  await page.getByRole("button", { name: "Support access", exact: true }).click();
  await page.getByRole("button", { name: "Open as Catalog Staff", exact: true }).click();
  const picker = page.getByRole("dialog", { name: "Open as Catalog Staff", exact: true });
  await picker.getByLabel("Search users").fill("catalogstaff@e2e.example.com");
  await picker.getByRole("radio").first().check();
  const popup = page.waitForEvent("popup");
  await picker.getByRole("button", { name: "Open in new tab", exact: true }).click();
  const support = await popup;
  try {
    await expect(support.getByRole("complementary", { name: "Support session" })).toBeVisible();
    const statuses = await support.evaluate(async () => {
      const { token } = JSON.parse(sessionStorage.getItem("atc.support-session.v1") || "{}");
      const headers = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };
      return Promise.all(
        ["/users/me/security", "/users/me/sessions", "/admin/staff"].map(
          async (path) => (await fetch(`/api/v1${path}`, { headers })).status,
        ),
      );
    });
    expect(statuses).toEqual([403, 403, 403]);
    await support.getByRole("button", { name: "End support session", exact: true }).click();
    await expect(
      support.getByRole("heading", {
        name: "Support session ended or could not be opened",
        exact: true,
      }),
    ).toBeVisible();
    expect((await command(page, "/users/me/security")).status).toBe(200);
  } finally {
    await support.close();
  }
});
