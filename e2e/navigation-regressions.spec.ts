import { expect, test, type Page } from "@playwright/test";
import {
  ADMIN_URL,
  BUYER_URL,
  SUPER_ADMIN_URL,
  browserAdminSignIn,
  browserSuperAdminSignIn,
  browserSignIn,
} from "./helpers";

const BUYER_EMAIL = "buyer@e2e.example.com";
const ADMIN_EMAIL = "admin@e2e.example.com";
const SUPER_ADMIN_EMAIL = "superadmin@e2e.example.com";
const TEST_PRODUCT_NAME = "E2E Ceylon Tea";
const TEST_ORDER_NUMBER = "E2E-RESTORE-001";

type NavigationNotification = {
  id: number;
  title: string;
  entityType: string | null;
  entityId: string | null;
  read?: boolean;
};

type NotificationMockOptions = { failReadReceipts?: number };

async function mockNotifications(
  page: Page,
  notifications: NavigationNotification[],
  options: NotificationMockOptions = {},
): Promise<void> {
  let failedReceiptsRemaining = options.failReadReceipts ?? 0;
  await page.route(/\/api\/v1\/notifications(?:\/.*)?(?:\?.*)?$/, async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith("/stream")) {
      await route.fulfill({ status: 401, contentType: "text/plain", body: "unauthorized" });
      return;
    }
    if (route.request().method() === "PATCH") {
      if (failedReceiptsRemaining > 0) {
        failedReceiptsRemaining -= 1;
        await route.fulfill({ status: 503, json: { detail: "temporarily unavailable" } });
        return;
      }
      const batch = url.pathname.endsWith("/notifications/read");
      const body = batch ? (route.request().postDataJSON() as { ids?: unknown }) : null;
      const singleMatch = url.pathname.match(/\/notifications\/(\d+)\/read$/);
      const requested = batch
        ? Array.isArray(body?.ids)
          ? [
              ...new Set(
                body.ids.filter(
                  (id): id is number =>
                    typeof id === "number" && Number.isSafeInteger(id) && id > 0,
                ),
              ),
            ]
          : []
        : singleMatch
          ? [Number(singleMatch[1])]
          : [];
      const acknowledged = requested.filter((id) => notifications.some((item) => item.id === id));
      const acknowledgedIds = new Set(acknowledged);
      for (const notification of notifications) {
        if (acknowledgedIds.has(notification.id)) notification.read = true;
      }
      await route.fulfill({
        json: {
          acknowledged,
          unavailable: requested.filter((id) => !acknowledgedIds.has(id)),
          unreadCount: notifications.filter((item) => !item.read).length,
        },
      });
      return;
    }
    const visibleNotifications =
      url.searchParams.get("unreadOnly") === "true"
        ? notifications.filter((notification) => !notification.read)
        : notifications;
    const items = visibleNotifications.map((notification) => ({
      id: notification.id,
      type: "navigation_regression",
      title: notification.title,
      body: "Navigation regression fixture",
      entity_type: notification.entityType,
      entity_id: notification.entityId,
      read: notification.read === true,
      readAt: notification.read ? "2026-08-31T00:00:00Z" : null,
      created_at: "2026-08-31T00:00:00Z",
    }));
    await route.fulfill({
      json: {
        notifications: items,
        unreadCount: notifications.filter((notification) => !notification.read).length,
        totalCount: items.length,
        nextPage: null,
      },
    });
  });
}

async function mockNotification(page: Page, notification: NavigationNotification): Promise<void> {
  await mockNotifications(page, [notification]);
}

function notificationTargetLink(page: Page, title: string, name = "Open target") {
  const notification = page
    .locator("[data-notification-id]")
    .filter({ has: page.getByRole("heading", { name: title, exact: true }) });
  return notification.getByRole("link", { name, exact: true });
}

test("@navigation @regression [NAV-BUYER-001 NAV-BUYER-002 NAV-BUYER-003] product deep links stay synchronized through Back, Forward, and close", async ({
  page,
}) => {
  await browserSignIn(page, BUYER_URL, BUYER_EMAIL);
  await expect(page.getByRole("heading", { name: "All products" })).toBeVisible();
  await page.goto(`${BUYER_URL}/?q=tea&category=GENERAL%20HOUSEHOLDS&keep=1`);

  const productButton = page.getByRole("button", {
    name: `View details: ${TEST_PRODUCT_NAME}`,
  });
  await expect(productButton).toBeVisible();
  await productButton.click();

  const productDialog = page.getByRole("dialog", { name: TEST_PRODUCT_NAME });
  await expect(productDialog).toBeVisible();
  const productUrl = new URL(page.url());
  expect(productUrl.searchParams.get("product")).toBeTruthy();
  expect(productUrl.searchParams.get("keep")).toBe("1");

  await page.goBack();
  await expect(page.getByRole("dialog", { name: TEST_PRODUCT_NAME })).toHaveCount(0);
  await expect(page).toHaveURL(/q=tea/);

  await page.goForward();
  await expect(page.getByRole("dialog", { name: TEST_PRODUCT_NAME })).toBeVisible();
  await page
    .getByRole("dialog", { name: TEST_PRODUCT_NAME })
    .getByRole("button", { name: "Close" })
    .click();
  await expect(page.getByRole("dialog", { name: TEST_PRODUCT_NAME })).toHaveCount(0);
  const closedUrl = new URL(page.url());
  expect(closedUrl.searchParams.get("product")).toBeNull();
  expect(closedUrl.searchParams.get("q")).toBe("tea");
  expect(closedUrl.searchParams.get("category")).toBe("GENERAL HOUSEHOLDS");
});

test("@navigation @regression [NAV-BUYER-005] catalog search remains visible after My Orders", async ({
  page,
}) => {
  await browserSignIn(page, BUYER_URL, BUYER_EMAIL);
  await page.getByRole("link", { name: "My orders", exact: true }).click();
  await expect(page.getByRole("heading", { name: "My orders" })).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Search orders" })).toBeVisible();

  await page.getByRole("link", { name: "Catalog", exact: true }).click();
  const search = page.getByRole("searchbox", { name: /Search products/ });
  await expect(search).toBeVisible();
  await search.fill("tea");
  await expect(search).toHaveValue("tea");
  await expect.poll(() => new URL(page.url()).searchParams.get("q")).toBe("tea");
  expect(new URL(page.url()).searchParams.get("view")).toBeNull();
  await expect(page.getByRole("heading", { name: "All products" })).toBeVisible();
});

