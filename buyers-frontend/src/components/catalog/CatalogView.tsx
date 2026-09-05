import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BrowserRouter, Link, useInRouterContext, useSearchParams } from "react-router-dom";
import type { BusinessContent, Product } from "@alphatrade/shared";
import {
  FilterChip,
  EmptyState,
  Button,
  useCatalogData,
  useLanguage,
  localizeCategory,
  resolveLocalizedProductField,
} from "@alphatrade/shared";
import { DEFAULT_BUSINESS_CONTENT } from "@alphatrade/shared/api";
import { useCart } from "@/contexts/CartContext";
import { ChevronRight, Heart, Search } from "lucide-react";
import { ProductCard } from "./ProductCard";
import { CatalogSidebar } from "./CatalogSidebar";
import { CatalogHero } from "./CatalogHero";
import { CatalogToolbar } from "./CatalogToolbar";
import { PromoBanner } from "./PromoBanner";
import { trackCatalogEvent } from "@/analytics/catalogAnalytics";
import { canPurchaseProduct, hasProductDiscount } from "./productRules";

type Props = {
  categories: string[];
  onProductClick: (p: Product) => void;
  onDeliveryPolicy: () => void;
  onSupplierAssurance: () => void;
  searchQuery: string;
  setSearchQuery: (query: string) => void;
  onCatalogProductsLoaded?: (items: Product[]) => void;
  businessContent?: BusinessContent;
  favoriteIds: readonly number[];
  favoriteProducts: Product[];
  favoriteProductsLoading: boolean;
  favoriteProductsError: boolean;
  favoriteProductsRefetch?: () => Promise<unknown[]>;
  onToggleFavorite: (productId: number) => void;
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

function toBackendSort(sort: CatalogFilters["sort"]): string {
  if (sort === "Price: low to high") return "price";
  if (sort === "Price: high to low") return "-price";
  return "featured_rank";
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
  favoriteIds,
  favoriteProducts,
  favoriteProductsLoading,
  favoriteProductsError,
  favoriteProductsRefetch = async () => [],
  onToggleFavorite,
}: Props) {
  const { add, decrease, getProductQty, setProductQty } = useCart();
  const [searchParams, setSearchParams] = useSearchParams();
  const { t, language, formatNumber } = useLanguage();
  const favoriteIdSet = useMemo(() => new Set(favoriteIds), [favoriteIds]);

  const [mobileFilters, setMobileFilters] = useState(false);
  const [filtersCollapsed, setFiltersCollapsed] = useState(
    () => window.localStorage.getItem("atc.buyer.filtersCollapsed") === "1",
  );
  const [searchDebounced, setSearchDebounced] = useState(searchQuery);
  const filters = useMemo(() => parseCatalogState(searchParams), [searchParams]);

  const catalogViewTrackedRef = useRef(false);
  const lastSearchEventRef = useRef<string | null>(null);
  const loadedCatalogQueryKeyRef = useRef<string | null>(null);
  const loadedCatalogPageCountRef = useRef(0);
  const loadMoreInFlightRef = useRef(false);
  const clearingFiltersRef = useRef(false);

  useEffect(() => {
    const trimmed = searchQuery.trim();
    const delay = trimmed ? 300 : 0;
    const timeout = window.setTimeout(() => setSearchDebounced(searchQuery), delay);
    return () => window.clearTimeout(timeout);
  }, [searchQuery]);

  const updateQuery = useCallback(
    (updates: Record<string, string | undefined>) => {
      setSearchParams(
        (current) => {
          const params = new URLSearchParams(current);
          Object.entries(updates).forEach(([key, value]) => {
            if (!value) params.delete(key);
            else params.set(key, value);
          });
          return params.toString() === current.toString() ? current : params;
        },
        { replace: true },
      );
    },
    [setSearchParams],
  );

  const setCategory = useCallback(
    (next: string) => {
      if (next !== filters.category) {
        trackCatalogEvent("category_selected", { category: next });
      }
      setSearchQuery("");
      updateQuery({ category: next === DEFAULT_CATEGORY ? undefined : next, q: undefined });
    },
    [filters.category, setSearchQuery, updateQuery],
  );

  const setSort = useCallback(
    (next: CatalogFilters["sort"]) => {
      if (next !== filters.sort)
        trackCatalogEvent("filter_changed", {
          category: filters.category,
          metadata: { sort: next },
        });
      updateQuery({ sort: next === "Featured" ? undefined : next });
    },
    [filters.category, filters.sort, updateQuery],
  );

  const setInStockOnly = useCallback(
    (value: boolean) => {
      if (value !== filters.inStockOnly)
        trackCatalogEvent("filter_changed", {
          category: filters.category,
          metadata: { inStock: value },
        });
      updateQuery({ stock: value ? "1" : undefined });
    },
    [filters.category, filters.inStockOnly, updateQuery],
  );

  const setSpecialOffersOnly = useCallback(
    (value: boolean) => {
      if (value !== filters.specialOffersOnly)
        trackCatalogEvent("filter_changed", {
          category: filters.category,
          metadata: { specialOffers: value },
        });
      updateQuery({ offers: value ? "1" : undefined });
    },
    [filters.category, filters.specialOffersOnly, updateQuery],
  );

  const clearFilters = useCallback(() => {
    clearingFiltersRef.current = true;
    setSearchQuery("");
    setSearchDebounced("");
    updateQuery({
      q: undefined,
      category: undefined,
      sort: undefined,
      stock: undefined,
      offers: undefined,
    });
  }, [setSearchQuery, updateQuery]);

  const catalogReadFilters = useMemo(
    () => ({
      category:
        filters.category === DEFAULT_CATEGORY || filters.category === "Favourites"
          ? undefined
          : filters.category,
      sort: toBackendSort(filters.sort),
      inStockOnly: filters.inStockOnly,
      specialOffersOnly: filters.specialOffersOnly,
      search: searchDebounced,
      favourites: filters.category === "Favourites",
    }),
    [filters, searchDebounced],
  );
  const catalogQuery = useCatalogData(catalogReadFilters, {
    pageSize: PAGE_SIZE,
    enabled: filters.category !== "Favourites",
  });
  const catalogPageData = catalogQuery.data?.pages;
  const catalogPages = useMemo(() => catalogPageData ?? [], [catalogPageData]);
  const firstCatalogPage = catalogPages[0];
  const items = useMemo(() => {
    const productMap = new Map<number, Product>();
    for (const page of catalogPages) {
      const rawProducts = page?.products ?? page?.items ?? [];
      if (!Array.isArray(rawProducts)) continue;
      for (const product of rawProducts) productMap.set(product.id, product);
    }
    return [...productMap.values()];
  }, [catalogPages]);
  const facets = firstCatalogPage?.facets;
  const totalCatalogCount = firstCatalogPage?.totalCount ?? facets?.totalCount ?? items.length;
  const inStockCatalogCount = facets?.inStockCount ?? 0;
  const offerCatalogCount = facets?.offerCount ?? 0;
  const categoryCounts = facets?.categoryCounts ?? {};
  const loading =
    filters.category === "Favourites" ? favoriteProductsLoading : catalogQuery.isPending;
  const loadingMore = filters.category === "Favourites" ? false : catalogQuery.isFetchingNextPage;
  const errorMessage =
    filters.category === "Favourites"
      ? favoriteProductsError
        ? "unableLoadCatalog"
        : ""
      : catalogQuery.error
        ? "unableLoadCatalog"
        : "";
  const { fetchNextPage, hasNextPage } = catalogQuery;
  const hasMore = filters.category !== "Favourites" && Boolean(hasNextPage);

  const loadMore = useCallback(async () => {
    if (loadMoreInFlightRef.current || !hasNextPage) return;
    loadMoreInFlightRef.current = true;
    try {
      await fetchNextPage();
    } finally {
      loadMoreInFlightRef.current = false;
    }
  }, [fetchNextPage, hasNextPage]);

  useEffect(() => {
    const queryKey = JSON.stringify(catalogReadFilters);
    if (loadedCatalogQueryKeyRef.current !== queryKey) {
      loadedCatalogQueryKeyRef.current = queryKey;
      loadedCatalogPageCountRef.current = 0;
    }
    const newPages = catalogPages.slice(loadedCatalogPageCountRef.current);
    if (filters.category === "Favourites") return;
    for (const page of newPages) {
      const rawProducts = page?.products ?? page?.items ?? [];
      onCatalogProductsLoaded?.(Array.isArray(rawProducts) ? rawProducts : []);
    }
    loadedCatalogPageCountRef.current = catalogPages.length;
  }, [catalogPages, catalogReadFilters, filters.category, onCatalogProductsLoaded]);

  useEffect(() => {
    if (!firstCatalogPage) return;
    if (!catalogViewTrackedRef.current) {
      catalogViewTrackedRef.current = true;
      trackCatalogEvent("catalog_view", {
        category: filters.category,
        metadata: {
          activeFilterCount:
            Number(filters.category !== DEFAULT_CATEGORY) +
            Number(filters.inStockOnly) +
            Number(filters.specialOffersOnly),
        },
      });
    }
    if (searchDebounced.trim()) {
      const resultCount = firstCatalogPage.totalCount ?? facets?.totalCount ?? items.length;
      const searchKey = `${searchDebounced.trim()}::${resultCount}`;
      if (lastSearchEventRef.current !== searchKey) {
        lastSearchEventRef.current = searchKey;
        trackCatalogEvent("catalog_search", {
          searchTerm: searchDebounced,
          resultCount,
          metadata: { zeroResult: resultCount === 0 },
        });
      }
    }
  }, [facets, filters, firstCatalogPage, items.length, searchDebounced]);

  useEffect(() => {
    if (clearingFiltersRef.current) {
      clearingFiltersRef.current = false;
      return;
    }
    const currentQ = searchParams.get("q") ?? "";
    const nextQ = searchDebounced.trim();
    if (currentQ !== nextQ) {
      updateQuery({ q: nextQ || undefined });
    }
  }, [searchDebounced, searchParams, updateQuery]);

  const favoriteItems = useMemo(() => {
    if (filters.category !== "Favourites") return [];
    const query = searchDebounced.trim().toLocaleLowerCase();
    const filtered = favoriteProducts.filter((product) => {
      if (query) {
        const searchable = [
          resolveLocalizedProductField(product.localized, language, "name", product.name),
          resolveLocalizedProductField(
            product.localized,
            language,
            "description",
            product.description ?? "",
          ),
          resolveLocalizedProductField(product.localized, language, "pack", product.pack),
          product.sku,
          product.category,
          localizeCategory(product.category, language, product.categoryLocalized),
          product.badge ?? "",
        ]
          .join(" ")
          .toLocaleLowerCase();
        if (!searchable.includes(query)) return false;
      }
      if (filters.inStockOnly && !canPurchaseProduct(product)) return false;
      if (filters.specialOffersOnly && !hasProductDiscount(product)) return false;
      return true;
    });

    if (filters.sort === "Featured") return filtered;
    const direction = filters.sort === "Price: low to high" ? 1 : -1;
    return filtered
      .map((product, index) => ({ product, index }))
      .sort(
        (left, right) =>
          direction * (left.product.price - right.product.price) || left.index - right.index,
      )
      .map(({ product }) => product);
  }, [favoriteProducts, filters, language, searchDebounced]);

  const displayedItems = filters.category === "Favourites" ? favoriteItems : items;
  const totalCount =
    filters.category === "Favourites"
      ? favoriteProductsLoading
        ? favoriteIds.length
        : favoriteItems.length
      : totalCatalogCount;
  const inStockCount =
    filters.category === "Favourites"
      ? favoriteProducts.filter(canPurchaseProduct).length
      : inStockCatalogCount;
  const offerCount =
    filters.category === "Favourites"
      ? favoriteProducts.filter(hasProductDiscount).length
      : offerCatalogCount;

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

  const toggleFavorite = onToggleFavorite;

  const handleAddToCart = useCallback(
    (product: Product, quantityToAdd: number) => {
      add(product.id, quantityToAdd);
      trackCatalogEvent("add_to_cart", {
        productId: product.id,
        category: product.category,
        quantity: quantityToAdd,
      });
    },
    [add],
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

  const overviewParams = new URLSearchParams(searchParams);
  overviewParams.set("view", "buyer");
  overviewParams.delete("buyerSection");
  overviewParams.delete("buyerOrder");
  overviewParams.delete("product");

  return (
    <div className="mx-auto w-full max-w-[1440px] px-4 sm:px-6 lg:px-8 pb-20">
      {/* Breadcrumbs */}
      <nav aria-label={t("breadcrumbs")} className="py-3 mb-1 font-medium select-none">
        <ol className="flex items-center gap-1.5 text-xs text-slate-500">
          <li>
            <Link
              to={{ search: overviewParams.toString() }}
              className="inline-flex min-h-11 items-center rounded-md px-1 hover:text-brand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
            >
              {t("overview")}
            </Link>
          </li>
          <li aria-hidden="true">
            <ChevronRight size={13} />
          </li>
          <li aria-current="page">
            <b className="text-slate-800 font-bold">{t("tradeCatalog")}</b>
          </li>
        </ol>
      </nav>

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
          favoritesCount={favoriteIds.length}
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
            totalCount={totalCount}
            itemsCount={displayedItems.length}
            searchQuery={searchQuery}
            onSearchChange={setSearchQuery}
            sort={filters.sort}
            onSortChange={setSort}
            onOpenMobileFilters={() => setMobileFilters(true)}
            activeFilterCount={activeFilters.length}
            categories={categories}
            categoryCounts={categoryCounts}
            favouritesCount={favoriteIds.length}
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
          {loading && displayedItems.length === 0 ? (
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
              <span>{t(errorMessage)}</span>
              <button
                type="button"
                onClick={() =>
                  void (filters.category === "Favourites"
                    ? favoriteProductsRefetch()
                    : catalogQuery.refetch())
                }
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
                <div
                  key={product.id}
                  className="h-full [content-visibility:auto] [contain-intrinsic-size:auto_520px]"
                >
                  <ProductCard
                    product={product}
                    isFavorite={favoriteIdSet.has(product.id)}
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
              favoriteIds.length === 0 ? (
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
                  title={t("noFavoritesMatch")}
                  description={t("noFavoritesMatchDesc")}
                  action={
                    <Button variant="secondary" onClick={clearFilters}>
                      {t("clearFilters")}
                    </Button>
                  }
                />
              )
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
                  disabled={loadingMore}
                  onClick={() => void loadMore()}
                >
                  {loadingMore
                    ? t("loadingPortal")
                    : t("loadMore", {
                        count: formatNumber(Math.max(totalCount - items.length, 0)),
                      })}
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
  return (
    <BrowserRouter>
      <CatalogViewContent {...props} />
    </BrowserRouter>
  );
}
