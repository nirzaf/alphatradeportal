import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  LanguageProvider,
  type BusinessContent,
  type PortalData,
  type Product,
  type User,
} from "@alphatrade/shared";
import { BrowserRouter } from "react-router-dom";
import { CartProvider } from "@/contexts/CartContext";
import { CatalogSidebar } from "@/components/catalog/CatalogSidebar";
import ProductDetailDrawer from "@/components/catalog/ProductDetailDrawer";
import BuyerDashboard from "@/components/dashboard/buyer/BuyerDashboard";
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

const buyerUser: Pick<User, "name"> & Partial<Pick<User, "role">> = {
  name: "Trade Buyer",
  role: "buyer",
};
const buyerPortalData: PortalData = {
  products: [],
  categories: [],
  retention: [],
  userRetention: [],
  orders: [],
  stats: null,
  unreadNotifications: 0,
};
const buyerBusinessContent = {} as BusinessContent;
const savedProduct: Product = {
  ...products[0],
  id: 75,
  name: "Saved product 75",
  localized: {
    ta: { name: "சேமித்த தேநீர்" },
    si: { name: "සුරැකි තේ" },
  },
  categoryLocalized: {
    en: "Beverages",
    ta: "பானங்கள்",
    si: "පාන වර්ග",
  },
};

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

  it("[NAV-BUYER-011] renders saved-product loading and error states", () => {
    window.history.replaceState(null, "", "/?buyerSection=saved");
    render(
      <BrowserRouter>
        <BuyerDashboard
          user={buyerUser}
          portalData={buyerPortalData}
          isFetching={false}
          setView={vi.fn()}
          setTrackingOrder={vi.fn()}
          businessContent={buyerBusinessContent}
          favoriteIds={[75]}
          favoriteProducts={[]}
          favoriteProductsLoading
        />
      </BrowserRouter>,
      { wrapper: LanguageProvider },
    );
    expect(screen.getByRole("status")).toBeTruthy();

    cleanup();
    window.history.replaceState(null, "", "/?buyerSection=saved");
    render(
      <BrowserRouter>
        <BuyerDashboard
          user={buyerUser}
          portalData={buyerPortalData}
          isFetching={false}
          setView={vi.fn()}
          setTrackingOrder={vi.fn()}
          businessContent={buyerBusinessContent}
          favoriteIds={[75]}
          favoriteProducts={[]}
          favoriteProductsError
        />
      </BrowserRouter>,
      { wrapper: LanguageProvider },
    );
    expect(screen.getByRole("alert")).toBeTruthy();
  });

  it("[NAV-BUYER-009] renders empty and populated saved products", () => {
    window.history.replaceState(null, "", "/?buyerSection=saved");
    const setView = vi.fn();
    render(
      <BrowserRouter>
        <BuyerDashboard
          user={buyerUser}
          portalData={buyerPortalData}
          isFetching={false}
          setView={setView}
          setTrackingOrder={vi.fn()}
          businessContent={buyerBusinessContent}
        />
      </BrowserRouter>,
      { wrapper: LanguageProvider },
    );
    expect(screen.getByText("No saved products")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Browse catalog/i }));
    expect(setView).toHaveBeenCalledWith("catalog");

    cleanup();
    window.history.replaceState(null, "", "/?buyerSection=saved");
    const onOpenProduct = vi.fn();
    render(
      <BrowserRouter>
        <BuyerDashboard
          user={buyerUser}
          portalData={buyerPortalData}
          isFetching={false}
          setView={vi.fn()}
          setTrackingOrder={vi.fn()}
          businessContent={buyerBusinessContent}
          favoriteIds={[savedProduct.id]}
          favoriteProducts={[savedProduct]}
          onOpenProduct={onOpenProduct}
        />
      </BrowserRouter>,
      { wrapper: LanguageProvider },
    );
    fireEvent.click(screen.getByRole("button", { name: /Product details: Saved product 75/i }));
    expect(onOpenProduct).toHaveBeenCalledWith(savedProduct);

    cleanup();
    window.history.replaceState(null, "", "/?buyerSection=saved");
    render(
      <BrowserRouter>
        <BuyerDashboard
          user={buyerUser}
          portalData={buyerPortalData}
          isFetching={false}
          setView={vi.fn()}
          setTrackingOrder={vi.fn()}
          businessContent={buyerBusinessContent}
          favoriteIds={[savedProduct.id]}
          favoriteProducts={[]}
        />
      </BrowserRouter>,
      { wrapper: LanguageProvider },
    );
    expect(screen.getByText(/Unable to load catalog products/)).toBeTruthy();
  });

  it.each([
    { language: "ta" as const, name: "சேமித்த தேநீர்", category: "பானங்கள்" },
    { language: "si" as const, name: "සුරැකි තේ", category: "පාන වර්ග" },
  ])(
    "[NAV-BUYER-010] localizes saved product cards ($language)",
    ({ language, name, category }) => {
      window.history.replaceState(null, "", "/?buyerSection=saved");
      const onOpenProduct = vi.fn();
      render(
        <BrowserRouter>
          <BuyerDashboard
            user={buyerUser}
            portalData={buyerPortalData}
            isFetching={false}
            setView={vi.fn()}
            setTrackingOrder={vi.fn()}
            businessContent={buyerBusinessContent}
            favoriteIds={[savedProduct.id]}
            favoriteProducts={[savedProduct]}
            onOpenProduct={onOpenProduct}
          />
        </BrowserRouter>,
        {
          wrapper: ({ children }) => (
            <LanguageProvider fixedLanguage={language}>{children}</LanguageProvider>
          ),
        },
      );

      expect(screen.getByText(name)).toBeTruthy();
      expect(screen.getByText(category)).toBeTruthy();
      const productButton = screen.getByRole("button", { name: new RegExp(name) });
      expect(productButton).toBeTruthy();
      fireEvent.click(productButton);
      expect(onOpenProduct).toHaveBeenCalledWith(savedProduct);
      expect(screen.queryByText("Saved product 75")).toBeNull();
    },
  );

  it("keeps a localized saved-product name when its category falls back to English", () => {
    window.history.replaceState(null, "", "/?buyerSection=saved");
    const fallbackProduct: Product = {
      ...savedProduct,
      categoryLocalized: { en: "Beverages" },
    };
    render(
      <BrowserRouter>
        <BuyerDashboard
          user={buyerUser}
          portalData={buyerPortalData}
          isFetching={false}
          setView={vi.fn()}
          setTrackingOrder={vi.fn()}
          businessContent={buyerBusinessContent}
          favoriteIds={[fallbackProduct.id]}
          favoriteProducts={[fallbackProduct]}
          onOpenProduct={vi.fn()}
        />
      </BrowserRouter>,
      {
        wrapper: ({ children }) => (
          <LanguageProvider fixedLanguage="ta">{children}</LanguageProvider>
        ),
      },
    );

    expect(screen.getByText("சேமித்த தேநீர்")).toBeTruthy();
    expect(screen.getByText("Beverages")).toBeTruthy();
    expect(screen.queryByText("Saved product 75")).toBeNull();
  });
});
