import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { List } from "react-window";
import type { CatalogListResponse, Product } from "@alphatrade/shared";
import { IconButton, localizeCategory, useLanguage } from "@alphatrade/shared";
import type { RowComponentProps } from "react-window";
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

type CatalogRowProps = {
  items: Product[];
  favorites: number[];
  getQuantity: (productId: number) => number;
  onProductClick: (product: Product) => void;
  addToCart: (productId: number) => void;
  decreaseFromCart: (productId: number) => void;
  onFavoriteToggle: (productId: number) => void;
  rowHeight: number;
};

const DEFAULT_CATEGORY = "All products";
const PAGE_SIZE = 24;
export function getCatalogRowHeight(gridColumns: number): number {
  if (gridColumns <= 1) return 520;
  if (gridColumns === 2) return 500;
  return 470;
}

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

function buildGridHeight(rows: number, rowHeight: number): number {
  if (rows <= 0) return 0;
  const estimate = rows * rowHeight;
  return Math.min(Math.max(estimate, 420), 920);
}

function getProductImage(product: Product): string {
  return product.images?.[0] ?? product.image ?? "";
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
  const [gridWidth, setGridWidth] = useState(0);
  const gridRef = useRef<HTMLDivElement | null>(null);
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
    const container = gridRef.current;
    if (!container || items.length === 0) return;
    const measure = () => setGridWidth(container.clientWidth);
    measure();
    if (typeof ResizeObserver === "undefined") {
      window.addEventListener("resize", measure);
      return () => window.removeEventListener("resize", measure);
    }
    const observer = new ResizeObserver(measure);
    observer.observe(container);
    return () => observer.disconnect();
  }, [items.length]);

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

  const gridColumns = useMemo(() => {
    if (gridWidth >= 1150) return 4;
    if (gridWidth >= 820) return 3;
    if (gridWidth >= 560) return 2;
    return 1;
  }, [gridWidth]);

  const rows = useMemo(() => Math.ceil(items.length / gridColumns), [items.length, gridColumns]);
  const rowHeight = useMemo(() => getCatalogRowHeight(gridColumns), [gridColumns]);
  const height = useMemo(() => buildGridHeight(rows, rowHeight), [rows, rowHeight]);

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

  const rowRenderer = useCallback(({
    index: rowIndex,
    style,
    ariaAttributes,
    items: rowItems,
    favorites: favoriteIds,
    getQuantity,
    onProductClick: clickProduct,
    addToCart,
    decreaseFromCart,
    onFavoriteToggle,
    rowHeight: activeRowHeight,
  }: RowComponentProps<CatalogRowProps>) => {
      const firstIndex = rowIndex * gridColumns;
      const rowItemsSlice = rowItems.slice(firstIndex, firstIndex + gridColumns);
      if (rowItemsSlice.length === 0) return null;

      return (
        <div
          {...ariaAttributes}
          className="catalogGridRow"
          style={{
            ...style,
            display: "flex",
            justifyContent: "flex-start",
            width: "100%",
            boxSizing: "border-box",
          }}
        >
          {rowItemsSlice.map((product) => {
            const isFavorite = favoriteIds.includes(product.id);
            const quantity = getQuantity(product.id);
            return (
              <article
                key={product.id}
                className="productCard"
                style={{
                  width: Math.max((gridWidth / gridColumns) - 10, 240),
                  height: activeRowHeight - 12,
                  boxSizing: "border-box",
                  margin: "6px",
                }}
              >
                <div className="productImage">
                  {getProductImage(product) ? (
                    <img src={getProductImage(product)} alt={product.name} width={640} height={480} loading="lazy" decoding="async" />
                  ) : (
                    <div className="productImagePlaceholder" aria-hidden="true" />
                  )}
                  <button
                    className="productImageAction"
                    type="button"
                    aria-label={`${t("viewDetails")}: ${product.name}`}
                    onClick={() => clickProduct(product)}
                  />
                  {product.badge && <span className={product.badge.toLowerCase().includes("off") ? "sale badge" : "badge"}>{product.badge}</span>}
                  <IconButton
                    className={isFavorite ? "favorite active" : "favorite"}
                    label={`${t("favorite")}: ${product.name}`}
                    icon={<Heart size={18} />}
                    aria-pressed={isFavorite}
                    onClick={(event) => {
                      event.stopPropagation();
                      onFavoriteToggle(product.id);
                    }}
                  />
                  <div className="quickAdd">
                    <button type="button" onClick={() => addToCart(product.id)}><Plus size={15} aria-hidden="true" /> {t("addToCart")}</button>
                  </div>
                </div>
                <div className="productInfo">
                  <span className="productCategory">{localizeCategory(product.category, language)}</span>
                  <h3><button className="productTitle" type="button" onClick={() => clickProduct(product)}>{product.name}</button></h3>
                  <button className="productViewDetails" type="button" onClick={() => clickProduct(product)}>{t("viewDetails")} <ChevronRight size={14} aria-hidden="true" /></button>
                  <p>{product.pack}</p>
                  <div className="stock"><i /> {t("inStock")} - {formatNumber(product.stock)} {t("cases")}</div>
                  <div className="priceRow">
                    <div>
                      <b>{formatCurrency(product.price)}</b>
                      {product.oldPrice && <del>{formatCurrency(product.oldPrice)}</del>}
                      <small>{t("perCase")}</small>
                    </div>
                    {quantity ? (
                      <div className="stepper">
                        <IconButton className="stepperControl" label={t("decreaseProductAction", { name: product.name })} icon={<Minus size={15} />} onClick={() => decreaseFromCart(product.id)} />
                        <b>{quantity}</b>
                        <IconButton className="stepperControl" label={t("increaseProductAction", { name: product.name })} icon={<Plus size={15} />} onClick={() => addToCart(product.id)} />
                      </div>
                    ) : (
                      <button type="button" className="addButton" onClick={() => addToCart(product.id)}>
                        <Plus size={17} aria-hidden="true" /> {t("addToCart")}
                      </button>
                    )}
                  </div>
                <small className="minimum">
                  {t("minimumOrder", { count: formatNumber(product.min), unit: product.min === 1 ? t("case") : t("cases") })}
                </small>
              </div>
            </article>
          );
          })}
        </div>
      );
    },
    [gridColumns, gridWidth, getProductImage, localizeCategory, t, formatCurrency, formatNumber, rowHeight],
  );

  const toggleFavorite = useCallback((productId: number) => {
    setFavorites(current =>
      current.includes(productId) ? current.filter(value => value !== productId) : [...current, productId],
    );
  }, []);

  return (
    <>
      <div className="breadcrumbs"><span>{t("overview")}</span><ChevronRight size={14} aria-hidden="true" /><b>{t("tradeCatalog")}</b></div>

      <section className="hero">
        <div>
          <span className="eyebrow">{t("wholesaleMarketplace")}</span>
          <h1>{t("stockBusiness")}<br /><em>{t("growConfidence")}</em></h1>
          <p>{t("marketplaceDesc")}</p>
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

          {loading && items.length === 0 ? <div className="buyerCatalogSkeleton" aria-label={t("loadingPortal")} aria-busy="true">{Array.from({ length: 8 }, (_, index) => <div className="buyerProductSkeleton" key={index}><i /><span /><span /><b /></div>)}</div> : null}
          {errorMessage && !loading ? <p className="errorMessage">{t(errorMessage)}</p> : null}
          {!loading && items.length > 0 ? (
            <div ref={gridRef}>
              {gridWidth > 0 ? (
                <List
                  className="catalogGrid"
                  rowCount={rows}
                  rowHeight={rowHeight}
                  style={{ height: height || 420, width: gridWidth }}
                  rowComponent={rowRenderer}
                  rowProps={{
                    items,
                    favorites,
                    onProductClick,
                    addToCart: add,
                    decreaseFromCart: decrease,
                    getQuantity: getProductQty,
                    onFavoriteToggle: toggleFavorite,
                    rowHeight,
                  }}
                />
              ) : <div className="empty" aria-live="polite">{t("loadingPortal")}</div>}
            </div>
          ) : !loading ? (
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
