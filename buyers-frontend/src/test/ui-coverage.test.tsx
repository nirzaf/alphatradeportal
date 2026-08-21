import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider, type Product } from "@alphatrade/shared";
import { CartProvider } from "@/contexts/CartContext";
import { CatalogSidebar } from "@/components/catalog/CatalogSidebar";
import ProductDetailDrawer from "@/components/catalog/ProductDetailDrawer";
import PhoneEnrollmentScreen from "@/components/auth/PhoneEnrollmentScreen";
import ResetPasswordScreen from "@/components/auth/ResetPasswordScreen";

const authMocks = vi.hoisted(() => ({
  sendPhoneOtp: vi.fn().mockResolvedValue(undefined),
  verifyPhoneOtp: vi.fn().mockResolvedValue(undefined),
  refreshUser: vi.fn(),
  logout: vi.fn(),
}));

vi.mock("@alphatrade/shared/auth", () => ({
  authClient: { resetPassword: vi.fn() },
  PASSWORD_MAX_LENGTH: 20,
  PASSWORD_MIN_LENGTH: 8,
  sendPhoneOtp: authMocks.sendPhoneOtp,
  verifyPhoneOtp: authMocks.verifyPhoneOtp,
  useAuth: () => authMocks,
}));

const products: Product[] = [{
  id: 1,
  sku: "TEA",
  name: "Ceylon Tea",
  category: "Beverages",
  pack: "case",
  price: 100,
  stock: 3,
  image: "/tea.png",
  images: ["/tea.png", "/tea-alt.png"],
  min: 1,
}];

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  window.history.replaceState(null, "", "/");
});

describe("buyer UI release coverage", () => {
  it("renders the collapsed catalog shortcuts", () => {
    render(
      <LanguageProvider>
        <CatalogSidebar
          categories={["Beverages"]}
          categoryCounts={{ Beverages: 1 }}
          selectedCategory="All products"
          totalCount={1}
          favoritesCount={0}
          onSelectCategory={vi.fn()}
          inStockOnly={false}
          onToggleInStockOnly={vi.fn()}
          inStockCount={1}
          specialOffersOnly={false}
          onToggleSpecialOffersOnly={vi.fn()}
          offerCount={0}
          onDeliveryPolicy={vi.fn()}
          mobileOpen={false}
          onCloseMobile={vi.fn()}
          collapsed
          onToggleCollapsed={vi.fn()}
          businessContent={{} as never}
        />
      </LanguageProvider>,
    );
    expect(screen.getByRole("button", { name: /All products/i })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Favourites/i })).toBeTruthy();
  });

  it("renders product image navigation and authentication recovery shells", () => {
    render(
      <LanguageProvider>
        <CartProvider products={products}>
          <ProductDetailDrawer product={products[0]} onClose={vi.fn()} />
        </CartProvider>
      </LanguageProvider>,
    );
    expect(screen.getByRole("list", { name: /product images/i })).toBeTruthy();
    fireEvent.click(screen.getByRole("listitem", { name: /Product image 2/i }));

    cleanup();
    render(<LanguageProvider><PhoneEnrollmentScreen /></LanguageProvider>);
    expect(screen.getByRole("link", { name: "ALPHA TRADE CENTRE" })).toBeTruthy();

    cleanup();
    render(<LanguageProvider><ResetPasswordScreen /></LanguageProvider>);
    expect(screen.getByRole("link", { name: /Back to sign in/i })).toBeTruthy();
  });
});
