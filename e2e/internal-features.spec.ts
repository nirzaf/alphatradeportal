import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { ADMIN_URL, BUYER_URL, browserAdminSignIn, browserSignIn } from "./helpers";

// Only a deliberately isolated E2E database may be used for identity fixtures.
function provision({ lowStockAlerts = false }: { lowStockAlerts?: boolean } = {}) {
  const connection = process.env.TEST_DATABASE_PSQL_URL;
  if (!connection) throw new Error("An isolated test database is required");
  const url = new URL(connection);
  if (
    !["test-db", "127.0.0.1", "localhost"].includes(url.hostname) ||
    url.pathname !== "/alphatrade_test"
  )
    throw new Error("Internal feature fixtures require the isolated test database");
  const seed = randomUUID().replaceAll("-", "");
  const firstId = randomUUID();
  const secondId = randomUUID();
  const buyerId = randomUUID();
  const firstBuyerId = randomUUID();
  const deliveryPhone = `+9476${String(parseInt(seed.slice(0, 8), 16) % 10_000_000).padStart(7, "0")}`;
  const first = `t060a_${seed}@e2e.example.com`;
  const second = `t060b_${seed}@e2e.example.com`;
  const buyer = `t060buyer_${seed}@e2e.example.com`;
  const firstBuyer = `t060first_${seed}@e2e.example.com`;
  const role = `t060_${seed}`;
  const reviewerName = lowStockAlerts ? `T060 Reviewer ${seed.slice(0, 8)}` : "T060 Reviewer";
  const sql = `BEGIN;
    INSERT INTO access_roles(key,name,normalized_name,base_role) VALUES ('${role}','${role}','${role}','admin');
    INSERT INTO access_role_permissions(access_role_id,permission_code)
      SELECT id,permission FROM access_roles CROSS JOIN (VALUES
        ('inventory.read'),('inventory.adjust'),('inventory.approve'),('inventory.locations.manage'),
        ('catalog.read'),('catalog.write'),('catalog.prices.write'),('buyers.read'),
        ('customer.categories.manage'),('pricing.rules.manage'),('orders.read'),('orders.manage'),
        ('tasks.read'),('tasks.update'),('tasks.manage'),('reports.read')${
          lowStockAlerts ? ",('inventory.alerts.manage')" : ""
        }) p(permission) WHERE key='${role}';
    INSERT INTO auth_users(id,name,email,email_verified,created_at,updated_at) VALUES
      ('${firstId}','T060 Manager','${first}',true,NOW(),NOW()),
      ('${secondId}','${reviewerName}','${second}',true,NOW(),NOW()),
      ('${buyerId}','T060 Buyer','${buyer}',true,NOW(),NOW()),
      ('${firstBuyerId}','T060 First Buyer','${firstBuyer}',true,NOW(),NOW());
    INSERT INTO auth_accounts(id,user_id,account_id,provider_id,issuer,password,created_at,updated_at)
      SELECT gen_random_uuid()::text, v.id, v.id, 'credential','local:credential',a.password,NOW(),NOW()
      FROM (VALUES ('${firstId}','10000000-0000-4000-8000-000000000005'),
                   ('${secondId}','10000000-0000-4000-8000-000000000005'),
                   ('${buyerId}','10000000-0000-4000-8000-000000000001'),
                   ('${firstBuyerId}','10000000-0000-4000-8000-000000000001')) v(id,source)
      JOIN auth_accounts a ON a.user_id=v.source AND a.provider_id='credential';
    INSERT INTO portal_users(auth_user_id,business_name,contact_name,email,role,status,access_role_id)
      SELECT v.id,v.name,v.name,v.email,'admin','active',r.id FROM access_roles r
      CROSS JOIN (VALUES ('${firstId}','T060 Manager','${first}'),('${secondId}','${reviewerName}','${second}')) v(id,name,email)
      WHERE r.key='${role}';
    INSERT INTO portal_users(auth_user_id,business_name,contact_name,email,role,status)
      VALUES ('${buyerId}','T060 Buyer','T060 Buyer','${buyer}','buyer','active'),
             ('${firstBuyerId}','T060 First Buyer','T060 First Buyer','${firstBuyer}','buyer','active');
    UPDATE auth_users SET phone_number='${deliveryPhone}',phone_number_verified=true
      WHERE id='${firstBuyerId}';
    UPDATE portal_users SET phone='${deliveryPhone}',province='Western',district='Colombo',
      city='Fort',street_address='Test Road' WHERE auth_user_id='${firstBuyerId}';
    COMMIT;`;
  execFileSync("psql", ["-X", "-v", "ON_ERROR_STOP=1", "-q", "-d", "alphatrade_test", "-c", sql], {
    env: {
      ...process.env,
      PGHOST: url.hostname,
      PGPORT: url.port || "5432",
      PGUSER: decodeURIComponent(url.username),
      PGPASSWORD: decodeURIComponent(url.password),
    },
    stdio: "pipe",
  });
  return { first, second, buyer, firstBuyer, role, reviewerName };
}

