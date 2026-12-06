import { expect, test } from "@playwright/test";
import { resolve } from "node:path";
import { browserSignIn, BUYER_URL, ADMIN_URL, latestOtp } from "./helpers";

test("@regression buyer submits a claim, Admin reviews it, and Buyer sees the update", async ({
  page,
  browser,
}) => {
  test.setTimeout(120_000);
  await browserSignIn(page, BUYER_URL, "buyer@e2e.example.com");
  await expect(page.getByRole("heading", { name: "All products" })).toBeVisible();

  await page.getByRole("link", { name: "My orders", exact: true }).click();
  await expect(page.getByRole("heading", { name: "My orders", exact: true })).toBeVisible();

  const orderRow = page.getByRole("row").filter({ hasText: "E2E-RESTORE-001" });
  await expect(orderRow).toBeVisible();
  await orderRow.getByRole("button", { name: "Submit claim", exact: true }).click();

  await expect(page.getByLabel("Claim reason")).toBeVisible();
  await expect(page.getByText("#E2E-RESTORE-001", { exact: true }).last()).toBeVisible();
  await page.getByLabel("Claim notes").fill("E2E damaged-item claim");
  await page
    .getByLabel("Evidence images")
    .setInputFiles(resolve("packages/shared/src/assets/atc-logo-transparent.png"));

  const quantity = page.getByRole("spinbutton", { name: "Quantity" });
  await quantity.fill("0");
  await page.getByRole("button", { name: "Submit claim", exact: true }).last().click();
  await expect(quantity).toHaveAttribute("aria-invalid", "true");
  await quantity.fill("1");
  await expect(quantity).not.toHaveAttribute("aria-invalid", "true");

  const claimResponse = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      response.url().includes("/api/v1/orders/E2E-RESTORE-001/claims"),
  );
  const attachmentResponse = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      /^\/api\/v1\/claims\/\d+\/attachments$/.test(new URL(response.url()).pathname),
  );
  await page.getByRole("button", { name: "Submit claim", exact: true }).last().click();

  const response = await claimResponse;
  expect(response.status()).toBe(201);
  const submitted = await response.json();
  expect((await attachmentResponse).status()).toBe(201);
  await expect(
    page.getByText("Your claim was accepted for review.", { exact: true }),
  ).toBeVisible();
  await expect(page.getByLabel("Claim reason")).toHaveCount(0);
  const adminContext = await browser.newContext();
  try {
    const admin = await adminContext.newPage();
    await browserSignIn(admin, ADMIN_URL, "admin@e2e.example.com");
    const requestedAfter = Date.now() - 1_000;
    const sendCode = admin.getByRole("button", { name: /Send verification code/i });
    if (await sendCode.isVisible().catch(() => false)) await sendCode.click();
    const code = await latestOtp(
      "admin@e2e.example.com",
      requestedAfter,
      "admin-email-verification",
    );
    await admin.getByLabel("Verification code", { exact: true }).fill(code);
    await admin.getByRole("button", { name: /Verify and continue/i }).click();
    await expect(admin.getByRole("heading", { name: "Platform overview" })).toBeVisible();
    await admin.goto(`${ADMIN_URL}/?section=orders&claim_orderNumber=E2E-RESTORE-001`);
    const claim = admin.locator("li").filter({ hasText: "E2E damaged-item claim" }).first();
    await expect(claim).toBeVisible();
    const review = admin.waitForResponse(
      (result) =>
        result.request().method() === "PATCH" &&
        result.url().endsWith(`/admin/claims/${submitted.id}`),
    );
    await claim.getByRole("button", { name: "Mark under review" }).click();
    expect((await review).status()).toBe(200);
    await page.goto(
      `${BUYER_URL}/?view=buyer&buyerSection=claims&claim_orderNumber=E2E-RESTORE-001`,
    );
    const buyerClaim = page
      .getByRole("article")
      .filter({ hasText: "E2E damaged-item claim" })
      .first();
    await expect(buyerClaim).toContainText(/under review/i);
    const download = page.waitForResponse(
      (result) =>
        result.request().method() === "GET" &&
        /\/claims\/\d+\/attachments\/\d+$/.test(result.url()),
    );
    await buyerClaim.getByRole("button", { name: /claim-.*\.webp/ }).click();
    const evidence = await download;
    expect(evidence.status()).toBe(200);
    expect(evidence.headers()["content-type"]).toContain("image/webp");
    const anonymous = await browser.newContext();
    try {
      const denied = await anonymous.request.get(evidence.url());
      expect([401, 403]).toContain(denied.status());
    } finally {
      await anonymous.close();
    }
  } finally {
    await adminContext.close();
  }
});
