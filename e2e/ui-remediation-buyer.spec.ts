import { expect, test, type Page } from "@playwright/test";
import { translations } from "../packages/shared/src/i18n/translations";
import { BUYER_URL, browserSignIn } from "./helpers";

const overviewUrl = `${BUYER_URL}/?view=buyer&keep=buyer-regression`;
const ordersUrl = `${overviewUrl}&buyerSection=orders`;

function order(id: string, status = "submitted", date = "2026-09-04") {
  return {
    id,
    date,
    amount: "123.45",
    status,
    items: 2,
    buyer: "E2E Buyer",
    invoice_available: false,
    invoice_generated_at: null,
  };
}

// Decimal strings and exclusive periodEnd match the business API. Deliberately
// unrelated to the recent-order amounts: the chart must use the server summary.
const spendingSummary = {
  periodStart: "2026-04-01",
  periodEnd: "2026-10-01",
  months: [
    { month: "2026-04-01", total: "1200.25" },
    { month: "2026-05-01", total: "0.00" },
    { month: "2026-06-01", total: "2300.50" },
    { month: "2026-07-01", total: "300.00" },
    { month: "2026-08-01", total: "0.00" },
    { month: "2026-09-01", total: "999.25" },
  ],
  total: "4800.00",
};

async function mockDashboard(page: Page, orders = [order("UI-LATEST")]) {
  await page.route(/\/api\/v1\/buyer\/dashboard(?:\?.*)?$/, (route) =>
    route.fulfill({
      json: {
        categories: [],
        categoryLocalized: {},
        retention: [],
        userRetention: [],
        orders,
        stats: null,
        unreadNotifications: 0,
        spendingSummary,
      },
    }),
  );
}

test.beforeEach(async ({ page }) => {
  // Use the isolated stack's seeded account and real session. Never mock auth.
  await browserSignIn(page, BUYER_URL, "buyer@e2e.example.com");
  await expect(page.getByRole("heading", { name: "All products" })).toBeVisible();
});

test("@regression invoice read failure shows a safe reference and retries the same download", async ({
  page,
}) => {
  await mockDashboard(page, [{ ...order("UI-INVOICE", "delivered"), invoice_available: true }]);
  let reads = 0;
  await page.route("**/api/v1/orders/UI-INVOICE/invoice", (route) => {
    expect(route.request().method()).toBe("GET");
    reads += 1;
    if (reads === 1) {
      return route.fulfill({
        status: 503,
        json: { detail: "Private storage URL", request_id: "invoice-test-503" },
      });
    }
    return route.fulfill({
      contentType: "application/pdf",
      headers: { "Content-Disposition": 'inline; filename="Invoice-UI-INVOICE.pdf"' },
      body: "%PDF-1.7\n",
    });
  });
  await page.goto(overviewUrl);
  await page.getByRole("button", { name: "Download Invoice (PDF) UI-INVOICE" }).click();
  const alert = page.getByRole("alert").filter({ hasText: "Reference: invoice-test-503" });
  await expect(alert).toContainText("The invoice could not be loaded");
  await expect(alert).not.toContainText("Private storage URL");
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Try again · Download Invoice (PDF) UI-INVOICE" }).click();
  expect((await download).suggestedFilename()).toBe("Invoice-UI-INVOICE.pdf");
  await expect(alert).toHaveCount(0);
  expect(reads).toBe(2);
});

test("@regression keyboard invoice preview reports popup blocking and leaves download available", async ({
  page,
}) => {
  await mockDashboard(page, [{ ...order("UI-INVOICE", "delivered"), invoice_available: true }]);
  await page.addInitScript(() => {
    window.open = () => null;
  });
  await page.route("**/api/v1/orders/UI-INVOICE/invoice", (route) =>
    route.fulfill({
      contentType: "application/pdf",
      headers: { "Content-Disposition": 'inline; filename="Invoice-UI-INVOICE.pdf"' },
      body: "%PDF-1.7\n",
    }),
  );
  await page.goto(overviewUrl);
  await page.getByRole("button", { name: "View invoice UI-INVOICE" }).press("Enter");
  await expect(page.getByRole("alert")).toContainText("Your browser blocked the invoice preview.");
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download Invoice (PDF) UI-INVOICE" }).click();
  expect((await download).suggestedFilename()).toBe("Invoice-UI-INVOICE.pdf");
});

