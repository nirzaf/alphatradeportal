import { expect, test } from "@playwright/test";
import { translations } from "../packages/shared/src/i18n/translations";
import { browserSignIn, BUYER_URL } from "./helpers";

test.beforeEach(async ({ page }) => {
  await browserSignIn(page, BUYER_URL, "buyer@e2e.example.com");
  await expect(page.getByRole("heading", { name: "All products" })).toBeVisible();
});

test("@regression saved products persist across reload and can be removed", async ({ page }) => {
  const favorite = page.getByRole("button", { name: /Favorite: E2E Ceylon Tea/i });
  const save = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      /\/buyer\/saved-products\/\d+$/.test(response.url()),
  );
  await favorite.click();
  expect((await save).status()).toBe(200);
  await page.reload();
  await expect(favorite).toHaveAttribute("aria-pressed", "true");
  const unsave = page.waitForResponse(
    (response) =>
      response.request().method() === "DELETE" &&
      /\/buyer\/saved-products\/\d+$/.test(response.url()),
  );
  await favorite.click();
  expect((await unsave).status()).toBe(200);
  await page.reload();
  await expect(favorite).toHaveAttribute("aria-pressed", "false");
});

test("@regression Buyer write errors restore confirmed favorites and notification settings", async ({
  page,
}) => {
  const favorite = page.getByRole("button", { name: /Favorite: E2E Ceylon Tea/i });
  await expect(favorite).toHaveAttribute("aria-pressed", "false");
  await page.route(/\/buyer\/saved-products\/\d+$/, (route) => route.abort("failed"));
  await favorite.click();
  const favoriteError = page.getByText(/couldn’t confirm that the product was saved/);
  await expect(favoriteError).toBeVisible();
  await expect(favorite).toHaveAttribute("aria-pressed", "false");
  await favoriteError.locator("..").getByRole("button", { name: "Close" }).click();
  await expect(favoriteError).toHaveCount(0);

  await page.goto(`${BUYER_URL}/?view=buyer`);
  await page.getByText("Notification preferences", { exact: true }).click();
  const save = page.getByRole("button", { name: "Save preferences" });
  await expect(save).toBeEnabled();
  const inApp = page.getByRole("group", { name: "Order status updates" }).getByRole("checkbox", {
    name: "In-app",
    exact: true,
  });
  const confirmed = await inApp.isChecked();
  await inApp.setChecked(!confirmed);
  await page.route("**/buyer/notification-preferences", (route) =>
    route.request().method() === "PATCH" ? route.abort("failed") : route.continue(),
  );
  await save.click();
  await expect(
    page.getByRole("status").filter({ hasText: /last confirmed notification preferences/ }),
  ).toBeVisible();
  await expect(inApp).toBeChecked({ checked: confirmed });
});

test("@regression stock subscription survives reload and can be cancelled", async ({ page }) => {
  await page
    .getByRole("button", { name: "View details: E2E Stock Alert Product", exact: true })
    .click();
  const drawer = page.getByRole("dialog", { name: "E2E Stock Alert Product" });
  await expect(drawer.getByRole("checkbox", { name: "In-app", exact: true })).toBeChecked();
  const saved = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      response.url().endsWith("/notifications/stock-alerts"),
  );
  await drawer.getByRole("button", { name: "Notify me when available", exact: true }).click();
  expect((await saved).status()).toBe(201);
  await page.reload();
  await expect(drawer.getByRole("button", { name: "Cancel", exact: true })).toBeVisible();
  const removed = page.waitForResponse(
    (response) =>
      response.request().method() === "DELETE" &&
      response.url().includes("/notifications/stock-alerts/"),
  );
  await drawer.getByRole("button", { name: "Cancel", exact: true }).click();
  expect((await removed).status()).toBe(204);
  await expect(
    drawer.getByRole("button", { name: "Notify me when available", exact: true }),
  ).toBeVisible();
});

test("@regression legacy saved import remembers a decline and removes data only after import", async ({
  page,
}) => {
  await page.getByRole("button", { name: "View details: E2E Ceylon Tea", exact: true }).click();
  const productId = Number(new URL(page.url()).searchParams.get("product"));
  expect(productId).toBeGreaterThan(0);
  await page.evaluate(
    (id) => localStorage.setItem("atc.buyer.favorites", JSON.stringify([id])),
    productId,
  );
  let prompts = 0;
  const decline = async (dialog: import("@playwright/test").Dialog) => {
    prompts++;
    await dialog.dismiss();
  };
  page.on("dialog", decline);
  await page.reload();
  await expect.poll(() => prompts).toBe(1);
  await page.reload();
  await expect(page.getByRole("dialog", { name: "E2E Ceylon Tea" })).toBeVisible();
  expect(prompts).toBe(1);
  expect(await page.evaluate(() => localStorage.getItem("atc.buyer.favorites"))).not.toBeNull();
  page.off("dialog", decline);
  await page.evaluate(() => {
    for (const key of Object.keys(localStorage))
      if (key.startsWith("atc.buyer.favorites.decision.")) localStorage.removeItem(key);
  });
  page.once("dialog", (dialog) => dialog.accept());
  const imported = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      response.url().endsWith("/buyer/saved-products/import"),
  );
  await page.reload();
  expect((await imported).status()).toBe(200);
  await expect
    .poll(() => page.evaluate(() => localStorage.getItem("atc.buyer.favorites")))
    .toBeNull();
});

