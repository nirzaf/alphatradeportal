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
    .getByRole("combobox", { name: "Main category (required)", exact: true })
    .selectOption("GENERAL HOUSEHOLDS");
  await create.getByRole("spinbutton", { name: "Price (Rs.)", exact: true }).fill("19.99");
  await create.getByRole("combobox", { name: "Price unit", exact: true }).selectOption("pcs");
  await create.getByRole("spinbutton", { name: "Pieces per selling unit", exact: true }).fill("60");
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
    priceUnit: "pcs",
    piecesPerUnit: 60,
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
    "pcs",
  );
  await expect(
    editor.getByRole("spinbutton", { name: "Pieces per selling unit", exact: true }),
  ).toHaveValue("60");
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
    const buyerToken = await buyer.evaluate(
      async () => (await (await fetch("/api/auth/token")).json()).token as string,
    );
    const draftCartResponse = await buyer.request.get(`${API_URL}/api/v1/buyer/draft-cart`, {
      headers: { Authorization: `Bearer ${buyerToken}` },
    });
    expect(draftCartResponse.status()).toBe(200);
    const draftCart = (await draftCartResponse.json()) as { version: number };
    const clearedDraftCartResponse = await buyer.request.delete(
      `${API_URL}/api/v1/buyer/draft-cart?expectedVersion=${draftCart.version}`,
      { headers: { Authorization: `Bearer ${buyerToken}` } },
    );
    expect(clearedDraftCartResponse.status()).toBe(200);
    const reloadedDraftCart = buyer.waitForResponse(
      (response) =>
        response.url().endsWith("/buyer/draft-cart") && response.request().method() === "GET",
    );
    await buyer.reload();
    expect((await (await reloadedDraftCart).json()).items).toEqual([]);
    await expect(buyer.getByRole("heading", { name: "All products", exact: true })).toBeVisible();
    await buyer.goto(`${BUYER_URL}/?product=${product.id}`);
    const drawer = buyer.getByRole("dialog", { name: "Preserved stale draft", exact: true });
    await expect(drawer).toBeVisible();
    await expect(drawer.getByText("/ 60 pcs", { exact: true })).toBeVisible();
    await expect(
      drawer.getByText("A real wholesale description.\nSecond line & details.", { exact: true }),
    ).toBeVisible();

    await drawer.getByRole("button", { name: "Close", exact: true }).click();
    await buyer.goto(`${BUYER_URL}/?q=${encodeURIComponent(sku)}`);
    const card = buyer.getByRole("article").filter({ hasText: "Preserved stale draft" });
    await expect(card).toContainText("/ 60 pcs");
    await card.getByRole("button", { name: "Add to cart", exact: true }).click();
    await buyer.getByRole("button", { name: "Shopping cart", exact: true }).click();
    const cart = buyer.getByRole("dialog", { name: "Shopping cart", exact: true });
    await expect(cart.getByText("Rs. 19.99 / 60 pcs", { exact: true })).toBeVisible();
    await cart.getByRole("button", { name: /Submit order/i }).click();
    const confirmOrder = cart.getByRole("button", {
      name: "Confirm and submit order",
      exact: true,
    });
    await expect(confirmOrder).toBeEnabled();
    const orderResponsePromise = buyer.waitForResponse(
      (response) =>
        response.url().endsWith("/api/v1/orders") && response.request().method() === "POST",
    );
    await confirmOrder.click();
    const orderResponse = await orderResponsePromise;
    expect(orderResponse.status()).toBe(200);
    const order = (await orderResponse.json()) as { order_number: string };

    const orderDetailResponse = await buyer.request.get(
      `${API_URL}/api/v1/orders/${order.order_number}`,
      { headers: { Authorization: `Bearer ${buyerToken}` } },
    );
    expect(orderDetailResponse.status()).toBe(200);
    const orderDetail = (await orderDetailResponse.json()) as {
      items: Array<{
        line_total: string;
        price_unit: string | null;
        pieces_per_unit: number | null;
        custom_unit_label: string | null;
        quantity: number;
        unit_price: string;
      }>;
    };
    expect(orderDetail.items).toHaveLength(1);
    expect(orderDetail.items[0]).toMatchObject({
      price_unit: "pcs",
      pieces_per_unit: 60,
      custom_unit_label: null,
      quantity: 2,
      unit_price: "19.99",
      line_total: "39.98",
    });

    const cancelled = await buyer.request.post(
      `${API_URL}/api/v1/orders/${order.order_number}/cancel`,
      {
        headers: { Authorization: `Bearer ${buyerToken}` },
        data: { reason: "Disposable robustness fixture completed" },
      },
    );
    expect(cancelled.status()).toBe(200);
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

