import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { expect, test, type Page, type Route } from "@playwright/test";
import { ADMIN_URL, API_URL, AUTH_URL, MAILPIT_URL, browserAdminSignIn } from "./helpers";

function provisionTaskManager() {
  const connection = process.env.TEST_DATABASE_PSQL_URL;
  if (!connection) throw new Error("An isolated test database is required for task browser tests");
  const parsed = new URL(connection);
  if (
    !["test-db", "127.0.0.1", "localhost"].includes(parsed.hostname) ||
    parsed.pathname !== "/alphatrade_test"
  ) {
    throw new Error("Task browser fixtures require the isolated AlphaTrade test database");
  }
  const identity = randomUUID();
  const key = `task_${identity.replaceAll("-", "")}`;
  const email = `${key}@e2e.example.com`;
  const productName = `E2E Task Context Product ${key.slice(-8)}`;
  const account = randomUUID();
  const sql = `BEGIN;
    INSERT INTO access_roles(key,name,normalized_name,base_role) VALUES ('${key}','${key}','${key}','admin');
    INSERT INTO access_role_permissions(access_role_id,permission_code)
      SELECT id,permission FROM access_roles CROSS JOIN (VALUES ('tasks.read'),('tasks.update'),('tasks.manage'),('reports.read'),('inventory.read'),('catalog.read')) permissions(permission) WHERE key='${key}';
    INSERT INTO auth_users(id,name,email,email_verified,created_at,updated_at) VALUES ('${identity}','E2E Task Manager','${email}',true,NOW(),NOW());
    INSERT INTO auth_accounts(id,user_id,account_id,provider_id,issuer,password,created_at,updated_at)
      SELECT '${account}','${identity}','${identity}','credential','local:credential',password,NOW(),NOW()
      FROM auth_accounts WHERE user_id='10000000-0000-4000-8000-000000000005' AND provider_id='credential' LIMIT 1;
    INSERT INTO portal_users(auth_user_id,business_name,contact_name,email,role,status,access_role_id)
      SELECT '${identity}','Task test','E2E Task Manager','${email}','admin','active',id FROM access_roles WHERE key='${key}';
    INSERT INTO products(sku,name,category,description,pack,price,stock,reserved_stock,order_increment,minimum_order,active)
      SELECT '${key}','${productName}',name,'Synthetic context product','each',1,0,0,1,1,true FROM product_categories ORDER BY id LIMIT 1;
    UPDATE products SET created_at=NOW()-INTERVAL '10 years' WHERE sku='${key}';
    COMMIT;`;
  execFileSync("psql", ["-X", "-v", "ON_ERROR_STOP=1", "-q", "-d", "alphatrade_test", "-c", sql], {
    env: {
      ...process.env,
      PGHOST: parsed.hostname,
      PGPORT: parsed.port || "5432",
      PGUSER: decodeURIComponent(parsed.username),
      PGPASSWORD: decodeURIComponent(parsed.password),
    },
    stdio: "pipe",
  });
  return { email, productName };
}

