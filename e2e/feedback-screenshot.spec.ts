import { expect, test } from "@playwright/test";
import { ADMIN_URL, BUYER_URL, browserSignIn, latestOtp } from "./helpers";

test.describe.configure({ mode: "serial" });

async function expectScreenshotReady(page: Parameters<typeof browserSignIn>[0]): Promise<void> {
  const dialog = page.getByRole("dialog", { name: "Send feedback" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText("Screenshot ready", { exact: true })).toBeVisible();
  const preview = dialog.getByRole("img", { name: "Sanitized feedback screenshot" });
  await expect(preview).toBeVisible();
  await expect(preview).toHaveAttribute("src", /^blob:/);
}

test("@regression Buyer feedback captures a sanitized Tailwind 4 screenshot", async ({ page }) => {
  await browserSignIn(page, BUYER_URL, "buyer@e2e.example.com");
  await expect(page.getByRole("heading", { name: "All products" })).toBeVisible();

  await page.getByRole("button", { name: "Account menu", exact: true }).click();
  await page.getByRole("menuitem", { name: "Send feedback" }).click();

  await expectScreenshotReady(page);
});

test("@regression Admin feedback captures a sanitized Tailwind 4 screenshot", async ({ page }) => {
  await browserSignIn(page, ADMIN_URL, "admin@e2e.example.com");
  const requestedAfter = Date.now() - 1_000;
  const sendVerificationCode = page.getByRole("button", { name: /Send verification code/i });
  if (await sendVerificationCode.isVisible().catch(() => false)) await sendVerificationCode.click();
  const code = await latestOtp("admin@e2e.example.com", requestedAfter, "admin-email-verification");
  await page.getByLabel("Verification code", { exact: true }).fill(code);
  await page.getByRole("button", { name: /Verify and continue/i }).click();
  await expect(page.getByRole("heading", { name: "Platform overview" })).toBeVisible();

  await page.getByRole("button", { name: "Send feedback" }).click();

  await expectScreenshotReady(page);
});
