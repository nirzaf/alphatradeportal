import { useState } from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BrowserRouter, useSearchParams } from "react-router-dom";
import {
  LanguageProvider,
  QueryProvider,
  useLanguage,
  type Language,
  type Product,
} from "@alphatrade/shared";
import CatalogView from "@/components/catalog/CatalogView";
import CartDrawer from "@/components/catalog/CartDrawer";
import { CartProvider, useCart } from "@/contexts/CartContext";
import { submitOrder } from "@/api/orders";
import { quotePrices } from "@/api/pricing";
import { quoteFromDetails } from "./fixtures/mockQuote";
import { getCatalogPage, getCatalogProduct, RequestError } from "@alphatrade/shared/api";

vi.mock("@/api/orders", () => ({ submitOrder: vi.fn() }));
vi.mock("@/api/pricing", () => ({ quotePrices: vi.fn() }));
vi.mock("../../../packages/shared/src/api/catalog", () => ({
  getCatalogPage: vi.fn(),
  getCatalogProduct: vi.fn(),
}));
vi.mock("@alphatrade/shared/api", async () => {
  const actual =
    await vi.importActual<typeof import("@alphatrade/shared/api")>("@alphatrade/shared/api");
  return {
    ...actual,
    getCatalogPage: vi.fn(),
  };
});

function getCatalogProductName(name: string) {
  return screen.getByRole("heading", { level: 3, name });
}

function findCatalogProductName(name: string) {
  return screen.findByRole("heading", { level: 3, name });
}

const mockedGetCatalogPage = vi.mocked(getCatalogPage);

beforeEach(() => {
  vi.mocked(quotePrices).mockImplementation(async (items) =>
    quoteFromDetails(items, async (id) => {
      const calls = vi.mocked(getCatalogProduct).mock.calls;
      let index = calls.length - 1;
      while (index >= 0 && calls[index][0] !== id) index -= 1;
      if (index < 0) throw new Error("Missing fetched detail");
      return await vi.mocked(getCatalogProduct).mock.results[index].value;
    }),
  );
  vi.mocked(getCatalogProduct).mockImplementation(async (id) => products.find((p) => p.id === id)!);
});
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
  window.history.replaceState(null, "", "/");
});

const products: Product[] = [
  {
    id: 1,
    sku: "TEA",
    name: "Ceylon Tea",
    category: "Beverages",
    pack: "case",
    priceUnit: "each",
    price: 100,
    oldPrice: 120,
    stock: 2,
    image: "/tea.png",
    images: ["/tea.png"],
    badge: "10% off",
    min: 1,
  },
  {
    id: 2,
    sku: "RICE",
    name: "Basmati Rice",
    category: "Rice",
    pack: "bag",
    priceUnit: "10pc",
    price: 200,
    stock: 1,
    image: "/rice.png",
    images: ["/rice.png"],
    min: 1,
  },
];

function Providers({ children }: { children: React.ReactNode }) {
  return (
    <LanguageProvider>
      <QueryProvider>
        <CartProvider products={products}>{children}</CartProvider>
      </QueryProvider>
    </LanguageProvider>
  );
}

