import { expect, test } from "@playwright/test";
import { ADMIN_URL, AUTH_URL, BUYER_URL, browserSignIn, latestOtp } from "./helpers";

test.describe.configure({ mode: "serial" });

test("buyer verifies a mandatory SMS OTP before mobile-number login", async ({ page }) => {
  const phoneNumber = "0771111111";
  const normalizedPhoneNumber = "+94771111111";
  const email = "mobile-buyer@e2e.example.com";

  await page.goto(BUYER_URL);
  await page.getByRole("button", { name: "Create buyer account" }).click();
  await page.getByLabel("Contact name").fill("E2E Mobile Buyer");
  await page.getByLabel("Mobile number").fill(phoneNumber);
  await page.getByLabel("Email (optional)").fill(email);
  await page.getByLabel("Password", { exact: true }).fill("TestingPassword12!");
  const buyerOtpRequestedAfter = Date.now() - 1_000;
  await page.getByRole("button", { name: "Send verification code" }).click();

  await expect(page.getByLabel("Verification code")).toBeVisible();
  await expect(page.getByRole("status")).toContainText("+9477****11");
  const tokenStatusBeforeVerification = await page.evaluate(async (authUrl) => {
    const response = await fetch(`${authUrl}/api/auth/token`, { credentials: "include" });
    return response.status;
  }, AUTH_URL);
  expect(tokenStatusBeforeVerification).toBe(401);

  const code = await latestOtp(email, buyerOtpRequestedAfter);
  await page.getByLabel("Verification code").fill(code);
  await page.getByRole("button", { name: "Verify and continue" }).click();
  await expect(page.getByRole("heading", { name: "Complete your trade profile" })).toBeVisible();

  await page.getByLabel("Business name").fill("E2E Mobile Buyer Business");
  await page.getByLabel("Contact name").fill("E2E Mobile Buyer");
  await page.getByLabel("District").fill("Colombo");
  await page.getByLabel("Business type").fill("Retailer");
  await page.getByRole("button", { name: "Submit for approval" }).click();
  await expect(page.getByRole("heading", { name: "Approval is pending" })).toBeVisible();

  await page.getByRole("button", { name: "Logout" }).click();
  await page.getByLabel("Email or mobile number").fill(normalizedPhoneNumber);
  await page.getByLabel("Password", { exact: true }).fill("TestingPassword12!");
  await page.getByRole("button", { name: "Sign in to portal" }).click();
  await expect(page.getByRole("heading", { name: "Approval is pending" })).toBeVisible();
});

test("buyer completes a keyboard-operable order journey", async ({ page }) => {
  await page.goto(BUYER_URL);
  const identifier = page.getByLabel(/Email or mobile number/i);
  await identifier.focus();
  await page.keyboard.type("buyer@e2e.example.com");
  await page.keyboard.press("Tab");
  await expect(page.getByLabel("Password", { exact: true })).toBeFocused();
  await page.keyboard.type("TestingPassword12!");
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "Show password" })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "Sign in to portal" })).toBeFocused();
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
  await expect(page.getByRole("status")).toContainText(/submitted successfully/i);

  await page.reload();
  await page.getByRole("button", { name: "Dashboard" }).click();
  await expect(page.getByText(/AT-[A-F0-9]{10}/).first()).toBeVisible();
});

test("admin completes OTP, rejects a buyer with a reason, and advances an order", async ({ page }) => {
  await browserSignIn(page, ADMIN_URL, "admin@e2e.example.com");
  const adminOtpRequestedAfter = Date.now() - 1_000;
  await page.getByRole("button", { name: /Send verification code/i }).click();
  const code = await latestOtp("admin@e2e.example.com", adminOtpRequestedAfter);
  await page.getByLabel("Verification code").fill(code);
  await page.getByRole("button", { name: /Verify and continue/i }).click();

  await expect(page.getByRole("heading", { name: "Platform overview" })).toBeVisible();
  const adminNavigation = page.getByLabel("ADMIN CONSOLE");
  await adminNavigation.getByRole("button", { name: "Buyer management" }).click();
  const pendingRow = page.getByRole("row").filter({ hasText: "E2E Pending Buyer" });
  await pendingRow.getByRole("button", { name: "Reject", exact: true }).click();
  const statusDialog = page.getByRole("dialog", { name: /Reject: E2E Pending Buyer/i });
  await statusDialog.getByLabel(/Reason/i).fill("Account details require correction");
  await statusDialog.getByRole("button", { name: "Confirm", exact: true }).click();
  await expect(pendingRow).toContainText("Rejected");

  await adminNavigation.getByRole("button", { name: "Order management" }).click();
  const orderLink = page.getByRole("button", { name: /order detail AT-[A-F0-9]{10}/i }).first();
  await orderLink.click();
  const orderDialog = page.getByRole("dialog", { name: /AT-/ }).first();
  await orderDialog.getByRole("button", { name: "Approve", exact: true }).click();
  await orderDialog.getByLabel("Update status").selectOption("processing");
  await orderDialog.getByRole("button", { name: "Update status" }).click();
  await expect(orderDialog).toContainText("Processing");
});

test("buyer identity cannot enter the admin console", async ({ page }) => {
  await browserSignIn(page, ADMIN_URL, "buyer@e2e.example.com");
  await expect(page.getByRole("heading", { name: "Admin access only" })).toBeVisible();
});
