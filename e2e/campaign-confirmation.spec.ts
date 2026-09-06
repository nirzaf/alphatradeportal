import { expect, test } from "@playwright/test";
import { ADMIN_URL, browserAdminSignIn } from "./helpers";

test("@regression campaign requires a current audience preview and explicit confirmation", async ({
  page,
}) => {
  await browserAdminSignIn(page, "admin@e2e.example.com");
  await page.goto(`${ADMIN_URL}/?section=business-content`);
  await page.getByLabel("Promotional Banner Image URL").fill(`${ADMIN_URL}/favicon.ico`);
  await page.getByLabel("Show Banner to Buyers").check();
  await page
    .locator('[name="content-change-reason"]')
    .fill("Isolated campaign confirmation regression");
  const saved = page.waitForResponse(
    (response) =>
      response.request().method() === "PATCH" && response.url().endsWith("/admin/business-content"),
  );
  await page.getByRole("button", { name: "Save business content", exact: true }).click();
  expect((await saved).status()).toBe(200);
  const send = page.getByRole("button", { name: "Broadcast to selected Buyers", exact: true });
  await expect(send).toBeDisabled();
  const preview = page.waitForResponse((response) => response.url().endsWith("/broadcast/preview"));
  await page.getByRole("button", { name: "Preview audience", exact: true }).click();
  expect((await preview).status()).toBe(200);
  await expect(send).toBeEnabled();
  await page.getByLabel("Province", { exact: true }).fill("No matching E2E province");
  await expect(send).toBeDisabled();
  const narrowed = page.waitForResponse((response) =>
    response.url().endsWith("/broadcast/preview"),
  );
  await page.getByRole("button", { name: "Preview audience", exact: true }).click();
  expect((await narrowed).status()).toBe(200);
  await send.click();
  const confirmation = page.getByRole("dialog", { name: "Confirm Promotional Broadcast" });
  await expect(confirmation).toContainText("No matching E2E province");
  await page.keyboard.press("Escape");
  await expect(confirmation).toHaveCount(0);
  await expect(send).toBeFocused();
  await send.click();
  const broadcast = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      response.url().endsWith("/business-content/broadcast"),
  );
  await confirmation
    .getByRole("button", { name: "Broadcast to selected Buyers", exact: true })
    .click();
  const response = await broadcast;
  expect(response.status()).toBe(202);
  expect(response.request().postDataJSON()).toMatchObject({ expectedAudienceCount: 0 });
  expect(await response.json()).toMatchObject({ audience_count: 0 });
});
