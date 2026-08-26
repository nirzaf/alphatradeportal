import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import type { Product } from "@alphatrade/shared";

const activeBuyer = {
  id: 1,
  email: "buyer@example.test",
  name: "Trade Buyer",
  role: "buyer",
  status: "active",
};

vi.mock("@/components/layout/Header", () => ({
  default: ({ onOpenBuyerSection }: { onOpenBuyerSection: (section: "orders") => void }) => (
    <button type="button" onClick={() => onOpenBuyerSection("orders")}>
      Open orders
    </button>
  ),
}));

vi.mock("@/components/catalog/CatalogView", () => ({
  default: ({ onProductClick }: { onProductClick: (product: Product) => void }) => (
    <button
      type="button"
      onClick={() =>
        onProductClick({ id: 7, name: "Catalog item" } as Product)
      }
    >
      Open product
    </button>
  ),
}));
vi.mock("@/components/dashboard/buyer/BuyerDashboard", () => ({ default: () => null }));
vi.mock("@/components/catalog/CartDrawer", () => ({ default: () => null }));
vi.mock("@/components/catalog/ProductDetailDrawer", () => ({
  default: ({ product, onClose }: { product: { name: string }; onClose: () => void }) => (
    <div>
      <span>{product.name}</span>
      <button type="button" onClick={onClose}>Close product</button>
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
  useAuth: () => ({
    user: activeBuyer,
    loading: false,
    logout: vi.fn(),
    refreshUser: vi.fn(),
  }),
}));

vi.mock("@alphatrade/shared/api", () => ({
  getCatalogProduct: vi.fn(),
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
  FeedbackDialog: () => null,
  Toast: () => null,
  resolveLocalizedText: (value: string) => value,
  useLanguage: () => ({
    t: (key: string) => key,
    language: "en",
  }),
  useToast: () => ({ toast: null, showToast: vi.fn() }),
}));

import App from "@/App";
import { getCatalogProduct } from "@alphatrade/shared/api";

afterEach(cleanup);
beforeEach(() => {
  vi.mocked(getCatalogProduct).mockResolvedValue({
    id: 7,
    sku: "SKU-7",
    name: "Catalog item",
    category: "Tea",
    pack: "Case",
    price: 10,
    min: 1,
    images: [],
  });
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
    expect(window.location.search).toBe("?q=tea&category=Tea");
  });

  it("restores a deep-linked product and preserves URL filters", async () => {
    vi.mocked(getCatalogProduct).mockResolvedValue({
      id: 42,
      sku: "SKU-42",
      name: "Deep-linked tea",
      category: "Tea",
      pack: "Case",
      price: 10,
      min: 1,
      images: [],
    });
    window.history.replaceState({}, "", "/?q=tea&category=Tea&sort=Featured&product=42");
    render(<App />);

    expect(await screen.findByText("Deep-linked tea")).toBeTruthy();
    expect(window.location.search).toContain("q=tea");
    expect(window.location.search).toContain("category=Tea");
    fireEvent.click(screen.getByRole("button", { name: "Close product" }));
    expect(window.location.search).not.toContain("product=42");
    expect(window.location.search).toContain("q=tea");
  });

  it("removes an invalid product query without crashing", async () => {
    window.history.replaceState({}, "", "/?product=not-a-number&q=tea");
    render(<App />);
    await waitFor(() => expect(window.location.search).toBe("?q=tea"));
  });
});
