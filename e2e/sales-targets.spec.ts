import { expect, test, type Page } from "@playwright/test";
import {
  ADMIN_URL,
  BUYER_URL,
  SUPER_ADMIN_URL,
  browserAdminSignIn,
  browserSignIn,
  browserSuperAdminSignIn,
} from "./helpers";
import type { components } from "../packages/shared/src/api/generated";
type Schema = components["schemas"];

function salesMonthStart(offsetFromCurrentMonth: number): string {
  const parts = new Intl.DateTimeFormat("en", {
    timeZone: "Asia/Colombo",
    year: "numeric",
    month: "2-digit",
  }).formatToParts(new Date());
  const year = Number(parts.find((part) => part.type === "year")?.value);
  const month = Number(parts.find((part) => part.type === "month")?.value);
  return new Date(Date.UTC(year, month - 1 + offsetFromCurrentMonth, 1)).toISOString().slice(0, 10);
}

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
  expect(result.status, JSON.stringify(result.body)).toBeLessThan(300);
  expect(result.status).toBeGreaterThanOrEqual(200);
  return result.body as T;
}
test.beforeEach(() => {
  for (const url of [ADMIN_URL, BUYER_URL, SUPER_ADMIN_URL])
    expect(["localhost", "127.0.0.1"]).toContain(new URL(url).hostname);
});

