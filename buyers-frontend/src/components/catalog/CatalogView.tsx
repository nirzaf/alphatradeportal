import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  BrowserRouter,
  Link,
  useInRouterContext,
  useNavigationType,
  useSearchParams,
} from "react-router-dom";
import type { BusinessContent, Product, CategoryHierarchyNode } from "@alphatrade/shared";
import {
  FilterChip,
  EmptyState,
  Button,
  useCatalogData,
  useLanguage,
  localizeCategory,
  categoryPathLabel,
  resolveLocalizedProductField,
} from "@alphatrade/shared";
import { DEFAULT_BUSINESS_CONTENT, RequestError } from "@alphatrade/shared/api";
import { useCart } from "@/contexts/CartContext";
import { ChevronLeft, ChevronRight, Heart, Search } from "lucide-react";
import { ProductCard } from "./ProductCard";
import { CatalogSidebar } from "./CatalogSidebar";
import { CatalogHero } from "./CatalogHero";
import { CatalogToolbar } from "./CatalogToolbar";
import { CatalogCategories, CatalogOffers } from "./CatalogDiscovery";
import { CatalogMenu } from "./CatalogMenu";
import { trackCatalogEvent } from "@/analytics/catalogAnalytics";
import {
  canPurchaseProduct,
  getPreviousPurchaseQuantity,
  hasProductDiscount,
} from "./productRules";

type Props = {
  categories: string[];
  categoryHierarchy?: CategoryHierarchyNode[];
  onProductClick: (p: Product) => void;
  onDeliveryPolicy: () => void;
  onSupplierAssurance: () => void;
  searchQuery: string;
  searchInMasthead?: boolean;
  filterDrawer?: { open: boolean; setOpen: (open: boolean) => void };
  setSearchQuery: (query: string) => void;
  onCatalogProductsLoaded?: (items: Product[]) => void;
  businessContent?: BusinessContent;
  favoriteIds: readonly number[];
  favoriteProducts: Product[];
  favoriteProductsLoading: boolean;
  favoriteProductsError: boolean;
  favoriteIdsAvailable?: boolean;
  favoriteProductsRefetch?: () => Promise<unknown[]>;
  onToggleFavorite: (productId: number) => void;
};

function parseRequestedCatalogPage(value: string | null): number | null {
  if (!value || !/^[1-9]\d*$/.test(value)) return null;
  const page = Number(value);
  return Number.isSafeInteger(page) ? page : null;
}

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