async function taskCommand<T>(
  page: Page,
  path: string,
  method = "GET",
  body?: unknown,
): Promise<T> {
  const result = await page.evaluate(
    async ({ path, method, body }) => {
      const tokenResponse = await fetch("/api/auth/token", { signal: AbortSignal.timeout(10000) });
      const { token } = await tokenResponse.json();
      const response = await fetch(`/api/v1${path}`, {
        method,
        signal: AbortSignal.timeout(10000),
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      return { status: response.status, body: await response.json() };
    },
    { path, method, body },
  );
  expect(result.status).toBeGreaterThanOrEqual(200);
  expect(result.status).toBeLessThan(300);
  return result.body as T;
}

test("@regression task_delegation_replays_and_preserves_conflicting_draft", async ({ page }) => {
  test.setTimeout(180_000);
  for (const url of [ADMIN_URL, API_URL, AUTH_URL, MAILPIT_URL]) {
    expect(["localhost", "127.0.0.1", "test-app", "test-auth", "test-mailpit"]).toContain(
      new URL(url).hostname,
    );
  }
  const { email, productName } = provisionTaskManager();
  await page.setViewportSize({ width: 360, height: 800 });
  await browserAdminSignIn(page, email);
  await page.goto(`${ADMIN_URL}/?section=tasks`);
  await page.getByRole("button", { name: "Create task" }).click();
  await expect(page.getByRole("heading", { name: "Create task" })).toBeFocused();
  const title = `Synthetic task ${Date.now()}`;
  await page.getByLabel("Title", { exact: true }).fill(title);
  await page.getByLabel("Description", { exact: true }).fill("Synthetic test description");
  await page.getByLabel("Assigned to").selectOption({ label: "E2E Task Manager" });
  await page
    .getByLabel("Due date and time (Asia/Colombo)", { exact: true })
    .fill("2000-01-01T00:00");
  await page.getByLabel("Reason for this change").fill("Delegating synthetic task");
  let originalBody: Record<string, unknown> | undefined;
  let receipt: { id: string; operation_id: string } | undefined;
  const createTaskUrl = /\/api\/v1\/admin\/tasks$/;
  const dropCreateResponse: (route: Route) => Promise<void> = async (route) => {
    if (route.request().method() !== "POST") {
      await route.continue();
      return;
    }
    originalBody = route.request().postDataJSON();
    const response = await route.fetch();
    expect(response.status()).toBe(200);
    receipt = await response.json();
    await route.abort("failed");
    await page.unroute(createTaskUrl, dropCreateResponse);
  };
  await page.route(createTaskUrl, dropCreateResponse);
  await page.getByRole("button", { name: "Create task" }).click();
  await expect(page.getByText(/result is not confirmed/i)).toBeVisible();
  let replayBody: Record<string, unknown> | undefined;
  const captureReplay: (route: Route) => Promise<void> = async (route) => {
    if (route.request().method() !== "POST") {
      await route.continue();
      return;
    }
    replayBody = route.request().postDataJSON();
    await route.continue();
    await page.unroute(createTaskUrl, captureReplay);
  };
  await page.route(createTaskUrl, captureReplay);
  const replayRequest = page.waitForRequest(
    (request) => request.method() === "POST" && createTaskUrl.test(request.url()),
  );
  await page.getByRole("button", { name: "Retry the same request" }).click();
  expect((await replayRequest).postDataJSON()).toEqual(originalBody);
  await expect(page.getByText("Task saved.")).toBeVisible();
  expect(replayBody).toEqual(originalBody);
  expect(receipt?.operation_id).toBe(originalBody?.operation_id);
  await expect(page.getByRole("heading", { name: title })).toBeVisible();
  const loaded = await taskCommand<{ title: string; version: number }>(
    page,
    `/admin/tasks/${receipt!.id}`,
  );
  expect(loaded.title).toBe(title);
  expect(loaded.version).toBe(1);
  const comment = `Browser review note ${Date.now()}`;
  await page.getByLabel("Add a comment", { exact: true }).fill(comment);
  const postedComment = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      response.url().endsWith(`/admin/tasks/${receipt!.id}/comments`),
  );
  await page.getByRole("button", { name: "Post comment", exact: true }).click();
  expect((await postedComment).status()).toBe(200);
  await expect(page.getByText(comment, { exact: true })).toBeVisible();
  await expect(page.getByLabel("Add a comment", { exact: true })).toBeFocused();
  await page.getByRole("button", { name: "Edit task" }).click();
  await page.getByLabel("Title", { exact: true }).fill("Keep this draft");
  await page.getByLabel("Reason for this change").fill("Editing synthetic task");
  const changedTitle = `Changed elsewhere ${Date.now()}`;
  await taskCommand(page, `/admin/tasks/${receipt!.id}`, "PATCH", {
    expected_version: 1,
    title: changedTitle,
    reason: "Concurrent synthetic edit",
  });
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText(/Your draft is preserved/)).toBeVisible();
  await expect(page.getByLabel("Title", { exact: true })).toHaveValue("Keep this draft");
  await page.getByRole("button", { name: "Reload task and discard draft" }).click();
  await expect(page.getByLabel("Title", { exact: true })).toHaveValue(changedTitle);
  await page.getByRole("button", { name: "Discard draft" }).click();
  await page.getByRole("button", { name: "Mark completed" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Confirm status change" }).click();
  await expect(page.getByText("Task status updated.")).toBeVisible();
  await page.getByRole("button", { name: "Reopen task" }).click();
  await page
    .getByLabel("Reason (required for blocking or reopening)")
    .fill("Reviewing the task again");
  await page.getByRole("dialog").getByRole("button", { name: "Confirm status change" }).click();
  await expect(page.getByText("Completed → Pending")).toBeVisible();
  await expect(page.getByText("Pending → Completed")).toBeVisible();
  await page.getByRole("button", { name: "Edit related records" }).click();
  const product = page.getByRole("combobox", { name: "Product", exact: true });
  const productControls = product.locator("..").locator("..");
  for (let pageNumber = 1; pageNumber <= 100; pageNumber++) {
    await expect(product).toBeEnabled();
    if (await product.locator("option", { hasText: productName }).count()) break;
    const next = productControls.getByRole("button", { name: "Next page" });
    await expect(next, `Product ${productName} missing from bounded picker`).toBeEnabled();
    const previousOptions = await product.locator("option").allTextContents();
    await next.click();
    await expect
      .poll(() => product.locator("option").allTextContents())
      .not.toEqual(previousOptions);
  }
  await expect(product.locator("option", { hasText: productName })).toHaveCount(1);
  await product.selectOption({ label: productName });
  await page.getByLabel("Reason for changing links").fill("Link synthetic context product");
  await page.getByRole("button", { name: "Save related records" }).click();
  const productLink = page.getByRole("link", { name: productName });
  await expect(productLink).toBeVisible();
  const context = await taskCommand<{ context: { product: { name: string } } }>(
    page,
    `/admin/tasks/${receipt!.id}`,
  );
  expect(context.context.product.name).toBe(productName);
  await productLink.click();
  await expect(page).toHaveURL(/section=catalog/);
  await page.goBack();
  await expect(page).toHaveURL(/section=tasks/);
  await expect(page.getByRole("heading", { name: "Changed elsewhere" })).toBeVisible();
  await page.getByRole("link", { name: "Back to tasks", exact: true }).click();
  const overdueFilter = page.getByRole("button", { name: "Show overdue tasks", exact: true });
  await overdueFilter.click();
  await expect(page).toHaveURL(/taskOverdue=true/);
  await expect(page.getByRole("heading", { name: "Overdue tasks", exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: changedTitle })).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
    ),
  ).toBe(true);
});
