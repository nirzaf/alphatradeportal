import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { CatalogListResponse, Product } from "@alphatrade/shared";
import { IconButton, localizeCategory, useLanguage } from "@alphatrade/shared";
import { getCatalogPage } from "@alphatrade/shared/api";
import { useCart } from "@/contexts/CartContext";
import {
  ChevronRight, Heart, Minus, PackageCheck, PanelLeftClose, PanelLeftOpen, Plus, Search,
  SlidersHorizontal, Truck, X,
} from "lucide-react";

type Props = {
  categories: string[];
  onProductClick: (p: Product) => void;
  onDeliveryPolicy: () => void;
  onSupplierAssurance: () => void;
  searchQuery: string;
  setSearchQuery: (query: string) => void;
  onCatalogProductsLoaded?: (items: Product[]) => void;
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
    stock: Number(product.stock),
    min: Number(product.min),
  };
}

function parseCatalogState(): UrlFilterState {
  const params = new URLSearchParams(window.location.search);
  const sort = params.get("sort") ?? "Featured";
  const sortValue = sort === "Price: low to high" || sort === "Price: high to low" || sort === "Featured"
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

function getProductImage(product: Product): string {
  return product.images?.[0] ?? product.image ?? "";
}

function stockStatus(stock: number): "ok" | "low" | "empty" {
  if (stock <= 0) return "empty";
  if (stock <= LOW_STOCK_THRESHOLD) return "low";
  return "ok";
}

export default function CatalogView({
  categories,
  onProductClick,
  onDeliveryPolicy,
  onSupplierAssurance,
  searchQuery,
  setSearchQuery,
  onCatalogProductsLoaded,
}: Props) {
  const { add, decrease, getProductQty } = useCart();
  const { t, language, formatCurrency, formatNumber } = useLanguage();
  const [favorites, setFavorites] = useState<number[]>([]);
  const [mobileFilters, setMobileFilters] = useState(false);
  const [filtersCollapsed, setFiltersCollapsed] = useState(() => window.localStorage.getItem("atc.buyer.filtersCollapsed") === "1");
  const [items, setItems] = useState<Product[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<"" | "unableLoad">("");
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

  useEffect(() => {
    const timeout = window.setTimeout(() => setSearchDebounced(searchQuery), 420);
    return () => window.clearTimeout(timeout);
  }, [searchQuery]);

  useEffect(() => {
    const state = parseCatalogState();
    setFilters({
      category: state.category,
      sort: state.sort,
      inStockOnly: state.inStockOnly,
      specialOffersOnly: state.specialOffersOnly,
    });
    setSearchQuery(state.search);
  }, [setSearchQuery]);

  const updateQuery = useCallback((updates: Record<string, string | undefined>) => {
    const params = new URLSearchParams(window.location.search);
    Object.entries(updates).forEach(([key, value]) => {
      if (!value) params.delete(key);
      else params.set(key, value);
    });
    const query = params.toString();
    window.history.replaceState(null, "", `${window.location.pathname}${query ? `?${query}` : ""}`);
  }, []);

  const setCategory = useCallback((next: string) => {
    setFilters(prev => ({ ...prev, category: next }));
    updateQuery({ category: next === DEFAULT_CATEGORY ? undefined : next });
  }, [updateQuery]);

  const setSort = useCallback((next: CatalogFilters["sort"]) => {
    setFilters(prev => ({ ...prev, sort: next }));
    updateQuery({ sort: next === "Featured" ? undefined : next });
  }, [updateQuery]);

  const setInStockOnly = useCallback((value: boolean) => {
    setFilters(prev => ({ ...prev, inStockOnly: value }));
    updateQuery({ stock: value ? "1" : undefined });
  }, [updateQuery]);

  const setSpecialOffersOnly = useCallback((value: boolean) => {
    setFilters(prev => ({ ...prev, specialOffersOnly: value }));
    updateQuery({ offers: value ? "1" : undefined });
  }, [updateQuery]);

  const clearFilters = useCallback(() => {
    setSearchQuery("");
    const nextState: CatalogFilters = {
      category: DEFAULT_CATEGORY,
      sort: "Featured",
      inStockOnly: false,
      specialOffersOnly: false,
    };
    setFilters(nextState);
    updateQuery({ q: undefined, category: undefined, sort: undefined, stock: undefined, offers: undefined });
  }, [setSearchQuery, updateQuery]);

  const loadCatalog = useCallback(async (cursor: string | null, reset: boolean) => {
    if (!reset && activeRequestRef.current) return;
    if (reset) activeRequestRef.current?.controller.abort();

    const generation = reset ? requestGenerationRef.current + 1 : requestGenerationRef.current;
    if (reset) requestGenerationRef.current = generation;
    const controller = new AbortController();
    activeRequestRef.current = { controller, generation };
    setLoading(true);
    setErrorMessage("");

    try {
      const response: CatalogListResponse = await getCatalogPage({
        cursor: cursor ?? undefined,
        limit: PAGE_SIZE,
        search: searchDebounced || undefined,
        category: filters.category === DEFAULT_CATEGORY ? undefined : filters.category,
        on_offer: filters.specialOffersOnly || undefined,
        in_stock: filters.inStockOnly || undefined,
        sort: toBackendSort(filters.sort),
      }, controller.signal);

      if (controller.signal.aborted || generation !== requestGenerationRef.current) return;

      const normalized = response.products.map(normalizeProductRow);
      setItems(previous => {
        if (reset) return normalized;
        const merged = new Map(previous.map(product => [product.id, product]));
        normalized.forEach(product => merged.set(product.id, product));
        return [...merged.values()];
      });
      setNextCursor(response.nextCursor ?? null);
      setHasMore(response.hasMore ?? false);
      setTotalCount(response.totalCount);
      setInStockCount(response.facets.inStockCount ?? 0);
      setOfferCount(response.facets.offerCount ?? 0);
      setCategoryCounts(response.facets.categoryCounts ?? {});
      onCatalogProductsLoaded?.(normalized);
    } catch {
      if (controller.signal.aborted || generation !== requestGenerationRef.current) return;
      setErrorMessage("unableLoad");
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
  }, [filters.category, filters.specialOffersOnly, filters.inStockOnly, filters.sort, onCatalogProductsLoaded, searchDebounced]);

  useEffect(() => {
    setNextCursor(null);
    setHasMore(false);
    setItems([]);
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
  }, [filters.category, filters.sort, filters.inStockOnly, filters.specialOffersOnly, searchDebounced, loadCatalog, updateQuery]);

  useEffect(() => {
    const handlePopState = () => {
      const state = parseCatalogState();
      setFilters({
        category: state.category,
        sort: state.sort,
        inStockOnly: state.inStockOnly,
        specialOffersOnly: state.specialOffersOnly,
      });
      setSearchQuery(state.search);
    };
    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, [setSearchQuery]);

  // Active filter chips derived from current filter state
  const activeFilters = useMemo(() => {
    const chips: { key: string; label: string; remove: () => void }[] = [];
    if (filters.category !== DEFAULT_CATEGORY) {
      chips.push({ key: "cat", label: localizeCategory(filters.category, language), remove: () => setCategory(DEFAULT_CATEGORY) });
    }
    if (filters.inStockOnly) {
      chips.push({ key: "stock", label: t("inStockFilter"), remove: () => setInStockOnly(false) });
    }
    if (filters.specialOffersOnly) {
      chips.push({ key: "offers", label: t("specialOffersFilter"), remove: () => setSpecialOffersOnly(false) });
    }
    if (searchDebounced) {
      chips.push({ key: "q", label: `"${searchDebounced}"`, remove: () => setSearchQuery("") });
    }
    return chips;
  }, [filters, searchDebounced, language, t, setCategory, setInStockOnly, setSpecialOffersOnly, setSearchQuery]);

  const toggleFavorite = useCallback((productId: number) => {
    setFavorites(current =>
      current.includes(productId) ? current.filter(value => value !== productId) : [...current, productId],
    );
  }, []);

  const categoryRows = useMemo(() => {
    const uniqueCategories = Array.from(new Set([DEFAULT_CATEGORY, ...categories, ...Object.keys(categoryCounts)]));
    return (
      <div className="categoryList">
        {uniqueCategories.map((category) => {
          const isAll = category === DEFAULT_CATEGORY;
          const count = isAll ? totalCount : categoryCounts[category] || 0;
          return (
            <button
              key={category}
              className={filters.category === category ? "active" : ""}
              onClick={() => setCategory(category)}
            >
              <span>{localizeCategory(category, language)}</span>
              <small>{formatNumber(isAll ? totalCount : count)}</small>
            </button>
          );
        })}
      </div>
    );
  }, [categories, categoryCounts, filters.category, formatNumber, language, setCategory, totalCount]);

  const [cardQtities, setCardQtities] = useState<Record<number, number>>({});

  const handleQtyChange = useCallback((productId: number, val: number, minQty: number, maxQty: number) => {
    const clamped = Math.max(minQty, Math.min(val, maxQty));
    setCardQtities(prev => ({ ...prev, [productId]: clamped }));
  }, []);

  const handleAddToCart = useCallback((product: Product, quantityToAdd: number) => {
    add(product.id, quantityToAdd);
  }, [add]);

  function renderStockPill(product: Product) {
    const status = stockStatus(product.stock);
    if (status === "empty") {
      return (
        <div className="stockPill empty">
          <i aria-hidden="true" />
          {t("outOfStock")}
        </div>
      );
    }
    if (status === "low") {
      return (
        <div className="stockPill low" aria-label={t("lowStockWarning", { count: formatNumber(product.stock) })}>
          <i aria-hidden="true" />
          {t("lowStockWarning", { count: formatNumber(product.stock) })}
        </div>
      );
    }
    return (
      <div className="stockPill ok">
        <i aria-hidden="true" />
        {t("casesAvailable", { count: formatNumber(product.stock) })}
      </div>
    );
  }

  function renderProductCard(product: Product) {
    const isFavorite = favorites.includes(product.id);
    const inCartQty = getProductQty(product.id);
    const imgSrc = getProductImage(product);
    const isOutOfStock = product.stock <= 0;
    const minQty = Math.max(product.min || 1, 1);
    const maxQty = Math.max(product.stock, minQty);
    const currentQty = isOutOfStock ? 0 : (cardQtities[product.id] ?? minQty);
    const hasDiscount = product.oldPrice != null && product.oldPrice > product.price;

    return (
      <article
        key={product.id}
        className={`productCard${isOutOfStock ? " outOfStockCard" : ""}`}
        role="group"
        tabIndex={0}
        aria-label={product.name}
        onClick={() => onProductClick(product)}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            if ((e.target as HTMLElement).tagName !== "BUTTON" && (e.target as HTMLElement).tagName !== "INPUT") {
              e.preventDefault();
              onProductClick(product);
            }
          }
        }}
      >
        <div className="productImage">
          {imgSrc ? (
            <img src={imgSrc} alt={product.name} width={640} height={480} loading="lazy" decoding="async" />
          ) : (
            <div className="productImagePlaceholder" aria-hidden="true" />
          )}
          {product.badge && <span className={product.badge.toLowerCase().includes("off") ? "sale badge" : "badge"}>{product.badge}</span>}
          <IconButton
            className={isFavorite ? "favorite active" : "favorite"}
            label={`${t("favorite")}: ${product.name}`}
            icon={<Heart size={18} />}
            aria-pressed={isFavorite}
            onClick={(event) => {
              event.stopPropagation();
              toggleFavorite(product.id);
            }}
          />
        </div>

        <div className="productInfo">
          <span className="productCategory">{localizeCategory(product.category, language)}</span>
          <h3 className="productTitle">{product.name}</h3>
          <p className="productPack">{product.pack}</p>

          {renderStockPill(product)}

          <div className="productPurchaseSection" onClick={(e) => e.stopPropagation()}>
            <div className="priceBlock">
              <div className="priceMain">
                <b>{formatCurrency(product.price)}</b>
                <span className="priceUnit">/ {t("case")}</span>
              </div>
              {hasDiscount && product.oldPrice && (
                <div className="priceSavings">
                  <del>{formatCurrency(product.oldPrice)}</del>
                  <span className="saveBadge">
                    {t("saveAmount", { amount: formatCurrency(product.oldPrice - product.price) })}
                  </span>
                </div>
              )}
            </div>

            {product.min > 1 && (
              <small className="minimum">
                {t("minimumOrderLabel", { count: formatNumber(product.min), unit: product.min === 1 ? t("case") : t("cases") })}
              </small>
            )}

            <div className="quantityRow">
              <span className="quantityLabel">{t("quantityLabel")}</span>
              <div className="stepperInputGroup" role="group" aria-label={t("quantityLabel")}>
                <IconButton
                  className="stepperControl"
                  label={t("decreaseProductAction", { name: product.name })}
                  icon={<Minus size={15} />}
                  disabled={isOutOfStock || currentQty <= minQty}
                  onClick={() => handleQtyChange(product.id, currentQty - 1, minQty, maxQty)}
                />
                <input
                  type="number"
                  className="stepperInput"
                  aria-label={`${t("quantityLabel")}: ${product.name}`}
                  value={currentQty}
                  min={minQty}
                  max={maxQty}
                  disabled={isOutOfStock}
                  onChange={(e) => {
                    const parsed = parseInt(e.target.value, 10);
                    if (!isNaN(parsed)) {
                      handleQtyChange(product.id, parsed, minQty, maxQty);
                    }
                  }}
                  onBlur={(e) => {
                    const parsed = parseInt(e.target.value, 10);
                    handleQtyChange(product.id, isNaN(parsed) ? minQty : parsed, minQty, maxQty);
                  }}
                />
                <IconButton
                  className="stepperControl"
                  label={t("increaseProductAction", { name: product.name })}
                  icon={<Plus size={15} />}
                  disabled={isOutOfStock || currentQty >= maxQty}
                  onClick={() => handleQtyChange(product.id, currentQty + 1, minQty, maxQty)}
                />
              </div>
            </div>

            <button
              type="button"
              className="addToCartButton"
              disabled={isOutOfStock}
              onClick={() => handleAddToCart(product, currentQty)}
            >
              <Plus size={16} aria-hidden="true" />
              <span>
                {isOutOfStock
                  ? t("outOfStock")
                  : inCartQty > 0
                    ? `${t("addToCart")} (${inCartQty} ${t("cases")})`
                    : t("addToCart")}
              </span>
            </button>
          </div>
        </div>
      </article>
    );
  }

  return (
    <>
      <div className="breadcrumbs"><span>{t("overview")}</span><ChevronRight size={14} aria-hidden="true" /><b>{t("tradeCatalog")}</b></div>

      <section className="hero heroCompact">
        <div>
          <span className="eyebrow">{t("wholesaleMarketplace")}</span>
          <h1>{t("stockBusiness")} <em>{t("growConfidence")}</em></h1>
          <div className="heroBottom">
            <div className="heroStats">
              <span><b>{formatNumber(totalCount)}</b><small>{t("products")}</small></span>
              <span><b>{formatNumber(inStockCount)}</b><small>{t("inStock")}</small></span>
              <span><b>{formatNumber(categories.length)}</b><small>{t("categories")}</small></span>
            </div>
            <div className="heroActions">
              <button className="heroLink" type="button" onClick={onSupplierAssurance}>
                <PackageCheck size={17} aria-hidden="true" /> {t("verifiedSuppliers")}
              </button>
            </div>
          </div>
        </div>
      </section>

      <section className={`catalog${filtersCollapsed ? " filtersCollapsed" : ""}`}>
        <aside className={`${mobileFilters ? "show " : ""}${filtersCollapsed ? "filtersCollapsed" : ""}`}>
          <div className="asideTitle">
            <h3>{t("categories")}</h3>
            <IconButton className="catalogFilterToggle" label={filtersCollapsed ? t("expandFilters") : t("collapseFilters")} aria-controls="buyer-catalog-filters" aria-expanded={!filtersCollapsed} icon={filtersCollapsed ? <PanelLeftOpen size={18} /> : <PanelLeftClose size={18} />} onClick={() => setFiltersCollapsed(value => { const next = !value; window.localStorage.setItem("atc.buyer.filtersCollapsed", next ? "1" : "0"); return next; })} />
            <IconButton className="catalogFilterClose" label={t("closeFilters")} icon={<X />} onClick={() => setMobileFilters(false)} />
          </div>
          <div id="buyer-catalog-filters" className="catalogFilterBody">
            {categoryRows}
            <div className="filterGroup">
              <h3>{t("availability")}</h3>
              <label><input type="checkbox" checked={filters.inStockOnly} onChange={event => setInStockOnly(event.target.checked)} /> {t("inStock")} <small>{formatNumber(inStockCount)}</small></label>
              <label><input type="checkbox" checked={filters.specialOffersOnly} onChange={event => setSpecialOffersOnly(event.target.checked)} /> {t("specialOffers")} <small>{formatNumber(offerCount)}</small></label>
            </div>
            <div className="buyerCard">
              <Truck size={23} aria-hidden="true" /><b>{t("freeDelivery")}</b><p>{t("overAmount", { amount: formatCurrency(50000) })}</p>
              <button className="textLink" onClick={onDeliveryPolicy}>{t("viewDeliveryPolicy")} <ChevronRight size={14} aria-hidden="true" /></button>
            </div>
          </div>
        </aside>

        <div className="productArea">
          <div className="catalogHead">
            <div>
              <span>{t("tradeCatalog")}</span>
              <h2>{localizeCategory(filters.category, language)}</h2>
              <p>
                {totalCount === items.length ? t("availableProducts", { count: formatNumber(totalCount) }) : t("matchingProducts", { count: formatNumber(totalCount) })}
              </p>
            </div>
            <div className="sortControls">
              <button className="filterButton" onClick={() => setMobileFilters(true)}><SlidersHorizontal size={17} aria-hidden="true" /> {t("filters")}</button>
              <label>{t("sortBy")} <select aria-label={t("sortBy")} value={filters.sort} onChange={(event) => setSort(event.target.value as CatalogFilters["sort"])}>
                <option value="Featured">{t("featured")}</option>
                <option value="Price: low to high">{t("priceLowHigh")}</option>
                <option value="Price: high to low">{t("priceHighLow")}</option>
              </select></label>
            </div>
          </div>

          {activeFilters.length > 0 && (
            <div className="activeFilterBar" role="group" aria-label={t("activeFiltersLabel")}>
              {activeFilters.map(chip => (
                <span key={chip.key} className="filterChip">
                  {chip.label}
                  <button
                    type="button"
                    aria-label={t("removeFilter", { label: chip.label })}
                    onClick={chip.remove}
                  >
                    <X size={11} aria-hidden="true" />
                  </button>
                </span>
              ))}
              {activeFilters.length > 1 && (
                <button type="button" className="clearAllFilters" onClick={clearFilters}>
                  {t("clearAll")}
                </button>
              )}
            </div>
          )}

          {loading && items.length === 0 ? <div className="buyerCatalogSkeleton" aria-label={t("loadingPortal")} aria-busy="true">{Array.from({ length: 8 }, (_, index) => <div className="buyerProductSkeleton" key={index}><i /><span /><span /><b /></div>)}</div> : null}
          {errorMessage && !loading ? <p className="errorMessage">{t(errorMessage)}</p> : null}

          {!loading && items.length > 0 ? (
            <div className="productGrid">
              {items.map(product => renderProductCard(product))}
            </div>
          ) : !loading && !errorMessage ? (
            <div className="empty">
              <Search aria-hidden="true" /><h3>{t("noProducts")}</h3><p>{t("tryAnother")}</p>
              <button type="button" onClick={clearFilters}>{t("clearFilters")}</button>
            </div>
          ) : null}

          {items.length > 0 && (
            hasMore ? (
              <button
                className="loadMore"
                onClick={() => {
                  if (nextCursor) {
                    void loadCatalog(nextCursor, false);
                  }
                }}
                disabled={loading}
              >
                {t("loadMore", { count: formatNumber(Math.max(totalCount - items.length, 0)) })}
              </button>
            ) : (
              <p className="showingAll">{t("showingAll", { count: formatNumber(items.length) })}</p>
            )
          )}
        </div>
      </section>
    </>
  );
}
