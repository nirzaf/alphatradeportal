import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import {
  ADMIN_URL,
  AUTH_URL,
  BUYER_URL,
  SUPER_ADMIN_OTP_EMAIL,
  browserSignIn,
  latestOtp,
  latestPasswordResetLink,
} from "./helpers";

const SUPER_ADMIN_URL =
  process.env.SUPER_ADMIN_URL ?? process.env.E2E_SUPER_ADMIN_URL ?? "http://127.0.0.1:5175";
const TEST_RUSTFS_PUBLIC_URL =
  process.env.TEST_RUSTFS_PUBLIC_URL ??
  `${process.env.TEST_RUSTFS_URL ?? "http://127.0.0.1:59000"}/products`;
const STAGED_IMAGE_PATTERN = new RegExp(
  `${TEST_RUSTFS_PUBLIC_URL.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}/(?:products/staged|media)/`,
);
let criticalJourneyOrderNumber: string | undefined;

function provisionPendingBuyer(): string {
  const connection = process.env.TEST_DATABASE_PSQL_URL;
  if (!connection)
    throw new Error("An isolated test database is required for Super Admin journeys");
  const parsed = new URL(connection);
  if (
    !["test-db", "127.0.0.1", "localhost"].includes(parsed.hostname) ||
    parsed.pathname !== "/alphatrade_test"
  ) {
    throw new Error("Super Admin browser fixtures require the isolated AlphaTrade test database");
  }
  const identity = randomUUID();
  const account = randomUUID();
  const email = `approval-${identity}@e2e.example.com`;
  const sql = `BEGIN;
    INSERT INTO auth_users(id,name,email,email_verified,created_at,updated_at)
      VALUES ('${identity}','E2E Pending Buyer','${email}',true,NOW(),NOW());
    INSERT INTO auth_accounts(id,user_id,account_id,provider_id,issuer,password,created_at,updated_at)
      SELECT '${account}','${identity}','${identity}','credential','local:credential',password,NOW(),NOW()
      FROM auth_accounts
      WHERE user_id=(SELECT auth_user_id FROM portal_users WHERE lower(email)='admin@e2e.example.com')
        AND provider_id='credential'
      LIMIT 1;
    INSERT INTO portal_users(auth_user_id,business_name,contact_name,email,role,status)
      VALUES ('${identity}','E2E Pending Business','E2E Pending Buyer','${email}','buyer','pending_approval');
    COMMIT;`;
  execFileSync("psql", ["-X", "-v", "ON_ERROR_STOP=1", "-q", "-d", "alphatrade_test", "-c", sql], {
    env: {
      ...process.env,
      PGHOST: parsed.hostname,
      PGPORT: parsed.port || "5432",
      PGUSER: decodeURIComponent(parsed.username),
      PGPASSWORD: decodeURIComponent(parsed.password),
    },
    stdio: "pipe",
  });
  return email;
}

test.describe.configure({ mode: "serial" });

test("@smoke password visibility is accessible and consistent across all portals", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });

  for (const portalUrl of [BUYER_URL, ADMIN_URL, SUPER_ADMIN_URL]) {
    await page.goto(`${portalUrl}/reset-password?token=visibility-test`);
    const input = page.getByLabel("New password", { exact: true });
    const field = page.locator(".passwordField").first();
    const toggle = field.locator(".passwordToggle");

    await input.fill("VisiblePassword12!");
    await input.focus();
    await input.evaluate((element) =>
      (element as HTMLInputElement).setSelectionRange(3, 10, "forward"),
    );
    await toggle.click();

    await expect(input).toHaveAttribute("type", "text");
    await expect(input).toHaveValue("VisiblePassword12!");
    await expect(input).toBeFocused();
    await expect(toggle).toHaveAttribute("aria-pressed", "true");
    await expect(toggle).toHaveAccessibleName("Hide password");
    await expect
      .poll(() =>
        input.evaluate((element) => {
          const passwordInput = element as HTMLInputElement;
          return [passwordInput.selectionStart, passwordInput.selectionEnd];
        }),
      )
      .toEqual([3, 10]);

    const [fieldBox, toggleBox] = await Promise.all([field.boundingBox(), toggle.boundingBox()]);
    expect(fieldBox).not.toBeNull();
    expect(toggleBox).not.toBeNull();
    expect(toggleBox!.width).toBeGreaterThanOrEqual(44);
    expect(toggleBox!.height).toBeGreaterThanOrEqual(44);
    expect(toggleBox!.x).toBeGreaterThanOrEqual(fieldBox!.x);
    expect(toggleBox!.x + toggleBox!.width).toBeLessThanOrEqual(fieldBox!.x + fieldBox!.width + 1);

    await toggle.focus();
    await page.keyboard.press("Space");
    await expect(input).toHaveAttribute("type", "password");
    await expect(toggle).toBeFocused();
    await expect(toggle).toHaveAttribute("aria-pressed", "false");
  }
});

