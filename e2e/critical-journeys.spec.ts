import { expect, test } from "@playwright/test";
import { ADMIN_URL, BUYER_URL, browserSignIn, latestOtp } from "./helpers";

test.describe.configure({ mode: "serial" });

test("buyer completes a keyboard-operable order journey", async ({ page }) => {
  await page.goto(BUYER_URL);
  const identifier = page.getByLabel(/Email or mobile number/i);
  await identifier.focus();
  await page.keyboard.type("buyer@e2e.test");
  await page.keyboard.press("Tab");
  await expect(page.getByLabel("Password", { exact: true })).toBeFocused();
  await page.keyboard.type("TestingPassword12!");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");

  await expect(page.getByRole("heading", { name: "All products" })).toBeVisible();
  const addButton = page.getByRole("button", { name: "Add", exact: true }).first();
  await addButton.focus();
  await page.keyboard.press("Enter");
  const cartButton = page.getByRole("button", { name: "Shopping cart" });
  await cartButton.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog", { name: "Shopping cart" })).toBeVisible();
  const submitButton = page.getByRole("button", { name: /Submit order/i });
  await submitButton.focus();
  await expect(submitButton).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("status")).toContainText(/successfully submitted/i);

  await page.reload();
  await page.getByRole("button", { name: "Dashboard" }).click();
  await expect(page.getByText(/AT-[A-F0-9]{10}/).first()).toBeVisible();
});

test("admin completes OTP, rejects a buyer with a reason, and advances an order", async ({ page }) => {
  await browserSignIn(page, ADMIN_URL, "admin@e2e.test");
  await page.getByRole("button", { name: /Send verification code/i }).click();
  const code = await latestOtp("admin@e2e.test");
  await page.getByLabel("Verification code").fill(code);
  await page.getByRole("button", { name: /Verify and continue/i }).click();

  await expect(page.getByRole("heading", { name: "Platform overview" })).toBeVisible();
  await page.getByRole("button", { name: "Buyer management" }).click();
  const pendingRow = page.getByRole("row").filter({ hasText: "E2E Pending Buyer" });
  await pendingRow.getByRole("button", { name: /Reject E2E Pending Buyer/i }).click();
  const statusDialog = page.getByRole("dialog", { name: /Reject: E2E Pending Buyer/i });
  await statusDialog.getByLabel(/Reason/i).fill("Account details require correction");
  await statusDialog.getByRole("button", { name: "Confirm", exact: true }).click();
  await expect(pendingRow).toContainText("Rejected");

  await page.getByRole("button", { name: "Order management" }).click();
  const orderLink = page.getByRole("button", { name: /Order detail AT-/ }).first();
  await orderLink.click();
  const orderDialog = page.getByRole("dialog", { name: /AT-/ }).first();
  await orderDialog.getByRole("button", { name: "Approve", exact: true }).click();
  await orderDialog.getByLabel("Update status").selectOption("processing");
  await orderDialog.getByRole("button", { name: "Update status" }).click();
  await expect(orderDialog).toContainText("Processing");
});

test("buyer identity cannot enter the admin console", async ({ page }) => {
  await browserSignIn(page, ADMIN_URL, "buyer@e2e.test");
  await expect(page.getByRole("heading", { name: "Admin access only" })).toBeVisible();
});