function revokeOrderRead(role: string) {
  const url = new URL(process.env.TEST_DATABASE_PSQL_URL!);
  if (
    !/^(t060_)[0-9a-f]{32}$/.test(role) ||
    !["test-db", "127.0.0.1", "localhost"].includes(url.hostname) ||
    url.pathname !== "/alphatrade_test"
  )
    throw new Error("Unsafe test role or database");
  execFileSync(
    "psql",
    [
      "-X",
      "-v",
      "ON_ERROR_STOP=1",
      "-q",
      "-d",
      "alphatrade_test",
      "-c",
      `DELETE FROM access_role_permissions WHERE access_role_id=(SELECT id FROM access_roles WHERE key='${role}') AND permission_code IN ('orders.read','orders.manage')`,
    ],
    {
      env: {
        ...process.env,
        PGHOST: url.hostname,
        PGPORT: url.port || "5432",
        PGUSER: decodeURIComponent(url.username),
        PGPASSWORD: decodeURIComponent(url.password),
      },
      stdio: "pipe",
    },
  );
}

async function api<T>(
  page: Page,
  path: string,
  method = "GET",
  body?: unknown,
  key?: string,
): Promise<T> {
  const result = await page.evaluate(
    async ({ path, method, body, key }) => {
      const session = await fetch("/api/auth/token", { signal: AbortSignal.timeout(10000) });
      const { token } = await session.json();
      const response = await fetch(`/api/v1${path}`, {
        method,
        signal: AbortSignal.timeout(10000),
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
          ...(key ? { "Idempotency-Key": key } : {}),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      return { status: response.status, body: await response.json() };
    },
    { path, method, body, key },
  );
  expect(result.status, JSON.stringify(result.body)).toBeGreaterThanOrEqual(200);
  expect(result.status, JSON.stringify(result.body)).toBeLessThan(300);
  return result.body as T;
}

test("@regression internal feature real operator sessions", async ({ browser }) => {
  test.setTimeout(240_000);
  for (const url of [ADMIN_URL, BUYER_URL])
    expect(["localhost", "127.0.0.1"]).toContain(new URL(url).hostname);
  const users = provision();
  const managerContext = await browser.newContext({ viewport: { width: 360, height: 800 } });
  const reviewerContext = await browser.newContext();
  const buyerContext = await browser.newContext();
  const firstBuyerContext = await browser.newContext();
  try {
    const manager = await managerContext.newPage();
    const reviewer = await reviewerContext.newPage();
    const buyer = await buyerContext.newPage();
    const firstBuyer = await firstBuyerContext.newPage();
    for (const page of [manager, reviewer, buyer, firstBuyer]) page.setDefaultTimeout(10_000);
    await browserAdminSignIn(manager, users.first);
    await browserAdminSignIn(reviewer, users.second);
    await browserSignIn(buyer, BUYER_URL, users.buyer);
    await browserSignIn(firstBuyer, BUYER_URL, users.firstBuyer);
    await expect(buyer.getByRole("heading", { name: "All products" })).toBeVisible();
    await expect(firstBuyer.getByRole("heading", { name: "All products" })).toBeVisible();
    const managerIdentity = await api<{ id: number }>(manager, "/users/me");
    const reviewerIdentity = await api<{ id: number }>(reviewer, "/users/me");
    expect(managerIdentity.id).not.toBe(reviewerIdentity.id);
    const buyerIdentity = await api<{ id: number }>(firstBuyer, "/users/me");
    const sku = `T060-${randomUUID().slice(0, 8)}`;
    const created = await api<{ product: { id: number } }>(manager, "/admin/products", "POST", {
      sku,
      name: "T060 conserved product",
      category: "GENERAL HOUSEHOLDS",
      pack: "each",
      price: "100.00",
      minimum_order: 10,
      order_increment: 1,
      stock: 20,
      active: true,
    });
    const productId = String(created.product.id);
    const category = await api<{ id: string }>(manager, "/admin/customer-categories", "POST", {
      operation_id: randomUUID(),
      code: `T060-${randomUUID().slice(0, 8)}`,
      name: "T060 commercial tier",
    });
    await api(manager, `/admin/buyers/${buyerIdentity.id}/price-category`, "PUT", {
      operation_id: randomUUID(),
      category_id: category.id,
      expected_version: 0,
      reason: "Assign an isolated test price category",
    });
    await api(manager, "/admin/pricing-rules", "POST", {
      operation_id: randomUUID(),
      product_id: productId,
      customer_category_id: category.id,
      min_quantity: 10,
      unit_price: "80.00",
      currency: "LKR",
      reason: "Create isolated quantity pricing rule",
    });
    for (const [page, expected] of [
      [firstBuyer, "80.00"],
      [buyer, "100.00"],
    ] as const) {
      const quote = await api<{ items: { effective_price: string }[] }>(
        page,
        "/buyer/pricing/quote",
        "POST",
        {
          items: [{ product_id: productId, quantity: 10 }],
        },
      );
      expect(quote.items[0].effective_price).toBe(expected);
    }
    type Balance = {
      location_id: string;
      location_is_system_unallocated: boolean;
      balance_version: number;
      on_hand: number;
      reserved: number;
      non_sellable: number;
      picked: number;
    };
    const balances = async () =>
      (await api<{ rows: Balance[] }>(manager, `/admin/inventory/balances?product_id=${productId}`))
        .rows;
    const initial = await balances();
    const virtual = initial.find((row) => row.location_is_system_unallocated);
    expect(virtual?.on_hand).toBe(20);
    let parent: string | null = null;
    const hierarchy: string[] = [];
    for (const kind of ["warehouse", "zone", "floor"]) {
      const location: { id: string } = await api(manager, "/admin/inventory/locations", "POST", {
        operation_id: randomUUID(),
        kind,
        parent_id: parent,
        code: `${kind.toUpperCase()}-${sku}`,
        name: `T060 ${kind}`,
      });
      parent = location.id;
      hierarchy.push(location.id);
    }
    const bins: string[] = [];
    for (const suffix of ["A", "B"]) {
      const location = await api<{ id: string }>(manager, "/admin/inventory/locations", "POST", {
        operation_id: randomUUID(),
        kind: "bin",
        parent_id: parent,
        code: `BIN-${sku}-${suffix}`,
        name: `T060 bin ${suffix}`,
      });
      bins.push(location.id);
    }
    for (const [index, quantity] of [6, 14].entries()) {
      const current = (await balances()).find((row) => row.location_id === virtual!.location_id)!;
      await api(manager, "/admin/inventory/transfers", "POST", {
        operation_id: randomUUID(),
        product_id: productId,
        from_location_id: virtual!.location_id,
        to_location_id: bins[index],
        quantity,
        stock_state: "sellable",
        expected_from_balance_version: current.balance_version,
        expected_to_balance_version: 0,
        reason: "Transfer synthetic stock into test bins",
      });
    }
    const orderBody = { items: [{ product_id: Number(productId), quantity: 10 }] };
    const orderKey = `t060-${randomUUID()}`;
    const order = await api<{ order_number: string; total: string }>(
      firstBuyer,
      "/orders",
      "POST",
      orderBody,
      orderKey,
    );
    expect(Number(order.total)).toBe(800);
    expect(await api(firstBuyer, "/orders", "POST", orderBody, orderKey)).toEqual(order);
    let rows = await balances();
    expect(rows.reduce((sum, row) => sum + row.reserved, 0)).toBe(10);
    expect(rows.filter((row) => row.reserved > 0)).toHaveLength(2);
    const adminOrders = await api<{ orders: { id: number; order_number: string }[] }>(
      manager,
      `/admin/orders?orderNumber=${encodeURIComponent(order.order_number)}&limit=10`,
    );
    const orderId = adminOrders.orders.find((item) => item.order_number === order.order_number)!.id;
    const detail = await api<{ items: { id: number }[] }>(manager, `/admin/orders/${orderId}`);
    const line = detail.items[0].id;
    await api(manager, `/admin/orders/${orderId}/approve`, "POST");
    await api(manager, `/admin/orders/${orderId}/status`, "PATCH", { status: "processing" });
    const picked = rows.find((row) => row.reserved >= 6)!;
    await api(manager, `/admin/orders/${orderId}/picks`, "POST", {
      operation_id: randomUUID(),
      order_item_id: String(line),
      from_location_id: picked.location_id,
      to_location_id: picked.location_id,
      quantity: 6,
      expected_inventory_effect_version: 1,
      action: "pick",
      reason: "Pick synthetic order stock",
    });
    await api(manager, `/admin/orders/${orderId}/items`, "PUT", {
      items: [{ item_id: line, fulfilled_quantity: 8 }],
    });
    await api(manager, `/admin/orders/${orderId}/status`, "PATCH", { status: "dispatched" });
    rows = await balances();
    expect(rows.reduce((sum, row) => sum + row.on_hand, 0)).toBe(12);
    expect(rows.reduce((sum, row) => sum + row.reserved + row.picked, 0)).toBe(0);
    await api(manager, `/admin/orders/${orderId}/status`, "PATCH", { status: "delivered" });
    const claim = await api<{ id: number }>(
      firstBuyer,
      `/orders/${order.order_number}/claims`,
      "POST",
      {
        reason: "damaged",
        items: [{ order_item_id: line, quantity: 2 }],
      },
      `t060-claim-${randomUUID()}`,
    );
    for (const status of ["under_review", "approved"]) {
      await api(manager, `/admin/claims/${claim.id}`, "PATCH", { status });
    }
    const options = await api<{ rows: { claim_id: string; claim_item_id: string }[] }>(
      manager,
      `/admin/orders/${orderId}/returns/options`,
    );
    const claimLine = options.rows.find((row) => row.claim_id === String(claim.id))!;
    expect(claimLine).toBeTruthy();
    await manager.goto(
      `${ADMIN_URL}/?section=orders&orderNumber=${encodeURIComponent(order.order_number)}`,
    );
    const managerOrder = manager.getByRole("dialog", { name: new RegExp(order.order_number) });
    const managerReturns = managerOrder.getByRole("region", { name: "Physical returns" });
    await managerReturns.getByRole("button", { name: "Authorize return" }).click();
    await managerReturns.getByRole("checkbox").check();
    await managerReturns.getByRole("textbox", { name: "Quantity to authorize" }).fill("2");
    await managerReturns
      .getByRole("textbox", { name: "Operator reason (10–500 characters)" })
      .fill("Authorize a synthetic damaged return");
    await managerReturns.getByRole("button", { name: "Review physical-return action" }).click();
    const authorized = manager.waitForResponse(
      (response) =>
        response.request().method() === "POST" &&
        response.url().endsWith(`/admin/orders/${orderId}/returns`),
    );
    await managerReturns.getByRole("button", { name: "Confirm and record action" }).click();
    const authorizationResponse = await authorized;
    expect(authorizationResponse.status()).toBe(200);
    const authorization = (await authorizationResponse.json()) as { id: string };
    await managerReturns.getByRole("button", { name: `Open return #${authorization.id}` }).click();
    await managerReturns.getByRole("button", { name: "Receive into quarantine" }).click();
    const locationPicker = managerReturns.getByRole("combobox", {
      name: "Choose the next location level",
    });
    for (const location of [...hierarchy, bins[0]]) {
      await expect(locationPicker.locator(`option[value="${location}"]`)).toHaveCount(1);
      await locationPicker.selectOption(location);
    }
    const returnQuantity = managerReturns.getByRole("textbox", {
      name: "Quantity physically received",
    });
    await returnQuantity.fill("999");
    await managerReturns.getByRole("button", { name: "Review physical-return action" }).click();
    await expect(returnQuantity).toBeFocused();
    await expect(returnQuantity).toHaveAccessibleDescription(/within the remaining units shown/);
    await returnQuantity.fill("2");
    await managerReturns.getByRole("textbox", { name: "Receipt reference" }).fill("T060-RECEIPT");
    await managerReturns
      .getByRole("textbox", { name: "Operator reason (10–500 characters)" })
      .fill("Receive synthetic returned goods");
    await managerReturns.getByRole("button", { name: "Review physical-return action" }).click();
    const receiptResponse = manager.waitForResponse(
      (response) =>
        response.request().method() === "POST" &&
        response.url().endsWith(`/admin/returns/${authorization.id}/receipts`),
    );
    await managerReturns.getByRole("button", { name: "Confirm and record action" }).click();
    expect((await receiptResponse).status()).toBe(200);
    await expect(
      managerReturns.getByText("Receipt recorded in non-sellable quarantine."),
    ).toBeVisible();
    rows = await balances();
    expect(rows.reduce((sum, row) => sum + row.on_hand, 0)).toBe(14);
    expect(rows.reduce((sum, row) => sum + row.non_sellable, 0)).toBe(2);
    await reviewer.goto(
      `${ADMIN_URL}/?section=orders&orderNumber=${encodeURIComponent(order.order_number)}`,
    );
    const reviewerOrder = reviewer.getByRole("dialog", { name: new RegExp(order.order_number) });
    const reviewerReturns = reviewerOrder.getByRole("region", { name: "Physical returns" });
    await reviewerReturns.getByRole("button", { name: `Open return #${authorization.id}` }).click();
    await reviewerReturns.getByRole("button", { name: "Inspect received goods" }).click();
    await reviewerReturns.getByRole("textbox", { name: "Quantity to make sellable" }).fill("1");
    await reviewerReturns.getByRole("textbox", { name: "Quantity to write off" }).fill("1");
    await reviewerReturns
      .getByRole("textbox", { name: "Operator reason (10–500 characters)" })
      .fill("Inspect synthetic returned goods");
    await reviewerReturns.getByRole("button", { name: "Review physical-return action" }).click();
    const inspectionResponse = reviewer.waitForResponse(
      (response) =>
        response.request().method() === "POST" &&
        response.url().endsWith(`/admin/returns/${authorization.id}/inspections`),
    );
    await reviewerReturns.getByRole("button", { name: "Confirm and record action" }).click();
    expect((await inspectionResponse).status()).toBe(200);
    await expect(reviewerReturns.getByText("Made sellable 1 · written off 1.")).toBeVisible();
    rows = await balances();
    expect(rows.reduce((sum, row) => sum + row.on_hand, 0)).toBe(13);
    expect(rows.reduce((sum, row) => sum + row.non_sellable, 0)).toBe(0);
    await manager.goto(
      `${ADMIN_URL}/?section=inventory&inventoryTab=adjustments&inventoryProposal=true&inventoryProduct=${productId}&inventoryLocation=${bins[0]}`,
    );
    await manager.getByRole("button", { name: "Propose correction" }).click();
    const proposalDialog = manager.getByRole("dialog", { name: "Propose correction" });
    await proposalDialog.getByRole("textbox", { name: "On-hand signed change" }).fill("3");
    const proposalReason = proposalDialog.getByRole("textbox", {
      name: "Reason (10–500 characters)",
    });
    await proposalReason.fill("short");
    await proposalDialog.getByRole("button", { name: "Versioned preview" }).click();
    await expect(proposalReason).toBeFocused();
    await expect(proposalReason).toHaveAccessibleDescription(
      "Enter a reason of 10–500 characters.",
    );
    await expect(proposalDialog.getByRole("button", { name: "Confirm", exact: true })).toHaveCount(
      0,
    );
    await proposalReason.fill("Document a synthetic count correction");
    await proposalDialog.getByRole("button", { name: "Versioned preview" }).click();
    const proposed = manager.waitForResponse(
      (response) =>
        response.request().method() === "POST" &&
        response.url().endsWith("/admin/inventory/adjustments"),
    );
    await proposalDialog.getByRole("button", { name: "Confirm", exact: true }).click();
    const proposalResponse = await proposed;
    expect(proposalResponse.status()).toBe(200);
    await expect(
      manager.getByRole("status").filter({ hasText: "Proposal submitted for independent review." }),
    ).toBeVisible();
    const adjustment = (await proposalResponse.json()) as { id: string };
    await reviewer.goto(
      `${ADMIN_URL}/?section=inventory&inventoryTab=adjustments&inventoryAdjustment=${adjustment.id}`,
    );
    await reviewer.getByRole("button", { name: "Apply reviewed correction" }).click();
    const applyDialog = reviewer.getByRole("dialog", { name: "Apply reviewed correction" });
    await applyDialog
      .getByRole("textbox", { name: "Reason (10–500 characters)" })
      .fill("Independently review synthetic correction");
    await applyDialog.getByRole("button", { name: "Versioned preview" }).click();
    const applied = reviewer.waitForResponse(
      (response) =>
        response.request().method() === "POST" &&
        response.url().endsWith(`/admin/inventory/adjustments/${adjustment.id}/decision`),
    );
    await applyDialog.getByRole("button", { name: "Confirm", exact: true }).click();
    expect((await applied).status()).toBe(200);
    await expect(
      reviewer.getByRole("status").filter({ hasText: "Applied to stock" }),
    ).toBeVisible();
    rows = await balances();
    expect(rows.reduce((sum, row) => sum + row.on_hand, 0)).toBe(16);
    const unchanged = await api<{ total: number }>(manager, `/admin/orders/${orderId}`);
    expect(Number(unchanged.total)).toBe(800);
    const privateNote = "T060 private operational note";
    await api(manager, `/admin/orders/${orderId}/notes`, "POST", {
      operation_id: randomUUID(),
      body: privateNote,
    });
    const activity = await api<{ rows: { note: string | null; actor: { id: string } | null }[] }>(
      manager,
      `/admin/orders/${orderId}/activity`,
    );
    expect(activity.rows.find((row) => row.note === privateNote)?.actor?.id).toBe(
      String(managerIdentity.id),
    );
    const buyerOrder = await api<unknown>(firstBuyer, `/orders/${order.order_number}`);
    expect(JSON.stringify(buyerOrder)).not.toContain(privateNote);
    await manager.goto(`${ADMIN_URL}/?section=tasks`);
    await manager.getByRole("button", { name: "Create task" }).click();
    await expect(manager.getByRole("heading", { name: "Create task" })).toBeFocused();
    const taskTitle = `Review ${sku}`;
    await manager.getByLabel("Title", { exact: true }).fill(taskTitle);
    await manager.getByLabel("Assigned to").selectOption(String(reviewerIdentity.id));
    await manager
      .getByLabel("Reason for this change")
      .fill("Document synthetic cross-feature review");
    const createdTask = manager.waitForResponse(
      (response) =>
        response.request().method() === "POST" && response.url().endsWith("/api/v1/admin/tasks"),
    );
    await manager.getByRole("button", { name: "Create task" }).click();
    const taskResponse = await createdTask;
    expect(taskResponse.status()).toBe(200);
    const task = (await taskResponse.json()) as { id: string };
    await expect(manager.getByText("Task saved.")).toBeVisible();
    await api(manager, `/admin/tasks/${task.id}/context`, "PUT", {
      operation_id: randomUUID(),
      expected_version: 1,
      order_id: String(orderId),
      reason: "Link the synthetic reviewed order",
    });
    expect(
      await manager.evaluate(
        () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
      ),
    ).toBe(true);
    await reviewer.goto(`${ADMIN_URL}/?section=tasks`);
    await reviewer.getByText(taskTitle).click();
    await expect(reviewer.getByRole("heading", { name: taskTitle })).toBeVisible();
    await reviewer.getByRole("button", { name: "Mark completed" }).click();
    await reviewer
      .getByRole("dialog")
      .getByRole("button", { name: "Confirm status change" })
      .click();
    await expect(reviewer.getByText("Task status updated.")).toBeVisible();
    await reviewer.getByRole("button", { name: "Reopen task" }).click();
    await reviewer
      .getByLabel("Reason (required for blocking or reopening)")
      .fill("Review once more");
    await reviewer
      .getByRole("dialog")
      .getByRole("button", { name: "Confirm status change" })
      .click();
    await expect(reviewer.getByText("Completed → Pending")).toBeVisible();
    const orderAfterTask = await api<{ total: number; status: string }>(
      manager,
      `/admin/orders/${orderId}`,
    );
    expect(Number(orderAfterTask.total)).toBe(800);
    expect(orderAfterTask.status).toBe("delivered");
    await manager.goto(`${ADMIN_URL}/?section=catalog`);
    await manager.getByRole("button", { name: "Import catalog" }).click();
    const importDialog = manager.getByRole("dialog", { name: "Import catalog" });
    await importDialog.getByLabel("CSV or Excel file").setInputFiles({
      name: "t060.csv",
      mimeType: "text/csv",
      buffer: Buffer.from(`SKU,Name\n${sku},T060 reviewed product\n`),
    });
    await importDialog.getByRole("button", { name: "Add mapped column" }).click();
    await importDialog.getByLabel("File column header 1").fill("SKU");
    await importDialog.getByLabel("Product field 1").selectOption("sku");
    await importDialog.getByLabel("File column header 2").fill("Name");
    await importDialog.getByLabel("Product field 2").selectOption("name");
    await importDialog.getByRole("button", { name: "Review preview" }).click();
    await expect(
      importDialog.getByText("Create 0 · Update 1 · Unchanged 0 · Errors 0"),
    ).toBeVisible();
    await importDialog.getByLabel("I reviewed this plan and want to apply it.").check();
    const commit = manager.waitForResponse(
      (response) =>
        response.request().method() === "POST" &&
        /\/api\/v1\/admin\/catalog-change-plans\/\d+\/commit$/.test(response.url()),
    );
    await importDialog.getByRole("button", { name: "Confirm and apply reviewed changes" }).click();
    const committed = await commit;
    expect(committed.status()).toBe(200);
    const receipt = (await committed.json()) as { plan_id: string };
    const originalCommand = committed.request().postDataJSON();
    const importReplay = await api<{ replayed: boolean }>(
      manager,
      `/admin/catalog-change-plans/${receipt.plan_id}/commit`,
      "POST",
      originalCommand,
    );
    expect(importReplay.replayed).toBe(true);
    await manager.goto(`${ADMIN_URL}/?section=tasks`);
    const language = manager.getByRole("banner").getByRole("combobox");
    for (const [locale, label, discard, importLabel] of [
      ["ta", "பணியை உருவாக்கு", "வரைவை நீக்கு", "பொருள் பட்டியலை இறக்குமதி செய்"],
      ["si", "කාර්යයක් සාදන්න", "කෙටුම්පත ඉවතලන්න", "නාමාවලිය ආනයනය කරන්න"],
    ] as const) {
      await language.selectOption(locale);
      await expect(
        manager.getByRole("button", { name: label }),
        `Task entry unavailable in ${locale}; buttons: ${await manager.getByRole("button").allTextContents()}`,
      ).toBeVisible();
      await manager.getByRole("button", { name: label }).click();
      await expect(manager.getByRole("heading", { name: label })).toBeVisible();
      expect(
        await manager.evaluate(
          () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
        ),
      ).toBe(true);
      await manager.getByRole("button", { name: discard }).click();
      await expect(manager.getByRole("heading", { name: label })).toHaveCount(0);
      await manager.goto(`${ADMIN_URL}/?section=catalog`);
      await manager.getByRole("button", { name: importLabel }).click();
      await expect(manager.getByRole("dialog", { name: importLabel })).toBeVisible();
      expect(
        await manager.evaluate(
          () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
        ),
      ).toBe(true);
      await manager.keyboard.press("Escape");
      await expect(manager.getByRole("dialog", { name: importLabel })).toHaveCount(0);
      await manager.goto(`${ADMIN_URL}/?section=tasks`);
    }
    revokeOrderRead(users.role);
    const redacted = await api<{ context: { order: { restricted: boolean } } }>(
      reviewer,
      `/admin/tasks/${task.id}`,
    );
    expect(redacted.context.order).toEqual({ restricted: true });
  } finally {
    await Promise.all([
      managerContext.close(),
      reviewerContext.close(),
      buyerContext.close(),
      firstBuyerContext.close(),
    ]);
  }
});

test("@regression low-stock recipients require an explicit permission and persist", async ({
  browser,
}) => {
  test.setTimeout(120_000);
  expect(["localhost", "127.0.0.1"]).toContain(new URL(ADMIN_URL).hostname);
  const users = provision({ lowStockAlerts: true });
  const managerContext = await browser.newContext({ viewport: { width: 390, height: 800 } });
  const unprivilegedContext = await browser.newContext();
  try {
    const manager = await managerContext.newPage();
    await browserAdminSignIn(manager, users.first);
    await manager.goto(`${ADMIN_URL}/?section=inventory`);
    await expect(manager.getByRole("heading", { name: "Low-stock staff alerts" })).toBeVisible();
    await manager.getByLabel("Search eligible staff").fill(users.reviewerName);
    const recipientName = `${users.reviewerName} · admin`;
    const recipient = manager
      .getByRole("group", { name: "Eligible recipients" })
      .getByRole("checkbox", { name: recipientName });
    const selectedRecipient = manager
      .getByRole("group", { name: /Selected recipients/ })
      .getByRole("checkbox", { name: recipientName });
    await expect(recipient).toBeVisible();
    await expect(recipient).toBeEnabled();
    await recipient.click();
    await expect(selectedRecipient).toBeChecked();
    await manager.getByRole("button", { name: "Save recipients" }).click();
    await expect(manager.getByText("Alert recipients saved.")).toBeVisible();
    await manager.reload();
    await expect(selectedRecipient).toBeChecked();
    expect(
      await manager.evaluate(
        () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
      ),
    ).toBe(true);

    const unprivileged = await unprivilegedContext.newPage();
    await browserAdminSignIn(unprivileged, "admin@e2e.example.com");
    await unprivileged.goto(`${ADMIN_URL}/?section=inventory`);
    const denied = await unprivileged.evaluate(async () => {
      const session = await fetch("/api/auth/token", { signal: AbortSignal.timeout(10000) });
      const { token } = await session.json();
      const response = await fetch("/api/v1/admin/inventory/low-stock-alerts", {
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(10000),
      });
      return response.status;
    });
    expect(denied).toBe(403);
    await expect(unprivileged.getByRole("heading", { name: "Low-stock staff alerts" })).toHaveCount(
      0,
    );

    // Restore the disposable configuration through the real UI for later tests.
    await selectedRecipient.click();
    await expect(selectedRecipient).not.toBeChecked();
    await manager.getByRole("button", { name: "Save recipients" }).click();
    await expect(manager.getByText("Alert recipients saved.")).toBeVisible();
  } finally {
    await Promise.all([managerContext.close(), unprivilegedContext.close()]);
  }
});

test("@regression reviewed bulk edit updates a low-stock threshold", async ({ page }) => {
  test.setTimeout(120_000);
  expect(["localhost", "127.0.0.1"]).toContain(new URL(ADMIN_URL).hostname);
  const users = provision({ lowStockAlerts: true });
  await browserAdminSignIn(page, users.first);
  const marker = randomUUID().slice(0, 8);
  const sku = `THRESHOLD-${marker}`;
  const name = `Threshold test ${marker}`;
  const created = await api<{ product: { id: number } }>(page, "/admin/products", "POST", {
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
  await page.getByRole("button", { name: "Review selected products" }).click();
  const dialog = page.getByRole("dialog", { name: "Review bulk changes" });
  await dialog.getByLabel("Reason (10–500 characters)").fill("Set reviewed low stock threshold");
  await dialog.getByRole("checkbox", { name: "Low stock threshold" }).check();
  await dialog.getByRole("textbox", { name: "Low stock threshold" }).fill("5");
  await dialog.getByRole("button", { name: "Review changes" }).click();
  await expect(dialog.getByText(/Plan hash:/)).toBeVisible();
  await expect(dialog.getByText(/Low stock threshold:.*Before.*→ After 5/)).toBeVisible();
  await dialog.getByLabel("I reviewed this plan and want to apply it.").check();
  await dialog.getByRole("button", { name: "Confirm and apply reviewed changes" }).click();
  await expect(dialog.getByText("The reviewed catalog changes were applied.")).toBeVisible();
  const product = await api<{ lowStockThreshold: number; stock: number }>(
    page,
    `/admin/products/${created.product.id}`,
  );
  expect(product.lowStockThreshold).toBe(5);
  expect(product.stock).toBe(0);
});
