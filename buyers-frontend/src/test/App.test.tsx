import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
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
let appUser: typeof activeBuyer | null = activeBuyer;

const { mockedUseCatalogProduct, promotionHook, portalRead, translate, showToast } = vi.hoisted(
  () => ({
    mockedUseCatalogProduct: vi.fn(),
    promotionHook: vi.fn(),
    portalRead: vi.fn(),
    translate: (key: string) => key,
    showToast: vi.fn(),
  }),
);

vi.mock("@/analytics/usePromotionAttribution", () => ({
  usePromotionAttribution: promotionHook,
}));

vi.mock("@/api/buyerFeatures", () => ({
  getSavedProductIds: vi.fn().mockResolvedValue([]),
  importLegacyFavorites: vi.fn().mockResolvedValue({ productIds: [] }),
  saveProduct: vi.fn().mockResolvedValue({ productIds: [] }),
  removeSavedProduct: vi.fn().mockResolvedValue({ productIds: [] }),
}));

const catalogItem = {
  id: 7,
  sku: "SKU-7",
  name: "Catalog item",
  category: "Tea",
  pack: "Case",
  priceUnit: "each",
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
  priceUnit: "each",
  price: 10,
  min: 1,
  images: [],
};

type BuyerTransitionAction =
  | "openOrders"
  | "openCatalog"
  | "search"
  | "openProduct"
  | "closeProduct"
  | "openTracking"
  | "closeTracking"
  | "back"
  | "forward";

const buyerTransitionSequences: ReadonlyArray<{
  name: string;
  actions: readonly BuyerTransitionAction[];
}> = [
  {
    name: "orders-to-catalog-search",
    actions: ["openOrders", "openCatalog", "search"],
  },
  {
    name: "product-open-back-forward-close",
    actions: ["openProduct", "back", "forward", "closeProduct"],
  },
  {
    name: "tracking-open-back-forward-close",
    actions: ["openOrders", "openTracking", "back", "forward", "closeTracking"],
  },
];

vi.mock("@/components/layout/Header", () => ({
  default: ({
    onOpenBuyerSection,
    onNotificationNavigate,
    onPromotionPrivacy,
    onFeedback,
    setView,
    catalogSearch,
  }: {
    onOpenBuyerSection: (section: "orders") => void;
    onNotificationNavigate: (destination: { kind: "order"; orderNumber: string }) => void;
    onPromotionPrivacy?: () => void;
    onFeedback?: () => void;
    setView: (view: "catalog") => void;
    catalogSearch?: React.ReactNode;
  }) => (
    <>
      {catalogSearch}
      <button type="button" onClick={() => onOpenBuyerSection("orders")}>
        Open orders
      </button>
      <button type="button" onClick={() => setView("catalog")}>
        Open catalog
      </button>
      {onPromotionPrivacy && (
        <button type="button" onClick={onPromotionPrivacy}>
          Open promotion privacy
        </button>
      )}
      <button type="button" onClick={onFeedback}>
        Open feedback
      </button>
      <button
        type="button"
        onClick={() => onNotificationNavigate({ kind: "order", orderNumber: "ORD-99" })}
      >
        Open order notification
      </button>
    </>
  ),
}));

