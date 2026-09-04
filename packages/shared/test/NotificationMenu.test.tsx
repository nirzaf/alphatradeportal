import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import NotificationMenu from "../src/components/common/NotificationMenu";
import { notificationMenuId } from "../src/api/notification-menu";
import QueryProvider from "../src/query/QueryProvider";
import { LanguageProvider as BaseLanguageProvider } from "../src/i18n";
import type { PortalData, User } from "../src/types";

const { getNotifications, markNotificationRead } = vi.hoisted(() => ({
  getNotifications: vi.fn(),
  markNotificationRead: vi.fn(),
}));

vi.mock("../src/api/notifications", () => ({
  getNotifications,
  markNotificationRead,
}));

function LanguageProvider({
  children,
  language,
}: {
  children: ReactNode;
  language?: "en" | "si" | "ta";
}) {
  return (
    <BaseLanguageProvider fixedLanguage={language}>
      <QueryProvider>{children}</QueryProvider>
    </BaseLanguageProvider>
  );
}

const mockAdminUser: User = {
  id: 1,
  email: "admin@alphatrade.lk",
  name: "System Administrator",
  business_name: "ALPHA TRADE CENTRE",
  contact_name: "Administrator",
  phone: "+94771234567",
  phone_verified: true,
  email_verified: true,
  district: "Colombo",
  business_type: "Wholesale",
  role: "admin",
  status: "active",
  language_preference: "en",
};

const mockPortalDataWithPending: PortalData = {
  products: [],
  categories: [],
  retention: [],
  userRetention: [
    {
      id: 101,
      business: "City Grocers",
      contact: "Kamal Perera",
      status: "pending",
      orders: 0,
      lastActive: "2026-08-16T12:00:00Z",
      retention7: 0,
      retention30: 0,
      retention90: 0,
    },
  ],
  orders: [
    {
      id: "ORD-991",
      date: "2026-08-16",
      items: 4,
      amount: 45000,
      status: "processing",
    },
  ],
  stats: null,
  unreadNotifications: 0,
};

const mockPortalDataEmpty: PortalData = {
  products: [],
  categories: [],
  retention: [],
  userRetention: [],
  orders: [],
  stats: null,
  unreadNotifications: 0,
};

const mockBuyerUser: User = {
  ...mockAdminUser,
  id: 2,
  email: "buyer@example.test",
  name: "Trade Buyer",
  role: "buyer",
};

