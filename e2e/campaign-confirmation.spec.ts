import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { expect, test } from "@playwright/test";
import { ADMIN_URL, browserAdminSignIn } from "./helpers";

function provisionIndependentReviewer(imageUrl: string): { email: string; productId: string } {
  const connection = process.env.TEST_DATABASE_PSQL_URL;
  if (!connection)
    throw new Error("An isolated test database is required for promotion browser tests");
  const parsed = new URL(connection);
  if (
    !["test-db", "127.0.0.1", "localhost"].includes(parsed.hostname) ||
    parsed.pathname !== "/alphatrade_test"
  ) {
    throw new Error("Promotion browser fixtures require the isolated AlphaTrade test database");
  }

  const identity = randomUUID();
  const account = randomUUID();
  const email = `promotion-${identity}@e2e.example.com`;
  const productSku = `E2E-PROMO-${identity.slice(0, 8).toUpperCase()}`;
  const productName = `E2E Promotion Product ${identity.slice(0, 8)}`;
  const sql = `BEGIN;
    INSERT INTO auth_users(id,name,email,email_verified,created_at,updated_at)
      VALUES ('${identity}','Promotion Reviewer','${email}',true,NOW(),NOW());
    INSERT INTO auth_accounts(id,user_id,account_id,provider_id,issuer,password,created_at,updated_at)
      SELECT '${account}','${identity}','${identity}','credential','local:credential',password,NOW(),NOW()
      FROM auth_accounts
      WHERE user_id=(SELECT auth_user_id FROM portal_users WHERE lower(email)='admin@e2e.example.com')
        AND provider_id='credential'
      LIMIT 1;
    INSERT INTO portal_users(auth_user_id,business_name,contact_name,email,role,status)
      VALUES ('${identity}','Promotion test','Promotion Reviewer','${email}','admin','active');
    INSERT INTO products(sku,name,category,description,pack,price,stock,reserved_stock,order_increment,minimum_order,active,image_url)
      SELECT '${productSku}','${productName}',name,'Synthetic promotion product','each',1250,0,0,1,1,true,'${imageUrl}'
      FROM product_categories ORDER BY id LIMIT 1;
    INSERT INTO product_images(product_id,url,position)
      SELECT id,'${imageUrl}',0 FROM products WHERE sku='${productSku}';
    SELECT id FROM products WHERE sku='${productSku}';
    COMMIT;`;
  const productId = execFileSync(
    "psql",
    ["-X", "-v", "ON_ERROR_STOP=1", "-qAt", "-d", "alphatrade_test", "-c", sql],
    {
      encoding: "utf8",
      env: {
        ...process.env,
        PGHOST: parsed.hostname,
        PGPORT: parsed.port || "5432",
        PGUSER: decodeURIComponent(parsed.username),
        PGPASSWORD: decodeURIComponent(parsed.password),
      },
      stdio: "pipe",
    },
  ).trim();
  if (!/^\d+$/.test(productId)) throw new Error("Promotion product fixture was not created");
  return { email, productId };
}

