import { expect, test } from "@playwright/test";
import { ADMIN_URL, API_URL, BUYER_URL, browserAdminSignIn, browserSignIn } from "./helpers";

test("@regression complete product fields survive save/reopen and stale editor recovery", async ({
  page,
  context,
  browser,
}) => {
  const sku = `ROBUST-${Date.now()}`;
  const name = `Robust ${sku}`;
  await browserAdminSignIn(page, "admin@e2e.example.com");
  await page.goto(`${ADMIN_URL}/?section=catalog`);
  await page.getByRole("button", { name: "Add product", exact: true }).click();
  const create = page.getByRole("dialog", { name: "Add to catalog", exact: true });
  await create.getByRole("textbox", { name: /^SKU/ }).fill(sku);
  await create.getByRole("textbox", { name: "Product name", exact: true }).fill(name);
  await create
    .getByRole("textbox", { name: /^Product description/ })
    .fill("A real wholesale description.\nSecond line & details.");
  await create
    .getByRole("combobox", { name: "Primary category (required)", exact: true })
    .selectOption("GENERAL HOUSEHOLDS");
  await create.getByRole("spinbutton", { name: "Price (Rs.)", exact: true }).fill("19.99");
  await create.getByRole("combobox", { name: "Price unit", exact: true }).selectOption("12pc");
  await create.getByRole("spinbutton", { name: "Previous price (Rs.)", exact: true }).fill("20.00");
  await create.getByRole("spinbutton", { name: /^Stock/ }).fill("20");
  await create.getByRole("textbox", { name: "Badge", exact: true }).fill("Wholesale");
  for (const [label, value] of [
    ["Minimum order", "2"],
    ["Order increment", "2"],
    ["Maximum quantity", "8"],
    ["Featured rank", "7"],
  ]) {
    await create.getByRole("spinbutton", { name: label, exact: true }).fill(value);
  }
  for (const [tab, value] of [
    ["தமிழ்", "தேநீர்"],
    ["සිංහල", "තේ"],
  ]) {
    await create.getByRole("button", { name: tab, exact: true }).click();
    await create.getByRole("textbox", { name: "Product name", exact: true }).fill(value);
  }
  await create.getByRole("button", { name: "English", exact: true }).click();
  const savedResponse = page.waitForResponse(
    (r) => r.url().endsWith("/admin/products") && r.request().method() === "POST",
  );
  await create.getByRole("button", { name: "Add product", exact: true }).click();
  const saved = await savedResponse;
  expect(saved.status()).toBe(201);
  const product = (await saved.json()).product;
  expect(product).toMatchObject({
    price: 19.99,
    priceUnit: "12pc",
    oldPrice: 20,
    discountPercent: 1,
    min: 2,
    increment: 2,
    maxQuantity: 8,
    featuredRank: 7,
    badge: "Wholesale",
    localized: { ta: { name: "தேநீர்" }, si: { name: "තේ" } },
  });
  await page.getByRole("dialog").getByRole("button", { name: "Close", exact: true }).last().click();
  await page.getByRole("textbox", { name: "Search catalog…", exact: true }).fill(sku);
  await page
    .getByRole("row")
    .filter({ hasText: sku })
    .or(page.getByRole("article").filter({ hasText: sku }))
    .getByRole("button", { name: "Edit", exact: true })
    .click();
  const editor = page.getByRole("dialog");
  await expect(editor.getByRole("textbox", { name: "Product name", exact: true })).toBeEnabled();
  await expect(
    editor.getByRole("spinbutton", { name: "Maximum quantity", exact: true }),
  ).toHaveValue("8");
  await expect(editor.getByRole("combobox", { name: "Price unit", exact: true })).toHaveValue(
    "12pc",
  );
  const second = await context.newPage();
  try {
    await second.goto(`${ADMIN_URL}/?section=catalog&catalogSearch=${encodeURIComponent(sku)}`);
    await second.getByRole("textbox", { name: "Search catalog…", exact: true }).fill(sku);
    await second
      .getByRole("row")
      .filter({ hasText: sku })
      .or(second.getByRole("article").filter({ hasText: sku }))
      .getByRole("button", { name: "Edit", exact: true })
      .click();
    const secondEditor = second.getByRole("dialog");
    await expect(
      secondEditor.getByRole("textbox", { name: "Product name", exact: true }),
    ).toBeEnabled();
    await secondEditor
      .getByRole("textbox", { name: "Product name", exact: true })
      .fill("Preserved stale draft");
    await editor.getByRole("textbox", { name: "Product name", exact: true }).fill(`${name} winner`);
    const winner = page.waitForResponse(
      (r) => r.url().endsWith(`/admin/products/${product.id}`) && r.request().method() === "PATCH",
    );
    await editor.getByRole("button", { name: "Save changes", exact: true }).click();
    expect((await winner).status()).toBe(200);
    const conflict = second.waitForResponse(
      (r) => r.url().endsWith(`/admin/products/${product.id}`) && r.request().method() === "PATCH",
    );
    await secondEditor.getByRole("button", { name: "Save changes", exact: true }).click();
    expect((await conflict).status()).toBe(409);
    await expect(
      secondEditor.getByRole("textbox", { name: "Product name", exact: true }),
    ).toHaveValue("Preserved stale draft");
    await secondEditor
      .getByRole("button", { name: "Reapply my draft to the latest product", exact: true })
      .click();
    await expect(
      secondEditor.getByRole("textbox", { name: "Product name", exact: true }),
    ).toHaveValue("Preserved stale draft");
    await expect(
      secondEditor.getByText("Review your draft against the latest product before saving.", {
        exact: true,
      }),
    ).toBeVisible();
    const reapplied = second.waitForResponse(
      (r) => r.url().endsWith(`/admin/products/${product.id}`) && r.request().method() === "PATCH",
    );
    await secondEditor.getByRole("button", { name: "Save changes", exact: true }).click();
    expect((await reapplied).status()).toBe(200);
  } finally {
    await second.close();
  }
  const buyerContext = await browser.newContext();
  try {
    const buyer = await buyerContext.newPage();
    await browserSignIn(buyer, BUYER_URL, "buyer@e2e.example.com");
    await expect(buyer.getByRole("heading", { name: "All products", exact: true })).toBeVisible();
    await buyer.goto(`${BUYER_URL}/?product=${product.id}`);
    const drawer = buyer.getByRole("dialog", { name: "Preserved stale draft", exact: true });
    await expect(drawer).toBeVisible();
    await expect(drawer.getByText("/ 12 pcs", { exact: true })).toBeVisible();
    await expect(
      drawer.getByText("A real wholesale description.\nSecond line & details.", { exact: true }),
    ).toBeVisible();
  } finally {
    await buyerContext.close();
  }
  const token = await page.evaluate(
    async () => (await (await fetch("/api/auth/token")).json()).token as string,
  );
  const headers = { Authorization: `Bearer ${token}` };
  const latest = await (
    await page.request.get(`${API_URL}/api/v1/admin/products/${product.id}`, { headers })
  ).json();
  const archived = await page.request.patch(
    `${API_URL}/api/v1/admin/products/${product.id}/status`,
    {
      headers,
      data: {
        active: false,
        reason: "Disposable robustness fixture completed",
        expected_updated_at: latest.updatedAt,
      },
    },
  );
  expect(archived.status()).toBe(200);
});