test("@regression draft reload restores products and Reorders offers merge or replace", async ({
  page,
}) => {
  const saved = page.waitForResponse(
    (response) =>
      response.request().method() === "PUT" && response.url().endsWith("/buyer/draft-cart"),
  );
  await page.getByRole("button", { name: "Add to cart", exact: true }).first().click();
  expect((await saved).status()).toBe(200);
  await page.reload();
  await page.getByRole("button", { name: "Shopping cart", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Shopping cart" })).toContainText("E2E Ceylon Tea");
  await page.keyboard.press("Escape");
  await page.goto(`${BUYER_URL}/?view=buyer&buyerSection=reorders`);
  const row = page.getByRole("row").filter({ hasText: "E2E-RESTORE-001" });
  await expect(row).toBeVisible();
  await row.getByRole("button", { name: "Buy again", exact: true }).click();
  const choice = page.getByLabel("Existing cart");
  await expect(choice).toHaveValue("merge");
  await choice.selectOption("replace");
  const replaced = page.waitForResponse(
    (response) =>
      response.request().method() === "PUT" && response.url().endsWith("/buyer/draft-cart"),
  );
  await page.getByRole("button", { name: "Add available items to cart" }).click();
  expect((await replaced).status()).toBe(200);
});

test("@regression two Buyer tabs preserve local edits and offer explicit draft conflict recovery", async ({
  page,
  context,
}) => {
  const other = await context.newPage();
  try {
    const loaded = other.waitForResponse(
      (response) =>
        response.request().method() === "GET" && response.url().endsWith("/buyer/draft-cart"),
    );
    await other.goto(BUYER_URL);
    expect((await loaded).status()).toBe(200);
    await expect(other.getByRole("heading", { name: "All products" })).toBeVisible();
    const saved = page.waitForResponse(
      (response) =>
        response.request().method() === "PUT" && response.url().endsWith("/buyer/draft-cart"),
    );
    await page.getByRole("button", { name: "Increase E2E Ceylon Tea", exact: true }).click();
    const first = await saved;
    expect(first.status()).toBe(200);
    const version = (await first.json()).version;
    const conflict = other.waitForResponse(
      (response) =>
        response.request().method() === "PUT" && response.url().endsWith("/buyer/draft-cart"),
    );
    await other.getByRole("button", { name: "Increase E2E Ceylon Tea", exact: true }).click();
    expect((await conflict).status()).toBe(409);
    await expect(other.getByRole("alert")).toContainText("another session");
    await other.getByRole("button", { name: "Increase E2E Ceylon Tea", exact: true }).click();
    const recovered = other.waitForResponse(
      (response) =>
        response.request().method() === "PUT" && response.url().endsWith("/buyer/draft-cart"),
    );
    await other.getByRole("button", { name: "Keep my cart", exact: true }).click();
    const kept = await recovered;
    expect(kept.status()).toBe(200);
    expect(kept.request().postDataJSON().expectedVersion).toBe(version);
    await expect(other.getByRole("alert")).toHaveCount(0);
    const stale = page.waitForResponse(
      (response) =>
        response.request().method() === "PUT" && response.url().endsWith("/buyer/draft-cart"),
    );
    await page.getByRole("button", { name: "Increase E2E Ceylon Tea", exact: true }).click();
    expect((await stale).status()).toBe(409);
    await page.getByRole("button", { name: "Reload saved cart", exact: true }).click();
    await expect(page.getByRole("alert")).toHaveCount(0);
  } finally {
    await other.close();
  }
});

for (const language of ["en", "ta", "si"] as const) {
  test(`@regression ${language} WhatsApp link is removed from the URL and requires explicit confirmation`, async ({
    page,
  }) => {
    const copy = translations[language];
    await page.route(/\/api\/v1\/users\/me(?:\/profile)?$/, async (route) => {
      const response = await route.fetch();
      const profile = await response.json();
      await route.fulfill({ response, json: { ...profile, language_preference: language } });
    });
    await page.getByRole("combobox", { name: /^Language:/ }).selectOption(language);
    await expect(page.locator("html")).toHaveAttribute("lang", `${language}-LK`);
    const challenge = "A".repeat(43);
    let confirmed = 0;
    await page.route("**/buyer/whatsapp/link/inspect", async (route) => {
      expect(route.request().postDataJSON()).toEqual({ challenge });
      await route.fulfill({ json: { linked: false, masked_number: "••••0001" } });
    });
    await page.route("**/buyer/whatsapp/link/confirm", async (route) => {
      expect(route.request().postDataJSON()).toEqual({ challenge });
      confirmed += 1;
      await route.fulfill({ json: { linked: true } });
    });

    await page.goto(`${BUYER_URL}/#whatsapp-link=${challenge}`);
    const dialog = page.getByRole("dialog", { name: copy.whatsappLinkTitle });
    await expect(dialog.getByText(/0001/)).toBeVisible();
    await expect(page).toHaveURL((url) => url.hash === "");
    expect(confirmed).toBe(0);
    await dialog.getByRole("button", { name: copy.whatsappLinkConfirm }).click();
    await expect(dialog.getByRole("status")).toHaveText(copy.whatsappLinkSuccess);
    expect(confirmed).toBe(1);
    await page.reload();
    await expect(dialog).toHaveCount(0);
    expect(confirmed).toBe(1);
    await page.unrouteAll({ behavior: "wait" });
  });
}
