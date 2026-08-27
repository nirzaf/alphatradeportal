import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BrowserRouter, useInRouterContext, useSearchParams } from "react-router-dom";
import type { BusinessContent, CatalogListResponse, Product } from "@alphatrade/shared";
import { FilterChip, EmptyState, Button, useLanguage, localizeCategory } from "@alphatrade/shared";
import { DEFAULT_BUSINESS_CONTENT, getCatalogPage } from "@alphatrade/shared/api";
import { useCart } from "@/contexts/CartContext";
import { ChevronRight, Heart, Search } from "lucide-react";
import { ProductCard } from "./ProductCard";
import { CatalogSidebar } from "./CatalogSidebar";
import { CatalogHero } from "./CatalogHero";
import { CatalogToolbar } from "./CatalogToolbar";
import { PromoBanner } from "./PromoBanner";
import { trackCatalogEvent } from "@/analytics/catalogAnalytics";

type Props = {
  categories: string[];
  onProductClick: (p: Product) => void;
  onDeliveryPolicy: () => void;
  onSupplierAssurance: () => void;
  searchQuery: string;
  setSearchQuery: (query: string) => void;
  onCatalogProductsLoaded?: (items: Product[]) => void;
  businessContent?: BusinessContent;
};

type CatalogFilters = {
  category: string;
  sort: "Featured" | "Price: low to high" | "Price: high to low";
  inStockOnly: boolean;
  specialOffersOnly: boolean;
};

type UrlFilterState = {
  category: string;
  sort: CatalogFilters["sort"];
  inStockOnly: boolean;
  specialOffersOnly: boolean;
  search: string;
};

const DEFAULT_CATEGORY = "All products";
const PAGE_SIZE = 24;
const LOW_STOCK_THRESHOLD = 10;

function toBackendSort(sort: CatalogFilters["sort"]): string {
  if (sort === "Price: low to high") return "price";
  if (sort === "Price: high to low") return "-price";
  return "featured_rank";
}

function normalizeProductRow(product: Product): Product {
  return {
    ...product,
    price: Number(product.price),
    oldPrice: product.oldPrice == null ? undefined : Number(product.oldPrice),
    stock: product.stock != null ? Number(product.stock) : null,
    inStock: product.inStock ?? (product.stock != null ? Number(product.stock) > 0 : true),
    min: Number(product.min || 1),
  };
}

function parseCatalogState(params = new URLSearchParams(window.location.search)): UrlFilterState {
  const sort = params.get("sort") ?? "Featured";
  const sortValue =
    sort === "Price: low to high" || sort === "Price: high to low" || sort === "Featured"
      ? sort
      : "Featured";

  return {
    category: params.get("category") ?? DEFAULT_CATEGORY,
    sort: sortValue,
    inStockOnly: params.get("stock") === "1",
    specialOffersOnly: params.get("offers") === "1",
    search: params.get("q") ?? "",
  };
}