describe("NotificationMenu", () => {
  afterEach(() => {
    cleanup();
    getNotifications.mockReset().mockResolvedValue({ notifications: [], unreadCount: 0 });
    markNotificationRead.mockReset().mockResolvedValue({ ok: true });
  });

  it("uses a stable user-scoped menu id", () => {
    expect(notificationMenuId(42)).toBe("notification-menu-42");
  });

  it.each(["ta", "si"] as const)(
    "uses server fallback text for unknown dynamic translation keys in %s",
    async (language) => {
      getNotifications.mockResolvedValueOnce({
        notifications: [
          {
            id: 609,
            type: "order_status",
            title: "Future notification title",
            body: "Future notification body",
            title_key: "notificationFutureTitle",
            body_key: "notificationFutureBody",
            variables: { orderNumber: "AT-900" },
            entity_type: "order",
            entity_id: "AT-900",
            read: false,
            created_at: "2026-08-19T07:00:00Z",
          },
        ],
        unreadCount: 1,
      });

      render(
        <LanguageProvider language={language}>
          <NotificationMenu
            user={mockBuyerUser}
            portalData={mockPortalDataEmpty}
            onClose={vi.fn()}
            onNavigate={vi.fn()}
          />
        </LanguageProvider>,
      );

      expect(await screen.findByText("Future notification title")).toBeTruthy();
      expect(screen.getByText("Future notification body")).toBeTruthy();
      expect(screen.queryByText(/\[missing:/)).toBeNull();
    },
  );

  it("localizes known dynamic keys and preserves interpolation values", async () => {
    getNotifications.mockResolvedValueOnce({
      notifications: [
        {
          id: 610,
          type: "order_status",
          title: "Order AT-900 rejected",
          body: "Your order was not approved. Reason: payment review.",
          title_key: "notificationOrderRejectedTitle",
          body_key: "notificationOrderRejectedBody",
          variables: { orderNumber: "AT-900", reason: "payment review" },
          entity_type: "order",
          entity_id: "AT-900",
          read: false,
          created_at: "2026-08-19T07:00:00Z",
        },
      ],
      unreadCount: 1,
    });

    render(
      <LanguageProvider language="si">
        <NotificationMenu
          user={mockBuyerUser}
          portalData={mockPortalDataEmpty}
          onClose={vi.fn()}
          onNavigate={vi.fn()}
        />
      </LanguageProvider>,
    );

    expect(await screen.findByText("AT-900 ඇණවුම ප්‍රතික්ෂේප කර ඇත")).toBeTruthy();
    expect(screen.getByText("ඔබගේ ඇණවුම අනුමත නොවීය. හේතුව: payment review")).toBeTruthy();
    expect(screen.queryByText(/\[missing:/)).toBeNull();
  });

  it("[NAV-NOTIFY-001] renders persisted staff notifications, marks them read, and routes to the order workspace", async () => {
    getNotifications.mockResolvedValueOnce({
      notifications: [
        {
          id: 501,
          type: "new_order",
          title: "New order AT-0000000007",
          body: "A buyer submitted a new order.",
          entity_type: "order",
          entity_id: "AT-0000000007",
          read: false,
          created_at: "2026-08-19T07:00:00Z",
        },
      ],
      unreadCount: 1,
    });
    const handleNavigate = vi.fn();
    const handleRefresh = vi.fn();

    render(
      <LanguageProvider>
        <NotificationMenu
          user={mockAdminUser}
          portalData={mockPortalDataEmpty}
          onClose={vi.fn()}
          onNavigate={handleNavigate}
          onRefresh={handleRefresh}
        />
      </LanguageProvider>,
    );

    fireEvent.click(screen.getByText("Activity"));
    expect(await screen.findByText("New order AT-0000000007")).toBeTruthy();
    fireEvent.click(screen.getByText("New order AT-0000000007"));

    await waitFor(() => expect(markNotificationRead).toHaveBeenCalledWith(501));
    expect(handleNavigate).toHaveBeenCalledWith({
      kind: "order",
      orderNumber: "AT-0000000007",
    });
    expect(handleRefresh).toHaveBeenCalled();
  });

  it("[NAV-BUYER-012] opens the exact order details route when a buyer clicks an order notification", async () => {
    getNotifications.mockResolvedValueOnce({
      notifications: [
        {
          id: 601,
          type: "order_status",
          title: "Order AT-77453E224E is now dispatched",
          body: "Your order is on the way.",
          entity_type: "order",
          entity_id: "AT-77453E224E",
          read: false,
          created_at: "2026-08-19T07:00:00Z",
        },
      ],
      unreadCount: 1,
    });
    const handleNavigate = vi.fn();
    const handleClose = vi.fn();

    render(
      <LanguageProvider>
        <NotificationMenu
          user={mockBuyerUser}
          portalData={mockPortalDataWithPending}
          onClose={handleClose}
          onNavigate={handleNavigate}
        />
      </LanguageProvider>,
    );

    fireEvent.click(
      await screen.findByRole("button", { name: /Order AT-77453E224E is now dispatched/i }),
    );

    await waitFor(() => expect(markNotificationRead).toHaveBeenCalledWith(601));
    expect(handleNavigate).toHaveBeenCalledWith({
      kind: "order",
      orderNumber: "AT-77453E224E",
    });
    expect(handleClose).toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: /View all orders/i }));
    expect(handleNavigate).toHaveBeenLastCalledWith({ kind: "order", orderNumber: "ORD-991" });
  });

  it("[NAV-NOTIFY-001] routes a buyer notification to the buyer destination", async () => {
    getNotifications.mockResolvedValueOnce({
      notifications: [
        {
          id: 607,
          type: "buyer_status",
          title: "Buyer account update",
          body: "Your buyer account was updated.",
          entity_type: "buyer",
          entity_id: "101",
          read: false,
          created_at: "2026-08-19T07:00:00Z",
        },
      ],
      unreadCount: 1,
    });
    const handleNavigate = vi.fn();

    render(
      <LanguageProvider>
        <NotificationMenu
          user={mockBuyerUser}
          portalData={mockPortalDataEmpty}
          onClose={vi.fn()}
          onNavigate={handleNavigate}
        />
      </LanguageProvider>,
    );

    fireEvent.click(await screen.findByRole("button", { name: /Buyer account update/i }));
    await waitFor(() => expect(markNotificationRead).toHaveBeenCalledWith(607));
    expect(handleNavigate).toHaveBeenCalledWith({ kind: "buyer", buyerId: 101 });
  });

  it("[NAV-NOTIFY-003] restores an unread notification when marking it read fails", async () => {
    getNotifications.mockResolvedValueOnce({
      notifications: [
        {
          id: 608,
          type: "order_status",
          title: "Order could not be updated",
          body: "Please try again.",
          entity_type: "order",
          entity_id: "ORD-FAIL",
          read: false,
          created_at: "2026-08-19T07:00:00Z",
        },
      ],
      unreadCount: 1,
    });
    markNotificationRead.mockRejectedValueOnce(new Error("network error"));
    const handleNavigate = vi.fn();

    render(
      <LanguageProvider>
        <NotificationMenu
          user={mockBuyerUser}
          portalData={mockPortalDataEmpty}
          onClose={vi.fn()}
          onNavigate={handleNavigate}
        />
      </LanguageProvider>,
    );

    fireEvent.click(await screen.findByRole("button", { name: /Order could not be updated/i }));
    await waitFor(() => expect(markNotificationRead).toHaveBeenCalledWith(608));
    expect(handleNavigate).not.toHaveBeenCalled();
    expect(screen.getByText("Order could not be updated")).toBeTruthy();
  });

  it("[NAV-NOTIFY-004] routes a completed image enhancement notification to the media inspector and closes once", async () => {
    getNotifications.mockResolvedValueOnce({
      notifications: [
        {
          id: 602,
          type: "image_enhancement_ready",
          title: "Enhanced image ready for review",
          body: "The image is ready to compare.",
          entity_type: "media_asset",
          entity_id: "42",
          read: false,
          created_at: "2026-08-19T07:00:00Z",
        },
      ],
      unreadCount: 1,
    });
    const handleNavigate = vi.fn();
    const handleClose = vi.fn();

    render(
      <LanguageProvider>
        <NotificationMenu
          user={mockAdminUser}
          portalData={mockPortalDataEmpty}
          onClose={handleClose}
          onNavigate={handleNavigate}
        />
      </LanguageProvider>,
    );

    fireEvent.click(screen.getByText("Activity"));
    fireEvent.click(
      await screen.findByRole("button", { name: /Enhanced image ready for review/i }),
    );

    await waitFor(() => expect(markNotificationRead).toHaveBeenCalledWith(602));
    expect(handleNavigate).toHaveBeenCalledWith({ kind: "mediaAsset", assetId: 42 });
    expect(handleClose).toHaveBeenCalled();
  });

  it("[NAV-NOTIFY-001] emits typed feedback and product-image destinations", async () => {
    getNotifications.mockResolvedValueOnce({
      notifications: [
        {
          id: 603,
          type: "feedback_created",
          title: "New feedback",
          body: "A buyer left feedback.",
          entity_type: "feedback",
          entity_id: "42",
          read: false,
          created_at: "2026-08-19T07:00:00Z",
        },
        {
          id: 604,
          type: "image_enhancement_ready",
          title: "Product image ready",
          body: "Review the product image.",
          entity_type: "product_image",
          entity_id: "19",
          read: false,
          created_at: "2026-08-19T07:01:00Z",
        },
      ],
      unreadCount: 2,
    });
    const handleNavigate = vi.fn();
    const handleClose = vi.fn();

    render(
      <LanguageProvider>
        <NotificationMenu
          user={mockAdminUser}
          portalData={mockPortalDataEmpty}
          onClose={handleClose}
          onNavigate={handleNavigate}
        />
      </LanguageProvider>,
    );

    fireEvent.click(screen.getByText("Activity"));
    fireEvent.click(await screen.findByRole("button", { name: /New feedback/ }));
    await waitFor(() => expect(markNotificationRead).toHaveBeenCalledWith(603));
    expect(handleNavigate).toHaveBeenCalledWith({ kind: "feedback", feedbackId: 42 });

    fireEvent.click(await screen.findByRole("button", { name: /Product image ready/ }));
    await waitFor(() => expect(markNotificationRead).toHaveBeenCalledWith(604));
    expect(handleNavigate).toHaveBeenCalledWith({ kind: "productImage", productId: 19 });
    expect(handleClose).toHaveBeenCalledTimes(2);
  });

  it("[NAV-NOTIFY-002] marks malformed numeric entities read without navigating", async () => {
    getNotifications.mockResolvedValueOnce({
      notifications: [
        {
          id: 605,
          type: "image_enhancement_ready",
          title: "Image ready",
          body: "Review the image.",
          entity_type: "media_asset",
          entity_id: "-3",
          read: false,
          created_at: "2026-08-19T07:00:00Z",
        },
      ],
      unreadCount: 1,
    });
    const handleNavigate = vi.fn();
    const handleClose = vi.fn();

    render(
      <LanguageProvider>
        <NotificationMenu
          user={mockAdminUser}
          portalData={mockPortalDataEmpty}
          onClose={handleClose}
          onNavigate={handleNavigate}
        />
      </LanguageProvider>,
    );

    fireEvent.click(screen.getByText("Activity"));
    fireEvent.click(await screen.findByRole("button", { name: /Image ready/ }));
    await waitFor(() => expect(markNotificationRead).toHaveBeenCalledWith(605));
    expect(handleNavigate).not.toHaveBeenCalled();
    expect(handleClose).not.toHaveBeenCalled();
  });

  it("[NAV-NOTIFY-004] marks campaigns read without navigating", async () => {
    getNotifications.mockResolvedValueOnce({
      notifications: [
        {
          id: 606,
          type: "campaign",
          title: "New campaign",
          body: "A new campaign is available.",
          entity_type: "campaign",
          entity_id: "campaign-1",
          read: false,
          created_at: "2026-08-19T07:00:00Z",
        },
      ],
      unreadCount: 1,
    });
    const handleNavigate = vi.fn();
    const handleClose = vi.fn();

    render(
      <LanguageProvider>
        <NotificationMenu
          user={mockBuyerUser}
          portalData={mockPortalDataEmpty}
          onClose={handleClose}
          onNavigate={handleNavigate}
        />
      </LanguageProvider>,
    );

    fireEvent.click(await screen.findByRole("button", { name: /New campaign/ }));
    await waitFor(() => expect(markNotificationRead).toHaveBeenCalledWith(606));
    expect(handleNavigate).not.toHaveBeenCalled();
    expect(handleClose).not.toHaveBeenCalled();
  });

  it("renders pending approval requests for staff users and allows navigation", () => {
    const handleClose = vi.fn();
    const handleNavigate = vi.fn();

    render(
      <LanguageProvider>
        <NotificationMenu
          user={mockAdminUser}
          portalData={mockPortalDataWithPending}
          onClose={handleClose}
          onNavigate={handleNavigate}
        />
      </LanguageProvider>,
    );

    expect(screen.getByText("ADMIN ALERTS")).toBeTruthy();
    expect(screen.getByText("City Grocers")).toBeTruthy();
    expect(screen.getByText("Kamal Perera")).toBeTruthy();
    expect(screen.getByText("Pending review")).toBeTruthy();

    fireEvent.click(screen.getByText("Review"));
    expect(handleNavigate).toHaveBeenCalledWith({
      kind: "buyer",
      buyerId: 101,
      search: "City Grocers",
      status: "pending",
    });

    fireEvent.click(screen.getByRole("button", { name: /Review approvals/i }));
    expect(handleNavigate).toHaveBeenLastCalledWith({
      kind: "buyer",
      buyerId: 101,
      search: "City Grocers",
      status: "pending",
    });
  });

  it("includes email-unverified buyers in staff pending approvals", () => {
    render(
      <LanguageProvider>
        <NotificationMenu
          user={mockAdminUser}
          portalData={{
            ...mockPortalDataEmpty,
            userRetention: [
              {
                ...mockPortalDataWithPending.userRetention[0],
                id: 102,
                business: "Email Verification Buyer",
                status: "email_unverified",
              },
            ],
          }}
          onClose={vi.fn()}
          onNavigate={vi.fn()}
        />
      </LanguageProvider>,
    );

    expect(screen.getByText("Email Verification Buyer")).toBeTruthy();
    expect(screen.getByRole("tab", { name: /Approvals 1/i })).toBeTruthy();
  });

  it("switches to activity tab in staff mode", () => {
    const handleClose = vi.fn();
    const handleNavigate = vi.fn();

    render(
      <LanguageProvider>
        <NotificationMenu
          user={mockAdminUser}
          portalData={mockPortalDataWithPending}
          onClose={handleClose}
          onNavigate={handleNavigate}
        />
      </LanguageProvider>,
    );

    fireEvent.click(screen.getByText("Activity"));
    expect(screen.getByText("Order #ORD-991")).toBeTruthy();
    expect(screen.getByText("processing")).toBeTruthy();

    fireEvent.click(screen.getByText("Order #ORD-991"));
    expect(handleNavigate).toHaveBeenCalledWith({ kind: "order", orderNumber: "ORD-991" });
  });

  it("renders empty state when there are no approval requests for staff", () => {
    const handleClose = vi.fn();

    render(
      <LanguageProvider>
        <NotificationMenu
          user={mockAdminUser}
          portalData={mockPortalDataEmpty}
          onClose={handleClose}
          onNavigate={vi.fn()}
        />
      </LanguageProvider>,
    );

    expect(screen.getByText("ADMIN ALERTS")).toBeTruthy();
    expect(screen.getByText("All caught up")).toBeTruthy();
    expect(
      screen.getByText(
        "New buyer registration requests will appear here for verification and approval.",
      ),
    ).toBeTruthy();
  });

  it("closes when close button or escape is pressed", () => {
    const handleClose = vi.fn();

    render(
      <LanguageProvider>
        <NotificationMenu
          user={mockAdminUser}
          portalData={mockPortalDataEmpty}
          onClose={handleClose}
          onNavigate={vi.fn()}
        />
      </LanguageProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(handleClose).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(window, { key: "Escape" });
    expect(handleClose).toHaveBeenCalledTimes(2);
  });

  it("uses a named non-modal region, roving tabs, and restores focus only for dismissal", async () => {
    const trigger = document.createElement("button");
    trigger.textContent = "Notifications";
    document.body.appendChild(trigger);
    const triggerRef = { current: trigger };
    const handleClose = vi.fn();

    render(
      <LanguageProvider>
        <NotificationMenu
          user={mockAdminUser}
          portalData={mockPortalDataEmpty}
          onClose={handleClose}
          onNavigate={vi.fn()}
          triggerRef={triggerRef}
        />
      </LanguageProvider>,
    );

    expect(screen.getByRole("region")).toBeTruthy();
    const tabs = screen.getAllByRole("tab");
    expect(tabs[0].getAttribute("aria-controls")).toBeTruthy();
    expect(tabs[0].getAttribute("tabindex")).toBe("0");
    expect(tabs[1].getAttribute("tabindex")).toBe("-1");

    tabs[0].focus();
    fireEvent.keyDown(tabs[0], { key: "ArrowRight" });
    await waitFor(() => expect(document.activeElement).toBe(tabs[1]));
    expect(tabs[1].getAttribute("aria-selected")).toBe("true");

    fireEvent.keyDown(window, { key: "Escape" });
    expect(handleClose).toHaveBeenCalledOnce();
    expect(document.activeElement).toBe(trigger);
    trigger.remove();
  });

  it("supports keyboard movement across staff and buyer tabs and closes on outside interaction", async () => {
    const trigger = document.createElement("button");
    document.body.appendChild(trigger);
    const triggerRef = { current: trigger };
    const handleClose = vi.fn();

    render(
      <LanguageProvider>
        <NotificationMenu
          user={mockAdminUser}
          portalData={mockPortalDataEmpty}
          onClose={handleClose}
          onNavigate={vi.fn()}
          triggerRef={triggerRef}
        />
      </LanguageProvider>,
    );

    const staffTabs = screen.getAllByRole("tab");
    staffTabs[1].focus();
    fireEvent.keyDown(staffTabs[1], { key: "ArrowLeft" });
    await waitFor(() => expect(document.activeElement).toBe(staffTabs[0]));
    fireEvent.keyDown(staffTabs[0], { key: "End" });
    await waitFor(() => expect(document.activeElement).toBe(staffTabs[1]));

    fireEvent.mouseDown(document.body);
    expect(handleClose).toHaveBeenCalledOnce();

    cleanup();
    handleClose.mockReset();
    render(
      <LanguageProvider>
        <NotificationMenu
          user={mockBuyerUser}
          portalData={mockPortalDataEmpty}
          onClose={handleClose}
          onNavigate={vi.fn()}
          triggerRef={triggerRef}
        />
      </LanguageProvider>,
    );

    const buyerTabs = screen.getAllByRole("tab");
    buyerTabs[1].focus();
    fireEvent.keyDown(buyerTabs[1], { key: "ArrowLeft" });
    await waitFor(() => expect(document.activeElement).toBe(buyerTabs[0]));
    fireEvent.keyDown(buyerTabs[0], { key: "Home" });
    expect(document.activeElement).toBe(buyerTabs[0]);

    fireEvent.keyDown(window, { key: "Escape" });
    expect(handleClose).toHaveBeenCalledOnce();
    expect(document.activeElement).toBe(trigger);
    trigger.remove();
  });
});