test("@regression admin corrects a stocked catalog item's selling unit and reloads it", async ({
  page,
}) => {
  const sku = `UNIT-CORRECTION-${Date.now()}`;
  const name = "NATRAJ MATT MAGIC DARK 2B PENCIL";
  await browserAdminSignIn(page, "admin@e2e.example.com");
  await page.goto(`${ADMIN_URL}/?section=catalog`);
  await page.getByRole("button", { name: "Add product", exact: true }).click();
  const create = page.getByRole("dialog", { name: "Add to catalog", exact: true });
  await create.getByRole("textbox", { name: /^SKU/ }).fill(sku);
  await create.getByRole("textbox", { name: "Product name", exact: true }).fill(name);
  await create
    .getByRole("combobox", { name: "Main category (required)", exact: true })
    .selectOption("GENERAL HOUSEHOLDS");
  await create.getByRole("spinbutton", { name: "Price (Rs.)", exact: true }).fill("380");
  await create.getByRole("combobox", { name: "Price unit", exact: true }).selectOption("each");
  await create.getByRole("spinbutton", { name: /^Stock/ }).fill("100");
  const createResponse = page.waitForResponse(
    (response) =>
      response.url().endsWith("/admin/products") && response.request().method() === "POST",
  );
  await create.getByRole("button", { name: "Add product", exact: true }).click();
  const created = await createResponse;
  expect(created.status()).toBe(201);
  const product = (await created.json()).product;
  expect(product).toMatchObject({ price: 380, priceUnit: "each", piecesPerUnit: 1, stock: 100 });
  await page.getByRole("dialog").getByRole("button", { name: "Close", exact: true }).last().click();
  await page.getByRole("textbox", { name: "Search catalog…", exact: true }).fill(sku);
  await page
    .getByRole("row")
    .filter({ hasText: sku })
    .or(page.getByRole("article").filter({ hasText: sku }))
    .getByRole("button", { name: "Edit", exact: true })
    .click();

  const editor = page.getByRole("dialog").last();
  await editor.getByRole("combobox", { name: "Price unit", exact: true }).selectOption("card");
  await editor.getByRole("spinbutton", { name: "Pieces per selling unit", exact: true }).fill("12");
  const productPatches: string[] = [];
  const corrections: string[] = [];
  page.on("request", (request) => {
    if (request.method() === "PATCH" && request.url().endsWith(`/admin/products/${product.id}`))
      productPatches.push(request.url());
    if (
      request.method() === "POST" &&
      request.url().endsWith(`/admin/products/${product.id}/selling-unit-correction`)
    )
      corrections.push(request.url());
  });
  await editor.getByRole("button", { name: "Save changes", exact: true }).click();

  const correction = page.getByRole("dialog").last();
  await expect(correction.getByText(`Product SKU: ${sku}`)).toBeVisible();
  await expect(correction.getByText(/Price Rs\.\s*380/)).toBeVisible();
  await expect(
    correction.getByText(/On hand 100; reserved 0; non-sellable 0; available 100\./),
  ).toBeVisible();
  const reason = correction.getByRole("textbox", { name: "Correction reason" });
  await reason.fill("so");
  await correction.getByRole("checkbox").check();
  await correction.getByRole("button", { name: "Confirm correction", exact: true }).click();
  await expect(correction.getByRole("alert")).toContainText(
    "Enter a reason of at least 10 characters.",
  );
  await expect(reason).toHaveAttribute("aria-invalid", "true");
  expect(corrections).toEqual([]);

  await reason.fill("The existing 100 units already represent cards of twelve.");
  const correctionResponse = page.waitForResponse(
    (response) =>
      response.url().endsWith(`/admin/products/${product.id}/selling-unit-correction`) &&
      response.request().method() === "POST",
  );
  await correction.getByRole("button", { name: "Confirm correction", exact: true }).click();
  const corrected = await correctionResponse;
  expect(corrections).toHaveLength(1);
  expect(corrected.status()).toBe(200);
  expect((await corrected.json()).product).toMatchObject({
    price: 380,
    priceUnit: "card",
    piecesPerUnit: 12,
    stock: 100,
  });
  expect(productPatches).toEqual([]);

  await page.goto(`${ADMIN_URL}/?section=catalog&catalogSearch=${encodeURIComponent(sku)}`);
  await page.reload();
  await page
    .getByRole("row")
    .filter({ hasText: sku })
    .or(page.getByRole("article").filter({ hasText: sku }))
    .getByRole("button", { name: "Edit", exact: true })
    .click();
  const reopened = page.getByRole("dialog").last();
  await expect(reopened.getByRole("combobox", { name: "Price unit", exact: true })).toHaveValue(
    "card",
  );
  await expect(
    reopened.getByRole("spinbutton", { name: "Pieces per selling unit", exact: true }),
  ).toHaveValue("12");
  await expect(reopened.getByRole("spinbutton", { name: "Price (Rs.)", exact: true })).toHaveValue(
    "380",
  );
  await expect(reopened.getByRole("spinbutton", { name: /^Stock/ })).toHaveValue("100");
});