function CatalogViewContent({
  categories,
  onProductClick,
  onDeliveryPolicy,
  onSupplierAssurance,
  searchQuery,
  setSearchQuery,
  onCatalogProductsLoaded,
  businessContent = DEFAULT_BUSINESS_CONTENT,
}: Props) {
  const { add, decrease, getProductQty, setProductQty } = useCart();
  const [searchParams, setSearchParams] = useSearchParams();
  const { t, language, formatNumber } = useLanguage();
  const [favorites, setFavorites] = useState<number[]>(() => {
    try {
      const stored = window.localStorage.getItem("atc.buyer.favorites");
      return stored ? JSON.parse(stored) : [];
    } catch {
      return [];
    }
  });
  const favoriteIds = useMemo(() => new Set(favorites), [favorites]);

  useEffect(() => {
    try {
      window.localStorage.setItem("atc.buyer.favorites", JSON.stringify(favorites));
    } catch {}
  }, [favorites]);

  const [mobileFilters, setMobileFilters] = useState(false);
  const [filtersCollapsed, setFiltersCollapsed] = useState(
    () => window.localStorage.getItem("atc.buyer.filtersCollapsed") === "1"
  );
  const [items, setItems] = useState<Product[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string>("");
  const [totalCount, setTotalCount] = useState(0);
  const [inStockCount, setInStockCount] = useState(0);
  const [offerCount, setOfferCount] = useState(0);
  const [categoryCounts, setCategoryCounts] = useState<Record<string, number>>({});
  const [searchDebounced, setSearchDebounced] = useState(searchQuery);
  const [filters, setFilters] = useState<CatalogFilters>({
    category: DEFAULT_CATEGORY,
    sort: "Featured",
    inStockOnly: false,
    specialOffersOnly: false,
  });

  const activeRequestRef = useRef<{ controller: AbortController; generation: number } | null>(null);
  const requestGenerationRef = useRef(0);
  const catalogViewTrackedRef = useRef(false);
  const lastSearchEventRef = useRef<string | null>(null);
  const lastSuccessfulCatalogKeyRef = useRef<string | null>(null);

  useEffect(() => {
    const trimmed = searchQuery.trim();
    const delay = trimmed ? 300 : 0;
    const timeout = window.setTimeout(() => setSearchDebounced(searchQuery), delay);
    return () => window.clearTimeout(timeout);
  }, [searchQuery]);

  useEffect(() => {
    const state = parseCatalogState(searchParams);
    setFilters((prev) => {
      if (
        prev.category === state.category &&
        prev.sort === state.sort &&
        prev.inStockOnly === state.inStockOnly &&
        prev.specialOffersOnly === state.specialOffersOnly
      ) {
        return prev;
      }
      return {
        category: state.category,
        sort: state.sort,
        inStockOnly: state.inStockOnly,
        specialOffersOnly: state.specialOffersOnly,
      };
    });
  }, [searchParams]);

  const updateQuery = useCallback((updates: Record<string, string | undefined>) => {
    setSearchParams((current) => {
      const params = new URLSearchParams(current);
      Object.entries(updates).forEach(([key, value]) => {
        if (!value) params.delete(key);
        else params.set(key, value);
      });
      return params.toString() === current.toString() ? current : params;
    }, { replace: true });
  }, [setSearchParams]);

  const setCategory = useCallback(
    (next: string) => {
      if (next !== filters.category) {
        trackCatalogEvent("category_selected", { category: next });
      }
      setSearchQuery("");
      setFilters((prev) => ({ ...prev, category: next }));
      updateQuery({ category: next === DEFAULT_CATEGORY ? undefined : next, q: undefined });
    },
    [filters.category, setSearchQuery, updateQuery]
  );

  const setSort = useCallback(
    (next: CatalogFilters["sort"]) => {
      if (next !== filters.sort) trackCatalogEvent("filter_changed", { category: filters.category, metadata: { sort: next } });
      setFilters((prev) => ({ ...prev, sort: next }));
      updateQuery({ sort: next === "Featured" ? undefined : next });
    },
    [filters.category, filters.sort, updateQuery]
  );

  const setInStockOnly = useCallback(
    (value: boolean) => {
      if (value !== filters.inStockOnly) trackCatalogEvent("filter_changed", { category: filters.category, metadata: { inStock: value } });
      setFilters((prev) => ({ ...prev, inStockOnly: value }));
      updateQuery({ stock: value ? "1" : undefined });
    },
    [filters.category, filters.inStockOnly, updateQuery]
  );

  const setSpecialOffersOnly = useCallback(
    (value: boolean) => {
      if (value !== filters.specialOffersOnly) trackCatalogEvent("filter_changed", { category: filters.category, metadata: { specialOffers: value } });
      setFilters((prev) => ({ ...prev, specialOffersOnly: value }));
      updateQuery({ offers: value ? "1" : undefined });
    },
    [filters.category, filters.specialOffersOnly, updateQuery]
  );

  const clearFilters = useCallback(() => {
    setSearchQuery("");
    const nextState: CatalogFilters = {
      category: DEFAULT_CATEGORY,
      sort: "Featured",
      inStockOnly: false,
      specialOffersOnly: false,
    };
    setFilters(nextState);
    updateQuery({
      q: undefined,
      category: undefined,
      sort: undefined,
      stock: undefined,
      offers: undefined,
    });
  }, [setSearchQuery, updateQuery]);

  const loadCatalog = useCallback(
    async (cursor: string | null, reset: boolean, force = false) => {
      if (!reset && activeRequestRef.current) return;
      const catalogKey = JSON.stringify({
        category: filters.category,
        sort: filters.sort,
        inStockOnly: filters.inStockOnly,
        specialOffersOnly: filters.specialOffersOnly,
        search: searchDebounced,
      });
      if (reset && !force && lastSuccessfulCatalogKeyRef.current === catalogKey) return;
      if (reset) activeRequestRef.current?.controller.abort();

      const generation = reset ? requestGenerationRef.current + 1 : requestGenerationRef.current;
      if (reset) requestGenerationRef.current = generation;
      const controller = new AbortController();
      activeRequestRef.current = { controller, generation };
      setLoading(true);
      setErrorMessage("");

      const isFavCategory = filters.category === "Favourites";

      try {
        const response: CatalogListResponse = await getCatalogPage(
          {
            cursor: cursor ?? undefined,
            limit: isFavCategory ? 50 : PAGE_SIZE,
            search: searchDebounced || undefined,
            category: isFavCategory || filters.category === DEFAULT_CATEGORY ? undefined : filters.category,
            on_offer: filters.specialOffersOnly || undefined,
            in_stock: filters.inStockOnly || undefined,
            sort: toBackendSort(filters.sort),
            include_facets: reset,
          },
          controller.signal
        );

        if (controller.signal.aborted || generation !== requestGenerationRef.current) return;

        const rawProducts = response?.products ?? response?.items ?? [];
        const normalized = Array.isArray(rawProducts) ? rawProducts.map(normalizeProductRow) : [];
        if (reset) lastSuccessfulCatalogKeyRef.current = catalogKey;
        setItems((previous) => {
          if (reset) return normalized;
          const merged = new Map(previous.map((product) => [product.id, product]));
          normalized.forEach((product) => merged.set(product.id, product));
          return [...merged.values()];
        });
        setNextCursor(response?.nextCursor ?? null);
        setHasMore(response?.hasMore ?? false);
        if (response?.totalCount != null) setTotalCount(response.totalCount);
        else if (reset) setTotalCount(normalized.length);
        if (response?.facets) {
          setInStockCount(response.facets.inStockCount ?? 0);
          setOfferCount(response.facets.offerCount ?? 0);
          setCategoryCounts(response.facets.categoryCounts ?? {});
        }
        onCatalogProductsLoaded?.(normalized);
        if (!catalogViewTrackedRef.current) {
          catalogViewTrackedRef.current = true;
          trackCatalogEvent("catalog_view", {
            category: filters.category,
            metadata: {
              activeFilterCount: Number(filters.category !== DEFAULT_CATEGORY) + Number(filters.inStockOnly) + Number(filters.specialOffersOnly),
            },
          });
        }
        if (reset && searchDebounced.trim()) {
          const searchKey = `${searchDebounced.trim()}::${response?.totalCount ?? normalized.length}`;
          if (lastSearchEventRef.current !== searchKey) {
            lastSearchEventRef.current = searchKey;
            trackCatalogEvent("catalog_search", {
              searchTerm: searchDebounced,
              resultCount: response?.totalCount ?? normalized.length,
              metadata: { zeroResult: (response?.totalCount ?? normalized.length) === 0 },
            });
          }
        }
      } catch (err) {
        if (controller.signal.aborted || generation !== requestGenerationRef.current) return;
        const msg = err instanceof Error && err.message ? err.message : "unableLoadCatalog";
        setErrorMessage(msg);
        if (reset) {
          setItems([]);
          setNextCursor(null);
          setHasMore(false);
        }
      } finally {
        if (activeRequestRef.current?.controller === controller) {
          activeRequestRef.current = null;
          setLoading(false);
        }
      }
    },
    [
      filters.category,
      filters.specialOffersOnly,
      filters.inStockOnly,
      filters.sort,
      onCatalogProductsLoaded,
      searchDebounced,
    ]
  );

  useEffect(() => {
    setNextCursor(null);
    setHasMore(false);
    setErrorMessage("");
    void loadCatalog(null, true);
    updateQuery({
      q: searchDebounced || undefined,
      category: filters.category === DEFAULT_CATEGORY ? undefined : filters.category,
      sort: filters.sort === "Featured" ? undefined : filters.sort,
      stock: filters.inStockOnly ? "1" : undefined,
      offers: filters.specialOffersOnly ? "1" : undefined,
    });
    return () => activeRequestRef.current?.controller.abort();
  }, [
    filters.category,
    filters.sort,
    filters.inStockOnly,
    filters.specialOffersOnly,
    searchDebounced,
    loadCatalog,
    updateQuery,
  ]);

  const displayedItems = useMemo(() => {
    if (filters.category === "Favourites") {
      return items.filter((product) => favoriteIds.has(product.id));
    }
    return items;
  }, [items, favoriteIds, filters.category]);

  const activeFilters = useMemo(() => {
    const chips: { key: string; label: string; remove: () => void }[] = [];
    if (filters.category === "Favourites") {
      chips.push({
        key: "cat",
        label: t("favourites"),
        remove: () => setCategory(DEFAULT_CATEGORY),
      });
    } else if (filters.category !== DEFAULT_CATEGORY) {
      chips.push({
        key: "cat",
        label: localizeCategory(filters.category, language),
        remove: () => setCategory(DEFAULT_CATEGORY),
      });
    }
    if (filters.inStockOnly) {
      chips.push({
        key: "stock",
        label: t("inStockFilter"),
        remove: () => setInStockOnly(false),
      });
    }
    if (filters.specialOffersOnly) {
      chips.push({
        key: "offers",
        label: t("specialOffersFilter"),
        remove: () => setSpecialOffersOnly(false),
      });
    }
    if (searchDebounced) {
      chips.push({
        key: "q",
        label: `"${searchDebounced}"`,
        remove: () => setSearchQuery(""),
      });
    }
    return chips;
  }, [
    filters,
    searchDebounced,
    language,
    t,
    setCategory,
    setInStockOnly,
    setSpecialOffersOnly,
    setSearchQuery,
  ]);

  const toggleFavorite = useCallback((productId: number) => {
    setFavorites((current) => {
      const added = !current.includes(productId);
      trackCatalogEvent("favourite_toggled", { productId, metadata: { state: added ? "added" : "removed" } });
      return added
        ? [...current, productId]
        : current.filter((value) => value !== productId);
    });
  }, []);

  const handleAddToCart = useCallback(
    (product: Product, quantityToAdd: number) => {
      add(product.id, quantityToAdd);
      trackCatalogEvent("add_to_cart", { productId: product.id, category: product.category, quantity: quantityToAdd });
    },
    [add]
  );

  const handleSetCartQty = useCallback(
    (product: Product, quantity: number) => {
      setProductQty(product.id, quantity);
    },
    [setProductQty],
  );

  const handleDecreaseCart = useCallback(
    (product: Product) => {
      decrease(product.id);
    },
    [decrease],
  );

  return (
    <div className="mx-auto w-full max-w-[1440px] px-4 sm:px-6 lg:px-8 pb-20">
      {/* Breadcrumbs */}
      <div className="flex items-center gap-1.5 text-xs text-slate-500 py-3 mb-1 font-medium select-none">
        <span>{t("overview")}</span>
        <ChevronRight size={13} aria-hidden="true" />
        <b className="text-slate-800 font-bold">{t("tradeCatalog")}</b>
      </div>

      {/* Hero Header */}
      <CatalogHero
        totalCount={totalCount}
        inStockCount={inStockCount}
        onSupplierAssurance={onSupplierAssurance}
      />

      {/* Promotional Hero Banner — only shown when admin has enabled it */}
      {Boolean(businessContent?.promo_banner_active) &&
        Boolean(businessContent?.promoBannerUrl || businessContent?.promo_banner_url) && (
          <PromoBanner
            imageUrl={(businessContent?.promoBannerUrl || businessContent?.promo_banner_url)!}
            linkUrl={businessContent?.promo_banner_link_url || undefined}
            campaignType={businessContent?.campaign_type}
          />
        )}

      {/* Main Two-Column Layout */}
      <section className="grid grid-cols-1 lg:grid-cols-[auto_minmax(0,1fr)] items-start gap-6 w-full">
        {/* Sidebar */}
        <CatalogSidebar
          categories={categories}
          categoryCounts={categoryCounts}
          selectedCategory={filters.category}
          totalCount={totalCount}
          favoritesCount={favorites.length}
          onSelectCategory={setCategory}
          inStockOnly={filters.inStockOnly}
          onToggleInStockOnly={setInStockOnly}
          inStockCount={inStockCount}
          specialOffersOnly={filters.specialOffersOnly}
          onToggleSpecialOffersOnly={setSpecialOffersOnly}
          offerCount={offerCount}
          onDeliveryPolicy={onDeliveryPolicy}
          mobileOpen={mobileFilters}
          onCloseMobile={() => setMobileFilters(false)}
          collapsed={filtersCollapsed}
          onToggleCollapsed={() => {
            setFiltersCollapsed((val) => {
              const next = !val;
              window.localStorage.setItem("atc.buyer.filtersCollapsed", next ? "1" : "0");
              return next;
            });
          }}
          businessContent={businessContent}
        />

        {/* Results Column */}
        <div className="flex flex-col min-w-0 w-full">
          {/* Toolbar */}
          <CatalogToolbar
            category={filters.category}
            totalCount={filters.category === "Favourites" ? displayedItems.length : totalCount}
            itemsCount={displayedItems.length}
            searchQuery={searchQuery}
            onSearchChange={setSearchQuery}
            sort={filters.sort}
            onSortChange={setSort}
            onOpenMobileFilters={() => setMobileFilters(true)}
            activeFilterCount={activeFilters.length}
            categories={categories}
            categoryCounts={categoryCounts}
            favouritesCount={favorites.length}
            onSelectCategory={setCategory}
            compactCategoryVisible={filtersCollapsed}
          />

          {/* Active Filter Chips */}
          {activeFilters.length > 0 && (
            <div
              className="flex flex-wrap items-center gap-2 mb-4"
              role="group"
              aria-label={t("activeFiltersLabel")}
            >
              {activeFilters.map((chip) => (
                <FilterChip key={chip.key} label={chip.label} onRemove={chip.remove} />
              ))}
              {activeFilters.length > 1 && (
                <button
                  type="button"
                  onClick={clearFilters}
                  className="text-xs font-bold text-slate-500 hover:text-slate-800 px-2 py-1 rounded-md transition-colors cursor-pointer"
                >
                  {t("clearAll")}
                </button>
              )}
            </div>
          )}

          {/* Skeletons on Initial Load */}
          {loading && items.length === 0 ? (
            <div
              className="productGrid grid auto-rows-fr grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4 gap-4 w-full"
              aria-busy="true"
              aria-label={t("loadingPortal")}
            >
              {Array.from({ length: 8 }).map((_, index) => (
                <div
                  key={index}
                  className="buyerProductSkeleton bg-surface rounded-2xl border border-border p-4 flex flex-col gap-3 min-h-[420px]"
                >
                  <div className="w-full h-48 bg-slate-100 rounded-xl animate-pulse" />
                  <div className="w-20 h-3 bg-slate-100 rounded-md animate-pulse" />
                  <div className="w-44 h-5 bg-slate-100 rounded-md animate-pulse" />
                  <div className="w-28 h-3 bg-slate-100 rounded-md animate-pulse" />
                  <div className="w-32 h-6 bg-slate-100 rounded-full animate-pulse mt-1" />
                  <div className="mt-auto pt-3 border-t border-slate-100 flex flex-col gap-2">
                    <div className="w-32 h-6 bg-slate-100 rounded-md animate-pulse" />
                    <div className="w-full h-11 bg-slate-100 rounded-xl animate-pulse" />
                  </div>
                </div>
              ))}
            </div>
          ) : null}

          {/* Error Message */}
          {errorMessage && !loading ? (
            <div
              role="alert"
              aria-live="assertive"
              className="p-4 rounded-xl bg-red-50 border border-red-200 text-red-700 text-sm font-medium my-4 flex items-center justify-between gap-4"
            >
              <span>{t(errorMessage === "unableLoad" ? "unableLoad" : "unableLoadCatalog")}</span>
              <button
                type="button"
                onClick={() => void loadCatalog(null, true, true)}
                className="min-h-11 px-3.5 py-2 text-xs font-bold text-red-700 bg-white border border-red-300 rounded-lg hover:bg-red-100 hover:border-red-400 transition-colors cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-600"
              >
                {t("retry")}
              </button>
            </div>
          ) : null}

          {/* Product Grid */}
          {!loading && displayedItems.length > 0 ? (
            <div className="productGrid grid auto-rows-fr grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4 gap-4 w-full">
              {displayedItems.map((product) => (
                <div key={product.id} className="h-full [content-visibility:auto] [contain-intrinsic-size:auto_520px]">
                  <ProductCard
                    product={product}
                    isFavorite={favoriteIds.has(product.id)}
                    onToggleFavorite={toggleFavorite}
                    onProductClick={onProductClick}
                    onAddToCart={handleAddToCart}
                    onSetCartQty={handleSetCartQty}
                    onDecreaseCart={handleDecreaseCart}
                    inCartQty={getProductQty(product.id)}
                  />
                </div>
              ))}
            </div>
          ) : !loading && !errorMessage ? (
            filters.category === "Favourites" ? (
              <EmptyState
                icon={<Heart size={28} className="text-brand fill-brand/20" />}
                title={t("noFavoritesYet")}
                description={t("noFavoritesDesc")}
                action={
                  <Button variant="secondary" onClick={() => setCategory(DEFAULT_CATEGORY)}>
                    {t("browseCatalog")}
                  </Button>
                }
              />
            ) : (
              <EmptyState
                icon={<Search size={28} />}
                title={t("noProducts")}
                description={t("tryAnother")}
                action={
                  <Button variant="secondary" onClick={clearFilters}>
                    {t("clearFilters")}
                  </Button>
                }
              />
            )
          ) : null}

          {/* Load More Button / Showing All Summary */}
          {displayedItems.length > 0 && (
            <div className="mt-10 flex justify-center">
              {hasMore && filters.category !== "Favourites" ? (
                <Button
                  variant="secondary"
                  size="lg"
                  disabled={loading}
                  onClick={() => {
                    if (nextCursor) {
                      void loadCatalog(nextCursor, false);
                    }
                  }}
                >
                  {t("loadMore", { count: formatNumber(Math.max(totalCount - items.length, 0)) })}
                </Button>
              ) : (
                <p className="text-xs text-slate-400 font-medium tracking-wide">
                  {t("showingAll", { count: formatNumber(displayedItems.length) })}
                </p>
              )}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}

export default function CatalogView(props: Props) {
  const inRouter = useInRouterContext();
  if (inRouter) return <CatalogViewContent {...props} />;
  return <BrowserRouter><CatalogViewContent {...props} /></BrowserRouter>;
}
