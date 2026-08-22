import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";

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

vi.mock("@/components/catalog/CatalogView", () => ({ default: () => null }));
vi.mock("@/components/dashboard/buyer/BuyerDashboard", () => ({ default: () => null }));
vi.mock("@/components/catalog/CartDrawer", () => ({ default: () => null }));
vi.mock("@/components/catalog/ProductDetailDrawer", () => ({ default: () => null }));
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
  Toast: () => null,
  resolveLocalizedText: (value: string) => value,
  useLanguage: () => ({
    t: (key: string) => key,
    language: "en",
  }),
  useToast: () => ({ toast: null, showToast: vi.fn() }),
}));

import App from "@/App";

afterEach(cleanup);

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
});
