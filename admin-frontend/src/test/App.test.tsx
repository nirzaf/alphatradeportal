import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import { transferableAbortController } from "node:util";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  LanguageProvider as BaseLanguageProvider,
  QueryProvider,
  queryKeys,
} from "@alphatrade/shared";
import { RequestError } from "@alphatrade/shared/api";
import type { NotificationDestination } from "@alphatrade/shared/api";
import App from "@/App";
import { getBuyers, updateBuyerStatus } from "@/api/buyers";
import { listAdminOrders } from "@/api/adminOrders";
import {
  checkSkuAvailability,
  createCategory,
  correctSellingUnit,
  deleteCategory,
  getImageEnhancements,
  getProductDetail,
  listCategories,
  listAdminProducts,
  patchProduct,
  queueImageEnhancements,
  reviewImageEnhancements,
  upsertProduct,
  updateProductStatus,
  updateCategory,
  uploadProductImages,
} from "@/api/catalog";

function LanguageProvider({ children }: { children: ReactNode }) {
  return (
    <BaseLanguageProvider fixedLanguage="en">
      <QueryProvider>{children}</QueryProvider>
    </BaseLanguageProvider>
  );
}

type AdminTransitionAction = "buyers" | "orders" | "catalog" | "media" | "back" | "forward";

const adminTransitionSequences: ReadonlyArray<{
  name: string;
  actions: readonly AdminTransitionAction[];
}> = [
  {
    name: "section-cycle",
    actions: ["buyers", "orders", "catalog", "media"],
  },
  {
    name: "seeded-history-and-section-cycle",
    actions: ["back", "forward", "buyers", "catalog", "media"],
  },
];

vi.mock("@/api/inventory", () => ({
  getLocations: vi
    .fn()
    .mockResolvedValue({ rows: [], parent: null, total_count: 0, page: 1, limit: 25 }),
  createLocation: vi.fn(),
  patchLocation: vi.fn(),
}));

const authState = vi.hoisted(() => ({
  role: "admin",
  mfaEnabled: true,
  withoutInventoryAdjust: false,
  withoutInventoryRead: false,
  withoutCatalogRead: false,
  withLowStockAlertManage: false,
  withPricingRuleManage: false,
}));
const logout = vi.fn();
const refetch = vi.fn();
const { getAdminRetention } = vi.hoisted(() => ({ getAdminRetention: vi.fn() }));
const mediaMocks = vi.hoisted(() => ({
  listMediaAssets: vi.fn(),
  getMediaAsset: vi.fn(),
  updateMediaAsset: vi.fn(),
  uploadMediaFiles: vi.fn(),
  deleteMediaAsset: vi.fn(),
  enhanceMediaAsset: vi.fn(),
  reviewMediaEnhancement: vi.fn(),
  syncCatalogMedia: vi.fn(),
}));

vi.mock("@alphatrade/shared/auth", () => ({
  getAccessTokenClaims: () => ({}),
  useAuth: () => ({
    user: {
      id: 5,
      email: "admin@e2e.test",
      name: "Admin",
      business_name: "ATC",
      contact_name: "Admin",
      phone: null,
      phone_verified: true,
      district: null,
      business_type: null,
      role: authState.role,
      status: "active",
      language_preference: "en",
    },
    loading: false,
    authReadState: "ready",
    mfaEnabled: authState.mfaEnabled,
    logout,
  }),
}));

vi.mock("@alphatrade/shared/api", () => ({
  submitAdminFeedback: vi.fn(),
  getAdminRetention,
  notificationMenuId: (userId: number) => `notification-menu-${userId}`,
  RequestError: class RequestError extends Error {
    status: number;
    code: string | null;
    details: Record<string, unknown> | null;
    requestId: string | null;
    get fieldErrors() {
      return (this.details?.errors ?? []) as Array<{ field: string; code?: string }>;
    }
    constructor(
      message: string,
      status = 0,
      code: string | null = null,
      details: Record<string, unknown> | null = null,
      requestId: string | null = null,
    ) {
      super(message);
      this.status = status;
      this.code = code;
      this.details = details;
      this.requestId = requestId;
    }
  },
  usePortalData: () => ({
    products: [
      {
        id: 1,
        sku: "TEA",
        name: "Tea",
        category: "Beverages",
        pack: "case",
        priceUnit: "each" as const,
        price: 100,
        stock: 10,
        images: [],
        min: 1,
      },
    ],
    portalData: {
      stats: {
        activeBuyers: 1,
        pendingBuyers: 1,
        totalOrders: 1,
        grossOrderValue: 100,
        totalProducts: 1,
        inStockProducts: 1,
        submittedOrders: 1,
        inventoryEnabled: true,
      },
      retention: [{ periodDays: 30, rate: 75, snapshotDate: "2026-08-01" }],
      userRetention: [
        {
          id: 2,
          business: "Pending Shop",
          contact: "Buyer",
          status: "pending_approval",
          lastActive: null,
          orders: 0,
          retention7: 0,
          retention30: 0,
          retention90: 0,
        },
      ],
      orders: [],
      products: [],
      categories: ["Beverages"],
    },
    isFetching: false,
    isInitialLoading: false,
    hasSuccessfulFetch: true,
    lastSuccessfulFetchAt: Date.parse("2026-10-20T12:00:00Z"),
    error: null,
    refetch,
  }),
  ProfileModal: () => <div>Profile modal</div>,
}));

vi.mock("@alphatrade/shared/components/common/FeedbackDialog", () => ({
  default: ({
    open,
    onClose,
    onSubmissionUnknown,
    onStartNewSubmission,
    onSubmitted,
  }: {
    open: boolean;
    onClose: () => void;
    onSubmissionUnknown?: () => void;
    onStartNewSubmission?: () => void;
    onSubmitted?: (response: { id: number }) => void;
  }) =>
    open ? (
      <div role="dialog" aria-label="Feedback test dialog">
        <button type="button" onClick={onSubmissionUnknown}>
          Mark submission unknown
        </button>
        <button type="button" onClick={onStartNewSubmission}>
          Start new submission
        </button>
        <button
          type="button"
          onClick={() => {
            onSubmitted?.({ id: 42 });
            onClose();
          }}
        >
          Mark submission successful
        </button>
        <button type="button" onClick={onClose}>
          Close feedback dialog
        </button>
      </div>
    ) : null,
}));

vi.mock("@alphatrade/shared/components/common/NotificationMenu", () => ({
  default: ({
    onNavigate,
    onClose,
  }: {
    onNavigate: (destination: NotificationDestination) => void;
    onClose: () => void;
  }) => (
    <div role="dialog" aria-label="Mock notifications">
      <button
        type="button"
        onClick={() => {
          onNavigate({ kind: "order", orderNumber: "AT-NOTIFY-7" });
          onClose();
        }}
      >
        Notify order
      </button>
      <button
        type="button"
        onClick={() => {
          onNavigate({
            kind: "buyer",
            buyerId: 2,
            search: "Pending Shop",
            status: "pending",
          });
          onClose();
        }}
      >
        Notify buyer
      </button>
      <button
        type="button"
        onClick={() => {
          onNavigate({ kind: "productImage", productId: 1 });
          onClose();
        }}
      >
        Notify product image
      </button>
      <button
        type="button"
        onClick={() => {
          onNavigate({ kind: "mediaAsset", assetId: 42 });
          onClose();
        }}
      >
        Notify media asset
      </button>
      <button
        type="button"
        onClick={() => {
          onNavigate({ kind: "task", taskId: "9223372036854775807" });
          onClose();
        }}
      >
        Notify task
      </button>
    </div>
  ),
}));

vi.mock("@/api/adminClaims", () => ({
  listAdminClaims: vi.fn().mockResolvedValue([]),
  updateAdminClaim: vi.fn(),
  downloadAdminClaimAttachment: vi.fn(),
}));

vi.mock("@/api/buyers", () => ({
  getBuyers: vi.fn().mockResolvedValue({
    buyers: [
      {
        id: 2,
        business: "Pending Shop",
        contact: "Buyer",
        district: "Colombo",
        type: "Retailer",
        status: "pending_approval",
        spend: 0,
        orders: 0,
        lastActive: null,
      },
    ],
    page: 1,
    limit: 10,
    totalCount: 1,
    nextPage: null,
  }),
  updateBuyerStatus: vi.fn().mockResolvedValue({ ok: true }),
}));
vi.mock("@/api/adminOrders", () => ({
  listAdminOrders: vi.fn().mockResolvedValue({
    items: [
      {
        id: 1,
        order_number: "AT-1",
        buyer_id: 2,
        business: "Pending Shop",
        status: "submitted",
        total: "100.00",
        items: 1,
        created_at: "2026-08-01T00:00:00Z",
      },
    ],
    page: 1,
    limit: 10,
    totalCount: 1,
    nextPage: null,
  }),
  getAdminOrder: vi.fn(),
  approveOrder: vi.fn(),
  rejectOrder: vi.fn(),
  updateOrderStatus: vi.fn(),
  updateFulfillment: vi.fn(),
  recordShipment: vi.fn(),
}));
vi.mock("@/api/catalog", () => ({
  listCategories: vi
    .fn()
    .mockResolvedValue([{ id: 1, name: "Beverages", sortOrder: 1, active: true }]),
  listAdminProducts: vi.fn().mockResolvedValue({
    items: [
      {
        id: 1,
        sku: "TEA",
        name: "Tea",
        category: "Beverages",
        pack: "case",
        priceUnit: "each" as const,
        price: 100,
        stock: 10,
        images: [],
        active: true,
      },
    ],
    page: 1,
    limit: 10,
    totalCount: 1,
    nextPage: null,
  }),
  getProductDetail: vi.fn().mockResolvedValue({
    id: 1,
    sku: "TEA",
    name: "Tea",
    category: "Beverages",
    pack: "case",
    priceUnit: "each" as const,
    price: 100,
    stock: 10,
    images: [],
    active: true,
    updatedAt: "2026-08-14T07:00:00Z",
  }),
  upsertProduct: vi.fn(),
  bulkImportProducts: vi.fn(),
  uploadProductImage: vi.fn(),
  uploadProductImages: vi.fn(),
  releaseProductUploads: vi.fn(),
  checkSkuAvailability: vi.fn(),
  correctSellingUnit: vi.fn(),
  updateProductStatus: vi.fn(),
  patchProduct: vi.fn(),
  queueImageEnhancements: vi.fn(),
  getImageEnhancements: vi.fn(),
  reviewImageEnhancements: vi.fn(),
  createCategory: vi.fn(),
  deleteCategory: vi.fn(),
  updateCategory: vi.fn(),
}));
vi.mock("@/api/media", () => mediaMocks);