describe("buyer catalog and cart", () => {
  const catalogResponse = (
    items: Product[],
    nextCursor: string | null = null,
  ): Awaited<ReturnType<typeof getCatalogPage>> => ({
    products: items,
    items,
    nextCursor,
    limit: 24,
    // A cursor means the complete result exceeds the 24-item page size.
    totalCount: nextCursor ? 25 : items.length,
    hasMore: nextCursor !== null,
    facets: {
      totalCount: nextCursor ? 25 : items.length,
      inStockCount: items.filter((product) =>
        product.stock != null ? product.stock > 0 : product.inStock !== false,
      ).length,
      offerCount: items.filter((product) => product.oldPrice != null).length,
      categoryCounts: Object.fromEntries(items.map((product) => [product.category, 1])),
      priceBuckets: [],
    },
  });

  const renderCatalog = (overrides: Partial<React.ComponentProps<typeof CatalogView>> = {}) => {
    Object.defineProperty(HTMLElement.prototype, "clientWidth", {
      configurable: true,
      get: () => 390,
    });
    function CatalogHarness() {
      const [favoriteIds, setFavoriteIds] = useState<number[]>([]);
      const [searchQuery, setSearchQuery] = useState(overrides.searchQuery ?? "");
      return (
        <CatalogView
          categories={["Beverages", "Rice"]}
          categoryHierarchy={overrides.categoryHierarchy}
          onProductClick={vi.fn()}
          onDeliveryPolicy={vi.fn()}
          onSupplierAssurance={vi.fn()}
          favoriteIds={overrides.favoriteIds ?? favoriteIds}
          favoriteProducts={
            overrides.favoriteProducts ??
            products.filter((product) => favoriteIds.includes(product.id))
          }
          favoriteProductsLoading={overrides.favoriteProductsLoading ?? false}
          favoriteProductsError={overrides.favoriteProductsError ?? false}
          onToggleFavorite={
            overrides.onToggleFavorite ??
            ((productId) =>
              setFavoriteIds((current) =>
                current.includes(productId)
                  ? current.filter((id) => id !== productId)
                  : [...current, productId],
              ))
          }
          {...overrides}
          searchQuery={searchQuery}
          setSearchQuery={overrides.setSearchQuery ?? setSearchQuery}
        />
      );
    }
    return render(<CatalogHarness />, { wrapper: Providers });
  };

  const getNextPageButton = () => screen.getAllByRole("button", { name: /^Next$/i })[0]!;
  const getPreviousPageButton = () => screen.getAllByRole("button", { name: /^Previous$/i })[0]!;

  it("uses the loaded page for offer previews and switches to compact browse when viewing offers", async () => {
    mockedGetCatalogPage.mockResolvedValue(catalogResponse(products));
    renderCatalog();
    const offers = await screen.findByRole("region", { name: "Special offers" });
    expect(within(offers).getByRole("button", { name: "View product: Ceylon Tea" })).toBeTruthy();
    expect(within(offers).queryByRole("button", { name: "Add to cart" })).toBeNull();
    expect(mockedGetCatalogPage).toHaveBeenCalledTimes(1);
    fireEvent.click(within(offers).getByRole("button", { name: "View offers" }));
    expect(new URLSearchParams(window.location.search).get("offers")).toBe("1");
    expect(screen.queryByRole("region", { name: "Special offers" })).toBeNull();
    expect(screen.queryByRole("region", { name: "Categories" })).toBeNull();
  });

  it("shows the exact product total in the heading without duplicating it on All products chips", async () => {
    mockedGetCatalogPage.mockResolvedValueOnce(catalogResponse(products));
    renderCatalog();

    expect(await screen.findByText("2 products available")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /All products\s+2/ })).toBeNull();
    expect(screen.getAllByRole("button", { name: "All products" }).length).toBeGreaterThan(0);
  });

  it("opens category filters and selects a root category from the discovery tiles", async () => {
    const categoryHierarchy = [
      { id: 10, name: "Rice", parentId: null, depth: 1, ancestorIds: [], path: ["Rice"] },
      {
        id: 11,
        name: "Basmati",
        parentId: 10,
        depth: 2,
        ancestorIds: [10],
        path: ["Rice", "Basmati"],
      },
    ];
    mockedGetCatalogPage.mockResolvedValue(catalogResponse(products));
    renderCatalog({ categoryHierarchy });

    const discovery = screen.getByRole("region", { name: "Categories" });
    expect(within(discovery).queryByRole("button", { name: "Basmati" })).toBeNull();
    fireEvent.click(within(discovery).getByRole("button", { name: "All categories" }));
    const filters = await screen.findByRole("dialog");
    expect(within(filters).getByRole("button", { name: "Expand or collapse Rice" })).toBeTruthy();
    fireEvent.keyDown(filters, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    fireEvent.click(within(discovery).getByRole("button", { name: "Rice" }));
    await waitFor(() =>
      expect(new URLSearchParams(window.location.search).get("category")).toBe("Rice"),
    );
    expect(screen.queryByRole("region", { name: "Categories" })).toBeNull();
  });

  it("keeps search and availability when removing a category and shows current mobile results", async () => {
    window.history.replaceState(null, "", "/?category=Rice&stock=1&q=tea&keep=ok");
    mockedGetCatalogPage.mockResolvedValue(catalogResponse(products));
    renderCatalog({ searchQuery: "tea" });
    fireEvent.click(await screen.findByRole("button", { name: "Remove filter: Rice" }));
    await waitFor(() =>
      expect(new URLSearchParams(window.location.search).has("category")).toBe(false),
    );
    const url = new URLSearchParams(window.location.search);
    expect([url.get("stock"), url.get("q"), url.get("keep")]).toEqual(["1", "tea", "ok"]);
    fireEvent.click(screen.getByRole("button", { name: "Open filters" }));
    const dialog = within(await screen.findByRole("dialog"));
    const stock = dialog.getByRole("checkbox", { name: /In stock/ });
    expect(
      stock.compareDocumentPosition(dialog.getByRole("navigation", { name: "Categories" })) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(stock).toHaveProperty("checked", true);
    fireEvent.click(dialog.getByRole("button", { name: "Clear filters" }));
    await waitFor(() => expect(window.location.search).toBe("?keep=ok"));
    fireEvent.click(await dialog.findByRole("button", { name: "Show products (2)" }));
    await waitFor(() => expect(document.activeElement?.id).toBe("catalog-results-heading"));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("keeps category navigation counts and ordering stable while a category result is pending", async () => {
    let resolveCategory!: (value: Awaited<ReturnType<typeof getCatalogPage>>) => void;
    let resolveStockFilter!: (value: Awaited<ReturnType<typeof getCatalogPage>>) => void;
    const allProducts = catalogResponse(products);
    allProducts.facets = {
      ...allProducts.facets!,
      categoryCounts: { Beverages: 8, Rice: 3 },
    };
    const riceProducts = catalogResponse([products[1]]);
    riceProducts.facets = {
      ...riceProducts.facets!,
      categoryCounts: { Beverages: 8, Rice: 3 },
    };
    const stockFilteredProducts = catalogResponse([products[1]]);
    stockFilteredProducts.facets = {
      ...stockFilteredProducts.facets!,
      categoryCounts: { Rice: 5, Beverages: 1 },
    };
    mockedGetCatalogPage
      .mockResolvedValueOnce(allProducts)
      .mockReturnValueOnce(
        new Promise((resolve) => {
          resolveCategory = resolve;
        }),
      )
      .mockReturnValueOnce(
        new Promise((resolve) => {
          resolveStockFilter = resolve;
        }),
      );

    renderCatalog();
    await findCatalogProductName("Ceylon Tea");

    const categoryNavigation = screen.getByRole("navigation", { name: "Categories" });
    const labels = () =>
      Array.from(categoryNavigation.querySelector(":scope > ul")?.children ?? []).map((item) =>
        item.querySelector("button.group [title]")?.getAttribute("title"),
      );
    const riceButton = within(categoryNavigation).getByRole("button", { name: /Rice/ });
    expect(labels()).toEqual(["Beverages", "Rice"]);
    expect(riceButton.getAttribute("aria-pressed")).toBe("false");

    fireEvent.click(riceButton);
    await waitFor(() => expect(mockedGetCatalogPage).toHaveBeenCalledTimes(2));

    expect(labels()).toEqual(["Beverages", "Rice"]);
    expect(categoryNavigation.textContent).toContain("8");
    expect(categoryNavigation.textContent).toContain("3");
    expect(
      within(categoryNavigation).getByRole("button", { name: /Rice/ }).getAttribute("aria-pressed"),
    ).toBe("true");
    expect(screen.queryByText("Ceylon Tea")).toBeNull();
    expect(document.querySelectorAll(".buyerProductSkeleton").length).toBeGreaterThan(0);

    resolveCategory(riceProducts);
    expect(await screen.findByText("Basmati Rice")).toBeTruthy();
    expect(labels()).toEqual(["Beverages", "Rice"]);
    expect(categoryNavigation.textContent).toContain("8");
    expect(categoryNavigation.textContent).toContain("3");

    fireEvent.click(screen.getAllByRole("checkbox")[0]!);
    await waitFor(() => expect(mockedGetCatalogPage).toHaveBeenCalledTimes(3));
    expect(labels()).toEqual(["Beverages", "Rice"]);
    for (const categoryName of ["Beverages", "Rice"]) {
      expect(
        within(categoryNavigation).getByRole("button", { name: new RegExp(categoryName) })
          .textContent,
      ).toContain("—");
    }

    resolveStockFilter(stockFilteredProducts);
    await waitFor(() => expect(labels()).toEqual(["Rice", "Beverages"]));
    expect(within(categoryNavigation).getByRole("button", { name: /Rice/ }).textContent).toContain(
      "5",
    );
  });

  it("does not turn unavailable first-load category counts into zero", () => {
    mockedGetCatalogPage.mockReturnValue(new Promise(() => {}));
    renderCatalog();

    const categoryNavigation = screen.getByRole("navigation", { name: "Categories" });
    expect(
      within(categoryNavigation).getByRole("button", { name: /Beverages/ }).textContent,
    ).toContain("—");
    expect(within(categoryNavigation).getByRole("button", { name: /Rice/ }).textContent).toContain(
      "—",
    );
  });

  it("retains same-scope navigation counts through a failed request and a retry without facets", async () => {
    const initial = catalogResponse(products);
    initial.facets = {
      ...initial.facets!,
      categoryCounts: { Beverages: 8, Rice: 3 },
    };
    const retryResult = catalogResponse([products[1]]);
    retryResult.facets = undefined;
    mockedGetCatalogPage
      .mockResolvedValueOnce(initial)
      .mockRejectedValueOnce(new Error("Network unavailable"))
      .mockResolvedValueOnce(retryResult);

    renderCatalog();
    await findCatalogProductName("Ceylon Tea");
    const categoryNavigation = screen.getByRole("navigation", { name: "Categories" });
    fireEvent.click(within(categoryNavigation).getByRole("button", { name: /Rice/ }));

    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(categoryNavigation.textContent).toContain("8");
    expect(categoryNavigation.textContent).toContain("3");
    expect(
      Array.from(categoryNavigation.querySelector(":scope > ul")?.children ?? []).map((item) =>
        item.querySelector("button.group [title]")?.getAttribute("title"),
      ),
    ).toEqual(["Beverages", "Rice"]);

    fireEvent.click(screen.getByRole("alert").querySelector("button")!);
    expect(await screen.findByText("Basmati Rice")).toBeTruthy();
    expect(categoryNavigation.textContent).toContain("8");
    expect(categoryNavigation.textContent).toContain("3");
  });

  it("shows eight product skeleton cards while the first catalog page loads", () => {
    mockedGetCatalogPage.mockReturnValue(new Promise(() => {}));
    renderCatalog();
    expect(document.querySelectorAll(".buyerProductSkeleton")).toHaveLength(8);
  });

  it("places product search in the catalog toolbar", () => {
    mockedGetCatalogPage.mockReturnValue(new Promise(() => {}));
    const setSearchQuery = vi.fn();
    renderCatalog({ searchQuery: "tea", setSearchQuery });

    const search = screen.getByRole("searchbox", { name: /Search products/ });
    fireEvent.change(search, { target: { value: "rice" } });
    fireEvent.click(screen.getByRole("button", { name: /Clear search/ }));
    fireEvent.submit(screen.getByRole("search"));

    expect(setSearchQuery).toHaveBeenNthCalledWith(1, "rice");
    expect(setSearchQuery).toHaveBeenNthCalledWith(2, "");
    expect(document.activeElement?.id).toBe("catalog-results-heading");
  });

  it("[NAV-BUYER-007] filters, sorts, favorites, and adds catalog products", async () => {
    const onProductClick = vi.fn();
    const onDeliveryPolicy = vi.fn();
    const onSupplierAssurance = vi.fn();
    const setSearchQuery = vi.fn();

    mockedGetCatalogPage.mockResolvedValue({
      products,
      items: products,
      nextCursor: null,
      limit: 24,
      totalCount: products.length,
      hasMore: false,
      facets: {
        totalCount: products.length,
        inStockCount: products.length,
        offerCount: 2,
        categoryCounts: { Beverages: 1, Rice: 1 },
        priceBuckets: [],
      },
    });

    render(
      <CatalogView
        categories={["Beverages", "Rice"]}
        searchQuery=""
        setSearchQuery={setSearchQuery}
        onProductClick={onProductClick}
        onDeliveryPolicy={onDeliveryPolicy}
        onSupplierAssurance={onSupplierAssurance}
        favoriteIds={[]}
        favoriteProducts={[]}
        favoriteProductsLoading={false}
        favoriteProductsError={false}
        onToggleFavorite={vi.fn()}
      />,
      { wrapper: Providers },
    );

    await waitFor(() => expect(mockedGetCatalogPage).toHaveBeenCalled());
    expect(mockedGetCatalogPage).toHaveBeenCalledTimes(1);
    expect(mockedGetCatalogPage).toHaveBeenCalledWith(
      expect.objectContaining({
        limit: 24,
        search: undefined,
        sort: "featured_rank",
      }),
      expect.any(AbortSignal),
    );
    await findCatalogProductName("Ceylon Tea");
    fireEvent.click(screen.getByRole("button", { name: "Supplier assurance" }));
    fireEvent.change(screen.getByLabelText("Sort by"), { target: { value: "Price: high to low" } });
    fireEvent.click((await screen.findAllByRole("button", { name: /Beverages 1/ }))[0]);
    fireEvent.click(screen.getByRole("button", { name: /View delivery policy/i }));
    expect(screen.getAllByRole("button", { name: /Beverages/ }).length).toBeGreaterThan(0);

    expect(onSupplierAssurance).toHaveBeenCalledOnce();
    expect(onDeliveryPolicy).toHaveBeenCalledOnce();
    expect(setSearchQuery).toHaveBeenCalledWith("");

    await waitFor(() =>
      expect(mockedGetCatalogPage).toHaveBeenLastCalledWith(
        expect.objectContaining({
          sort: "-price",
        }),
        expect.any(AbortSignal),
      ),
    );
    expect(window.location.search).toContain("category=Beverages");
    expect(window.location.search).toContain("sort=Price%3A+high+to+low");
  });

  it("does not reload the catalog when opening a product drawer", async () => {
    mockedGetCatalogPage.mockResolvedValue(catalogResponse(products));

    function ProductQueryHarness() {
      const [, setSearchParams] = useSearchParams();
      return (
        <CatalogView
          categories={["Beverages", "Rice"]}
          searchQuery=""
          setSearchQuery={vi.fn()}
          onProductClick={(product) => setSearchParams({ product: String(product.id) })}
          onDeliveryPolicy={vi.fn()}
          onSupplierAssurance={vi.fn()}
          favoriteIds={[]}
          favoriteProducts={[]}
          favoriteProductsLoading={false}
          favoriteProductsError={false}
          onToggleFavorite={vi.fn()}
        />
      );
    }

    render(
      <BrowserRouter>
        <ProductQueryHarness />
      </BrowserRouter>,
      { wrapper: Providers },
    );

    await findCatalogProductName("Ceylon Tea");
    await waitFor(() => expect(mockedGetCatalogPage).toHaveBeenCalled());
    await new Promise((resolve) => window.setTimeout(resolve, 0));
    const initialCallCount = mockedGetCatalogPage.mock.calls.length;
    fireEvent.click(
      within(document.querySelector<HTMLElement>(".productGrid") ?? document.body).getByRole(
        "button",
        { name: /View details: Ceylon Tea/i },
      ),
    );

    await waitFor(() => expect(window.location.search).toContain("product=1"));
    expect(mockedGetCatalogPage).toHaveBeenCalledTimes(initialCallCount);
  });

  it("ignores an obsolete response when the search changes", async () => {
    let resolveFirst!: (value: Awaited<ReturnType<typeof getCatalogPage>>) => void;
    const firstRequest = new Promise<Awaited<ReturnType<typeof getCatalogPage>>>((resolve) => {
      resolveFirst = resolve;
    });
    const newerProduct = { ...products[0], id: 3, name: "Fresh Tea" };
    mockedGetCatalogPage
      .mockReturnValueOnce(firstRequest)
      .mockResolvedValueOnce(catalogResponse([newerProduct]));

    const view = renderCatalog({ searchQuery: "" });
    await waitFor(() => expect(mockedGetCatalogPage).toHaveBeenCalledTimes(1));
    const firstSignal = mockedGetCatalogPage.mock.calls[0]?.[1];

    view.rerender(
      <CatalogView
        categories={["Beverages", "Rice"]}
        searchQuery="fresh"
        setSearchQuery={vi.fn()}
        onProductClick={vi.fn()}
        onDeliveryPolicy={vi.fn()}
        onSupplierAssurance={vi.fn()}
        favoriteIds={[]}
        favoriteProducts={[]}
        favoriteProductsLoading={false}
        favoriteProductsError={false}
        onToggleFavorite={vi.fn()}
      />,
    );

    await waitFor(() => expect(mockedGetCatalogPage).toHaveBeenCalledTimes(2), { timeout: 1200 });
    expect(firstSignal?.aborted).toBe(true);
    resolveFirst(catalogResponse([products[1]]));

    expect(await screen.findByText("Fresh Tea")).toBeTruthy();
    expect(screen.queryByText("Basmati Rice")).toBeNull();
  });

  it("emits search requests with debouncing on search change", async () => {
    mockedGetCatalogPage.mockResolvedValue(catalogResponse([products[0]]));
    const view = renderCatalog({ searchQuery: "" });
    await waitFor(() => expect(mockedGetCatalogPage).toHaveBeenCalledTimes(1));

    view.rerender(
      <CatalogView
        categories={["Beverages", "Rice"]}
        searchQuery="te"
        setSearchQuery={vi.fn()}
        onProductClick={vi.fn()}
        onDeliveryPolicy={vi.fn()}
        onSupplierAssurance={vi.fn()}
        favoriteIds={[]}
        favoriteProducts={[]}
        favoriteProductsLoading={false}
        favoriteProductsError={false}
        onToggleFavorite={vi.fn()}
      />,
    );

    await waitFor(() => expect(mockedGetCatalogPage).toHaveBeenCalledTimes(2));
    expect(mockedGetCatalogPage).toHaveBeenLastCalledWith(
      expect.objectContaining({ search: "te" }),
      expect.any(AbortSignal),
    );
  });

  it("prevents duplicate next requests and restores cached previous pages", async () => {
    let resolveMore!: (value: Awaited<ReturnType<typeof getCatalogPage>>) => void;
    mockedGetCatalogPage
      .mockResolvedValueOnce(catalogResponse([products[0]], "next-page"))
      .mockReturnValueOnce(
        new Promise((resolve) => {
          resolveMore = resolve;
        }),
      );

    renderCatalog();
    const loadMore = (await screen.findAllByRole("button", { name: /^Next$/i }))[0]!;
    fireEvent.click(loadMore);
    fireEvent.click(loadMore);
    expect(mockedGetCatalogPage).toHaveBeenCalledTimes(2);

    resolveMore(catalogResponse([products[1]]));
    expect(await screen.findByText("Basmati Rice")).toBeTruthy();
    expect(screen.queryByText("Ceylon Tea")).toBeNull();
    expect(document.activeElement).toBe(
      screen.getByRole("heading", { name: "All products", level: 1 }),
    );
    fireEvent.click(getPreviousPageButton());
    expect(await findCatalogProductName("Ceylon Tea")).toBeTruthy();
    expect(screen.queryByText("Basmati Rice")).toBeNull();
    expect(document.activeElement).toBe(
      screen.getByRole("heading", { name: "All products", level: 2 }),
    );
    expect(mockedGetCatalogPage).toHaveBeenCalledTimes(2);
  });

  it("normalizes malformed page state without dropping unrelated query parameters", async () => {
    window.history.replaceState(null, "", "/?catalogPage=Infinity&source=campaign");
    mockedGetCatalogPage.mockResolvedValue(catalogResponse([products[0]]));

    renderCatalog();
    await findCatalogProductName("Ceylon Tea");

    await waitFor(() => {
      const params = new URLSearchParams(window.location.search);
      expect(params.has("catalogPage")).toBe(false);
      expect(params.get("source")).toBe("campaign");
    });
    expect(mockedGetCatalogPage).toHaveBeenCalledTimes(1);
  });

  it("clamps an impossible restored page using the first-page total", async () => {
    window.history.replaceState(null, "", "/?catalogPage=999&source=campaign");
    mockedGetCatalogPage
      .mockResolvedValueOnce({ ...catalogResponse([products[0]], "page-two"), totalCount: 25 })
      .mockResolvedValueOnce({ ...catalogResponse([products[1]]), totalCount: 25 });

    renderCatalog();
    await screen.findByText("Basmati Rice");

    await waitFor(() => {
      const params = new URLSearchParams(window.location.search);
      expect(params.get("catalogPage")).toBe("2");
      expect(params.get("source")).toBe("campaign");
    });
    expect(mockedGetCatalogPage).toHaveBeenCalledTimes(2);
  });

  it("keeps the current page after a failed next request and allows retry", async () => {
    mockedGetCatalogPage
      .mockResolvedValueOnce(catalogResponse([products[0]], "next-page"))
      .mockRejectedValueOnce(new Error("Network unavailable"))
      .mockResolvedValueOnce(catalogResponse([products[1]]));
    renderCatalog();
    await findCatalogProductName("Ceylon Tea");
    fireEvent.click(getNextPageButton());
    await screen.findByText(/Unable to load/i);
    expect(getCatalogProductName("Ceylon Tea")).toBeTruthy();
    expect(new URLSearchParams(window.location.search).get("catalogPage")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Basmati Rice")).toBeTruthy();
  });

  it("resets the URL page when sorting changes", async () => {
    mockedGetCatalogPage
      .mockResolvedValueOnce(catalogResponse([products[0]], "next-page"))
      .mockResolvedValueOnce(catalogResponse([products[1]]))
      .mockResolvedValue(catalogResponse(products));
    renderCatalog();
    await findCatalogProductName("Ceylon Tea");
    fireEvent.click(getNextPageButton());
    await screen.findByText("Basmati Rice");
    expect(new URLSearchParams(window.location.search).get("catalogPage")).toBe("2");
    fireEvent.change(screen.getByRole("combobox", { name: "Sort by" }), {
      target: { value: "Price: low to high" },
    });
    await waitFor(() =>
      expect(new URLSearchParams(window.location.search).get("catalogPage")).toBeNull(),
    );
    expect(mockedGetCatalogPage).toHaveBeenLastCalledWith(
      expect.objectContaining({ sort: "price", cursor: undefined }),
      expect.any(AbortSignal),
    );
  });

  it("limits favourites to 24 products and restores the first page", async () => {
    const favorites = Array.from({ length: 25 }, (_, index) => ({
      ...products[0],
      id: index + 10,
      name: `Favourite ${index + 1}`,
    }));
    window.history.replaceState(null, "", "/?category=Favourites");
    renderCatalog({
      favoriteIds: favorites.map((product) => product.id),
      favoriteProducts: favorites,
    });
    expect(document.querySelectorAll(".productCard")).toHaveLength(24);
    fireEvent.click(getNextPageButton());
    await screen.findByText("Favourite 25");
    expect(document.querySelectorAll(".productCard")).toHaveLength(1);
    expect((getNextPageButton() as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(getPreviousPageButton());
    await screen.findByText("Favourite 1");
    expect(document.querySelectorAll(".productCard")).toHaveLength(24);
  });

  it("expands ancestors for a nested deep link and separates expansion from selection", async () => {
    const nodes = [
      {
        id: 10,
        name: "Electronics",
        parentId: null,
        depth: 1,
        ancestorIds: [],
        path: ["Electronics"],
      },
      {
        id: 11,
        name: "Phones",
        parentId: 10,
        depth: 2,
        ancestorIds: [10],
        path: ["Electronics", "Phones"],
      },
      {
        id: 12,
        name: "Smartphones",
        parentId: 11,
        depth: 3,
        ancestorIds: [10, 11],
        path: ["Electronics", "Phones", "Smartphones"],
      },
    ];
    window.history.replaceState(null, "", "/?category=Smartphones");
    mockedGetCatalogPage.mockResolvedValue(catalogResponse(products));
    renderCatalog({ categoryHierarchy: nodes });
    const rootToggle = await screen.findByRole("button", {
      name: "Expand or collapse Electronics",
    });
    await waitFor(() => expect(rootToggle.getAttribute("aria-expanded")).toBe("true"));
    expect(screen.getByRole("button", { name: /^Smartphones/ })).toBeTruthy();
    fireEvent.click(rootToggle);
    expect(screen.queryByRole("button", { name: /^Smartphones/ })).toBeNull();
    expect(new URLSearchParams(window.location.search).get("category")).toBe("Smartphones");
    fireEvent.click(rootToggle);
    expect(await screen.findByRole("button", { name: /^Smartphones/ })).toBeTruthy();
  });

  it("renders the catalog grid and supports favorite toggling and add-to-cart", async () => {
    mockedGetCatalogPage.mockResolvedValue(catalogResponse(products));
    renderCatalog();

    await findCatalogProductName("Ceylon Tea");
    const grid = document.querySelector<HTMLElement>(".productGrid");
    expect(grid).toBeTruthy();
    expect(grid?.className).toContain("auto-rows-fr");
    const productCards = Array.from(document.querySelectorAll<HTMLElement>(".productCard"));
    expect(productCards).toHaveLength(2);
    expect(productCards.every((card) => card.classList.contains("h-full"))).toBe(true);
    expect(productCards.every((card) => card.parentElement?.classList.contains("h-full"))).toBe(
      true,
    );

    const favorite = screen.getByRole("button", { name: /Favorite: Ceylon Tea/i });
    fireEvent.click(favorite);
    expect(favorite.getAttribute("aria-pressed")).toBe("true");

    // Switch to Favourites tab
    fireEvent.click(screen.getAllByRole("button", { name: /Favourites/i })[0]);
    expect(await findCatalogProductName("Ceylon Tea")).toBeTruthy();
    expect(screen.queryByText("Basmati Rice")).toBeNull();

    fireEvent.click(screen.getAllByRole("button", { name: /^Add to cart$/i })[0]);
    expect(screen.getByRole("button", { name: /Decrease Ceylon Tea/i })).toBeTruthy();
  });

  it("[NAV-BUYER-010] renders a saved product by ID without scanning or paginating the normal catalog", async () => {
    const savedProduct = { ...products[0], id: 75, name: "Saved product 75" };
    const onProductClick = vi.fn();
    window.history.replaceState(null, "", "/?category=Favourites");

    renderCatalog({
      favoriteIds: [75],
      favoriteProducts: [savedProduct],
      onProductClick,
    });

    expect(mockedGetCatalogPage).not.toHaveBeenCalled();
    expect(await screen.findByText("Saved product 75")).toBeTruthy();
    expect(screen.queryByText("No favorites yet")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /View details: Saved product 75/i }));
    expect(onProductClick).toHaveBeenCalledWith(savedProduct);
  });

  it("renders an empty favourites state and returns to the catalog", () => {
    window.history.replaceState(null, "", "/?category=Favourites");
    renderCatalog();

    expect(screen.getByText("No favourite items yet")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Browse catalog" }));
    expect(window.location.search).not.toContain("category=Favourites");
  });

  it("reports a saved-product lookup error", () => {
    window.history.replaceState(null, "", "/?category=Favourites");
    renderCatalog({ favoriteIds: [75], favoriteProductsError: true });

    expect(screen.getByText(/Unable to load catalog products/)).toBeTruthy();
  });

  it("keeps retry available when only some favourite lookups fail", () => {
    const refetch = vi.fn().mockResolvedValue([]);
    window.history.replaceState(null, "", "/?category=Favourites");
    renderCatalog({
      favoriteIds: [1, 75],
      favoriteProducts: [products[0]],
      favoriteProductsError: true,
      favoriteProductsRefetch: refetch,
    });
    expect(getCatalogProductName("Ceylon Tea")).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toMatch(/Unable to load catalog products/);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(refetch).toHaveBeenCalledOnce();
    expect(mockedGetCatalogPage).not.toHaveBeenCalled();
  });

  it("retries the saved-product lookup rather than fetching a normal catalog page", () => {
    const refetch = vi.fn().mockResolvedValue([]);
    window.history.replaceState(null, "", "/?category=Favourites");
    renderCatalog({
      favoriteIds: [75],
      favoriteProductsError: true,
      favoriteProductsRefetch: refetch,
    });
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(refetch).toHaveBeenCalledOnce();
    expect(mockedGetCatalogPage).not.toHaveBeenCalled();
  });

  it("combines saved-product search, availability and offer filters", async () => {
    const favouriteProducts = [
      products[0],
      { ...products[0], id: 3, name: "Tea unavailable", stock: 0 },
      { ...products[0], id: 4, name: "Tea regular price", oldPrice: undefined },
      products[1],
    ];
    window.history.replaceState(null, "", "/?category=Favourites&stock=1&offers=1&q=tea");
    renderCatalog({
      favoriteIds: favouriteProducts.map(({ id }) => id),
      favoriteProducts: favouriteProducts,
      searchQuery: "tea",
    });
    expect(await findCatalogProductName("Ceylon Tea")).toBeTruthy();
    expect(screen.queryByText("Tea unavailable")).toBeNull();
    expect(screen.queryByText("Tea regular price")).toBeNull();
    expect(screen.queryByText("Basmati Rice")).toBeNull();
    expect(document.querySelectorAll(".productCard")).toHaveLength(1);
    expect(screen.getByText("1 products available")).toBeTruthy();
    expect(mockedGetCatalogPage).not.toHaveBeenCalled();
  });

  it("sorts favourites both ways while retaining saved order for equal prices", () => {
    const favouriteProducts = [
      products[1],
      products[0],
      { ...products[0], id: 3, name: "Other Tea" },
    ];
    window.history.replaceState(null, "", "/?category=Favourites");
    renderCatalog({ favoriteIds: [2, 1, 3], favoriteProducts: favouriteProducts });
    const cardNames = () =>
      Array.from(document.querySelectorAll(".productCard h3"), (node) => node.textContent);
    expect(cardNames()).toEqual(["Basmati Rice", "Ceylon Tea", "Other Tea"]);
    fireEvent.change(screen.getByRole("combobox", { name: "Sort by" }), {
      target: { value: "Price: low to high" },
    });
    expect(cardNames()).toEqual(["Ceylon Tea", "Other Tea", "Basmati Rice"]);
    fireEvent.change(screen.getByRole("combobox", { name: "Sort by" }), {
      target: { value: "Price: high to low" },
    });
    expect(cardNames()).toEqual(["Basmati Rice", "Ceylon Tea", "Other Tea"]);
    expect(favouriteProducts.map(({ id }) => id)).toEqual([2, 1, 3]);
  });

  it("distinguishes filtered-out favourites from having no saved products", () => {
    window.history.replaceState(null, "", "/?category=Favourites&q=unmatched&keep=1");
    renderCatalog({ favoriteIds: [1], favoriteProducts: [products[0]], searchQuery: "unmatched" });
    expect(screen.getByText("No saved products match these filters")).toBeTruthy();
    expect(screen.queryByText("No favourite items yet")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    const remainingParams = new URLSearchParams(window.location.search);
    expect(remainingParams.has("q")).toBe(false);
    expect(remainingParams.get("keep")).toBe("1");
  });

  it("provides a native overview breadcrumb while retaining catalog filters", () => {
    window.history.replaceState(null, "", "/?category=Favourites&keep=1");
    renderCatalog();
    const breadcrumb = screen.getByRole("navigation", { name: "Breadcrumbs" });
    const overview = within(breadcrumb).getByRole("link", { name: "Overview" });
    expect(overview.getAttribute("href")).toBe("/?category=Favourites&keep=1&view=buyer");
    expect(
      within(breadcrumb)
        .getByText(/trade catalog/i)
        .closest("li")
        ?.getAttribute("aria-current"),
    ).toBe("page");
    fireEvent.click(overview);
    expect(new URLSearchParams(window.location.search).get("view")).toBe("buyer");
  });

  it.each(["en", "ta", "si"] as const)(
    "keeps invalid cart quantity drafts editable and associates %s feedback with the field",
    (language) => {
      function CartHarness() {
        const cart = useCart();
        const { t } = useLanguage();
        return (
          <>
            <button onClick={() => cart.add(1)}>Seed cart</button>
            <output aria-label="Committed quantity">{cart.items[1]}</output>
            <span hidden data-testid="invalid-copy">
              {t("cartQuantityInvalid")}
            </span>
            <CartDrawer products={products} onClose={vi.fn()} showToast={vi.fn()} />
          </>
        );
      }

      render(
        <LanguageProvider fixedLanguage={language}>
          <QueryProvider>
            <CartProvider products={products}>
              <CartHarness />
            </CartProvider>
          </QueryProvider>
        </LanguageProvider>,
      );
      fireEvent.click(screen.getByRole("button", { name: "Seed cart" }));
      const input = screen.getByRole<HTMLInputElement>("spinbutton");
      for (const draft of ["", "-2", "1.5", "letters", "9007199254740992"]) {
        fireEvent.change(input, { target: { value: draft } });
        fireEvent.blur(input);
        const feedback = screen.getByRole("alert");
        expect(feedback.textContent).toBe(screen.getByTestId("invalid-copy").textContent);
        expect(input.getAttribute("aria-invalid")).toBe("true");
        expect(input.getAttribute("aria-describedby")).toBe(feedback.id);
        expect(input.value).toBe(draft === "letters" ? "" : draft);
        expect(screen.getByLabelText("Committed quantity").textContent).toBe("1");
      }
      fireEvent.change(input, { target: { value: "2" } });
      input.focus();
      fireEvent.keyDown(input, { key: "Enter" });
      expect(screen.queryByRole("alert")).toBeNull();
      expect(screen.getByLabelText("Committed quantity").textContent).toBe("2");
      expect(quotePrices).not.toHaveBeenCalled();
      expect(submitOrder).not.toHaveBeenCalled();
    },
  );

  it("explains the existing minimum, increment and cap while retaining zero removal", () => {
    const product: Product = { ...products[0], min: 3, increment: 2, maxQuantity: 10, stock: 20 };
    function CartHarness() {
      const cart = useCart();
      return (
        <>
          <button onClick={() => cart.add(1)}>Seed cart</button>
          <CartDrawer products={[product]} onClose={vi.fn()} showToast={vi.fn()} />
        </>
      );
    }

    render(
      <LanguageProvider fixedLanguage="en">
        <QueryProvider>
          <CartProvider products={[product]}>
            <CartHarness />
          </CartProvider>
        </QueryProvider>
      </LanguageProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Seed cart" }));
    const input = screen.getByRole<HTMLInputElement>("spinbutton");
    for (const [draft, value, message] of [
      ["1", "3", "Quantity adjusted to 3. The minimum is 3, with steps of 2 above it."],
      ["4", "5", "Quantity adjusted to 5. The minimum is 3, with steps of 2 above it."],
      ["9999", "9", "Quantity adjusted to 9, the largest valid amount for this order."],
    ]) {
      fireEvent.change(input, { target: { value: draft } });
      fireEvent.blur(input);
      const feedback = screen.getByText(message);
      expect(feedback.getAttribute("role")).toBe("status");
      expect(input.getAttribute("aria-describedby")).toBe(feedback.id);
      expect(input.value).toBe(value);
    }
    fireEvent.change(input, { target: { value: "-1" } });
    fireEvent.blur(input);
    expect(input.getAttribute("aria-invalid")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "Decrease Ceylon Tea" }));
    expect(input.value).toBe("7");
    expect(input.hasAttribute("aria-describedby")).toBe(false);
    fireEvent.change(input, { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Increase Ceylon Tea" }));
    expect(input.value).toBe("9");

    fireEvent.change(input, { target: { value: "4" } });
    fireEvent.change(input, { target: { value: "7" } });
    fireEvent.blur(input);
    expect(input.value).toBe("7");
    expect(input.hasAttribute("aria-describedby")).toBe(false);
    fireEvent.change(input, { target: { value: "0" } });
    fireEvent.blur(input);
    expect(screen.queryByRole("spinbutton")).toBeNull();
    expect(screen.getByText("Your cart is empty")).toBeTruthy();
    expect(quotePrices).not.toHaveBeenCalled();
    expect(submitOrder).not.toHaveBeenCalled();
  });

  it("submits and clears a populated cart", async () => {
    vi.mocked(submitOrder).mockResolvedValue({
      ok: true,
      order_number: "AT-TEST",
      total: "100.00",
      items: 1,
      priceWarnings: [],
    });
    const showToast = vi.fn();

    function CartHarness() {
      const cart = useCart();
      const [open, setOpen] = useState(true);
      return (
        <>
          <button onClick={() => cart.add(1)}>Seed cart</button>
          <button onClick={() => cart.decrease(1)}>Decrease cart</button>
          {open && (
            <CartDrawer products={products} onClose={() => setOpen(false)} showToast={showToast} />
          )}
        </>
      );
    }

    render(<CartHarness />, { wrapper: Providers });
    expect(screen.getByText("Your cart is empty")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Seed cart" }));
    fireEvent.click(screen.getByRole("button", { name: /Submit order/i }));
    expect(submitOrder).not.toHaveBeenCalled();
    await waitFor(() =>
      expect(
        (screen.getByRole("button", { name: /Confirm and submit order/i }) as HTMLButtonElement)
          .disabled,
      ).toBe(false),
    );
    fireEvent.click(screen.getByRole("button", { name: /Confirm and submit order/i }));

    await waitFor(() =>
      expect(submitOrder).toHaveBeenCalledWith(
        {
          items: [
            {
              product_id: 1,
              quantity: 1,
              expected_unit_price: "100.00",
              expected_price_source: "base",
              expected_price_rule_id: null,
              expected_price_rule_version: null,
              expected_pricing_revision: 1,
              expected_inventory_unit_version: 1,
              expected_price_unit: "each",
              expected_pieces_per_unit: 1,
            },
          ],
        },
        expect.stringMatching(/^buyer-order-/),
      ),
    );
    expect(showToast).toHaveBeenCalledWith(expect.stringContaining("AT-TEST"));
  });

  it.each([
    ["12pc", "12 pcs"],
    ["40pc", "40 pcs"],
    ["60pc", "60 pcs"],
  ] as const)("preserves %s cart quantity and checkout price basis", async (priceUnit, label) => {
    const unitProduct: Product = {
      ...products[0],
      id: 77,
      priceUnit,
    };
    const showToast = vi.fn();
    vi.mocked(getCatalogProduct).mockResolvedValue(unitProduct);
    vi.mocked(submitOrder).mockResolvedValue({
      ok: true,
      order_number: "AT-PRICE-UNIT",
      total: "200.00",
      items: 1,
      priceWarnings: [],
    });

    function CartHarness() {
      const cart = useCart();
      return (
        <>
          <button onClick={() => cart.setProductQty(unitProduct.id, 2)}>
            Seed two sellable units
          </button>
          <CartDrawer products={[unitProduct]} onClose={vi.fn()} showToast={showToast} />
        </>
      );
    }

    function PriceUnitProviders({ children }: { children: React.ReactNode }) {
      return (
        <LanguageProvider fixedLanguage="en">
          <QueryProvider>
            <CartProvider products={[unitProduct]}>{children}</CartProvider>
          </QueryProvider>
        </LanguageProvider>
      );
    }

    render(<CartHarness />, { wrapper: PriceUnitProviders });
    fireEvent.click(screen.getByRole("button", { name: "Seed two sellable units" }));

    const productLine = screen.getByRole("heading", { name: "Ceylon Tea" }).parentElement
      ?.parentElement;
    expect(productLine?.textContent).toContain("case");
    expect(productLine?.textContent).toContain(`/ ${label}`);
    expect(productLine?.textContent).toContain(`2 × ${label}`);
    expect(productLine?.textContent).toMatch(/200/);

    fireEvent.click(screen.getByRole("button", { name: /Submit order/i }));
    await waitFor(() =>
      expect(
        (screen.getByRole("button", { name: /Confirm and submit order/i }) as HTMLButtonElement)
          .disabled,
      ).toBe(false),
    );
    fireEvent.click(screen.getByRole("button", { name: /Confirm and submit order/i }));

    await waitFor(() =>
      expect(submitOrder).toHaveBeenCalledWith(
        {
          items: [
            {
              product_id: unitProduct.id,
              quantity: 2,
              expected_unit_price: "100.00",
              expected_price_source: "base",
              expected_price_rule_id: null,
              expected_price_rule_version: null,
              expected_pricing_revision: 1,
              expected_inventory_unit_version: 1,
              expected_price_unit: priceUnit,
              expected_pieces_per_unit: Number.parseInt(priceUnit, 10),
            },
          ],
        },
        expect.stringMatching(/^buyer-order-/),
      ),
    );
  });

  it.each([
    {
      language: "ta" as const,
      localized: {
        ta: { name: "சிலோன் தேநீர்", pack: "பெட்டி" },
      },
      expectedName: "சிலோன் தேநீர்",
      expectedPack: "பெட்டி",
    },
    {
      language: "si" as const,
      localized: {
        si: { name: "සිලෝන් තේ" },
        ta: { pack: "பெட்டி" },
      },
      expectedName: "සිලෝන් තේ",
      expectedPack: "case",
    },
  ])(
    "uses localized cart fields and falls back per field ($language)",
    async ({ language, localized, expectedName, expectedPack }) => {
      const localizedProduct: Product = { ...products[0], localized };
      const showToast = vi.fn();
      vi.mocked(submitOrder).mockResolvedValue({
        ok: true,
        order_number: "AT-LOCALIZED",
        total: "100.00",
        items: 1,
        priceWarnings: [],
      });

      function CartHarness() {
        const cart = useCart();
        return (
          <>
            <button onClick={() => cart.add(localizedProduct.id)}>Seed localized cart</button>
            <CartDrawer products={[localizedProduct]} onClose={vi.fn()} showToast={showToast} />
          </>
        );
      }

      function LocalizedProviders({ children }: { children: React.ReactNode }) {
        return (
          <LanguageProvider fixedLanguage={language as Language}>
            <QueryProvider>
              <CartProvider products={[localizedProduct]}>{children}</CartProvider>
            </QueryProvider>
          </LanguageProvider>
        );
      }

      render(<CartHarness />, { wrapper: LocalizedProviders });
      fireEvent.click(screen.getByRole("button", { name: "Seed localized cart" }));

      expect(screen.getByRole("img", { name: expectedName })).toBeTruthy();
      expect(screen.getByText(expectedName)).toBeTruthy();
      expect(screen.getByText(expectedPack)).toBeTruthy();
      const localizedControls = screen.getAllByRole("button", { name: new RegExp(expectedName) });
      expect(localizedControls).toHaveLength(3);
      fireEvent.click(localizedControls[0]);
      const copy =
        language === "ta"
          ? {
              removeConfirmation: `உங்கள் கார்ட்டிலிருந்து ${expectedName} ஐ அகற்றவா?`,
              cancel: "ரத்து செய்",
              submitOrder: "ஆர்டரை சமர்ப்பிக்கவும்",
              confirmSubmitOrder: "உறுதிசெய்து ஆர்டரை சமர்ப்பிக்கவும்",
            }
          : {
              removeConfirmation: `${expectedName} ඔබේ කාට් එකෙන් ඉවත් කරන්නද?`,
              cancel: "අවලංගු කරන්න",
              submitOrder: "ඇණවුම ඉදිරිපත් කරන්න",
              confirmSubmitOrder: "තහවුරු කර ඇණවුම ඉදිරිපත් කරන්න",
            };
      expect(screen.getByText(copy.removeConfirmation)).toBeTruthy();
      fireEvent.click(screen.getByRole("button", { name: copy.cancel }));

      fireEvent.click(screen.getByRole("button", { name: copy.submitOrder }));
      await waitFor(() =>
        expect(
          (screen.getByRole("button", { name: copy.confirmSubmitOrder }) as HTMLButtonElement)
            .disabled,
        ).toBe(false),
      );
      fireEvent.click(screen.getByRole("button", { name: copy.confirmSubmitOrder }));
      await waitFor(() =>
        expect(submitOrder).toHaveBeenCalledWith(
          {
            items: [
              {
                product_id: localizedProduct.id,
                quantity: 1,
                expected_unit_price: localizedProduct.price.toFixed(2),
                expected_price_source: "base",
                expected_price_rule_id: null,
                expected_price_rule_version: null,
                expected_pricing_revision: 1,
                expected_inventory_unit_version: 1,
                expected_price_unit: localizedProduct.priceUnit,
                expected_pieces_per_unit: 1,
              },
            ],
          },
          expect.stringMatching(/^buyer-order-/),
        ),
      );
    },
  );

  it("matches reordered quote lines to their products in review and submission", async () => {
    vi.mocked(quotePrices).mockImplementationOnce(async (items) => {
      const quote = await quoteFromDetails(items, async (id) => products.find((p) => p.id === id)!);
      return { ...quote, items: [...quote.items].reverse() };
    });
    vi.mocked(submitOrder).mockResolvedValue({
      ok: true,
      order_number: "AT-REORDERED-QUOTE",
      total: "300.00",
      items: 2,
      priceWarnings: [],
    });

    function MultiProductCart() {
      const cart = useCart();
      return (
        <>
          <button onClick={() => cart.add(1)}>Add tea</button>
          <button onClick={() => cart.add(2)}>Add rice</button>
          <CartDrawer products={products} onClose={vi.fn()} showToast={vi.fn()} />
        </>
      );
    }

    render(<MultiProductCart />, { wrapper: Providers });
    fireEvent.click(screen.getByRole("button", { name: "Add tea" }));
    fireEvent.click(screen.getByRole("button", { name: "Add rice" }));
    fireEvent.click(screen.getByRole("button", { name: /Submit order/i }));
    const review = within(screen.getByRole("dialog", { name: "Review your order" }));
    const tea = await review.findByText("Ceylon Tea");
    const rice = review.getByText("Basmati Rice");
    expect(tea.closest("li")?.lastElementChild?.textContent).toMatch(/100/);
    expect(rice.closest("li")?.lastElementChild?.textContent).toMatch(/200/);

    fireEvent.click(review.getByRole("button", { name: /Confirm and submit order/i }));
    await waitFor(() =>
      expect(submitOrder).toHaveBeenCalledWith(
        {
          items: [
            expect.objectContaining({ product_id: 1, expected_unit_price: "100.00" }),
            expect.objectContaining({ product_id: 2, expected_unit_price: "200.00" }),
          ],
        },
        expect.stringMatching(/^buyer-order-/),
      ),
    );
  });

  it("associates safe checkout errors with submitted fields and ignores unknown line indices", async () => {
    vi.mocked(submitOrder).mockRejectedValueOnce(
      new RequestError("private pricing detail", 422, "VALIDATION_ERROR", {
        errors: [
          { field: "notes", code: "string_too_long" },
          { field: "items.0.quantity", code: "greater_than_equal" },
          { field: "items.99.quantity", code: "greater_than_equal" },
          { field: "items.0.expected_price_rule_id", message: "private pricing detail" },
        ],
      }),
    );

    function CheckoutHarness() {
      const cart = useCart();
      return (
        <>
          <button onClick={() => cart.add(1)}>Seed cart</button>
          <CartDrawer products={products} onClose={vi.fn()} showToast={vi.fn()} />
        </>
      );
    }

    render(<CheckoutHarness />, { wrapper: Providers });
    fireEvent.click(screen.getByRole("button", { name: "Seed cart" }));
    fireEvent.click(screen.getByRole("button", { name: /Submit order/i }));
    const review = within(screen.getByRole("dialog", { name: "Review your order" }));
    const notes = review.getByRole("textbox", { name: /notes/i });
    fireEvent.change(notes, { target: { value: "Keep this draft" } });
    const confirm = await review.findByRole("button", { name: /Confirm and submit order/i });
    await waitFor(() => expect((confirm as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(confirm);
    await waitFor(() => expect(notes.getAttribute("aria-invalid")).toBe("true"));
    expect(document.getElementById(notes.getAttribute("aria-describedby")!)?.textContent).toMatch(
      /1,?000/,
    );
    expect((notes as HTMLTextAreaElement).value).toBe("Keep this draft");
    expect(review.getAllByText(/enter a whole quantity/i)).toHaveLength(1);
    expect(review.queryByText(/private pricing detail/i)).toBeNull();
    fireEvent.change(notes, { target: { value: "Edited draft" } });
    expect(notes.hasAttribute("aria-invalid")).toBe(false);
  });

  it("uses one idempotency key for duplicate clicks and a network-ambiguous retry", async () => {
    let rejectSubmission: ((error: Error) => void) | undefined;
    vi.mocked(submitOrder).mockImplementation(
      (_items, _key) =>
        new Promise((_resolve, reject) => {
          rejectSubmission = reject;
        }),
    );
    const showToast = vi.fn();

    function RetryHarness() {
      const cart = useCart();
      return (
        <>
          <button onClick={() => cart.add(1)}>Seed cart</button>
          <CartDrawer products={products} onClose={vi.fn()} showToast={showToast} />
        </>
      );
    }

    render(<RetryHarness />, { wrapper: Providers });
    fireEvent.click(screen.getByRole("button", { name: "Seed cart" }));
    fireEvent.click(screen.getByRole("button", { name: /Submit order/i }));
    await waitFor(() =>
      expect(
        (screen.getByRole("button", { name: /Confirm and submit order/i }) as HTMLButtonElement)
          .disabled,
      ).toBe(false),
    );
    const confirmButton = screen.getByRole("button", { name: /Confirm and submit order/i });
    fireEvent.click(confirmButton);
    fireEvent.click(confirmButton);
    await waitFor(() => expect(submitOrder).toHaveBeenCalledTimes(1));
    const firstKey = vi.mocked(submitOrder).mock.calls[0]?.[1];
    expect(firstKey).toMatch(/^buyer-order-/);

    rejectSubmission?.(new Error("network timeout"));
    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toMatch(/Order status unknown/i),
    );
    expect(showToast).not.toHaveBeenCalled();
    await waitFor(() =>
      expect(
        (screen.getByRole("button", { name: /Retry same order/i }) as HTMLButtonElement).disabled,
      ).toBe(false),
    );
    fireEvent.click(screen.getByRole("button", { name: /Retry same order/i }));
    await waitFor(() => expect(submitOrder).toHaveBeenCalledTimes(2));
    expect(vi.mocked(submitOrder).mock.calls[1]?.[1]).toBe(firstKey);
  });

  it("locks the cart and every review close path until checkout settles", async () => {
    let rejectSubmission: ((error: Error) => void) | undefined;
    let resolveSubmission:
      | ((value: {
          ok: true;
          order_number: string;
          total: string;
          items: number;
          priceWarnings: never[];
        }) => void)
      | undefined;
    vi.mocked(submitOrder).mockImplementation(
      () =>
        new Promise((resolve, reject) => {
          resolveSubmission = resolve;
          rejectSubmission = reject;
        }),
    );
    const onClose = vi.fn();
    const showToast = vi.fn();

    function PendingHarness() {
      const cart = useCart();
      const [open, setOpen] = useState(true);
      return (
        <>
          <button type="button" onClick={() => cart.add(1)}>
            Seed tea
          </button>
          <button type="button" onClick={() => cart.add(2)}>
            Seed rice
          </button>
          {open && (
            <CartDrawer
              products={products}
              onClose={() => {
                onClose();
                setOpen(false);
              }}
              showToast={showToast}
            />
          )}
        </>
      );
    }

    render(<PendingHarness />, { wrapper: Providers });
    fireEvent.click(screen.getByRole("button", { name: "Seed tea" }));
    fireEvent.click(screen.getByRole("button", { name: "Seed rice" }));
    fireEvent.click(screen.getByRole("button", { name: /Submit order/i }));
    await waitFor(() =>
      expect(
        (screen.getByRole("button", { name: /Confirm and submit order/i }) as HTMLButtonElement)
          .disabled,
      ).toBe(false),
    );
    fireEvent.click(screen.getByRole("button", { name: /Confirm and submit order/i }));
    await waitFor(() => expect(submitOrder).toHaveBeenCalledOnce());

    expect(screen.getByRole("status").textContent).toContain("Submitting");
    expect(screen.getByRole("dialog", { name: "Review your order" })).toBeTruthy();
    for (const button of screen.getAllByRole("button", {
      name: /Remove from cart|Increase|Decrease/,
    })) {
      expect((button as HTMLButtonElement).disabled).toBe(true);
    }
    const reviewCloseButtons = within(
      screen.getByRole("dialog", { name: "Review your order" }),
    ).getAllByRole("button", { name: "Close" });
    expect((reviewCloseButtons.at(-1) as HTMLButtonElement).disabled).toBe(true);

    const dialogs = screen.getAllByRole("dialog");
    const reviewDialog = dialogs[dialogs.length - 1]!;
    const closeButtons = screen.getAllByRole("button", { name: "Close" });
    fireEvent.click(closeButtons[closeButtons.length - 1]!);
    fireEvent.keyDown(reviewDialog, { key: "Escape" });
    fireEvent.mouseDown(reviewDialog.previousElementSibling!);
    expect(screen.getByRole("dialog", { name: "Review your order" })).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByText("2 products · 2 selling units total")).toBeTruthy();

    rejectSubmission?.(new Error("network timeout"));
    await screen.findByRole("alert");
    expect(screen.getByRole("dialog", { name: "Review your order" })).toBeTruthy();
    expect(screen.getByText("2 products · 2 selling units total")).toBeTruthy();
    const firstKey = vi.mocked(submitOrder).mock.calls[0]?.[1];

    await waitFor(() =>
      expect(
        (screen.getByRole("button", { name: /Retry same order/i }) as HTMLButtonElement).disabled,
      ).toBe(false),
    );
    fireEvent.click(screen.getByRole("button", { name: /Retry same order/i }));
    await waitFor(() => expect(submitOrder).toHaveBeenCalledTimes(2));
    expect(vi.mocked(submitOrder).mock.calls[1]?.[1]).toBe(firstKey);
    resolveSubmission?.({
      ok: true,
      order_number: "AT-PENDING",
      total: "300.00",
      items: 2,
      priceWarnings: [],
    });
    expect(onClose).not.toHaveBeenCalled();
    expect(await screen.findByText("Order #AT-PENDING submitted successfully!")).toBeTruthy();
    expect(showToast).toHaveBeenCalledWith(expect.stringContaining("AT-PENDING"));
    expect(screen.queryByText("2 products · 2 selling units total")).toBeNull();
  });

  it.each([0, 408, 429, 503])(
    "retains the original reference and exact retry after checkout status %i",
    async (status) => {
      vi.mocked(submitOrder)
        .mockRejectedValueOnce(
          new RequestError("timeout", status, null, null, "original-checkout-ref"),
        )
        .mockRejectedValueOnce(
          new RequestError("timeout again", 503, null, null, "later-checkout-ref"),
        )
        .mockResolvedValueOnce({
          ok: true,
          order_number: "AT-REMOUNT",
          total: "100.00",
          items: 1,
          priceWarnings: [],
        });
      const showToast = vi.fn();

      function RemountHarness() {
        const cart = useCart();
        const [open, setOpen] = useState(true);
        return (
          <>
            <button type="button" onClick={() => cart.add(1)}>
              Seed tea
            </button>
            <button type="button" onClick={() => cart.add(2)}>
              Try cart mutation
            </button>
            <button type="button" onClick={() => setOpen(true)}>
              Open cart
            </button>
            <output data-testid="rice-quantity">{cart.getProductQty(2)}</output>
            {open && (
              <CartDrawer
                products={products}
                user={{
                  street_address: "1 Main Street",
                  city: "Kandy",
                  district: "Kandy",
                  province: "Central",
                }}
                onClose={() => setOpen(false)}
                showToast={showToast}
              />
            )}
          </>
        );
      }

      render(<RemountHarness />, { wrapper: Providers });
      fireEvent.click(screen.getByRole("button", { name: "Seed tea" }));
      fireEvent.click(screen.getByRole("button", { name: /Submit order/i }));
      await waitFor(() =>
        expect(
          (screen.getByRole("button", { name: /Confirm and submit order/i }) as HTMLButtonElement)
            .disabled,
        ).toBe(false),
      );
      fireEvent.change(screen.getByLabelText("Delivery address"), {
        target: { value: "Deliver to the rear entrance" },
      });
      fireEvent.change(screen.getByRole("textbox", { name: /Order notes/i }), {
        target: { value: "Leave with the receiver" },
      });
      fireEvent.click(screen.getByRole("button", { name: /Confirm and submit order/i }));
      await screen.findByRole("alert");
      const [firstPayload, firstKey] = vi.mocked(submitOrder).mock.calls[0]!;
      expect(firstKey).toMatch(/^buyer-order-/);

      const reviewDialog = screen.getByRole("dialog", { name: "Review your order" });
      const closeReview = within(reviewDialog)
        .getAllByRole<HTMLButtonElement>("button", { name: "Close" })
        .at(-1)!;
      await waitFor(() => expect(closeReview.disabled).toBe(false));
      fireEvent.click(closeReview);
      await waitFor(() =>
        expect(screen.queryByRole("dialog", { name: "Review your order" })).toBeNull(),
      );
      const cartDialog = screen.getByRole("dialog", { name: /Shopping cart/i });
      fireEvent.click(within(cartDialog).getByRole("button", { name: "Close" }));
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      fireEvent.click(screen.getByRole("button", { name: "Try cart mutation" }));
      expect(screen.getByTestId("rice-quantity").textContent).toBe("0");

      fireEvent.click(screen.getByRole("button", { name: "Open cart" }));
      const reopenedReview = await screen.findByRole("dialog", { name: "Review your order" });
      expect(within(reopenedReview).getByRole("alert").textContent).toContain(
        "original-checkout-ref",
      );
      expect(
        (
          within(reopenedReview).getByRole("textbox", {
            name: /Order notes/i,
          }) as HTMLTextAreaElement
        ).value,
      ).toBe("Leave with the receiver");
      fireEvent.click(within(reopenedReview).getByRole("button", { name: "Retry same order" }));

      await waitFor(() => expect(submitOrder).toHaveBeenCalledTimes(2));
      expect(vi.mocked(submitOrder).mock.calls[1]?.[0]).toEqual(firstPayload);
      expect(vi.mocked(submitOrder).mock.calls[1]?.[1]).toBe(firstKey);
      await waitFor(() =>
        expect(
          (
            within(reopenedReview).getByRole("button", {
              name: "Retry same order",
            }) as HTMLButtonElement
          ).disabled,
        ).toBe(false),
      );
      expect(within(reopenedReview).getByRole("alert").textContent).toContain(
        "original-checkout-ref",
      );
      expect(within(reopenedReview).queryByText(/later-checkout-ref/)).toBeNull();
      fireEvent.click(within(reopenedReview).getByRole("button", { name: "Retry same order" }));
      await waitFor(() => expect(submitOrder).toHaveBeenCalledTimes(3));
      expect(vi.mocked(submitOrder).mock.calls[2]).toEqual([firstPayload, firstKey]);
      expect(await screen.findByText("Order #AT-REMOUNT submitted successfully!")).toBeTruthy();
      expect(screen.getByText("Awaiting review")).toBeTruthy();
      expect(showToast).toHaveBeenCalledWith(expect.stringContaining("AT-REMOUNT"));
    },
  );

  it("reports order submission failures and keeps the cart", async () => {
    vi.mocked(submitOrder).mockRejectedValueOnce(new Error("timeout"));
    const showToast = vi.fn();

    function FailureHarness() {
      const cart = useCart();
      return (
        <>
          <button onClick={() => cart.add(1)}>Seed cart</button>
          <CartDrawer products={products} onClose={vi.fn()} showToast={showToast} />
        </>
      );
    }

    render(<FailureHarness />, { wrapper: Providers });
    fireEvent.click(screen.getByRole("button", { name: "Seed cart" }));
    fireEvent.click(screen.getByRole("button", { name: /Submit order/i }));
    await waitFor(() =>
      expect(
        (screen.getByRole("button", { name: /Confirm and submit order/i }) as HTMLButtonElement)
          .disabled,
      ).toBe(false),
    );
    fireEvent.click(screen.getByRole("button", { name: /Confirm and submit order/i }));
    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toMatch(/Order status unknown/i),
    );
    expect(showToast).not.toHaveBeenCalled();
    expect(within(screen.getAllByRole("dialog").at(-1)!).getByText("Ceylon Tea")).toBeTruthy();
  });

  it("relocalizes a checkout outcome error without retrying the submission", async () => {
    vi.mocked(submitOrder).mockRejectedValueOnce(
      new RequestError("private detail", 503, "UNKNOWN_FAILURE", null, "checkout-ref-123"),
    );
    function FailureHarness() {
      const cart = useCart();
      const { setLanguage } = useLanguage();
      return (
        <>
          <button onClick={() => setLanguage("ta")}>Switch to Tamil</button>
          <button onClick={() => setLanguage("en")}>Switch to English</button>
          <button onClick={() => cart.add(1)}>Seed cart</button>
          <CartDrawer products={products} onClose={vi.fn()} showToast={vi.fn()} />
        </>
      );
    }

    render(<FailureHarness />, { wrapper: Providers });
    fireEvent.click(screen.getByRole("button", { name: "Seed cart" }));
    fireEvent.click(screen.getByRole("button", { name: /Submit order/i }));
    await waitFor(() =>
      expect(
        (screen.getByRole("button", { name: /Confirm and submit order/i }) as HTMLButtonElement)
          .disabled,
      ).toBe(false),
    );
    fireEvent.click(screen.getByRole("button", { name: /Confirm and submit order/i }));
    const alert = await screen.findByRole("alert");
    const englishMessage = alert.textContent;
    fireEvent.click(screen.getByRole("button", { name: "Switch to Tamil" }));

    await waitFor(() => expect(alert.textContent).not.toBe(englishMessage));
    expect(alert.textContent).toContain("checkout-ref-123");
    expect(submitOrder).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Switch to English" }));
    await waitFor(() => expect(alert.textContent).toBe(englishMessage));
  });

  it.each([
    { code: "UNKNOWN_FAILURE", status: 409, expected: /Try again.*Reference: checkout-ref-123/i },
    {
      code: "UNRECOGNIZED_FAILURE",
      status: 503,
      expected: /Order status is not confirmed.*Reference: checkout-ref-123/i,
    },
  ])(
    "shows recoverable checkout error $code inside the review dialog",
    async ({ code, status, expected }) => {
      vi.mocked(submitOrder).mockRejectedValueOnce(
        new RequestError("internal server detail", status, code, null, "checkout-ref-123"),
      );
      const onClose = vi.fn();
      const showToast = vi.fn();
      function FailureHarness() {
        const cart = useCart();
        return (
          <>
            <button onClick={() => cart.add(1)}>Seed cart</button>
            <CartDrawer products={products} onClose={onClose} showToast={showToast} />
          </>
        );
      }
      render(<FailureHarness />, { wrapper: Providers });
      fireEvent.click(screen.getByRole("button", { name: "Seed cart" }));
      fireEvent.click(screen.getByRole("button", { name: /Submit order/i }));
      await waitFor(() =>
        expect(
          (screen.getByRole("button", { name: /Confirm and submit order/i }) as HTMLButtonElement)
            .disabled,
        ).toBe(false),
      );
      fireEvent.click(screen.getByRole("button", { name: /Confirm and submit order/i }));
      const alert = await screen.findByRole("alert");
      expect(alert.textContent).toMatch(expected);
      expect(alert.closest('[role="dialog"]')).toBe(screen.getAllByRole("dialog").at(-1));
      expect(alert.textContent).not.toContain("internal server detail");
      expect(within(screen.getAllByRole("dialog").at(-1)!).getByText("Ceylon Tea")).toBeTruthy();
      expect(onClose).not.toHaveBeenCalled();
      expect(showToast).not.toHaveBeenCalled();
      expect(
        (
          screen.getByRole("button", {
            name: status >= 500 ? /Retry same order/i : /Confirm and submit order/i,
          }) as HTMLButtonElement
        ).disabled,
      ).toBe(false);
    },
  );

  it("guides a known stock rejection to the identified cart line without losing checkout details", async () => {
    vi.mocked(submitOrder).mockRejectedValueOnce(
      new RequestError(
        "stock unavailable",
        409,
        "INSUFFICIENT_STOCK",
        { product_id: 1, available_stock: null, requested_quantity: 1 },
        "checkout-ref-123",
      ),
    );
    function StockFailureHarness() {
      const cart = useCart();
      return (
        <>
          <button onClick={() => cart.add(1)}>Seed tea</button>
          <CartDrawer products={products} onClose={vi.fn()} showToast={vi.fn()} />
        </>
      );
    }

    render(<StockFailureHarness />, { wrapper: Providers });
    fireEvent.click(screen.getByRole("button", { name: "Seed tea" }));
    fireEvent.click(screen.getByRole("button", { name: /Submit order/i }));
    await waitFor(() =>
      expect(
        (screen.getByRole("button", { name: /Confirm and submit order/i }) as HTMLButtonElement)
          .disabled,
      ).toBe(false),
    );
    fireEvent.change(screen.getByLabelText("Delivery address"), {
      target: { value: "Keep this delivery address" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Confirm and submit order/i }));

    const guidance = await screen.findByRole("alert");
    expect(guidance.textContent).toContain("Not enough stock for your order");
    expect(guidance.textContent).toContain("Ceylon Tea");
    expect(guidance.textContent).toContain("checkout-ref-123");
    expect(guidance.textContent).not.toContain("stock unavailable");
    expect(guidance.textContent).not.toContain("available_stock");
    expect((screen.getByLabelText("Delivery address") as HTMLTextAreaElement).value).toBe(
      "Keep this delivery address",
    );
    expect(submitOrder).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: "Review cart quantities" }));
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Review your order" })).toBeNull(),
    );
    const quantity = screen.getByRole("spinbutton", { name: "Qty for Ceylon Tea" });
    await waitFor(() => expect(document.activeElement).toBe(quantity));
    expect((quantity as HTMLInputElement).value).toBe("1");
    expect(submitOrder).toHaveBeenCalledTimes(1);
  });

  it("does not expose an unmatched stock detail or submit again when availability is refreshed", async () => {
    vi.mocked(submitOrder).mockRejectedValueOnce(
      new RequestError(
        "stock unavailable",
        409,
        "INSUFFICIENT_STOCK",
        { product_id: 999, available_stock: 0, requested_quantity: 4 },
        "checkout-ref-abc",
      ),
    );
    function StockFailureHarness() {
      const cart = useCart();
      return (
        <>
          <button onClick={() => cart.add(1)}>Seed tea</button>
          <CartDrawer products={products} onClose={vi.fn()} showToast={vi.fn()} />
        </>
      );
    }

    render(<StockFailureHarness />, { wrapper: Providers });
    fireEvent.click(screen.getByRole("button", { name: "Seed tea" }));
    fireEvent.click(screen.getByRole("button", { name: /Submit order/i }));
    await waitFor(() =>
      expect(
        (screen.getByRole("button", { name: /Confirm and submit order/i }) as HTMLButtonElement)
          .disabled,
      ).toBe(false),
    );
    fireEvent.click(screen.getByRole("button", { name: /Confirm and submit order/i }));

    const guidance = await screen.findByRole("alert");
    expect(guidance.textContent).toContain("stock check did not identify a specific item");
    expect(guidance.textContent).not.toContain("product_id");
    expect(guidance.textContent).not.toContain("available_stock");
    fireEvent.click(within(guidance).getByRole("button", { name: "Refresh availability" }));
    await waitFor(() =>
      expect(
        (screen.getByRole("button", { name: /Confirm and submit order/i }) as HTMLButtonElement)
          .disabled,
      ).toBe(false),
    );
    expect(submitOrder).toHaveBeenCalledTimes(1);
    expect(screen.getByLabelText("Delivery address")).toBeTruthy();
  });

  it("supports cart review cancellation and removing a single item", async () => {
    const showToast = vi.fn();
    function CartHarness() {
      const cart = useCart();
      return (
        <>
          <button onClick={() => cart.add(1)}>Seed tea</button>
          <button onClick={() => cart.add(2)}>Seed rice</button>
          <CartDrawer products={products} onClose={vi.fn()} showToast={showToast} />
        </>
      );
    }

    render(<CartHarness />, { wrapper: Providers });
    fireEvent.click(screen.getByRole("button", { name: "Seed tea" }));
    fireEvent.click(screen.getByRole("button", { name: "Seed rice" }));
    expect(screen.getByText("2 products · 2 selling units total")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Remove from cart Ceylon Tea/i }));
    expect(screen.getByText("Remove Ceylon Tea from your cart?")).toBeTruthy();
    expect(screen.getByText("Ceylon Tea")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Remove from cart" }));
    expect(screen.queryByText("Ceylon Tea")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Submit order/i }));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(submitOrder).not.toHaveBeenCalled();
  });

  it("handles missing response facets gracefully without throwing errors", async () => {
    mockedGetCatalogPage.mockResolvedValueOnce({
      products,
      items: products,
      nextCursor: null,
      limit: 24,
      totalCount: 2,
      hasMore: false,
      facets: undefined,
    });

    renderCatalog();
    await waitFor(() => expect(getCatalogProductName("Ceylon Tea")).toBeTruthy());
    expect(screen.queryByText(/Unable to load/i)).toBeNull();
  });

  it("reports catalog error and retries loading when retry button is clicked", async () => {
    mockedGetCatalogPage.mockRejectedValueOnce(new Error("Network Error"));

    renderCatalog();
    await waitFor(() => expect(screen.getByText(/Unable to load catalog products/i)).toBeTruthy());
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();

    mockedGetCatalogPage.mockResolvedValueOnce(catalogResponse(products));
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));

    await waitFor(() => expect(getCatalogProductName("Ceylon Tea")).toBeTruthy());
    expect(screen.queryByText(/Unable to load catalog products/i)).toBeNull();
  });
});

it("labels a quantity-priced card with the quantity used for its displayed price", async () => {
  const { ProductCard } = await import("@/components/catalog/ProductCard");
  render(
    <Providers>
      <ProductCard
        product={{ ...products[0], pricedForQuantity: 10, quantityPricingAvailable: true }}
        isFavorite={false}
        onToggleFavorite={() => undefined}
        onProductClick={() => undefined}
        onAddToCart={() => undefined}
      />
    </Providers>,
  );
  expect(screen.getByText("Quantity pricing available · price for 10 units")).toBeTruthy();
});
