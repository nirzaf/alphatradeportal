import { expect, test } from "@playwright/test";
import { browserSuperAdminSignIn } from "./helpers";

test("@regression Super Admin checks Page deadlines and opens the existing reconnect route", async ({
  page,
}) => {
  await browserSuperAdminSignIn(page, "superadmin@e2e.example.com");
  const pageId = "9234567890123456789";
  const checkedAt = new Date().toISOString();
  const health = {
    pageId,
    connectionUpdatedAt: checkedAt,
    checkedAt,
    status: "ready",
    checks: [],
    dataAccessExpiresAt: "2099-01-20T11:30:00Z",
    expiresAt: null,
  };
  const calls: string[] = [];
  await page.route("**/api/v1/super-admin/facebook/pages", async (route) => {
    calls.push(route.request().method());
    await route.fulfill({
      json: [
        {
          pageId,
          pageName: "Example Page",
          connectedAt: "2025-01-01T10:00:00Z",
          verifiedAt: checkedAt,
          connectionUpdatedAt: checkedAt,
          health,
          hasStoredAuthorization: true,
        },
      ],
    });
  });
  await page.route("**/api/v1/admin/facebook/**", async (route) => {
    calls.push(route.request().method() + " " + new URL(route.request().url()).pathname);
    await route.fulfill({ json: health });
  });
  await page.getByRole("link", { name: "System settings" }).click();
  const panel = page.getByRole("region", { name: "Facebook Page connections" });
  await panel.getByRole("button", { name: "View Page status" }).click();
  await expect(panel.getByText("Verified by Meta")).toBeVisible();
  await expect(panel.getByText(/20 Jan 2099/)).toBeVisible();
  await expect(panel.getByText("Not reported")).toBeVisible();
  await panel.getByRole("button", { name: "Check access for Example Page" }).click();
  await expect(panel.getByRole("button", { name: "Refresh Page status" })).toBeEnabled();
  await expect(panel.getByRole("link", { name: "Reconnect in Marketing Hub" })).toHaveAttribute(
    "href",
    /section=business-content&marketingTab=connections/,
  );
  expect(calls).toEqual(["GET", "POST /api/v1/admin/facebook/pages/" + pageId + "/check", "GET"]);
  await panel.screenshot({
    path: test.info().outputPath("page-status.png"),
    animations: "disabled",
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await panel.getByRole("link").focus();
  expect(await panel.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
  await panel.screenshot({
    path: test.info().outputPath("page-mobile.png"),
    animations: "disabled",
  });
});
