import { expect, test, type Page } from "@playwright/test";
import { browserSuperAdminSignIn, SUPER_ADMIN_URL, ADMIN_URL, BUYER_URL } from "./helpers";

async function openAs(
  page: Page,
  portal: "admin" | "buyer",
  email: string,
  targetRole: "admin" | "buyer" | "catalog_staff" = portal,
) {
  await page.getByRole("button", { name: "Support access" }).click();
  await page
    .getByRole("button", {
      name:
        targetRole === "catalog_staff"
          ? "Open as Catalog Staff"
          : targetRole === "admin"
            ? "Open as Admin"
            : "Open as Buyer",
    })
    .click();
  const dialog = page.getByRole("dialog", {
    name:
      targetRole === "catalog_staff"
        ? "Open as Catalog Staff"
        : targetRole === "admin"
          ? "Open as Admin"
          : "Open as Buyer",
  });
  await dialog.getByLabel("Search users").fill(email);
  await dialog.getByRole("radio").first().check();
  await expect(dialog.getByLabel("Support reason")).toHaveCount(0);
  await expect(dialog.getByLabel("Type OPEN AS to confirm")).toHaveCount(0);
  await expect(dialog.getByRole("button", { name: "Open in new tab" })).toBeEnabled();
  await dialog.getByRole("button", { name: "Open in new tab" }).scrollIntoViewIfNeeded();
  await page.screenshot({ path: test.info().outputPath(`open-as-${portal}-picker.png`) });
  const popup = page.waitForEvent("popup");
  await dialog.getByRole("button", { name: "Open in new tab" }).click();
  return popup;
}

test("@regression Open as keeps Super Admin signed in while separate Buyer and Admin tabs use selected identities", async ({
  page,
}) => {
  const browserErrors: string[] = [];
  page
    .context()
    .on("page", (tab) => tab.on("pageerror", (error) => browserErrors.push(error.message)));
  await browserSuperAdminSignIn(page, "superadmin@e2e.example.com");
  const originalUrl = page.url();
  const buyer = await openAs(page, "buyer", "buyer@e2e.example.com");
  await expect(buyer.getByRole("complementary", { name: "Support session" })).toContainText(
    "Active Buyer (buyer #",
  );
  await expect(buyer).toHaveURL(BUYER_URL + "/");
  expect(await buyer.evaluate(() => window.opener === null)).toBe(true);
  await expect(page).toHaveURL(originalUrl);
  await expect(page.getByText("Elevated session", { exact: true })).toBeVisible();

  const admin = await openAs(page, "admin", "admin@e2e.example.com");
  await expect(admin.getByRole("complementary", { name: "Support session" })).toContainText(
    "E2E Administrator (admin #",
  );
  await expect(admin).toHaveURL(ADMIN_URL + "/");
  await expect(admin.getByRole("heading", { name: "Platform overview" })).toBeVisible();
  await admin.screenshot({ path: test.info().outputPath("admin-support.png") });
  await buyer.screenshot({ path: test.info().outputPath("buyer-support.png") });
  await buyer.reload();
  await expect(buyer.getByRole("complementary", { name: "Support session" })).toContainText(
    "Active Buyer (buyer #",
  );
  await page.reload();
  await expect(page.getByText("Elevated session", { exact: true })).toBeVisible();

  // Verify real backend role enforcement and retained target subject, using only
  // the synthetic test grant in this tab. No token leaves the browser test.
  const buyerAccess = await buyer.evaluate(async () => {
    const { token } = JSON.parse(sessionStorage.getItem("atc.support-session.v1") || "{}");
    const headers = { Authorization: `Bearer ${token}` };
    const me = await fetch("/api/v1/users/me", { headers });
    const denied = await fetch("/api/v1/admin/buyers", { headers });
    const blockedAuth = await fetch("/api/auth/change-password", {
      method: "POST",
      headers: { ...headers, "Content-Type": "application/json" },
      body: "{}",
    });
    const user = await me.json();
    const profile = await fetch("/api/v1/users/me/profile", {
      method: "PATCH",
      headers: { ...headers, "Content-Type": "application/json" },
      body: JSON.stringify({ business_name: user.business_name }),
    });
    return {
      user,
      forbidden: denied.status,
      blockedAuth: blockedAuth.status,
      profile: profile.status,
    };
  });
  expect(buyerAccess.user.email).toBe("buyer@e2e.example.com");
  expect(buyerAccess.forbidden).toBe(403);
  expect(buyerAccess.blockedAuth).toBe(403);
  expect(buyerAccess.profile).toBe(200);
  const audit = await page.evaluate(async (targetId) => {
    const { token } = await (await fetch("/api/auth/token")).json();
    const headers = { Authorization: `Bearer ${token}` };
    const operator = await (await fetch("/api/v1/users/me", { headers })).json();
    const events = await (
      await fetch(
        `/api/v1/super-admin/audit-logs?source=business&event_type=profile_updated&target=${targetId}`,
        { headers },
      )
    ).json();
    return { operator: operator.id, event: events.items[0] };
  }, buyerAccess.user.id);
  expect(audit.event.actor_id).toBe(audit.operator);
  expect(audit.event.metadata.new.support.target_id).toBe(buyerAccess.user.id);

  await buyer.getByRole("button", { name: "End support session" }).click();
  await expect(
    buyer.getByRole("heading", { name: "Support session ended or could not be opened" }),
  ).toBeVisible();
  await buyer.reload();
  await expect(
    buyer.getByRole("heading", { name: "Support session ended or could not be opened" }),
  ).toBeVisible();
  await expect(admin.getByRole("heading", { name: "Platform overview" })).toBeVisible();
  await page.reload();
  await expect(page.getByText("Elevated session", { exact: true })).toBeVisible();
  await admin.getByRole("button", { name: "Logout", exact: true }).click();
  await expect(
    admin.getByRole("heading", { name: "Support session ended or could not be opened" }),
  ).toBeVisible();
  await page.reload();
  await expect(page.getByText("Elevated session", { exact: true })).toBeVisible();
  await buyer.close();
  await admin.close();
  expect(browserErrors).toEqual([]);
});

