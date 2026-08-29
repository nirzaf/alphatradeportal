import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import NotificationMenu from "../src/components/common/NotificationMenu";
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

function LanguageProvider({ children }: { children: ReactNode }) {
  return (
    <BaseLanguageProvider>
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

  it("renders persisted staff notifications, marks them read, and routes to the order workspace", async () => {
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
    expect(handleNavigate).toHaveBeenCalledWith(
      expect.stringContaining("orderSearch=AT-0000000007"),
    );
    expect(handleRefresh).toHaveBeenCalled();
  });

  it("opens the exact order details route when a buyer clicks an order notification", async () => {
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
          portalData={mockPortalDataEmpty}
          onClose={handleClose}
          onNavigate={handleNavigate}
        />
      </LanguageProvider>,
    );

    fireEvent.click(
      await screen.findByRole("button", { name: /Order AT-77453E224E is now dispatched/i }),
    );

    await waitFor(() => expect(markNotificationRead).toHaveBeenCalledWith(601));
    expect(handleNavigate).toHaveBeenCalledWith(
      "view=buyer&buyerSection=orders&buyerOrder=AT-77453E224E",
    );
    expect(handleClose).toHaveBeenCalled();
  });

  it("routes a completed image enhancement notification to the media inspector", async () => {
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
    expect(handleNavigate).toHaveBeenCalledWith("section=media&mediaAssetId=42");
    expect(handleClose).toHaveBeenCalled();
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
    expect(handleNavigate).toHaveBeenCalledWith(expect.stringContaining("section=buyers"));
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
    expect(handleNavigate).toHaveBeenCalledWith(expect.stringContaining("section=orders"));
  });

  it("renders empty state when there are no approval requests for staff", () => {
    const handleClose = vi.fn();

    render(
      <LanguageProvider>
        <NotificationMenu
          user={mockAdminUser}
          portalData={mockPortalDataEmpty}
          onClose={handleClose}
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
        />
      </LanguageProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(handleClose).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(window, { key: "Escape" });
    expect(handleClose).toHaveBeenCalledTimes(2);
  });
});
