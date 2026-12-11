import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { BrowserRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider, type PortalData, type User } from "@alphatrade/shared";
import { CartProvider } from "@/contexts/CartContext";
import Header from "@/components/layout/Header";

const useNotificationsMock = vi.hoisted(() => vi.fn(() => ({ data: { unreadCount: 0 } })));

vi.mock("@alphatrade/shared", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@alphatrade/shared")>();
  return { ...actual, useNotifications: useNotificationsMock };
});

vi.mock("@alphatrade/shared/components/common/NotificationMenu", () => ({
  default: ({ triggerRef }: { triggerRef?: { current: HTMLButtonElement | null } }) => (
    <div
      data-testid="notification-menu"
      data-trigger-attached={triggerRef?.current ? "true" : "false"}
    />
  ),
}));

const buyer: User = {
  id: 1,
  email: "buyer@example.test",
  name: "Trade Buyer",
  business_name: "Trade Buyer",
  contact_name: "Trade Buyer",
  phone: "+94770000000",
  phone_verified: true,
  email_verified: true,
  district: "Colombo",
  business_type: "Retail",
  role: "buyer",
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

afterEach(() => {
  cleanup();
  useNotificationsMock.mockReturnValue({ data: { unreadCount: 0 } });
  window.history.replaceState(null, "", "/");
});

describe("Buyer header", () => {
  it.each([
    ["en", "Hi"],
    ["ta", "வணக்கம்"],
    ["si", "ආයුබෝවන්"],
  ] as const)(
    "limits the %s WhatsApp link to the business number and greeting",
    (language, greeting) => {
      window.history.replaceState(null, "", "/?product=123&order=private");
      function header(number: string | null) {
        return (
          <LanguageProvider fixedLanguage={language}>
            <CartProvider products={[]}>
              <Header
                user={buyer}
                portalData={portalData}
                catalogSearch={<input />}
                setCartOpen={vi.fn()}
                setView={vi.fn()}
                onOpenBuyerSection={vi.fn()}
                onFeedback={vi.fn()}
                onLogout={vi.fn()}
                onProfile={vi.fn()}
                businessContent={
                  { delivery_free_threshold: 100000, whatsapp_contact_number: number } as never
                }
              />
            </CartProvider>
          </LanguageProvider>
        );
      }
      const { rerender } = render(header(null), { wrapper: BrowserRouter });
      const contact = () => screen.queryByRole("link", { name: "WhatsApp" });
      expect(contact()).toBeNull();
      rerender(header("+94770000001?text=private"));
      expect(contact()).toBeNull();
      rerender(header("+94770000001"));
      expect(contact()?.getAttribute("href")).toBe(
        `https://wa.me/94770000001?text=${encodeURIComponent(greeting)}`,
      );
      expect(contact()?.getAttribute("rel")).toContain("noreferrer");
      rerender(header(null));
      expect(contact()).toBeNull();
    },
  );

  it("keeps product search out of the global navigation", () => {
    window.history.replaceState(null, "", "/?q=tea&keep=1");
    const setView = vi.fn();
    const onOpenBuyerSection = vi.fn();
    const onFeedback = vi.fn();
    render(
      <LanguageProvider>
        <CartProvider products={[]}>
          <Header
            user={buyer}
            portalData={portalData}
            setCartOpen={vi.fn()}
            setView={setView}
            onOpenBuyerSection={onOpenBuyerSection}
            onFeedback={onFeedback}
            onLogout={vi.fn()}
            onProfile={vi.fn()}
            businessContent={
              {
                delivery_free_threshold: 100000,
                support_mobile_enabled: true,
                support_mobile_number: "+94 77 2049123",
              } as never
            }
          />
        </CartProvider>
      </LanguageProvider>,
      { wrapper: BrowserRouter },
    );

    expect(screen.queryByRole("searchbox", { name: /Search products/ })).toBeNull();

    const catalogLink = screen.getByRole("link", { name: "Catalog" });
    expect(catalogLink.getAttribute("href")).toBe("/?q=tea&keep=1");
    fireEvent.click(catalogLink);

    const ordersLink = screen.getByRole("link", { name: "My orders" });
    expect(ordersLink.getAttribute("href")).toBe("/?q=tea&keep=1&view=buyer&buyerSection=orders");
    const modifiedClick = new MouseEvent("click", {
      bubbles: true,
      cancelable: true,
      ctrlKey: true,
    });
    let routerPreventedNavigation = true;
    document.addEventListener(
      "click",
      (event) => {
        routerPreventedNavigation = event.defaultPrevented;
        // Observe React's handling, then suppress jsdom's unsupported native navigation.
        event.preventDefault();
      },
      { once: true },
    );
    fireEvent(ordersLink, modifiedClick);
    expect(routerPreventedNavigation).toBe(false);
    expect(window.location.search).toBe("?q=tea&keep=1");
    fireEvent.click(ordersLink);
    expect(new URLSearchParams(window.location.search).get("buyerSection")).toBe("orders");

    fireEvent.click(screen.getByRole("button", { name: /Trade Buyer/ }));
    const menu = screen.getByRole("menu");
    fireEvent.click(within(menu).getByRole("menuitem", { name: "Overview" }));
    expect(new URLSearchParams(window.location.search).get("view")).toBe("buyer");
    expect(new URLSearchParams(window.location.search).has("buyerSection")).toBe(false);
    expect(screen.queryByRole("menu")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: /Trade Buyer/ }));
    fireEvent.click(within(screen.getByRole("menu")).getByRole("menuitem", { name: "My orders" }));
    expect(new URLSearchParams(window.location.search).get("buyerSection")).toBe("orders");

    fireEvent.click(screen.getByRole("button", { name: /Trade Buyer/ }));
    const favouritesLink = within(screen.getByRole("menu")).getByRole("menuitem", {
      name: "Favourites",
    });
    expect(favouritesLink.tagName).toBe("A");
    fireEvent.click(favouritesLink);
    expect(new URLSearchParams(window.location.search).get("buyerSection")).toBe("saved");
    expect(setView).not.toHaveBeenCalled();
    expect(onOpenBuyerSection).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: /Trade Buyer/ }));
    fireEvent.click(
      within(screen.getByRole("menu")).getByRole("menuitem", { name: "Send feedback" }),
    );
    expect(onFeedback).toHaveBeenCalledOnce();
  });

  it("offers portal links to an elevated Super Admin", () => {
    const superAdmin = { ...buyer, role: "super_admin" as const };
    render(
      <LanguageProvider>
        <CartProvider products={[]}>
          <Header
            user={superAdmin}
            portalData={portalData}
            setCartOpen={vi.fn()}
            setView={vi.fn()}
            onOpenBuyerSection={vi.fn()}
            onFeedback={vi.fn()}
            onLogout={vi.fn()}
            onProfile={vi.fn()}
            businessContent={{ delivery_free_threshold: 100000 } as never}
          />
        </CartProvider>
      </LanguageProvider>,
      { wrapper: BrowserRouter },
    );

    fireEvent.click(screen.getByRole("button", { name: /Trade Buyer/ }));
    const menu = screen.getByRole("menu");
    expect(within(menu).getByRole("menuitem", { name: "ADMIN CONSOLE" }).getAttribute("href")).toBe(
      "http://localhost:5174",
    );
    expect(
      within(menu).getByRole("menuitem", { name: "SUPER ADMIN PORTAL" }).getAttribute("href"),
    ).toBe("http://localhost:5175");
  });

  it("exposes the unread count and restores account focus on Escape", async () => {
    useNotificationsMock.mockReturnValue({ data: { unreadCount: 12 } });
    render(
      <LanguageProvider>
        <CartProvider products={[]}>
          <Header
            user={buyer}
            portalData={{ ...portalData, unreadNotifications: 12 }}
            setCartOpen={vi.fn()}
            setView={vi.fn()}
            onOpenBuyerSection={vi.fn()}
            onFeedback={vi.fn()}
            onLogout={vi.fn()}
            onProfile={vi.fn()}
            businessContent={{ delivery_free_threshold: 100000 } as never}
          />
        </CartProvider>
      </LanguageProvider>,
      { wrapper: BrowserRouter },
    );

    const notifications = screen.getByRole("button", { name: "Notifications (12)" });
    expect(notifications.getAttribute("aria-controls")).toBe("notification-menu-1");
    expect(screen.getByText("9+").getAttribute("aria-hidden")).toBe("true");

    const accountTrigger = screen.getByRole("button", { name: /Trade Buyer/ });
    fireEvent.click(accountTrigger);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(document.activeElement).toBe(accountTrigger);

    fireEvent.click(notifications);
    const panel = await screen.findByTestId("notification-menu");
    expect(panel.getAttribute("data-trigger-attached")).toBe("true");
  });

  it("pushes navigation history and preserves catalog filters when returning through the brand link", async () => {
    window.history.replaceState(null, "", "/?category=Rice&keep=1");
    render(
      <LanguageProvider>
        <CartProvider products={[]}>
          <Header
            user={buyer}
            portalData={portalData}
            setCartOpen={vi.fn()}
            setView={vi.fn()}
            onOpenBuyerSection={vi.fn()}
            onLogout={vi.fn()}
            onProfile={vi.fn()}
            businessContent={{ delivery_free_threshold: 100000 } as never}
          />
        </CartProvider>
      </LanguageProvider>,
      { wrapper: BrowserRouter },
    );
    fireEvent.click(screen.getByRole("link", { name: "My orders" }));
    expect(new URLSearchParams(window.location.search).get("buyerSection")).toBe("orders");
    window.history.back();
    await waitFor(() => expect(window.location.search).toBe("?category=Rice&keep=1"));
    window.history.forward();
    await waitFor(() =>
      expect(new URLSearchParams(window.location.search).get("buyerSection")).toBe("orders"),
    );
    fireEvent.click(screen.getByRole("link", { name: "ALPHA TRADE CENTRE" }));
    expect(window.location.search).toBe("?category=Rice&keep=1");
  });
});
