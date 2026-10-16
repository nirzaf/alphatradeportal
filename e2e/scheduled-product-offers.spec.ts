import { expect, test } from "@playwright/test";
import { ADMIN_URL, API_URL, BUYER_URL, browserAdminSignIn, browserSignIn } from "./helpers";

test("@regression scheduled offer activates, expires, fences checkout and preserves accepted order prices", async ({
  page,
  browser,
}) => {
  test.setTimeout(120_000);
  await browserAdminSignIn(page, "admin@e2e.example.com");
  const sku = `SCHEDULED-${Date.now()}`;
  await page.goto(`${ADMIN_URL}/?section=catalog`);
  await page.getByRole("button", { name: "Add product", exact: true }).click();
  const editor = page.getByRole("dialog", { name: "Add to catalog", exact: true });
  await editor.getByRole("textbox", { name: /^SKU/ }).fill(sku);
  await editor.getByRole("textbox", { name: "Product name", exact: true }).fill(sku);
  await editor
    .getByRole("combobox", { name: "Primary category (required)", exact: true })
    .selectOption("GENERAL HOUSEHOLDS");
  await editor.getByRole("spinbutton", { name: "Price (Rs.)", exact: true }).fill("100");
  await editor.getByRole("spinbutton", { name: /^Stock/ }).fill("20");
  await editor.getByRole("spinbutton", { name: "Scheduled offer price", exact: true }).fill("75");
  const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
  await editor.getByLabel("Offer starts", { exact: true }).fill(`${tomorrow}T09:00`);
  await editor.getByLabel("Offer ends", { exact: true }).fill(`${tomorrow}T12:00`);
  const saved = page.waitForResponse(
    (response) =>
      response.url().endsWith("/admin/products") && response.request().method() === "POST",
  );
  await editor.getByRole("button", { name: "Add product", exact: true }).click();
  const created = await saved;
  expect(created.status(), await created.text()).toBe(201);
  const product = (await created.json()).product;
  expect(product.price).toBe(100);
  expect(product.offerStartsAt).toBe(`${tomorrow}T03:30:00Z`);
  const adminToken = await page.evaluate(
    async () => (await (await fetch("/api/auth/token")).json()).token as string,
  );
  const headers = { Authorization: `Bearer ${adminToken}` };
  const buyerContext = await browser.newContext();
  const buyer = await buyerContext.newPage();
  try {
    await browserSignIn(buyer, BUYER_URL, "buyer@e2e.example.com");
    await expect(buyer.getByRole("heading", { name: "All products", exact: true })).toBeVisible();
    const token = await buyer.evaluate(
      async () => (await (await fetch("/api/auth/token")).json()).token as string,
    );
    const buyerHeaders = { Authorization: `Bearer ${token}` };
    const now = Date.now();
    const updated = await page.request.patch(`${API_URL}/api/v1/admin/products/${product.id}`, {
      headers,
      data: {
        expected_updated_at: product.updatedAt,
        offer_price: "75",
        offer_starts_at: new Date(now + 10_000).toISOString(),
        offer_ends_at: new Date(now + 40_000).toISOString(),
      },
    });
    expect(updated.ok(), await updated.text()).toBeTruthy();
    await buyer.goto(`${BUYER_URL}/?q=${sku}&sort=Price%3A+low+to+high`);
    const card = buyer.getByRole("article").filter({ hasText: sku });
    await expect(card).toBeVisible();
    await expect(card.locator("del")).toHaveCount(0);
    // The initial server hint must activate the offer without a manual reload.
    await expect(card.locator("del")).toBeVisible({ timeout: 20_000 });
    const first = await buyer.request.post(`${API_URL}/api/v1/orders`, {
      headers: { ...buyerHeaders, "Idempotency-Key": `offer-snapshot-${sku}` },
      data: { items: [{ product_id: product.id, quantity: 1, expected_unit_price: "75.00" }] },
    });
    expect(first.ok(), await first.text()).toBeTruthy();
    const accepted = await first.json();
    await card.getByRole("button", { name: "Add to cart", exact: true }).click();
    await buyer.getByRole("button", { name: "Shopping cart", exact: true }).click();
    await buyer.getByRole("button", { name: /Submit order/i }).click();
    const confirm = buyer.getByRole("button", { name: "Confirm and submit order", exact: true });
    await expect(confirm).toBeEnabled();
    await expect
      .poll(
        async () =>
          Number(
            (
              await (
                await buyer.request.get(`${API_URL}/api/v1/catalog/${product.id}`, {
                  headers: buyerHeaders,
                })
              ).json()
            ).price,
          ),
        { timeout: 45_000, intervals: [500, 1000] },
      )
      .toBe(100);
    const rejected = buyer.waitForResponse(
      (response) => response.url().endsWith("/orders") && response.request().method() === "POST",
    );
    await confirm.click();
    expect((await rejected).status()).toBe(409);
    await expect(
      buyer.getByRole("alert").filter({ hasText: "A price or price unit changed" }),
    ).toBeVisible();
    await expect(confirm).toBeEnabled();
    const second = buyer.waitForResponse(
      (response) => response.url().endsWith("/orders") && response.request().method() === "POST",
    );
    await confirm.click();
    expect((await second).status()).toBe(200);
    const history = await buyer.request.get(`${API_URL}/api/v1/orders/${accepted.order_number}`, {
      headers: buyerHeaders,
    });
    expect(history.ok(), await history.text()).toBeTruthy();
    const detail = await history.json();
    expect(Number(detail.items[0].unit_price)).toBe(75);
    expect(Number(detail.items[0].original_price)).toBe(100);
    expect(Number(detail.total)).toBe(75);
    const adminDetail = await page.request.get(`${API_URL}/api/v1/admin/products/${product.id}`, {
      headers,
    });
    expect((await adminDetail.json()).price).toBe(100);
  } finally {
    await buyerContext.close();
  }
});
