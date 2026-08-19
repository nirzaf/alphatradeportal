import { cleanup, fireEvent, render, screen } from "@testing-library/react";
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

describe("Header catalog search", () => {
  it("switches from Dashboard to Catalog before applying the search query", () => {
    const setView = vi.fn();
    const onSearchChange = vi.fn();

    render(
      <LanguageProvider>
        <CartProvider products={[]}>
          <Header
            user={buyer}
            portalData={portalData}
            setCartOpen={vi.fn()}
            view="buyer"
            setView={setView}
            onLogout={vi.fn()}
            onProfile={vi.fn()}
            searchQuery=""
            onSearchChange={onSearchChange}
            businessContent={{
              delivery_free_threshold: 100000,
              support_mobile_enabled: true,
              support_mobile_number: "+94 77 2049123",
            } as never}
          />
        </CartProvider>
      </LanguageProvider>,
    );

    fireEvent.change(screen.getByRole("textbox", { name: /Search products/ }), {
      target: { value: "Ceylon tea" },
    });

    expect(setView).toHaveBeenCalledWith("catalog");
    expect(onSearchChange).toHaveBeenCalledWith("Ceylon tea");
    expect(setView.mock.invocationCallOrder[0]).toBeLessThan(
      onSearchChange.mock.invocationCallOrder[0],
    );
  });
});
