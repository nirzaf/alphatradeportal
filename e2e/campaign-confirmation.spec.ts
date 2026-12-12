import { execFileSync } from "node:child_process";
import { randomInt, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { ADMIN_URL, BUYER_URL, browserAdminSignIn, browserSignIn, latestOtp } from "./helpers";

function provisionIndependentReviewer(imageUrl: string): {
  email: string;
  productId: string;
  productName: string;
} {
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
  return { email, productId, productName };
}

async function selectFixturePromotion(page: Page, productName: string) {
  await page.getByRole("button", { name: new RegExp(productName) }).click();
}

function promotionOutcome(page: Page, label: string) {
  return page
    .getByRole("heading", { name: "Recorded promotion outcomes" })
    .locator("..")
    .getByText(label, { exact: true })
    .locator("..")
    .locator("dd");
}

test("@regression promotion requires independent approval before preview, broadcast, and schedule", async ({
  page,
}) => {
  test.setTimeout(240_000);
  const promotionAssetUrl = new URL("/e2e-promotion-fixture.png", ADMIN_URL).toString();
  const {
    email: reviewerEmail,
    productId,
    productName,
  } = provisionIndependentReviewer(promotionAssetUrl);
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
  const campaignsUrl = `${ADMIN_URL}/?section=business-content&marketingTab=calendar&marketingView=campaigns`;
  await page.goto(`${ADMIN_URL}/?section=business-content&marketingTab=calendar`);
  await page.getByRole("link", { name: "Banner and campaign drafts" }).click();
  await expect(page).toHaveURL(campaignsUrl);
  await expect(page.getByRole("heading", { name: "Banner and campaign drafts" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Create Facebook post" })).toHaveCount(0);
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
  const savedResponse = await saved;
  expect(savedResponse.status()).toBe(200);
  const { revisionId } = (await savedResponse.json()) as { revisionId: string };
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
    await reviewer.addInitScript(() => {
      Object.defineProperty(navigator, "share", { configurable: true, value: undefined });
      Object.defineProperty(navigator, "clipboard", {
        configurable: true,
        value: {
          writeText: async (text: string) => {
            if (
              (window as Window & { promotionClipboardFailure?: boolean }).promotionClipboardFailure
            )
              throw new Error("Synthetic clipboard failure");
            (window as Window & { promotionClipboard?: string }).promotionClipboard = text;
          },
        },
      });
    });
    await browserAdminSignIn(reviewer, reviewerEmail);
    await reviewer.goto(campaignsUrl);
    await selectFixturePromotion(reviewer, productName);
    await expect(reviewer.getByText(/Status: submitted/)).toBeVisible();
    await expect(reviewer.getByRole("button", { name: "Open share options" })).toHaveCount(0);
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

    await reviewer.getByLabel("Caption language for handoff").selectOption("ta");
    await reviewer.getByRole("button", { name: "Open share options" }).click();
    await expect
      .poll(() =>
        reviewer.evaluate(
          () => (window as Window & { promotionClipboard?: string }).promotionClipboard,
        ),
      )
      .toContain("சோதனை விளம்பரம்\n");
    const shared = await reviewer.evaluate(
      () => (window as Window & { promotionClipboard?: string }).promotionClipboard ?? "",
    );
    const sharedLink = new URL(shared.split("\n")[1]!);
    expect(sharedLink.searchParams.get("product")).toBe(productId);
    expect(new URLSearchParams(sharedLink.hash.slice(1)).get("promotion")).toBe(revisionId);
    await expect(reviewer.getByText("The Buyer product link was copied.")).toBeVisible();
    await reviewer.evaluate(() => {
      (window as Window & { promotionClipboardFailure?: boolean }).promotionClipboardFailure = true;
    });
    await reviewer.getByRole("button", { name: "Open share options" }).click();
    const manualCopy = reviewer.getByRole("textbox", {
      name: "Clipboard unavailable. Copy this value manually.",
    });
    await expect(manualCopy).toBeVisible();
    const manualCopyText = await manualCopy.inputValue();
    expect(manualCopyText).toContain("சோதனை விளம்பரம்");
    expect(manualCopyText).toContain(`promotion=${revisionId}`);
    await expect(reviewer.getByText("The Buyer product link was copied.")).toHaveCount(0);

    const buyerContext = await browser.newContext({ viewport: { width: 390, height: 844 } });
    try {
      const buyer = await buyerContext.newPage();
      await browserSignIn(buyer, BUYER_URL, "buyer@e2e.example.com");
      await expect(buyer.getByRole("heading", { name: "All products" })).toBeVisible();
      let promotionWritesBeforeConsent = 0;
      buyer.on("request", (request) => {
        if (
          ["POST", "PUT", "PATCH", "DELETE"].includes(request.method()) &&
          request.url().includes("/analytics/promotion-")
        )
          promotionWritesBeforeConsent += 1;
      });
      await buyer.goto(`${BUYER_URL}/?product=${productId}#promotion=${revisionId}`);
      const productDrawer = buyer.getByRole("dialog");
      await expect(productDrawer).toBeVisible();
      await buyer.keyboard.press("Escape");
      await expect(
        buyer.getByRole("heading", { name: "Confirm this promotion link" }),
      ).toBeVisible();
      expect(promotionWritesBeforeConsent).toBe(0);
      await buyer
        .getByRole("checkbox", { name: "I agree to link this promotion to my buyer account." })
        .check();
      const observation = buyer.waitForResponse(
        (response) =>
          response.request().method() === "POST" &&
          response.url().endsWith("/analytics/promotion-observations"),
      );
      await buyer.getByRole("button", { name: "Confirm link", exact: true }).click();
      expect(await (await observation).json()).toEqual({ accepted: true });

      await reviewer.goto(
        `${ADMIN_URL}/?section=business-content&marketingTab=performance&marketingRevisionId=${revisionId}`,
      );
      await expect(promotionOutcome(reviewer, "Buyers with confirmed link")).toHaveText("1");

      await buyer.getByText("Promotion attribution privacy", { exact: true }).click();
      const withdrawal = buyer.waitForResponse(
        (response) =>
          response.request().method() === "PUT" &&
          response.url().endsWith("/analytics/promotion-consent"),
      );
      await buyer
        .getByRole("button", { name: "Withdraw promotion consent and delete records" })
        .click();
      expect(await (await withdrawal).json()).toMatchObject({ consented: false });
      await reviewer.goto(
        `${ADMIN_URL}/?section=business-content&marketingTab=performance&marketingRevisionId=${revisionId}`,
      );
      await expect(promotionOutcome(reviewer, "Buyers with confirmed link")).toHaveText("0");
      // Exercise the actual Better Auth endpoint, rather than simulating session
      // deletion in SQL. A valid consent intent and unexpired JWT must both stop
      // working once this browser has signed out.
      const signedOutPrivacy = await buyer.evaluate(async () => {
        const tokenResponse = await fetch("/api/auth/token");
        if (tokenResponse.status !== 200) throw new Error("Buyer token unavailable");
        const { token } = await tokenResponse.json();
        const headers = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };
        const consentResponse = await fetch("/api/v1/analytics/promotion-consent", { headers });
        if (consentResponse.status !== 200) throw new Error("Consent state unavailable");
        const state = await consentResponse.json();
        if (state.consented !== false) throw new Error("Withdrawal did not persist");
        const intentResponse = await fetch("/api/v1/analytics/promotion-consent/intents", {
          method: "POST",
          headers,
          body: JSON.stringify({
            consented: true,
            expected_epoch: state.consent_epoch,
            expected_withdrawal_version: state.withdrawal_version,
            state_proof: state.state_proof,
          }),
        });
        if (intentResponse.status !== 200) throw new Error("Consent intent unavailable");
        const intent = await intentResponse.json();
        const signout = await fetch("/api/auth/sign-out", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: "{}",
        });
        const replay = await fetch("/api/v1/analytics/promotion-consent", {
          method: "PUT",
          headers,
          body: JSON.stringify({ consented: true, intent_token: intent.intent_token }),
        });
        const read = await fetch("/api/v1/analytics/promotion-consent", { headers });
        return { signout: signout.status, replay: replay.status, read: read.status };
      });
      expect(signedOutPrivacy).toEqual({ signout: 200, replay: 401, read: 401 });
      await reviewer.goto(campaignsUrl);
      await selectFixturePromotion(reviewer, productName);
      await reviewer
        .getByLabel("Reason for this action", { exact: true })
        .fill("Independent review approved");
    } finally {
      await buyerContext.close();
    }

    const newBuyerContext = await browser.newContext({ viewport: { width: 390, height: 844 } });
    try {
      const buyer = await newBuyerContext.newPage();
      const phone = `077${randomInt(1_000_000, 10_000_000)}`;
      const email = `promotion-buyer-${randomUUID()}@e2e.example.com`;
      const privacyEvents: string[] = [];
      let promotionWritesBeforeConsent = 0;
      let consentSelected = false;
      buyer.on("request", (request) => {
        if (
          !consentSelected &&
          ["POST", "PUT", "PATCH", "DELETE"].includes(request.method()) &&
          request.url().includes("/analytics/promotion-")
        )
          promotionWritesBeforeConsent += 1;
        if (request.method() !== "POST") return;
        if (request.url().endsWith("/analytics/promotion-observations"))
          privacyEvents.push("observation-request");
        if (request.url().endsWith("/onboarding/profile")) privacyEvents.push("profile-request");
      });
      buyer.on("response", (response) => {
        if (
          response.request().method() === "POST" &&
          response.url().endsWith("/analytics/promotion-observations")
        )
          privacyEvents.push("observation-response");
      });
      await buyer.goto(`${BUYER_URL}/?product=${productId}#promotion=${revisionId}`);
      await buyer.getByRole("link", { name: "Create buyer account" }).first().click();
      await buyer.getByLabel("Contact name").fill("Promotion Buyer");
      await buyer.getByLabel("Mobile number").fill(phone);
      await buyer.getByLabel("Email (optional)").fill(email);
      await buyer.getByLabel("Password", { exact: true }).fill("TestingPassword12!");
      const requestedAfter = Date.now() - 1_000;
      await buyer.getByRole("button", { name: "Send verification code" }).click();
      await expect(buyer.getByLabel("Verification code", { exact: true })).toBeVisible();
      await buyer
        .getByLabel("Verification code", { exact: true })
        .fill(await latestOtp(email, requestedAfter, "buyer-phone-verification"));
      await buyer.getByRole("button", { name: "Verify and continue" }).click();
      await expect(
        buyer.getByRole("heading", { name: "Complete your trade profile" }),
      ).toBeVisible();
      await buyer.getByLabel("Business name").fill("Promotion Buyer Shop");
      await buyer.getByLabel("Contact name").fill("Promotion Buyer");
      await buyer.getByLabel("Province").selectOption("Western");
      await buyer.getByLabel("District").selectOption("Colombo");
      await buyer.getByLabel("City").selectOption("Fort");
      expect(privacyEvents).toEqual([]);
      expect(promotionWritesBeforeConsent).toBe(0);
      await buyer
        .getByRole("checkbox", { name: "I agree to link this promotion to my buyer account." })
        .check();
      consentSelected = true;
      const observation = buyer.waitForResponse(
        (response) =>
          response.request().method() === "POST" &&
          response.url().endsWith("/analytics/promotion-observations"),
      );
      const profile = buyer.waitForResponse(
        (response) =>
          response.request().method() === "POST" && response.url().endsWith("/onboarding/profile"),
      );
      await buyer.getByRole("button", { name: "Submit for approval" }).click();
      expect(await (await observation).json()).toEqual({ accepted: true });
      expect((await profile).status()).toBe(201);
      expect(privacyEvents).toEqual([
        "observation-request",
        "observation-response",
        "profile-request",
      ]);
      await expect(buyer.getByRole("heading", { name: "Approval is pending" })).toBeVisible();

      await reviewer.goto(
        `${ADMIN_URL}/?section=business-content&marketingTab=performance&marketingRevisionId=${revisionId}`,
      );
      await expect(promotionOutcome(reviewer, "Buyers with confirmed link")).toHaveText("1");
      await expect(promotionOutcome(reviewer, "Registrations submitted")).toHaveText("1");
      await buyer.getByText("Promotion attribution privacy", { exact: true }).click();
      const withdrawal = buyer.waitForResponse(
        (response) =>
          response.request().method() === "PUT" &&
          response.url().endsWith("/analytics/promotion-consent"),
      );
      await buyer
        .getByRole("button", { name: "Withdraw promotion consent and delete records" })
        .click();
      expect(await (await withdrawal).json()).toMatchObject({ consented: false });
      await reviewer.goto(
        `${ADMIN_URL}/?section=business-content&marketingTab=performance&marketingRevisionId=${revisionId}`,
      );
      await expect(promotionOutcome(reviewer, "Buyers with confirmed link")).toHaveText("0");
      await expect(promotionOutcome(reviewer, "Registrations submitted")).toHaveText("0");
      await reviewer.goto(campaignsUrl);
      await selectFixturePromotion(reviewer, productName);
      await reviewer
        .getByLabel("Reason for this action", { exact: true })
        .fill("Independent review approved");
    } finally {
      await newBuyerContext.close();
    }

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
    await expect(
      reviewer.getByText(/The approved campaign was queued|Campaign processing complete/),
    ).toBeVisible();

    await reviewer.goto(
      `${ADMIN_URL}/?section=business-content&marketingTab=calendar&marketingRevisionId=${revisionId}`,
    );
    await reviewer
      .getByLabel("Reason for this action", { exact: true })
      .fill("Schedule the approved E2E promotion");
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