type NavigationFacetSnapshot = {
  contextKey: string;
  categoryCounts: Record<string, number>;
  inStockCount: number | null;
  offerCount: number | null;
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
  categoryHierarchy,
  onProductClick,
  onDeliveryPolicy,
  onSupplierAssurance,
  searchQuery,
  searchInMasthead,
  filterDrawer,
  setSearchQuery,
  onCatalogProductsLoaded,
  businessContent = DEFAULT_BUSINESS_CONTENT,
  favoriteIds,
  favoriteProducts,
  favoriteProductsLoading,
  favoriteProductsError,
  favoriteIdsAvailable = true,
  favoriteProductsRefetch = async () => [],
  onToggleFavorite,
}: Props) {
  const { add, getProductQty, setProductQty, checkoutLocked } = useCart();
  const [searchParams, setSearchParams] = useSearchParams();
  const { t, language, formatNumber, formatDateTime } = useLanguage();
  const navigationType = useNavigationType();
  const catalogScrollPositions = useRef(new Map<string, number>());
  const favoriteIdSet = useMemo(() => new Set(favoriteIds), [favoriteIds]);

  const [localFilters, setLocalFilters] = useState(false);
  const mobileFilters = filterDrawer?.open ?? localFilters;
  const setMobileFilters = filterDrawer?.setOpen ?? setLocalFilters;
  const [filtersCollapsed, setFiltersCollapsed] = useState(() => {
    try {
      return window.localStorage.getItem("atc.buyer.filtersCollapsed") === "1";
    } catch {
      return false;
    }
  });
  const [searchDebounced, setSearchDebounced] = useState(searchQuery);
  const filters = useMemo(() => parseCatalogState(searchParams), [searchParams]);

  const catalogViewTrackedRef = useRef(false);
  const lastSearchEventRef = useRef<string | null>(null);
  const loadedCatalogQueryKeyRef = useRef<string | null>(null);
  const loadedCatalogPageCountRef = useRef(0);
  const loadMoreInFlightRef = useRef(false);
  const resultsHeadingRef = useRef<HTMLHeadingElement>(null);
  const focusResultsAfterNavigation = useRef(false);
  const rawRequestedPage = searchParams.get("catalogPage");
  const parsedRequestedPage = parseRequestedCatalogPage(rawRequestedPage);
  const requestedPage = parsedRequestedPage ?? 1;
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
          if (
            Object.keys(updates).some(
              (key) =>
                ["category", "sort", "stock", "offers", "q"].includes(key) &&
                current.get(key) !== (updates[key] ?? null),
            )
          )
            params.delete("catalogPage");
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
  useEffect(() => {
    if (rawRequestedPage !== null && parsedRequestedPage === null) {
      updateQuery({ catalogPage: undefined });
    }
  }, [parsedRequestedPage, rawRequestedPage, updateQuery]);
  useEffect(() => {
    const reset = () => updateQuery({ catalogPage: undefined });
    window.addEventListener("catalog-offer-boundary", reset);
    return () => window.removeEventListener("catalog-offer-boundary", reset);
  }, [updateQuery]);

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
  const pageIndex = Math.min(requestedPage - 1, Math.max(0, catalogPages.length - 1));
  const items = useMemo(() => {
    const page = catalogPages[pageIndex];
    return page?.products ?? page?.items ?? [];
  }, [catalogPages, pageIndex]);
  const facets = firstCatalogPage?.facets;
  const totalCatalogCount = firstCatalogPage?.totalCount ?? facets?.totalCount ?? null;
  const maximumRestorablePage =
    totalCatalogCount === null ? null : Math.max(1, Math.ceil(totalCatalogCount / PAGE_SIZE));
  const navigationFacetContextKey = JSON.stringify({
    search: catalogReadFilters.search.trim(),
    inStockOnly: catalogReadFilters.inStockOnly,
    specialOffersOnly: catalogReadFilters.specialOffersOnly,
  });
  const [navigationFacetSnapshot, setNavigationFacetSnapshot] =
    useState<NavigationFacetSnapshot | null>(null);
  const hasCurrentCategoryCounts = facets?.categoryCounts != null;
  const categoryCounts =
    facets?.categoryCounts ??
    (catalogQuery.accessDenied ? undefined : navigationFacetSnapshot?.categoryCounts) ??
    {};
  const navigationFacetsMatchContext =
    !catalogQuery.accessDenied && navigationFacetSnapshot?.contextKey === navigationFacetContextKey;
  const navigationFacetCountsVisible = hasCurrentCategoryCounts || navigationFacetsMatchContext;
  const inStockCatalogCount =
    facets?.inStockCount ??
    (navigationFacetsMatchContext ? navigationFacetSnapshot?.inStockCount : null) ??
    null;
  const offerCatalogCount =
    facets?.offerCount ??
    (navigationFacetsMatchContext ? navigationFacetSnapshot?.offerCount : null) ??
    null;

  useEffect(() => {
    if (catalogQuery.accessDenied) {
      setNavigationFacetSnapshot(null);
      return;
    }
    if (filters.category === "Favourites" || facets?.categoryCounts == null) return;
    setNavigationFacetSnapshot((current) => {
      const sameContext = current?.contextKey === navigationFacetContextKey;
      return {
        contextKey: navigationFacetContextKey,
        categoryCounts: facets.categoryCounts!,
        inStockCount: facets.inStockCount ?? (sameContext ? current.inStockCount : null),
        offerCount: facets.offerCount ?? (sameContext ? current.offerCount : null),
      };
    });
  }, [catalogQuery.accessDenied, facets, filters.category, navigationFacetContextKey]);
  const loading =
    filters.category === "Favourites" ? favoriteProductsLoading : catalogQuery.isPending;
  const loadingMore = filters.category === "Favourites" ? false : catalogQuery.isFetchingNextPage;
  const errorMessage =
    filters.category === "Favourites"
      ? favoriteProductsError
        ? "unableLoadCatalog"
        : ""
      : catalogQuery.accessDenied
        ? "portalReadDenied"
        : catalogQuery.error
          ? "unableLoadCatalog"
          : "";
  const catalogStaleAt =
    filters.category !== "Favourites" &&
    catalogQuery.error &&
    !catalogQuery.isFetchNextPageError &&
    catalogPages.length > 0
      ? catalogQuery.dataUpdatedAt
      : null;
  const { fetchNextPage, hasNextPage } = catalogQuery;
  const hasMore =
    filters.category !== "Favourites" &&
    (pageIndex + 1 < catalogPages.length || Boolean(hasNextPage));

  useEffect(() => {
    if (
      maximumRestorablePage !== null &&
      requestedPage > maximumRestorablePage &&
      !catalogQuery.isFetching
    ) {
      updateQuery({
        catalogPage: maximumRestorablePage === 1 ? undefined : String(maximumRestorablePage),
      });
    }
  }, [catalogQuery.isFetching, maximumRestorablePage, requestedPage, updateQuery]);

  const navigatePage = useCallback(
    async (next: number) => {
      if (loadMoreInFlightRef.current) return;
      const key = JSON.stringify(catalogReadFilters);
      loadMoreInFlightRef.current = true;
      try {
        if (filters.category !== "Favourites" && next > catalogPages.length) {
          const result = await fetchNextPage();
          if (result.isError || next > (result.data?.pages.length ?? 0)) return;
        }
        if (loadedCatalogQueryKeyRef.current !== key) return;
        focusResultsAfterNavigation.current = true;
        setSearchParams((current) => {
          const params = new URLSearchParams(current);
          if (next === 1) params.delete("catalogPage");
          else params.set("catalogPage", String(next));
          return params;
        });
      } finally {
        loadMoreInFlightRef.current = false;
      }
    },
    [catalogReadFilters, filters.category, catalogPages.length, fetchNextPage, setSearchParams],
  );

  useEffect(() => {
    if (
      filters.category !== "Favourites" &&
      requestedPage > catalogPages.length &&
      (maximumRestorablePage === null || requestedPage <= maximumRestorablePage) &&
      hasNextPage &&
      !catalogQuery.isFetching &&
      !catalogQuery.error
    ) {
      void fetchNextPage();
    }
  }, [
    requestedPage,
    catalogPages.length,
    hasNextPage,
    maximumRestorablePage,
    catalogQuery.isFetching,
    catalogQuery.error,
    filters.category,
    fetchNextPage,
  ]);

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
      const resultCount = firstCatalogPage.totalCount ?? facets?.totalCount;
      if (resultCount != null) {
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

  const scrollKey = JSON.stringify([catalogReadFilters, requestedPage]);
  useEffect(() => {
    if (navigationType === "POP") {
      const position = catalogScrollPositions.current.get(scrollKey);
      if (position !== undefined) window.scrollTo({ top: position, behavior: "instant" });
    }
    const rememberScroll = () => catalogScrollPositions.current.set(scrollKey, window.scrollY);
    window.addEventListener("scroll", rememberScroll, { passive: true });
    return () => window.removeEventListener("scroll", rememberScroll);
  }, [scrollKey, navigationType]);

  useLayoutEffect(() => {
    // The results heading changes level when crossing the clean-entry boundary.
    // Focus the committed heading, not the one React is about to replace.
    if (!focusResultsAfterNavigation.current) return;
    focusResultsAfterNavigation.current = false;
    const heading = resultsHeadingRef.current;
    heading?.focus({ preventScroll: true });
    heading?.scrollIntoView?.({ block: "start", behavior: "instant" });
  }, [searchParams]);

  const favoritePage = Math.min(
    requestedPage,
    Math.max(1, Math.ceil(favoriteItems.length / PAGE_SIZE)),
  );
  const visiblePage = filters.category === "Favourites" ? favoritePage : pageIndex + 1;
  const displayedItems =
    filters.category === "Favourites"
      ? favoriteItems.slice((favoritePage - 1) * PAGE_SIZE, favoritePage * PAGE_SIZE)
      : items;
  const totalCount =
    filters.category === "Favourites"
      ? favoriteProductsLoading || favoriteProductsError || !favoriteIdsAvailable
        ? null
        : favoriteItems.length
      : totalCatalogCount;
  const inStockCount =
    filters.category === "Favourites"
      ? favoriteProductsLoading || favoriteProductsError || !favoriteIdsAvailable
        ? null
        : favoriteProducts.filter(canPurchaseProduct).length
      : inStockCatalogCount;
  const offerCount =
    filters.category === "Favourites"
      ? favoriteProductsLoading || favoriteProductsError || !favoriteIdsAvailable
        ? null
        : favoriteProducts.filter(hasProductDiscount).length
      : offerCatalogCount;

  const activeFilters = useMemo(() => {
    const chips: { key: string; label: string; remove: () => void }[] = [];
    if (filters.category !== DEFAULT_CATEGORY) {
      chips.push({
        key: "cat",
        label:
          filters.category === "Favourites"
            ? t("favourites")
            : categoryPathLabel(filters.category, language, categoryHierarchy),
        remove: () => {
          trackCatalogEvent("category_selected", { category: DEFAULT_CATEGORY });
          updateQuery({ category: undefined });
        },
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
    updateQuery,
    setInStockOnly,
    setSpecialOffersOnly,
    setSearchQuery,
    categoryHierarchy,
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
      setProductQty(product.id, getPreviousPurchaseQuantity(product, getProductQty(product.id)));
    },
    [getProductQty, setProductQty],
  );

  const overviewParams = new URLSearchParams(searchParams);
  overviewParams.set("view", "buyer");
  overviewParams.delete("buyerSection");
  overviewParams.delete("buyerOrder");
  overviewParams.delete("product");
  const cleanEntry =
    filters.category === DEFAULT_CATEGORY &&
    filters.sort === "Featured" &&
    !filters.inStockOnly &&
    !filters.specialOffersOnly &&
    !searchQuery.trim() &&
    !searchDebounced.trim() &&
    requestedPage === 1;
  const banner = businessContent.promoBannerUrl?.trim() || businessContent.promo_banner_url?.trim();
  const discoveryProducts =
    cleanEntry && !catalogQuery.accessDenied && !catalogQuery.isError ? items : [];
  const previewOffers = discoveryProducts.filter(hasProductDiscount).slice(0, 6);
  const gridClass =
    "productGrid grid auto-rows-fr grid-cols-2 md:grid-cols-4 min-[75rem]:grid-cols-6 gap-2 sm:gap-3 w-full";

  function browseResults() {
    resultsHeadingRef.current?.focus({ preventScroll: true });
    resultsHeadingRef.current?.scrollIntoView?.({ block: "start" });
  }

  function chooseCategory(value: string) {
    if (value === filters.category && !searchQuery) {
      browseResults();
      return;
    }
    focusResultsAfterNavigation.current = true;
    setCategory(value);
  }

  function renderPagination(announce: boolean) {
    const start = formatNumber((visiblePage - 1) * PAGE_SIZE + 1);
    const end = formatNumber((visiblePage - 1) * PAGE_SIZE + displayedItems.length);
    const canGoNext =
      filters.category === "Favourites" ? visiblePage * PAGE_SIZE < favoriteItems.length : hasMore;
    return (
      <nav
        aria-label={t("pagination")}
        className="my-2 flex min-w-0 flex-nowrap items-center justify-between gap-2 sm:my-3 sm:gap-3"
      >
        <p
          aria-live={announce ? "polite" : undefined}
          className="min-w-0 text-xs text-slate-600 [overflow-wrap:anywhere] sm:text-sm"
        >
          {totalCount === null
            ? t("paginationShowingUnknown", { start, end })
            : t("paginationShowing", { start, end, total: formatNumber(totalCount) })}
        </p>
        <div className="flex shrink-0 gap-1 sm:gap-3">
          <Button
            variant="secondary"
            aria-label={t("paginationPrevious")}
            disabled={loadingMore || visiblePage === 1}
            onClick={() => void navigatePage(visiblePage - 1)}
            className="size-11 min-h-11 px-0 sm:size-auto sm:px-4"
          >
            <ChevronLeft className="size-4 sm:hidden" aria-hidden="true" />
            <span className="sr-only sm:not-sr-only">{t("paginationPrevious")}</span>
          </Button>
          <Button
            variant="secondary"
            aria-label={loadingMore ? t("loadingPortal") : t("paginationNext")}
            loading={loadingMore}
            disabled={loadingMore || !canGoNext}
            onClick={() => void navigatePage(visiblePage + 1)}
            className="size-11 min-h-11 px-0 sm:size-auto sm:px-4"
          >
            {!loadingMore ? (
              <>
                <ChevronRight className="size-4 sm:hidden" aria-hidden="true" />
                <span className="sr-only sm:not-sr-only">{t("paginationNext")}</span>
              </>
            ) : null}
          </Button>
        </div>
      </nav>
    );
  }

  return (
    <div className="mx-auto w-full max-w-[1320px] px-2 pb-6 pt-2 sm:px-4 md:pt-0 lg:px-6">
      <CatalogMenu
        categories={categories}
        hierarchy={categoryHierarchy}
        counts={categoryCounts}
        onSelect={chooseCategory}
      />

      {/* Breadcrumbs */}
      {!cleanEntry && (
        <nav aria-label={t("breadcrumbs")} className="mb-2 font-medium">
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
      )}

      {cleanEntry && (
        <div className="mb-3 grid grid-cols-1 gap-2 sm:gap-3 lg:mb-5 lg:gap-5">
          <CatalogHero
            key={businessContent.promo_banner_active && banner ? banner : "intro"}
            campaign={
              businessContent.promo_banner_active && banner
                ? {
                    imageUrl: banner,
                    linkUrl: businessContent.promo_banner_link_url || undefined,
                    campaignType: businessContent.campaign_type,
                  }
                : undefined
            }
            totalCount={totalCount}
            onSupplierAssurance={onSupplierAssurance}
            onDeliveryPolicy={onDeliveryPolicy}
            featured={discoveryProducts}
            onProductClick={onProductClick}
            onBrowse={browseResults}
          />
          <CatalogOffers
            products={previewOffers}
            onViewOffers={() => {
              focusResultsAfterNavigation.current = true;
              setSpecialOffersOnly(true);
            }}
            onProductClick={onProductClick}
          />
          <CatalogCategories
            categories={categories}
            hierarchy={categoryHierarchy}
            counts={categoryCounts}
            onSelect={chooseCategory}
            onOpenFilters={() => {
              const control = document.getElementById("catalog-desktop-filters");
              if (control?.offsetWidth) {
                const toggle = control.querySelector("button");
                if (filtersCollapsed) toggle?.click();
                requestAnimationFrame(() => control.querySelector("input")?.focus());
              } else setMobileFilters(true);
            }}
          />
        </div>
      )}

      {/* Main Two-Column Layout */}
      <section className="grid grid-cols-1 lg:grid-cols-[auto_minmax(0,1fr)] items-start gap-3 w-full">
        {/* Sidebar */}
        <CatalogSidebar
          categories={categories}
          categoryHierarchy={categoryHierarchy}
          categoryCounts={categoryCounts}
          categoryCountsVisible={navigationFacetCountsVisible}
          selectedCategory={filters.category}
          totalCount={
            loading ||
            errorMessage ||
            searchDebounced.trim() !== searchQuery.trim() ||
            (filters.category !== "Favourites" && catalogQuery.isFetching)
              ? null
              : totalCount
          }
          onClearFilters={
            activeFilters.length || filters.sort !== "Featured" ? clearFilters : undefined
          }
          onShowProducts={() => {
            setMobileFilters(false);
            window.requestAnimationFrame(browseResults);
          }}
          favoritesCount={favoriteIdsAvailable ? favoriteIds.length : null}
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
              try {
                window.localStorage.setItem("atc.buyer.filtersCollapsed", next ? "1" : "0");
              } catch {
                // Keep the panel interactive when optional persistence is blocked.
              }
              return next;
            });
          }}
        />

        {/* Results Column */}
        <div className="flex flex-col min-w-0 w-full">
          {/* Toolbar */}
          <CatalogToolbar
            categoryHierarchy={categoryHierarchy}
            category={filters.category}
            totalCount={totalCount}
            isLoading={loading}
            itemsCount={displayedItems.length}
            resultsHeadingRef={resultsHeadingRef}
            searchQuery={searchQuery}
            searchInMasthead={searchInMasthead}
            merchandising={cleanEntry}
            onSearchChange={setSearchQuery}
            sort={filters.sort}
            onSortChange={setSort}
            onOpenMobileFilters={() => setMobileFilters(true)}
            activeFilterCount={activeFilters.length}
            categories={categories}
            categoryCounts={categoryCounts}
            categoryCountsVisible={navigationFacetCountsVisible}
            favouritesCount={favoriteIdsAvailable ? favoriteIds.length : null}
            onSelectCategory={setCategory}
            compactCategoryVisible={filtersCollapsed}
          />

          {displayedItems.length > 0 &&
            (visiblePage > 1 || hasMore || favoriteItems.length > PAGE_SIZE) &&
            renderPagination(false)}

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
                  className="min-h-11 rounded-md px-2 py-1 text-xs font-bold text-slate-600 hover:text-slate-800 focus-visible:outline-2 focus-visible:outline-brand"
                >
                  {t("clearAll")}
                </button>
              )}
            </div>
          )}

          {/* Skeletons on Initial Load */}
          {loading && displayedItems.length === 0 ? (
            <div className={gridClass} aria-busy="true" aria-label={t("loadingPortal")}>
              {Array.from({ length: 8 }).map((_, index) => (
                <div
                  key={index}
                  className="buyerProductSkeleton bg-surface rounded-lg border border-border flex flex-col gap-3 pb-3"
                >
                  <div className="w-full aspect-square bg-surface-subtle motion-safe:animate-pulse" />
                  <div className="grid flex-1 content-start gap-2 px-2 md:px-3">
                    <div className="h-3 w-20 rounded bg-surface-subtle motion-safe:animate-pulse" />
                    <div className="h-10 w-full rounded bg-surface-subtle motion-safe:animate-pulse" />
                    <div className="h-3 w-20 rounded bg-surface-subtle motion-safe:animate-pulse" />
                    <div className="h-5 w-24 rounded bg-surface-subtle motion-safe:animate-pulse" />
                  </div>
                  <div className="grid gap-2 border-t border-border px-2 pt-2 md:px-3">
                    <div className="h-6 w-24 rounded bg-surface-subtle motion-safe:animate-pulse" />
                    <div className="h-11 w-full rounded-lg bg-surface-subtle motion-safe:animate-pulse" />
                    <div className="h-11 w-full rounded-lg bg-surface-subtle motion-safe:animate-pulse" />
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
              <span>
                {catalogStaleAt
                  ? t("overviewRefreshFailed", { date: formatDateTime(new Date(catalogStaleAt)) })
                  : t(errorMessage)}
                {filters.category !== "Favourites" &&
                  catalogQuery.error instanceof RequestError &&
                  catalogQuery.error.requestId && (
                    <> {t("readFailureReference", { requestId: catalogQuery.error.requestId })}</>
                  )}
              </span>
              <button
                type="button"
                onClick={() =>
                  void (filters.category === "Favourites"
                    ? favoriteProductsRefetch()
                    : catalogQuery.isFetchNextPageError && !catalogQuery.accessDenied
                      ? navigatePage(Math.max(requestedPage, pageIndex + 2))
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
            <div className={gridClass}>
              {displayedItems.map((product) => (
                <div
                  key={product.id}
                  className="h-full min-w-0 [content-visibility:auto] [contain-intrinsic-size:auto_470px]"
                >
                  <ProductCard
                    product={product}
                    categoryHierarchy={categoryHierarchy}
                    isFavorite={favoriteIdSet.has(product.id)}
                    favoritesAvailable={favoriteIdsAvailable}
                    onToggleFavorite={toggleFavorite}
                    onProductClick={onProductClick}
                    onAddToCart={handleAddToCart}
                    onSetCartQty={handleSetCartQty}
                    onDecreaseCart={handleDecreaseCart}
                    inCartQty={getProductQty(product.id)}
                    cartLocked={checkoutLocked}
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
                title={t(filters.specialOffersOnly ? "catalogNoOffersMatch" : "noProducts")}
                description={t("tryAnother")}
                action={
                  <Button variant="secondary" onClick={clearFilters}>
                    {t("clearFilters")}
                  </Button>
                }
              />
            )
          ) : null}

          {displayedItems.length > 0 && renderPagination(true)}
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