test("@regression Sales manager assigns a future-order owner, delivers an order, sets a target, posts/reverses a performance reduction and exports", async ({
  page,
  browser,
}) => {
  test.setTimeout(180_000);
  page.setDefaultTimeout(10_000);
  const superContext = await browser.newContext();
  const superPage = await superContext.newPage();
  const buyerContext = await browser.newContext();
  const buyerPage = await buyerContext.newPage();
  buyerPage.setDefaultTimeout(10_000);
  superPage.setDefaultTimeout(10_000);
  let prior: Schema["EffectiveAccessOut"] | null = null;
  let adminId = 0;
  let assignedAccess = false;
  try {
    console.info("Group2: authenticate manager and explicit grant");
    await browserAdminSignIn(page, "admin@e2e.example.com");
    const manager = await command<Schema["UserOut"]>(page, "/users/me");
    adminId = manager.id;
    await browserSuperAdminSignIn(superPage, "superadmin@e2e.example.com");
    const originalAccess = await command<Schema["EffectiveAccessOut"]>(
      superPage,
      `/super-admin/users/${adminId}/access`,
    );
    expect(originalAccess.access_role).not.toBeNull();
    prior = originalAccess;
    const newKeys = [
      "reports.export",
      "sales.targets.manage",
      "sales.attribution.manage",
      "sales.adjustments.manage",
    ];
    const role = await command<Schema["AccessRoleOut"]>(
      superPage,
      "/super-admin/access/roles",
      "POST",
      {
        name: `Group2 browser manager ${Date.now()}`,
        base_role: "admin",
        permissions: [...new Set([...originalAccess.effective_permissions, ...newKeys])],
        reason: "Create an explicit isolated browser sales manager role",
      },
    );
    await command(superPage, `/super-admin/users/${adminId}/access`, "PUT", {
      expected_version: originalAccess.access_version,
      access_role_id: role.id,
      overrides: [],
      reason: "Assign isolated browser sales manager without changing default grants",
    });
    assignedAccess = true;
    await page.reload();
    await browserSignIn(buyerPage, BUYER_URL, "buyer@e2e.example.com");
    await expect(
      buyerPage.getByRole("heading", { name: "All products", exact: true }),
    ).toBeVisible();
    const buyer = await command<Schema["UserOut"]>(buyerPage, "/users/me");
    console.info("Group2: buyer owner editor");
    await page.goto(`${ADMIN_URL}/?section=buyers&buyerId=${buyer.id}`);
    await page.getByRole("button", { name: "Set sales owner", exact: true }).first().click();
    const ownerDialog = page.getByRole("dialog", { name: "Set sales owner" });
    await expect(ownerDialog).toBeVisible();
    await test.info().attach("owner-editor", {
      body: await ownerDialog.ariaSnapshot(),
      contentType: "text/plain",
    });
    await ownerDialog
      .getByLabel("Credited salesperson", { exact: true })
      .selectOption(String(adminId));
    await ownerDialog
      .getByLabel("Reason (10–500 characters)", { exact: true })
      .fill("Assign buyer future orders for Group 2 verification");
    const assigned = page.waitForResponse(
      (r) => r.url().endsWith(`/buyers/${buyer.id}/sales-owner`) && r.request().method() === "PUT",
    );
    await ownerDialog.getByRole("button", { name: "Save changes" }).click();
    expect((await assigned).ok()).toBeTruthy();
    await expect(ownerDialog).toHaveCount(0);
    await expect(page.getByText("Sales owner saved for future Buyer orders.")).toBeVisible();
    console.info("Group2: create and deliver attributed order");
    const products = await command<Schema["CatalogPageResponse"]>(
      buyerPage,
      "/catalog/v2?limit=100",
    );
    const product = products.products.find(
      (p) =>
        p.name === "E2E Ceylon Tea" &&
        p.inStock &&
        (p.stock == null || p.stock >= Math.max(2, p.min)),
    );
    expect(product).toBeTruthy();
    const quantity =
      product!.min +
      Math.max(0, Math.ceil((2 - product!.min) / product!.increment)) * product!.increment;
    const created = await command<Schema["OrderCreateResponse"]>(buyerPage, "/orders", "POST", {
      items: [{ product_id: product!.id, quantity }],
      notes: "Isolated sales browser acceptance order",
    });
    const listed = await command<{ orders: { id: number; order_number: string }[] }>(
      page,
      `/admin/orders?orderNumber=${encodeURIComponent(created.order_number)}&limit=10`,
    );
    const order = listed.orders.find((o) => o.order_number === created.order_number);
    expect(order).toBeTruthy();
    const id = order!.id;
    const attribution = await command<Schema["SalesAttributionOut"]>(
      page,
      `/admin/orders/${id}/sales-attribution`,
    );
    expect(attribution.sales_owner_id).toBe(adminId);
    await command(page, `/admin/orders/${id}/approve`, "POST");
    await command(page, `/admin/orders/${id}/status`, "PATCH", { status: "processing" });
    await command(page, `/admin/orders/${id}/status`, "PATCH", { status: "dispatched" });
    await command(page, `/admin/orders/${id}/status`, "PATCH", { status: "delivered" });
    console.info("Group2: report and targets");
    await page.goto(`${ADMIN_URL}/?section=sales&salesOwner=${adminId}`);
    await expect(page.getByRole("heading", { name: "Sales & Targets" })).toBeVisible();
    const summaryBefore = await command<Schema["SalesReport"]>(
      page,
      `/admin/reporting/sales?sales_owner_id=${adminId}`,
    );
    await page.getByRole("button", { name: "Targets", exact: true }).click();
    // A separate future period avoids replacing any pre-existing current target.
    await page.getByRole("button", { name: "Create target" }).click();
    const targetDialog = page.getByRole("dialog", { name: "Create target" });
    await targetDialog
      .getByLabel("Credited salesperson", { exact: true })
      .selectOption(String(adminId));
    let targetStart = "";
    for (let offset = 1; offset <= 11; offset++) {
      // Target lifecycle status is evaluated in Colombo time. Derive the
      // future month in that same timezone so a UTC month boundary cannot
      // accidentally select the current business month.
      const candidate = salesMonthStart(offset);
      const targets = await command<Schema["SalesTargetList"]>(
        page,
        `/admin/reporting/sales-targets?period_kind=monthly&period_start=${candidate}&user_id=${adminId}`,
      );
      if (!targets.total_count) {
        targetStart = candidate;
        break;
      }
    }
    expect(targetStart).not.toBe("");
    await targetDialog.getByLabel("Period start", { exact: true }).fill(targetStart);
    await targetDialog.getByLabel("Value goal (LKR)", { exact: true }).fill("250.00");
    await targetDialog.getByLabel("Base-piece goal", { exact: true }).fill("20");
    await targetDialog
      .getByLabel("Reason (10–500 characters)", { exact: true })
      .fill("Future target agreed in isolated browser acceptance");
    console.info("Group2: commit target, lose response, then deliberately replay exact request");
    const targetPosts: Schema["TargetCreate"][] = [];
    let committedTarget: Schema["SalesTargetOut"] | undefined;
    await page.route(/\/api\/v1\/admin\/reporting\/sales-targets$/, async (route) => {
      if (route.request().method() === "POST") {
        targetPosts.push(route.request().postDataJSON() as Schema["TargetCreate"]);
        if (targetPosts.length === 1) {
          // This is the actual authenticated server commit, not a fulfilled fixture response.
          const response = await route.fetch();
          expect(response.ok()).toBeTruthy();
          committedTarget = (await response.json()) as Schema["SalesTargetOut"];
          expect(committedTarget.replayed).toBe(false);
          await route.abort("failed");
          return;
        }
      }
      await route.continue();
    });
    await targetDialog.getByRole("button", { name: "Save changes" }).click();
    await expect(targetDialog.getByRole("alert")).toContainText("outcome is unconfirmed");
    await expect(targetDialog.getByLabel("Value goal (LKR)", { exact: true })).toBeDisabled();
    await targetDialog.getByRole("button", { name: "Close", exact: true }).click();
    await expect(targetDialog).toHaveCount(0);
    await page.getByRole("button", { name: "Create target", exact: true }).click();
    await expect(targetDialog.getByLabel("Credited salesperson", { exact: true })).toHaveValue(
      String(adminId),
    );
    await expect(targetDialog.getByLabel("Period start", { exact: true })).toHaveValue(targetStart);
    await expect(targetDialog.getByLabel("Value goal (LKR)", { exact: true })).toHaveValue(
      "250.00",
    );
    await expect(targetDialog.getByLabel("Base-piece goal", { exact: true })).toHaveValue("20");
    await expect(
      targetDialog.getByLabel("Reason (10–500 characters)", { exact: true }),
    ).toHaveValue("Future target agreed in isolated browser acceptance");
    await expect(
      targetDialog.getByLabel("Reason (10–500 characters)", { exact: true }),
    ).toBeDisabled();
    expect(targetPosts).toHaveLength(1);
    const targetCreated = page.waitForResponse(
      (response) =>
        response.url().endsWith("/reporting/sales-targets") &&
        response.request().method() === "POST",
    );
    await targetDialog
      .getByRole("button", { name: "Retry original target request", exact: true })
      .click();
    const replayResponse = await targetCreated;
    expect(replayResponse.ok()).toBeTruthy();
    const replay = (await replayResponse.json()) as Schema["SalesTargetOut"];
    expect(replay.replayed).toBe(true);
    expect(replay.target_id).toBe(committedTarget?.target_id);
    expect(targetPosts).toHaveLength(2);
    expect(targetPosts[1]).toEqual(targetPosts[0]);
    await expect(targetDialog).toHaveCount(0);
    await page.getByLabel("Period start", { exact: true }).fill(targetStart);
    await expect(page.getByText("Upcoming", { exact: true })).toBeVisible();
    await page.goto(
      `${ADMIN_URL}/?section=orders&orderNumber=${encodeURIComponent(created.order_number)}`,
    );
    const orderDialog = page.getByRole("dialog", { name: new RegExp(created.order_number) });
    await expect(
      orderDialog.getByText("Attribution is frozen for delivered, cancelled and rejected orders."),
    ).toBeVisible();
    const panel = orderDialog.getByRole("region", { name: "Sales adjustments" });
    await panel.getByLabel("Order line", { exact: true }).selectOption({ index: 1 });
    await panel.getByLabel("Returned selling units", { exact: true }).fill("1");
    await panel.getByLabel(/Confirmed value reduction/).fill("1.00");
    await panel
      .getByLabel("Reason (10–500 characters)", { exact: true })
      .fill("One selling unit confirmed returned for report testing");
    console.info("Group2: post adjustment");
    const posted = page.waitForResponse(
      (r) => r.url().endsWith(`/orders/${id}/sales-adjustments`) && r.request().method() === "POST",
    );
    await panel.getByRole("button", { name: "Save changes" }).click();
    const adjustment = await (await posted).json();
    expect(adjustment.value_reduction).toBe("1.00");
    await panel.getByRole("button", { name: "Exact reversal", exact: true }).first().click();
    const reversalDialog = page.getByRole("dialog", { name: `Exact reversal #${adjustment.id}` });
    await reversalDialog
      .getByLabel("Reason (10–500 characters)", { exact: true })
      .fill("Reverse isolated browser performance adjustment");
    const reversed = page.waitForResponse((r) =>
      r.url().endsWith(`/sales-adjustments/${adjustment.id}/reversal`),
    );
    await reversalDialog.getByRole("button", { name: "Confirm", exact: true }).click();
    expect((await reversed).ok()).toBeTruthy();
    await expect(reversalDialog).toHaveCount(0);
    const after = await command<Schema["SalesReport"]>(
      page,
      `/admin/reporting/sales?sales_owner_id=${adminId}`,
    );
    expect(after.summary.net_sales_value).toBe(summaryBefore.summary.net_sales_value);
    expect(after.summary.net_base_pieces).toBe(summaryBefore.summary.net_base_pieces);
    await page.goto(`${ADMIN_URL}/?section=sales&salesOwner=${adminId}`);
    console.info("Group2: export reconciled report");
    const downloaded = page.waitForEvent("download");
    await page.getByRole("button", { name: "Export CSV", exact: true }).click();
    const file = await downloaded;
    expect(file.suggestedFilename()).toMatch(/\.csv$/);
    expect(await file.failure()).toBeNull();
    await page.screenshot({ path: test.info().outputPath("sales-report.png"), fullPage: true });
  } catch (error) {
    await test.info().attach("failure-before-cleanup", {
      body: await page.locator("body").ariaSnapshot(),
      contentType: "text/plain",
    });
    throw error;
  } finally {
    if (prior && adminId && assignedAccess) {
      const latest = await command<Schema["EffectiveAccessOut"]>(
        superPage,
        `/super-admin/users/${adminId}/access`,
      );
      await command(superPage, `/super-admin/users/${adminId}/access`, "PUT", {
        expected_version: latest.access_version,
        access_role_id: prior.access_role!.id,
        overrides: prior.overrides,
        reason: "Restore isolated browser fixture access after Group 2 acceptance",
      });
    }
    await buyerContext.close();
    await superContext.close();
  }
});
