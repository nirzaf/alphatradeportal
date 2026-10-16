import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BrowserRouter, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import type { ReactNode } from "react";
import { CartProvider } from "@/contexts/CartContext";
import CatalogView from "@/components/catalog/CatalogView";
import { LanguageProvider, QueryProvider, type Product } from "@alphatrade/shared";
import { getCatalogPage } from "@alphatrade/shared/api";

vi.mock("@/analytics/catalogAnalytics", () => ({
  trackCatalogEvent: vi.fn(),
}));

vi.mock("@alphatrade/shared/api", async () => {
  const actual =
    await vi.importActual<typeof import("@alphatrade/shared/api")>("@alphatrade/shared/api");
  return { ...actual, getCatalogPage: vi.fn() };
});

const mockedGetCatalogPage = vi.mocked(getCatalogPage);

const products: Product[] = [
  {
    id: 1,
    sku: "TEA",
    name: "Ceylon Tea",
    category: "Beverages",
    pack: "case",
    priceUnit: "each",
    price: 100,
    stock: 2,
    images: [],
    min: 1,
  },
];

function catalogResponse(): Awaited<ReturnType<typeof getCatalogPage>> {
  return {
    products,
    items: products,
    nextCursor: null,
    limit: 24,
    totalCount: products.length,
    hasMore: false,
    facets: {
      totalCount: products.length,
      inStockCount: products.length,
      offerCount: 0,
      categoryCounts: { Beverages: 1, Rice: 0 },
      priceBuckets: [],
    },
  };
}

function Providers({ children }: { children: ReactNode }) {
  return (
    <LanguageProvider>
      <QueryProvider>
        <CartProvider products={products}>{children}</CartProvider>
      </QueryProvider>
    </LanguageProvider>
  );
}

function renderCatalog(search: string) {
  window.history.replaceState(null, "", `/${search}`);
  return render(
    <BrowserRouter>
      <CatalogView
        categories={["Beverages", "Rice"]}
        searchQuery={new URLSearchParams(search).get("q") ?? ""}
        setSearchQuery={vi.fn()}
        onProductClick={vi.fn()}
        onDeliveryPolicy={vi.fn()}
        onSupplierAssurance={vi.fn()}
        favoriteIds={[]}
        favoriteProducts={[]}
        favoriteProductsLoading={false}
        favoriteProductsError={false}
        onToggleFavorite={vi.fn()}
      />
    </BrowserRouter>,
    { wrapper: Providers },
  );
}

function QueryUpdateProbe() {
  const [searchParams, setSearchParams] = useSearchParams();
  const location = useLocation();
  return (
    <div>
      <button
        type="button"
        onClick={() =>
          setSearchParams(
            (current) => {
              const next = new URLSearchParams(current);
              next.set("view", "buyer");
              return next;
            },
            { replace: true },
          )
        }
      >
        Set buyer view
      </button>
      <button
        type="button"
        onClick={() =>
          setSearchParams(
            (current) => {
              const next = new URLSearchParams(current);
              next.set("q", "tea");
              return next;
            },
            { replace: true },
          )
        }
      >
        Set search
      </button>
      <output>{`${location.pathname}${location.search}:${searchParams.toString()}`}</output>
    </div>
  );
}

function CatalogHistoryProbe() {
  const navigate = useNavigate();

  return (
    <div>
      <button type="button" onClick={() => navigate({ search: "?category=Beverages&keep=1" })}>
        Push beverages state
      </button>
      <button type="button" onClick={() => navigate({ search: "?category=Rice&keep=1" })}>
        Push rice state
      </button>
    </div>
  );
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  window.history.replaceState(null, "", "/");
});

describe("Buyer navigation regressions", () => {
  beforeEach(() => {
    mockedGetCatalogPage.mockResolvedValue(catalogResponse());
  });

  it("[NAV-BUYER-006] uses every deep-linked catalog filter in the first request", async () => {
    renderCatalog("?q=tea&category=Rice&sort=Price%3A+high+to+low&stock=1&offers=1&keep=1");

    await waitFor(() => expect(mockedGetCatalogPage).toHaveBeenCalledTimes(1));
    expect(mockedGetCatalogPage).toHaveBeenCalledWith(
      {
        category: "Rice",
        search: "tea",
        sort: "-price",
        in_stock: true,
        on_offer: true,
        include_facets: true,
        limit: 24,
        cursor: undefined,
      },
      expect.any(AbortSignal),
    );
    expect(
      (screen.getByRole("searchbox", { name: /Search products/ }) as HTMLInputElement).value,
    ).toBe("tea");
    expect(window.location.search).toContain("keep=1");
  });

  it("[NAV-BUYER-007] rehydrates catalog controls and requests across real Back and Forward", async () => {
    window.history.replaceState(null, "", "/?category=Beverages&stock=1&keep=1");

    render(
      <BrowserRouter>
        <CatalogHistoryProbe />
        <CatalogView
          categories={["Beverages", "Rice"]}
          searchQuery=""
          setSearchQuery={vi.fn()}
          onProductClick={vi.fn()}
          onDeliveryPolicy={vi.fn()}
          onSupplierAssurance={vi.fn()}
          favoriteIds={[]}
          favoriteProducts={[]}
          favoriteProductsLoading={false}
          favoriteProductsError={false}
          onToggleFavorite={vi.fn()}
        />
      </BrowserRouter>,
      { wrapper: Providers },
    );

    await waitFor(() => expect(mockedGetCatalogPage).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole("button", { name: "Push rice state" }));
    await waitFor(() => {
      expect(new URLSearchParams(window.location.search).get("category")).toBe("Rice");
      expect(screen.getByRole("heading", { name: "Rice" })).toBeTruthy();
    });
    expect(window.location.search).toContain("keep=1");

    window.history.back();
    await waitFor(() => {
      expect(new URLSearchParams(window.location.search).get("category")).toBe("Beverages");
      expect(screen.getByRole("heading", { name: "Beverages" })).toBeTruthy();
    });

    window.history.forward();
    await waitFor(() => {
      expect(new URLSearchParams(window.location.search).get("category")).toBe("Rice");
      expect(screen.getByRole("heading", { name: "Rice" })).toBeTruthy();
    });
    expect(mockedGetCatalogPage.mock.calls.some(([query]) => query?.category === "Rice")).toBe(
      true,
    );
  });

  it("[NAV-BUYER-008] preserves parent and child query values through functional updates", async () => {
    window.history.replaceState(null, "", "/?keep=1");
    render(
      <BrowserRouter>
        <QueryUpdateProbe />
      </BrowserRouter>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Set buyer view" }));
    fireEvent.click(screen.getByRole("button", { name: "Set search" }));

    await waitFor(() => {
      const params = new URLSearchParams(window.location.search);
      expect(params.get("keep")).toBe("1");
      expect(params.get("view")).toBe("buyer");
      expect(params.get("q")).toBe("tea");
    });
  });
});