test("@regression Open as Catalog Staff uses Admin while preserving staff-only permissions", async ({
  page,
}) => {
  await browserSuperAdminSignIn(page, "superadmin@e2e.example.com");
  const originalUrl = page.url();
  const staff = await openAs(page, "admin", "catalogstaff@e2e.example.com", "catalog_staff");
  await expect(staff.getByRole("complementary", { name: "Support session" })).toContainText(
    "E2E Catalog Staff (Catalog Staff #",
  );
  expect(new URL(staff.url()).origin).toBe(new URL(ADMIN_URL).origin);
  expect(new URL(staff.url()).pathname).toBe("/");
  await expect(
    staff.getByRole("heading", { name: "Catalog management", exact: true }),
  ).toBeVisible();
  await expect(staff.getByRole("button", { name: "Buyers", exact: true })).toHaveCount(0);
  await expect(staff.getByRole("button", { name: "Orders", exact: true })).toHaveCount(0);

  const access = await staff.evaluate(async () => {
    const { token } = JSON.parse(sessionStorage.getItem("atc.support-session.v1") || "{}");
    const headers = { Authorization: `Bearer ${token}` };
    const [products, buyers, staffUsers, superUsers, security] = await Promise.all([
      fetch("/api/v1/admin/products", { headers }),
      fetch("/api/v1/admin/buyers", { headers }),
      fetch("/api/v1/admin/staff", { headers }),
      fetch("/api/v1/super-admin/users", { headers }),
      fetch("/api/auth/change-password", {
        method: "POST",
        headers: { ...headers, "Content-Type": "application/json" },
        body: "{}",
      }),
    ]);
    return {
      products: products.status,
      buyers: buyers.status,
      staffUsers: staffUsers.status,
      superUsers: superUsers.status,
      security: security.status,
    };
  });
  expect(access).toEqual({
    products: 200,
    buyers: 403,
    staffUsers: 403,
    superUsers: 403,
    security: 403,
  });

  await staff.getByRole("button", { name: "End support session" }).click();
  await expect(
    staff.getByRole("heading", { name: "Support session ended or could not be opened" }),
  ).toBeVisible();
  await expect(page).toHaveURL(originalUrl);
  await expect(page.getByText("Elevated session", { exact: true })).toBeVisible();
});

test("@regression Open as preserves suspended Buyer restrictions", async ({ page }) => {
  await browserSuperAdminSignIn(page, "superadmin@e2e.example.com");
  const buyer = await openAs(page, "buyer", "suspended@e2e.example.com");
  await expect(buyer.getByRole("complementary", { name: "Support session" })).toContainText(
    "Suspended Buyer",
  );
  await expect(buyer.getByRole("heading", { name: /Account suspended/i })).toBeVisible();
  await buyer.getByRole("button", { name: "End support session" }).click();
  await expect(page).toHaveURL(new RegExp(SUPER_ADMIN_URL.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  await buyer.close();
});

test("@regression Open as fails closed across reloads when the browser blocks tab storage", async ({
  page,
  context,
}) => {
  await browserSuperAdminSignIn(page, "superadmin@e2e.example.com");
  await context.addInitScript(() => {
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key === "atc.support-session.v1")
        throw new DOMException("Tab storage blocked for this test", "SecurityError");
      return original.call(this, key, value);
    };
  });
  let exchanges = 0;
  context.on("request", (request) => {
    if (new URL(request.url()).pathname.endsWith("/support/exchange")) exchanges += 1;
  });
  const buyer = await openAs(page, "buyer", "buyer@e2e.example.com");
  const ended = buyer.getByRole("heading", {
    name: "Support session ended or could not be opened",
  });
  await expect(ended).toBeVisible();
  await expect(buyer).toHaveURL(BUYER_URL + "/#support=unavailable");
  await buyer.reload();
  await expect(ended).toBeVisible();
  expect(exchanges).toBe(0);
  await page.reload();
  await expect(page.getByText("Elevated session", { exact: true })).toBeVisible();
  await buyer.close();
});

test("@regression Super Admin logout revokes an already opened support tab", async ({ page }) => {
  await browserSuperAdminSignIn(page, "superadmin@e2e.example.com");
  const buyer = await openAs(page, "buyer", "buyer@e2e.example.com");
  await expect(buyer.getByRole("complementary", { name: "Support session" })).toContainText(
    "Active Buyer (buyer #",
  );
  await page.getByRole("button", { name: "Logout", exact: true }).click();
  await buyer.reload();
  await expect(
    buyer.getByRole("heading", { name: "Support session ended or could not be opened" }),
  ).toBeVisible();
  await buyer.close();
});
