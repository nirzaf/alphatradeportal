import { expect, test, type Locator, type Page } from "@playwright/test";
import { ADMIN_URL, BUYER_URL, browserAdminSignIn, browserSignIn } from "./helpers";

async function expectCategoryLabelContained(container: Locator, categoryName: string) {
  const label = container.getByTitle(categoryName, { exact: true });
  await expect(label).toBeVisible();
  const layout = await label.evaluate((element) => {
    const button = element.closest("button");
    const row = button?.parentElement;
    const sidebar = button?.closest("aside, [role='dialog']");
    const count = button?.lastElementChild;
    if (!button || !row || !sidebar || !count) throw new Error("Category row layout is incomplete");

    const labelRect = element.getBoundingClientRect();
    const countRect = count.getBoundingClientRect();
    const rowRect = row.getBoundingClientRect();
    const sidebarRect = sidebar.getBoundingClientRect();
    const sidebarStyle = getComputedStyle(sidebar);
    return {
      labelRight: labelRect.right,
      countLeft: countRect.left,
      rowRight: rowRect.right,
      sidebarContentRight: sidebarRect.right - Number.parseFloat(sidebarStyle.paddingRight),
      sidebarScrollWidth: sidebar.scrollWidth,
      sidebarClientWidth: sidebar.clientWidth,
    };
  });

  expect(layout.labelRight).toBeLessThanOrEqual(layout.countLeft);
  expect(layout.rowRight).toBeLessThanOrEqual(layout.sidebarContentRight + 1);
  expect(layout.sidebarScrollWidth).toBeLessThanOrEqual(layout.sidebarClientWidth + 1);
}

async function expectNoHorizontalPageOverflow(page: Page) {
  const layout = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(layout.scrollWidth).toBeLessThanOrEqual(layout.clientWidth + 1);
}

