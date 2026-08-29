import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider, type Product } from "@alphatrade/shared";
import { CartProvider } from "@/contexts/CartContext";
import { CatalogSidebar } from "@/components/catalog/CatalogSidebar";
import ProductDetailDrawer from "@/components/catalog/ProductDetailDrawer";
import PhoneEnrollmentScreen from "@/components/auth/PhoneEnrollmentScreen";
import ResetPasswordScreen from "@/components/auth/ResetPasswordScreen";
import AdminRedirectScreen from "@/components/auth/AdminRedirectScreen";
import PromoBanner from "@/components/catalog/PromoBanner";
import DeliveryPolicyModal from "@/components/common/DeliveryPolicyModal";
import SupplierAssuranceModal from "@/components/common/SupplierAssuranceModal";

const authMocks = vi.hoisted(() => ({
  sendPhoneOtp: vi.fn().mockResolvedValue(undefined),
  verifyPhoneOtp: vi.fn().mockResolvedValue(undefined),
  refreshUser: vi.fn(),
  logout: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("@alphatrade/shared/auth", () => ({
  authClient: { resetPassword: vi.fn() },
  PASSWORD_MAX_LENGTH: 20,
  PASSWORD_MIN_LENGTH: 8,
  sendPhoneOtp: authMocks.sendPhoneOtp,
  verifyPhoneOtp: authMocks.verifyPhoneOtp,
  useAuth: () => authMocks,
}));

const products: Product[] = [
  {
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
  },
];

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
    render(
      <LanguageProvider>
        <PhoneEnrollmentScreen />
      </LanguageProvider>,
    );
    expect(screen.getByRole("link", { name: "ALPHA TRADE CENTRE" })).toBeTruthy();

    cleanup();
    render(
      <LanguageProvider>
        <ResetPasswordScreen />
      </LanguageProvider>,
    );
    expect(screen.getByRole("link", { name: /Back to sign in/i })).toBeTruthy();
  });

  it("renders safe promotional banner states and the admin redirect sign-out action", () => {
    const onCtaClick = vi.fn();
    const { rerender } = render(
      <LanguageProvider>
        <PromoBanner imageUrl="/promotion.webp" onCtaClick={onCtaClick} />
      </LanguageProvider>,
    );
    expect(screen.getByRole("region", { name: "Special Promotion" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Shop now/i })).toBeNull();

    rerender(
      <LanguageProvider>
        <PromoBanner
          imageUrl="/promotion.webp"
          title="Special tea offer"
          subtitle="This week only"
          ctaText="Browse offers"
          onCtaClick={onCtaClick}
        />
      </LanguageProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: /Browse offers/i }));
    expect(onCtaClick).toHaveBeenCalledOnce();

    cleanup();
    render(
      <LanguageProvider>
        <AdminRedirectScreen />
      </LanguageProvider>,
    );
    expect(screen.getByRole("link", { name: "ADMIN CONSOLE" }).getAttribute("href")).toContain(
      "admin.",
    );
    fireEvent.click(screen.getByRole("button", { name: "Logout" }));
    expect(authMocks.logout).toHaveBeenCalledOnce();
  });

  it("renders and closes the buyer policy dialogs", () => {
    const onClose = vi.fn();
    const content = {
      delivery_enabled: true,
      free_delivery_enabled: true,
      pickup_enabled: true,
      delivery_free_threshold: 100000,
      delivery_headline: "Islandwide delivery",
      delivery_coverage: "Sri Lanka",
      delivery_metro_dispatch: "24 hours",
      delivery_outstation_dispatch: "48 hours",
      delivery_self_pickup: "Available",
      supplier_assurance_description: "Verified",
      warehouse_quality_message: "Inspected",
      damaged_replacement_description: "Replaced",
      batch_traceability_description: "Tracked",
    } as never;
    render(
      <LanguageProvider>
        <DeliveryPolicyModal onClose={onClose} content={content} />
      </LanguageProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Got it" }));
    expect(onClose).toHaveBeenCalledOnce();
    cleanup();
    render(
      <LanguageProvider>
        <SupplierAssuranceModal onClose={onClose} content={content} />
      </LanguageProvider>,
    );
    expect(screen.getByText("Verified")).toBeTruthy();
    fireEvent.click(screen.getAllByRole("button", { name: "Close" }).at(-1)!);
    expect(onClose).toHaveBeenCalledTimes(2);
  });
});