test("@regression password toggle keeps keyboard focus across a pending selection frame", async ({
  page,
}) => {
  type FrameWindow = Window & {
    pendingPasswordFrames?: () => number;
    flushPasswordFrames?: () => void;
  };

  for (const portalUrl of [BUYER_URL, ADMIN_URL, SUPER_ADMIN_URL]) {
    await page.goto(`${portalUrl}/reset-password?token=visibility-test`);
    const input = page.getByLabel("New password", { exact: true });
    const toggle = page.locator(".passwordField").first().locator(".passwordToggle");
    await input.fill("VisiblePassword12!");

    for (const keyboardBeforeFrame of [false, true]) {
      await input.focus();
      await input.evaluate((element) =>
        (element as HTMLInputElement).setSelectionRange(3, 10, "forward"),
      );
      const box = await toggle.boundingBox();
      expect(box).not.toBeNull();

      await page.evaluate(() => {
        const originalRequest = window.requestAnimationFrame.bind(window);
        const originalCancel = window.cancelAnimationFrame.bind(window);
        const pending = new Map<number, FrameRequestCallback>();
        let nextId = -1;
        window.requestAnimationFrame = (callback) => {
          const id = nextId--;
          pending.set(id, callback);
          return id;
        };
        window.cancelAnimationFrame = (id) => {
          if (id < 0) pending.delete(id);
          else originalCancel(id);
        };
        const controlled = window as FrameWindow;
        controlled.pendingPasswordFrames = () => pending.size;
        controlled.flushPasswordFrames = () => {
          window.requestAnimationFrame = originalRequest;
          window.cancelAnimationFrame = originalCancel;
          const callbacks = [...pending.values()];
          pending.clear();
          callbacks.forEach((callback) => callback(performance.now()));
        };
      });

      await page.mouse.click(box!.x + box!.width / 2, box!.y + box!.height / 2);
      await expect(input).toHaveAttribute("type", "text");
      await expect(input).toBeFocused();
      expect(
        await page.evaluate(() => (window as FrameWindow).pendingPasswordFrames?.()),
      ).toBeGreaterThan(0);
      await toggle.focus();
      if (keyboardBeforeFrame) await page.keyboard.press("Space");
      await page.evaluate(() => (window as FrameWindow).flushPasswordFrames?.());
      await expect(toggle).toBeFocused();
      if (!keyboardBeforeFrame) await page.keyboard.press("Space");

      await expect(input).toHaveAttribute("type", "password");
      await expect(input).toHaveValue("VisiblePassword12!");
      await expect(toggle).toBeFocused();
    }
  }
});

