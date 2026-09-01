import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useEffect, type ReactNode } from "react";
import { useSearchParams } from "react-router-dom";
import type { Product } from "@alphatrade/shared";

const activeBuyer = {
  id: 1,
  email: "buyer@example.test",
  name: "Trade Buyer",
  role: "buyer",
  status: "active",
};

const { mockedUseCatalogProduct } = vi.hoisted(() => ({
  mockedUseCatalogProduct: vi.fn(),
}));

const catalogItem = {
  id: 7,
  sku: "SKU-7",
  name: "Catalog item",
  category: "Tea",
  pack: "Case",
  price: 10,
  min: 1,
  images: [],
};
const deepLinkedItem = {
  id: 42,
  sku: "SKU-42",
  name: "Deep-linked tea",
  category: "Tea",
  pack: "Case",
  price: 10,
  min: 1,
  images: [],
};

vi.mock("@/components/layout/Header", () => ({
  default: ({
    onOpenBuyerSection,
    setView,
  }: {
    onOpenBuyerSection: (section: "orders") => void;
    setView: (view: "catalog") => void;
  }) => (
    <>
      <button type="button" onClick={() => onOpenBuyerSection("orders")}>
        Open orders
      </button>
      <button type="button" onClick={() => setView("catalog")}>
        Open catalog
      </button>
    </>
  ),
}));

vi.mock("@/components/catalog/CatalogView", () => {
  function CatalogViewMock({
    onProductClick,
    searchQuery,
    setSearchQuery,
  }: {
    onProductClick: (product: Product) => void;
    searchQuery: string;
    setSearchQuery: (query: string) => void;
  }) {
    const [, setSearchParams] = useSearchParams();

    useEffect(() => {
      setSearchParams(
        (current) => {
          const params = new URLSearchParams(current);
          if (searchQuery) params.set("q", searchQuery);
          else params.delete("q");
          return params.toString() === current.toString() ? current : params;
        },
        { replace: true },
      );
    }, [searchQuery, setSearchParams]);

    return (
      <div data-testid="catalog-view">
        <button
          type="button"
          onClick={() => onProductClick({ id: 7, name: "Catalog item" } as Product)}
        >
          Open product
        </button>
        <input
          aria-label="Search products"
          value={searchQuery}
          onChange={(event) => setSearchQuery(event.target.value)}
        />
      </div>
    );
  }

  return { default: CatalogViewMock };
});
vi.mock("@/components/dashboard/buyer/BuyerDashboard", () => ({
  default: () => <div data-testid="buyer-view" />,
}));
vi.mock("@/components/catalog/CartDrawer", () => ({ default: () => null }));
vi.mock("@/components/catalog/ProductDetailDrawer", () => ({
  default: ({ product, onClose }: { product: { name: string }; onClose: () => void }) => (
    <div>
      <span>{product.name}</span>
      <button type="button" onClick={onClose}>
        Close product
      </button>
    </div>
  ),
}));
vi.mock("@/components/common/DeliveryPolicyModal", () => ({ default: () => null }));
vi.mock("@/components/common/SupplierAssuranceModal", () => ({ default: () => null }));
vi.mock("@/components/common/TrackingDrawer", () => ({ default: () => null }));
vi.mock("@/components/layout/MobileTabBar", () => ({ default: () => null }));

vi.mock("@/contexts/CartContext", () => ({
  CartProvider: ({ children }: { children: ReactNode }) => <>{children}</>,
}));

vi.mock("@alphatrade/shared/auth", () => ({
  authClient: {},
  getAccessTokenClaims: () => ({
    super_admin_elevated: true,
    super_admin_elevated_until: Math.floor(Date.now() / 1000) + 900,
  }),
  useAuth: () => ({
    user: activeBuyer,
    loading: false,
    logout: vi.fn(),
    refreshUser: vi.fn(),
  }),
}));

vi.mock("@alphatrade/shared/api", () => ({
  submitBuyerFeedback: vi.fn(),
  ProfileModal: () => null,
  usePortalData: (() => {
    const portalState = {
      products: [],
      portalData: {
        products: [],
        categories: [],
        retention: [],
        userRetention: [],
        orders: [],
        stats: null,
        unreadNotifications: 0,
      },
      isFetching: false,
      error: null,
      refetch: vi.fn(),
    };
    return () => portalState;
  })(),
  useBusinessContent: (() => {
    const businessContent = {
      content: {
        localized: {},
        payment_disclaimer: "",
        delivery_free_threshold: 100000,
      },
    };
    return () => businessContent;
  })(),
}));