test("@regression three-level category creation and Buyer deep-link navigation", async ({
  page,
  browser,
}) => {
  const suffix = Date.now();
  await browserAdminSignIn(page, "admin@e2e.example.com");
  await page.goto(`${ADMIN_URL}/?section=catalog`);
  await page.getByRole("button", { name: "Manage categories", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Manage categories", exact: true });
  const names = [
    `Personal Care and Hygiene Essentials ${suffix}`,
    `Napkins and Serviettes Sanitary Towels ${suffix}`,
    `Power Accessories Portable Lighting ${suffix}`,
    `Sanitary Pads and Liners Everyday Use ${suffix}`,
  ];
  const categoryIds: number[] = [];

  async function createCategory(
    name: string,
    selectedParentId: number | null,
    selectParent: boolean,
  ) {
    if (selectParent && selectedParentId === categoryIds[1]) {
      await dialog
        .getByRole("combobox", { name: "Level 1 · Main category", exact: true })
        .selectOption(String(categoryIds[0]));
      await dialog
        .getByRole("combobox", { name: "Level 2 · Subcategory (optional)", exact: true })
        .selectOption(String(selectedParentId));
    } else if (selectParent) {
      await dialog
        .getByRole("combobox", { name: "Level 1 · Main category", exact: true })
        .selectOption(selectedParentId == null ? "" : String(selectedParentId));
    }
    await dialog.getByPlaceholder("Enter category name", { exact: true }).fill(name);
    const response = page.waitForResponse(
      (response) =>
        response.url().endsWith("/admin/categories") && response.request().method() === "POST",
    );
    await dialog.getByRole("button", { name: "Add category", exact: true }).click();
    const saved = await response;
    expect(saved.status()).toBe(201);
    expect(saved.request().postDataJSON().parentId).toBe(selectedParentId);
    const category = (await saved.json()).category;
    expect(category.parentId).toBe(selectedParentId);
    categoryIds.push(category.id);
    await expect(dialog.getByPlaceholder("Enter category name", { exact: true })).toHaveValue("");
    return category.id as number;
  }

  const rootId = await createCategory(names[0], null, true);
  await dialog.getByPlaceholder("Enter category name", { exact: true }).fill(names[0]);
  const duplicateResponse = page.waitForResponse(
    (response) =>
      response.url().endsWith("/admin/categories") && response.request().method() === "POST",
  );
  await dialog.getByRole("button", { name: "Add category", exact: true }).click();
  expect((await duplicateResponse).status()).toBe(409);
  await expect(dialog.getByRole("alert")).toContainText("A category with this name already exists");
  await expect(dialog.getByPlaceholder("Enter category name", { exact: true })).toHaveValue(
    names[0],
  );

  const firstChildId = await createCategory(names[1], rootId, true);
  await expect(
    dialog.getByRole("combobox", { name: "Level 1 · Main category", exact: true }),
  ).toHaveValue(String(rootId));

  // Keep the root selected to prove that a second consecutive child is a sibling.
  await createCategory(names[2], rootId, false);
  await expect(dialog.locator("strong").filter({ hasText: names[1] })).toBeVisible();
  await expect(dialog.locator("strong").filter({ hasText: names[2] })).toBeVisible();

  await createCategory(names[3], firstChildId, true);
  await expect(
    dialog
      .getByRole("combobox", { name: "Level 1 · Main category", exact: true })
      .getByRole("option", { name: names[0] + " › " + names[1] + " › " + names[3], exact: true }),
  ).toHaveCount(0);

  const secondaryCategory = `Tree secondary ${suffix}`;
  await dialog
    .getByRole("combobox", { name: "Level 1 · Main category", exact: true })
    .selectOption("");
  await dialog.getByPlaceholder("Enter category name", { exact: true }).fill(secondaryCategory);
  const secondaryResponse = page.waitForResponse(
    (response) =>
      response.url().endsWith("/admin/categories") && response.request().method() === "POST",
  );
  await dialog.getByRole("button", { name: "Add category", exact: true }).click();
  const secondarySaved = await secondaryResponse;
  expect(secondarySaved.status()).toBe(201);
  const secondaryCategoryId = (await secondarySaved.json()).category.id as number;

  const removableSubcategory = `Tree removable ${suffix}`;
  const removableSubcategoryId = await createCategory(
    removableSubcategory,
    secondaryCategoryId,
    true,
  );
  await dialog.getByRole("button", { name: `Delete subcategory ${removableSubcategory}` }).click();
  await expect(dialog.getByText(/permanently deletes the subcategory/i)).toBeVisible();
  const deleteResponse = page.waitForResponse(
    (response) =>
      response.url().endsWith(`/admin/categories/${removableSubcategoryId}`) &&
      response.request().method() === "DELETE",
  );
  await dialog.getByRole("button", { name: "Delete subcategory", exact: true }).click();
  expect((await deleteResponse).status()).toBe(200);
  await expect(
    dialog.getByRole("button", { name: `Delete subcategory ${removableSubcategory}` }),
  ).toHaveCount(0);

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
    .getByRole("combobox", { name: "Main category (required)", exact: true })
    .selectOption(names[0]);
  await productDialog
    .getByRole("combobox", { name: "Subcategory (optional)", exact: true })
    .selectOption(names[1]);
  await productDialog
    .getByRole("combobox", { name: "Specific subcategory (optional)", exact: true })
    .selectOption(names[3]);
  await productDialog.getByRole("button", { name: "Choose other categories", exact: true }).click();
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
  const savedProduct = (await productSaved.json()).product;
  expect(savedProduct.category).toBe(names[3]);
  expect(savedProduct.additionalCategoryIds).toEqual(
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
  await expect(
    editor.getByRole("combobox", { name: "Main category (required)", exact: true }),
  ).toHaveValue(names[0]);
  await expect(
    editor.getByRole("combobox", { name: "Subcategory (optional)", exact: true }),
  ).toHaveValue(names[1]);
  await expect(
    editor.getByRole("combobox", { name: "Specific subcategory (optional)", exact: true }),
  ).toHaveValue(names[3]);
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
    await buyer.setViewportSize({ width: 1024, height: 900 });
    await buyer.goto(`${BUYER_URL}/?category=${encodeURIComponent(names[3])}`);
    await expect(buyer.getByText(productName, { exact: true })).toHaveCount(1);
    const desktopSidebar = buyer.locator("aside[aria-label='Categories']");
    await expectCategoryLabelContained(desktopSidebar, names[0]);
    await expectCategoryLabelContained(desktopSidebar, names[1]);
    await expectCategoryLabelContained(desktopSidebar, names[3]);
    const categoryHeading = buyer.locator("h2").filter({ hasText: names[3] }).last();
    await expect(categoryHeading).toBeVisible();
    await expectNoHorizontalPageOverflow(buyer);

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
    await expect(
      buyer
        .getByRole("dialog")
        .getByRole("button", { name: new RegExp(names[2]) })
        .last(),
    ).toBeVisible();
    await expectCategoryLabelContained(buyer.getByRole("dialog"), names[1]);

    await buyer.goto(`${BUYER_URL}/?category=${encodeURIComponent(names[3])}`);
    await expect(buyer.getByText(productName, { exact: true })).toHaveCount(1);
    await expect(buyer.locator("h2").filter({ hasText: names[3] }).last()).toBeVisible();
    await expectNoHorizontalPageOverflow(buyer);
  } finally {
    await context.close();
  }
});

test("@regression Buyer category selection keeps the visible sidebar stable while results load", async ({
  page,
}) => {
  let releaseResponse!: () => void;
  let notifyPending!: () => void;
  const categoryName = "MELAMINEWARES";
  const pendingResponse = new Promise<void>((resolve) => {
    releaseResponse = resolve;
  });
  const requestIsPending = new Promise<void>((resolve) => {
    notifyPending = resolve;
  });
  await page.route("**/api/v1/catalog/v2*", async (route) => {
    const requestedCategory = new URL(route.request().url()).searchParams.get("category");
    const response = await route.fetch();
    // Startup and navigation may both read the catalog. Delay only the
    // deliberate category change whose pending layout this test observes.
    if (requestedCategory !== categoryName) {
      const payload = await response.json();
      const categoryCounts = payload.facets?.categoryCounts;
      if (categoryCounts) {
        const categoryNames = Object.keys(categoryCounts).sort();
        payload.facets.categoryCounts = Object.fromEntries(
          categoryNames.map((name, index) => [name, categoryNames.length - index]),
        );
      }
      await route.fulfill({ response, json: payload });
      return;
    }
    notifyPending();
    await pendingResponse;
    const payload = await response.json();
    await route.fulfill({
      response,
      json: {
        ...payload,
        products: [],
        items: [],
        nextCursor: null,
        hasMore: false,
        totalCount: 0,
      },
    });
  });
  await browserSignIn(page, BUYER_URL, "buyer@e2e.example.com");
  await expect(page.getByRole("heading", { name: "All products", exact: true })).toBeVisible();
  await page.setViewportSize({ width: 1440, height: 700 });

  await expect(page.getByText(/products available|matching products/i).first()).toBeVisible();
  await page.goto(`${BUYER_URL}/?category=TOYS`);

  const categoryNavigation = page.getByRole("navigation", { name: "Categories" });
  await expect(categoryNavigation.locator("button.group").first()).toBeVisible();
  await expect(page.getByText(/products available|matching products/i).first()).toBeVisible();
  await expect
    .poll(() =>
      categoryNavigation.evaluate(
        (navigation) => navigation.scrollHeight > navigation.clientHeight,
      ),
    )
    .toBe(true);

  const categoryButtons = categoryNavigation.locator("button.group");
  const categoryButton = categoryButtons
    .filter({ has: page.getByTitle(categoryName!, { exact: true }) })
    .first();
  await expect(categoryButton).toHaveAttribute("aria-pressed", "false");
  await categoryButton.scrollIntoViewIfNeeded();
  const originalButtons = await categoryButtons.all();
  const originalLayout = await categoryNavigation.evaluate((navigation) => ({
    navigationY: navigation.getBoundingClientRect().y,
    documentScrollY: window.scrollY,
    rows: Array.from(navigation.querySelectorAll("button.group")).map((button) => {
      const rect = button.getBoundingClientRect();
      return {
        label: button.querySelector("[title]")?.getAttribute("title"),
        x: rect.x,
        y: rect.y,
        width: rect.width,
        height: rect.height,
      };
    }),
    scrollTop: navigation.scrollTop,
  }));
  const documentTimeOrigin = await page.evaluate(() => performance.timeOrigin);

  try {
    await categoryButton.focus();
    await page.keyboard.press("Enter");
    await requestIsPending;

    for (const button of originalButtons) await expect(button).toBeAttached();
    await expect(categoryButton).toHaveAttribute("aria-pressed", "true");
    const pendingLayout = await categoryNavigation.evaluate((navigation) => ({
      navigationY: navigation.getBoundingClientRect().y,
      documentScrollY: window.scrollY,
      rows: Array.from(navigation.querySelectorAll("button.group")).map((button) => {
        const rect = button.getBoundingClientRect();
        return {
          label: button.querySelector("[title]")?.getAttribute("title"),
          x: rect.x,
          y: rect.y,
          width: rect.width,
          height: rect.height,
        };
      }),
      scrollTop: navigation.scrollTop,
    }));
    expect(pendingLayout.rows).toHaveLength(originalLayout.rows.length);
    expect(pendingLayout.documentScrollY).toBe(originalLayout.documentScrollY);
    for (const [index, row] of pendingLayout.rows.entries()) {
      const initialRow = originalLayout.rows[index];
      expect(row.label).toBe(initialRow.label);
      expect(row.width).toBe(initialRow.width);
      expect(row.height).toBe(initialRow.height);
      expect(Math.abs(row.x - initialRow.x)).toBeLessThanOrEqual(1);
      expect(
        Math.abs(row.y - initialRow.y),
        JSON.stringify({ row, initialRow, originalLayout, pendingLayout }),
      ).toBeLessThanOrEqual(1);
    }
    expect(pendingLayout.scrollTop).toBe(originalLayout.scrollTop);
    await expect(page.locator('[aria-busy="true"]')).toBeVisible();
    await expect.poll(() => new URL(page.url()).searchParams.get("category")).toBe(categoryName);
    await expect
      .poll(() => categoryButton.evaluate((button) => document.activeElement === button))
      .toBe(true);
    expect(await page.evaluate(() => performance.timeOrigin)).toBe(documentTimeOrigin);
  } finally {
    releaseResponse();
  }

  await expect(page.getByRole("heading", { name: new RegExp(categoryName!, "i") })).toBeVisible();
  await expect(page.getByText("0 products available", { exact: true })).toBeVisible();
  expect(await page.evaluate(() => performance.timeOrigin)).toBe(documentTimeOrigin);
});

test("@regression Buyer privacy controls keep category position and focus stable", async ({
  page,
}) => {
  let releaseResponse!: () => void;
  let promotedCategory: string | null = null;
  const pendingResponse = new Promise<void>((resolve) => {
    releaseResponse = resolve;
  });
  await page.route("**/api/v1/catalog/v2*", async (route) => {
    const response = await route.fetch();
    const payload = await response.json();
    await pendingResponse;
    const counts = payload.facets?.categoryCounts;
    if (counts && promotedCategory) {
      const highestCount = Math.max(0, ...Object.values(counts).map(Number));
      counts[promotedCategory] = highestCount + 1;
    }
    await route.fulfill({ response, json: payload });
  });
  try {
    await browserSignIn(page, BUYER_URL, "buyer@e2e.example.com");
    await page.setViewportSize({ width: 1440, height: 700 });
    await expect(page.getByRole("heading", { name: "All products", exact: true })).toBeVisible();
    const categories = page.getByRole("navigation", { name: "Categories" });
    const firstCategory = categories.locator("button.group").first();
    const originalCategory = await firstCategory.locator("[title]").getAttribute("title");
    promotedCategory = await categories
      .locator("button.group")
      .last()
      .locator("[title]")
      .getAttribute("title");
    expect(originalCategory).toBeTruthy();
    expect(promotedCategory).toBeTruthy();
    expect(promotedCategory).not.toBe(originalCategory);
    const category = categories.locator("button.group").filter({
      has: page.getByTitle(originalCategory!, { exact: true }),
    });
    const originalNode = await category.elementHandle();
    expect(originalNode).not.toBeNull();
    await category.scrollIntoViewIfNeeded();
    await category.focus();
    await expect(category).toBeFocused();
    const before = await categories.evaluate((element) => ({
      y: element.getBoundingClientRect().y,
      scrollTop: element.scrollTop,
      pageY: window.scrollY,
    }));

    const privacy = page.getByRole("button", {
      name: "Promotion attribution privacy",
      exact: true,
    });
    await expect(privacy).toBeVisible();
    // Simulate a dialog opening while another control retains keyboard focus.
    await privacy.evaluate((button: HTMLButtonElement) => button.click());
    const dialog = page.getByRole("dialog", { name: "Promotion link settings", exact: true });
    await expect(dialog).toBeVisible();
    await expect(dialog).toBeFocused();
    const disclosure = dialog.getByText("Promotion attribution privacy", { exact: true });
    await disclosure.click();
    await expect(
      dialog.getByRole("button", { name: "Ensure promotion consent is disabled" }),
    ).toBeVisible();
    const during = await categories.evaluate((element) => ({
      y: element.getBoundingClientRect().y,
      scrollTop: element.scrollTop,
      pageY: window.scrollY,
    }));
    expect(Math.abs(during.y - before.y)).toBeLessThanOrEqual(1);
    expect(during.scrollTop).toBe(before.scrollTop);
    expect(during.pageY).toBe(before.pageY);

    // A late facets response can reorder the same connected category buttons.
    releaseResponse();
    await expect
      .poll(() => firstCategory.locator("[title]").getAttribute("title"))
      .toBe(promotedCategory);
    expect(await originalNode!.evaluate((element) => element.isConnected)).toBe(true);
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(category).toBeFocused();
    expect(await originalNode!.evaluate((element) => document.activeElement === element)).toBe(
      true,
    );

    // Exercise the normal keyboard entry and exit path as well.
    await privacy.focus();
    await page.keyboard.press("Enter");
    await expect(dialog).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(dialog.getByRole("button", { name: "Close", exact: true })).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(disclosure).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(
      dialog.getByRole("button", { name: "Ensure promotion consent is disabled" }),
    ).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(privacy).toBeFocused();
  } finally {
    releaseResponse();
    await page.unrouteAll({ behavior: "wait" });
  }
});