test("@navigation @regression [NAV-BUYER-006 NAV-BUYER-007] catalog deep-link filters rehydrate and follow browser history", async ({
  page,
}) => {
  await browserSignIn(page, BUYER_URL, BUYER_EMAIL);
  await expect(page.getByRole("heading", { name: "All products" })).toBeVisible();
  const withStockFilter = `${BUYER_URL}/?q=tea&category=GENERAL%20HOUSEHOLDS&stock=1&offers=1&keep=1`;
  const withoutStockFilter = `${BUYER_URL}/?q=tea&category=GENERAL%20HOUSEHOLDS&offers=1&keep=1`;
  await page.goto(withStockFilter);

  await expect(page.getByRole("searchbox", { name: /Search products/ })).toHaveValue("tea");
  await expect(page.getByRole("checkbox", { name: /In stock/i })).toBeChecked();
  await expect(page.getByRole("checkbox", { name: /Special offers/i })).toBeChecked();
  expect(new URL(page.url()).searchParams.get("keep")).toBe("1");

  await page.getByRole("button", { name: /Remove filter: GENERAL HOUSEHOLDS/i }).click();
  await expect.poll(() => new URL(page.url()).searchParams.get("category")).toBeNull();
  await expect(page.getByRole("searchbox", { name: /Search products/ })).toHaveValue("tea");
  expect(new URL(page.url()).searchParams.get("offers")).toBe("1");
  await page.goto(withoutStockFilter);
  await expect(page.getByRole("checkbox", { name: /In stock/i })).not.toBeChecked();
  await expect(page.getByRole("checkbox", { name: /Special offers/i })).toBeChecked();
  await expect.poll(() => new URL(page.url()).searchParams.get("stock")).toBeNull();
  await page.goBack();
  await expect(page.getByRole("checkbox", { name: /In stock/i })).toBeChecked();
  await page.goForward();
  await expect(page.getByRole("checkbox", { name: /In stock/i })).not.toBeChecked();
  expect(new URL(page.url()).searchParams.get("keep")).toBe("1");
});

test("@navigation @regression [NAV-BUYER-004] buyer deep-linked order routes preserve tracking state", async ({
  page,
}) => {
  await browserSignIn(page, BUYER_URL, BUYER_EMAIL);
  await expect(page.getByRole("heading", { name: "All products" })).toBeVisible();
  await page.goto(
    `${BUYER_URL}/?view=buyer&buyerSection=orders&buyerOrder=${TEST_ORDER_NUMBER}&keep=1`,
  );

  const trackingDialog = page.getByRole("dialog", { name: new RegExp(TEST_ORDER_NUMBER) });
  await expect(trackingDialog).toBeVisible();
  expect(new URL(page.url()).searchParams.get("buyerOrder")).toBe(TEST_ORDER_NUMBER);
  await page.goBack();
  await expect(page.getByRole("dialog", { name: new RegExp(TEST_ORDER_NUMBER) })).toHaveCount(0);
  await page.goForward();
  await expect(trackingDialog).toBeVisible();
  await trackingDialog.getByRole("button", { name: "Close", exact: true }).click();
  await expect(page.getByRole("dialog", { name: new RegExp(TEST_ORDER_NUMBER) })).toHaveCount(0);
  const closedUrl = new URL(page.url());
  expect(closedUrl.searchParams.get("buyerOrder")).toBeNull();
  expect(closedUrl.searchParams.get("keep")).toBe("1");
});

test("@navigation @regression [NAV-BUYER-012] buyer order notifications open the real tracking destination", async ({
  page,
}) => {
  await mockNotification(page, {
    id: 9900,
    title: "Navigation order update",
    entityType: "order",
    entityId: TEST_ORDER_NUMBER,
  });
  await browserSignIn(page, BUYER_URL, BUYER_EMAIL);
  await expect(page.getByRole("heading", { name: "All products" })).toBeVisible();

  await page.getByRole("button", { name: "Notifications" }).click();
  await page.getByRole("tab", { name: "All" }).click();
  await notificationTargetLink(page, "Navigation order update").click();

  await expect
    .poll(() => new URL(page.url()).searchParams.get("buyerOrder"))
    .toBe(TEST_ORDER_NUMBER);
  const notificationTrackingDialog = page.getByRole("dialog", {
    name: new RegExp(TEST_ORDER_NUMBER),
  });
  await expect(notificationTrackingDialog).toBeVisible();
  expect(new URL(page.url()).searchParams.get("view")).toBe("buyer");
  expect(new URL(page.url()).searchParams.get("buyerSection")).toBe("orders");
  await notificationTrackingDialog.getByRole("button", { name: "Close", exact: true }).click();
  await page.getByRole("button", { name: /notifications/i }).click();
  await expect(page.getByText("Notifications (0)")).toBeVisible();
  await page.getByRole("tab", { name: /unread/i }).click();
  await expect(page.getByText("No unread notifications")).toBeVisible();
});