vi.mock("@alphatrade/shared", () => ({
  QueryProvider: ({ children }: { children: ReactNode }) => <>{children}</>,
  FeedbackDialog: () => null,
  Toast: () => null,
  resolveLocalizedText: (value: string) => value,
  useLanguage: () => ({
    t: (key: string) => key,
    language: "en",
  }),
  useToast: () => ({ toast: null, showToast: vi.fn() }),
  useCatalogProduct: mockedUseCatalogProduct,
  useCatalogProductsByIds: () => ({
    products: [],
    isPending: false,
    error: null,
  }),
}));

import App from "@/App";

afterEach(cleanup);
beforeEach(() => {
  mockedUseCatalogProduct.mockImplementation((productId: number | null) => ({
    data: productId === 42 ? deepLinkedItem : productId === 7 ? catalogItem : undefined,
    error: null,
    isFetching: false,
  }));
});

describe("Buyer app workflow navigation", () => {
  it("opens the URL-backed My Orders section from the header workflow action", async () => {
    window.history.replaceState({}, "", "/");
    render(<App />);

    fireEvent.click(screen.getByRole("button", { name: "Open orders" }));

    await waitFor(() => {
      expect(window.location.search).toContain("view=buyer");
      expect(window.location.search).toContain("buyerSection=orders");
    });
  });

  it("opens a product drawer without navigating the catalog", async () => {
    window.history.replaceState({}, "", "/?q=tea&category=Tea");
    const pushState = vi.spyOn(window.history, "pushState");
    render(<App />);

    fireEvent.click(screen.getByRole("button", { name: "Open product" }));

    const closeProductButton = await screen.findByRole("button", { name: "Close product" });
    expect(pushState).toHaveBeenCalledOnce();
    expect(window.location.search).toContain("q=tea");
    expect(window.location.search).toContain("category=Tea");
    expect(window.location.search).toContain("product=7");

    fireEvent.click(closeProductButton);
    await waitFor(() => {
      expect(window.location.search).toBe("?q=tea&category=Tea");
      expect(screen.queryByRole("button", { name: "Close product" })).toBeNull();
    });
  });

  it("restores a deep-linked product and preserves URL filters", async () => {
    window.history.replaceState({}, "", "/?q=tea&category=Tea&sort=Featured&product=42");
    render(<App />);

    expect(await screen.findByText("Deep-linked tea")).toBeTruthy();
    expect(window.location.search).toContain("q=tea");
    expect(window.location.search).toContain("category=Tea");
    fireEvent.click(screen.getByRole("button", { name: "Close product" }));
    await waitFor(() => {
      expect(window.location.search).not.toContain("product=42");
      expect(window.location.search).toContain("q=tea");
      expect(screen.queryByRole("button", { name: "Close product" })).toBeNull();
    });
  });

  it("keeps catalog search on the Catalog tab after leaving My Orders", async () => {
    window.history.replaceState({}, "", "/?view=buyer&buyerSection=orders");
    render(<App />);

    expect(screen.getByTestId("buyer-view")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Open catalog" }));

    const search = await screen.findByRole("textbox", { name: "Search products" });
    fireEvent.change(search, { target: { value: "tea" } });

    await waitFor(() => {
      expect(window.location.search).toContain("q=tea");
      expect(window.location.search).not.toContain("view=buyer");
      expect(screen.getByTestId("catalog-view")).toBeTruthy();
      expect(screen.queryByTestId("buyer-view")).toBeNull();
    });
  });

  it("removes an invalid product query without crashing", async () => {
    window.history.replaceState({}, "", "/?product=not-a-number&q=tea");
    render(<App />);
    await waitFor(() => expect(window.location.search).toBe("?q=tea"));
  });

  it("renders the Buyer dashboard for a Super Admin support session", async () => {
    activeBuyer.role = "super_admin";
    window.history.replaceState({}, "", "/?view=buyer");
    render(<App />);

    expect(screen.getByRole("button", { name: "Open orders" })).toBeTruthy();
    await waitFor(() => expect(window.location.search).toContain("view=buyer"));
    activeBuyer.role = "buyer";
  });
});
