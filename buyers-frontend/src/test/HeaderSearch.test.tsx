import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider, type PortalData, type User } from "@alphatrade/shared";
import { CartProvider } from "@/contexts/CartContext";
import Header from "@/components/layout/Header";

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

afterEach(cleanup);

describe("Buyer header", () => {
  it("keeps product search out of the global navigation", () => {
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
    );

    expect(screen.queryByRole("searchbox", { name: /Search products/ })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Catalog" }));
    expect(setView).toHaveBeenCalledWith("catalog");

    fireEvent.click(screen.getByRole("button", { name: "My orders" }));
    expect(onOpenBuyerSection).toHaveBeenCalledWith("orders");

    fireEvent.click(screen.getByRole("button", { name: /Trade Buyer/ }));
    const menu = screen.getByRole("menu");
    fireEvent.click(within(menu).getByRole("menuitem", { name: "Overview" }));
    expect(onOpenBuyerSection).toHaveBeenCalledWith("overview");

    fireEvent.click(screen.getByRole("button", { name: /Trade Buyer/ }));
    fireEvent.click(within(screen.getByRole("menu")).getByRole("menuitem", { name: "My orders" }));
    expect(onOpenBuyerSection).toHaveBeenCalledWith("orders");

    fireEvent.click(screen.getByRole("button", { name: /Trade Buyer/ }));
    fireEvent.click(within(screen.getByRole("menu")).getByRole("menuitem", { name: "Favourites" }));
    expect(onOpenBuyerSection).toHaveBeenCalledWith("saved");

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
});