test("@navigation @regression deliberate viewing persists the receipt for an informational notification", async ({
  page,
}) => {
  await mockNotification(page, {
    id: 9910,
    title: "Navigation information update",
    entityType: null,
    entityId: null,
  });
  await browserSignIn(page, BUYER_URL, BUYER_EMAIL);
  await expect(page.getByRole("heading", { name: "All products" })).toBeVisible();
  const originalUrl = page.url();

  await page.getByRole("button", { name: "Notifications" }).click();
  await expect(page.getByText("Notifications (1)")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Navigation information update" })).toBeVisible();
  await page
    .getByRole("button", { name: "View notification: Navigation information update" })
    .click();
  await expect(page.getByText("Notifications (0)")).toBeVisible();
  await expect(page).toHaveURL(originalUrl);
  await page.getByRole("tab", { name: /unread/i }).click();
  await expect(page.getByText("No unread notifications")).toBeVisible();
});

test("@navigation @regression failed navigation receipts remain retryable after the panel remounts", async ({
  page,
}) => {
  await mockNotifications(
    page,
    [
      {
        id: 9911,
        title: "Navigation order receipt retry",
        entityType: "order",
        entityId: TEST_ORDER_NUMBER,
      },
    ],
    { failReadReceipts: 1 },
  );
  await browserSignIn(page, BUYER_URL, BUYER_EMAIL);
  await expect(page.getByRole("heading", { name: "All products" })).toBeVisible();

  await page.getByRole("button", { name: "Notifications" }).click();
  await notificationTargetLink(page, "Navigation order receipt retry").click();
  await expect(page.getByRole("region", { name: "Notifications" })).toHaveCount(0);
  const retryTrackingDialog = page.getByRole("dialog", { name: new RegExp(TEST_ORDER_NUMBER) });
  await expect(retryTrackingDialog).toBeVisible();
  await retryTrackingDialog.getByRole("button", { name: "Close", exact: true }).click();
  await page.getByRole("button", { name: /notifications/i }).click();
  await expect(
    page.getByRole("button", { name: "Could not save read status. Retry." }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Could not save read status. Retry." }).click();
  await expect(page.getByText("Notifications (0)")).toBeVisible();
  await page.getByRole("tab", { name: "Unread" }).click();
  await expect(page.getByText("No unread notifications")).toBeVisible();
});

test("@navigation @regression [NAV-BUYER-004] buyer Tracking action uses the seeded order and follows history", async ({
  page,
}) => {
  await browserSignIn(page, BUYER_URL, BUYER_EMAIL);
  await expect(page.getByRole("heading", { name: "All products" })).toBeVisible();
  await page.goto(`${BUYER_URL}/?view=buyer&keep=1`);
  const trackingButton = page.getByRole("button", {
    name: new RegExp(`Tracking.*${TEST_ORDER_NUMBER}`),
  });
  await expect(trackingButton).toBeVisible();

  const orderRow = page.getByRole("row").filter({ hasText: TEST_ORDER_NUMBER });
  await expect(orderRow).toBeVisible();
  await orderRow.getByRole("button", { name: /Tracking/ }).click();

  const trackingDialog = page.getByRole("dialog", { name: new RegExp(TEST_ORDER_NUMBER) });
  await expect(trackingDialog).toBeVisible();
  expect(new URL(page.url()).searchParams.get("buyerOrder")).toBe(TEST_ORDER_NUMBER);

  await page.goBack();
  await expect(trackingDialog).toHaveCount(0);
  expect(new URL(page.url()).searchParams.get("buyerOrder")).toBeNull();

  await page.goForward();
  await expect(trackingDialog).toBeVisible();
  await trackingDialog.getByRole("button", { name: "Close", exact: true }).click();
  await expect(trackingDialog).toHaveCount(0);
  expect(new URL(page.url()).searchParams.get("buyerOrder")).toBeNull();
});

test("@navigation @regression [NAV-ADMIN-002 NAV-ADMIN-004 NAV-ADMIN-005] Admin product and review deep links clear stale route context", async ({
  page,
}) => {
  await browserAdminSignIn(page, ADMIN_EMAIL);
  await expect(page.getByRole("heading", { name: "Platform overview" })).toBeVisible();

  await page.goto(`${ADMIN_URL}/?section=catalog&catalogSearch=E2E-TEA&keep=1`);
  const productLink = page.getByRole("link", {
    name: `Open product details: ${TEST_PRODUCT_NAME}`,
  });
  await expect(productLink).toBeVisible();
  await productLink.click();
  const productDialog = page.getByRole("dialog", { name: TEST_PRODUCT_NAME });
  await expect(productDialog).toBeVisible();
  const productId = new URL(page.url()).searchParams.get("productId");
  expect(productId).toBeTruthy();
  await productDialog.getByRole("button", { name: "Edit product" }).first().click();
  await expect.poll(() => new URL(page.url()).searchParams.get("productId")).toBeNull();
  expect(new URL(page.url()).searchParams.get("keep")).toBe("1");

  await page.goto(
    `${ADMIN_URL}/?section=catalog&productId=${productId}&reviewImageId=999999&reviewIntent=approve&keep=1`,
  );
  await expect(page.getByRole("dialog").filter({ has: page.locator("form") })).toBeVisible();
  await expect.poll(() => new URL(page.url()).searchParams.get("productId")).toBeNull();
  const clearedReviewUrl = new URL(page.url());
  expect(clearedReviewUrl.searchParams.get("reviewImageId")).toBeNull();
  expect(clearedReviewUrl.searchParams.get("reviewIntent")).toBeNull();
});

test("@navigation @regression [NAV-ADMIN-003] typed Admin notifications open the required workspace", async ({
  page,
}) => {
  await mockNotification(page, {
    id: 9901,
    title: "Navigation order ready",
    entityType: "order",
    entityId: "E2E-OVERRIDE-001",
  });
  await browserAdminSignIn(page, ADMIN_EMAIL);
  await expect(page.getByRole("heading", { name: "Platform overview" })).toBeVisible();

  await page.getByRole("button", { name: "Notifications" }).click();
  await page.getByRole("tab", { name: "All" }).click();
  await notificationTargetLink(page, "Navigation order ready").click();
  await expect.poll(() => new URL(page.url()).searchParams.get("section")).toBe("orders");
  const params = new URL(page.url()).searchParams;
  expect(params.get("orderNumber")).toBe("E2E-OVERRIDE-001");
  const orderDialog = page.getByRole("dialog", { name: /#E2E-OVERRIDE-001/ });
  await expect(orderDialog).toBeVisible();
  await orderDialog.getByRole("button", { name: "Close", exact: true }).first().click();
  await expect(orderDialog).toHaveCount(0);
  await page.getByRole("button", { name: /notifications/i }).click();
  await expect(page.getByText("Notifications (0)")).toBeVisible();
  await page.getByRole("tab", { name: /unread/i }).click();
  await expect(page.getByText("No unread notifications")).toBeVisible();
});

test("@navigation @regression Admin checks Buyer status after an unconfirmed reactivation without resending", async ({
  page,
}) => {
  await browserAdminSignIn(page, ADMIN_EMAIL);
  const writes: string[] = [];
  const statusReads: string[] = [];
  let showCommittedStatus = false;
  await page.route(/\/api\/v1\/admin\/buyers\/\d+\/status$/, async (route) => {
    writes.push(new URL(route.request().url()).pathname.split("/").at(-2)!);
    expect(route.request().postDataJSON()).toMatchObject({
      status: "active",
      expected_status: "disabled",
    });
    await route.abort("failed");
  });
  await page.route(/\/api\/v1\/admin\/buyers\?/, async (route) => {
    const buyerId = new URL(route.request().url()).searchParams.get("buyerId");
    if (buyerId) statusReads.push(buyerId);
    const response = await route.fetch();
    const data = await response.json();
    if (showCommittedStatus) {
      for (const buyer of data.buyers) {
        if (String(buyer.id) === writes[0]) buyer.status = "active";
      }
    }
    await route.fulfill({ response, json: data });
  });
  // Earlier registration and operator journeys may push this buyer beyond page one.
  await page.goto(`${ADMIN_URL}/?section=buyers&buyerSearch=E2E%20Disabled%20Buyer`);
  const row = page.getByRole("row").filter({ hasText: "E2E Disabled Buyer" });
  const reactivate = row.getByRole("button", { name: /Reactivate/ });
  await reactivate.click();
  await expect(page.getByText(/status change could not be confirmed/)).toBeVisible();
  await expect(reactivate).toBeDisabled();
  expect(statusReads).toEqual([]);
  showCommittedStatus = true;
  await page.getByRole("button", { name: "Check current status" }).click();
  await expect(page.getByText("Current status: Active")).toBeVisible();
  await expect(reactivate).toHaveCount(0);
  expect(writes).toHaveLength(1);
  expect(statusReads).toEqual(writes);
});

test("@navigation @regression Admin checks the latest order after an unconfirmed approval without resending", async ({
  page,
}) => {
  await browserAdminSignIn(page, ADMIN_EMAIL);
  let approvals = 0;
  await page.route(/\/api\/v1\/admin\/orders\/\d+$/, async (route) => {
    const response = await route.fetch();
    const order = await response.json();
    if (order.order_number !== "E2E-OVERRIDE-001") return route.fulfill({ response });
    return route.fulfill({
      response,
      json: { ...order, status: approvals ? "approved" : "submitted" },
    });
  });
  await page.route(/\/api\/v1\/admin\/orders\/\d+\/approve$/, (route) => {
    approvals += 1;
    return route.abort("failed");
  });
  await page.goto(`${ADMIN_URL}/?section=orders&orderNumber=E2E-OVERRIDE-001`);
  const dialog = page.getByRole("dialog", { name: /#E2E-OVERRIDE-001/ });
  const approve = dialog.getByRole("button", { name: "Approve", exact: true });
  await approve.click();
  const feedback = dialog.getByRole("region", { name: /Approve.*status is not confirmed/i });
  await expect(feedback).toBeVisible();
  await expect(approve).toBeDisabled();
  expect(approvals).toBe(1);
  await feedback.getByRole("button", { name: "Refresh", exact: true }).click();
  await expect(page.getByRole("dialog", { name: /#E2E-OVERRIDE-001.*Approved/i })).toBeVisible();
  await expect(approve).toHaveCount(0);
  expect(approvals).toBe(1);
});

test("@navigation @regression [NAV-SUPER-001 NAV-SUPER-005] Super Admin URL state follows two-step Back and Forward history", async ({
  page,
}) => {
  await browserSuperAdminSignIn(page, SUPER_ADMIN_EMAIL);
  await expect(page.getByRole("heading", { name: "Overview" })).toBeVisible();

  await page.goto(`${SUPER_ADMIN_URL}/?section=overview&keep=1`);
  await page.goto(`${SUPER_ADMIN_URL}/?section=users&userPage=2&keep=1`);
  await page.goto(`${SUPER_ADMIN_URL}/?section=orders&orderPage=3&keep=1`);
  await expect(page.getByRole("heading", { name: "Orders" })).toBeVisible();
  await page.goBack();
  await expect(page.getByRole("heading", { name: "All users" })).toBeVisible();
  await page.goBack();
  await expect(page.getByRole("heading", { name: "Overview" })).toBeVisible();
  await page.goForward();
  await expect(page.getByRole("heading", { name: "All users" })).toBeVisible();
  await page.goForward();
  await expect(page.getByRole("heading", { name: "Orders" })).toBeVisible();
  expect(new URL(page.url()).searchParams.get("orderPage")).toBe("3");
});

test("@navigation @regression Super Admin collapsed rail icons stay centered with usable targets", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await browserSuperAdminSignIn(page, SUPER_ADMIN_EMAIL);

  const navigation = page.locator("#super-admin-navigation");
  const toggle = navigation.locator("button[aria-expanded]");
  await expect(toggle).toHaveCount(1);
  if ((await toggle.getAttribute("aria-expanded")) === "true") await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "false");

  const readNavigationGeometry = () =>
    navigation.evaluate((rail) => {
      const railRect = rail.getBoundingClientRect();
      const railCenter = railRect.left + railRect.width / 2;
      return Array.from(rail.querySelectorAll("nav a")).map((link) => {
        const icon = link.querySelector("svg");
        const iconRect = icon?.getBoundingClientRect();
        const linkRect = link.getBoundingClientRect();
        const tooltipRect = link.parentElement?.getBoundingClientRect();
        return {
          isCurrent: link.getAttribute("aria-current") === "page",
          centerOffset: iconRect
            ? Math.abs(iconRect.left + iconRect.width / 2 - railCenter)
            : Number.POSITIVE_INFINITY,
          linkWidth: linkRect.width,
          linkHeight: linkRect.height,
          tooltipWidth: tooltipRect?.width ?? 0,
          iconWidth: iconRect?.width ?? 0,
          iconHeight: iconRect?.height ?? 0,
          strokeWidth: icon?.getAttribute("stroke-width") ?? null,
        };
      });
    });

  const readUtilityGeometry = () =>
    navigation.evaluate((rail) => {
      const railRect = rail.getBoundingClientRect();
      const railCenter = railRect.left + railRect.width / 2;
      return Array.from(
        rail.querySelectorAll('button[aria-expanded] svg, button[aria-label="Support access"] svg'),
      ).map((icon) => {
        const rect = icon.getBoundingClientRect();
        const buttonRect = icon.closest("button")?.getBoundingClientRect();
        return {
          centerOffset: Math.abs(rect.left + rect.width / 2 - railCenter),
          buttonWidth: buttonRect?.width ?? 0,
          buttonHeight: buttonRect?.height ?? 0,
          iconWidth: rect.width,
          iconHeight: rect.height,
          strokeWidth: icon.getAttribute("stroke-width"),
        };
      });
    });

  for (const viewport of [
    { width: 1440, height: 900 },
    { width: 1024, height: 768 },
    { width: 768, height: 768 },
  ]) {
    await page.setViewportSize(viewport);
    await expect.poll(async () => (await navigation.boundingBox())?.width ?? 0).toBe(76);
    await expect
      .poll(async () => {
        const items = await readNavigationGeometry();
        return (
          items.length > 0 &&
          items.every(
            (item) =>
              item.centerOffset <= 2 &&
              item.linkWidth >= 44 &&
              item.linkHeight >= 44 &&
              Math.abs(item.tooltipWidth - item.linkWidth) <= 1,
          )
        );
      })
      .toBe(true);

    const items = await readNavigationGeometry();
    expect(items.some((item) => item.isCurrent)).toBe(true);
    expect(
      items.every(
        (item) => item.iconWidth === 20 && item.iconHeight === 20 && item.strokeWidth === "2.25",
      ),
    ).toBe(true);

    const utilityIcons = await readUtilityGeometry();
    expect(utilityIcons).toHaveLength(2);
    expect(
      utilityIcons.every(
        (item) =>
          item.centerOffset <= 2 &&
          item.buttonWidth >= 44 &&
          item.buttonHeight >= 44 &&
          item.iconWidth === 20 &&
          item.iconHeight === 20 &&
          item.strokeWidth === "2.25",
      ),
    ).toBe(true);
  }

  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await expect(navigation.getByRole("link", { name: "Overview", exact: true })).toBeVisible();
  await expect.poll(async () => (await navigation.boundingBox())?.width ?? 0).toBe(252);
});

test("@navigation @regression Super Admin queue detail follows URL history and preserves reporting filters", async ({
  page,
}) => {
  await browserSuperAdminSignIn(page, SUPER_ADMIN_EMAIL);
  await page.goto(
    `${SUPER_ADMIN_URL}/?section=overview&cockpitPreset=month&cockpitMonth=2026-07&keep=1`,
  );
  await expect(page.getByRole("heading", { name: "Services & queues" })).toBeVisible();

  await page.locator("#cockpit-queue-email").click();
  await expect(page.getByRole("heading", { name: "Email diagnostics" })).toBeVisible();
  let params = new URL(page.url()).searchParams;
  expect(params.get("cockpitQueue")).toBe("email");
  expect(params.get("cockpitMonth")).toBe("2026-07");
  expect(params.get("keep")).toBe("1");

  await page.getByRole("button", { name: "Close queue diagnostics" }).click();
  await expect(page.getByRole("heading", { name: "Email diagnostics" })).toHaveCount(0);
  await page.goBack();
  await expect(page.getByRole("heading", { name: "Email diagnostics" })).toBeVisible();
  await page.goForward();
  await expect(page.getByRole("heading", { name: "Email diagnostics" })).toHaveCount(0);
  params = new URL(page.url()).searchParams;
  expect(params.get("cockpitMonth")).toBe("2026-07");
  expect(params.get("keep")).toBe("1");

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.evaluate(() => window.scrollTo(0, 0));
  await expect(page.locator("#cockpit-attention-title")).toBeInViewport();
  for (const queue of ["email", "sms", "imageEnhancement", "mediaProcessing", "productUpload"]) {
    await expect(page.locator(`#cockpit-queue-${queue}`)).toBeInViewport();
  }
  const reportingPeriod = page.getByRole("region", { name: "Reporting period" });
  await expect(reportingPeriod).toBeInViewport();
  await expect(reportingPeriod.getByLabel("Reporting period")).toBeInViewport();
  await expect(page.getByRole("heading", { name: "Business summary" })).toBeInViewport();

  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await expect(page.getByRole("button", { name: "Support access" })).toBeInViewport();
  const railBounds = await page.locator("#super-admin-navigation").boundingBox();
  expect(railBounds).not.toBeNull();
  expect(railBounds!.y).toBeGreaterThanOrEqual(0);
  expect(railBounds!.y + railBounds!.height).toBeLessThanOrEqual(900);

  for (const viewport of [
    { width: 1366, height: 768 },
    { width: 1024, height: 768 },
    { width: 390, height: 844 },
    { width: 375, height: 812 },
    { width: 320, height: 640 },
  ]) {
    await page.setViewportSize(viewport);
    const widths = await page.evaluate(() => ({
      document: document.documentElement.scrollWidth,
      viewport: document.documentElement.clientWidth,
    }));
    expect(widths.document, `horizontal overflow at ${viewport.width}px`).toBeLessThanOrEqual(
      widths.viewport,
    );
  }

  await page.getByRole("button", { name: "Open menu" }).click();
  await page.getByRole("button", { name: "Support access" }).click();
  await expect(page.getByRole("dialog", { name: "Support access" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Open menu" })).toBeFocused();
});

test("@navigation @regression [NAV-ADMIN-001] Admin section navigation covers Buyers, Orders, Catalog, and Media", async ({
  page,
}) => {
  await browserAdminSignIn(page, ADMIN_EMAIL);
  await expect(page.getByRole("heading", { name: "Platform overview" })).toBeVisible();

  const navigation = page.getByLabel("ADMIN CONSOLE");
  const search = navigation.getByRole("searchbox", { name: "Find a section" });
  await search.fill("buyer");
  await expect(navigation.getByRole("button", { name: "Order management" })).toHaveCount(0);
  await navigation.getByRole("button", { name: "Buyer management" }).click();
  await expect(page.getByRole("table", { name: "Buyer management" })).toBeVisible();
  expect(new URL(page.url()).searchParams.get("section")).toBe("buyers");

  await navigation.getByRole("button", { name: "Order management" }).click();
  await expect(page.getByRole("table", { name: "Order management" })).toBeVisible();
  expect(new URL(page.url()).searchParams.get("section")).toBe("orders");

  await navigation.getByRole("button", { name: "Catalog", exact: true }).click();
  await expect(page.getByRole("table", { name: "Catalog management" })).toBeVisible();
  expect(new URL(page.url()).searchParams.get("section")).toBe("catalog");

  await navigation.getByRole("button", { name: "Media gallery" }).click();
  await expect(page.getByRole("heading", { name: "Media gallery" })).toBeVisible();
  expect(new URL(page.url()).searchParams.get("section")).toBe("media");
});

test("@navigation @regression Admin overview keeps its action and activity sections usable on mobile", async ({
  page,
}) => {
  await browserAdminSignIn(page, ADMIN_EMAIL);
  await page.setViewportSize({ width: 390, height: 844 });

  await expect(page.getByRole("heading", { name: "Action needed" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Buyer ordering activity" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Recent buyers" })).toBeVisible();
  await expect(page.getByRole("group", { name: "Platform overview" })).toBeVisible();
  await expect(page.getByText("All systems operational", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Refresh overview" })).toBeVisible();
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
    .toBe(true);
});

test("@navigation @regression [NAV-SUPER-002] typed Super Admin notifications map to the feedback workspace", async ({
  page,
}) => {
  await mockNotifications(page, [
    {
      id: 9902,
      title: "Navigation feedback ready",
      entityType: "feedback",
      entityId: "72",
    },
    {
      id: 9904,
      title: "Navigation product image ready",
      entityType: "product_image",
      entityId: "19",
    },
    {
      id: 9905,
      title: "Navigation media asset ready",
      entityType: "media_asset",
      entityId: "23",
    },
  ]);
  await browserSuperAdminSignIn(page, SUPER_ADMIN_EMAIL);
  await expect(page.getByRole("heading", { name: "Overview" })).toBeVisible();

  await page.getByRole("button", { name: "Notifications" }).click();
  await page.getByRole("tab", { name: "All" }).click();
  await notificationTargetLink(page, "Navigation feedback ready").click();
  await expect.poll(() => new URL(page.url()).searchParams.get("section")).toBe("feedback");
  expect(new URL(page.url()).searchParams.get("feedbackId")).toBe("72");

  for (const title of ["Navigation product image ready", "Navigation media asset ready"]) {
    await page.getByRole("button", { name: "Notifications" }).click();
    await page.getByRole("tab", { name: "All" }).click();
    const popupPromise = page.waitForEvent("popup");
    await notificationTargetLink(page, title, "Open in Admin Console").click();
    const adminPage = await popupPromise;
    const expectedSection = title.includes("media asset") ? "media" : "catalog";
    await expect
      .poll(() => new URL(adminPage.url()).searchParams.get("section"))
      .toBe(expectedSection);
    const adminParams = new URL(adminPage.url()).searchParams;
    if (title.includes("media asset")) {
      expect(adminParams.get("mediaAssetId")).toBe("23");
      expect(adminParams.get("productId")).toBeNull();
    } else {
      expect(adminParams.get("productId")).toBe("19");
    }
  }
  await page.getByRole("button", { name: /notifications/i }).click();
  await expect(page.getByText("Notifications (0)")).toBeVisible();
  await page.getByRole("tab", { name: /unread/i }).click();
  await expect(page.getByText("No unread notifications")).toBeVisible();
});

test("@navigation @regression [NAV-SUPER-003 NAV-SUPER-004] dirty Settings guards and retains complete destinations", async ({
  page,
}) => {
  await mockNotifications(page, [
    {
      id: 9903,
      title: "Guarded feedback ready",
      entityType: "feedback",
      entityId: "73",
    },
    {
      id: 9906,
      title: "Guarded order ready",
      entityType: "order",
      entityId: "E2E-GUARDED-001",
    },
  ]);
  await browserSuperAdminSignIn(page, SUPER_ADMIN_EMAIL);
  await page.getByRole("link", { name: "System settings" }).click();
  await expect(page.getByRole("heading", { name: "System settings" })).toBeVisible();
  const setting = page.getByRole("checkbox").first();
  const toggledSettingValue = !(await setting.isChecked());
  await setting.setChecked(toggledSettingValue);

  const openNotification = async (title: string) => {
    await page.getByRole("button", { name: "Notifications" }).click();
    await page.getByRole("tab", { name: "All" }).click();
    await notificationTargetLink(page, title).click();
  };

  await openNotification("Guarded feedback ready");
  await expect(page.getByRole("button", { name: "Cancel" })).toBeVisible();
  expect(new URL(page.url()).searchParams.get("section")).toBe("settings");
  expect(new URL(page.url()).searchParams.get("feedbackId")).toBeNull();
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByRole("heading", { name: "System settings" })).toBeVisible();
  await expect(setting).toHaveJSProperty("checked", toggledSettingValue);

  await page.getByRole("button", { name: "Notifications" }).click();
  await page.getByRole("tab", { name: "All" }).click();
  const orderPopupPromise = page.waitForEvent("popup");
  await notificationTargetLink(page, "Guarded order ready", "Open in Admin Console").click();
  const orderPage = await orderPopupPromise;
  await expect.poll(() => new URL(orderPage.url()).searchParams.get("section")).toBe("orders");
  expect(new URL(orderPage.url()).searchParams.get("orderNumber")).toBe("E2E-GUARDED-001");
  await expect(page.getByRole("heading", { name: "System settings" })).toBeVisible();
  await expect(setting).toHaveJSProperty("checked", toggledSettingValue);

  await openNotification("Guarded feedback ready");
  await page.getByRole("button", { name: "Discard changes" }).click();
  await expect.poll(() => new URL(page.url()).searchParams.get("section")).toBe("feedback");
  expect(new URL(page.url()).searchParams.get("feedbackId")).toBe("73");
});

test("@navigation @regression [NAV-ADMIN-008] Marketing Hub tabs follow browser history and preserve dirty Quick Publish inputs", async ({
  page,
}) => {
  const productId = "45789";
  await browserAdminSignIn(page, ADMIN_EMAIL);
  await page.route(/\/admin\/promotions\/products(?:\?.*)?$/, (route) => {
    const url = new URL(route.request().url());
    return route.fulfill({
      json:
        url.searchParams.get("productId") === productId
          ? [
              {
                id: Number(productId),
                name: "Synthetic Marketing Hub product",
                assetUrl: "https://cdn.example.test/marketing.png",
              },
            ]
          : [],
    });
  });
  let publishRequests = 0;
  await page.route("**/admin/facebook/publish", (route) => {
    publishRequests++;
    return route.abort();
  });
  await page.goto(
    `${ADMIN_URL}/?section=business-content&marketingTab=promotions&marketingProductId=${productId}`,
  );
  await expect(page.getByRole("combobox", { name: "Product", exact: true })).toHaveValue(productId);
  const hub = page.getByRole("navigation", { name: "Marketing Hub" });
  await expect(page).toHaveURL(/marketingTab=quick-publish/);
  await expect(hub.getByRole("link", { name: "Promotions and review" })).toHaveCount(0);
  const generated = await page.getByLabel("English caption", { exact: true }).inputValue();
  expect(generated).toContain("Synthetic Marketing Hub product");
  await page.getByLabel("English caption", { exact: true }).fill("Preserve this draft");
  await hub.getByRole("link", { name: "Facebook publishing history" }).click();
  const guard = page.getByRole("dialog");
  await guard.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(page.getByLabel("English caption", { exact: true })).toHaveValue(
    "Preserve this draft",
  );
  await expect(page).toHaveURL(/marketingTab=quick-publish/);
  await page.getByLabel("English caption", { exact: true }).fill(generated);
  await hub.getByRole("link", { name: "Facebook publishing history" }).click();
  await expect(page).toHaveURL(/marketingTab=history/);
  await page.goBack();
  await expect(page.getByRole("combobox", { name: "Product", exact: true })).toHaveValue(productId);
  await page.goForward();
  await expect(hub.getByRole("link", { name: "Facebook publishing history" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  expect(publishRequests).toBe(0);
});

test("@navigation @regression [NAV-ADMIN-008] mobile Quick Publish searches the catalogue and sends only the confirmed Facebook preview", async ({
  page,
}) => {
  const profile = page
    .waitForResponse(
      (response) => new URL(response.url()).pathname === "/api/v1/users/me" && response.ok(),
    )
    .then((response) => response.json());
  await browserAdminSignIn(page, ADMIN_EMAIL);
  const { id: actorId } = await profile;
  expect(actorId).toBeGreaterThan(0);
  await page.setViewportSize({ width: 390, height: 844 });
  const product = {
    id: 45801,
    name: "Synthetic Ceylon Green Tea",
    assetUrl: `${ADMIN_URL}/quick-publish-fixture.svg`,
  };
  const revisionId = "3e3c0921-a452-4140-a18a-98e9bb849cf6";
  const destinationUrl = `${BUYER_URL}/p/${revisionId}?product=${product.id}&source=facebook`;
  const connected = {
    pageId: "123456",
    pageName: "Synthetic Tea Page",
    connectedAt: "2026-11-01T00:00:00Z",
    connectionUpdatedAt: "2026-12-10T00:00:00Z",
    hasStoredAuthorization: true,
  };
  const postUrl = "https://www.facebook.com/123456/posts/7890";
  const previewToken = `${Math.floor(Date.now() / 1000) + 300}.${"a".repeat(64)}`;
  const reason = "";
  const previews: Record<string, string>[] = [];
  const publishes: Record<string, string>[] = [];
  const saves: Record<string, unknown>[] = [];
  let revision: Record<string, unknown> | null = null;
  let publication: Record<string, unknown> | null = null;
  await page.route(product.assetUrl, (route) =>
    route.fulfill({
      contentType: "image/svg+xml",
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96"><rect width="96" height="96" fill="green"/></svg>',
    }),
  );
  await page.route(/\/admin\/promotions\/products(?:\?.*)?$/, (route) => {
    const params = new URL(route.request().url()).searchParams;
    const match =
      params.get("productSearch") === "TEA-45801" || params.get("productId") === String(product.id);
    return route.fulfill({
      json: match ? [product] : [{ ...product, id: 1, name: "Unrelated initial item" }],
    });
  });
  await page.route("**/admin/promotions", (route) => {
    if (route.request().method() === "GET")
      return route.fulfill({
        json: { revisions: revision ? [revision] : [], schedules: [], scheduleVersion: 0 },
      });
    const body = route.request().postDataJSON();
    saves.push(body);
    revision = {
      draftId: "180676dd-5652-47a3-a88c-15cbec50dcc1",
      revisionId,
      createdBy: String(actorId),
      createdAt: new Date().toISOString(),
      version: 1,
      productId: body.productId,
      productName: product.name,
      assetUrl: product.assetUrl,
      destinationUrl: `${BUYER_URL}/?product=${product.id}`,
      campaignType: body.campaignType,
      captionEn: body.captionEn,
      captionTa: body.captionTa,
      captionSi: body.captionSi,
      audience: body.audience ?? {},
      contentHash: "a".repeat(64),
      status: "draft",
      latestReason: "",
    };
    return route.fulfill({ json: revision });
  });
  await page.route(`**/admin/promotions/revisions/${revisionId}`, (route) =>
    route.fulfill({ json: revision }),
  );
  await page.route("**/admin/facebook/pages", (route) =>
    route.fulfill({ json: { canConnect: true, pages: [connected] } }),
  );
  await page.route(`**/admin/facebook/pages/${connected.pageId}/check`, (route) =>
    route.fulfill({
      json: {
        pageId: connected.pageId,
        connectionUpdatedAt: connected.connectionUpdatedAt,
        checkedAt: new Date().toISOString(),
        status: "ready",
        checks: [{ key: "publish_permission", state: "passed" }],
      },
    }),
  );
  await page.route(/\/admin\/facebook\/publications(?:\?.*)?$/, (route) =>
    route.fulfill({
      json: {
        items: [],
        total: 0,
        offset: 0,
        limit: 25,
        statusCounts: { published: 0, failed: 0, publishing: 0, unknown: 0 },
      },
    }),
  );
  await page.route(
    `**/admin/facebook/publications/${revisionId}?pageId=${connected.pageId}`,
    (route) => route.fulfill({ json: { publication } }),
  );
  await page.route("**/admin/facebook/publish/preview", (route) => {
    previews.push(route.request().postDataJSON());
    return route.fulfill({
      json: {
        pageId: connected.pageId,
        pageName: connected.pageName,
        imageUrl: product.assetUrl,
        caption: revision?.captionEn,
        link: destinationUrl,
        language: "en",
        previewToken,
      },
    });
  });
  await page.route("**/admin/facebook/publish", (route) => {
    const command = route.request().postDataJSON();
    publishes.push(command);
    publication = {
      operationId: command.operationId,
      pageId: connected.pageId,
      revisionId,
      status: "published",
      postUrl,
      errorCode: null,
      retryable: false,
      correlationId: "quick-publish-e2e",
      attemptNumber: 1,
      retryOfOperationId: null,
      createdAt: new Date().toISOString(),
    };
    return route.fulfill({ json: publication });
  });

  await page.goto(`${ADMIN_URL}/?section=business-content`);
  await expect(page.getByRole("heading", { name: "Create Facebook post" })).toBeVisible();
  await expect(page).toHaveURL(/marketingTab=quick-publish/);
  const tools = page.getByRole("button", { name: "Quick Publish All tools" });
  await tools.click();
  await expect(page.getByRole("link", { name: "Promotions and review" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Quick Publish" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  const laterTool = page
    .getByRole("navigation", { name: "Marketing Hub" })
    .getByRole("link", { name: "Facebook connection" });
  await expect(laterTool).toBeInViewport();
  await laterTool.press("Escape");
  await expect(tools).toBeFocused();
  await expect(tools).toHaveAttribute("aria-expanded", "false");
  await page.getByRole("searchbox", { name: "Search by name or SKU" }).fill("TEA-45801");
  await page.getByRole("button", { name: product.name }).click();
  await expect(page.getByRole("combobox", { name: "Caption template" })).toHaveValue(
    "product-spotlight",
  );
  await expect(page.getByLabel("English caption", { exact: true })).toHaveValue(
    new RegExp(product.name),
  );
  await page.getByRole("button", { name: "Add price or offer" }).click();
  await page.getByLabel("Public price (LKR)").fill("250");
  const add = page.getByRole("button", { name: "Add to caption" });
  await expect(add).toBeDisabled();
  await page.getByLabel("Selling unit", { exact: true }).fill("pack of 6");
  await page
    .getByRole("textbox", { name: "Offer details", exact: true })
    .fill("Free sample with each pack");
  await add.click();
  await expect(page.getByLabel("English caption", { exact: true })).toHaveValue(
    /Rs\. 250 \/ pack of 6\nFree sample with each pack/,
  );
  await expect(page.getByLabel("Tamil caption", { exact: true })).not.toHaveValue(/250/);
  await expect(page.getByLabel("Sinhala caption", { exact: true })).not.toHaveValue(/250/);
  await expect(page.getByLabel("Reason for this action")).toHaveAccessibleDescription("Optional");
  expect(saves).toHaveLength(0);
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
    .toBe(true);
  await page.getByRole("button", { name: "Save & preview" }).click();
  const dialog = page.getByRole("dialog", { name: "Publish this post to Facebook?" });
  await expect(dialog).toBeVisible();
  expect(saves).toEqual([
    expect.objectContaining({
      productId: product.id,
      reason,
      captionEn: expect.stringContaining(product.name),
      captionTa: expect.stringContaining(product.name),
      captionSi: expect.stringContaining(product.name),
    }),
  ]);
  expect(previews).toEqual([
    {
      operationId: expect.stringMatching(/^[a-f0-9-]{36}$/),
      pageId: connected.pageId,
      revisionId,
      language: "en",
    },
  ]);
  await expect(dialog).toContainText(connected.pageName);
  await expect(dialog).toContainText(String(saves[0].captionEn));
  await expect(dialog).toContainText("Rs. 250 / pack of 6");
  await expect(dialog).toContainText("Free sample with each pack");
  await expect(dialog).toContainText(destinationUrl);
  await expect(dialog.getByRole("img", { name: product.name })).toHaveAttribute(
    "src",
    product.assetUrl,
  );
  expect(publishes).toHaveLength(0);
  await dialog.getByRole("button", { name: "Publish to Facebook", exact: true }).click();
  const receipt = page.getByRole("link", { name: "Open published post" });
  await expect(receipt).toBeVisible();
  await expect(receipt).toHaveAttribute("href", postUrl);
  await expect(page).toHaveURL(new RegExp(`marketingRevisionId=${revisionId}`));
  await page.reload();
  await expect(receipt).toHaveAttribute("href", postUrl);
  expect(publishes).toEqual([{ ...previews[0], previewToken }]);
  expect(saves).toHaveLength(1);
  expect(previews).toHaveLength(1);
});

test("@navigation @regression [NAV-ADMIN-008] Facebook OAuth returns to the saved Marketing Hub context", async ({
  page,
}) => {
  await browserAdminSignIn(page, ADMIN_EMAIL);
  const productId = "45800";
  const pageId = "123456";
  let connected = false;
  let completions = 0;
  let publications = 0;
  await page.route(/\/admin\/promotions\/products(?:\?.*)?$/, (route) =>
    route.fulfill({
      json: [
        {
          id: Number(productId),
          name: "OAuth fixture",
          assetUrl: "https://cdn.example.test/marketing.png",
        },
      ],
    }),
  );
  await page.route("**/admin/facebook/pages", (route) =>
    route.fulfill({
      json: {
        canConnect: true,
        pages: connected
          ? [{ pageId, pageName: "Synthetic Page", connectionUpdatedAt: "2026-12-10T00:00:00Z" }]
          : [],
      },
    }),
  );
  await page.route("**/admin/facebook/oauth/start", (route) =>
    route.fulfill({ json: { authorizeUrl: "https://www.facebook.com/v26.0/dialog/oauth" } }),
  );
  await page.route("https://www.facebook.com/v26.0/dialog/oauth", (route) =>
    route.fulfill({
      status: 302,
      headers: {
        location: `${ADMIN_URL}/?section=business-content#facebook_handoff=fixture-handoff`,
      },
    }),
  );
  await page.route("**/admin/facebook/oauth/candidates", (route) =>
    route.fulfill({ json: { pages: [{ pageId, pageName: "Synthetic Page" }] } }),
  );
  await page.route("**/admin/facebook/oauth/complete", (route) => {
    completions++;
    connected = true;
    return route.fulfill({ json: { pageId, pageName: "Synthetic Page" } });
  });
  await page.route("**/admin/facebook/publish", (route) => {
    publications++;
    return route.abort();
  });
  await page.goto(
    `${ADMIN_URL}/?section=business-content&marketingTab=quick-publish&marketingProductId=${productId}&marketingLanguage=ta`,
  );
  await expect(page.getByRole("combobox", { name: "Product", exact: true })).toHaveValue(productId);
  await page.getByRole("button", { name: "Connect Facebook Page", exact: true }).click();
  const picker = page.getByRole("combobox", { name: "Choose a Facebook Page" });
  await expect(picker).toBeVisible();
  await expect(page).not.toHaveURL(/facebook_handoff/);
  expect(completions).toBe(0);
  await picker.selectOption(pageId);
  await page.getByRole("button", { name: "Connect Facebook Page", exact: true }).click();
  await expect(page).toHaveURL(/marketingTab=quick-publish/);
  await expect(page).toHaveURL(/marketingLanguage=ta/);
  await expect(page.getByRole("combobox", { name: "Product", exact: true })).toHaveValue(productId);
  expect(completions).toBe(1);
  expect(publications).toBe(0);
});

test("@navigation @regression [NAV-ADMIN-008] WhatsApp diagnostics keep the Marketing Hub URL and require an explicit check", async ({
  page,
}) => {
  await browserAdminSignIn(page, ADMIN_EMAIL);
  await page.route("**/admin/whatsapp/connection", (route) =>
    route.fulfill({ json: { status: "not_verified", pilot: true } }),
  );
  let pilotAttempts = 0;
  let firstCommand: unknown;
  await page.route("**/admin/whatsapp/test-message", (route) => {
    const command: unknown = route.request().postDataJSON();
    pilotAttempts += 1;
    if (pilotAttempts === 1) {
      firstCommand = command;
      return route.abort();
    }
    expect(command).toEqual(firstCommand);
    return route.fulfill({ json: { reference: "pilot-reference", status: "queued" } });
  });
  let checks = 0;
  await page.route("**/admin/whatsapp/connection/check", (route) => {
    expect(route.request().method()).toBe("POST");
    checks += 1;
    return route.fulfill({
      json: {
        status: "not_verified",
        pilot: true,
        pilot_options: [
          {
            recipient_id: "f1179002-b8cb-4a47-b235-e7dfbf839604",
            label: "••••0001",
            language: "en",
            template_name: "pilot",
            mapping_version: 1,
            review_id: "a".repeat(64),
            body: "Synthetic pilot message",
          },
        ],
        phone_belongs_to_account: true,
        checked_at: "2026-11-01T00:00:00Z",
      },
    });
  });

  await page.goto(`${ADMIN_URL}/?section=business-content`);
  const hub = page.getByRole("navigation", { name: "Marketing Hub" });
  await hub.getByRole("link", { name: "WhatsApp", exact: true }).click();
  await expect(page).toHaveURL(/section=business-content&marketingTab=whatsapp/);
  expect(checks).toBe(0);
  const panel = page.getByRole("region", { name: "WhatsApp", exact: true });
  await panel.getByRole("button", { name: "Check connection" }).click();
  await expect(
    panel.getByText("The configured number belongs to the WhatsApp Business Account."),
  ).toBeVisible();
  await expect(panel.getByText(/still need verification in Meta/)).toBeVisible();
  expect(checks).toBe(1);
  await panel.getByRole("button", { name: /Review test message for/ }).click();
  const review = page.getByRole("dialog", { name: /Review test message for/ });
  await expect(review.getByText("Synthetic pilot message")).toBeVisible();
  expect(pilotAttempts).toBe(0);
  await review.getByRole("button", { name: "Queue test message" }).click();
  await review.getByRole("button", { name: "Retry the same test request" }).click();
  await expect(panel.getByText("Test message queued. Reference pilot-reference.")).toBeVisible();
  expect(pilotAttempts).toBe(2);
  await page.goBack();
  await expect(panel).toHaveCount(0);
});

test("@navigation @regression [NAV-ADMIN-008] WhatsApp inbox opens a conversation and confirms staff takeover", async ({
  page,
}) => {
  await browserAdminSignIn(page, ADMIN_EMAIL);
  const id = "f1179002-b8cb-4a47-b235-e7dfbf839604";
  const item = {
    id,
    sender: "••••0001",
    locale: "en",
    last_activity_at: "2026-11-01T00:00:00Z",
    human_mode: false,
    assignee_id: null,
    version: 1,
  };
  await page.route("**/admin/whatsapp/conversations?*", (route) => {
    const query = new URL(route.request().url()).searchParams;
    expect(query.get("paged")).toBe("true");
    const next = query.get("cursor") === "next-conversation";
    return route.fulfill({
      json: { items: next ? [item] : [], next_cursor: next ? null : "next-conversation" },
    });
  });
  await page.route(`**/admin/whatsapp/conversations/${id}/messages?*`, (route) =>
    route.fulfill({
      json: {
        items: [
          {
            id,
            direction: "inbound",
            message_type: "text",
            status: "received",
            created_at: item.last_activity_at,
            content: "Synthetic customer conversation",
          },
        ],
        next_cursor: null,
      },
    }),
  );
  let takeovers = 0;
  await page.route(`**/admin/whatsapp/conversations/${id}/mode`, (route) => {
    expect(route.request().postDataJSON()).toEqual({ human_mode: true, expected_version: 1 });
    takeovers++;
    return route.fulfill({ json: { ...item, human_mode: true, version: 2 } });
  });
  await page.goto(`${ADMIN_URL}/?section=business-content&marketingTab=whatsapp`);
  await page.getByRole("button", { name: "Next", exact: true }).click();
  const inbox = page.getByRole("region", { name: "WhatsApp inbox", exact: true });
  await inbox.getByRole("link", { name: /0001/ }).click();
  await expect(page).toHaveURL(new RegExp(`whatsappConversationId=${id}`));
  await expect(inbox.getByText("Synthetic customer conversation")).toBeVisible();
  await inbox.getByRole("button", { name: "Take over conversation" }).click();
  expect(takeovers).toBe(0);
  await page
    .getByRole("dialog", { name: "Take over conversation" })
    .getByRole("button", { name: "Take over conversation" })
    .click();
  await expect.poll(() => takeovers).toBe(1);
  await expect(page.getByRole("dialog", { name: "Take over conversation" })).toBeHidden();
  await page.goBack();
  await expect(page).not.toHaveURL(/whatsappConversationId=/);
  await expect(inbox.getByText("Synthetic customer conversation")).toHaveCount(0);
});

test("@navigation @regression [NAV-ADMIN-008] WhatsApp campaign links restore history selection", async ({
  page,
}) => {
  await browserAdminSignIn(page, ADMIN_EMAIL);
  const id = "00000000-0000-4000-8000-000000000001";
  const campaign = { id, revision_id: id, status: "completed", recipient_counts: { delivered: 1 } };
  await page.route("**/admin/whatsapp/campaigns?*", (route) => route.fulfill({ json: [campaign] }));
  await page.route(`**/admin/whatsapp/campaigns/${id}`, (route) =>
    route.fulfill({ json: campaign }),
  );
  await page.route("**/admin/whatsapp/templates", (route) =>
    route.fulfill({ json: { status: "not_verified", items: [] } }),
  );
  await page.goto(
    `${ADMIN_URL}/?section=business-content&marketingTab=whatsapp&whatsappView=campaigns`,
  );
  await page.getByRole("button", { name: new RegExp(id) }).click();
  await expect(page).toHaveURL(new RegExp(`whatsappCampaignId=${id}`));
  await expect(page.getByText("Delivered", { exact: true })).toBeVisible();
  await page
    .getByRole("navigation", { name: "WhatsApp", exact: true })
    .getByRole("link", { name: "Approved templates" })
    .click();
  await expect(page).toHaveURL(/whatsappView=templates$/);
  await page.goBack();
  await expect(page).toHaveURL(new RegExp(`whatsappCampaignId=${id}`));
  await expect(page.getByText("Delivered", { exact: true })).toBeVisible();
});
