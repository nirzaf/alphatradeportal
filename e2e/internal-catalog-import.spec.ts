import { expect, test, type Page } from "@playwright/test";
import { ADMIN_URL, API_URL, AUTH_URL, MAILPIT_URL, browserAdminSignIn } from "./helpers";

async function command<T>(page: Page, path: string, method = "GET", body?: unknown): Promise<T> {
  const result = await page.evaluate(
    async ({ path, method, body }) => {
      const tokenResponse = await fetch("/api/auth/token", { signal: AbortSignal.timeout(10000) });
      const { token } = await tokenResponse.json();
      const response = await fetch(`/api/v1${path}`, {
        signal: AbortSignal.timeout(10000),
        method,
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      return { status: response.status, body: await response.json() };
    },
    { path, method, body },
  );
  expect(result.status, JSON.stringify(result.body)).toBeGreaterThanOrEqual(200);
  expect(result.status, JSON.stringify(result.body)).toBeLessThan(300);
  return result.body as T;
}

test("@regression import_preview_commit_replay_and_invalid_batch", async ({ page }) => {
  test.setTimeout(180_000);
  for (const url of [ADMIN_URL, API_URL, AUTH_URL, MAILPIT_URL]) {
    expect(["localhost", "127.0.0.1", "test-app", "test-auth", "test-mailpit"]).toContain(
      new URL(url).hostname,
    );
  }
  await browserAdminSignIn(page, "admin@e2e.example.com");
  const marker = Date.now().toString();
  const existingSku = `IMPORT-EXIST-${marker}`;
  const firstSku = `IMPORT-ONE-${marker}`;
  const secondSku = `IMPORT-TWO-${marker}`;
  await command(page, "/admin/products", "POST", {
    sku: existingSku,
    name: "Import original",
    category: "GENERAL HOUSEHOLDS",
    price: "10.00",
    stock: 0,
    active: false,
  });
  await page.goto(`${ADMIN_URL}/?section=catalog`);
  await page.getByRole("button", { name: "Import catalog" }).click();
  const dialog = page.getByRole("dialog", { name: "Import catalog" });
  const csv = `SKU,Name,Category,Price,Active\n${existingSku},Import updated,GENERAL HOUSEHOLDS,10.00,false\n${firstSku},Import one,GENERAL HOUSEHOLDS,11.00,false\n${secondSku},Import two,GENERAL HOUSEHOLDS,12.00,false\n`;
  await dialog
    .getByLabel("CSV or Excel file")
    .setInputFiles({ name: "products.csv", mimeType: "text/csv", buffer: Buffer.from(csv) });
  for (let i = 0; i < 4; i++)
    await dialog.getByRole("button", { name: "Add mapped column" }).click();
  for (const [index, header, field] of [
    [1, "SKU", "sku"],
    [2, "Name", "name"],
    [3, "Category", "category"],
    [4, "Price", "price"],
    [5, "Active", "active"],
  ] as const) {
    await dialog.getByLabel(`File column header ${index}`).fill(header);
    await dialog.getByLabel(`Product field ${index}`).selectOption(field);
  }
  await dialog.getByRole("button", { name: "Review preview" }).click();
  await expect(dialog.getByText("Create 2 · Update 1 · Unchanged 0 · Errors 0")).toBeVisible();
  const planHash = (await dialog.getByText(/^Plan hash:/).textContent())!.replace(
    "Plan hash: ",
    "",
  );
  let originalBody: { operation_id: string; plan_hash: string } | undefined;
  let serverReceipt: { plan_id: string; items: { product_id: string; sku: string }[] } | undefined;
  await page.route(
    /\/api\/v1\/admin\/catalog-change-plans\/\d+\/commit$/,
    async (route) => {
      originalBody = route.request().postDataJSON();
      const response = await route.fetch();
      expect(response.status()).toBe(200);
      serverReceipt = await response.json();
      await route.abort("failed");
    },
    { times: 1 },
  );
  await dialog.getByLabel("I reviewed this plan and want to apply it.").check();
  await dialog.getByRole("button", { name: "Confirm and apply reviewed changes" }).click();
  await expect(dialog.getByText(/The result is not confirmed/)).toBeVisible();
  await dialog.getByRole("button", { name: "Close", exact: true }).click();
  await page.getByRole("button", { name: "Import catalog" }).click();
  await expect(dialog.getByRole("button", { name: "Retry the same operation" })).toBeDisabled();
  await dialog.getByRole("button", { name: "Check plan status" }).click();
  await expect(dialog.getByText("The reviewed changes were recorded.")).toBeVisible();
  await expect(dialog.getByText("Created 2 · Updated 1 · Unchanged 0")).toBeVisible();
  expect(originalBody?.plan_hash).toBe(planHash);
  expect(serverReceipt?.items.map((item) => item.sku)).toEqual([existingSku, firstSku, secondSku]);
  const replay = await command<{ replayed: boolean; items: { product_id: string; sku: string }[] }>(
    page,
    `/admin/catalog-change-plans/${serverReceipt!.plan_id}/commit`,
    "POST",
    originalBody,
  );
  expect(replay.replayed).toBe(true);
  expect(replay.items).toEqual(serverReceipt!.items);
  for (const item of replay.items) {
    const product = await command<{ sku: string; name: string }>(
      page,
      `/admin/products/${item.product_id}`,
    );
    expect(product.sku).toBe(item.sku);
    if (item.sku === existingSku) expect(product.name).toBe("Import updated");
  }
  await dialog.getByRole("button", { name: "Prepare a new preview" }).click();
  const invalid = `SKU,Name,Category,Price,Active\n${existingSku},Duplicate,GENERAL HOUSEHOLDS,10.00,false\n${existingSku},Duplicate again,GENERAL HOUSEHOLDS,10.00,false\n`;
  await dialog
    .getByLabel("CSV or Excel file")
    .setInputFiles({ name: "invalid.csv", mimeType: "text/csv", buffer: Buffer.from(invalid) });
  await dialog.getByRole("button", { name: "Review preview" }).click();
  await expect(dialog.getByText(/Errors 2/)).toBeVisible();
  await expect(dialog.getByText("Source row 2 · Needs correction")).toBeVisible();
  await expect(dialog.getByText("Source row 3 · Needs correction")).toBeVisible();
  await expect(dialog.getByText("This SKU occurs more than once in the file.")).toHaveCount(2);
  await expect(dialog.getByText(/Preview only: nothing has been applied/)).toBeVisible();
  await expect(
    dialog.getByRole("button", { name: "Confirm and apply reviewed changes" }),
  ).toHaveCount(0);
});

test("@regression bulk_catalog_selection_preview_and_commit", async ({ page }) => {
  test.setTimeout(180_000);
  for (const url of [ADMIN_URL, API_URL, AUTH_URL, MAILPIT_URL]) {
    expect(["localhost", "127.0.0.1", "test-app", "test-auth", "test-mailpit"]).toContain(
      new URL(url).hostname,
    );
  }
  await browserAdminSignIn(page, "admin@e2e.example.com");
  const marker = Date.now().toString();
  const sku = `BULK-REVIEW-${marker}`;
  const name = `Synthetic bulk ${marker}`;
  const created = await command<{ product: { id: number } }>(page, "/admin/products", "POST", {
    sku,
    name,
    category: "GENERAL HOUSEHOLDS",
    price: "100.00",
    stock: 0,
    active: true,
  });
  await page.goto(`${ADMIN_URL}/?section=catalog`);
  await page.getByLabel(/^Search catalog/).fill(sku);
  const table = page.getByRole("table", { name: "Catalog management" });
  await table.getByRole("checkbox", { name: `Select ${name}` }).check();
  await expect(page.getByText("1 products selected")).toBeVisible();
  await page.getByRole("button", { name: "Review selected products" }).click();
  const dialog = page.getByRole("dialog", { name: "Review bulk changes" });
  await dialog.getByLabel("Reason (10–500 characters)").fill("Reviewed synthetic bulk price");
  await dialog.getByRole("checkbox", { name: "Price (Rs.)", exact: true }).check();
  await dialog.getByRole("textbox", { name: "Price (Rs.)", exact: true }).fill("80.00");
  await dialog.getByRole("button", { name: "Review changes" }).click();
  await expect(dialog.getByText(/100\.00.*80\.00/)).toBeVisible();
  await expect(dialog.getByText(/Plan hash:/)).toBeVisible();
  await dialog.getByLabel("I reviewed this plan and want to apply it.").check();
  await dialog.getByRole("button", { name: "Confirm and apply reviewed changes" }).click();
  await expect(dialog.getByText("The reviewed catalog changes were applied.")).toBeVisible();
  const product = await command<{ sku: string; price: number }>(
    page,
    `/admin/products/${created.product.id}`,
  );
  expect(product.sku).toBe(sku);
  expect(product.price).toBe(80);
});
