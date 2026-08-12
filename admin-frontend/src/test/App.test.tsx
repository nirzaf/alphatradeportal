import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "@alphatrade/shared";
import App from "@/App";
import { updateBuyerStatus } from "@/api/buyers";

const logout = vi.fn();
const refetch = vi.fn();

vi.mock("@alphatrade/shared/auth", () => ({
  useAuth: () => ({
    user: { id: 5, email: "admin@e2e.test", name: "Admin", business_name: "ATC", contact_name: "Admin", phone: null, phone_verified: true, district: null, business_type: null, role: "admin", status: "active", language_preference: "en" },
    loading: false,
    mfaEnabled: true,
    logout,
  }),
}));

vi.mock("@alphatrade/shared/api", () => ({
  usePortalData: () => ({
    products: [{ id: 1, sku: "TEA", name: "Tea", category: "Beverages", pack: "case", price: 100, stock: 10, images: [], min: 1 }],
    portalData: {
      stats: { activeBuyers: 1, pendingBuyers: 1, totalOrders: 1, grossOrderValue: 100, totalProducts: 1, inStockProducts: 1 },
      retention: [{ periodDays: 30, rate: 75, snapshotDate: "2026-08-01" }],
      userRetention: [{ id: 2, business: "Pending Shop", contact: "Buyer", status: "pending_approval", lastActive: null, orders: 0, retention7: 0, retention30: 0, retention90: 0 }],
      orders: [],
      products: [],
      categories: ["Beverages"],
    },
    isFetching: false,
    error: null,
    refetch,
  }),
  ProfileModal: () => <div>Profile modal</div>,
}));

vi.mock("@/api/buyers", () => ({
  getBuyers: vi.fn().mockResolvedValue({ buyers: [{ id: 2, business: "Pending Shop", contact: "Buyer", district: "Colombo", type: "Retailer", status: "pending_approval", spend: 0, orders: 0, lastActive: null }], page: 1, limit: 10, totalCount: 1, nextPage: null }),
  updateBuyerStatus: vi.fn().mockResolvedValue({ ok: true }),
}));
vi.mock("@/api/adminOrders", () => ({
  listAdminOrders: vi.fn().mockResolvedValue({ items: [{ id: 1, order_number: "AT-1", buyer_id: 2, business: "Pending Shop", status: "submitted", total: "100.00", items: 1, created_at: "2026-08-01T00:00:00Z" }], page: 1, limit: 10, totalCount: 1, nextPage: null }),
  getAdminOrder: vi.fn(), approveOrder: vi.fn(), rejectOrder: vi.fn(), updateOrderStatus: vi.fn(), updateFulfillment: vi.fn(), recordShipment: vi.fn(),
}));
vi.mock("@/api/catalog", () => ({
  listCategories: vi.fn().mockResolvedValue([{ id: 1, name: "Beverages", sortOrder: 1, active: true }]),
  getProductDetail: vi.fn().mockResolvedValue({ id: 1, sku: "TEA", name: "Tea", category: "Beverages", pack: "case", price: 100, stock: 10, images: [] }),
  upsertProduct: vi.fn(), bulkImportProducts: vi.fn(), uploadProductImage: vi.fn(), uploadProductImages: vi.fn(), patchProduct: vi.fn(), queueImageEnhancements: vi.fn(), getImageEnhancements: vi.fn(), reviewImageEnhancements: vi.fn(), createCategory: vi.fn(), updateCategory: vi.fn(),
}));

describe("admin application workflows", () => {
  beforeEach(() => vi.clearAllMocks());

  it("navigates management sections and approves a pending buyer", async () => {
    render(<LanguageProvider><App /></LanguageProvider>);
    expect(screen.getByRole("heading", { name: "Platform overview" })).toBeTruthy();

    fireEvent.click(screen.getAllByRole("button", { name: "Buyer management" })[0]);
    await screen.findByRole("table", { name: "Buyer management" });
    fireEvent.click(screen.getByRole("button", { name: /^Approve$/ }));
    await waitFor(() => expect(updateBuyerStatus).toHaveBeenCalledWith(2, "active", undefined));

    fireEvent.click(screen.getByRole("button", { name: "Order management" }));
    await screen.findByRole("table", { name: "Order management" });
    fireEvent.click(screen.getByRole("button", { name: "Catalog" }));
    await screen.findByRole("table", { name: "Catalog management" });
  });
});