describe("admin application workflows", () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  beforeEach(() => {
    authState.role = "admin";
    authState.mfaEnabled = true;
    authState.withoutInventoryAdjust = false;
    authState.withoutInventoryRead = false;
    authState.withoutCatalogRead = false;
    authState.withLowStockAlertManage = false;
    authState.withPricingRuleManage = false;
    cleanup();
    vi.clearAllMocks();
    const storage = new Map<string, string>();
    Object.defineProperty(window, "localStorage", {
      configurable: true,
      value: {
        getItem: (key: string) => storage.get(key) ?? null,
        setItem: (key: string, value: string) => storage.set(key, value),
        removeItem: (key: string) => storage.delete(key),
        clear: () => storage.clear(),
        key: (index: number) => [...storage.keys()][index] ?? null,
        get length() {
          return storage.size;
        },
      },
    });
    getAdminRetention.mockResolvedValue({
      retention: [],
      users: [],
      activitySummary: {
        asOfUtc: "2026-10-20T12:00:00Z",
        buyersOrdered7: 0,
        buyersOrdered30: 0,
        buyersOrdered90: 0,
      },
      page: 1,
      limit: 20,
      totalCount: 0,
    });
    vi.mocked(listCategories).mockResolvedValue([
      { id: 1, name: "Beverages", sortOrder: 1, active: true },
    ]);
    vi.mocked(deleteCategory).mockResolvedValue({ ok: true });
    // Node's Request and its signal must come from the same realm under jsdom.
    const controller = transferableAbortController();
    vi.stubGlobal("AbortController", controller.constructor);
    vi.stubGlobal("AbortSignal", controller.signal.constructor);
    mediaMocks.listMediaAssets.mockResolvedValue({
      items: [],
      page: 1,
      limit: 28,
      totalCount: 0,
      nextPage: null,
    });
    mediaMocks.getMediaAsset.mockResolvedValue({
      id: 42,
      filename: "cup.webp",
      objectKey: "media/cup.webp",
      publicUrl: "/cup.webp",
      mimeType: "image/webp",
      sizeBytes: 2048,
      width: 1200,
      height: 1200,
      title: "Cup",
      altText: "Cup",
      status: "ready",
      enhancedUrl: "/cup-enhanced.webp",
      enhancementStatus: "ready",
      enhancementError: null,
      createdAt: "2026-08-20T00:00:00Z",
      updatedAt: "2026-08-20T00:00:00Z",
      usageCount: 0,
    });
    vi.mocked(getBuyers).mockResolvedValue({
      buyers: [
        {
          id: 2,
          business: "Pending Shop",
          contact: "Buyer",
          district: "Colombo",
          type: "Retailer",
          status: "pending_approval",
          spend: 0,
          orders: 0,
          lastActive: null,
        },
      ],
      page: 1,
      limit: 10,
      totalCount: 1,
      nextPage: null,
    });
    vi.mocked(listAdminProducts).mockResolvedValue({
      items: [
        {
          id: 1,
          sku: "TEA",
          name: "Tea",
          category: "Beverages",
          pack: "case",
          priceUnit: "each" as const,
          price: 100,
          stock: 10,
          images: [],
          active: true,
        },
      ],
      page: 1,
      limit: 10,
      totalCount: 1,
      nextPage: null,
    });
    vi.mocked(getProductDetail).mockResolvedValue({
      id: 1,
      sku: "TEA",
      name: "Tea",
      description: "A detailed tea product description.",
      category: "Beverages",
      pack: "case",
      priceUnit: "each" as const,
      price: 100,
      stock: 10,
      images: [],
      active: true,
      updatedAt: "2026-08-14T07:00:00Z",
    });
    vi.mocked(patchProduct).mockResolvedValue({
      ok: true,
      product: {
        id: 1,
        sku: "TEA",
        name: "Updated Tea",
        category: "Beverages",
        pack: "case",
        priceUnit: "each" as const,
        price: 100,
        stock: 10,
        images: [],
        active: true,
        updatedAt: "2026-08-14T07:01:00Z",
      },
    });
    window.history.replaceState(null, "", "/");
  });

  it("shows a useful forbidden state for Catalog Staff deep links without loading Admin data", async () => {
    authState.role = "catalog_staff";
    window.history.replaceState({}, "", "/?section=buyers");
    render(
      <LanguageProvider>
        <App />
      </LanguageProvider>,
    );
    await screen.findByText(
      "You do not have access to this section. Choose an available section from the menu.",
    );
    expect(window.location.search).toContain("section=buyers");
    expect(listAdminProducts).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Buyer management" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Order management" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Catalog Staff" })).toBeNull();
    expect(screen.getByRole("button", { name: "Send feedback" })).toBeTruthy();
    expect(getBuyers).not.toHaveBeenCalled();
    expect(listAdminOrders).not.toHaveBeenCalled();
  });

  it("retains an uncertain feedback acknowledgement across close and clears it on recovery", async () => {
    render(
      <LanguageProvider>
        <App />
      </LanguageProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Send feedback" }));
    let dialog = await screen.findByRole("dialog", { name: "Feedback test dialog" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Mark submission unknown" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Close feedback dialog" }));
    expect(screen.queryByRole("dialog", { name: "Feedback test dialog" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Send feedback" }));
    dialog = await screen.findByRole("dialog", { name: "Feedback test dialog" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Start new submission" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Mark submission successful" }));

    await waitFor(() =>
      expect(
        screen
          .getAllByRole("status")
          .map((status) => status.textContent)
          .join(" "),
      ).toContain("Feedback submitted. Reference #42."),
    );
  });

  it("opens and closes the mobile navigation drawer", async () => {
    render(
      <LanguageProvider>
        <App />
      </LanguageProvider>,
    );

    const menuTrigger = screen.getByRole("button", { name: "Open menu" });
    expect(menuTrigger.getAttribute("aria-expanded")).toBe("false");

    fireEvent.click(menuTrigger);

    await waitFor(() =>
      expect(document.querySelector("#admin-dashboard-navigation")).not.toBeNull(),
    );
    const navigation = document.querySelector<HTMLElement>("#admin-dashboard-navigation");
    expect(navigation?.className).not.toContain("-translate-x-full");
    expect(menuTrigger.getAttribute("aria-expanded")).toBe("true");
    expect(within(navigation!).getByRole("button", { name: "Close menu" })).toBeTruthy();

    const search = within(navigation!).getByRole("searchbox", { name: "Find a section" });
    fireEvent.change(search, { target: { value: "missing" } });
    expect(within(navigation!).getByText(/No matching sections/)).toBeTruthy();
    fireEvent.click(within(navigation!).getByRole("button", { name: "Clear search" }));
    expect(document.activeElement).toBe(search);
    fireEvent.change(search, { target: { value: "MANAGE buyer" } });
    expect(within(navigation!).queryByRole("button", { name: "Inventory" })).toBeNull();
    fireEvent.click(within(navigation!).getByRole("button", { name: "Buyer management" }));
    await screen.findByRole("table", { name: "Buyer management" });
    expect(navigation?.className).toContain("-translate-x-full");

    fireEvent.click(menuTrigger);
    fireEvent.click(within(navigation!).getByRole("button", { name: "Inventory" }));
    await screen.findByRole("heading", { name: "Inventory" });
    expect(navigation?.className).toContain("-translate-x-full");
    expect(menuTrigger.getAttribute("aria-expanded")).toBe("false");

    fireEvent.click(menuTrigger);
    const findSales = within(navigation!).getByRole("searchbox", { name: "Find a section" });
    fireEvent.change(findSales, { target: { value: "sales" } });
    fireEvent.keyDown(findSales, { key: "Enter" });
    await waitFor(() => expect(new URLSearchParams(location.search).get("section")).toBe("sales"));
    expect(menuTrigger.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(menuTrigger);
    fireEvent.click(within(navigation!).getByRole("button", { name: "Close menu" }));
    expect(navigation?.className).toContain("-translate-x-full");
    expect(menuTrigger.getAttribute("aria-expanded")).toBe("false");
  });

  it("keeps a labeled logout action visible in the compact header", () => {
    render(
      <LanguageProvider>
        <App />
      </LanguageProvider>,
    );

    const header = screen.getByRole("banner");
    expect(header.className).toContain("flex-nowrap");
    expect(header.className).not.toContain("flex-wrap");

    const logoutButton = screen.getByRole("button", { name: "Logout" });
    expect(logoutButton.textContent).toContain("Logout");
    expect(logoutButton.className).toContain("shrink-0");

    fireEvent.click(logoutButton);
    expect(logout).toHaveBeenCalledOnce();
  });

  it("keeps the language switcher beside the logo on mobile only", () => {
    render(
      <LanguageProvider>
        <App />
      </LanguageProvider>,
    );

    const header = screen.getByRole("banner");
    const brandLink = screen.getByRole("link", { name: /secure trade portal/i });
    const mobileSwitcher = header.querySelector("[data-mobile-language-switcher]");

    expect(brandLink.nextElementSibling).toBe(mobileSwitcher);
    expect(mobileSwitcher?.className).toContain("md:hidden");
    expect(mobileSwitcher?.querySelector("select")).toBeTruthy();

    const selectors = header.querySelectorAll("select");
    expect(selectors).toHaveLength(2);
    expect(selectors[1].closest("span")?.className).toContain("hidden md:inline-flex");
  });

  it("[NAV-ARCH-006] navigates management sections and approves a pending buyer", async () => {
    render(
      <LanguageProvider>
        <App />
      </LanguageProvider>,
    );
    expect(await screen.findByRole("heading", { name: "Platform overview" })).toBeTruthy();

    fireEvent.click(screen.getAllByRole("button", { name: "Buyer management" })[0]);
    await screen.findByRole("table", { name: "Buyer management" });
    fireEvent.click(await screen.findByRole("button", { name: /^Approve$/ }));
    await waitFor(() =>
      expect(updateBuyerStatus).toHaveBeenCalledWith(2, "active", undefined, "pending_approval"),
    );

    fireEvent.click(screen.getByRole("button", { name: "Order management" }));
    await screen.findByRole("table", { name: "Order management" });
    fireEvent.click(screen.getAllByRole("button", { name: "Catalog" })[0]);
    await screen.findByRole("table", { name: "Catalog management" });
  });

  it("opens exact submitted orders and the unfiltered Buyers view from Overview", async () => {
    window.history.replaceState(
      null,
      "",
      "/?section=overview&other=keep&buyerPage=3&buyerSearch=old&buyerStatus=active&orderPage=2&orderSearch=old&orderStatus=cancelled",
    );
    render(
      <LanguageProvider>
        <App />
      </LanguageProvider>,
    );

    await screen.findByRole("heading", { name: "Platform overview" });
    fireEvent.click(screen.getByRole("button", { name: "View submitted orders" }));
    await screen.findByRole("table", { name: "Order management" });
    await waitFor(() => {
      const params = new URLSearchParams(window.location.search);
      expect(params.get("section")).toBe("orders");
      expect(params.get("orderStatus")).toBe("submitted");
      expect(params.has("orderPage")).toBe(false);
      expect(params.has("orderSearch")).toBe(false);
      expect(params.get("other")).toBe("keep");
      expect(params.get("buyerPage")).toBe("3");
      expect(params.get("buyerSearch")).toBe("old");
      expect(params.get("buyerStatus")).toBe("active");
    });
    await waitFor(() =>
      expect(listAdminOrders).toHaveBeenCalledWith(
        { page: 1, limit: 10, search: "", status: "submitted" },
        expect.any(AbortSignal),
      ),
    );

    fireEvent.click(screen.getByRole("button", { name: "Overview" }));
    await screen.findByRole("heading", { name: "Platform overview" });
    fireEvent.click(screen.getByRole("button", { name: "Review buyer accounts" }));
    await screen.findByRole("table", { name: "Buyer management" });
    const buyerParams = new URLSearchParams(window.location.search);
    expect(buyerParams.get("section")).toBe("buyers");
    expect(buyerParams.has("buyerPage")).toBe(false);
    expect(buyerParams.has("buyerSearch")).toBe(false);
    expect(buyerParams.has("buyerStatus")).toBe(false);
    expect(buyerParams.get("orderStatus")).toBe("submitted");
    expect(buyerParams.get("other")).toBe("keep");
  });

  it("[NAV-ADMIN-001 NAV-ADMIN-002] redirects removed manual deep links to the overview", async () => {
    window.history.replaceState(null, "", "/?section=manual&other=keep");
    render(
      <LanguageProvider>
        <App />
      </LanguageProvider>,
    );

    expect(await screen.findByRole("heading", { name: "Platform overview" })).toBeTruthy();
    await waitFor(() => {
      const params = new URLSearchParams(window.location.search);
      expect(params.has("section")).toBe(false);
      expect(params.get("other")).toBe("keep");
    });
    expect(screen.queryByTestId("admin-manual-nav")).toBeNull();
  });

  it("[NAV-ADMIN-004] opens the media comparison inspector from a notification deep link", async () => {
    window.history.replaceState(null, "", "/?section=media&mediaAssetId=42");
    render(
      <LanguageProvider>
        <App />
      </LanguageProvider>,
    );

    const inspector = await screen.findByLabelText("Media Details");
    expect(within(inspector).getByText("Original")).toBeTruthy();
    expect(within(inspector).getByText("Enhanced candidate")).toBeTruthy();
    fireEvent.click(within(inspector).getByRole("button", { name: "Close" }));

    await waitFor(() => expect(screen.queryByLabelText("Media Details")).toBeNull());
    expect(window.location.search).toContain("section=media");
    expect(window.location.search).not.toContain("mediaAssetId");
  });

  it("[NAV-ADMIN-003] routes typed order and buyer notifications through the URL state", async () => {
    window.history.replaceState(null, "", "/?section=overview&catalogSearch=keep");
    render(
      <LanguageProvider>
        <App />
      </LanguageProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Notifications" }));
    fireEvent.click(await screen.findByRole("button", { name: "Notify order" }));
    await waitFor(() => {
      const params = new URLSearchParams(window.location.search);
      expect(params.get("section")).toBe("orders");
      expect(params.get("orderNumber")).toBe("AT-NOTIFY-7");
      expect(params.get("orderSearch")).toBeNull();
      expect(params.get("catalogSearch")).toBe("keep");
      expect(params.get("orderPage")).toBeNull();
    });
    await waitFor(() =>
      expect(listAdminOrders).toHaveBeenCalledWith(
        expect.objectContaining({ page: 1, orderNumber: "AT-NOTIFY-7", search: "", status: "" }),
        expect.any(AbortSignal),
      ),
    );

    fireEvent.click(screen.getByRole("button", { name: "Notifications" }));
    fireEvent.click(await screen.findByRole("button", { name: "Notify buyer" }));
    await waitFor(() => {
      const params = new URLSearchParams(window.location.search);
      expect(params.get("section")).toBe("buyers");
      expect(params.get("buyerId")).toBe("2");
      expect(params.get("buyerSearch")).toBeNull();
      expect(params.get("buyerStatus")).toBeNull();
      expect(params.get("catalogSearch")).toBe("keep");
    });
    await waitFor(() =>
      expect(getBuyers).toHaveBeenCalledWith(
        expect.objectContaining({ page: 1, buyerId: 2, search: "", status: "" }),
        expect.any(AbortSignal),
      ),
    );
  });

  it("routes an authorized task notification through task URL state", async () => {
    window.history.replaceState(null, "", "/?section=orders&taskId=12&taskReturn=true");
    render(
      <LanguageProvider>
        <App />
      </LanguageProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Notifications" }));
    fireEvent.click(await screen.findByRole("button", { name: "Notify task" }));
    await waitFor(() => {
      const params = new URLSearchParams(window.location.search);
      expect(params.get("section")).toBe("tasks");
      expect(params.get("taskId")).toBe("9223372036854775807");
      expect(params.get("taskReturn")).toBeNull();
    });
  });

  it("[NAV-ADMIN-004] routes typed product-image notifications to the catalog detail", async () => {
    window.history.replaceState(null, "", "/?section=overview");
    render(
      <LanguageProvider>
        <App />
      </LanguageProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Notifications" }));
    fireEvent.click(await screen.findByRole("button", { name: "Notify product image" }));
    await waitFor(() => {
      const params = new URLSearchParams(window.location.search);
      expect(params.get("section")).toBe("catalog");
      expect(params.get("productId")).toBe("1");
      expect(params.get("reviewImageId")).toBeNull();
      expect(params.get("reviewIntent")).toBeNull();
    });
    expect(await screen.findByRole("button", { name: "Edit product" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Edit product" })).toBeNull());
  });

  it("[NAV-ADMIN-006] ignores a missing deep-linked review image without selecting or approving a substitute", async () => {
    window.history.replaceState(
      null,
      "",
      "/?section=catalog&productId=1&reviewImageId=999&reviewIntent=approve",
    );
    render(
      <LanguageProvider>
        <App />
      </LanguageProvider>,
    );

    // The review deep link opens the editor automatically. Wait for that form,
    // not a heading shared by the catalog card, details, and editor.
    await screen.findByRole("textbox", { name: "SKU" }, { timeout: 10_000 });
    await waitFor(() => expect(screen.queryByRole("button", { name: "Approve image" })).toBeNull());
    expect(reviewImageEnhancements).not.toHaveBeenCalled();
    expect(document.querySelector('[data-review-action="approve"]')).toBeNull();
  });

  it("[NAV-ADMIN-005] routes typed media-asset notifications to the media inspector", async () => {
    window.history.replaceState(null, "", "/?section=overview");
    render(
      <LanguageProvider>
        <App />
      </LanguageProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Notifications" }));
    fireEvent.click(await screen.findByRole("button", { name: "Notify media asset" }));
    await waitFor(() => {
      const params = new URLSearchParams(window.location.search);
      expect(params.get("section")).toBe("media");
      expect(params.get("mediaAssetId")).toBe("42");
    });
    const inspector = await screen.findByLabelText("Media Details");
    expect(inspector).toBeTruthy();
    fireEvent.click(within(inspector).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByLabelText("Media Details")).toBeNull());
  });

  it("[NAV-ADMIN-007] sends buyer and catalog filters to paginated APIs", async () => {
    window.history.replaceState(
      null,
      "",
      "/?section=buyers&buyerSearch=shop&buyerStatus=disabled&buyerPage=2",
    );
    render(
      <LanguageProvider>
        <App />
      </LanguageProvider>,
    );
    await waitFor(() =>
      expect(getBuyers).toHaveBeenCalledWith(
        { page: 2, search: "shop", status: "disabled" },
        expect.any(AbortSignal),
      ),
    );
    fireEvent.click(screen.getAllByRole("button", { name: "Catalog" })[0]);
    await waitFor(() =>
      expect(listAdminProducts).toHaveBeenCalledWith(
        expect.objectContaining({ page: 1, activity: "active" }),
        expect.any(AbortSignal),
      ),
    );
  });

  it("[NAV-ADMIN-002] restores the order page from the URL and requests that server page", async () => {
    window.history.replaceState(
      null,
      "",
      "/?section=orders&orderPage=2&orderSearch=AT-2&orderStatus=approved",
    );
    vi.mocked(listAdminOrders).mockResolvedValue({
      items: [],
      page: 2,
      limit: 10,
      totalCount: 11,
      nextPage: null,
    });
    render(
      <LanguageProvider>
        <App />
      </LanguageProvider>,
    );
    await waitFor(() =>
      expect(listAdminOrders).toHaveBeenCalledWith(
        {
          page: 2,
          limit: 10,
          search: "AT-2",
          status: "approved",
        },
        expect.any(AbortSignal),
      ),
    );
  });

  it("requires a reason before rejecting a buyer", async () => {
    window.history.replaceState(null, "", "/?section=buyers");
    render(
      <LanguageProvider>
        <App />
      </LanguageProvider>,
    );
    fireEvent.click(await screen.findByRole("button", { name: /^Reject$/ }));
    const confirm = screen.getAllByRole("button", { name: "Confirm" }).at(-1)!;
    const reason = screen.getByRole("textbox", { name: "Reason" });
    fireEvent.change(reason, { target: { value: "   " } });
    fireEvent.click(confirm);
    expect(screen.getByText("Enter a reason for this status change.")).toBeTruthy();
    expect(reason.getAttribute("aria-invalid")).toBe("true");
    expect(document.activeElement).toBe(reason);
    expect(updateBuyerStatus).not.toHaveBeenCalled();
    fireEvent.change(reason, { target: { value: "a".repeat(501) } });
    fireEvent.click(confirm);
    expect(screen.getByText("Use 500 characters or fewer for the reason.")).toBeTruthy();
    expect(updateBuyerStatus).not.toHaveBeenCalled();
    fireEvent.change(reason, {
      target: { value: "Incomplete registration" },
    });
    fireEvent.click(confirm);
    await waitFor(() =>
      expect(updateBuyerStatus).toHaveBeenCalledWith(
        2,
        "rejected",
        "Incomplete registration",
        "pending_approval",
      ),
    );
  });

  it("keeps the Buyer reason and focuses its field after a server validation error", async () => {
    window.history.replaceState(null, "", "/?section=buyers");
    vi.mocked(updateBuyerStatus).mockRejectedValueOnce(
      new RequestError("raw validation detail", 422, "VALIDATION_ERROR", {
        errors: [{ field: "reason" }],
      }),
    );
    render(
      <LanguageProvider>
        <App />
      </LanguageProvider>,
    );
    fireEvent.click(await screen.findByRole("button", { name: /^Reject$/ }));
    const reason = screen.getByRole("textbox", { name: "Reason" }) as HTMLTextAreaElement;
    fireEvent.change(reason, { target: { value: "Registration incomplete" } });
    fireEvent.click(screen.getByRole("button", { name: /^Confirm$/ }));
    expect(await screen.findByText("Use 500 characters or fewer for the reason.")).toBeTruthy();
    expect(reason.value).toBe("Registration incomplete");
    await waitFor(() => expect(document.activeElement).toBe(reason));
    expect(screen.queryByText("raw validation detail")).toBeNull();
  });

  it("keeps a confirmed Buyer approval and queued delivery visible if the list refresh fails", async () => {
    window.history.replaceState(null, "", "/?section=buyers");
    vi.mocked(updateBuyerStatus).mockResolvedValueOnce({
      ok: true,
      cleanup_status: "not_required",
      notification_queued: true,
    });
    render(
      <LanguageProvider>
        <App />
      </LanguageProvider>,
    );
    const approve = await screen.findByRole("button", { name: /^Approve$/ });
    vi.mocked(getBuyers).mockRejectedValueOnce(new Error("offline"));
    fireEvent.click(approve);
    expect(await screen.findByText("Buyer approved")).toBeTruthy();
    expect(screen.getByText("Email or SMS notification queued for delivery.")).toBeTruthy();
    expect(await screen.findByText(/The status change is confirmed. The Buyer list/)).toBeTruthy();
    expect(updateBuyerStatus).toHaveBeenCalledTimes(1);
  });

  it.each([
    [
      new RequestError("raw status conflict", 409, "BUYER_STATUS_CHANGED"),
      /status may have changed/,
    ],
    [new Error("lost response"), /status change could not be confirmed/],
  ])("requires a read after a stale or unconfirmed Buyer write (%s)", async (error, message) => {
    window.history.replaceState(null, "", "/?section=buyers");
    vi.mocked(updateBuyerStatus).mockRejectedValueOnce(error);
    render(
      <LanguageProvider>
        <App />
      </LanguageProvider>,
    );
    fireEvent.click(await screen.findByRole("button", { name: /^Approve$/ }));
    expect(await screen.findByText(message)).toBeTruthy();
    expect((screen.getByRole("button", { name: /^Approve$/ }) as HTMLButtonElement).disabled).toBe(
      true,
    );
    vi.mocked(getBuyers).mockRejectedValueOnce(new Error("read unavailable"));
    fireEvent.click(screen.getByRole("button", { name: "Check current status" }));
    expect(
      await screen.findByText("The current status could not be checked. Try checking again."),
    ).toBeTruthy();
    const reviewed = {
      buyers: [
        {
          id: 2,
          business: "Pending Shop",
          contact: "Buyer",
          district: null,
          type: null,
          status: "active",
          spend: 0,
          orders: 0,
          lastActive: "",
        },
      ],
      page: 1,
      limit: 10,
      totalCount: 1,
      nextPage: null,
    };
    vi.mocked(getBuyers).mockResolvedValueOnce(reviewed).mockResolvedValueOnce(reviewed);
    fireEvent.click(screen.getByRole("button", { name: "Check current status" }));
    expect(await screen.findByText("Current status: Active")).toBeTruthy();
    expect(getBuyers).toHaveBeenCalledWith({ buyerId: 2 });
    expect(updateBuyerStatus).toHaveBeenCalledTimes(1);
  });

  it("reports lost permission without exposing the Buyer status API error", async () => {
    window.history.replaceState(null, "", "/?section=buyers");
    vi.mocked(updateBuyerStatus).mockRejectedValueOnce(
      new RequestError(
        "raw permission detail",
        403,
        "INSUFFICIENT_PERMISSION",
        null,
        "req-buyer-status",
      ),
    );
    render(
      <LanguageProvider>
        <App />
      </LanguageProvider>,
    );
    fireEvent.click(await screen.findByRole("button", { name: /^Approve$/ }));
    expect(await screen.findByText(/Your permission to change this Buyer/)).toBeTruthy();
    expect(screen.getByText("Reference: req-buyer-status")).toBeTruthy();
    expect(screen.queryByText("raw permission detail")).toBeNull();
  });

  it("keeps explicit catalog selection when a display filter changes", async () => {
    window.history.replaceState(null, "", "/?section=catalog");
    vi.mocked(listAdminProducts).mockResolvedValue({
      items: [
        {
          id: 1,
          sku: "TEA",
          name: "Tea",
          category: "Beverages",
          pack: "case",
          priceUnit: "each",
          price: 100,
          stock: 10,
          images: [],
          active: true,
          updatedAt: "2026-10-30T00:00:00Z",
        },
      ],
      page: 1,
      limit: 10,
      totalCount: 1,
      nextPage: null,
    });
    render(
      <LanguageProvider>
        <App />
      </LanguageProvider>,
    );
    const table = await screen.findByRole("table", { name: "Catalog management" });
    fireEvent.click(await within(table).findByRole("checkbox", { name: "Select Tea" }));
    expect(screen.getByText("1 products selected")).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/^Search catalog/), { target: { value: "Tea" } });
    await waitFor(() => expect(vi.mocked(listAdminProducts).mock.calls.length).toBeGreaterThan(1));
    expect(await within(table).findByRole("checkbox", { name: "Select Tea" })).toHaveProperty(
      "checked",
      true,
    );
    expect(screen.getByText("1 products selected")).toBeTruthy();
  });

  it("clears catalog selection when the effective role scope changes", async () => {
    window.history.replaceState(null, "", "/?section=catalog");
    vi.mocked(listAdminProducts).mockResolvedValue({
      items: [
        {
          id: 1,
          sku: "TEA",
          name: "Tea",
          category: "Beverages",
          pack: "case",
          priceUnit: "each",
          price: 100,
          stock: 10,
          images: [],
          active: true,
          updatedAt: "2026-10-30T00:00:00Z",
        },
      ],
      page: 1,
      limit: 10,
      totalCount: 1,
      nextPage: null,
    });
    const { rerender } = render(
      <LanguageProvider>
        <App />
      </LanguageProvider>,
    );
    const table = await screen.findByRole("table", { name: "Catalog management" });
    fireEvent.click(await within(table).findByRole("checkbox", { name: "Select Tea" }));
    expect(screen.getByText("1 products selected")).toBeTruthy();
    authState.role = "catalog_staff";
    fireEvent.change(screen.getByLabelText(/^Search catalog/), { target: { value: "Tea" } });
    rerender(
      <LanguageProvider>
        <App />
      </LanguageProvider>,
    );
    await waitFor(() => expect(screen.queryByText("1 products selected")).toBeNull());
    authState.role = "admin";
    fireEvent.change(screen.getByLabelText(/^Search catalog/), { target: { value: "Te" } });
    rerender(
      <LanguageProvider>
        <App />
      </LanguageProvider>,
    );
    await screen.findByText("0 products selected");
  });

  it("shows field validation and does not submit an invalid product", async () => {
    window.history.replaceState(null, "", "/?section=catalog");
    render(
      <LanguageProvider>
        <App />
      </LanguageProvider>,
    );
    fireEvent.click((await screen.findAllByRole("button", { name: "Add product" }))[0]);
    fireEvent.submit(
      screen.getAllByRole("button", { name: "Add product" }).at(-1)!.closest("form")!,
    );
    // SKU is optional and auto-generates when blank, so it is never required.
    expect(screen.queryByText("SKU is required.")).toBeNull();
    expect(screen.getByText("Product name is required.")).toBeTruthy();
    expect(screen.queryByText("Pack size is required.")).toBeNull();
    expect(screen.getAllByText("(Optional)").length).toBeGreaterThanOrEqual(1);
  });

  it("explains price and schedule failures while allowing a zero previous price", async () => {
    window.history.replaceState(null, "", "/?section=catalog");
    render(
      <LanguageProvider>
        <App />
      </LanguageProvider>,
    );
    fireEvent.click((await screen.findAllByRole("button", { name: "Add product" }))[0]);
    const form = screen.getAllByRole("button", { name: "Add product" }).at(-1)!.closest("form")!;
    fireEvent.change(screen.getByLabelText(/Product name/), { target: { value: "Fresh Tea" } });
    fireEvent.change(screen.getByLabelText(/Main category/), { target: { value: "Beverages" } });
    fireEvent.change(screen.getByRole("spinbutton", { name: /Price/ }), {
      target: { value: "10" },
    });
    fireEvent.change(screen.getByLabelText(/Previous price/), { target: { value: "0" } });
    fireEvent.change(screen.getByLabelText("Scheduled offer price"), {
      target: { value: "12" },
    });
    fireEvent.change(screen.getByLabelText("Offer starts"), {
      target: { value: "2030-01-02T10:00" },
    });
    fireEvent.change(screen.getByLabelText("Offer ends"), {
      target: { value: "2030-01-02T09:00" },
    });
    fireEvent.submit(form);

    expect(
      await screen.findByText("Scheduled offer price must be lower than the regular price."),
    ).toBeTruthy();
    expect(
      screen.getByText("Offer end must be after its start (Sri Lanka time, Asia/Colombo)."),
    ).toBeTruthy();
    expect(screen.queryByText("Previous price must be zero or more.")).toBeNull();
    expect(screen.queryByText("Enter a price greater than zero.")).toBeNull();
    expect(upsertProduct).not.toHaveBeenCalled();
  });

  it("distinguishes malformed money from a non-positive regular price", async () => {
    window.history.replaceState(null, "", "/?section=catalog");
    render(
      <LanguageProvider>
        <App />
      </LanguageProvider>,
    );
    fireEvent.click((await screen.findAllByRole("button", { name: "Add product" }))[0]);
    fireEvent.change(screen.getByLabelText(/Product name/), { target: { value: "Fresh Tea" } });
    fireEvent.change(screen.getByLabelText(/Main category/), { target: { value: "Beverages" } });
    fireEvent.change(screen.getByRole("spinbutton", { name: /Price/ }), {
      target: { value: "0" },
    });
    fireEvent.change(screen.getByLabelText(/Previous price/), { target: { value: "-1" } });
    const form = screen.getAllByRole("button", { name: "Add product" }).at(-1)!.closest("form")!;
    fireEvent.submit(form);
    expect(await screen.findByText("Regular price must be greater than zero.")).toBeTruthy();
    expect(screen.getByText("Previous price must be zero or more.")).toBeTruthy();

    fireEvent.change(screen.getByRole("spinbutton", { name: /Price/ }), {
      target: { value: "10.123" },
    });
    fireEvent.submit(form);
    expect(
      await screen.findByText("Use up to 12 digits before and 2 digits after the decimal point."),
    ).toBeTruthy();
    expect(upsertProduct).not.toHaveBeenCalled();
  });

  it("explains a zero offer price and identifies both required offer dates", async () => {
    window.history.replaceState(null, "", "/?section=catalog");
    render(
      <LanguageProvider>
        <App />
      </LanguageProvider>,
    );
    fireEvent.click((await screen.findAllByRole("button", { name: "Add product" }))[0]);
    fireEvent.change(screen.getByLabelText(/Product name/), { target: { value: "Fresh Tea" } });
    fireEvent.change(screen.getByLabelText(/Main category/), { target: { value: "Beverages" } });
    fireEvent.change(screen.getByRole("spinbutton", { name: /Price/ }), {
      target: { value: "10" },
    });
    fireEvent.change(screen.getByLabelText("Scheduled offer price"), { target: { value: "0" } });
    fireEvent.submit(
      screen.getAllByRole("button", { name: "Add product" }).at(-1)!.closest("form")!,
    );
    expect(
      await screen.findByText("Scheduled offer price must be greater than zero."),
    ).toBeTruthy();
    expect(
      screen.getByText("Enter when the offer starts (Sri Lanka time, Asia/Colombo)."),
    ).toBeTruthy();
    expect(
      screen.getByText("Enter when the offer ends (Sri Lanka time, Asia/Colombo)."),
    ).toBeTruthy();
    expect(upsertProduct).not.toHaveBeenCalled();
  });

  it("allows a new Pieces selling unit to use a configurable count", async () => {
    window.history.replaceState(null, "", "/?section=catalog");
    render(
      <LanguageProvider>
        <App />
      </LanguageProvider>,
    );
    fireEvent.click((await screen.findAllByRole("button", { name: "Add product" }))[0]);
    fireEvent.change(screen.getByRole("combobox", { name: "Price unit" }), {
      target: { value: "pcs" },
    });
    const pieces = screen.getByRole("spinbutton", { name: "Pieces per selling unit" });
    fireEvent.change(pieces, { target: { value: "60" } });
    expect((pieces as HTMLInputElement).value).toBe("60");
  });

  it("skips SKU availability for a blank SKU and keeps Add product enabled", async () => {
    window.history.replaceState(null, "", "/?section=catalog");
    render(
      <LanguageProvider>
        <App />
      </LanguageProvider>,
    );

    fireEvent.click((await screen.findAllByRole("button", { name: "Add product" }))[0]);
    const skuInput = screen.getByLabelText(/SKU/) as HTMLInputElement;
    // Positive control: a typed SKU reaches the debounced availability check.
    fireEvent.change(skuInput, { target: { value: "TEA-2" } });
    await waitFor(() =>
      expect(checkSkuAvailability).toHaveBeenCalledWith("TEA-2", expect.any(AbortSignal)),
    );
    vi.mocked(checkSkuAvailability).mockClear();

    fireEvent.change(skuInput, { target: { value: "   " } });
    await new Promise((resolve) => window.setTimeout(resolve, 400));
    expect(checkSkuAvailability).not.toHaveBeenCalled();
    expect(screen.queryByText("SKU is required.")).toBeNull();
    const saveButton = screen.getAllByRole("button", { name: "Add product" }).at(-1);
    expect((saveButton as HTMLButtonElement).disabled).toBe(false);
  });

  it("reports a blank-SKU save as a success status with the generated SKU, not an error alert", async () => {
    window.history.replaceState(null, "", "/?section=catalog");
    vi.mocked(upsertProduct).mockResolvedValueOnce({
      ok: true,
      product: {
        id: 2,
        sku: "ATC-GH-261013-A7K9Q2",
        name: "Fresh Tea",
        category: "Beverages",
        pack: "",
        priceUnit: "each" as const,
        price: 125,
        stock: 0,
        images: [],
        active: true,
        imageAssets: [],
      },
    });
    render(
      <LanguageProvider>
        <App />
      </LanguageProvider>,
    );

    fireEvent.click((await screen.findAllByRole("button", { name: "Add product" }))[0]);
    const form = screen.getAllByRole("button", { name: "Add product" }).at(-1)!.closest("form")!;
    fireEvent.change(screen.getByLabelText(/Product name/), { target: { value: "Fresh Tea" } });
    fireEvent.change(screen.getByLabelText(/Main category/), { target: { value: "Beverages" } });
    fireEvent.change(screen.getByRole("spinbutton", { name: /Price/ }), {
      target: { value: "125" },
    });
    fireEvent.submit(form);

    await waitFor(() => expect(upsertProduct).toHaveBeenCalledOnce());
    expect(vi.mocked(upsertProduct).mock.calls[0][0].sku).toBeUndefined();
    const notices = await screen.findAllByText("SKU auto-generated: ATC-GH-261013-A7K9Q2");
    expect(notices.length).toBeGreaterThan(0);
    for (const notice of notices) {
      expect(notice.closest('[role="status"]')).not.toBeNull();
      expect(notice.closest('[role="alert"]')).toBeNull();
    }
    expect(
      screen
        .queryAllByRole("alert")
        .some((alert) => alert.textContent?.includes("SKU auto-generated")),
    ).toBe(false);
    const skuInput = screen.getByLabelText(/SKU/) as HTMLInputElement;
    expect(skuInput.value).toBe("ATC-GH-261013-A7K9Q2");
    expect(skuInput.readOnly).toBe(true);
  });

  it("clears the generated-SKU notice when the Add dialog closes", async () => {
    window.history.replaceState(null, "", "/?section=catalog");
    vi.mocked(upsertProduct).mockResolvedValueOnce({
      ok: true,
      product: {
        id: 2,
        sku: "ATC-GH-261013-A7K9Q2",
        name: "Fresh Tea",
        category: "Beverages",
        pack: "",
        priceUnit: "each" as const,
        price: 125,
        stock: 0,
        images: [],
        active: true,
        imageAssets: [],
      },
    });
    render(
      <LanguageProvider>
        <App />
      </LanguageProvider>,
    );

    fireEvent.click((await screen.findAllByRole("button", { name: "Add product" }))[0]);
    const form = screen.getAllByRole("button", { name: "Add product" }).at(-1)!.closest("form")!;
    fireEvent.change(screen.getByLabelText(/Product name/), { target: { value: "Fresh Tea" } });
    fireEvent.change(screen.getByLabelText(/Main category/), { target: { value: "Beverages" } });
    fireEvent.change(screen.getByRole("spinbutton", { name: /Price/ }), {
      target: { value: "125" },
    });
    fireEvent.submit(form);

    await screen.findAllByText("SKU auto-generated: ATC-GH-261013-A7K9Q2");
    // The dialog's footer Close button is the last "Close" in the DOM order.
    fireEvent.click(screen.getAllByRole("button", { name: "Close" }).at(-1)!);
    await waitFor(() =>
      expect(screen.queryByText("SKU auto-generated: ATC-GH-261013-A7K9Q2")).toBeNull(),
    );
  });

  it("accepts a 60-character explicit SKU at the length limit", async () => {
    window.history.replaceState(null, "", "/?section=catalog");
    const sixtyCharacterSku = "A".repeat(60);
    vi.mocked(upsertProduct).mockResolvedValueOnce({
      ok: true,
      product: {
        id: 2,
        sku: sixtyCharacterSku,
        name: "Fresh Tea",
        category: "Beverages",
        pack: "",
        priceUnit: "each" as const,
        price: 125,
        stock: 0,
        images: [],
        active: true,
        imageAssets: [],
      },
    });
    render(
      <LanguageProvider>
        <App />
      </LanguageProvider>,
    );

    fireEvent.click((await screen.findAllByRole("button", { name: "Add product" }))[0]);
    const form = screen.getAllByRole("button", { name: "Add product" }).at(-1)!.closest("form")!;
    fireEvent.change(screen.getByLabelText(/SKU/), { target: { value: sixtyCharacterSku } });
    fireEvent.change(screen.getByLabelText(/Product name/), { target: { value: "Fresh Tea" } });
    fireEvent.change(screen.getByLabelText(/Main category/), { target: { value: "Beverages" } });
    fireEvent.change(screen.getByRole("spinbutton", { name: /Price/ }), {
      target: { value: "125" },
    });
    fireEvent.submit(form);

    await waitFor(() => expect(upsertProduct).toHaveBeenCalledOnce());
    expect(vi.mocked(upsertProduct).mock.calls[0][0].sku).toBe(sixtyCharacterSku);
    expect(screen.queryByText("Check this value and try again.")).toBeNull();
  });

  it("rejects a 61-character SKU with the field message and does not save", async () => {
    window.history.replaceState(null, "", "/?section=catalog");
    render(
      <LanguageProvider>
        <App />
      </LanguageProvider>,
    );

    fireEvent.click((await screen.findAllByRole("button", { name: "Add product" }))[0]);
    const form = screen.getAllByRole("button", { name: "Add product" }).at(-1)!.closest("form")!;
    const skuInput = screen.getByLabelText(/SKU/) as HTMLInputElement;
    fireEvent.change(skuInput, { target: { value: "A".repeat(61) } });
    fireEvent.change(screen.getByLabelText(/Product name/), { target: { value: "Fresh Tea" } });
    fireEvent.change(screen.getByLabelText(/Main category/), { target: { value: "Beverages" } });
    fireEvent.change(screen.getByRole("spinbutton", { name: /Price/ }), {
      target: { value: "125" },
    });
    fireEvent.submit(form);

    expect(await screen.findByText("SKU must be at most 60 characters.")).toBeTruthy();
    expect(skuInput.getAttribute("aria-invalid")).toBe("true");
    expect(upsertProduct).not.toHaveBeenCalled();
  });

  it("accepts backend-matching text limits, including Unicode code points", async () => {
    window.history.replaceState(null, "", "/?section=catalog");
    const sku = "S".repeat(60);
    const name = "N".repeat(180);
    const description = "D".repeat(10000);
    const pack = "P".repeat(120);
    const badge = "B".repeat(40);
    const localizedName = "த".repeat(180);
    const localizedDescription = "😀".repeat(10000);
    const localizedPack = "ப".repeat(120);
    vi.mocked(upsertProduct).mockResolvedValueOnce({
      ok: true,
      product: {
        id: 2,
        sku,
        name,
        category: "Beverages",
        pack,
        priceUnit: "each" as const,
        price: 125,
        stock: 0,
        images: [],
        active: true,
        imageAssets: [],
      },
    });
    render(
      <LanguageProvider>
        <App />
      </LanguageProvider>,
    );

    fireEvent.click((await screen.findAllByRole("button", { name: "Add product" }))[0]);
    const form = (await screen.findByLabelText(/SKU/)).closest("form")!;
    fireEvent.change(form.querySelector('[name="sku"]')!, { target: { value: sku } });
    fireEvent.change(form.querySelector('[name="product-name"]')!, { target: { value: name } });
    fireEvent.change(form.querySelector('[name="product-description"]')!, {
      target: { value: description },
    });
    fireEvent.change(form.querySelector('[name="pack"]')!, { target: { value: pack } });
    fireEvent.change(form.querySelector('[name="badge"]')!, { target: { value: badge } });
    fireEvent.change(screen.getByLabelText(/Main category/), {
      target: { value: "Beverages" },
    });
    fireEvent.change(screen.getByRole("spinbutton", { name: /Price/ }), {
      target: { value: "125" },
    });
    fireEvent.click(screen.getByRole("button", { name: "தமிழ்" }));
    fireEvent.change(form.querySelector('[name="product-name"]')!, {
      target: { value: localizedName },
    });
    fireEvent.change(form.querySelector('[name="product-description"]')!, {
      target: { value: localizedDescription },
    });
    fireEvent.change(form.querySelector('[name="localized-pack"]')!, {
      target: { value: localizedPack },
    });
    fireEvent.submit(form);

    await waitFor(() => expect(upsertProduct).toHaveBeenCalledOnce());
    expect(upsertProduct).toHaveBeenCalledWith(
      expect.objectContaining({
        sku,
        name,
        description,
        pack,
        badge,
        localized: {
          ta: { name: localizedName, description: localizedDescription, pack: localizedPack },
        },
      }),
    );
  });

  it.each([
    { label: "Product name", control: "product-name", maximum: 180 },
    { label: "Product description", control: "product-description", maximum: 10000 },
    { label: "Pack size", control: "pack", maximum: 120 },
    { label: "Badge", control: "badge", maximum: 40 },
    { label: "Product name", control: "product-name", maximum: 180, locale: "தமிழ்" },
    {
      label: "Product description",
      control: "product-description",
      maximum: 10000,
      locale: "தமிழ்",
    },
    { label: "Pack size", control: "localized-pack", maximum: 120, locale: "தமிழ்" },
  ])("identifies the $label limit before sending an overlong value", async (testCase) => {
    window.history.replaceState(null, "", "/?section=catalog");
    render(
      <LanguageProvider>
        <App />
      </LanguageProvider>,
    );

    fireEvent.click((await screen.findAllByRole("button", { name: "Add product" }))[0]);
    const form = (await screen.findByLabelText(/SKU/)).closest("form")!;
    fireEvent.change(form.querySelector('[name="sku"]')!, { target: { value: "TEXT-LIMIT-QA" } });
    fireEvent.change(form.querySelector('[name="product-name"]')!, {
      target: { value: "Fresh Tea" },
    });
    fireEvent.change(screen.getByLabelText(/Main category/), {
      target: { value: "Beverages" },
    });
    fireEvent.change(screen.getByRole("spinbutton", { name: /Price/ }), {
      target: { value: "125" },
    });
    if (testCase.locale) {
      fireEvent.click(screen.getByRole("button", { name: testCase.locale }));
    }
    const overlong = "X".repeat(testCase.maximum + 1);
    const control = form.querySelector(`[name="${testCase.control}"]`)!;
    fireEvent.change(control, { target: { value: overlong } });
    fireEvent.submit(form);

    expect(
      await screen.findAllByText(
        `${testCase.label} must be at most ${testCase.maximum} characters.`,
      ),
    ).not.toHaveLength(0);
    expect((control as HTMLInputElement | HTMLTextAreaElement).value).toBe(overlong);
    expect(upsertProduct).not.toHaveBeenCalled();
  });

  it("keeps duplicate SKU feedback distinct from the length constraint", async () => {
    window.history.replaceState(null, "", "/?section=catalog");
    vi.mocked(upsertProduct).mockRejectedValueOnce(
      new RequestError("SKU_ALREADY_EXISTS", 409, "SKU_ALREADY_EXISTS", {
        errors: [{ field: "sku", code: "SKU_ALREADY_EXISTS" }],
      }),
    );
    render(
      <LanguageProvider>
        <App />
      </LanguageProvider>,
    );

    fireEvent.click((await screen.findAllByRole("button", { name: "Add product" }))[0]);
    const form = (await screen.findByLabelText(/SKU/)).closest("form")!;
    fireEvent.change(form.querySelector('[name="sku"]')!, { target: { value: "TEA" } });
    fireEvent.change(form.querySelector('[name="product-name"]')!, {
      target: { value: "Fresh Tea" },
    });
    fireEvent.change(screen.getByLabelText(/Main category/), {
      target: { value: "Beverages" },
    });
    fireEvent.change(screen.getByRole("spinbutton", { name: /Price/ }), {
      target: { value: "125" },
    });
    fireEvent.submit(form);

    await screen.findByText("This SKU already belongs to another product.", {
      selector: "#product-sku-error",
    });
    expect(document.getElementById("product-sku-error")?.textContent).toBe(
      "This SKU already belongs to another product.",
    );
    expect(screen.queryByText("SKU must be at most 60 characters.")).toBeNull();
  });

  it.each([
    { field: "price", code: "decimal_max_digits", message: "money format" },
    { field: "price", code: "greater_than", message: "regular price" },
    { field: "old_price", code: "greater_than_equal", message: "previous price" },
    { field: "offer_price", code: "greater_than", message: "offer price" },
    { field: "stock", code: "int_from_float", message: "stock range" },
    { field: "minimum_order", code: "greater_than_equal", message: "integer range" },
    { field: "max_quantity", code: "MAX_BELOW_MINIMUM", message: "ordering" },
  ])("maps server $field/$code validation to the matching guidance", async (testCase) => {
    window.history.replaceState(null, "", "/?section=catalog");
    vi.mocked(upsertProduct).mockRejectedValueOnce(
      new RequestError("invalid amount", 422, "VALIDATION_ERROR", {
        errors: [{ field: testCase.field, code: testCase.code }],
      }),
    );
    render(
      <LanguageProvider>
        <App />
      </LanguageProvider>,
    );

    fireEvent.click((await screen.findAllByRole("button", { name: "Add product" }))[0]);
    const form = (await screen.findByLabelText(/SKU/)).closest("form")!;
    fireEvent.change(form.querySelector('[name="product-name"]')!, {
      target: { value: "Fresh Tea" },
    });
    fireEvent.change(screen.getByLabelText(/Main category/), {
      target: { value: "Beverages" },
    });
    fireEvent.change(screen.getByRole("spinbutton", { name: /Price/ }), {
      target: { value: "10" },
    });
    if (testCase.field === "old_price")
      fireEvent.change(screen.getByLabelText(/Previous price/), { target: { value: "0" } });
    if (testCase.field === "offer_price") {
      fireEvent.change(screen.getByLabelText("Scheduled offer price"), { target: { value: "8" } });
      fireEvent.change(screen.getByLabelText("Offer starts"), {
        target: { value: "2030-01-01T10:00" },
      });
      fireEvent.change(screen.getByLabelText("Offer ends"), {
        target: { value: "2030-01-02T10:00" },
      });
    }
    fireEvent.submit(form);

    const guidanceByMessage = {
      "money format": "Use up to 12 digits before and 2 digits after the decimal point.",
      "regular price": "Regular price must be greater than zero.",
      "previous price": "Previous price must be zero or more.",
      "offer price": "Scheduled offer price must be greater than zero.",
      "stock range": "Enter a whole number from 0 to 2,147,483,647.",
      "integer range": "Enter a whole number from 1 to 2,147,483,647.",
      ordering:
        "Use a whole number within the supported range. Maximum must not be below minimum order.",
    } as const;
    const guidance = guidanceByMessage[testCase.message as keyof typeof guidanceByMessage];
    expect(
      await screen.findByText(guidance, { selector: `#product-${testCase.field}-error` }),
    ).toBeTruthy();
  });

  it("explains an invalid schedule start and an already-past changed offer end", async () => {
    window.history.replaceState(null, "", "/?section=catalog");
    render(
      <LanguageProvider>
        <App />
      </LanguageProvider>,
    );
    fireEvent.click((await screen.findAllByRole("button", { name: "Add product" }))[0]);
    const form = screen.getAllByRole("button", { name: "Add product" }).at(-1)!.closest("form")!;
    fireEvent.change(screen.getByLabelText(/Product name/), { target: { value: "Fresh Tea" } });
    fireEvent.change(screen.getByLabelText(/Main category/), { target: { value: "Beverages" } });
    fireEvent.change(screen.getByRole("spinbutton", { name: /Price/ }), {
      target: { value: "10" },
    });
    fireEvent.change(screen.getByLabelText("Scheduled offer price"), { target: { value: "8" } });
    fireEvent.change(screen.getByLabelText("Offer starts"), {
      target: { value: "2030-01-01T10:00:30" },
    });
    fireEvent.change(screen.getByLabelText("Offer ends"), {
      target: { value: "2030-01-02T10:00" },
    });
    fireEvent.submit(form);
    expect(
      await screen.findByText(
        "Enter a valid offer date and time in Sri Lanka time (Asia/Colombo).",
      ),
    ).toBeTruthy();

    fireEvent.change(screen.getByLabelText("Offer starts"), {
      target: { value: "2020-01-01T10:00" },
    });
    fireEvent.change(screen.getByLabelText("Offer ends"), {
      target: { value: "2020-01-02T10:00" },
    });
    fireEvent.submit(form);
    expect(
      await screen.findByText(
        "For a changed offer, its end must be in the future (Sri Lanka time, Asia/Colombo).",
      ),
    ).toBeTruthy();
    expect(upsertProduct).not.toHaveBeenCalled();
  });

  it("prevents duplicate product creation while the first save is pending", async () => {
    window.history.replaceState(null, "", "/?section=catalog");
    let resolveSave!: (value: Awaited<ReturnType<typeof upsertProduct>>) => void;
    vi.mocked(upsertProduct).mockReturnValueOnce(
      new Promise((resolve) => {
        resolveSave = resolve;
      }),
    );
    render(
      <LanguageProvider>
        <App />
      </LanguageProvider>,
    );

    fireEvent.click((await screen.findAllByRole("button", { name: "Add product" }))[0]);
    const form = screen.getAllByRole("button", { name: "Add product" }).at(-1)!.closest("form")!;
    fireEvent.change(screen.getByLabelText(/SKU/), { target: { value: "TEA-2" } });
    fireEvent.change(screen.getByLabelText(/Product name/), { target: { value: "Fresh Tea" } });
    fireEvent.change(screen.getByLabelText(/Main category/), { target: { value: "Beverages" } });
    fireEvent.change(screen.getByRole("spinbutton", { name: /Price/ }), {
      target: { value: "125" },
    });

    fireEvent.submit(form);
    fireEvent.submit(form);
    await waitFor(() => expect(upsertProduct).toHaveBeenCalledOnce());
    expect((screen.getByRole("button", { name: "Saving…" }) as HTMLButtonElement).disabled).toBe(
      true,
    );

    resolveSave({
      ok: true,
      product: {
        id: 2,
        sku: "TEA-2",
        name: "Fresh Tea",
        category: "Beverages",
        pack: "",
        priceUnit: "each" as const,
        price: 125,
        stock: 0,
        images: [],
        active: true,
        imageAssets: [],
      },
    });
    await waitFor(() => expect(screen.queryByRole("button", { name: "Saving…" })).toBeNull());
  });

  it.each([
    ["தமிழ்", "ta", "தேநீர்"],
    ["සිංහල", "si", "තේ"],
  ] as const)(
    "returns Add product validation to English from the %s tab and preserves the translation",
    async (tab, language, translatedName) => {
      window.history.replaceState(null, "", "/?section=catalog");
      vi.mocked(upsertProduct).mockResolvedValueOnce({
        ok: true,
        product: {
          id: 2,
          sku: "TEA-2",
          name: "Fresh Tea",
          category: "Beverages",
          pack: "",
          priceUnit: "each" as const,
          price: 125,
          stock: 0,
          images: [],
          active: true,
          imageAssets: [],
        },
      });
      render(
        <LanguageProvider>
          <App />
        </LanguageProvider>,
      );

      fireEvent.click((await screen.findAllByRole("button", { name: "Add product" }))[0]);
      const saveButton = screen.getAllByRole("button", { name: "Add product" }).at(-1)!;
      const form = saveButton.closest("form")!;
      fireEvent.click(screen.getByRole("button", { name: tab }));
      fireEvent.change(screen.getByLabelText("Product name"), {
        target: { value: translatedName },
      });
      fireEvent.submit(form);

      await waitFor(() => expect(screen.getByText("Product name is required.")).toBeTruthy());
      const englishButton = screen.getByRole("button", { name: "English" });
      const canonicalName = screen.getByLabelText(/Product name/);
      expect(englishButton.getAttribute("aria-pressed")).toBe("true");
      await waitFor(() => expect(document.activeElement).toBe(canonicalName));
      expect(canonicalName.getAttribute("aria-invalid")).toBe("true");
      expect(canonicalName.getAttribute("aria-describedby")).toBe("product-name-error");

      const translatedTab = screen.getByRole("button", { name: tab });
      fireEvent.click(translatedTab);
      translatedTab.focus();
      expect(document.activeElement).toBe(translatedTab);
      fireEvent.submit(form);
      await waitFor(() =>
        expect(document.activeElement).toBe(screen.getByLabelText(/Product name/)),
      );

      fireEvent.click(englishButton);
      fireEvent.change(screen.getByLabelText(/Product name/), {
        target: { value: "Fresh Tea" },
      });
      fireEvent.change(screen.getByLabelText(/SKU/), { target: { value: "TEA-2" } });
      fireEvent.change(screen.getByLabelText(/Main category/), {
        target: { value: "Beverages" },
      });
      fireEvent.change(screen.getByRole("spinbutton", { name: /Price/ }), {
        target: { value: "125" },
      });
      fireEvent.submit(form);

      await waitFor(() => expect(upsertProduct).toHaveBeenCalledOnce());
      expect(upsertProduct).toHaveBeenCalledWith(
        expect.objectContaining({
          name: "Fresh Tea",
          localized: expect.objectContaining({
            [language]: expect.objectContaining({ name: translatedName }),
          }),
        }),
      );
    },
  );

  it.each([
    ["தமிழ்", "ta", "புதிய தேநீர்"],
    ["සිංහල", "si", "නව තේ"],
  ] as const)(
    "returns Edit product validation to English from the %s tab without stealing later tab focus",
    async (tab, language, translatedName) => {
      window.history.replaceState(null, "", "/?section=catalog");
      render(
        <LanguageProvider>
          <App />
        </LanguageProvider>,
      );

      fireEvent.click((await screen.findAllByRole("button", { name: "Edit" }))[0]);
      await screen.findByRole("heading", { name: "Tea" });
      await waitFor(() =>
        expect((screen.getByLabelText("Product name") as HTMLInputElement).disabled).toBe(false),
      );
      const saveButton = screen.getByRole("button", { name: "Save changes" });
      const form = saveButton.closest("form")!;
      fireEvent.change(screen.getByLabelText("Product name"), { target: { value: "   " } });
      fireEvent.click(screen.getByRole("button", { name: tab }));
      fireEvent.change(screen.getByLabelText("Product name"), {
        target: { value: translatedName },
      });
      fireEvent.submit(form);

      await waitFor(() => expect(screen.getByText("Product name is required.")).toBeTruthy());
      const canonicalName = screen.getByLabelText(/Product name/);
      expect(screen.getByRole("button", { name: "English" }).getAttribute("aria-pressed")).toBe(
        "true",
      );
      await waitFor(() => expect(document.activeElement).toBe(canonicalName));
      expect(canonicalName.getAttribute("aria-describedby")).toBe("product-name-error");

      const translatedTab = screen.getByRole("button", { name: tab });
      fireEvent.click(translatedTab);
      translatedTab.focus();
      expect(document.activeElement).toBe(translatedTab);
      fireEvent.submit(form);
      await waitFor(() =>
        expect(document.activeElement).toBe(screen.getByLabelText(/Product name/)),
      );

      fireEvent.change(screen.getByLabelText(/Product name/), {
        target: { value: "Updated Tea" },
      });
      fireEvent.submit(form);

      await waitFor(() => expect(patchProduct).toHaveBeenCalledOnce());
      expect(patchProduct).toHaveBeenCalledWith(
        1,
        expect.objectContaining({
          name: "Updated Tea",
          localized: expect.objectContaining({
            [language]: expect.objectContaining({ name: translatedName }),
          }),
        }),
      );
    },
  );

  it("translates catalog API error codes into actionable messages", async () => {
    window.history.replaceState(null, "", "/?section=catalog");
    vi.mocked(listAdminProducts).mockRejectedValue(
      new RequestError("Upload failed", 422, "UPLOAD_TYPE_REJECTED"),
    );

    render(
      <LanguageProvider>
        <App />
      </LanguageProvider>,
    );

    expect(await screen.findByText("Only JPEG, PNG, WebP, or AVIF allowed")).toBeTruthy();
  });

  it.each([
    { field: "stock", value: "1.5", minimum: "0", errorId: "product-stock-error" },
    { field: "minimum_order", value: "0", minimum: "1", errorId: "product-minimum_order-error" },
    {
      field: "order_increment",
      value: "-1",
      minimum: "1",
      errorId: "product-order_increment-error",
    },
    {
      field: "max_quantity",
      value: "2147483648",
      minimum: "1",
      errorId: "product-max_quantity-error",
    },
    { field: "featured_rank", value: "1.5", minimum: "0", errorId: "product-featured_rank-error" },
    { field: "pieces_per_unit", value: "0", minimum: "1", errorId: "pieces-per-unit-error" },
  ])(
    "explains the permitted numeric range for $field",
    async ({ field, value, minimum, errorId }) => {
      window.history.replaceState(null, "", "/?section=catalog");
      render(
        <LanguageProvider>
          <App />
        </LanguageProvider>,
      );

      fireEvent.click((await screen.findAllByRole("button", { name: "Add product" }))[0]);
      const form = (await screen.findByLabelText(/SKU/)).closest("form")!;
      fireEvent.change(form.querySelector('[name="product-name"]')!, {
        target: { value: "Fresh Tea" },
      });
      fireEvent.change(screen.getByLabelText(/Main category/), { target: { value: "Beverages" } });
      fireEvent.change(screen.getByRole("spinbutton", { name: /Price/ }), {
        target: { value: "10" },
      });
      if (field === "pieces_per_unit") {
        fireEvent.change(form.querySelector('[name="price_unit"]')!, { target: { value: "pcs" } });
      }
      fireEvent.change(form.querySelector(`[name="${field}"]`)!, { target: { value } });
      fireEvent.submit(form);

      expect(
        await screen.findByText(`Enter a whole number from ${minimum} to 2,147,483,647.`, {
          selector: `#${errorId}`,
        }),
      ).toBeTruthy();
      expect(upsertProduct).not.toHaveBeenCalled();
    },
  );

  it("explains the low-stock threshold range in the authorized edit form", async () => {
    authState.withLowStockAlertManage = true;
    window.history.replaceState(null, "", "/?section=catalog");
    render(
      <LanguageProvider>
        <App />
      </LanguageProvider>,
    );

    fireEvent.click((await screen.findAllByRole("button", { name: "Edit" }))[0]);
    const dialog = await screen.findByRole("dialog");
    await waitFor(() =>
      expect((within(dialog).getByLabelText("Product name") as HTMLInputElement).disabled).toBe(
        false,
      ),
    );
    fireEvent.change(within(dialog).getByLabelText(/Low stock threshold/), {
      target: { value: "-1" },
    });
    fireEvent.submit(dialog.querySelector("form")!);

    expect(
      await within(dialog).findByText("Enter a whole number from 0 to 2,147,483,647.", {
        selector: "#product-low-stock-threshold-error",
      }),
    ).toBeTruthy();
    expect(patchProduct).not.toHaveBeenCalled();

    vi.mocked(patchProduct).mockRejectedValueOnce(
      new RequestError("Invalid threshold", 422, "VALIDATION_ERROR", {
        errors: [{ field: "low_stock_threshold", code: "int_type" }],
      }),
    );
    fireEvent.change(within(dialog).getByLabelText(/Low stock threshold/), {
      target: { value: "5" },
    });
    fireEvent.submit(dialog.querySelector("form")!);

    expect(
      await within(dialog).findByText("Enter a whole number from 0 to 2,147,483,647.", {
        selector: "#product-low-stock-threshold-error",
      }),
    ).toBeTruthy();
    expect(patchProduct).toHaveBeenCalledWith(
      1,
      expect.objectContaining({ low_stock_threshold: 5 }),
    );
  });

  it("keeps optional blank stock and maximum values valid while requiring minimum order", async () => {
    window.history.replaceState(null, "", "/?section=catalog");
    render(
      <LanguageProvider>
        <App />
      </LanguageProvider>,
    );

    fireEvent.click((await screen.findAllByRole("button", { name: "Add product" }))[0]);
    const form = (await screen.findByLabelText(/SKU/)).closest("form")!;
    fireEvent.change(form.querySelector('[name="product-name"]')!, {
      target: { value: "Fresh Tea" },
    });
    fireEvent.change(screen.getByLabelText(/Main category/), { target: { value: "Beverages" } });
    fireEvent.change(screen.getByRole("spinbutton", { name: /Price/ }), {
      target: { value: "10" },
    });
    fireEvent.change(form.querySelector('[name="minimum_order"]')!, { target: { value: "" } });
    fireEvent.submit(form);

    expect(
      await screen.findByText("Enter a whole number from 1 to 2,147,483,647.", {
        selector: "#product-minimum_order-error",
      }),
    ).toBeTruthy();
    expect(upsertProduct).not.toHaveBeenCalled();

    vi.mocked(upsertProduct).mockRejectedValueOnce(
      new RequestError("Request rejected after server validation", 422, "VALIDATION_ERROR"),
    );
    fireEvent.change(form.querySelector('[name="minimum_order"]')!, { target: { value: "1" } });
    fireEvent.submit(form);
    await waitFor(() => expect(upsertProduct).toHaveBeenCalledOnce());
    expect(upsertProduct).toHaveBeenCalledWith(
      expect.objectContaining({ stock: 0, minimum_order: 1, max_quantity: null }),
    );
  });

  it("explains when maximum quantity is below minimum order", async () => {
    window.history.replaceState(null, "", "/?section=catalog");
    render(
      <LanguageProvider>
        <App />
      </LanguageProvider>,
    );
    fireEvent.click((await screen.findAllByRole("button", { name: "Add product" }))[0]);
    const form = (await screen.findByLabelText(/SKU/)).closest("form")!;
    fireEvent.change(form.querySelector('[name="product-name"]')!, {
      target: { value: "Fresh Tea" },
    });
    fireEvent.change(screen.getByLabelText(/Main category/), { target: { value: "Beverages" } });
    fireEvent.change(screen.getByRole("spinbutton", { name: /Price/ }), {
      target: { value: "10" },
    });
    fireEvent.change(form.querySelector('[name="minimum_order"]')!, { target: { value: "5" } });
    fireEvent.change(form.querySelector('[name="max_quantity"]')!, { target: { value: "4" } });
    fireEvent.submit(form);

    expect(
      await screen.findByText(
        "Use a whole number within the supported range. Maximum must not be below minimum order.",
        { selector: "#product-max_quantity-error" },
      ),
    ).toBeTruthy();
    expect(upsertProduct).not.toHaveBeenCalled();
  });

  it("distinguishes fixed selling-unit counts from custom-unit label errors", async () => {
    window.history.replaceState(null, "", "/?section=catalog");
    vi.mocked(upsertProduct).mockRejectedValueOnce(
      new RequestError("Invalid fixed count", 422, "VALIDATION_ERROR", {
        errors: [{ field: "pieces_per_unit", code: "SELLING_UNIT_COUNT_MISMATCH" }],
      }),
    );
    render(
      <LanguageProvider>
        <App />
      </LanguageProvider>,
    );
    fireEvent.click((await screen.findAllByRole("button", { name: "Add product" }))[0]);
    const form = (await screen.findByLabelText(/SKU/)).closest("form")!;
    fireEvent.change(form.querySelector('[name="product-name"]')!, {
      target: { value: "Fresh Tea" },
    });
    fireEvent.change(screen.getByLabelText(/Main category/), { target: { value: "Beverages" } });
    fireEvent.change(screen.getByRole("spinbutton", { name: /Price/ }), {
      target: { value: "10" },
    });
    fireEvent.submit(form);

    expect(
      await screen.findByText(
        "This unit has a fixed piece count. Use that count or select Pieces to enter a custom count.",
        { selector: "#product-price-unit-error" },
      ),
    ).toBeTruthy();

    cleanup();
    vi.mocked(upsertProduct)
      .mockReset()
      .mockRejectedValueOnce(
        new RequestError("Invalid custom label", 422, "VALIDATION_ERROR", {
          errors: [{ field: "custom_unit_label", code: "INVALID_CUSTOM_UNIT_LABEL" }],
        }),
      );
    window.history.replaceState(null, "", "/?section=catalog");
    render(
      <LanguageProvider>
        <App />
      </LanguageProvider>,
    );
    fireEvent.click((await screen.findAllByRole("button", { name: "Add product" }))[0]);
    const customForm = (await screen.findByLabelText(/SKU/)).closest("form")!;
    fireEvent.change(customForm.querySelector('[name="product-name"]')!, {
      target: { value: "Fresh Tea" },
    });
    fireEvent.change(screen.getByLabelText(/Main category/), { target: { value: "Beverages" } });
    fireEvent.change(screen.getByRole("spinbutton", { name: /Price/ }), {
      target: { value: "10" },
    });
    fireEvent.change(customForm.querySelector('[name="price_unit"]')!, {
      target: { value: "custom" },
    });
    fireEvent.change(screen.getByLabelText("Unit name"), { target: { value: "Tea unit" } });
    fireEvent.submit(customForm);

    expect(
      await screen.findByText("Use 1–40 printable characters with no leading or trailing spaces.", {
        selector: "#custom-unit-name-error",
      }),
    ).toBeTruthy();
  });

  it("explains duplicate category errors and preserves the name for correction", async () => {
    vi.mocked(createCategory).mockRejectedValue(
      new RequestError(
        "Category Already Exists",
        409,
        "CATEGORY_ALREADY_EXISTS",
        null,
        "duplicate-reference",
      ),
    );
    window.history.replaceState(null, "", "/?section=catalog");
    render(
      <LanguageProvider>
        <App />
      </LanguageProvider>,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Manage categories" }));
    const dialog = await screen.findByRole("dialog", { name: "Manage categories" });
    fireEvent.change(within(dialog).getByPlaceholderText("Enter category name"), {
      target: { value: "HIGHLIGHTER" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Add category" }));
    expect(
      await within(dialog).findByText(/A category with this name already exists/),
    ).toBeTruthy();
    expect(
      (within(dialog).getByPlaceholderText("Enter category name") as HTMLInputElement).value,
    ).toBe("HIGHLIGHTER");
    expect(within(dialog).queryByText(/Something went wrong/)).toBeNull();
  });

  it("deletes a confirmed empty subcategory and refreshes the catalog state", async () => {
    const root = { id: 31, name: "Delete test root", sortOrder: 1, active: true };
    const child = {
      id: 32,
      name: "Delete test child",
      sortOrder: 1,
      active: true,
      parentId: root.id,
      depth: 2,
      path: [root.name, "Delete test child"],
      ancestorIds: [root.id],
      effectiveActive: true,
    };
    vi.mocked(listCategories).mockResolvedValue([root, child]);
    window.history.replaceState(null, "", "/?section=catalog");
    render(
      <LanguageProvider>
        <App />
      </LanguageProvider>,
    );

    fireEvent.click(await screen.findByRole("button", { name: "Manage categories" }));
    const dialog = await screen.findByRole("dialog", { name: "Manage categories" });
    fireEvent.change(within(dialog).getByRole("combobox", { name: "Level 1 · Main category" }), {
      target: { value: String(root.id) },
    });
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Delete subcategory Delete test child" }),
    );
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete subcategory" }));

    await waitFor(() => expect(deleteCategory).toHaveBeenCalledWith(child.id));
  });

  it("shows an actionable message when assigned products prevent category deletion", async () => {
    const root = { id: 41, name: "Assigned root", sortOrder: 1, active: true };
    const child = {
      id: 42,
      name: "Assigned child",
      sortOrder: 1,
      active: true,
      parentId: root.id,
      depth: 2,
      path: [root.name, "Assigned child"],
      ancestorIds: [root.id],
      effectiveActive: true,
    };
    vi.mocked(listCategories).mockResolvedValue([root, child]);
    vi.mocked(deleteCategory).mockRejectedValue(
      new RequestError("Category has products", 409, "CATEGORY_HAS_PRODUCTS"),
    );
    window.history.replaceState(null, "", "/?section=catalog");
    render(
      <LanguageProvider>
        <App />
      </LanguageProvider>,
    );

    fireEvent.click(await screen.findByRole("button", { name: "Manage categories" }));
    const dialog = await screen.findByRole("dialog", { name: "Manage categories" });
    fireEvent.change(within(dialog).getByRole("combobox", { name: "Level 1 · Main category" }), {
      target: { value: String(root.id) },
    });
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Delete subcategory Assigned child" }),
    );
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete subcategory" }));

    expect(
      await within(dialog).findByRole("heading", { name: "Assigned products prevent deletion" }),
    ).toBeTruthy();
    const assignedProducts = within(dialog).getByRole("link", { name: "View assigned products" });
    const assignedQuery = new URLSearchParams(assignedProducts.getAttribute("href")?.split("?")[1]);
    expect(assignedQuery.get("section")).toBe("catalog");
    expect(assignedQuery.get("catalogCategory")).toBe(child.name);
    expect(assignedQuery.get("catalogActivity")).toBe("all");
    expect(assignedQuery.get("catalogSearch")).toBeNull();
    expect(assignedQuery.get("catalogStock")).toBeNull();
  });

  it("explains why a category with active products cannot be disabled", async () => {
    vi.mocked(updateCategory).mockRejectedValue(
      new RequestError("Category has active products", 409, "CATEGORY_HAS_ACTIVE_PRODUCTS"),
    );
    window.history.replaceState(null, "", "/?section=catalog");
    render(
      <LanguageProvider>
        <App />
      </LanguageProvider>,
    );

    fireEvent.click(await screen.findByRole("button", { name: "Manage categories" }));
    const manager = await screen.findByRole("dialog", { name: "Manage categories" });
    fireEvent.click(within(manager).getByRole("button", { name: "Disable" }));
    const confirmation = await screen.findByRole("dialog", { name: "Disable: Beverages" });
    fireEvent.click(within(confirmation).getByRole("button", { name: "Disable" }));

    expect(
      await within(confirmation).findByRole("heading", {
        name: "Active products prevent deactivation",
      }),
    ).toBeTruthy();
    const activeProducts = within(confirmation).getByRole("link", {
      name: "View active products",
    });
    const activeQuery = new URLSearchParams(activeProducts.getAttribute("href")?.split("?")[1]);
    expect(activeQuery.get("catalogCategory")).toBe("Beverages");
    expect(activeQuery.get("catalogActivity") ?? "active").toBe("active");
    expect(within(confirmation).queryByText("CATEGORY_HAS_ACTIVE_PRODUCTS")).toBeNull();
    fireEvent.click(within(confirmation).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog", { name: "Disable: Beverages" })).toBeNull();
    fireEvent.click(within(manager).getByRole("button", { name: "Disable" }));
    const reopenedConfirmation = await screen.findByRole("dialog", {
      name: "Disable: Beverages",
    });
    fireEvent.click(within(reopenedConfirmation).getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog", { name: "Disable: Beverages" })).toBeNull();
  });

  it("clears old category-toggle recovery when a retry fails for a different reason", async () => {
    vi.mocked(updateCategory)
      .mockRejectedValueOnce(
        new RequestError(
          "Category has active products",
          409,
          "CATEGORY_HAS_ACTIVE_PRODUCTS",
          null,
          "old-toggle-reference",
        ),
      )
      .mockRejectedValueOnce(
        new RequestError("Private update failure", 503, "UPSTREAM_FAILURE", null, "new-reference"),
      );
    window.history.replaceState(null, "", "/?section=catalog");
    render(
      <LanguageProvider>
        <App />
      </LanguageProvider>,
    );

    fireEvent.click(await screen.findByRole("button", { name: "Manage categories" }));
    const manager = await screen.findByRole("dialog", { name: "Manage categories" });
    fireEvent.click(within(manager).getByRole("button", { name: "Disable" }));
    const confirmation = await screen.findByRole("dialog", { name: "Disable: Beverages" });
    fireEvent.click(within(confirmation).getByRole("button", { name: "Disable" }));
    expect(
      await within(confirmation).findByRole("heading", {
        name: "Active products prevent deactivation",
      }),
    ).toBeTruthy();
    expect(within(confirmation).getByText("old-toggle-reference")).toBeTruthy();

    fireEvent.click(within(confirmation).getByRole("button", { name: "Disable" }));

    await waitFor(() => expect(within(confirmation).queryByRole("alert")).toBeTruthy());
    expect(
      within(confirmation).queryByRole("heading", {
        name: "Active products prevent deactivation",
      }),
    ).toBeNull();
    expect(within(confirmation).queryByText("old-toggle-reference")).toBeNull();
  });

  it("clears old category-delete recovery when a retry fails for a different reason", async () => {
    const root = { id: 51, name: "Retry root", sortOrder: 1, active: true };
    const child = {
      id: 52,
      name: "Retry child",
      sortOrder: 1,
      active: true,
      parentId: root.id,
      depth: 2,
      path: [root.name, "Retry child"],
      ancestorIds: [root.id],
      effectiveActive: true,
    };
    vi.mocked(listCategories).mockResolvedValue([root, child]);
    vi.mocked(deleteCategory)
      .mockRejectedValueOnce(
        new RequestError(
          "Category has products",
          409,
          "CATEGORY_HAS_PRODUCTS",
          null,
          "old-delete-reference",
        ),
      )
      .mockRejectedValueOnce(
        new RequestError("Private delete failure", 503, "UPSTREAM_FAILURE", null, "new-reference"),
      );
    window.history.replaceState(null, "", "/?section=catalog");
    render(
      <LanguageProvider>
        <App />
      </LanguageProvider>,
    );

    fireEvent.click(await screen.findByRole("button", { name: "Manage categories" }));
    const dialog = await screen.findByRole("dialog", { name: "Manage categories" });
    fireEvent.change(within(dialog).getByRole("combobox", { name: "Level 1 · Main category" }), {
      target: { value: String(root.id) },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete subcategory Retry child" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete subcategory" }));
    expect(
      await within(dialog).findByRole("heading", { name: "Assigned products prevent deletion" }),
    ).toBeTruthy();
    expect(within(dialog).getByText("old-delete-reference")).toBeTruthy();

    fireEvent.click(within(dialog).getByRole("button", { name: "Delete subcategory" }));

    await waitFor(() => expect(within(dialog).queryByRole("alert")).toBeTruthy());
    expect(
      within(dialog).queryByRole("heading", { name: "Assigned products prevent deletion" }),
    ).toBeNull();
    expect(within(dialog).queryByText("old-delete-reference")).toBeNull();
  });

  it("rejects oversized uploads at the image field before calling the API", async () => {
    window.history.replaceState(null, "", "/?section=catalog");
    render(
      <LanguageProvider>
        <App />
      </LanguageProvider>,
    );
    fireEvent.click((await screen.findAllByRole("button", { name: "Add product" }))[0]);
    const input = document.querySelector<HTMLInputElement>('input[name="product-images"]')!;
    const oversized = new File([new Uint8Array(5 * 1024 * 1024 + 1)], "large.png", {
      type: "image/png",
    });
    fireEvent.change(input, { target: { files: [oversized] } });
    expect(await screen.findByText("Image too large (max 5MB)")).toBeTruthy();
    expect(uploadProductImages).not.toHaveBeenCalled();
  });

  it("requires an archive reason and sends the audited status mutation", async () => {
    window.history.replaceState(null, "", "/?section=catalog");
    vi.mocked(updateProductStatus).mockResolvedValue({
      ok: true,
      product: {
        id: 1,
        sku: "TEA",
        name: "Tea",
        category: "Beverages",
        pack: "case",
        priceUnit: "each" as const,
        price: 100,
        stock: 10,
        images: [],
        active: false,
      },
    });
    render(
      <LanguageProvider>
        <App />
      </LanguageProvider>,
    );
    fireEvent.click((await screen.findAllByRole("button", { name: "Archive" }))[0]);
    const confirm = screen.getAllByRole("button", { name: "Archive" }).at(-1)!;
    expect((confirm as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Archive reason"), {
      target: { value: "Discontinued by supplier" },
    });
    fireEvent.click(confirm);
    await waitFor(() =>
      expect(updateProductStatus).toHaveBeenCalledWith(
        1,
        false,
        "Discontinued by supplier",
        undefined,
      ),
    );
  });

  it("sends the product version when saving an edit", async () => {
    window.history.replaceState(null, "", "/?section=catalog");
    render(
      <LanguageProvider>
        <App />
      </LanguageProvider>,
    );
    fireEvent.click((await screen.findAllByRole("button", { name: "Edit" }))[0]);
    await screen.findByRole("heading", { name: "Tea" });
    await waitFor(() =>
      expect(
        (screen.getByLabelText("Product name") as HTMLInputElement).closest("fieldset")?.disabled,
      ).toBe(false),
    );
    fireEvent.change(screen.getByLabelText("Product name"), { target: { value: "Updated Tea" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() =>
      expect(patchProduct).toHaveBeenCalledWith(
        1,
        expect.objectContaining({
          name: "Updated Tea",
          expected_updated_at: "2026-08-14T07:00:00Z",
        }),
      ),
    );
  });

  it("locks an edit form and preserves it while the save is pending", async () => {
    window.history.replaceState(null, "", "/?section=catalog");
    let resolvePatch!: (value: Awaited<ReturnType<typeof patchProduct>>) => void;
    vi.mocked(patchProduct).mockImplementation(
      () =>
        new Promise<Awaited<ReturnType<typeof patchProduct>>>((resolve) => {
          resolvePatch = resolve;
        }),
    );

    render(
      <LanguageProvider>
        <App />
      </LanguageProvider>,
    );
    fireEvent.click((await screen.findAllByRole("button", { name: "Edit" }))[0]);
    const nameInput = await screen.findByLabelText("Product name");
    await waitFor(() => expect(nameInput.closest("fieldset")?.disabled).toBe(false));
    fireEvent.change(nameInput, { target: { value: "Pending Tea" } });
    const editForm = screen.getByRole("button", { name: "Save changes" }).closest("form")!;
    fireEvent.submit(editForm);
    fireEvent.submit(editForm);

    await waitFor(() => expect(patchProduct).toHaveBeenCalledOnce());
    expect(nameInput.closest("fieldset")?.disabled).toBe(true);
    expect((screen.getByRole("button", { name: /Saving/ }) as HTMLButtonElement).disabled).toBe(
      true,
    );
    expect((screen.getByRole("button", { name: "Cancel" }) as HTMLButtonElement).disabled).toBe(
      true,
    );

    fireEvent.change(nameInput, { target: { value: "Silently changed" } });
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect((screen.getByLabelText("Product name") as HTMLInputElement).value).toBe("Pending Tea");

    resolvePatch({
      ok: true,
      product: {
        id: 1,
        sku: "TEA",
        name: "Pending Tea",
        category: "Beverages",
        pack: "case",
        priceUnit: "each" as const,
        price: 100,
        stock: 10,
        images: [],
        active: true,
        updatedAt: "2026-08-14T07:02:00Z",
      },
    });
    await waitFor(() => expect(screen.queryByLabelText("Product name")).toBeNull());
  });

  it.each(["reload", "reapply"])(
    "preserves a conflicting draft until explicit %s",
    async (action) => {
      window.history.replaceState(null, "", "/?section=catalog");
      render(
        <LanguageProvider>
          <App />
        </LanguageProvider>,
      );
      fireEvent.click((await screen.findAllByRole("button", { name: "Edit" }))[0]);
      const name = await screen.findByLabelText("Product name");
      await waitFor(() => expect(name.closest("fieldset")?.disabled).toBe(false));
      fireEvent.change(name, { target: { value: "My preserved draft" } });
      vi.mocked(patchProduct).mockRejectedValueOnce(
        new RequestError("Conflict", 409, "PRODUCT_EDIT_CONFLICT", null, "conflict-id"),
      );
      vi.mocked(getProductDetail).mockResolvedValue({
        id: 1,
        sku: "TEA",
        name: "Other editor",
        description: "Latest description",
        category: "Beverages",
        pack: "case",
        priceUnit: "each" as const,
        price: 100,
        stock: 10,
        active: true,
        images: [],
        updatedAt: "2026-08-14T07:01:00.123456Z",
      });
      fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
      await screen.findByRole("button", { name: "Reload latest" });
      expect((name as HTMLInputElement).value).toBe("My preserved draft");
      if (action === "reload") {
        fireEvent.click(screen.getByRole("button", { name: "Reload latest" }));
        const reloadConfirmation = await screen.findByRole("dialog", {
          name: "Replace your draft with the latest product?",
        });
        expect((name as HTMLInputElement).value).toBe("My preserved draft");
        fireEvent.click(within(reloadConfirmation).getByRole("button", { name: "Reload latest" }));
        await waitFor(() =>
          expect((screen.getByLabelText("Product name") as HTMLInputElement).value).toBe(
            "Other editor",
          ),
        );
      } else {
        fireEvent.click(
          screen.getByRole("button", {
            name: "Reapply my draft to the latest product",
          }),
        );
        await screen.findAllByText("Review your draft against the latest product before saving.");
        expect((screen.getByLabelText("Product name") as HTMLInputElement).value).toBe(
          "My preserved draft",
        );
        fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
        await waitFor(() => expect(patchProduct).toHaveBeenCalledTimes(2));
        expect(patchProduct).toHaveBeenLastCalledWith(
          1,
          expect.objectContaining({
            name: "My preserved draft",
            expected_updated_at: "2026-08-14T07:01:00.123456Z",
          }),
        );
      }
    },
  );

  it("keeps a dirty conflicting draft when a confirmed latest-product read fails with cached data", async () => {
    vi.mocked(patchProduct).mockRejectedValueOnce(
      new RequestError("Conflict", 409, "PRODUCT_EDIT_CONFLICT", null, "conflict-read-ref"),
    );
    window.history.replaceState(null, "", "/?section=catalog");
    render(
      <LanguageProvider>
        <App />
      </LanguageProvider>,
    );
    fireEvent.click((await screen.findAllByRole("button", { name: "Edit" }))[0]);
    const name = (await screen.findByLabelText("Product name")) as HTMLInputElement;
    await waitFor(() => expect(name.closest("fieldset")?.disabled).toBe(false));
    fireEvent.change(name, { target: { value: "Keep this draft" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await screen.findByRole("heading", { name: "Product changed while you were editing" });
    fireEvent.click(screen.getByRole("button", { name: "Reload latest" }));
    const reloadConfirmation = await screen.findByRole("dialog", {
      name: "Replace your draft with the latest product?",
    });
    vi.mocked(getProductDetail).mockRejectedValueOnce(
      new RequestError("Read failed", 503, null, null, "product-read-ref-1234"),
    );
    fireEvent.click(within(reloadConfirmation).getByRole("button", { name: "Reload latest" }));

    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.getByText("product-read-ref-1234")).toBeTruthy();
    expect((screen.getByLabelText("Product name") as HTMLInputElement).value).toBe(
      "Keep this draft",
    );
    expect(patchProduct).toHaveBeenCalledOnce();
    expect(
      await screen.findByRole("heading", { name: "Product changed while you were editing" }),
    ).toBeTruthy();
  });

  it("maps localized server field errors and keeps exact decimal drafts", async () => {
    window.history.replaceState(null, "", "/?section=catalog");
    render(
      <LanguageProvider>
        <App />
      </LanguageProvider>,
    );
    fireEvent.click((await screen.findAllByRole("button", { name: "Edit" }))[0]);
    const name = await screen.findByLabelText("Product name");
    await waitFor(() => expect(name.closest("fieldset")?.disabled).toBe(false));
    fireEvent.change(screen.getByRole("spinbutton", { name: "Price (Rs.)" }), {
      target: { value: "19.99" },
    });
    fireEvent.change(screen.getByRole("spinbutton", { name: "Previous price (Rs.)" }), {
      target: { value: "20.00" },
    });
    fireEvent.click(screen.getByRole("button", { name: "தமிழ்" }));
    fireEvent.change(screen.getByLabelText("Product name"), { target: { value: "தேநீர்" } });
    fireEvent.click(screen.getByRole("button", { name: "English" }));
    vi.mocked(patchProduct).mockRejectedValueOnce(
      new RequestError(
        "Invalid",
        422,
        "VALIDATION_ERROR",
        { errors: [{ field: "localized.ta.name", code: "string_too_long" }] },
        "field-id",
      ),
    );
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "தமிழ்" }).getAttribute("aria-pressed")).toBe(
        "true",
      ),
    );
    const translated = screen.getByRole("textbox", { name: /^Product name/ });
    expect((translated as HTMLInputElement).value).toBe("தேநீர்");
    expect(translated.getAttribute("aria-invalid")).toBe("true");
    expect(screen.getByText("Product name must be at most 180 characters.")).toBeTruthy();
    await waitFor(() => expect(document.activeElement).toBe(translated));
    const errorSummary = screen.getByRole("region", {
      name: "Unable to save product. Check the fields and try again.",
    });
    expect(errorSummary.textContent).toContain("field-id");
    const originalClipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });
    fireEvent.click(screen.getByRole("button", { name: "Copy support reference" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith("field-id"));
    writeText.mockRejectedValueOnce(new Error("Clipboard permission denied"));
    fireEvent.click(screen.getByRole("button", { name: "Copy support reference" }));
    expect(
      (await screen.findByText("Clipboard unavailable. Copy this value manually.")).textContent,
    ).toContain("Copy this value manually");
    expect((screen.getByRole("textbox", { name: "Reference" }) as HTMLInputElement).value).toBe(
      "field-id",
    );
    if (originalClipboard) Object.defineProperty(navigator, "clipboard", originalClipboard);
    else Reflect.deleteProperty(navigator, "clipboard");
    expect(patchProduct).toHaveBeenCalledWith(
      1,
      expect.objectContaining({ price: "19.99", old_price: "20.00" }),
    );
    const unload = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(unload);
    expect(unload.defaultPrevented).toBe(true);
  });

  it.each([
    { label: "a root error", field: "" },
    { label: "an unknown nested field", field: "localized.ta.internal_selector" },
  ])("summarizes $label without exposing server paths or messages", async ({ field }) => {
    window.history.replaceState(null, "", "/?section=catalog");
    render(
      <LanguageProvider>
        <App />
      </LanguageProvider>,
    );
    fireEvent.click((await screen.findAllByRole("button", { name: "Edit" }))[0]);
    const name = await screen.findByLabelText("Product name");
    await waitFor(() => expect(name.closest("fieldset")?.disabled).toBe(false));
    fireEvent.change(name, { target: { value: "Preserved product draft" } });
    vi.mocked(patchProduct).mockRejectedValueOnce(
      new RequestError(
        "SQL internal field path and secret must not appear",
        422,
        "VALIDATION_ERROR",
        {
          errors: [
            {
              field,
              message: "SQL internal field path and secret must not appear",
              code: "value_error",
            },
          ],
        },
        "safe-reference",
      ),
    );

    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));

    expect(
      await screen.findAllByText(
        "The server rejected one or more product fields. Review the product details and try again.",
      ),
    ).not.toHaveLength(0);
    expect(document.body.textContent).not.toContain("internal_selector");
    expect(document.body.textContent).not.toContain("SQL internal field path and secret");
    expect((name as HTMLInputElement).value).toBe("Preserved product draft");
  });

  it("queues selected image enhancement only once during rapid repeated clicks", async () => {
    const imageAsset = {
      imageId: 11,
      position: 0,
      originalUrl: "https://cdn.example/original.webp",
      status: "not_started" as const,
      attempts: 0,
    };
    const product = {
      id: 1,
      sku: "TEA",
      name: "Tea",
      category: "Beverages",
      pack: "case",
      priceUnit: "each" as const,
      price: 100,
      stock: 10,
      images: [imageAsset.originalUrl],
      imageAssets: [imageAsset],
      active: true,
      updatedAt: "2026-08-14T07:00:00Z",
    };
    vi.mocked(listAdminProducts).mockResolvedValue({
      items: [product],
      page: 1,
      limit: 10,
      totalCount: 1,
      nextPage: null,
    });
    vi.mocked(getProductDetail).mockResolvedValue(product);
    vi.mocked(getImageEnhancements).mockResolvedValue({ items: [imageAsset] });
    const queuedAsset = { ...imageAsset, status: "queued" as const };
    const queueResponse = { ok: true, queued: 1, items: [queuedAsset] };
    let resolveQueue!: (value: typeof queueResponse) => void;
    vi.mocked(queueImageEnhancements).mockReturnValue(
      new Promise((resolve) => {
        resolveQueue = resolve;
      }),
    );

    window.history.replaceState(null, "", "/?section=catalog");
    render(
      <LanguageProvider>
        <App />
      </LanguageProvider>,
    );
    fireEvent.click((await screen.findAllByRole("button", { name: "Edit" }))[0]);
    await screen.findByRole("heading", { name: "Tea" });

    const trigger = await screen.findByRole("button", { name: "Enhance selected images" });
    fireEvent.click(trigger);
    fireEvent.click(trigger);

    expect(queueImageEnhancements).toHaveBeenCalledTimes(1);
    expect(queueImageEnhancements).toHaveBeenCalledWith(1, { force: false, image_ids: [11] });

    resolveQueue(queueResponse);
    await waitFor(() => expect((trigger as HTMLButtonElement).disabled).toBe(true));
  });

  it("waits for authoritative enhancement status before accepting the first click", async () => {
    const imageAsset = {
      imageId: 11,
      position: 0,
      originalUrl: "https://cdn.example/original.webp",
      status: "not_started" as const,
      attempts: 0,
    };
    const product = {
      id: 1,
      sku: "TEA",
      name: "Tea",
      category: "Beverages",
      pack: "case",
      priceUnit: "each" as const,
      price: 100,
      stock: 10,
      images: [imageAsset.originalUrl],
      imageAssets: [imageAsset],
      active: true,
      updatedAt: "2026-08-14T07:00:00Z",
    };
    vi.mocked(listAdminProducts).mockResolvedValue({
      items: [product],
      page: 1,
      limit: 10,
      totalCount: 1,
      nextPage: null,
    });
    vi.mocked(getProductDetail).mockResolvedValue(product);
    let resolveStatus!: (value: { items: (typeof imageAsset)[] }) => void;
    vi.mocked(getImageEnhancements).mockReturnValue(
      new Promise((resolve) => {
        resolveStatus = resolve;
      }),
    );
    const queuedAsset = { ...imageAsset, status: "queued" as const };
    vi.mocked(queueImageEnhancements).mockResolvedValue({
      ok: true,
      queued: 1,
      items: [queuedAsset],
    });

    window.history.replaceState(null, "", "/?section=catalog");
    render(
      <LanguageProvider>
        <App />
      </LanguageProvider>,
    );
    fireEvent.click((await screen.findAllByRole("button", { name: "Edit" }))[0]);
    await screen.findByRole("heading", { name: "Tea" });

    const trigger = await screen.findByRole("button", { name: "Enhance selected images" });
    expect((trigger as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(trigger);
    expect(queueImageEnhancements).not.toHaveBeenCalled();

    resolveStatus({ items: [imageAsset] });
    await waitFor(() => expect((trigger as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(trigger);
    await waitFor(() => expect(queueImageEnhancements).toHaveBeenCalledTimes(1));
    expect(screen.getByText("Queued")).toBeTruthy();
  });

  it("[NAV-ADMIN-004] reviews a generated image with its generation and job identity", async () => {
    const imageAsset = {
      imageId: 11,
      position: 0,
      originalUrl: "https://cdn.example/original.webp",
      status: "pending_approval" as const,
      attempts: 1,
      candidateUrl: "https://cdn.example/candidate.webp",
      generation: 3,
      jobId: 44,
    };
    const product = {
      id: 1,
      sku: "TEA",
      name: "Tea",
      category: "Beverages",
      pack: "case",
      priceUnit: "each" as const,
      price: 100,
      stock: 10,
      images: [imageAsset.originalUrl],
      imageAssets: [imageAsset],
      active: true,
      updatedAt: "2026-08-14T07:00:00Z",
    };
    vi.mocked(listAdminProducts).mockResolvedValue({
      items: [product],
      page: 1,
      limit: 10,
      totalCount: 1,
      nextPage: null,
    });
    vi.mocked(getProductDetail).mockResolvedValue(product);
    vi.mocked(getImageEnhancements).mockResolvedValue({ items: [imageAsset] });
    vi.mocked(reviewImageEnhancements).mockResolvedValue({
      ok: true,
      items: [{ ...imageAsset, status: "approved", optimizedUrl: imageAsset.candidateUrl }],
    });

    window.history.replaceState(null, "", "/?section=catalog");
    render(
      <LanguageProvider>
        <App />
      </LanguageProvider>,
    );
    fireEvent.click((await screen.findAllByRole("button", { name: "Edit" }))[0]);
    await screen.findByRole("heading", { name: "Tea" });
    fireEvent.click(await screen.findByRole("button", { name: "Approve image" }));

    await waitFor(() =>
      expect(reviewImageEnhancements).toHaveBeenCalledWith(1, [11], "approve", {
        generation_by_image_id: { 11: 3 },
        job_id_by_image_id: { 11: 44 },
      }),
    );
    expect(refetch).toHaveBeenCalled();
  });

  it("[NAV-ADMIN-002] opens a view-only product detail modal from a catalog row and preserves the product query", async () => {
    window.history.replaceState(null, "", "/?section=catalog&catalogPage=2");
    render(
      <LanguageProvider>
        <App />
      </LanguageProvider>,
    );
    const productLink = (
      await screen.findAllByRole("link", { name: "Open product details: Tea" })
    )[0];
    fireEvent.click(productLink);

    expect(window.location.search).toContain("productId=1");
    expect(await screen.findByText("A detailed tea product description.")).toBeTruthy();
    expect(screen.getAllByText("View-only product details").length).toBeGreaterThan(0);
    expect(screen.getByRole("button", { name: "Edit product" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Edit product" }));
    await screen.findByRole("heading", { name: "Tea" });
    expect(window.location.search).not.toContain("productId");
  });

  it("edits a product SKU from the catalog form and checks uniqueness excluding that product", async () => {
    vi.mocked(checkSkuAvailability).mockResolvedValue({ available: true });
    window.history.replaceState(null, "", "/?section=catalog");
    render(
      <LanguageProvider>
        <App />
      </LanguageProvider>,
    );

    fireEvent.click((await screen.findAllByRole("button", { name: "Edit" }))[0]);
    await screen.findByRole("heading", { name: "Tea" });
    const sku = screen.getByRole("textbox", { name: "SKU" }) as HTMLInputElement;
    await waitFor(() => expect(sku.closest("fieldset")?.disabled).toBe(false));
    expect(sku.readOnly).toBe(false);
    expect(sku.required).toBe(true);
    fireEvent.change(sku, { target: { value: "TEA-UPDATED" } });
    await waitFor(() =>
      expect(checkSkuAvailability).toHaveBeenCalledWith("TEA-UPDATED", expect.any(AbortSignal), 1),
    );
    const saveChanges = screen.getByRole("button", { name: "Save changes" });
    await waitFor(() => expect((saveChanges as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(saveChanges);
    await waitFor(() =>
      expect(patchProduct).toHaveBeenCalledWith(
        1,
        expect.objectContaining({
          sku: "TEA-UPDATED",
          expected_updated_at: "2026-08-14T07:00:00Z",
        }),
      ),
    );
  });

  it("blocks stocked selling-unit corrections until inventory readiness is confirmed", async () => {
    const product = {
      id: 1,
      sku: "LEGACY-100",
      name: "Legacy stock product",
      category: "Beverages",
      pack: "case",
      priceUnit: "each" as const,
      piecesPerUnit: 1,
      price: 100,
      stock: 100,
      onHandStock: 100,
      reservedStock: 0,
      nonSellableStock: 0,
      inventoryInitialized: false,
      inventoryUnitVersion: 1,
      images: [],
      active: true,
      updatedAt: "2026-10-20T07:00:00Z",
    };
    vi.mocked(getProductDetail).mockResolvedValue(product);
    vi.mocked(listAdminProducts).mockResolvedValue({
      items: [product],
      page: 1,
      limit: 10,
      totalCount: 1,
      nextPage: null,
    });
    window.history.replaceState(null, "", "/?section=catalog");
    render(
      <LanguageProvider>
        <App />
      </LanguageProvider>,
    );
    fireEvent.click((await screen.findAllByRole("button", { name: "Edit" }))[0]);
    await screen.findByRole("heading", { name: product.name });
    fireEvent.change(screen.getByRole("combobox", { name: "Price unit" }), {
      target: { value: "card" },
    });
    fireEvent.change(screen.getByRole("spinbutton", { name: "Pieces per selling unit" }), {
      target: { value: "12" },
    });
    expect(screen.getByRole("heading", { name: "Inventory setup required" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Refresh product" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Keep current selling unit" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    expect(screen.queryByRole("dialog", { name: /Correct selling unit/ })).toBeNull();
    expect(correctSellingUnit).not.toHaveBeenCalled();
    expect(patchProduct).not.toHaveBeenCalled();

    fireEvent.change(screen.getByRole("textbox", { name: "Product name" }), {
      target: { value: "Legacy stock product updated" },
    });
    fireEvent.change(screen.getByRole("combobox", { name: "Price unit" }), {
      target: { value: "each" },
    });
    await waitFor(() =>
      expect(screen.queryByRole("heading", { name: "Inventory setup required" })).toBeNull(),
    );
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() =>
      expect(patchProduct).toHaveBeenCalledWith(
        1,
        expect.objectContaining({
          name: "Legacy stock product updated",
          price_unit: "each",
          pieces_per_unit: 1,
          expected_updated_at: product.updatedAt,
        }),
      ),
    );
    expect(correctSellingUnit).not.toHaveBeenCalled();
  });

  it("keeps the unrelated product draft when the user restores the current selling unit", async () => {
    const product = {
      id: 41,
      sku: "3278",
      name: "SPEED FABRIC PAINT MIX 10SET",
      category: "Arts",
      pack: "set",
      priceUnit: "card" as const,
      piecesPerUnit: 10,
      price: 100,
      stock: 12,
      onHandStock: 12,
      reservedStock: 0,
      nonSellableStock: 0,
      inventoryInitialized: false,
      inventoryUnitVersion: 1,
      images: [],
      active: true,
      updatedAt: "2026-10-20T07:00:00Z",
    };
    vi.mocked(getProductDetail).mockResolvedValue(product);
    vi.mocked(listAdminProducts).mockResolvedValue({
      items: [product],
      page: 1,
      limit: 10,
      totalCount: 1,
      nextPage: null,
    });
    window.history.replaceState(null, "", "/?section=catalog");
    render(
      <LanguageProvider>
        <App />
      </LanguageProvider>,
    );

    fireEvent.click((await screen.findAllByRole("button", { name: "Edit" }))[0]);
    await screen.findByRole("heading", { name: product.name });
    const name = screen.getByRole("textbox", { name: "Product name" });
    fireEvent.change(name, { target: { value: "SPEED FABRIC PAINT MIX reviewed" } });
    fireEvent.change(screen.getByRole("combobox", { name: "Price unit" }), {
      target: { value: "pack" },
    });
    fireEvent.change(screen.getByRole("spinbutton", { name: "Pieces per selling unit" }), {
      target: { value: "20" },
    });

    const inventoryLink = screen.getByRole("link", { name: "View inventory" });
    const inventoryUrl = new URL(inventoryLink.getAttribute("href")!, window.location.origin);
    expect(inventoryUrl.searchParams.get("section")).toBe("inventory");
    expect(inventoryUrl.searchParams.get("inventoryTab")).toBe("balances");
    expect(inventoryUrl.searchParams.get("inventoryProduct")).toBe("41");
    expect(inventoryUrl.searchParams.get("inventoryProduct")).not.toBe(product.sku);
    expect(inventoryLink.getAttribute("target")).toBe("_blank");

    fireEvent.click(screen.getByRole("button", { name: "Keep current selling unit" }));
    expect(name).toHaveProperty("value", "SPEED FABRIC PAINT MIX reviewed");
    expect((screen.getByRole("combobox", { name: "Price unit" }) as HTMLSelectElement).value).toBe(
      "card",
    );
    expect(
      (screen.getByRole("spinbutton", { name: "Pieces per selling unit" }) as HTMLInputElement)
        .value,
    ).toBe("10");
    expect(correctSellingUnit).not.toHaveBeenCalled();
    expect(patchProduct).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() =>
      expect(patchProduct).toHaveBeenCalledWith(
        41,
        expect.objectContaining({
          name: "SPEED FABRIC PAINT MIX reviewed",
          price_unit: "card",
          pieces_per_unit: 10,
        }),
      ),
    );
    expect(correctSellingUnit).not.toHaveBeenCalled();
  });

  it("hides inventory navigation when the current actor lacks inventory read access", async () => {
    authState.withoutInventoryRead = true;
    const product = {
      id: 42,
      sku: "LEGACY-42",
      name: "Legacy stock product",
      category: "Beverages",
      pack: "case",
      priceUnit: "each" as const,
      piecesPerUnit: 1,
      price: 100,
      stock: 10,
      onHandStock: 10,
      reservedStock: 0,
      nonSellableStock: 0,
      inventoryInitialized: false,
      inventoryUnitVersion: 1,
      images: [],
      active: true,
      updatedAt: "2026-10-20T07:00:00Z",
    };
    vi.mocked(getProductDetail).mockResolvedValue(product);
    vi.mocked(listAdminProducts).mockResolvedValue({
      items: [product],
      page: 1,
      limit: 10,
      totalCount: 1,
      nextPage: null,
    });
    window.history.replaceState(null, "", "/?section=catalog");
    render(
      <LanguageProvider>
        <App />
      </LanguageProvider>,
    );

    fireEvent.click((await screen.findAllByRole("button", { name: "Edit" }))[0]);
    await screen.findByRole("heading", { name: product.name });
    fireEvent.change(screen.getByRole("combobox", { name: "Price unit" }), {
      target: { value: "card" },
    });
    expect(screen.getByRole("button", { name: "Refresh product" })).toBeTruthy();
    expect(screen.queryByRole("link", { name: "View inventory" })).toBeNull();
  });

  it("requires a fresh product read and explicit review before reopening correction", async () => {
    const product = {
      id: 43,
      sku: "LEGACY-43",
      name: "Legacy stock product",
      category: "Beverages",
      pack: "case",
      priceUnit: "each" as const,
      piecesPerUnit: 1,
      price: 100,
      stock: 10,
      onHandStock: 10,
      reservedStock: 0,
      nonSellableStock: 0,
      inventoryInitialized: false,
      inventoryUnitVersion: 1,
      images: [],
      active: true,
      updatedAt: "2026-10-20T07:00:00Z",
    };
    const initialized = {
      ...product,
      inventoryInitialized: true,
      updatedAt: "2026-10-20T07:01:00Z",
    };
    vi.mocked(getProductDetail).mockResolvedValueOnce(product).mockResolvedValueOnce(initialized);
    vi.mocked(listAdminProducts).mockResolvedValue({
      items: [product],
      page: 1,
      limit: 10,
      totalCount: 1,
      nextPage: null,
    });
    window.history.replaceState(null, "", "/?section=catalog");
    render(
      <LanguageProvider>
        <App />
      </LanguageProvider>,
    );

    fireEvent.click((await screen.findAllByRole("button", { name: "Edit" }))[0]);
    await screen.findByRole("heading", { name: product.name });
    fireEvent.change(screen.getByRole("combobox", { name: "Price unit" }), {
      target: { value: "card" },
    });
    fireEvent.change(screen.getByRole("spinbutton", { name: "Pieces per selling unit" }), {
      target: { value: "10" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Refresh product" }));

    const review = await screen.findByRole("button", { name: "Review correction" });
    expect(correctSellingUnit).not.toHaveBeenCalled();
    expect(patchProduct).not.toHaveBeenCalled();
    fireEvent.click(review);
    const correctionDialog = screen.getAllByRole("dialog", { name: product.name }).at(-1)!;
    expect(correctionDialog).toBeTruthy();
    expect(
      within(correctionDialog).getByText(
        "Inventory is initialized; final safety checks will run when you confirm.",
      ),
    ).toBeTruthy();
    expect(correctSellingUnit).not.toHaveBeenCalled();
  });

  it("invalidates a selling-unit confirmation when the authoritative product changes in the open dialog", async () => {
    const product = {
      id: 47,
      sku: "SNAPSHOT-47",
      name: "Snapshot product",
      category: "Beverages",
      pack: "case",
      priceUnit: "each" as const,
      piecesPerUnit: 1,
      price: 100,
      stock: 10,
      onHandStock: 10,
      reservedStock: 0,
      nonSellableStock: 0,
      inventoryInitialized: true,
      inventoryUnitVersion: 3,
      images: [],
      active: true,
      updatedAt: "2026-10-20T07:00:00Z",
    };
    const updated = {
      ...product,
      stock: 11,
      onHandStock: 11,
      inventoryUnitVersion: 4,
    };
    vi.mocked(getProductDetail).mockResolvedValue(product);
    vi.mocked(listAdminProducts).mockResolvedValue({
      items: [product],
      page: 1,
      limit: 10,
      totalCount: 1,
      nextPage: null,
    });
    vi.mocked(correctSellingUnit).mockResolvedValue({
      ok: true,
      product: {
        ...updated,
        priceUnit: "card",
        piecesPerUnit: 12,
        customUnitLabel: null,
      },
    });
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false, gcTime: 0, staleTime: 0 } },
    });
    window.history.replaceState(null, "", "/?section=catalog");
    render(
      <QueryClientProvider client={client}>
        <BaseLanguageProvider fixedLanguage="en">
          <App />
        </BaseLanguageProvider>
      </QueryClientProvider>,
    );

    fireEvent.click((await screen.findAllByRole("button", { name: "Edit" }))[0]);
    await screen.findByRole("heading", { name: product.name });
    fireEvent.change(screen.getByRole("combobox", { name: "Price unit" }), {
      target: { value: "card" },
    });
    fireEvent.change(screen.getByRole("spinbutton", { name: "Pieces per selling unit" }), {
      target: { value: "12" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));

    const correctionDialog = screen.getAllByRole("dialog").at(-1)!;
    fireEvent.change(within(correctionDialog).getByRole("textbox", { name: "Correction reason" }), {
      target: { value: "Correct the verified selling unit" },
    });
    fireEvent.click(within(correctionDialog).getByRole("checkbox"));
    client.setQueryData(queryKeys.adminProduct(product.id), updated);

    expect(
      await within(correctionDialog).findByRole("heading", {
        name: "Inventory review is out of date",
      }),
    ).toBeTruthy();
    expect((within(correctionDialog).getByRole("checkbox") as HTMLInputElement).checked).toBe(
      false,
    );
    fireEvent.click(within(correctionDialog).getByRole("button", { name: "Confirm correction" }));
    expect(correctSellingUnit).not.toHaveBeenCalled();

    fireEvent.click(within(correctionDialog).getByRole("checkbox"));
    fireEvent.click(within(correctionDialog).getByRole("button", { name: "Confirm correction" }));
    await waitFor(() => expect(correctSellingUnit).toHaveBeenCalledOnce());
    expect(correctSellingUnit).toHaveBeenCalledWith(
      product.id,
      expect.objectContaining({
        expected_updated_at: updated.updatedAt,
        expected_inventory_unit_version: updated.inventoryUnitVersion,
        expected_stock: updated.stock,
        price_unit: "card",
        pieces_per_unit: 12,
      }),
    );
  });

  it("blocks a selling-unit correction during and after a failed authoritative refresh", async () => {
    const product = {
      id: 49,
      sku: "REFRESH-49",
      name: "Refresh-fenced product",
      category: "Beverages",
      pack: "case",
      priceUnit: "each" as const,
      piecesPerUnit: 1,
      price: 100,
      stock: 10,
      onHandStock: 10,
      reservedStock: 0,
      nonSellableStock: 0,
      inventoryInitialized: true,
      inventoryUnitVersion: 1,
      images: [],
      active: true,
      updatedAt: "2026-10-20T07:00:00Z",
    };
    let rejectRefresh: (error: Error) => void = () => {};
    const pendingRefresh = new Promise<Awaited<ReturnType<typeof getProductDetail>>>(
      (_resolve, reject) => {
        rejectRefresh = reject;
      },
    );
    vi.mocked(getProductDetail).mockResolvedValueOnce(product).mockReturnValueOnce(pendingRefresh);
    vi.mocked(listAdminProducts).mockResolvedValue({
      items: [product],
      page: 1,
      limit: 10,
      totalCount: 1,
      nextPage: null,
    });
    window.history.replaceState(null, "", "/?section=catalog");
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false, gcTime: 0, staleTime: 0 } },
    });
    render(
      <QueryClientProvider client={client}>
        <BaseLanguageProvider fixedLanguage="en">
          <App />
        </BaseLanguageProvider>
      </QueryClientProvider>,
    );

    fireEvent.click((await screen.findAllByRole("button", { name: "Edit" }))[0]);
    await screen.findByRole("heading", { name: product.name });
    fireEvent.change(screen.getByRole("combobox", { name: "Price unit" }), {
      target: { value: "card" },
    });
    fireEvent.change(screen.getByRole("spinbutton", { name: "Pieces per selling unit" }), {
      target: { value: "12" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));

    const correctionDialog = screen.getAllByRole("dialog").at(-1)!;
    fireEvent.change(within(correctionDialog).getByRole("textbox", { name: "Correction reason" }), {
      target: { value: "Correct the reviewed selling unit" },
    });
    const confirmation = within(correctionDialog).getByRole("checkbox") as HTMLInputElement;
    fireEvent.click(confirmation);
    expect(confirmation.checked).toBe(true);

    const refresh = client.refetchQueries({
      queryKey: queryKeys.adminProduct(product.id),
      type: "active",
    });
    await waitFor(() => expect(getProductDetail).toHaveBeenCalledTimes(2));
    const confirmButton = within(correctionDialog).getByRole("button", {
      name: "Confirm correction",
    }) as HTMLButtonElement;
    await waitFor(() => expect(confirmation.disabled).toBe(true));
    await waitFor(() => expect(confirmation.checked).toBe(false));
    expect(confirmButton.disabled).toBe(true);
    fireEvent.click(confirmButton);
    expect(correctSellingUnit).not.toHaveBeenCalled();

    rejectRefresh(
      new RequestError("private refresh failure", 503, null, null, "fresh-read-ref-49"),
    );
    await refresh;

    expect(
      await within(correctionDialog).findByRole("heading", {
        name: "Inventory readiness could not be verified",
      }),
    ).toBeTruthy();
    expect(within(correctionDialog).getByText("fresh-read-ref-49")).toBeTruthy();
    expect(confirmButton.disabled).toBe(true);
    fireEvent.click(confirmButton);
    expect(correctSellingUnit).not.toHaveBeenCalled();
  });

  it("keeps a false opening status blocked after a successful refresh still reports false", async () => {
    const product = {
      id: 44,
      sku: "LEGACY-44",
      name: "Legacy stock product",
      category: "Beverages",
      pack: "case",
      priceUnit: "each" as const,
      piecesPerUnit: 1,
      price: 100,
      stock: 10,
      onHandStock: 10,
      reservedStock: 0,
      nonSellableStock: 0,
      inventoryInitialized: false,
      inventoryUnitVersion: 1,
      images: [],
      active: true,
      updatedAt: "2026-10-20T07:00:00Z",
    };
    vi.mocked(getProductDetail).mockResolvedValue(product);
    vi.mocked(listAdminProducts).mockResolvedValue({
      items: [product],
      page: 1,
      limit: 10,
      totalCount: 1,
      nextPage: null,
    });
    window.history.replaceState(null, "", "/?section=catalog");
    render(
      <LanguageProvider>
        <App />
      </LanguageProvider>,
    );

    fireEvent.click((await screen.findAllByRole("button", { name: "Edit" }))[0]);
    await screen.findByRole("heading", { name: product.name });
    fireEvent.change(screen.getByRole("combobox", { name: "Price unit" }), {
      target: { value: "card" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Refresh product" }));

    expect(await screen.findByRole("heading", { name: "Inventory setup required" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Review correction" })).toBeNull();
    expect(correctSellingUnit).not.toHaveBeenCalled();
    expect(patchProduct).not.toHaveBeenCalled();
  });

  it("does not treat cached readiness as fresh when refresh fails", async () => {
    const product = {
      id: 45,
      sku: "LEGACY-45",
      name: "Legacy stock product",
      category: "Beverages",
      pack: "case",
      priceUnit: "each" as const,
      piecesPerUnit: 1,
      price: 100,
      stock: 10,
      onHandStock: 10,
      reservedStock: 0,
      nonSellableStock: 0,
      inventoryInitialized: false,
      inventoryUnitVersion: 1,
      images: [],
      active: true,
      updatedAt: "2026-10-20T07:00:00Z",
    };
    vi.mocked(getProductDetail)
      .mockResolvedValueOnce(product)
      .mockRejectedValueOnce(
        new RequestError("private read failure", 503, null, null, "inventory-read-1234"),
      );
    vi.mocked(listAdminProducts).mockResolvedValue({
      items: [product],
      page: 1,
      limit: 10,
      totalCount: 1,
      nextPage: null,
    });
    window.history.replaceState(null, "", "/?section=catalog");
    render(
      <LanguageProvider>
        <App />
      </LanguageProvider>,
    );

    fireEvent.click((await screen.findAllByRole("button", { name: "Edit" }))[0]);
    await screen.findByRole("heading", { name: product.name });
    fireEvent.change(screen.getByRole("combobox", { name: "Price unit" }), {
      target: { value: "card" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Refresh product" }));

    expect(
      await screen.findByRole("heading", { name: "Inventory readiness could not be verified" }),
    ).toBeTruthy();
    expect(screen.getByText("inventory-read-1234")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Review correction" })).toBeNull();
    expect(correctSellingUnit).not.toHaveBeenCalled();
    expect(patchProduct).not.toHaveBeenCalled();
  });

  it("loads the authoritative selling unit before allowing ordinary edits to legacy stock", async () => {
    const listProduct = {
      id: 1,
      sku: "LEGACY-100",
      name: "Legacy stock product",
      category: "Beverages",
      pack: "case",
      priceUnit: "each" as const,
      piecesPerUnit: 1,
      price: 100,
      stock: 100,
      onHandStock: 100,
      reservedStock: 0,
      nonSellableStock: 0,
      inventoryInitialized: false,
      inventoryUnitVersion: 1,
      images: [],
      active: true,
      updatedAt: "2026-10-20T07:00:00Z",
    };
    const detail = {
      ...listProduct,
      priceUnit: "12pc" as const,
      piecesPerUnit: 12,
      updatedAt: "2026-10-20T07:01:00Z",
    };
    let resolveDetails: (product: Awaited<ReturnType<typeof getProductDetail>>) => void = () => {};
    vi.mocked(listAdminProducts).mockResolvedValueOnce({
      items: [listProduct],
      page: 1,
      limit: 10,
      totalCount: 1,
      nextPage: null,
    });
    vi.mocked(getProductDetail).mockReturnValueOnce(
      new Promise((resolve) => {
        resolveDetails = resolve;
      }),
    );
    window.history.replaceState(null, "", "/?section=catalog");
    render(
      <LanguageProvider>
        <App />
      </LanguageProvider>,
    );

    fireEvent.click((await screen.findAllByRole("button", { name: "Edit" }))[0]);
    const name = await screen.findByRole("textbox", { name: "Product name" });
    expect(name.closest("fieldset")?.disabled).toBe(true);
    expect(screen.queryByText(/legacy stock without a reviewed inventory opening/i)).toBeNull();
    resolveDetails(detail);

    await waitFor(() =>
      expect(
        (screen.getByRole("combobox", { name: "Price unit" }) as HTMLSelectElement).value,
      ).toBe("12pc"),
    );
    await waitFor(() => expect(name.closest("fieldset")?.disabled).toBe(false));
    expect(screen.queryByText(/legacy stock without a reviewed inventory opening/i)).toBeNull();

    fireEvent.change(name, { target: { value: "Legacy stock product updated" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() =>
      expect(patchProduct).toHaveBeenCalledWith(
        1,
        expect.objectContaining({
          name: "Legacy stock product updated",
          price_unit: "12pc",
          pieces_per_unit: 12,
          expected_updated_at: detail.updatedAt,
        }),
      ),
    );
    expect(correctSellingUnit).not.toHaveBeenCalled();
  });

  it("keeps correction detection tied to the product basis loaded when editing began", async () => {
    const listProduct = {
      id: 1,
      sku: "LEGACY-100",
      name: "Legacy stock product",
      category: "Beverages",
      pack: "case",
      priceUnit: "12pc" as const,
      piecesPerUnit: 12,
      price: 100,
      stock: 100,
      onHandStock: 100,
      reservedStock: 0,
      nonSellableStock: 0,
      inventoryInitialized: false,
      inventoryUnitVersion: 1,
      images: [],
      active: true,
      updatedAt: "2026-10-20T07:01:00Z",
    };
    const cachedDetail = {
      ...listProduct,
      priceUnit: "each" as const,
      piecesPerUnit: 1,
      updatedAt: "2026-10-20T07:00:00Z",
    };
    let resolveDetails: (product: Awaited<ReturnType<typeof getProductDetail>>) => void = () => {};
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false, gcTime: Infinity } },
    });
    queryClient.setQueryData(queryKeys.adminProduct(1), cachedDetail, {
      updatedAt: Date.now() - 31_000,
    });
    vi.mocked(listAdminProducts).mockResolvedValueOnce({
      items: [listProduct],
      page: 1,
      limit: 10,
      totalCount: 1,
      nextPage: null,
    });
    vi.mocked(getProductDetail).mockReturnValueOnce(
      new Promise((resolve) => {
        resolveDetails = resolve;
      }),
    );
    window.history.replaceState(null, "", "/?section=catalog");
    render(
      <BaseLanguageProvider fixedLanguage="en">
        <QueryClientProvider client={queryClient}>
          <App />
        </QueryClientProvider>
      </BaseLanguageProvider>,
    );

    fireEvent.click((await screen.findAllByRole("button", { name: "Edit" }))[0]);
    const name = await screen.findByRole("textbox", { name: "Product name" });
    expect(name.closest("fieldset")?.disabled).toBe(true);
    expect(screen.queryByText(/legacy stock without a reviewed inventory opening/i)).toBeNull();
    resolveDetails(listProduct);

    await waitFor(() => expect(name.closest("fieldset")?.disabled).toBe(false));
    expect((screen.getByRole("combobox", { name: "Price unit" }) as HTMLSelectElement).value).toBe(
      "12pc",
    );
    expect(screen.queryByText(/legacy stock without a reviewed inventory opening/i)).toBeNull();

    fireEvent.change(name, { target: { value: "Legacy stock product updated" } });
    queryClient.setQueryData(queryKeys.adminProduct(1), {
      ...listProduct,
      priceUnit: "each" as const,
      piecesPerUnit: 1,
      updatedAt: "2026-10-20T07:02:00Z",
    });
    expect((name as HTMLInputElement).value).toBe("Legacy stock product updated");
    expect(screen.queryByText(/legacy stock without a reviewed inventory opening/i)).toBeNull();
    expect(patchProduct).not.toHaveBeenCalled();
    expect(correctSellingUnit).not.toHaveBeenCalled();
    queryClient.clear();
  });

  it("keeps a stocked selling-unit correction blocked when inventory readiness cannot be loaded", async () => {
    const product = {
      id: 1,
      sku: "LEGACY-UNKNOWN",
      name: "Legacy stock product",
      category: "Beverages",
      pack: "case",
      priceUnit: "each" as const,
      piecesPerUnit: 1,
      price: 100,
      stock: 100,
      images: [],
      active: true,
      updatedAt: "2026-10-20T07:00:00Z",
    };
    vi.mocked(getProductDetail).mockRejectedValue(new Error("details unavailable"));
    vi.mocked(listAdminProducts).mockResolvedValue({
      items: [product],
      page: 1,
      limit: 10,
      totalCount: 1,
      nextPage: null,
    });
    window.history.replaceState(null, "", "/?section=catalog");
    render(
      <LanguageProvider>
        <App />
      </LanguageProvider>,
    );
    fireEvent.click((await screen.findAllByRole("button", { name: "Edit" }))[0]);
    await screen.findByRole("heading", { name: product.name });
    fireEvent.change(screen.getByRole("combobox", { name: "Price unit" }), {
      target: { value: "card" },
    });
    fireEvent.change(screen.getByRole("spinbutton", { name: "Pieces per selling unit" }), {
      target: { value: "12" },
    });

    expect(
      screen.getByRole("heading", { name: "Inventory readiness could not be verified" }),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Correct selling unit" })).toBeNull();
    expect(screen.getByRole("button", { name: "Refresh product" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(correctSellingUnit).not.toHaveBeenCalled();
    expect(patchProduct).not.toHaveBeenCalled();
  });

  it("routes Save Changes through the confirmed stocked selling-unit correction and preserves other edits", async () => {
    const product = {
      id: 1,
      sku: "6036",
      name: "NATRAJ MATT MAGIC DARK 2B PENCIL",
      category: "Beverages",
      pack: "case",
      priceUnit: "each" as const,
      piecesPerUnit: 1,
      price: 380,
      oldPrice: 120,
      offerPrice: 90,
      offerStartsAt: "2026-10-01T00:00:00Z",
      offerEndsAt: "2026-12-01T00:00:00Z",
      stock: 100,
      onHandStock: 100,
      reservedStock: 0,
      nonSellableStock: 0,
      availableStock: 100,
      inventoryInitialized: true,
      inventoryUnitVersion: 1,
      images: [],
      active: true,
      updatedAt: "2026-10-20T07:00:00Z",
    };
    vi.mocked(getProductDetail).mockResolvedValue(product);
    vi.mocked(listAdminProducts).mockResolvedValue({
      items: [product],
      page: 1,
      limit: 10,
      totalCount: 1,
      nextPage: null,
    });
    vi.mocked(correctSellingUnit)
      .mockRejectedValueOnce(
        new RequestError(
          "The reason is too short",
          422,
          "VALIDATION_ERROR",
          {
            errors: [
              {
                field: "reason",
                message: "String should have at least 10 characters",
                code: "string_too_short",
              },
            ],
          },
          "request-id",
        ),
      )
      .mockRejectedValueOnce(
        new RequestError(
          "The reason is too long",
          422,
          "VALIDATION_ERROR",
          {
            errors: [
              {
                field: "reason",
                message: "String should have at most 500 characters",
                code: "string_too_long",
              },
            ],
          },
          "request-id",
        ),
      )
      .mockRejectedValueOnce(
        new RequestError("Inventory changed", 409, "SELLING_UNIT_CORRECTION_INVENTORY_STALE"),
      )
      .mockResolvedValueOnce({
        ok: true,
        product: {
          ...product,
          priceUnit: "card",
          piecesPerUnit: 12,
          customUnitLabel: null,
          updatedAt: "2026-10-20T07:01:00Z",
        },
      });
    window.history.replaceState(null, "", "/?section=catalog");
    render(
      <LanguageProvider>
        <App />
      </LanguageProvider>,
    );

    fireEvent.click((await screen.findAllByRole("button", { name: "Edit" }))[0]);
    await screen.findByRole("heading", { name: product.name });
    const draftName = `${product.name} reviewed`;
    fireEvent.change(screen.getByRole("textbox", { name: "Product name" }), {
      target: { value: draftName },
    });
    fireEvent.change(screen.getByRole("combobox", { name: "Price unit" }), {
      target: { value: "card" },
    });
    fireEvent.change(screen.getByRole("spinbutton", { name: "Pieces per selling unit" }), {
      target: { value: "12" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));

    const correctionDialog = screen.getAllByRole("dialog").at(-1)!;
    expect(within(correctionDialog).getByText("Product SKU: 6036")).toBeTruthy();
    expect(within(correctionDialog).getByText(/Price Rs\./)).toBeTruthy();
    expect(
      within(correctionDialog).getByText("On hand 100; reserved 0; non-sellable 0; available 100."),
    ).toBeTruthy();
    const confirm = within(correctionDialog).getByRole("button", {
      name: "Confirm correction",
    });
    fireEvent.click(confirm);
    expect(correctSellingUnit).not.toHaveBeenCalled();
    expect(within(correctionDialog).getByRole("alert").textContent).toContain(
      "Enter a reason of at least 10 characters.",
    );
    const reasonInput = within(correctionDialog).getByRole("textbox", {
      name: "Correction reason",
    }) as HTMLTextAreaElement;
    expect(reasonInput.getAttribute("aria-invalid")).toBe("true");
    expect(reasonInput.getAttribute("aria-describedby")).toContain(
      "selling-unit-correction-reason-error",
    );

    for (const invalidReason of ["x", "so", "123456789", "x".repeat(501)]) {
      fireEvent.change(reasonInput, { target: { value: invalidReason } });
      fireEvent.click(confirm);
      expect(correctSellingUnit).not.toHaveBeenCalled();
    }

    fireEvent.change(reasonInput, { target: { value: "x".repeat(500) } });
    fireEvent.click(within(correctionDialog).getByRole("checkbox"));
    fireEvent.click(confirm);

    await waitFor(() => expect(correctSellingUnit).toHaveBeenCalledOnce());
    expect(within(correctionDialog).getByRole("alert").textContent).toContain(
      "Enter a reason of at least 10 characters.",
    );
    expect(within(correctionDialog).getByRole("alert").textContent).not.toContain("request-id");
    expect(
      (
        within(correctionDialog).getByRole("textbox", {
          name: "Correction reason",
        }) as HTMLTextAreaElement
      ).value,
    ).toBe("x".repeat(500));
    await waitFor(() => expect((confirm as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(confirm);
    await waitFor(() => expect(correctSellingUnit).toHaveBeenCalledTimes(2));
    expect(within(correctionDialog).getByRole("alert").textContent).toContain(
      "The reason must be no more than 500 characters.",
    );
    fireEvent.change(reasonInput, {
      target: { value: "  The actual selling unit was always a card of twelve.  " },
    });
    await waitFor(() => expect(reasonInput.getAttribute("aria-invalid")).toBe("false"));
    await waitFor(() => expect((confirm as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(confirm);
    await waitFor(() => expect(correctSellingUnit).toHaveBeenCalledTimes(3));
    expect(
      within(correctionDialog).getByRole("heading", { name: "Inventory review is out of date" }),
    ).toBeTruthy();
    expect(reasonInput.value).toBe("  The actual selling unit was always a card of twelve.  ");
    expect(screen.getByRole("button", { name: "Save changes" })).toBeTruthy();
    expect(within(correctionDialog).getByRole("checkbox").getAttribute("checked")).toBeNull();
    fireEvent.click(within(correctionDialog).getByRole("button", { name: "Refresh product" }));
    expect(
      await screen.findByRole("heading", { name: "Inventory readiness verified" }),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Review correction" }));
    const reviewedDialog = screen.getAllByRole("dialog").at(-1)!;
    const reviewedReason = within(reviewedDialog).getByRole("textbox", {
      name: "Correction reason",
    });
    expect((reviewedReason as HTMLTextAreaElement).value).toBe(
      "  The actual selling unit was always a card of twelve.  ",
    );
    fireEvent.click(within(reviewedDialog).getByRole("checkbox"));
    fireEvent.click(within(reviewedDialog).getByRole("button", { name: "Confirm correction" }));
    await waitFor(() => expect(correctSellingUnit).toHaveBeenCalledTimes(4));
    expect(correctSellingUnit).toHaveBeenCalledWith(1, {
      expected_updated_at: product.updatedAt,
      expected_inventory_unit_version: 1,
      expected_stock: 100,
      expected_reserved_stock: 0,
      expected_non_sellable_stock: 0,
      price_unit: "card",
      pieces_per_unit: 12,
      custom_unit_label: null,
      price: 380,
      old_price: 120,
      offer_price: 90,
      offer_starts_at: product.offerStartsAt,
      offer_ends_at: product.offerEndsAt,
      confirmed_metadata_only: true,
      reason: "The actual selling unit was always a card of twelve.",
    });
    expect(patchProduct).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Save changes" })).toBeTruthy();
    await waitFor(() =>
      expect(
        (screen.getByRole("combobox", { name: "Price unit" }) as HTMLSelectElement).value,
      ).toBe("card"),
    );
    expect((screen.getByRole("textbox", { name: "Product name" }) as HTMLInputElement).value).toBe(
      draftName,
    );
  });

  it("shows the same inventory setup guidance for a server rejection and keeps its request reference", async () => {
    const product = {
      id: 46,
      sku: "SERVER-46",
      name: "Server-guarded product",
      category: "Beverages",
      pack: "case",
      priceUnit: "each" as const,
      piecesPerUnit: 1,
      price: 100,
      stock: 10,
      onHandStock: 10,
      reservedStock: 0,
      nonSellableStock: 0,
      inventoryInitialized: true,
      inventoryUnitVersion: 1,
      images: [],
      active: true,
      updatedAt: "2026-10-20T07:00:00Z",
    };
    vi.mocked(getProductDetail).mockResolvedValue(product);
    vi.mocked(correctSellingUnit).mockRejectedValueOnce(
      new RequestError(
        "private inventory detail",
        409,
        "SELLING_UNIT_CORRECTION_NOT_INITIALIZED",
        null,
        "server-unit-ref-1234",
      ),
    );
    vi.mocked(listAdminProducts).mockResolvedValue({
      items: [product],
      page: 1,
      limit: 10,
      totalCount: 1,
      nextPage: null,
    });
    window.history.replaceState(null, "", "/?section=catalog");
    render(
      <LanguageProvider>
        <App />
      </LanguageProvider>,
    );

    fireEvent.click((await screen.findAllByRole("button", { name: "Edit" }))[0]);
    await screen.findByRole("heading", { name: product.name });
    fireEvent.change(screen.getByRole("combobox", { name: "Price unit" }), {
      target: { value: "card" },
    });
    fireEvent.change(screen.getByRole("spinbutton", { name: "Pieces per selling unit" }), {
      target: { value: "10" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));

    const correctionDialog = screen.getAllByRole("dialog").at(-1)!;
    fireEvent.change(within(correctionDialog).getByRole("textbox", { name: "Correction reason" }), {
      target: { value: "Correct the saved selling unit after review." },
    });
    fireEvent.click(within(correctionDialog).getByRole("checkbox"));
    fireEvent.click(within(correctionDialog).getByRole("button", { name: "Confirm correction" }));

    expect(
      await within(correctionDialog).findByRole("heading", { name: "Inventory setup required" }),
    ).toBeTruthy();
    expect(within(correctionDialog).getByText("server-unit-ref-1234")).toBeTruthy();
    expect(within(correctionDialog).getByText(/does not convert units/i)).toBeTruthy();
    expect(within(correctionDialog).queryByText(/private inventory detail/)).toBeNull();
    expect(correctSellingUnit).toHaveBeenCalledOnce();
    expect(patchProduct).not.toHaveBeenCalled();
  });

  it.each([true, false])(
    "offers the commercial pricing list for an active rule only with all current read prerequisites (pricing manage=%s)",
    async (hasPricingManage) => {
      authState.withPricingRuleManage = hasPricingManage;
      const product = {
        id: 48,
        sku: "RULE-48",
        name: "Rule-blocked product",
        category: "Beverages",
        pack: "case",
        priceUnit: "each" as const,
        piecesPerUnit: 1,
        price: 100,
        stock: 5,
        onHandStock: 5,
        reservedStock: 0,
        nonSellableStock: 0,
        inventoryInitialized: true,
        inventoryUnitVersion: 1,
        images: [],
        active: true,
        updatedAt: "2026-10-20T07:00:00Z",
      };
      vi.mocked(getProductDetail).mockResolvedValue(product);
      vi.mocked(listAdminProducts).mockResolvedValue({
        items: [product],
        page: 1,
        limit: 10,
        totalCount: 1,
        nextPage: null,
      });
      vi.mocked(correctSellingUnit).mockRejectedValueOnce(
        new RequestError(
          "active price rule",
          409,
          "INVENTORY_UNIT_ACTIVE_PRICE_RULE",
          null,
          "price-rule-ref-48",
        ),
      );
      window.history.replaceState(null, "", "/?section=catalog&catalogSearch=old&catalogPage=3");
      render(
        <LanguageProvider>
          <App />
        </LanguageProvider>,
      );

      fireEvent.click((await screen.findAllByRole("button", { name: "Edit" }))[0]);
      await screen.findByRole("heading", { name: product.name });
      fireEvent.change(screen.getByRole("combobox", { name: "Price unit" }), {
        target: { value: "card" },
      });
      fireEvent.change(screen.getByRole("spinbutton", { name: "Pieces per selling unit" }), {
        target: { value: "12" },
      });
      fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
      const correctionDialog = screen.getAllByRole("dialog").at(-1)!;
      fireEvent.change(
        within(correctionDialog).getByRole("textbox", { name: "Correction reason" }),
        {
          target: { value: "Update the reviewed selling unit" },
        },
      );
      fireEvent.click(within(correctionDialog).getByRole("checkbox"));
      fireEvent.click(within(correctionDialog).getByRole("button", { name: "Confirm correction" }));

      expect(
        await within(correctionDialog).findByRole("heading", {
          name: "Active price rule needs review",
        }),
      ).toBeTruthy();
      const pricingLink = within(correctionDialog).queryByRole("link", {
        name: "Review commercial pricing",
      });
      if (!hasPricingManage) {
        expect(pricingLink).toBeNull();
        return;
      }
      expect(pricingLink).toBeTruthy();
      expect(pricingLink?.getAttribute("target")).toBe("_blank");
      const url = new URL(pricingLink!.getAttribute("href")!, window.location.origin);
      expect(url.searchParams.get("section")).toBe("catalog");
      expect(url.searchParams.get("catalogView")).toBe("commercialPricing");
      expect(url.searchParams.get("catalogSearch")).toBeNull();
      expect(url.searchParams.get("catalogPage")).toBeNull();
      expect(correctSellingUnit).toHaveBeenCalledOnce();
    },
  );

  it("refreshes an uncertain correction before allowing an explicit new review", async () => {
    const product = {
      id: 47,
      sku: "UNKNOWN-47",
      name: "Uncertain correction product",
      category: "Beverages",
      pack: "case",
      priceUnit: "each" as const,
      piecesPerUnit: 1,
      price: 100,
      stock: 10,
      onHandStock: 10,
      reservedStock: 0,
      nonSellableStock: 0,
      inventoryInitialized: true,
      inventoryUnitVersion: 1,
      images: [],
      active: true,
      updatedAt: "2026-10-20T07:00:00Z",
    };
    vi.mocked(getProductDetail).mockResolvedValue(product);
    vi.mocked(correctSellingUnit).mockRejectedValueOnce(
      new RequestError("ambiguous transport failure", 503, null, null, "correction-op-1234"),
    );
    vi.mocked(listAdminProducts).mockResolvedValue({
      items: [product],
      page: 1,
      limit: 10,
      totalCount: 1,
      nextPage: null,
    });
    window.history.replaceState(null, "", "/?section=catalog");
    render(
      <LanguageProvider>
        <App />
      </LanguageProvider>,
    );

    fireEvent.click((await screen.findAllByRole("button", { name: "Edit" }))[0]);
    await screen.findByRole("heading", { name: product.name });
    fireEvent.change(screen.getByRole("combobox", { name: "Price unit" }), {
      target: { value: "card" },
    });
    fireEvent.change(screen.getByRole("spinbutton", { name: "Pieces per selling unit" }), {
      target: { value: "10" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    const dialog = screen.getAllByRole("dialog").at(-1)!;
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Correction reason" }), {
      target: { value: "Correct the saved selling unit after review." },
    });
    fireEvent.click(within(dialog).getByRole("checkbox"));
    fireEvent.click(within(dialog).getByRole("button", { name: "Confirm correction" }));

    expect(
      await within(dialog).findByRole("heading", { name: "Correction result not confirmed" }),
    ).toBeTruthy();
    expect(within(dialog).getByText("correction-op-1234")).toBeTruthy();
    expect(correctSellingUnit).toHaveBeenCalledOnce();
    expect(within(dialog).queryByRole("button", { name: "Retry correction" })).toBeNull();

    fireEvent.click(within(dialog).getByRole("button", { name: "Refresh product" }));
    expect(
      await screen.findByRole("heading", { name: "Inventory readiness verified" }),
    ).toBeTruthy();
    expect(correctSellingUnit).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole("button", { name: "Review correction" }));
    const reviewedDialog = screen.getAllByRole("dialog").at(-1)!;
    expect(within(reviewedDialog).getByRole("checkbox").getAttribute("checked")).toBeNull();
    expect(correctSellingUnit).toHaveBeenCalledOnce();
  });

  it("includes unchanged stock as unit-review evidence without granting inventory edits", async () => {
    authState.withoutInventoryAdjust = true;
    const product = {
      id: 1,
      sku: "ZERO",
      name: "Zero stock item",
      category: "Beverages",
      pack: "case",
      priceUnit: "each" as const,
      piecesPerUnit: 1,
      price: 100,
      stock: 0,
      images: [],
      active: true,
      updatedAt: "2026-10-20T07:00:00Z",
    };
    vi.mocked(getProductDetail).mockResolvedValue(product);
    vi.mocked(listAdminProducts).mockResolvedValue({
      items: [product],
      page: 1,
      limit: 10,
      totalCount: 1,
      nextPage: null,
    });
    vi.mocked(patchProduct).mockResolvedValue({
      ok: true,
      product: { ...product, priceUnit: "box", piecesPerUnit: 12 },
    });
    window.history.replaceState(null, "", "/?section=catalog");
    render(
      <LanguageProvider>
        <App />
      </LanguageProvider>,
    );
    fireEvent.click((await screen.findAllByRole("button", { name: "Edit" }))[0]);
    await screen.findByRole("heading", { name: "Zero stock item" });
    fireEvent.change(screen.getByRole("combobox", { name: "Price unit" }), {
      target: { value: "box" },
    });
    fireEvent.change(screen.getByRole("spinbutton", { name: "Pieces per selling unit" }), {
      target: { value: "12" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));

    await waitFor(() => expect(patchProduct).toHaveBeenCalledOnce());
    const sent = vi.mocked(patchProduct).mock.calls[0][1];
    expect(sent).toMatchObject({
      price_unit: "box",
      pieces_per_unit: 12,
      stock: 0,
      expected_updated_at: product.updatedAt,
    });
    expect(sent).not.toHaveProperty("show_stock_to_buyers");
  });

  it.each(adminTransitionSequences)(
    "[NAV-ADMIN-001 NAV-ADMIN-002 NAV-ADMIN-004 NAV-ADMIN-005 NAV-ADMIN-007] preserves Admin route invariants for $name",
    async ({ actions }) => {
      window.history.replaceState({ idx: 0 }, "", "/?section=buyers&buyerPage=2");
      if (actions.includes("back")) {
        window.history.pushState({ idx: 1 }, "", "/?section=orders&orderPage=3");
      }
      render(
        <LanguageProvider>
          <App />
        </LanguageProvider>,
      );

      const sectionLabels: Record<string, string> = {
        overview: "Overview",
        buyers: "Buyer management",
        orders: "Order management",
        catalog: "Catalog",
        media: "Media gallery",
      };
      const assertInvariant = async () => {
        await waitFor(() => {
          const params = new URLSearchParams(window.location.search);
          const section = params.get("section") ?? "overview";
          const currentButton = screen
            .getAllByRole("button", { name: sectionLabels[section] })
            .find((button) => button.getAttribute("aria-current") === "page");
          expect(currentButton).toBeTruthy();
          expect(params.has("productId")).toBe(screen.queryByRole("dialog") !== null);
          expect(params.has("mediaAssetId")).toBe(
            screen.queryByLabelText("Media Details") !== null,
          );
        });
      };

      await assertInvariant();
      for (const action of actions) {
        switch (action) {
          case "buyers":
            fireEvent.click(screen.getAllByRole("button", { name: "Buyer management" })[0]);
            break;
          case "orders":
            fireEvent.click(screen.getByRole("button", { name: "Order management" }));
            break;
          case "catalog":
            fireEvent.click(screen.getAllByRole("button", { name: "Catalog" })[0]);
            break;
          case "media":
            fireEvent.click(screen.getByRole("button", { name: "Media gallery" }));
            break;
          case "back":
            {
              const previousSearch = window.location.search;
              window.history.back();
              await waitFor(() => expect(window.location.search).not.toBe(previousSearch));
            }
            break;
          case "forward":
            {
              const previousSearch = window.location.search;
              window.history.forward();
              await waitFor(() => expect(window.location.search).not.toBe(previousSearch));
            }
            break;
        }
        await assertInvariant();
      }
    },
  );
  it("lets Catalog Staff create a scheduled offer using Colombo input and UTC payloads", async () => {
    authState.role = "catalog_staff";
    window.history.replaceState(null, "", "/?section=catalog");
    vi.mocked(upsertProduct).mockResolvedValueOnce({
      ok: true,
      product: {
        id: 2,
        sku: "OFFER",
        name: "Offer Tea",
        category: "Beverages",
        pack: "",
        priceUnit: "each" as const,
        price: 100,
        stock: 0,
        images: [],
        active: true,
      },
    });
    render(
      <LanguageProvider>
        <App />
      </LanguageProvider>,
    );
    fireEvent.click((await screen.findAllByRole("button", { name: "Add product" }))[0]);
    fireEvent.change(screen.getByLabelText("Product name"), { target: { value: "Offer Tea" } });
    fireEvent.change(screen.getByLabelText(/Main category/), { target: { value: "Beverages" } });
    fireEvent.change(screen.getByLabelText("Price (Rs.)"), { target: { value: "100" } });
    fireEvent.change(screen.getByLabelText("Scheduled offer price"), { target: { value: "75" } });
    fireEvent.change(screen.getByLabelText("Offer starts"), {
      target: { value: "2030-10-20T09:00" },
    });
    fireEvent.change(screen.getByLabelText("Offer ends"), {
      target: { value: "2030-10-20T12:00" },
    });
    fireEvent.submit(
      screen.getAllByRole("button", { name: "Add product" }).at(-1)!.closest("form")!,
    );
    await waitFor(() => expect(upsertProduct).toHaveBeenCalledOnce());
    expect(vi.mocked(upsertProduct).mock.calls[0][0]).toMatchObject({
      price: "100",
      offer_price: "75",
      offer_starts_at: "2030-10-20T03:30:00.000Z",
      offer_ends_at: "2030-10-20T06:30:00.000Z",
    });
  });

  it.each([false, true])(
    "preserves expired schedule precision on unrelated edits; explicit removal=%s",
    async (remove) => {
      window.history.replaceState(null, "", "/?section=catalog");
      const original = {
        id: 1,
        sku: "TEA",
        name: "Tea",
        category: "Beverages",
        pack: "case",
        priceUnit: "each" as const,
        price: 100,
        stock: 10,
        images: [],
        active: true,
        updatedAt: "2026-08-14T07:00:00Z",
        offerPrice: 75,
        offerStartsAt: "2026-01-01T03:30:10Z",
        offerEndsAt: "2026-01-01T03:30:40Z",
      };
      vi.mocked(getProductDetail).mockResolvedValueOnce(original);
      vi.mocked(patchProduct).mockResolvedValueOnce({ ok: true, product: original });
      render(
        <LanguageProvider>
          <App />
        </LanguageProvider>,
      );
      fireEvent.click((await screen.findAllByRole("button", { name: "Edit" }))[0]);
      const name = await screen.findByLabelText("Product name");
      await waitFor(() => expect(name.closest("fieldset")?.disabled).toBe(false));
      if (remove) fireEvent.click(screen.getByRole("button", { name: "Remove scheduled offer" }));
      fireEvent.change(name, { target: { value: "Unrelated edit" } });
      fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
      await waitFor(() => expect(patchProduct).toHaveBeenCalledOnce());
      const payload = vi.mocked(patchProduct).mock.calls[0][1];
      if (remove)
        expect(payload).toMatchObject({
          offer_price: null,
          offer_starts_at: null,
          offer_ends_at: null,
        });
      else expect(payload).not.toHaveProperty("offer_price");
    },
  );
});

vi.mock("../../../packages/shared/src/hooks/useEffectiveAccess", async () => {
  const { accessFixture, baselineAdminPermissions, baselineCatalogPermissions } =
    await import("../../../packages/shared/test/accessFixture");
  return {
    useEffectiveAccess: () => {
      const permissions =
        authState.role === "catalog_staff" ? baselineCatalogPermissions : baselineAdminPermissions;
      const withLowStockAlertManage = authState.withLowStockAlertManage
        ? [...permissions, "inventory.alerts.manage"]
        : permissions;
      const withPricingRuleManage = authState.withPricingRuleManage
        ? [...withLowStockAlertManage, "pricing.rules.manage"]
        : withLowStockAlertManage;
      const scopedPermissions = withPricingRuleManage.filter((permission) => {
        if (authState.withoutInventoryRead && permission === "inventory.read") return false;
        if (authState.withoutCatalogRead && permission === "catalog.read") return false;
        return true;
      });
      return accessFixture(
        authState.withoutInventoryAdjust
          ? scopedPermissions.filter((permission) => permission !== "inventory.adjust")
          : scopedPermissions,
      );
    },
  };
});