test("@regression @navigation referral registration keeps each tab on its own product", async ({
  page,
  context,
}) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto(`${BUYER_URL}/?product=1&source=facebook&redirect=https%3A%2F%2Finvalid.example`);
  await expect(page.getByRole("heading", { name: "Create buyer account" })).toBeVisible();
  await expect(page.getByLabel("Email address")).toHaveCount(0);
  await expect(page.getByLabel("Mobile number")).toBeVisible();
  await expect(page.getByText(/product #1 after verification/)).toBeVisible();
  await expect(page.getByLabel("Your name")).toBeEditable();
  await expect(page.getByLabel("Business name")).toBeEditable();
  await page.getByRole("button", { name: "Back to sign in" }).click();
  await expect(page.getByRole("button", { name: "Sign in to portal" })).toBeVisible();
  const second = await context.newPage();
  await second.goto(`${BUYER_URL}/?product=2`);
  await expect(second.getByText(/product #2 after verification/)).toBeVisible();
  await page.reload();
  await expect(page.getByRole("button", { name: "Sign in to portal" })).toBeVisible();
  await expect(page.getByText(/product #1 after verification/)).toBeVisible();
  expect(new URL(page.url()).origin).toBe(new URL(BUYER_URL).origin);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await second.close();
});

test("@regression buyer verifies a mandatory SMS OTP before mobile-number login", async ({
  page,
}, testInfo) => {
  // Projects and retries share the same seeded database. Derive a stable,
  // project-specific identity so the browser matrix is repeatable without
  // weakening duplicate-account behavior.
  const identitySeed = `${testInfo.project.name}:${testInfo.retry}`;
  const identityNumber = [...identitySeed]
    .reduce((hash, character) => (hash * 31 + character.charCodeAt(0)) % 10_000_000, 0)
    .toString()
    .padStart(7, "0");
  const phoneNumber = `077${identityNumber}`;
  const normalizedPhoneNumber = `+94${phoneNumber.slice(1)}`;

  await page.goto(BUYER_URL);
  await page.locator('a[href="/?auth=register"]:visible').first().click();
  await page.getByLabel("Mobile number").fill(phoneNumber);
  await page.getByLabel("Your name").fill("Test Buyer");
  await page.getByLabel("Business name").fill("Test Shop");

  await page.getByLabel("Password", { exact: true }).fill("TestingPassword12!");
  const buyerOtpRequestedAfter = Date.now() - 1_000;
  await page.getByRole("button", { name: "Continue" }).click();

  await expect(page.getByLabel("Verification code", { exact: true })).toBeVisible();
  await expect(page.getByRole("status")).toContainText(`+9477****${phoneNumber.slice(-2)}`);
  const tokenStatusBeforeVerification = await page.evaluate(async (authUrl) => {
    // Better Auth intentionally keeps the temporary first-factor session so
    // the OTP challenge can be completed. The security boundary is the JWT:
    // an unverified buyer must not be able to obtain a FastAPI access token.
    const response = await fetch(`${authUrl}/api/auth/token`, { credentials: "include" });
    return response.status;
  }, AUTH_URL);
  expect(tokenStatusBeforeVerification).toBe(401);

  const code = await latestOtp(
    normalizedPhoneNumber,
    buyerOtpRequestedAfter,
    "buyer-phone-verification",
  );
  await page.getByLabel("Verification code", { exact: true }).fill(code);
  await page.getByRole("button", { name: "Verify and continue" }).click();
  await expect(page.getByRole("heading", { name: "Approval is pending" })).toBeVisible();

  await page.getByRole("button", { name: "Logout" }).click();
  await page.locator('a[href="/?auth=login"]:visible').first().click();
  await page.getByLabel("Email or mobile number").fill(normalizedPhoneNumber);
  await page.getByLabel("Password", { exact: true }).fill("TestingPassword12!");
  await page.getByRole("button", { name: "Sign in to portal" }).click();
  await expect(page.getByRole("heading", { name: "Approval is pending" })).toBeVisible();
});

test("@smoke @agent-critical buyer completes a keyboard-operable order journey", async ({
  page,
}) => {
  let draft = { items: [] as Array<{ productId: number; quantity: number }>, version: 0 };
  await page.route(/\/api\/v1\/buyer\/draft-cart$/, async (route) => {
    if (route.request().method() === "PUT") {
      const body = route.request().postDataJSON() as typeof draft & { expectedVersion: number };
      draft = { items: body.items, version: body.expectedVersion + 1 };
    }
    await route.fulfill({ json: draft });
  });
  await page.goto(BUYER_URL);
  await page.locator('a[href="/?auth=login"]:visible').first().click();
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
  const addButton = page
    .getByRole("button", { name: "Add to cart", exact: true })
    .and(page.locator(":enabled"))
    .first();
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
  const confirmOrderButton = page.getByRole("button", { name: "Confirm and submit order" });
  await expect(confirmOrderButton).toBeEnabled();
  await confirmOrderButton.focus();
  await expect(confirmOrderButton).toBeFocused();
  const orderSubmission = page.waitForResponse(
    (response) =>
      /\/api\/(?:v1\/)?orders(?:\?|$)/.test(response.url()) &&
      response.request().method() === "POST",
  );
  await page.keyboard.press("Enter");
  const orderResponse = await orderSubmission;
  await expect(orderResponse.status()).toBe(200);
  const orderBody = (await orderResponse.json()) as { order_number?: string };
  criticalJourneyOrderNumber = orderBody.order_number;
  expect(criticalJourneyOrderNumber).toMatch(/^AT-[A-F0-9]{10}$/);
  const submissionNotice = page.getByText(/submitted successfully/i).first();
  const submissionCompleted = await submissionNotice.isVisible().catch(() => false);
  if (!submissionCompleted) {
    // A serial-suite retry can encounter the order created by the first
    // attempt. The dashboard order is the durable assertion in that case.
    await page.reload();
  } else {
    await expect(submissionNotice).toBeVisible();
  }

  const receipt = page.getByRole("dialog", { name: "Shopping cart" });
  await expect(receipt.getByText(criticalJourneyOrderNumber!, { exact: false })).toBeVisible();
  await receipt.getByRole("button", { name: "View order", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`buyerOrder=${criticalJourneyOrderNumber}`));
  await expect(page.getByRole("dialog")).toContainText(criticalJourneyOrderNumber!);
});

test("@regression @agent-critical admin completes OTP, rejects a buyer with a reason, and advances an order", async ({
  browser,
  page,
}) => {
  await browserSignIn(page, ADMIN_URL, "admin@e2e.example.com");
  const adminOtpRequestedAfter = Date.now() - 1_000;
  const sendAdminVerificationCode = page.getByRole("button", { name: /Send verification code/i });
  if (await sendAdminVerificationCode.isVisible().catch(() => false)) {
    await sendAdminVerificationCode.click();
  }
  const code = await latestOtp(
    "admin@e2e.example.com",
    adminOtpRequestedAfter,
    "admin-email-verification",
  );
  await page.getByLabel("Verification code", { exact: true }).fill(code);
  await page.getByRole("button", { name: /Verify and continue/i }).click();

  await expect(page.getByRole("heading", { name: "Platform overview" })).toBeVisible();
  const adminNavigation = page.getByLabel("ADMIN CONSOLE");
  await adminNavigation.getByRole("button", { name: "Buyer management" }).click();
  const pendingRow = page.getByRole("row").filter({ hasText: "E2E Pending Buyer" });
  const rejectButton = pendingRow.getByRole("button", { name: "Reject", exact: true });
  const canReject = await rejectButton.waitFor({ state: "visible", timeout: 5_000 }).then(
    () => true,
    () => false,
  );
  if (canReject) {
    await rejectButton.click();
    const statusDialog = page.getByRole("dialog", { name: /Reject: E2E Pending Buyer/i });
    await statusDialog.getByLabel(/Reason/i).fill("Account details require correction");
    const buyerStatusResponse = page.waitForResponse(
      (response) =>
        /\/api\/(?:v1\/)?admin\/buyers\/[^/]+\/status$/.test(response.url()) &&
        response.request().method() === "PATCH",
    );
    await statusDialog.getByRole("button", { name: "Confirm", exact: true }).click();
    const buyerStatusResult = await buyerStatusResponse;
    await expect(buyerStatusResult.status()).toBe(200);
    expect(await buyerStatusResult.json()).toMatchObject({ ok: true, notification_queued: true });
    await expect(page.getByText("Buyer application rejected", { exact: true })).toBeVisible();
    await expect(page.getByText("Email or SMS notification queued for delivery.")).toBeVisible();
    await page.reload();
    await page
      .getByLabel("ADMIN CONSOLE")
      .getByRole("button", { name: "Buyer management" })
      .click();
  } else {
    // A serial-suite retry may reach this test after its first attempt already
    // completed the rejection before a later journey failed.
    await expect(pendingRow).toContainText(/Rejected/i);
  }
  await expect(pendingRow).toContainText("Rejected");

  await adminNavigation.getByRole("button", { name: "Order management" }).click();
  expect(criticalJourneyOrderNumber).toMatch(/^AT-[A-F0-9]{10}$/);
  const activeBuyerOrderRow = page
    .getByRole("row")
    .filter({ hasText: criticalJourneyOrderNumber! });
  const orderLink = activeBuyerOrderRow.getByRole("button", {
    name: `ORDER DETAIL ${criticalJourneyOrderNumber}`,
  });
  const orderAccessibleName = await orderLink.getAttribute("aria-label");
  expect(orderAccessibleName).toMatch(/^ORDER DETAIL AT-[A-F0-9]{10}$/i);
  await orderLink.click();
  const orderDialog = page.getByRole("dialog", { name: /AT-/ }).first();
  const approveButton = orderDialog.getByRole("button", { name: "Approve", exact: true });
  const canApprove = await approveButton.waitFor({ state: "visible", timeout: 5_000 }).then(
    () => true,
    () => false,
  );
  if (canApprove) {
    const approvalResponse = page.waitForResponse(
      (response) =>
        /\/api\/(?:v1\/)?admin\/orders\/[^/]+\/approve$/.test(response.url()) &&
        response.request().method() === "POST",
    );
    await approveButton.click();
    const approvalResult = await approvalResponse;
    await expect(approvalResult.status()).toBe(200);
    await expect((await approvalResult.json()).status).toBe("approved");
    const updateStatusSelect = orderDialog.getByLabel("Update status");
    const updateStatusButton = orderDialog.getByRole("button", { name: "Update status" });
    await expect(updateStatusSelect).toBeVisible();
    const statusResponse = page.waitForResponse(
      (response) =>
        /\/api\/(?:v1\/)?admin\/orders\/[^/]+\/status$/.test(response.url()) &&
        response.request().method() === "PATCH",
    );
    await updateStatusSelect.selectOption("processing");
    // Approval refreshes the detail dialog asynchronously and keeps every
    // mutation control disabled until that refresh completes. Wait for the
    // actual operator affordance instead of racing React state.
    await expect(updateStatusSelect).toHaveValue("processing");
    await expect(updateStatusButton).toBeEnabled();
    await updateStatusButton.click();
    const statusResult = await statusResponse;
    await expect(statusResult.status()).toBe(200);
    await expect((await statusResult.json()).status).toBe("processing");
  }
  // The mutation response is durable, but the open detail dialog is not
  // automatically refetched by this dashboard. Reopen the same semantic order
  // after a reload so the assertion observes server state rather than stale UI.
  await page.reload();
  await page.getByLabel("ADMIN CONSOLE").getByRole("button", { name: "Order management" }).click();
  await page
    .getByRole("row")
    .filter({ hasText: "E2E Active Buyer" })
    .getByRole("button", { name: orderAccessibleName! })
    .click();
  const refreshedOrderDialog = page.getByRole("dialog", { name: /AT-/ }).first();
  await expect(refreshedOrderDialog).toContainText("Processing");

  const buyerContext = await browser.newContext({ acceptDownloads: true });
  const buyerPage = await buyerContext.newPage();
  try {
    await browserSignIn(buyerPage, BUYER_URL, "buyer@e2e.example.com");
    await buyerPage.getByRole("button", { name: "Account menu", exact: true }).click();
    await buyerPage.getByRole("menuitem", { name: "Overview" }).click();
    await expect(buyerPage.getByRole("heading", { name: /Active Buyer/i })).toBeVisible();
    const downloadButton = buyerPage
      .getByRole("button", { name: `Download Invoice (PDF) ${criticalJourneyOrderNumber}` })
      .first();
    await expect(downloadButton).toBeVisible();
    const [invoiceResponse, invoiceDownload] = await Promise.all([
      buyerPage.waitForResponse((response) =>
        response.url().endsWith(`/api/v1/orders/${criticalJourneyOrderNumber}/invoice`),
      ),
      buyerPage.waitForEvent("download"),
      downloadButton.click(),
    ]);
    expect(invoiceResponse.status()).toBe(200);
    expect(invoiceResponse.headers()["content-disposition"]).toContain(
      `Invoice-${criticalJourneyOrderNumber}.pdf`,
    );
    expect(invoiceDownload.suggestedFilename()).toBe(`Invoice-${criticalJourneyOrderNumber}.pdf`);
    const invoiceDownloadPath = await invoiceDownload.path();
    expect(invoiceDownloadPath).not.toBeNull();
    expect((await readFile(invoiceDownloadPath!)).subarray(0, 5).toString()).toBe("%PDF-");

    const invoicePreview = buyerPage.waitForEvent("popup");
    const previewResponsePromise = buyerPage.waitForResponse((response) =>
      response.url().endsWith(`/api/v1/orders/${criticalJourneyOrderNumber}/invoice`),
    );
    await buyerPage
      .getByRole("button", { name: `View invoice ${criticalJourneyOrderNumber}` })
      .first()
      .click();
    const previewPage = await invoicePreview;
    const previewResponse = await previewResponsePromise;
    expect(previewResponse.status()).toBe(200);
    expect(Number(previewResponse.headers()["content-length"])).toBeGreaterThan(5);
    // Chromium's built-in PDF viewer may abort the Blob navigation while it
    // takes ownership of the document, so the observable contract is the
    // opened popup plus the successful, non-empty authenticated PDF response.
    expect(previewPage.isClosed()).toBe(false);

    const recentOrderRow = buyerPage
      .getByRole("row")
      .filter({ hasText: criticalJourneyOrderNumber! })
      .first();
    await recentOrderRow.getByRole("button", { name: /Tracking/i }).click();
    const trackingDialog = buyerPage.getByRole("dialog", {
      name: new RegExp(criticalJourneyOrderNumber!),
    });
    await expect(
      trackingDialog.getByRole("button", { name: `View invoice ${criticalJourneyOrderNumber}` }),
    ).toBeVisible();
    await trackingDialog.getByRole("button", { name: "Cancel order" }).click();
    await trackingDialog
      .getByPlaceholder(/reason/i)
      .fill("Buyer cancellation after invoice generation");
    await trackingDialog.getByRole("button", { name: "Yes, Cancel Order" }).click();
    await expect(
      trackingDialog.getByRole("button", {
        name: `Download Invoice (PDF) ${criticalJourneyOrderNumber}`,
      }),
    ).toBeVisible();
  } finally {
    await buyerContext.close();
  }
});

test("@regression admin uploads a staged product image that is visible in the buyer catalog", async ({
  browser,
  page,
}) => {
  const productSuffix = Date.now().toString(36).toUpperCase();
  const productName = `E2E Image Product ${productSuffix}`;
  const productSku = `E2E-IMG-${productSuffix}`;
  const imageFixture = resolve(
    process.cwd(),
    "packages/shared/src/assets/atc-logo-transparent.png",
  );

  await browserSignIn(page, ADMIN_URL, "admin@e2e.example.com");
  const adminOtpRequestedAfter = Date.now() - 1_000;
  const sendAdminVerificationCode = page.getByRole("button", { name: /Send verification code/i });
  if (await sendAdminVerificationCode.isVisible().catch(() => false)) {
    await sendAdminVerificationCode.click();
  }
  const code = await latestOtp("admin@e2e.example.com", adminOtpRequestedAfter);
  await page.getByLabel("Verification code", { exact: true }).fill(code);
  await page.getByRole("button", { name: /Verify and continue/i }).click();

  const adminNavigation = page.getByLabel("ADMIN CONSOLE");
  await adminNavigation.getByRole("button", { name: "Catalog", exact: true }).click();
  await page.getByRole("button", { name: "Add product" }).first().click();
  // The dialog title changes to "Review enhanced images" after the product
  // is created. Keep one locator across that intentional state transition so
  // the assertion does not race an accessible-name update.
  const productDialog = page.getByRole("dialog", {
    name: /Add to catalog|Review enhanced images/,
  });
  await productDialog.getByLabel("SKU").fill(productSku);
  await productDialog.getByLabel("Product name").fill(productName);
  await productDialog
    .getByLabel("Description")
    .fill("Freshly packed test product created by the catalog image browser journey.");
  await productDialog
    .getByRole("combobox", { name: "Main category (required)", exact: true })
    .selectOption({ index: 1 });
  await productDialog
    .getByRole("textbox", { name: "Pack size (Optional)", exact: true })
    .fill("1 unit");
  await productDialog.getByLabel("Price (Rs.)", { exact: true }).fill("1250");
  await productDialog.getByRole("spinbutton", { name: "Stock (Optional)", exact: true }).fill("10");
  await productDialog.locator('input[name="product-images"]').setInputFiles(imageFixture);
  await expect(productDialog.getByText("Attached images: 1")).toBeVisible();
  await productDialog.getByRole("button", { name: "Add product" }).click();
  await expect(productDialog.getByAltText("Product image 1")).toBeVisible();
  // The dialog may auto-close after the image preview becomes visible. Reload
  // directly so that transient close timing cannot race the server-backed
  // catalog refresh.
  await page.reload();
  await page.getByRole("button", { name: "Catalog", exact: true }).click();
  await page.getByPlaceholder(/Search catalog/i).fill(productName);
  await expect(page.getByText(productName, { exact: true }).first()).toBeVisible();

  const buyerContext = await browser.newContext();
  const buyerPage = await buyerContext.newPage();
  try {
    await browserSignIn(buyerPage, BUYER_URL, "buyer@e2e.example.com");
    await buyerPage.getByPlaceholder(/Search products/i).fill(productName);
    const productCard = buyerPage.locator("article.productCard").filter({ hasText: productName });
    await expect(productCard).toBeVisible();
    const productImage = productCard.locator("img").first();
    await expect(productImage).toHaveAttribute("src", STAGED_IMAGE_PATTERN);
    await expect
      .poll(() =>
        productImage.evaluate(
          (image: HTMLImageElement) => image.complete && image.naturalWidth > 0,
        ),
      )
      .toBe(true);
  } finally {
    await buyerContext.close();
  }
});

test("@smoke buyer identity cannot enter the admin console", async ({ page }) => {
  await browserSignIn(page, ADMIN_URL, "buyer@e2e.example.com");
  await expect(page.getByRole("heading", { name: "Admin access required" })).toBeVisible();
});

test("@regression super admin completes the hardened control-plane and password-recovery journey", async ({
  page,
}) => {
  const superAdminEmail = "superadmin@e2e.example.com";
  const pendingBuyerEmail = provisionPendingBuyer();
  await page.route("**/api/v1/super-admin/cockpit/summary*", (route) =>
    route.fulfill({
      json: {
        generatedAt: "2026-08-19T11:00:00Z",
        period: { dateFrom: "2026-08-01", dateTo: "2026-08-19", mode: "current_month" },
        attention: { total: 0, critical: 0, warning: 0, info: 0, items: [] },
        buyers: {
          total: 10,
          active: 8,
          pending: 1,
          suspended: 1,
          disabled: 0,
          newDuringPeriod: 2,
          withOrdersDuringPeriod: 6,
          withoutRecentOrder: 2,
          recent: [],
        },
        orders: {
          total: 20,
          duringPeriod: 4,
          createdToday: 1,
          requiringAction: 0,
          grossOrderValue: "100000",
          periodGrossOrderValue: "25000",
          averageOrderValue: "6250",
          statusBreakdown: {
            submitted: 0,
            approved: 1,
            rejected: 0,
            processing: 1,
            dispatched: 1,
            delivered: 2,
            cancelled: 0,
          },
          recent: [],
        },
        catalog: {
          activeProducts: 8,
          inactiveProducts: 1,
          inStock: 7,
          outOfStock: 1,
          lowStock: 1,
          inventoryEnabled: true,
        },
        operations: {
          communications: {
            emailSent: 4,
            smsSent: 2,
            totalSent: 6,
            email: { pending: 0, processing: 0, failed: 0, completed: 0, oldestPendingAt: null },
            sms: { pending: 0, processing: 0, failed: 0, completed: 0, oldestPendingAt: null },
            dataAvailableFrom: "2026-08-01",
          },
          imageEnhancement: {
            pending: 0,
            processing: 0,
            failed: 0,
            completed: 1,
            oldestPendingAt: null,
          },
          mediaProcessing: {
            pending: 0,
            processing: 0,
            failed: 0,
            completed: 0,
            oldestPendingAt: null,
          },
          productUpload: {
            pending: 0,
            processing: 0,
            failed: 0,
            completed: 0,
            oldestPendingAt: null,
          },
          queueHealth: "configured",
        },
        health: {
          status: "healthy",
          checks: {
            database: "ok",
            auth_service: "ok",
            object_storage: "ok",
            logs: "ok",
            gemini: "disabled",
            email_provider: "configured",
            sms_provider: "delegated",
          },
          observability: {
            status: "ok",
            recentErrors: 0,
            recentWarnings: 0,
            latestCriticalAt: null,
          },
        },
        security: {
          failedLogins: 0,
          otpFailures: 0,
          passwordResetActivity: 0,
          suspendedDisabledAccounts: 1,
          activeSessions: 1,
          privilegedActions: 2,
        },
        recentActivity: [],
      },
    }),
  );
  await page.route("**/api/v1/super-admin/logs**", async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith("/sources"))
      return route.fulfill({ json: { sources: ["alphatrade-app"] } });
    if (url.pathname.endsWith("/export"))
      return route.fulfill({
        json: {
          rows: [
            {
              ts: "1720000000000000000",
              service: "alphatrade-app",
              level: "info",
              message: "e2e export log entry",
              labels: {},
            },
          ],
        },
      });
    return route.fulfill({
      json: {
        service: "all",
        limit: 200,
        cursor: "1720000000000000000",
        results: [
          {
            ts: "1720000000000000000",
            service: "alphatrade-app",
            level: "info",
            message: "e2e live log entry",
            labels: { correlation_id: "e2e-trace-1234" },
          },
        ],
      },
    });
  });
  await page.route("**/api/v1/system/logs/e2e-trace-1234", (route) =>
    route.fulfill({
      json: {
        correlation_id: "e2e-trace-1234",
        count: 1,
        duration_ms: 3,
        events: [
          {
            ts: "1720000000000000000",
            service: "alphatrade-app",
            level: "info",
            message: "e2e live log entry",
          },
        ],
      },
    }),
  );
  const otpRequestedAfter = Date.now() - 1_000;
  await browserSignIn(page, SUPER_ADMIN_URL, superAdminEmail);
  await expect(page.getByLabel("Verification code", { exact: true })).toBeVisible();
  const code = await latestOtp(
    SUPER_ADMIN_OTP_EMAIL,
    otpRequestedAfter,
    "super-admin-email-verification",
  );
  await page.getByLabel("Verification code", { exact: true }).fill(code);
  await page.getByRole("button", { name: "Verify and continue" }).click();
  await expect(page.getByRole("heading", { name: "Overview" })).toBeVisible();

  await expect(page.getByRole("heading", { name: "Needs attention" })).toBeVisible();
  await expect(page.getByText("No attention categories in the available summary.")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Business summary" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Services & queues" })).toBeVisible();
  for (const queue of ["Email", "SMS", "Image enhancement", "Media processing", "Product upload"])
    await expect(page.getByText(queue, { exact: true })).toBeVisible();
  await expect(page.getByText("New buyer registrations")).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Communications accepted", exact: true }),
  ).toBeVisible();
  await expect(page.locator("#cockpit-disclosure-communications")).toBeVisible();

  const navigation = page.getByRole("navigation", { name: "Super Admin navigation" });
  await navigation.getByRole("link", { name: "Communication Usage" }).click();
  await expect(page.locator("h1", { hasText: "Communication Usage" })).toBeVisible();
  await navigation.getByRole("link", { name: "System health" }).click();
  await expect(page.locator("h1", { hasText: "System health" })).toBeVisible();
  await navigation.getByRole("link", { name: "Database operations" }).click();
  await expect(page.getByRole("heading", { name: "Users" })).toBeVisible();
  await expect(
    page.getByText(
      "Records are read-only here. Management actions use validated, audited workflows.",
    ),
  ).toBeVisible();

  await navigation.getByRole("link", { name: "Live logs" }).click();
  await expect(page.getByText("e2e live log entry")).toBeVisible();
  await expect(
    page.getByText(
      "JSON export includes INFO-level logs only. The level filter does not affect exports.",
    ),
  ).toBeVisible();
  const [logsDownload] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Export JSON" }).click(),
  ]);
  expect(logsDownload.suggestedFilename()).toBe("super-admin-logs.json");
  const logsDownloadPath = await logsDownload.path();
  expect(logsDownloadPath).toBeTruthy();
  const logsExport = JSON.parse(await readFile(logsDownloadPath!, "utf8")) as {
    rows: Array<{ level: string; message: string }>;
  };
  expect(logsExport.rows).toHaveLength(1);
  expect(logsExport.rows[0]).toMatchObject({ level: "info", message: "e2e export log entry" });
  await page.getByRole("button", { name: "Pause live logs" }).click();
  await page.getByRole("button", { name: "e2e-trace-1234" }).click();
  await expect(
    page.getByRole("heading", { name: /Correlation trace: e2e-trace-1234/ }),
  ).toBeVisible();

  await navigation.getByRole("link", { name: "All users" }).click();
  const pendingBuyerRow = page.getByRole("row").filter({ hasText: pendingBuyerEmail });
  await pendingBuyerRow.getByRole("button", { name: "active" }).click();
  let actionDialog = page.getByRole("dialog");
  await actionDialog
    .getByLabel("Reason for this privileged action")
    .fill("Approve the corrected deterministic buyer account");
  await actionDialog.getByLabel(/Type .* to confirm/).fill(pendingBuyerEmail);
  await actionDialog.getByRole("button", { name: "Confirm" }).click();
  await expect(pendingBuyerRow).toContainText("Active");

  await navigation.getByRole("link", { name: "System settings" }).click();
  const maintenanceMode = page.getByLabel("Buyer maintenance mode");
  const webhookReceiver = page.getByLabel("Order webhook receiver URL");
  await expect(page.getByText(/Delivery is disabled/)).toBeVisible();
  const originalWebhookReceiver = await webhookReceiver.inputValue();
  const refreshSettings = page.getByRole("button", { name: "Refresh data", exact: true });
  await expect(refreshSettings).toBeEnabled();
  const originalMaintenanceMode = await maintenanceMode.isChecked();
  expect(originalMaintenanceMode, "The disposable stack must allow Buyer checkouts").toBe(false);

  async function confirmSettingsSave(expectedMaintenanceMode: boolean, expectedReceiver: string) {
    const settingsResponse = (method: string) =>
      page.waitForResponse(
        (response) =>
          new URL(response.url()).pathname === "/api/v1/super-admin/settings" &&
          response.request().method() === method,
      );
    // The dialog closes before runAction's settings refetch finishes. Wait for
    // persisted data and the settled UI before another edit can race that refetch.
    const patched = settingsResponse("PATCH");
    const reloaded = settingsResponse("GET");
    await actionDialog.getByRole("button", { name: "Confirm" }).click();
    for (const response of await Promise.all([patched, reloaded])) {
      expect(response.ok(), await response.text()).toBe(true);
      const payload = await response.json();
      expect(payload.values.buyer_maintenance_mode).toBe(expectedMaintenanceMode);
      expect(payload.values.order_webhook_receiver_url).toBe(expectedReceiver);
    }
    await expect(actionDialog).not.toBeVisible();
    await expect(refreshSettings).toBeEnabled();
    await expect(maintenanceMode).toBeChecked({ checked: expectedMaintenanceMode });
    await expect(webhookReceiver).toHaveValue(expectedReceiver);
  }
  await maintenanceMode.setChecked(!originalMaintenanceMode);
  await webhookReceiver.fill("https://receiver.example/orders");
  await page.getByRole("button", { name: "Save settings" }).click();
  actionDialog = page.getByRole("dialog");
  await actionDialog
    .getByLabel("Reason for this privileged action")
    .fill("Exercise the audited runtime settings workflow");
  await actionDialog.getByLabel(/Type APPLY SETTINGS to confirm/).fill("APPLY SETTINGS");
  await confirmSettingsSave(!originalMaintenanceMode, "https://receiver.example/orders");

  // Leave the shared disposable stack ready for later real Buyer checkouts.
  await maintenanceMode.setChecked(originalMaintenanceMode);
  await webhookReceiver.fill(originalWebhookReceiver);
  await page.getByRole("button", { name: "Save settings" }).click();
  actionDialog = page.getByRole("dialog");
  await actionDialog
    .getByLabel("Reason for this privileged action")
    .fill("Restore runtime settings after the control-plane regression");
  await actionDialog.getByLabel(/Type APPLY SETTINGS to confirm/).fill("APPLY SETTINGS");
  await confirmSettingsSave(originalMaintenanceMode, originalWebhookReceiver);
  await expect(maintenanceMode).not.toBeChecked();

  await navigation.getByRole("link", { name: "Orders" }).click();
  const overrideOrder = page.getByRole("row").filter({ hasText: "E2E-OVERRIDE-001" });
  await overrideOrder.getByRole("button", { name: "Override order decision" }).click();
  actionDialog = page.getByRole("dialog");
  await actionDialog
    .getByLabel("Reason for this privileged action")
    .fill("Approve the deterministic order after manual review");
  await actionDialog.getByLabel(/Type E2E-OVERRIDE-001 to confirm/).fill("E2E-OVERRIDE-001");
  await actionDialog.getByRole("button", { name: "Confirm" }).click();
  await expect(overrideOrder).toContainText("Approve");

  await navigation.getByRole("link", { name: "Audit logs" }).click();
  await page.getByLabel("Target").fill("E2E-OVERRIDE-001");
  await page.getByRole("button", { name: "Filters" }).click();
  await expect(page.getByText("Approve the deterministic order after manual review")).toBeVisible();

  await page.getByRole("button", { name: "Logout" }).click();
  await page.getByLabel("Business email").fill(superAdminEmail);
  const resetRequestedAfter = Date.now() - 1_000;
  await page.getByRole("button", { name: "Forgot password?" }).click();
  await expect(page.getByText(/password reset link will arrive shortly/i)).toBeVisible();
  await page.goto(await latestPasswordResetLink(superAdminEmail, resetRequestedAfter));
  await expect(page).toHaveURL(/\/reset-password\?token=/);
  await page.getByLabel("New password", { exact: true }).fill("TestingPassword13!");
  await page.getByLabel("Confirm password", { exact: true }).fill("TestingPassword13!");
  await page.getByRole("button", { name: "Update password" }).click();
  await expect(page.getByText(/password was changed/i)).toBeVisible();

  await page.goto(SUPER_ADMIN_URL);
  await page.getByLabel("Business email").fill(superAdminEmail);
  await page.getByLabel("Password", { exact: true }).fill("TestingPassword13!");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByLabel("Verification code", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Send verification code" })).toHaveCount(0);
});
