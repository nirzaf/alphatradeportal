import { useEffect, useState, useMemo } from "react";
import type { Product } from "@alphatrade/shared";
import { localizeCategory, useLanguage } from "@alphatrade/shared";
import { useCart } from "@/contexts/CartContext";
import {
  ChevronRight, ChevronDown, Heart, Minus, PackageCheck,
  Plus, Search, SlidersHorizontal, Truck, X,
} from "lucide-react";

type Props = {
  products: Product[];
  categories: string[];
  onProductClick: (p: Product) => void;
  onDeliveryPolicy: () => void;
  onSupplierAssurance: () => void;
  searchQuery: string;
  setSearchQuery: (query: string) => void;
};

export default function CatalogView({ products, categories, onProductClick, onDeliveryPolicy, onSupplierAssurance, searchQuery, setSearchQuery }: Props) {
  const { add, decrease, items: cart, getProductQty } = useCart();
  const { t, language, formatCurrency, formatNumber } = useLanguage();
  const queryState = useMemo(() => {
    const params = new URLSearchParams(window.location.search);
    return { category: params.get("category") ?? "All products", sort: params.get("sort") ?? "Featured", inStock: params.get("stock") === "1", offers: params.get("offers") === "1" };
  }, []);
  const [category, setCategoryState] = useState(queryState.category);
  const [sort, setSortState] = useState(queryState.sort);
  const [inStockOnly, setInStockOnlyState] = useState(queryState.inStock);
  const [specialOffersOnly, setSpecialOffersOnlyState] = useState(queryState.offers);
  const [favorites, setFavorites] = useState<number[]>([]);
  const [mobileFilters, setMobileFilters] = useState(false);
  const [visibleCount, setVisibleCount] = useState(8);
  const availableCategories = useMemo(() => {
    const source = categories.length > 0 ? categories : products.map(product => product.category);
    return ["All products", ...Array.from(new Set(source.filter(Boolean)))];
  }, [categories, products]);

  function updateCatalogQuery(updates: Record<string, string | undefined>) {
    const params = new URLSearchParams(window.location.search);
    Object.entries(updates).forEach(([key, value]) => value ? params.set(key, value) : params.delete(key));
    const query = params.toString();
    window.history.replaceState(null, "", `${window.location.pathname}${query ? `?${query}` : ""}`);
  }

  function setCategory(value: string) { setCategoryState(value); updateCatalogQuery({ category: value === "All products" ? undefined : value }); }
  function setSort(value: string) { setSortState(value); updateCatalogQuery({ sort: value === "Featured" ? undefined : value }); }
  function setInStockOnly(value: boolean) { setInStockOnlyState(value); updateCatalogQuery({ stock: value ? "1" : undefined }); }
  function setSpecialOffersOnly(value: boolean) { setSpecialOffersOnlyState(value); updateCatalogQuery({ offers: value ? "1" : undefined }); }

  useEffect(() => { setVisibleCount(8); }, [category, sort, inStockOnly, specialOffersOnly, searchQuery]);

  const visible = useMemo(() => {
    const result = products.filter(p =>
      (category === "All products" || p.category === category) &&
      p.name.toLowerCase().includes(searchQuery.toLowerCase()) &&
      (!inStockOnly || p.stock > 0) &&
      (!specialOffersOnly || Boolean(p.oldPrice || (p.badge && p.badge.toLowerCase().includes("off"))))
    );
    return [...result].sort((a, b) =>
      sort === "Price: low to high" ? a.price - b.price :
      sort === "Price: high to low" ? b.price - a.price : 0
    );
  }, [products, searchQuery, category, sort, inStockOnly, specialOffersOnly]);

  const displayed = useMemo(() => visible.slice(0, visibleCount), [visible, visibleCount]);
  const inStockProducts = useMemo(() => products.filter(product => product.stock > 0).length, [products]);
  const categoryCount = Math.max(availableCategories.length - 1, 0);

  return (
    <>
      <div className="breadcrumbs"><span>{t("overview")}</span><ChevronRight size={14} aria-hidden="true" /><b>{t("tradeCatalog")}</b></div>

      <section className="hero">
        <div>
          <span className="eyebrow">{t("wholesaleMarketplace")}</span>
          <h1>{t("stockBusiness")}<br /><em>{t("growConfidence")}</em></h1>
          <p>{t("marketplaceDesc")}</p>
          <div className="heroStats">
            <span><b>{formatNumber(products.length)}</b><small>{t("products")}</small></span>
            <span><b>{formatNumber(inStockProducts)}</b><small>{t("inStock")}</small></span>
            <span><b>{formatNumber(categoryCount)}</b><small>{t("categories")}</small></span>
          </div>
          <div className="heroActions">
            <button className="heroLink" type="button" onClick={onSupplierAssurance}>
              <PackageCheck size={17} aria-hidden="true" /> {t("verifiedSuppliers")}
            </button>
          </div>
        </div>
      </section>

      <section className="catalog">
        <aside className={mobileFilters ? "show" : ""}>
          <div className="asideTitle"><h3>{t("categories")}</h3><button type="button" aria-label={t("close")} onClick={() => setMobileFilters(false)}><X aria-hidden="true" /></button></div>
          <div className="categoryList">
            {availableCategories.map(c => (
              <button key={c} className={category === c ? "active" : ""} onClick={() => { setCategory(c); setMobileFilters(false); }}>
                <span>{localizeCategory(c, language)}</span>
                <small>{c === "All products" ? products.length : products.filter(p => p.category === c).length}</small>
              </button>
            ))}
          </div>
          <div className="filterGroup">
            <h3>{t("availability")}</h3>
            <label><input type="checkbox" checked={inStockOnly} onChange={e => setInStockOnly(e.target.checked)} /> {t("inStock")} <small>{formatNumber(products.filter(p => p.stock > 0).length)}</small></label>
            <label><input type="checkbox" checked={specialOffersOnly} onChange={e => setSpecialOffersOnly(e.target.checked)} /> {t("specialOffers")} <small>{formatNumber(products.filter(p => Boolean(p.oldPrice || (p.badge && p.badge.toLowerCase().includes("off")))).length)}</small></label>
          </div>
          <div className="buyerCard">
            <Truck size={23} aria-hidden="true" /><b>{t("freeDelivery")}</b><p>{t("overAmount", { amount: formatCurrency(50000) })}</p>
            <button className="textLink" onClick={onDeliveryPolicy}>{t("viewDeliveryPolicy")} <ChevronRight size={14} aria-hidden="true" /></button>
          </div>
        </aside>

        <div className="productArea">
          <div className="catalogHead">
            <div>
              <span>{t("tradeCatalog")}</span>
              <h2>{localizeCategory(category, language)}</h2>
              <p>{visible.length === products.length ? t("availableProducts", { count: formatNumber(visible.length) }) : t("matchingProducts", { count: formatNumber(visible.length) })}</p>
            </div>
            <div className="sortControls">
              <button className="filterButton" onClick={() => setMobileFilters(true)}><SlidersHorizontal size={17} aria-hidden="true" /> {t("filters")}</button>
              <label>{t("sortBy")} <select aria-label={t("sortBy")} value={sort} onChange={e => setSort(e.target.value)}>
                <option value="Featured">{t("featured")}</option><option value="Price: low to high">{t("priceLowHigh")}</option><option value="Price: high to low">{t("priceHighLow")}</option>
              </select></label>
            </div>
          </div>

          {displayed.length > 0 ? (
              <div className="productGrid">
              {displayed.map(p => (
                <article className="productCard" key={p.id}>
                  <div className="productImage">
                    {(p.images?.[0] ?? p.image) ? <img src={p.images?.[0] ?? p.image ?? ""} alt={p.name} width={640} height={480} loading="lazy" decoding="async" /> : <div className="productImagePlaceholder" aria-hidden="true" />}
                    <button className="productImageAction" type="button" aria-label={`${t("viewDetails")}: ${p.name}`} onClick={() => onProductClick(p)} />
                    {p.badge && <span className={p.badge.includes("off") ? "sale badge" : "badge"}>{p.badge}</span>}
                    <button type="button" className={favorites.includes(p.id) ? "favorite active" : "favorite"} aria-label={`${t("favorite")}: ${p.name}`} aria-pressed={favorites.includes(p.id)} onClick={e => { e.stopPropagation(); setFavorites(f => f.includes(p.id) ? f.filter(x => x !== p.id) : [...f, p.id]); }}>
                      <Heart size={18} aria-hidden="true" />
                    </button>
                    <div className="quickAdd"><button type="button" onClick={() => add(p.id)}><Plus size={15} aria-hidden="true" /> {t("addToCart")}</button></div>
                  </div>
                  <div className="productInfo">
                    <span className="productCategory">{localizeCategory(p.category, language)}</span>
                    <h3><button className="productTitle" type="button" onClick={() => onProductClick(p)}>{p.name}</button></h3>
                    <button className="productViewDetails" type="button" onClick={() => onProductClick(p)}>{t("viewDetails")} <ChevronRight size={14} aria-hidden="true" /></button>
                    <p>{p.pack}</p>
                    <div className="stock"><i /> {t("inStock")} - {formatNumber(p.stock)} {t("cases")}</div>
                    <div className="priceRow">
                      <div><b>{formatCurrency(p.price)}</b>{p.oldPrice && <del>{formatCurrency(p.oldPrice)}</del>}<small>{t("perCase")}</small></div>
                      {getProductQty(p.id) ? (
                        <div className="stepper">
                          <button type="button" aria-label={`${t("decrease")} ${p.name}`} onClick={() => decrease(p.id)}><Minus size={15} aria-hidden="true" /></button>
                          <b>{getProductQty(p.id)}</b>
                          <button type="button" aria-label={`${t("add")} ${p.name}`} onClick={() => add(p.id)}><Plus size={15} aria-hidden="true" /></button>
                        </div>
                      ) : (
                        <button type="button" className="addButton" onClick={() => add(p.id)}><Plus size={17} aria-hidden="true" /> {t("add")}</button>
                      )}
                    </div>
                    <small className="minimum">{t("minimumOrder", { count: formatNumber(p.min), unit: p.min === 1 ? t("case") : t("cases") })}</small>
                  </div>
                </article>
              ))}
            </div>
          ) : (
            <div className="empty">
              <Search aria-hidden="true" /><h3>{t("noProducts")}</h3><p>{t("tryAnother")}</p>
              <button onClick={() => { setSearchQuery(""); setCategory("All products"); setInStockOnly(false); setSpecialOffersOnly(false); }}>{t("clearFilters")}</button>
            </div>
          )}
          {visible.length > displayed.length ? (
            <button className="loadMore" onClick={() => setVisibleCount(c => c + 4)}>{t("loadMore", { count: formatNumber(visible.length - displayed.length) })}</button>
          ) : (
              <p className="showingAll">{t("showingAll", { count: formatNumber(visible.length) })}</p>
          )}
        </div>
      </section>
    </>
  );
}
