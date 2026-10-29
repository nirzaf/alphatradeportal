import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider, type PortalData, type User } from "@alphatrade/shared";
import AdminHeader from "@/components/layout/AdminHeader";

const notificationMocks = vi.hoisted(() => ({
  useNotifications: vi.fn(),
}));

vi.mock("@alphatrade/shared", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@alphatrade/shared")>();
  return {
    ...actual,
    useNotifications: notificationMocks.useNotifications,
  };
});

vi.mock("@alphatrade/shared/api", () => ({
  NotificationMenu: () => null,
  notificationMenuId: (userId: number) => `notification-menu-${userId}`,
}));

const user: User = {
  id: 5,
  email: "admin@example.com",
  name: "Admin User",
  business_name: "Alpha Trade",
  contact_name: "Admin User",
  phone: null,
  phone_verified: true,
  email_verified: true,
  role: "admin",
  status: "active",
  language_preference: "en",
};

const portalData: PortalData = {
  products: [],
  categories: [],
  retention: [],
  userRetention: [],
  orders: [],
  stats: null,
  unreadNotifications: 0,
};

afterEach(() => cleanup());

beforeEach(() => {
  notificationMocks.useNotifications.mockReset();
  notificationMocks.useNotifications.mockReturnValue({
    data: {
      notifications: [],
      unreadCount: 1,
      totalCount: 1,
      nextPage: null,
    },
  });
});

describe("AdminHeader notifications", () => {
  it("uses realtime notifications and shows the live unread count while the menu is closed", () => {
    render(
      <LanguageProvider fixedLanguage="en">
        <AdminHeader
          user={user}
          portalData={portalData}
          onLogout={() => undefined}
          onProfile={() => undefined}
          onMenu={() => undefined}
          navOpen={false}
          onNotificationNavigate={() => undefined}
        />
      </LanguageProvider>,
    );

    expect(notificationMocks.useNotifications).toHaveBeenCalledWith(user.id, 20, {
      realtime: true,
      surface: "admin",
      role: "admin",
    });

    const notificationButton = screen.getByRole("button", { name: "Notifications (1)" });
    expect(within(notificationButton).getByText("1")).toBeTruthy();
  });
});

vi.mock("../../../packages/shared/src/hooks/useEffectiveAccess", async () => {
  const { accessFixture } = await import("../../../packages/shared/test/accessFixture");
  return { useEffectiveAccess: () => accessFixture() };
});
