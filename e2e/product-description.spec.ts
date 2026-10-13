import { expect, test } from "@playwright/test";
import { API_URL, BUYER_URL, browserAdminSignIn, browserSignIn } from "./helpers";

test("@regression product descriptions saved by Admin appear in Buyer details and survive reload", async ({
  page,
  browser,
}) => {
  await browserAdminSignIn(page, "admin@e2e.example.com");
  const token = await page.evaluate(
    async () => (await (await fetch("/api/auth/token")).json()).token as string,
  );
  const headers = { Authorization: `Bearer ${token}` };
  const originalResponse = await page.request.get(`${API_URL}/api/v1/admin/products/1`, {
    headers,
  });
  expect(originalResponse.status()).toBe(200);
  const original = await originalResponse.json();
  const description =
    "Stainless steel wholesale tea container.\nPack of 12; dishwasher safe & reusable.";
  const saved = await page.request.patch(`${API_URL}/api/v1/admin/products/1`, {
    headers,
    data: { description, localized: {}, expected_updated_at: original.updatedAt },
  });
  expect(saved.status()).toBe(200);
  const context = await browser.newContext();
  try {
    const buyerPage = await context.newPage();
    await browserSignIn(buyerPage, BUYER_URL, "buyer@e2e.example.com");
    await expect(
      buyerPage.getByRole("heading", { name: "All products", exact: true }),
    ).toBeVisible();
    await buyerPage.goto(`${BUYER_URL}/?product=1`);
    const drawer = buyerPage.getByRole("dialog", { name: original.name, exact: true });
    await expect(drawer).toBeVisible();
    const text = drawer.getByText(description, { exact: true });
    await expect(text).toBeVisible();
    await expect(text).toHaveCSS("white-space", "pre-wrap");
    await expect(drawer.getByText(/This wholesale product is sourced/)).toHaveCount(0);
    await buyerPage.reload();
    await expect(drawer.getByText(description, { exact: true })).toBeVisible();
  } finally {
    await context.close();
    const latest = await (
      await page.request.get(`${API_URL}/api/v1/admin/products/1`, { headers })
    ).json();
    const restored = await page.request.patch(`${API_URL}/api/v1/admin/products/1`, {
      headers,
      data: {
        description: original.description,
        localized: original.localized ?? {},
        expected_updated_at: latest.updatedAt,
      },
    });
    expect(restored.status()).toBe(200);
  }
});
