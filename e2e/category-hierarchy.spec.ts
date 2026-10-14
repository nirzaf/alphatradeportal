import { expect, test } from "@playwright/test";
import { ADMIN_URL, BUYER_URL, browserAdminSignIn, browserSignIn } from "./helpers";

test("@regression three-level category creation and Buyer deep-link navigation", async ({
  page,
  browser,
}) => {
  const suffix = Date.now();
  await browserAdminSignIn(page, "admin@e2e.example.com");
  await page.goto(`${ADMIN_URL}/?section=catalog`);
  await page.getByRole("button", { name: "Manage categories", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Manage categories", exact: true });
  let parentId: number | null = null;
  const names = [`Tree root ${suffix}`, `Tree child ${suffix}`, `Tree leaf ${suffix}`];
  const categoryIds: number[] = [];
  for (const name of names) {
    await dialog
      .getByRole("combobox", { name: "Parent category", exact: true })
      .selectOption(parentId == null ? "" : String(parentId));
    await dialog.getByPlaceholder("Enter category name", { exact: true }).fill(name);
    const response = page.waitForResponse(
      (response) =>
        response.url().endsWith("/admin/categories") && response.request().method() === "POST",
    );
    await dialog.getByRole("button", { name: "Add category", exact: true }).click();
    const saved = await response;
    expect(saved.status()).toBe(201);
    const category = (await saved.json()).category;
    expect(category.parentId).toBe(parentId);
    categoryIds.push(category.id);
    parentId = category.id;
    await expect(dialog.getByPlaceholder("Enter category name", { exact: true })).toHaveValue("");
  }
  await expect(
    dialog
      .getByRole("combobox", { name: "Parent category", exact: true })
      .getByRole("option", { name: names.join(" › "), exact: true }),
  ).toHaveCount(0);

  const secondaryCategory = `Tree secondary ${suffix}`;
  await dialog.getByRole("combobox", { name: "Parent category", exact: true }).selectOption("");
  await dialog.getByPlaceholder("Enter category name", { exact: true }).fill(secondaryCategory);
  const secondaryResponse = page.waitForResponse(
    (response) =>
      response.url().endsWith("/admin/categories") && response.request().method() === "POST",
  );
  await dialog.getByRole("button", { name: "Add category", exact: true }).click();
  const secondarySaved = await secondaryResponse;
  expect(secondarySaved.status()).toBe(201);
  const secondaryCategoryId = (await secondarySaved.json()).category.id as number;
  await dialog.getByRole("button", { name: "Close", exact: true }).click();

  const sku = `ATC-MC-${suffix}`;
  const productName = `Multi-category ${suffix}`;
  await page.getByRole("button", { name: "Add product", exact: true }).click();
  const productDialog = page.getByRole("dialog", { name: "Add to catalog", exact: true });
  await productDialog.getByRole("textbox", { name: /^SKU/ }).fill(sku);
  await productDialog.getByRole("textbox", { name: "Product name", exact: true }).fill(productName);
  await productDialog
    .getByRole("textbox", { name: /^Product description/ })
    .fill("One product, one inventory record, with multiple category assignments.");
  await productDialog
    .getByRole("combobox", { name: "Primary category (required)", exact: true })
    .selectOption(names[2]);
  await productDialog.getByRole("checkbox", { name: names[0], exact: true }).check();
  await productDialog.getByRole("checkbox", { name: secondaryCategory, exact: true }).check();
  await productDialog.getByRole("spinbutton", { name: "Price (Rs.)", exact: true }).fill("44");
  await productDialog.getByRole("spinbutton", { name: "Stock (Optional)", exact: true }).fill("5");
  const productResponse = page.waitForResponse(
    (response) =>
      response.url().endsWith("/admin/products") && response.request().method() === "POST",
  );
  await productDialog.getByRole("button", { name: "Add product", exact: true }).click();
  const productSaved = await productResponse;
  expect(productSaved.status()).toBe(201);
  expect((await productSaved.json()).product.additionalCategoryIds).toEqual(
    [categoryIds[0], secondaryCategoryId].sort((left: number, right: number) => left - right),
  );
  await page.getByRole("dialog").getByRole("button", { name: "Close", exact: true }).last().click();

  await page.getByRole("textbox", { name: "Search catalog…", exact: true }).fill(sku);
  const productRow = page
    .getByRole("row")
    .filter({ hasText: sku })
    .or(page.getByRole("article").filter({ hasText: sku }));
  await expect(productRow).toHaveCount(1);
  await productRow.getByRole("button", { name: "Edit", exact: true }).click();
  const editor = page.getByRole("dialog");
  await expect(editor.getByRole("checkbox", { name: names[0], exact: true })).toBeChecked();
  await expect(
    editor.getByRole("checkbox", { name: secondaryCategory, exact: true }),
  ).toBeChecked();
  await editor.getByRole("button", { name: "Close", exact: true }).click();

  const context = await browser.newContext();
  try {
    const buyer = await context.newPage();
    await browserSignIn(buyer, BUYER_URL, "buyer@e2e.example.com");
    await expect(buyer.getByRole("heading", { name: "All products", exact: true })).toBeVisible();
    await buyer.goto(`${BUYER_URL}/?category=${encodeURIComponent(names[2])}`);
    await expect(buyer.getByText(productName, { exact: true })).toHaveCount(1);
    await buyer.goto(`${BUYER_URL}/?category=${encodeURIComponent(names[0])}`);
    await expect(buyer.getByText(productName, { exact: true })).toHaveCount(1);
    await buyer.goto(`${BUYER_URL}/?category=${encodeURIComponent(secondaryCategory)}`);
    await expect(buyer.getByText(productName, { exact: true })).toHaveCount(1);
    await buyer.goto(`${BUYER_URL}/?category=TOYS`);
    await expect(buyer.getByText(productName, { exact: true })).toHaveCount(0);

    await buyer.goto(`${BUYER_URL}/?category=${encodeURIComponent(secondaryCategory)}`);
    await expect(buyer.getByText(productName, { exact: true })).toHaveCount(1);
    await buyer.setViewportSize({ width: 390, height: 844 });
    await buyer.getByRole("button", { name: "Open filters", exact: true }).click();
    const expandRoot = buyer.getByRole("button", {
      name: `Expand or collapse ${names[0]}`,
      exact: true,
    });
    await expect(expandRoot).toHaveAttribute("aria-expanded", "false");
    await expandRoot.click();
    await expect(expandRoot).toHaveAttribute("aria-expanded", "true");
    await expect(
      buyer
        .getByRole("dialog")
        .getByRole("button", { name: new RegExp(names[1]) })
        .last(),
    ).toBeVisible();
  } finally {
    await context.close();
  }
});