vi.mock("@/components/catalog/CatalogView", () => {
  function CatalogViewMock({
    onProductClick,
    searchQuery,
    setSearchQuery,
    favoriteIds,
    favoriteIdsAvailable,
    favoriteProductsError,
    favoriteProductsRefetch,
    onToggleFavorite,
  }: {
    onProductClick: (product: Product) => void;
    searchQuery: string;
    setSearchQuery: (query: string) => void;
    favoriteIds: number[];
    favoriteIdsAvailable: boolean;
    favoriteProductsError: boolean;
    favoriteProductsRefetch: () => Promise<unknown[]>;
    onToggleFavorite: (id: number) => void;
  }) {
    const [searchParams, setSearchParams] = useSearchParams();

    useEffect(() => {
      if ((searchParams.get("q") ?? "") === searchQuery) return;

      setSearchParams(
        (current) => {
          const params = new URLSearchParams(current);
          if (searchQuery) params.set("q", searchQuery);
          else params.delete("q");
          return params.toString() === current.toString() ? current : params;
        },
        { replace: true },
      );
    }, [searchParams, searchQuery, setSearchParams]);

    return (
      <div data-testid="catalog-view">
        <h2>All products</h2>
        <button
          aria-pressed={favoriteIds.includes(7)}
          disabled={!favoriteIdsAvailable}
          onClick={() => onToggleFavorite(7)}
        >
          Favorite item
        </button>
        <button
          aria-pressed={favoriteIds.includes(42)}
          disabled={!favoriteIdsAvailable}
          onClick={() => onToggleFavorite(42)}
        >
          Favorite other item
        </button>
        {favoriteProductsError && (
          <button type="button" onClick={() => void favoriteProductsRefetch()}>
            Retry favorites
          </button>
        )}
        <button
          type="button"
          onClick={() => onProductClick({ id: 7, name: "Catalog item" } as Product)}
        >
          Open product
        </button>
        <h1 id="catalog-results-heading" tabIndex={-1}>
          Catalogue results
        </h1>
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
vi.mock("@/components/dashboard/buyer/BuyerDashboard", () => {
  function BuyerDashboardMock({
    setTrackingOrder,
  }: {
    setTrackingOrder: (order: { id: string }) => void;
  }) {
    const [searchParams] = useSearchParams();
    const ordersVisible = searchParams.get("buyerSection") === "orders";
    return (
      <>
        <div data-testid="buyer-view">
          <h2>{ordersVisible ? "My orders" : "Buyer dashboard"}</h2>
        </div>
        <button type="button" onClick={() => setTrackingOrder({ id: "ORD-42" })}>
          Open tracking
        </button>
      </>
    );
  }

  return { default: BuyerDashboardMock };
});
vi.mock("@/components/catalog/CartDrawer", () => ({ default: () => null }));
vi.mock("@/components/catalog/ProductDetailDrawer", () => ({
  default: ({ product, onClose }: { product: { name: string }; onClose: () => void }) => (
    <div role="dialog" aria-label={`Product ${product.name}`}>
      <span>{product.name}</span>
      <button type="button" onClick={onClose}>
        Close product
      </button>
    </div>
  ),
}));
vi.mock("@/components/common/DeliveryPolicyModal", () => ({ default: () => null }));
vi.mock("@/components/common/SupplierAssuranceModal", () => ({ default: () => null }));
vi.mock("@/components/common/TrackingDrawer", () => ({
  default: ({ order, onClose }: { order: { id: string }; onClose: () => void }) => (
    <div role="dialog" aria-label={`Tracking ${order.id}`}>
      <span>Tracking {order.id}</span>
      <button type="button" onClick={onClose}>
        Close tracking
      </button>
    </div>
  ),
}));
vi.mock("@/components/layout/MobileTabBar", () => ({ default: () => null }));
vi.mock("@/components/auth/LoginScreen", () => ({
  default: ({ initialMode }: { initialMode: string }) => <h1>{initialMode}</h1>,
}));
vi.mock("@/components/landing/PublicLandingPage", () => ({
  default: () => <div>Public landing</div>,
}));

vi.mock("@/contexts/CartContext", () => ({
  CartProvider: ({ children }: { children: ReactNode }) => <>{children}</>,
}));

vi.mock("@alphatrade/shared/auth", () => ({
  authClient: {},
  isSupportSession: () => false,
  SUPPORT_SESSION_CHANGED: "atc:support-session-changed",
  getAccessTokenClaims: () => ({
    super_admin_elevated: true,
    super_admin_elevated_until: Math.floor(Date.now() / 1000) + 900,
  }),
  useAuth: () => ({
    user: appUser,
    loading: false,
    authReadState: "ready",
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
    return () => ({ ...portalState, ...portalRead() });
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

vi.mock("@alphatrade/shared", () => ({
  QueryProvider: ({ children }: { children: ReactNode }) => <>{children}</>,
  AuthReadBoundaryScreen: () => null,
  FeedbackDialog: () => null,
  Toast: () => null,
  Dialog: ({
    children,
    title,
    onClose,
  }: {
    children: ReactNode;
    title: string;
    onClose: () => void;
  }) => (
    <div role="dialog" aria-label={title}>
      {children}
      <button type="button" onClick={onClose}>
        Close promotion dialog
      </button>
    </div>
  ),
  resolveLocalizedText: (value: string) => value,
  useLanguage: () => ({
    t: translate,
    formatDateTime: () => "Nov 11, 2026",
    language: "en",
  }),
  useToast: () => ({ toast: null, showToast }),
  useCatalogProduct: mockedUseCatalogProduct,
  useCatalogProductsByIds: () => ({
    products: [],
    isPending: false,
    error: null,
    refetch: vi.fn().mockResolvedValue([]),
  }),
}));

import App from "@/App";
import {
  getSavedProductIds,
  importLegacyFavorites,
  saveProduct,
  removeSavedProduct,
} from "@/api/buyerFeatures";

afterEach(cleanup);
beforeEach(() => {
  localStorage.clear();
  activeBuyer.id = 1;
  appUser = activeBuyer;
  showToast.mockReset();
  promotionHook.mockReset().mockReturnValue({ available: false, pending: null });
  portalRead.mockReset();
  vi.mocked(getSavedProductIds).mockReset().mockResolvedValue([]);
  vi.mocked(importLegacyFavorites)
    .mockReset()
    .mockResolvedValue({ productIds: [7] });
  vi.mocked(saveProduct)
    .mockReset()
    .mockResolvedValue({ productIds: [7] });
  vi.mocked(removeSavedProduct).mockReset().mockResolvedValue({ productIds: [] });
  mockedUseCatalogProduct.mockImplementation((productId: number | null) => ({
    data: productId === 42 ? deepLinkedItem : productId === 7 ? catalogItem : undefined,
    error: null,
    isFetching: false,
  }));
});

function promotionState(overrides: Record<string, unknown> = {}) {
  return {
    available: true,
    pending: null,
    checked: false,
    setChecked: vi.fn(),
    attempted: false,
    needsWithdrawal: false,
    busy: false,
    cleanupStarted: false,
    grantUncertain: false,
    conflict: false,
    error: false,
    consented: true,
    withdrawalConfirmed: false,
    consentError: false,
    retryConsent: vi.fn(),
    requireResolution: vi.fn(),
    confirm: vi.fn(),
    withdraw: vi.fn(),
    dismiss: vi.fn(),
    ...overrides,
  };
}

describe("Buyer app workflow navigation", () => {
  it("keeps uncertain feedback scoped to the Buyer and clears it after recovery", async () => {
    const view = render(<App />);

    fireEvent.click(screen.getByRole("button", { name: "Open feedback" }));
    let dialog = await screen.findByRole("dialog", { name: "Feedback test dialog" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Mark submission unknown" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Close feedback dialog" }));
    expect(screen.queryByRole("dialog", { name: "Feedback test dialog" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Open feedback" }));
    dialog = await screen.findByRole("dialog", { name: "Feedback test dialog" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Close feedback dialog" }));
    appUser = { ...activeBuyer, id: 2 };
    view.rerender(<App />);
    expect(screen.queryByRole("dialog", { name: "Feedback test dialog" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Open feedback" }));
    dialog = await screen.findByRole("dialog", { name: "Feedback test dialog" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Start new submission" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Mark submission successful" }));
    expect(showToast).toHaveBeenCalledWith("feedbackSubmitted");
  });

  it("keeps late privacy availability out of the catalog and exposes withdrawal on demand", async () => {
    const attribution = promotionState({ available: false });
    promotionHook.mockImplementation(() => attribution);
    window.history.replaceState({}, "", "/?category=Tea");
    const view = render(<App />);
    const catalog = await screen.findByTestId("catalog-view");
    expect(screen.queryByRole("region", { name: "promotionPrivacyTitle" })).toBeNull();
    attribution.available = true;
    view.rerender(<App />);
    expect(screen.getByTestId("catalog-view")).toBe(catalog);
    expect(screen.queryByRole("region", { name: "promotionPrivacyTitle" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Open promotion privacy" }));
    expect(screen.getByRole("dialog", { name: "promotionSettingsTitle" })).toBeTruthy();
    fireEvent.click(screen.getByText("promotionPrivacyTitle"));
    fireEvent.click(screen.getByRole("button", { name: "promotionWithdraw" }));
    expect(attribution.withdraw).toHaveBeenCalledOnce();
  });

  it("shows pending confirmation after a linked product drawer closes", async () => {
    const attribution = promotionState({
      pending: { revisionId: "12345678-1234-4234-8234-123456789abc", encounteredAt: 123 },
    });
    promotionHook.mockReturnValue(attribution);
    window.history.replaceState({}, "", "/?product=42");
    render(<App />);
    expect(await screen.findByRole("dialog", { name: "Product Deep-linked tea" })).toBeTruthy();
    expect(screen.queryByRole("dialog", { name: "promotionSettingsTitle" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Close product" }));
    expect(await screen.findByRole("dialog", { name: "promotionSettingsTitle" })).toBeTruthy();
    expect(screen.getByRole("checkbox")).toHaveProperty("checked", false);
    expect(attribution.confirm).not.toHaveBeenCalled();
  });

  it("shows pending confirmation if the linked product cannot be loaded", async () => {
    const attribution = promotionState({
      pending: { revisionId: "12345678-1234-4234-8234-123456789abc", encounteredAt: 123 },
    });
    promotionHook.mockReturnValue(attribution);
    let isFetching = true;
    mockedUseCatalogProduct.mockImplementation(() => ({ data: undefined, isFetching }));
    window.history.replaceState({}, "", "/?product=999");
    const view = render(<App />);
    expect(screen.queryByRole("dialog", { name: "promotionSettingsTitle" })).toBeNull();

    isFetching = false;
    view.rerender(<App />);
    expect(await screen.findByRole("dialog", { name: "promotionSettingsTitle" })).toBeTruthy();
    expect(attribution.confirm).not.toHaveBeenCalled();
  });

  it("does not close an unresolved attempt without an explicit resolution", async () => {
    const attribution = promotionState({
      pending: { revisionId: "12345678-1234-4234-8234-123456789abc", encounteredAt: 123 },
      attempted: true,
    });
    promotionHook.mockReturnValue(attribution);
    window.history.replaceState({}, "", "/");
    render(<App />);
    await screen.findByRole("dialog", { name: "promotionSettingsTitle" });
    fireEvent.click(screen.getByRole("button", { name: "Close promotion dialog" }));
    expect(screen.getByRole("dialog", { name: "promotionSettingsTitle" })).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toBe("promotionResolveBeforeClose");
    expect(attribution.dismiss).not.toHaveBeenCalled();
    expect(attribution.withdraw).not.toHaveBeenCalled();
  });

  it("does not load a product deep link before authentication", async () => {
    appUser = null;
    window.history.replaceState({}, "", "/?product=42");
    render(<App />);
    await screen.findByText("register");
    expect(window.location.search).toBe("?product=42");
    expect(mockedUseCatalogProduct).toHaveBeenLastCalledWith(null);
  });

  it("keeps favorite controls unavailable after a failed saved-ID load and retries it", async () => {
    window.history.replaceState({}, "", "/");
    vi.mocked(getSavedProductIds)
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce([7]);
    render(<App />);

    const favorite = await screen.findByRole("button", { name: "Favorite item" });
    await waitFor(() => expect(getSavedProductIds).toHaveBeenCalledOnce());
    await waitFor(() => expect(favorite).toHaveProperty("disabled", true));
    fireEvent.click(screen.getByRole("button", { name: "Retry favorites" }));
    await waitFor(() => expect(getSavedProductIds).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(favorite).toHaveProperty("disabled", false));
    expect(favorite.getAttribute("aria-pressed")).toBe("true");
  });

  it("remembers an account-scoped legacy import decision and cleans up only after success", async () => {
    window.history.replaceState({}, "", "/");
    localStorage.setItem("atc.buyer.favorites", "[7]");
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    const first = render(<App />);
    await waitFor(() => expect(confirm).toHaveBeenCalledOnce());
    first.unmount();
    const second = render(<App />);
    await waitFor(() => expect(getSavedProductIds).toHaveBeenCalledTimes(2));
    expect(confirm).toHaveBeenCalledOnce();
    expect(localStorage.getItem("atc.buyer.favorites")).toBe("[7]");
    second.unmount();
    activeBuyer.id = 2;
    confirm.mockReturnValue(true);
    vi.mocked(importLegacyFavorites).mockRejectedValueOnce(new Error("offline"));
    const third = render(<App />);
    await waitFor(() => expect(importLegacyFavorites).toHaveBeenCalledOnce());
    expect(localStorage.getItem("atc.buyer.favorites")).toBe("[7]");
    third.unmount();
    render(<App />);
    await waitFor(() => expect(localStorage.getItem("atc.buyer.favorites")).toBeNull());
    expect(screen.getByRole("button", { name: "Favorite item" })).toHaveProperty(
      "ariaPressed",
      "true",
    );
    confirm.mockRestore();
  });

  it("serializes favorites and does not let an older failure undo a newer action", async () => {
    window.history.replaceState({}, "", "/");
    let reject!: (error: Error) => void;
    vi.mocked(saveProduct).mockImplementationOnce(
      () =>
        new Promise((_, fail) => {
          reject = fail;
        }),
    );
    render(<App />);
    await waitFor(() => expect(getSavedProductIds).toHaveBeenCalledOnce());
    const favorite = screen.getByRole("button", { name: "Favorite item" });
    fireEvent.click(favorite);
    await waitFor(() => expect(saveProduct).toHaveBeenCalledOnce());
    fireEvent.click(favorite);
    expect(removeSavedProduct).not.toHaveBeenCalled();
    reject(new Error("offline"));
    await waitFor(() => expect(removeSavedProduct).toHaveBeenCalledOnce());
    expect(favorite.getAttribute("aria-pressed")).toBe("false");
    expect(screen.queryByText("favoriteSaveFailed")).toBeNull();
  });

  it("rolls back multiple failed toggles to confirmed state and fences a Buyer switch", async () => {
    window.history.replaceState({}, "", "/");
    vi.mocked(saveProduct).mockRejectedValueOnce(new Error("offline"));
    vi.mocked(removeSavedProduct).mockRejectedValueOnce(new Error("offline"));
    const view = render(<App />);
    await waitFor(() => expect(getSavedProductIds).toHaveBeenCalledOnce());
    const favorite = screen.getByRole("button", { name: "Favorite item" });
    fireEvent.click(favorite);
    fireEvent.click(favorite);
    await waitFor(() => expect(removeSavedProduct).toHaveBeenCalledOnce());
    await waitFor(() => expect(favorite.getAttribute("aria-pressed")).toBe("false"));
    expect(await screen.findByText("favoriteRemoveFailed")).toBeTruthy();
    expect(screen.queryByText("favoriteSaveFailed")).toBeNull();
    let fail!: (error: Error) => void;
    vi.mocked(saveProduct).mockImplementationOnce(
      () =>
        new Promise((_, reject) => {
          fail = reject;
        }),
    );
    fireEvent.click(favorite);
    await waitFor(() => expect(saveProduct).toHaveBeenCalledTimes(2));
    activeBuyer.id = 2;
    vi.mocked(getSavedProductIds).mockResolvedValueOnce([7]);
    view.rerender(<App />);
    await waitFor(() => expect(getSavedProductIds).toHaveBeenCalledTimes(2));
    fail(new Error("old Buyer failure"));
    await waitFor(() => expect(favorite.getAttribute("aria-pressed")).toBe("true"));
    expect(screen.queryByText("favoriteSaveFailed")).toBeNull();
    expect(screen.queryByText("favoriteRemoveFailed")).toBeNull();
  });
  it("explains a failed favorite save and lets the Buyer dismiss it", async () => {
    vi.mocked(saveProduct).mockRejectedValueOnce(new Error("offline"));
    render(<App />);
    const favorite = await screen.findByRole("button", { name: "Favorite item" });
    await waitFor(() => expect(favorite).toHaveProperty("disabled", false));
    fireEvent.click(favorite);
    const notice = await screen.findByText("favoriteSaveFailed");
    expect(favorite.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(within(notice.parentElement!).getByRole("button", { name: "close" }));
    expect(screen.queryByText("favoriteSaveFailed")).toBeNull();
  });
  it("keeps the latest favorite failure visible when an older product request fails last", async () => {
    vi.mocked(getSavedProductIds).mockResolvedValueOnce([42]);
    let failOlder!: (error: Error) => void;
    vi.mocked(saveProduct).mockImplementationOnce(
      () => new Promise((_, reject) => (failOlder = reject)),
    );
    vi.mocked(removeSavedProduct).mockRejectedValueOnce(new Error("offline"));
    render(<App />);
    const favorite = await screen.findByRole("button", { name: "Favorite item" });
    const other = screen.getByRole("button", { name: "Favorite other item" });
    await waitFor(() => expect(other).toHaveProperty("disabled", false));
    fireEvent.click(favorite);
    await waitFor(() => expect(saveProduct).toHaveBeenCalledOnce());
    fireEvent.click(other);
    await screen.findByText("favoriteRemoveFailed");
    failOlder(new Error("earlier request failed"));
    await waitFor(() => expect(favorite.getAttribute("aria-pressed")).toBe("false"));
    expect(other.getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByText("favoriteRemoveFailed")).toBeTruthy();
    expect(screen.queryByText("favoriteSaveFailed")).toBeNull();
  });
  it("[NAV-BUYER-001] opens the URL-backed My Orders section from the header workflow action", async () => {
    window.history.replaceState({}, "", "/");
    render(<App />);

    fireEvent.click(screen.getByRole("button", { name: "Open orders" }));

    await waitFor(() => {
      expect(window.location.search).toContain("view=buyer");
      expect(window.location.search).toContain("buyerSection=orders");
    });
  });

  it("[NAV-BUYER-002] opens and closes a product drawer without navigating the catalog", async () => {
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

  it("[NAV-BUYER-003] restores and closes a deep-linked product while preserving URL filters", async () => {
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

  it.each([
    ["initial", null, "unableLoad"],
    ["stale", 1_794_389_400_000, "overviewRefreshFailed"],
    ["denied", null, "portalReadDenied"],
  ])(
    "shows %s portal read feedback with a retry that preserves the URL",
    async (state, timestamp, message) => {
      const refetch = vi.fn();
      portalRead.mockReturnValue({
        readFailure: { state, requestId: "read-reference" },
        lastSuccessfulFetchAt: timestamp,
        refetch,
      });
      window.history.replaceState({}, "", "/?view=buyer&buyerSection=overview");
      render(<App />);
      const notice = await screen.findByRole("alert");
      expect(notice.textContent).toContain(message);
      expect(notice.textContent).toContain("readFailureReference");
      fireEvent.click(within(notice).getByRole("button", { name: "retry" }));
      expect(refetch).toHaveBeenCalledOnce();
      expect(window.location.search).toBe("?view=buyer&buyerSection=overview");
    },
  );

  it("keeps a failed product deep link separate from the catalog and retries that product", async () => {
    const refetch = vi.fn().mockResolvedValue(undefined);
    mockedUseCatalogProduct.mockReturnValue({
      error: new Error("unavailable"),
      isFetching: false,
      refetch,
    });
    window.history.replaceState({}, "", "/?q=tea&category=Tea&product=42");
    render(<App />);

    const dialog = await screen.findByRole("dialog", { name: "productReadFailed" });
    expect(screen.getByTestId("catalog-view")).toBeTruthy();
    expect(window.location.search).toContain("product=42");
    fireEvent.click(within(dialog).getByRole("button", { name: "retry" }));
    expect(refetch).toHaveBeenCalledOnce();
    fireEvent.click(within(dialog).getByRole("button", { name: "Close promotion dialog" }));
    await waitFor(() => expect(window.location.search).toBe("?q=tea&category=Tea"));
  });

  it("[NAV-BUYER-005] keeps catalog search on the Catalog tab after leaving My Orders", async () => {
    window.history.replaceState({}, "", "/?view=buyer&buyerSection=orders");
    render(<App />);

    expect(screen.getByTestId("buyer-view")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Open catalog" }));

    const search = await screen.findByRole("searchbox", { name: "searchProducts" });
    fireEvent.change(search, { target: { value: "tea" } });
    const heading = screen.getByRole("heading", { name: "Catalogue results" });
    const scrollIntoView = vi.fn();
    Object.defineProperty(heading, "scrollIntoView", { value: scrollIntoView });
    fireEvent.submit(screen.getByRole("search"));
    expect(document.activeElement).toBe(heading);
    expect(scrollIntoView).toHaveBeenCalledWith({ block: "start" });

    await waitFor(() => {
      expect(window.location.search).toContain("q=tea");
      expect(window.location.search).not.toContain("view=buyer");
      expect(screen.getByTestId("catalog-view")).toBeTruthy();
      expect(screen.queryByTestId("buyer-view")).toBeNull();
    });
  });

  it("[NAV-BUYER-004] opens and closes a deep-linked tracking drawer through browser history", async () => {
    window.history.replaceState({}, "", "/?view=buyer&buyerSection=orders&buyerOrder=ORD-42");
    render(<App />);

    expect(await screen.findByRole("dialog", { name: "Tracking ORD-42" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Close tracking" }));
    await waitFor(() => {
      expect(window.location.search).toBe("?view=buyer&buyerSection=orders");
      expect(screen.queryByRole("dialog", { name: "Tracking ORD-42" })).toBeNull();
    });

    fireEvent.click(screen.getByRole("button", { name: "Open tracking" }));
    await waitFor(() => expect(window.location.search).toContain("buyerOrder=ORD-42"));
    window.history.back();
    await waitFor(() => expect(window.location.search).toBe("?view=buyer&buyerSection=orders"));
    expect(screen.queryByRole("dialog", { name: "Tracking ORD-42" })).toBeNull();
  });

  it("[NAV-BUYER-012] routes an order notification to tracking without dropping context", async () => {
    window.history.replaceState({}, "", "/?keep=1");
    render(<App />);

    fireEvent.click(screen.getByRole("button", { name: "Open order notification" }));

    await waitFor(() => {
      const params = new URLSearchParams(window.location.search);
      expect(params.get("view")).toBe("buyer");
      expect(params.get("buyerSection")).toBe("orders");
      expect(params.get("buyerOrder")).toBe("ORD-99");
      expect(params.get("keep")).toBe("1");
      expect(screen.getByRole("dialog", { name: "Tracking ORD-99" })).toBeTruthy();
    });
  });

  it.each(buyerTransitionSequences)(
    "[NAV-BUYER-001 NAV-BUYER-003 NAV-BUYER-004 NAV-BUYER-005] preserves Buyer route invariants for $name",
    async ({ actions }) => {
      window.history.replaceState({}, "", "/");
      render(<App />);

      const assertInvariant = async () => {
        await waitFor(() => {
          const params = new URLSearchParams(window.location.search);
          const productVisible = screen.queryByRole("dialog", { name: /Product / }) !== null;
          const trackingVisible = screen.queryByRole("dialog", { name: /Tracking / }) !== null;
          const buyerVisible = screen.queryByTestId("buyer-view") !== null;
          const catalogVisible = screen.queryByTestId("catalog-view") !== null;
          const ordersVisible = screen.queryByRole("heading", { name: "My orders" }) !== null;

          expect(params.has("product")).toBe(productVisible);
          expect(params.has("buyerOrder")).toBe(trackingVisible);
          expect(params.get("view") === "buyer").toBe(buyerVisible);
          expect(!params.has("view")).toBe(catalogVisible);
          expect(params.get("buyerSection") === "orders").toBe(ordersVisible);
        });
      };

      await assertInvariant();
      for (const action of actions) {
        switch (action) {
          case "openOrders":
            fireEvent.click(screen.getByRole("button", { name: "Open orders" }));
            break;
          case "openCatalog":
            fireEvent.click(screen.getByRole("button", { name: "Open catalog" }));
            break;
          case "search":
            fireEvent.change(screen.getByRole("textbox", { name: "Search products" }), {
              target: { value: "tea" },
            });
            break;
          case "openProduct":
            fireEvent.click(screen.getByRole("button", { name: "Open product" }));
            break;
          case "closeProduct":
            fireEvent.click(screen.getByRole("button", { name: "Close product" }));
            break;
          case "openTracking":
            fireEvent.click(screen.getByRole("button", { name: "Open tracking" }));
            break;
          case "closeTracking":
            fireEvent.click(screen.getByRole("button", { name: "Close tracking" }));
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