test("@regression buyer latest order reflects every lifecycle state without an invented ETA", async ({
  page,
}) => {
  test.setTimeout(60_000);
  const latest = order("UI-LATEST");
  await mockDashboard(page, [latest, order("UI-OLDER", "delivered", "2026-08-01")]);
  for (const state of [
    "submitted",
    "approved",
    "processing",
    "dispatched",
    "delivered",
    "rejected",
    "cancelled",
  ]) {
    await test.step(state, async () => {
      latest.status = state;
      await page.goto(overviewUrl);
      const progress = page.locator("section").filter({
        has: page.getByRole("heading", { name: "Delivery progress", exact: true }),
      });
      await expect(progress.getByText(/#UI-LATEST/)).toBeVisible();
      await expect(progress.getByText(/UI-OLDER/)).toHaveCount(0);
      await expect(progress.getByRole("status")).toHaveText(
        state[0].toUpperCase() + state.slice(1),
      );
      await expect(progress.getByText(/Expected tomorrow/i)).toHaveCount(0);
      if (["submitted", "rejected", "cancelled"].includes(state)) {
        await expect(progress.getByText("Order confirmed", { exact: true })).toHaveCount(0);
      }
    });
  }
});

test("@regression buyer history pages and searches beyond the first 100 orders through the URL", async ({
  page,
}) => {
  const history = Array.from({ length: 125 }, (_, index) =>
    order(`UI-HISTORY-${String(index + 1).padStart(3, "0")}`, "delivered"),
  );
  const requests: { page: number; limit: number; search: string }[] = [];
  await mockDashboard(page, history.slice(0, 100));
  await page.route(/\/api\/v1\/orders(?:\?.*)?$/, async (route) => {
    if (route.request().method() !== "GET") return route.fallback();
    const url = new URL(route.request().url());
    const currentPage = Number(url.searchParams.get("page") ?? 1);
    const limit = Number(url.searchParams.get("limit") ?? 10);
    const search = url.searchParams.get("search") ?? "";
    requests.push({ page: currentPage, limit, search });
    const matches = history.filter((item) => item.id.toLowerCase().includes(search.toLowerCase()));
    await route.fulfill({
      json: {
        orders: matches.slice((currentPage - 1) * limit, currentPage * limit),
        page: currentPage,
        limit,
        totalCount: matches.length,
        nextPage: currentPage * limit < matches.length ? currentPage + 1 : null,
      },
    });
  });
  await page.goto(`${ordersUrl}&buyerOrderPage=12`);
  const pagination = page.getByRole("navigation", {
    name: translations.en.pagination,
    exact: true,
  });
  const table = page.getByRole("table", { name: "My orders", exact: true });
  await expect(table.locator("tbody tr")).toHaveCount(10);
  await expect(table.getByText("#UI-HISTORY-111", { exact: true })).toBeVisible();
  await pagination
    .getByRole("button", { name: translations.en.paginationNext, exact: true })
    .click();
  await expect.poll(() => new URL(page.url()).searchParams.get("buyerOrderPage")).toBe("13");
  await expect(table.getByText("#UI-HISTORY-125", { exact: true })).toBeVisible();
  await expect(table.locator("tbody tr")).toHaveCount(5);
  await expect(
    pagination.getByRole("button", { name: translations.en.paginationNext, exact: true }),
  ).toBeDisabled();
  await page.goBack();
  await expect(table.getByText("#UI-HISTORY-111", { exact: true })).toBeVisible();
  await page.goForward();
  await expect(table.getByText("#UI-HISTORY-125", { exact: true })).toBeVisible();
  await page.reload();
  await expect(table.getByText("#UI-HISTORY-125", { exact: true })).toBeVisible();

  const search = page.getByRole("textbox", { name: translations.en.searchOrders, exact: true });
  await search.fill("UI-HISTORY-125");
  await expect
    .poll(() => new URL(page.url()).searchParams.get("buyerOrderSearch"))
    .toBe("UI-HISTORY-125");
  await expect
    .poll(() => Number(new URL(page.url()).searchParams.get("buyerOrderPage") ?? 1))
    .toBe(1);
  await expect(table.locator("tbody tr")).toHaveCount(1);
  await expect(table.getByText("#UI-HISTORY-125", { exact: true })).toBeVisible();
  await expect
    .poll(() =>
      requests.some((request) => request.page === 1 && request.search === "UI-HISTORY-125"),
    )
    .toBe(true);
  await page.reload();
  await expect(search).toHaveValue("UI-HISTORY-125");
  await expect(table.getByText("#UI-HISTORY-125", { exact: true })).toBeVisible();
  await search.fill("NO-SUCH-ORDER");
  await expect(page.getByText(translations.en.buyerOrdersNoMatches, { exact: true })).toBeVisible();
  await expect(table.getByText(/UI-HISTORY-/)).toHaveCount(0);
  await search.fill("");
  await expect(table.locator("tbody tr")).toHaveCount(10);
  expect(new URL(page.url()).searchParams.get("keep")).toBe("buyer-regression");
  expect(requests.some((request) => request.page === 13)).toBe(true);
  expect(requests.every((request) => request.limit === 10)).toBe(true);
});

test("@regression buyer six-month spending uses the full server summary including zero months", async ({
  page,
}) => {
  await mockDashboard(page);
  await page.goto(overviewUrl);
  const table = page.getByRole("table", { name: "Monthly purchasing spend data" });
  await expect(table.locator("tbody tr")).toHaveCount(6);
  const money = (value: string) =>
    new Intl.NumberFormat("en-LK", {
      style: "currency",
      currency: "LKR",
      currencyDisplay: "code",
      minimumFractionDigits: 0,
      maximumFractionDigits: 2,
    })
      .format(Number(value))
      .replace("LKR", "Rs.");
  for (const [index, month] of spendingSummary.months.entries()) {
    const row = table.locator("tbody tr").nth(index);
    const label = new Intl.DateTimeFormat("en-LK", { month: "short", timeZone: "UTC" }).format(
      new Date(month.month),
    );
    await expect(row).toContainText(label);
    await expect(row.getByRole("cell")).toHaveText(money(month.total));
  }
  await expect(page.getByRole("img", { name: /purchasing spend/i })).toHaveAttribute(
    "aria-label",
    new RegExp("4[,.]800"),
  );
  const spending = page.locator("section").filter({ has: table });
  await expect(spending.getByText(money(spendingSummary.total), { exact: true })).toBeVisible();
});

for (const language of ["en", "ta", "si"] as const) {
  test(`@regression buyer ${language} checkout toast clears mobile navigation at 320px`, async ({
    page,
  }, testInfo) => {
    const copy = translations[language];
    let draft = { items: [] as Array<{ productId: number; quantity: number }>, version: 0 };
    await page.route(/\/api\/v1\/buyer\/draft-cart$/, async (route) => {
      if (route.request().method() === "PUT") {
        const body = route.request().postDataJSON() as typeof draft & { expectedVersion: number };
        draft = { items: body.items, version: body.expectedVersion + 1 };
      }
      await route.fulfill({ json: draft });
    });
    // Suppress persistence of the seeded account's language preference, while
    // returning its actual profile shape to the caller.
    await page.route(/\/api\/v1\/users\/me\/profile$/, async (route) => {
      if (route.request().method() !== "PATCH") return route.fallback();
      const response = await page.request.get(
        `${new URL(route.request().url()).origin}/api/v1/users/me`,
        {
          headers: { authorization: route.request().headers().authorization ?? "" },
        },
      );
      expect(response.ok()).toBe(true);
      await route.fulfill({ json: { ...(await response.json()), language_preference: language } });
    });
    await page.route(/\/api\/v1\/orders(?:\?.*)?$/, async (route) => {
      if (route.request().method() !== "POST") return route.fallback();
      const body = route.request().postDataJSON() as {
        items: { product_id: number; quantity: number }[];
      };
      expect(body.items.length).toBeGreaterThan(0);
      expect(body.items.every((item) => item.quantity > 0)).toBe(true);
      await route.fulfill({
        json: {
          ok: true,
          order_number: "UI-TOAST-001",
          total: "1200.00",
          items: body.items.reduce((sum, item) => sum + item.quantity, 0),
          priceWarnings: [],
        },
      });
    });
    await page.getByRole("combobox", { name: /^Language:/ }).selectOption(language);
    await expect(page.locator("html")).toHaveAttribute("lang", `${language}-LK`);
    await page.getByRole("button", { name: copy.addToCart, exact: true }).first().click();
    // Prepare the cart before resizing; this regression measures checkout
    // feedback against the narrow-screen navigation, not catalog scrolling.
    await page.setViewportSize({ width: 320, height: 740 });
    const navigation = page
      .getByRole("navigation", { name: copy.portalNavigation, exact: true })
      .filter({ visible: true });
    await navigation.getByRole("button", { name: new RegExp(copy.cart) }).click();
    await page
      .getByRole("dialog", { name: copy.shoppingCart, exact: true })
      .getByRole("button", { name: copy.submitOrder, exact: true })
      .click();
    await page
      .getByRole("dialog", { name: copy.reviewOrder, exact: true })
      .getByRole("button", { name: copy.confirmSubmitOrder, exact: true })
      .click();
    const toast = page.getByRole("status").filter({ hasText: "UI-TOAST-001" });
    await expect(toast).toBeVisible();
    await expect(toast).toHaveText(copy.orderSubmitted.replace("{id}", "UI-TOAST-001"));
    const receipt = page.getByRole("dialog", { name: copy.shoppingCart, exact: true });
    await receipt.getByRole("button", { name: copy.browseCatalog, exact: true }).click();
    await expect
      .poll(async () => {
        const toastBox = await toast.boundingBox();
        const navBox = await navigation.boundingBox();
        return toastBox && navBox ? navBox.y - (toastBox.y + toastBox.height) : -1;
      })
      .toBeGreaterThanOrEqual(0);
    const box = await toast.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(320);
    await page.screenshot({ path: testInfo.outputPath(`buyer-toast-${language}.png`) });
    await navigation.getByRole("link", { name: copy.myOrders, exact: true }).click();
    await expect(page.getByRole("heading", { name: copy.myOrders, exact: true })).toBeVisible();
  });
}

test("@regression buyer desktop section links preserve native modified-click and history navigation", async ({
  page,
  context,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await mockDashboard(page);
  await page.goto(overviewUrl);
  const navigation = page.locator("aside").getByRole("navigation", { name: "Portal navigation" });
  const orders = navigation.getByRole("link", { name: "My orders", exact: true });
  await expect(orders).toHaveAttribute("href", /buyerSection=orders/);
  const sourceUrl = page.url();
  const newTab = context.waitForEvent("page");
  // Middle-click is the cross-platform modified-click equivalent in browser automation.
  await orders.click({ button: "middle" });
  const opened = await newTab;
  await opened.waitForURL(/buyerSection=orders/);
  expect(page.url()).toBe(sourceUrl);
  expect(new URL(opened.url()).searchParams.get("keep")).toBe("buyer-regression");
  await opened.close();
  await orders.click();
  await expect(page.getByRole("heading", { name: "My orders", exact: true })).toBeVisible();
  await expect(orders).toHaveAttribute("aria-current", "page");
  await page.goBack();
  await expect(navigation.getByRole("link", { name: "Overview", exact: true })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await page.goForward();
  await expect(orders).toHaveAttribute("aria-current", "page");
});

test("@regression buyer secondary destinations use native links and preserve query state", async ({
  page,
  context,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await mockDashboard(page);
  let releasePreferences!: () => void;
  const preferencesReady = new Promise<void>((resolve) => {
    releasePreferences = resolve;
  });
  await page.route("**/api/v1/buyer/notification-preferences", async (route) => {
    await preferencesReady;
    await route.fulfill({
      json: {
        promotionalInApp: true,
        promotionalEmail: false,
        promotionalSms: false,
        stockAlertInApp: true,
        stockAlertEmail: false,
        stockAlertSms: false,
      },
    });
  });
  await page.goto(`${overviewUrl}&q=tea&category=Tea`);
  await page.getByText("Notification preferences", { exact: true }).click();

  const viewAllOrders = page
    .getByLabel("Order actions")
    .getByRole("link", { name: "View all orders", exact: true });
  await expect(viewAllOrders).toBeVisible();
  await page.evaluate(async () => {
    await document.fonts.ready;
  });
  const initialTop = await viewAllOrders.evaluate(
    (element) => element.getBoundingClientRect().top + window.scrollY,
  );
  releasePreferences();
  await expect(page.getByRole("button", { name: "Save preferences", exact: true })).toBeEnabled();
  await expect
    .poll(() =>
      viewAllOrders.evaluate((element) => element.getBoundingClientRect().top + window.scrollY),
    )
    .toBe(initialTop);
  const ordersSearch = new URL((await viewAllOrders.getAttribute("href"))!, page.url())
    .searchParams;
  expect(ordersSearch.get("view")).toBe("buyer");
  expect(ordersSearch.get("buyerSection")).toBe("orders");
  expect(ordersSearch.get("keep")).toBe("buyer-regression");
  expect(ordersSearch.get("q")).toBe("tea");
  expect(ordersSearch.get("category")).toBe("Tea");

  const createOrder = page.getByRole("link", { name: "Create new order", exact: true });
  const catalogSearch = new URL((await createOrder.getAttribute("href"))!, page.url()).searchParams;
  expect(catalogSearch.get("view")).toBeNull();
  expect(catalogSearch.get("buyerSection")).toBeNull();
  expect(catalogSearch.get("buyerOrder")).toBeNull();
  expect(catalogSearch.get("keep")).toBe("buyer-regression");
  expect(catalogSearch.get("q")).toBe("tea");
  expect(catalogSearch.get("category")).toBe("Tea");

  const sourceUrl = page.url();
  const newTab = context.waitForEvent("page");
  await viewAllOrders.click({ button: "middle" });
  const opened = await newTab;
  await opened.waitForURL(/buyerSection=orders/);
  expect(page.url()).toBe(sourceUrl);
  await opened.close();

  await viewAllOrders.click();
  await expect(page.getByRole("heading", { name: "My orders", exact: true })).toBeVisible();
  await page.goBack();
  await expect(
    page.getByLabel("Order actions").getByRole("link", { name: "View all orders", exact: true }),
  ).toBeVisible();
  await page.goForward();
  await expect(page.getByRole("heading", { name: "My orders", exact: true })).toBeVisible();
});

test("@regression buyer catalog destination links support keyboard activation on narrow screens", async ({
  page,
}) => {
  await page.route(/\/api\/v1\/buyer\/saved-products$/, (route) =>
    route.fulfill({ json: { productIds: [] } }),
  );
  await page.setViewportSize({ width: 390, height: 844 });
  await mockDashboard(page);
  await page.goto(overviewUrl);

  const createOrder = page.getByRole("link", { name: "Create new order", exact: true });
  await createOrder.focus();
  await page.keyboard.press("Enter");
  await expect.poll(() => new URL(page.url()).searchParams.get("view")).toBeNull();
  expect(new URL(page.url()).searchParams.get("keep")).toBe("buyer-regression");

  for (const section of ["saved"]) {
    await page.goto(`${overviewUrl}&buyerSection=${section}&buyerOrder=AT-1`);
    const browseCatalog = page.getByRole("link", { name: "Browse catalog", exact: true });
    await expect(browseCatalog).toBeVisible();
    await expect
      .poll(async () => (await browseCatalog.boundingBox())?.height ?? 0)
      .toBeGreaterThanOrEqual(44);
    const catalogSearch = new URL((await browseCatalog.getAttribute("href"))!, page.url())
      .searchParams;
    expect(catalogSearch.get("view")).toBeNull();
    expect(catalogSearch.get("buyerSection")).toBeNull();
    expect(catalogSearch.get("buyerOrder")).toBeNull();
    expect(catalogSearch.get("keep")).toBe("buyer-regression");
    await browseCatalog.focus();
    await expect(browseCatalog).toBeFocused();
    await page.keyboard.press("Enter");
    await expect.poll(() => new URL(page.url()).searchParams.get("view")).toBeNull();
    const destinationSearch = new URL(page.url()).searchParams;
    expect(destinationSearch.get("buyerSection")).toBeNull();
    expect(destinationSearch.get("buyerOrder")).toBeNull();
    expect(destinationSearch.get("keep")).toBe("buyer-regression");
  }
});