test("@regression promotion requires independent approval before preview, broadcast, and schedule", async ({
  page,
}) => {
  test.setTimeout(180_000);
  const promotionAssetUrl = new URL("/e2e-promotion-fixture.png", ADMIN_URL).toString();
  const { email: reviewerEmail, productId } = provisionIndependentReviewer(promotionAssetUrl);
  const imageFixture = await readFile(
    resolve(process.cwd(), "packages/shared/src/assets/atc-logo-transparent.png"),
  );
  await page.route(promotionAssetUrl, (route) =>
    route.fulfill({ status: 200, contentType: "image/png", body: imageFixture }),
  );
  await browserAdminSignIn(page, "admin@e2e.example.com");
  const productsResponsePromise = page.waitForResponse(
    (response) =>
      response.request().method() === "GET" &&
      response.url().endsWith("/admin/promotions/products"),
  );
  await page.goto(`${ADMIN_URL}/?section=business-content`);
  await expect(page.getByRole("heading", { name: "Promotions and review" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Broadcast to selected Buyers" })).toHaveCount(0);
  const productsResponse = await productsResponsePromise;
  expect(productsResponse.status()).toBe(200);
  expect(await productsResponse.json()).toEqual(
    expect.arrayContaining([expect.objectContaining({ id: Number(productId) })]),
  );

  await page.getByRole("button", { name: "New draft", exact: true }).click();
  await page.getByRole("combobox", { name: "Product", exact: true }).selectOption(productId);
  await page.getByLabel("English caption", { exact: true }).fill("E2E approved product promotion");
  await page.getByLabel("Tamil caption", { exact: true }).fill("சோதனை விளம்பரம்");
  await page.getByLabel("Sinhala caption", { exact: true }).fill("පරීක්ෂණ ප්‍රවර්ධනය");
  await page
    .getByRole("group", { name: "Campaign audience" })
    .getByLabel("Province", { exact: true })
    .fill("No matching E2E province");
  await page
    .getByLabel("Reason for this action", { exact: true })
    .fill("Create isolated E2E promotion");
  const saved = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" && response.url().endsWith("/admin/promotions"),
  );
  await page.getByRole("button", { name: "Save new revision", exact: true }).click();
  expect((await saved).status()).toBe(200);
  await expect(page.getByText("A new immutable promotion revision was saved.")).toBeVisible();

  await page
    .getByLabel("Reason for this action", { exact: true })
    .fill("Submit isolated promotion for review");
  const submitted = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      response.url().endsWith("/admin/promotions/revisions/submit"),
  );
  await page.getByRole("button", { name: "Submit for review", exact: true }).click();
  expect((await submitted).status()).toBe(200);
  await expect(page.getByText(/Status: submitted/)).toBeVisible();

  const browser = page.context().browser();
  if (!browser) throw new Error("A browser context is required for the independent review journey");
  const reviewerContext = await browser.newContext();
  try {
    const reviewer = await reviewerContext.newPage();
    await browserAdminSignIn(reviewer, reviewerEmail);
    await reviewer.goto(`${ADMIN_URL}/?section=business-content`);
    await expect(reviewer.getByText(/Status: submitted/)).toBeVisible();
    await reviewer
      .getByLabel("Reason for this action", { exact: true })
      .fill("Independent review approved");
    const approved = reviewer.waitForResponse(
      (response) =>
        response.request().method() === "POST" &&
        response.url().endsWith("/admin/promotions/revisions/review"),
    );
    await reviewer.getByRole("button", { name: "Approve", exact: true }).click();
    expect((await approved).status()).toBe(200);
    await expect(reviewer.getByText(/Status: approved/)).toBeVisible();

    const preview = reviewer.waitForResponse((response) =>
      response.url().endsWith("/admin/business-content/broadcast/preview"),
    );
    await reviewer.getByRole("button", { name: "Preview audience", exact: true }).click();
    expect((await preview).status()).toBe(200);
    const queueCampaign = reviewer.getByRole("button", {
      name: "Review and queue campaign",
      exact: true,
    });
    await expect(queueCampaign).toBeEnabled();
    await queueCampaign.click();
    const confirmation = reviewer.getByRole("dialog", { name: "Confirm campaign audience" });
    await expect(confirmation).toContainText("Province: No matching E2E province");

    const broadcast = reviewer.waitForResponse(
      (response) =>
        response.request().method() === "POST" &&
        response.url().endsWith("/admin/business-content/broadcast"),
    );
    await confirmation
      .getByRole("button", { name: "Broadcast to selected Buyers", exact: true })
      .click();
    const broadcastResponse = await broadcast;
    expect(broadcastResponse.status()).toBe(202);
    expect(broadcastResponse.request().postDataJSON()).toMatchObject({
      audience: { province: "No matching E2E province" },
      expectedAudienceCount: 0,
    });
    await expect(reviewer.getByText(/The approved campaign was queued/)).toBeVisible();

    const scheduled = reviewer.waitForResponse(
      (response) =>
        response.request().method() === "POST" &&
        response.url().endsWith("/admin/promotions/schedules"),
    );
    await reviewer.getByRole("button", { name: "Schedule approved revision", exact: true }).click();
    expect((await scheduled).status()).toBe(200);
    await expect(reviewer.getByText("The approved revision was scheduled.")).toBeVisible();
  } finally {
    await reviewerContext.close();
  }
});
