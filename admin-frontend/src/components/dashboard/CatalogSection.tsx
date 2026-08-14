import { IconButton, Pagination, ResponsiveTable, localizeCategory, useLanguage } from "@alphatrade/shared";
import type { AdminProductDetail } from "@/api/catalog";
import { Archive, ArchiveRestore, Image, Package, Pencil, Plus, Search, SlidersHorizontal, X } from "lucide-react";

type Props = { products: AdminProductDetail[]; categories: string[]; loading: boolean; error: string; page: number; totalCount: number; search: string; category: string; inStock: boolean; activity: "active" | "archived" | "all"; onSearch: (value: string) => void; onCategory: (value: string) => void; onStock: (value: boolean) => void; onActivity: (value: "active" | "archived" | "all") => void; onClearFilters: () => void; onPage: (page: number) => void; onManageCategories: () => void; onAddProduct: () => void; onOpenProduct: (product: AdminProductDetail) => void; onEditProduct: (product: AdminProductDetail) => void; onStatus: (product: AdminProductDetail, active: boolean) => void };

export default function CatalogSection({ products, categories, loading, error, page, totalCount, search, category, inStock, activity, onSearch, onCategory, onStock, onActivity, onClearFilters, onPage, onManageCategories, onAddProduct, onOpenProduct, onEditProduct, onStatus }: Props) {
  const { t, language, formatCurrency, formatNumber } = useLanguage();
  const hasFilters = Boolean(search.trim() || category || inStock || activity !== "active");
  const pageStart = totalCount === 0 ? 0 : (page - 1) * 10 + 1;
  const pageEnd = Math.min(page * 10, totalCount);

  function imageUrlsFor(product: AdminProductDetail) {
    return Array.from(new Set([...(product.images ?? []), product.image].filter((url): url is string => Boolean(url))));
  }

  return <div className="listPage catalogPage">
    <div className="pageToolbar">
      <div><span className="dashEyebrow">{t("adminConsole")}</span><h1>{t("catalogManagement")}</h1><p>{t("catalogManagementDesc")}</p></div>
      <div className="toolbarActions"><button className="secondaryAction" type="button" onClick={onManageCategories}>{t("manageCategories")}</button><button className="catalogActions" type="button" onClick={onAddProduct}><Plus size={15} aria-hidden="true" /> {t("saveProduct")}</button></div>
    </div>
    <section className="catalogSummary" aria-live="polite">
      <div className="catalogSummaryIcon" aria-hidden="true"><Image size={20} /></div>
      <div><strong>{t("paginationShowing", { start: pageStart, end: pageEnd, total: totalCount })}</strong><span>{hasFilters ? t("clearFilters") : t("catalogManagementDesc")}</span></div>
    </section>
    <section className="panel listPanel">
      {error && <div className="apiError catalogError" role="alert">{error}</div>}
      <div className="listToolbar catalogToolbar">
        <div className="catalogSearchGroup"><label className="listSearch"><Search size={16} aria-hidden="true" /><span className="srOnly">{t("searchCatalog")}</span><input name="catalog-search" value={search} onChange={event => onSearch(event.target.value)} placeholder={t("searchCatalog")} autoComplete="off" spellCheck={false} /></label>{search && <IconButton className="clearSearchButton" label={t("clearSearch")} icon={<X size={15} />} onClick={() => onSearch("")} />}</div>
        <select name="catalog-category" value={category} onChange={event => onCategory(event.target.value)} aria-label={t("filterByCategory")}><option value="">{t("allCategories")}</option>{categories.map(item => <option key={item} value={item}>{localizeCategory(item, language)}</option>)}</select>
        <label className="checkFilter"><input type="checkbox" checked={inStock} onChange={event => onStock(event.target.checked)} /> {t("inStockOnly")}</label>
        <select name="catalog-activity" value={activity} onChange={event => onActivity(event.target.value as Props["activity"])} aria-label={t("productActivityFilter")}><option value="active">{t("activeProducts")}</option><option value="archived">{t("archivedProducts")}</option><option value="all">{t("allProducts")}</option></select>
      </div>
      <div className="catalogFilterSummary" aria-live="polite">
        <span className="catalogFilterLabel"><SlidersHorizontal size={15} aria-hidden="true" /> {hasFilters ? t("filters") : t("allProducts")}</span>
        {category && <button type="button" className="filterChip" onClick={() => onCategory("")}>{localizeCategory(category, language)} <X size={12} aria-hidden="true" /></button>}
        {inStock && <button type="button" className="filterChip" onClick={() => onStock(false)}>{t("inStockOnly")} <X size={12} aria-hidden="true" /></button>}
        {activity !== "active" && <button type="button" className="filterChip" onClick={() => onActivity("active")}>{activity === "archived" ? t("archivedProducts") : t("allProducts")} <X size={12} aria-hidden="true" /></button>}
        {search && <button type="button" className="filterChip" onClick={() => onSearch("")}>“{search}” <X size={12} aria-hidden="true" /></button>}
        {hasFilters && <button type="button" className="clearCatalogFilters" onClick={onClearFilters}>{t("clearFilters")}</button>}
      </div>
      <ResponsiveTable<AdminProductDetail> caption={t("catalogManagement")} loading={loading} loadingLabel={t("loadingCatalog")} rows={products} getRowKey={product => product.id} onRowActivate={onOpenProduct} getRowLabel={product => t("openProductDetailsAction", { name: product.name })} empty={<div className="catalogEmptyState"><span className="catalogEmptyIcon" aria-hidden="true"><Package size={24} /></span><h3>{t("noCatalogProducts")}</h3><p>{t("tryAnother")}</p><div className="emptyStateActions">{hasFilters && <button type="button" className="secondaryAction" onClick={onClearFilters}>{t("clearFilters")}</button>}<button type="button" className="catalogActions" onClick={onAddProduct}><Plus size={15} aria-hidden="true" /> {t("saveProduct")}</button></div></div>} columns={[{ key: "name", label: t("productName"), render: product => { const images = imageUrlsFor(product); return <div className="catalogProductCell"><span className="catalogImageCluster" aria-hidden="true">{images.slice(0, 3).map(url => <span className="catalogProductThumb" key={url}><img src={url} alt="" width={56} height={56} loading="lazy" decoding="async" /></span>)}{!images.length && <span className="catalogProductThumb"><Package size={19} /></span>}{images.length > 3 && <span className="catalogImageCount">+{images.length - 3}</span>}</span><span className="primaryCell"><button type="button" className="tableRowLink" onClick={() => onOpenProduct(product)}>{product.name}</button><small className="tableSubtext">{product.sku} · {product.pack}</small></span></div>; } }, { key: "category", label: t("category"), render: product => localizeCategory(product.category, language) }, { key: "price", label: t("price"), render: product => <span className="catalogNumeric">{formatCurrency(product.price)}</span> }, { key: "stock", label: t("stock"), render: product => <span className="catalogNumeric">{formatNumber(product.stock)}</span> }, { key: "status", label: t("status"), render: product => <span className={`dataStatus catalogStatus ${product.active ? product.stock > 0 ? "active" : "low-stock" : "disabled"}`}>{product.active ? product.stock > 0 ? t("active") : t("outOfStock") : t("archived")}</span> }, { key: "actions", label: t("actions"), className: "actionsCell", render: product => <div className="tableActions"><IconButton className="approve" label={t("edit")} tooltip={t("editProductAction", { name: product.name })} icon={<Pencil size={15} />} onClick={() => onEditProduct(product)} /><IconButton className={product.active ? "reject" : "approve"} variant={product.active ? "danger" : "success"} label={product.active ? t("archive") : t("restore")} tooltip={product.active ? t("archiveProductAction", { name: product.name }) : t("restoreProductAction", { name: product.name })} icon={product.active ? <Archive size={15} /> : <ArchiveRestore size={15} />} onClick={() => onStatus(product, !product.active)} /></div> }]} /><Pagination page={page} pageSize={10} totalCount={totalCount} disabled={loading} onPageChange={onPage} />
    </section>
  </div>;
}
