import { PermissionGate } from "@alphatrade/shared";
import {
  IconButton,
  Pagination,
  ResponsiveTable,
  categoryPathLabel,
  sellingUnitLabel,
  useLanguage,
  useEffectiveAccess,
} from "@alphatrade/shared";
import { getAccessTokenClaims } from "@alphatrade/shared/auth";
import { useEffect, useRef, useState } from "react";
import { downloadCatalog } from "@/api/catalog";
import type { AdminProductDetail } from "@/api/catalog";
import { Link, useLocation } from "react-router-dom";
import {
  Archive,
  ArchiveRestore,
  Download,
  Image,
  Package,
  Pencil,
  Plus,
  Search,
  SlidersHorizontal,
  X,
} from "lucide-react";
import CatalogMobileCard from "./CatalogMobileCard";

type Props = {
  products: AdminProductDetail[];
  categories: string[];
  categoryHierarchy?: import("@alphatrade/shared").CategoryHierarchyNode[];
  loading: boolean;
  error: string;
  notice: string;
  page: number;
  totalCount: number;
  search: string;
  category: string;
  inStock: boolean;
  activity: "active" | "archived" | "all";
  onSearch: (value: string) => void;
  onCategory: (value: string) => void;
  onStock: (value: boolean) => void;
  onActivity: (value: "active" | "archived" | "all") => void;
  onClearFilters: () => void;
  onPage: (page: number) => void;
  onManageCategories: () => void;
  onAddProduct: () => void;
  onImport?: () => void;
  selectedProductIds?: ReadonlySet<string>;
  onToggleSelection?: (product: AdminProductDetail, selected: boolean) => void;
  onClearSelection?: () => void;
  onBulkEdit?: () => void;
  selectionLocked?: boolean;
  onOpenProduct: (product: AdminProductDetail) => void;
  onPromoteProduct?: (product: AdminProductDetail) => void;
  onEditProduct: (product: AdminProductDetail) => void;
  onStatus: (product: AdminProductDetail, active: boolean) => void;
};

export default function CatalogSection({
  products,
  categories,
  categoryHierarchy,
  loading,
  error,
  notice,
  page,
  totalCount,
  search,
  category,
  inStock,
  activity,
  onSearch,
  onCategory,
  onStock,
  onActivity,
  onClearFilters,
  onPage,
  onManageCategories,
  onAddProduct,
  onImport,
  selectedProductIds,
  onToggleSelection,
  onClearSelection,
  onBulkEdit,
  selectionLocked,
  onOpenProduct,
  onEditProduct,
  onPromoteProduct,
  onStatus,
}: Props) {
  const { t, language, formatCurrency, formatNumber } = useLanguage();
  const promoteAction = (product: AdminProductDetail) =>
    onPromoteProduct && product.active && (product.image || product.images?.length) ? (
      <button
        type="button"
        onClick={() => onPromoteProduct(product)}
        className="min-h-11 rounded-lg px-2 text-xs font-semibold text-brand underline focus-visible:ring-2 focus-visible:ring-brand"
      >
        {t("marketingStartPromotion")}
      </button>
    ) : undefined;
  const access = useEffectiveAccess();
  const supportSession = Boolean(getAccessTokenClaims().support_session_id);
  const canDownload = access.state === "ready" && access.can("catalog.read") && !supportSession;
  const downloadContext = `${access.principalKey}:${canDownload}`;
  const currentContext = useRef(downloadContext);
  currentContext.current = downloadContext;
  const controller = useRef<AbortController | null>(null);
  const [downloadState, setDownloadState] = useState<{
    context: string;
    status: "idle" | "pending" | "error" | "start-error";
  }>({ context: downloadContext, status: "idle" });
  const downloading =
    downloadState.context === downloadContext && downloadState.status === "pending";
  const downloadError =
    downloadState.context === downloadContext && downloadState.status === "error";
  const downloadStartError =
    downloadState.context === downloadContext && downloadState.status === "start-error";
  useEffect(
    () => () => {
      controller.current?.abort();
      controller.current = null;
    },
    [downloadContext],
  );

  async function exportCatalog() {
    if (!canDownload || controller.current) return;
    const request = new AbortController();
    const context = downloadContext;
    controller.current = request;
    setDownloadState({ context, status: "pending" });
    let fileRetrieved = false;
    try {
      const file = await downloadCatalog(request.signal);
      fileRetrieved = true;
      if (request.signal.aborted || currentContext.current !== context) return;
      const createdUrl = URL.createObjectURL(file.blob);
      try {
        const link = document.createElement("a");
        link.href = createdUrl;
        link.download = "catalog.csv";
        document.body.appendChild(link);
        try {
          link.click();
        } finally {
          link.remove();
        }
      } finally {
        setTimeout(() => URL.revokeObjectURL(createdUrl), 0);
      }
    } catch {
      if (!request.signal.aborted && currentContext.current === context)
        setDownloadState({ context, status: fileRetrieved ? "start-error" : "error" });
      return;
    } finally {
      if (controller.current === request) controller.current = null;
    }
    if (!request.signal.aborted && currentContext.current === context)
      setDownloadState({ context, status: "idle" });
  }
  const location = useLocation();
  const hasFilters = Boolean(search.trim() || category || inStock || activity !== "active");
  const pageStart = totalCount === 0 ? 0 : (page - 1) * 10 + 1;
  const pageEnd = Math.min(page * 10, totalCount);

  function selectionControl(product: AdminProductDetail) {
    const selected = selectedProductIds?.has(String(product.id)) ?? false;
    const eligible =
      Number.isSafeInteger(product.id) && product.id > 0 && Boolean(product.updatedAt);
    return (
      <label className="inline-flex min-h-11 min-w-11 items-center justify-center">
        <input
          type="checkbox"
          className="size-5 rounded text-brand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
          aria-label={t("bulkSelectProduct", { name: product.name })}
          title={eligible ? undefined : t("bulkSelectionUnavailable")}
          disabled={
            selectionLocked || !eligible || (!selected && (selectedProductIds?.size ?? 0) >= 500)
          }
          checked={selected}
          onChange={(event) => onToggleSelection?.(product, event.target.checked)}
        />
      </label>
    );
  }

  function imageUrlsFor(product: AdminProductDetail) {
    return Array.from(
      new Set(
        [...(product.images ?? []), product.image].filter((url): url is string => Boolean(url)),
      ),
    );
  }

  function productDetailsHref(productId: number) {
    const params = new URLSearchParams(location.search);
    params.set("section", "catalog");
    params.set("productId", String(productId));
    params.delete("reviewImageId");
    params.delete("reviewIntent");
    return `${location.pathname}?${params.toString()}`;
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <span className="block text-xs font-extrabold tracking-[0.14em] uppercase text-brand-dark mb-1">
            {t("adminConsole")}
          </span>
          <h1 className="font-display font-extrabold text-2xl sm:text-3xl text-ink tracking-tight">
            {t("catalogManagement")}
          </h1>
          <p className="text-sm text-slate-600 mt-1">{t("catalogManagementDesc")}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          {canDownload && (
            <button
              type="button"
              onClick={exportCatalog}
              disabled={downloading}
              title={t("catalogDownloadAllHint")}
              className="min-h-11 rounded-xl border border-slate-200 bg-white px-4 text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-brand"
            >
              <Download size={15} aria-hidden="true" className="inline mr-1" />
              {t(downloading ? "catalogDownloading" : "catalogDownload")}
            </button>
          )}
          {onBulkEdit && (
            <button
              type="button"
              className="min-h-11 rounded-xl border border-slate-200 bg-white px-4 text-xs font-bold text-slate-700 disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-brand"
              disabled={!selectedProductIds?.size}
              onClick={onBulkEdit}
            >
              {t("bulkEditSelected")}
            </button>
          )}
          {onImport && (
            <button
              className="min-h-11 rounded-xl border border-slate-200 bg-white px-4 text-xs font-bold text-slate-700 hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-brand"
              type="button"
              onClick={onImport}
            >
              {t("catalogImport")}
            </button>
          )}
          <PermissionGate permission="categories.write">
            <button
              className="min-h-11 px-4 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-bold text-xs flex items-center justify-center transition-colors cursor-pointer"
              type="button"
              onClick={onManageCategories}
            >
              {t("manageCategories")}
            </button>
          </PermissionGate>
          <PermissionGate
            anyOf={["catalog.write", "catalog.prices.write", "inventory.adjust", "media.write"]}
          >
            <button
              className="min-h-11 px-4 rounded-xl bg-brand text-white hover:bg-brand-dark font-bold text-xs flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
              type="button"
              onClick={onAddProduct}
            >
              <Plus size={15} aria-hidden="true" /> {t("saveProduct")}
            </button>
          </PermissionGate>
        </div>
      </div>

      {downloadError && (
        <p role="alert" className="text-sm text-red-700">
          {t("catalogDownloadError")}
        </p>
      )}
      {downloadStartError && (
        <p role="alert" className="text-sm text-red-700">
          {t("catalogDownloadStartFailed")}
        </p>
      )}

      {onToggleSelection && (
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <span role="status">
            {t("bulkSelectedCount", { count: selectedProductIds?.size ?? 0 })}
          </span>
          {(selectedProductIds?.size ?? 0) > 0 && (
            <button
              type="button"
              className="min-h-11 font-semibold text-brand-dark underline disabled:opacity-50"
              disabled={selectionLocked}
              onClick={onClearSelection}
            >
              {t("bulkClearSelection")}
            </button>
          )}
          {selectionLocked && <span>{t("bulkLocked")}</span>}
          {products.some(
            (product) => !Number.isSafeInteger(product.id) || product.id <= 0 || !product.updatedAt,
          ) && <span>{t("bulkSelectionUnavailable")}</span>}
        </div>
      )}

      <section
        className="flex items-center gap-3 p-4 rounded-2xl border border-slate-200 bg-white shadow-xs"
        aria-live="polite"
      >
        <div
          className="size-10 rounded-xl bg-brand-soft text-brand-dark grid place-items-center shrink-0"
          aria-hidden="true"
        >
          <Image size={20} />
        </div>
        <div>
          <strong className="block text-sm font-bold text-ink">
            {t("paginationShowing", { start: pageStart, end: pageEnd, total: totalCount })}
          </strong>
          <span className="text-xs text-slate-500">
            {hasFilters ? t("clearFilters") : t("catalogManagementDesc")}
          </span>
        </div>
      </section>

      <section className="rounded-2xl border border-slate-200 bg-white shadow-xs overflow-hidden">
        {error && (
          <div
            className="p-3 m-4 rounded-xl border border-red-200 bg-red-50 text-red-700 text-xs"
            role="alert"
          >
            {error}
          </div>
        )}
        {notice && (
          <div
            className="p-3 m-4 rounded-xl border border-emerald-200 bg-emerald-50 text-emerald-700 text-xs font-semibold"
            role="status"
          >
            {notice}
          </div>
        )}
        <div className="flex flex-wrap items-center gap-3 p-4 sm:p-5 border-b border-slate-100">
          <div className="relative flex-1 min-w-[220px] flex items-center h-10 px-3 rounded-xl border border-slate-200 bg-slate-50/50 focus-within:bg-white focus-within:border-brand focus-within:ring-2 focus-within:ring-brand/20 transition-colors">
            <Search size={16} className="text-slate-400 shrink-0" aria-hidden="true" />
            <label htmlFor="catalog-search" className="sr-only">
              {t("searchCatalog")}
            </label>
            <input
              id="catalog-search"
              name="catalog-search"
              value={search}
              onChange={(event) => onSearch(event.target.value)}
              placeholder={t("searchCatalog")}
              autoComplete="off"
              spellCheck={false}
              className="w-full bg-transparent border-0 outline-none text-xs text-ink px-2"
            />
            {search && (
              <IconButton
                className="size-11 rounded-lg"
                label={t("clearSearch")}
                icon={<X size={16} />}
                onClick={() => onSearch("")}
              />
            )}
          </div>
          <select
            name="catalog-category"
            value={category}
            onChange={(event) => onCategory(event.target.value)}
            aria-label={t("filterByCategory")}
            className="h-11 px-3 rounded-xl border border-slate-200 bg-slate-50/50 text-xs font-semibold text-slate-700 focus-visible:bg-white focus-visible:border-brand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
          >
            <option value="">{t("allCategories")}</option>
            {categories.map((item) => (
              <option key={item} value={item}>
                {categoryPathLabel(item, language, categoryHierarchy)}
              </option>
            ))}
          </select>
          <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              name="in-stock-only"
              checked={inStock}
              onChange={(event) => onStock(event.target.checked)}
              className="rounded text-brand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
            />{" "}
            {t("inStockOnly")}
          </label>
          <select
            name="catalog-activity"
            value={activity}
            onChange={(event) => onActivity(event.target.value as Props["activity"])}
            aria-label={t("productActivityFilter")}
            className="h-11 px-3 rounded-xl border border-slate-200 bg-slate-50/50 text-xs font-semibold text-slate-700 focus-visible:bg-white focus-visible:border-brand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
          >
            <option value="active">{t("activeProducts")}</option>
            <option value="archived">{t("archivedProducts")}</option>
            <option value="all">{t("allProducts")}</option>
          </select>
        </div>

        <div
          className="flex items-center gap-2 flex-wrap px-4 py-3 bg-slate-50/60 border-b border-slate-100 text-xs"
          aria-live="polite"
        >
          <span className="inline-flex items-center gap-1.5 font-bold text-slate-600 mr-1">
            <SlidersHorizontal size={14} aria-hidden="true" />{" "}
            {hasFilters ? t("filters") : t("allProducts")}
          </span>
          {category && (
            <button
              type="button"
              className="inline-flex min-h-11 items-center gap-1 px-2.5 py-1 rounded-full bg-brand-soft text-brand-dark text-xs font-bold border border-brand/20 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
              onClick={() => onCategory("")}
            >
              {categoryPathLabel(category, language, categoryHierarchy)}{" "}
              <X size={12} aria-hidden="true" />
            </button>
          )}
          {inStock && (
            <button
              type="button"
              className="inline-flex min-h-11 items-center gap-1 px-2.5 py-1 rounded-full bg-brand-soft text-brand-dark text-xs font-bold border border-brand/20 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
              onClick={() => onStock(false)}
            >
              {t("inStockOnly")} <X size={12} aria-hidden="true" />
            </button>
          )}
          {activity !== "active" && (
            <button
              type="button"
              className="inline-flex min-h-11 items-center gap-1 px-2.5 py-1 rounded-full bg-brand-soft text-brand-dark text-xs font-bold border border-brand/20 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
              onClick={() => onActivity("active")}
            >
              {activity === "archived" ? t("archivedProducts") : t("allProducts")}{" "}
              <X size={12} aria-hidden="true" />
            </button>
          )}
          {search && (
            <button
              type="button"
              className="inline-flex min-h-11 items-center gap-1 px-2.5 py-1 rounded-full bg-brand-soft text-brand-dark text-xs font-bold border border-brand/20 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
              onClick={() => onSearch("")}
            >
              “{search}” <X size={12} aria-hidden="true" />
            </button>
          )}
          {hasFilters && (
            <button
              type="button"
              className="text-xs font-bold text-slate-500 hover:text-brand cursor-pointer underline ml-2"
              onClick={onClearFilters}
            >
              {t("clearFilters")}
            </button>
          )}
        </div>

        <div className="max-tablet:hidden">
          <ResponsiveTable<AdminProductDetail>
            caption={t("catalogManagement")}
            loading={loading}
            loadingLabel={t("loadingCatalog")}
            rows={products}
            getRowKey={(product) => product.id}
            empty={
              <div className="py-12 text-center">
                <span
                  className="size-12 rounded-2xl bg-slate-100 text-slate-400 grid place-items-center mx-auto mb-3"
                  aria-hidden="true"
                >
                  <Package size={24} />
                </span>
                <h3 className="font-display font-bold text-base text-ink mb-1">
                  {t("noCatalogProducts")}
                </h3>
                <p className="text-xs text-slate-500 mb-4">{t("tryAnother")}</p>
                <div className="flex items-center justify-center gap-2.5">
                  {hasFilters && (
                    <button
                      type="button"
                      className="min-h-11 px-3.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-bold text-xs cursor-pointer"
                      onClick={onClearFilters}
                    >
                      {t("clearFilters")}
                    </button>
                  )}
                  <PermissionGate
                    anyOf={[
                      "catalog.write",
                      "catalog.prices.write",
                      "inventory.adjust",
                      "media.write",
                    ]}
                  >
                    <button
                      type="button"
                      className="min-h-11 px-3.5 rounded-xl bg-brand text-white hover:bg-brand-dark font-bold text-xs flex items-center gap-1.5 cursor-pointer"
                      onClick={onAddProduct}
                    >
                      <Plus size={15} aria-hidden="true" /> {t("saveProduct")}
                    </button>
                  </PermissionGate>
                </div>
              </div>
            }
            columns={[
              ...(onToggleSelection
                ? [{ key: "select", label: t("bulkSelect"), render: selectionControl }]
                : []),
              {
                key: "name",
                label: t("productName"),
                render: (product) => {
                  const images = imageUrlsFor(product);
                  return (
                    <div className="flex items-center gap-3">
                      <div className="flex items-center shrink-0" aria-hidden="true">
                        {images.slice(0, 3).map((url, idx) => (
                          <span
                            key={url}
                            className={`size-10 rounded-lg overflow-hidden border-2 border-white shadow-2xs bg-slate-100 flex items-center justify-center shrink-0 ${idx > 0 ? "-ml-3" : ""}`}
                          >
                            <img
                              src={url}
                              alt=""
                              className="size-full object-cover"
                              width={80}
                              height={80}
                              loading="lazy"
                              decoding="async"
                            />
                          </span>
                        ))}
                        {!images.length && (
                          <span className="size-10 rounded-lg border border-slate-200 bg-slate-100 text-slate-400 grid place-items-center shrink-0">
                            <Package size={18} />
                          </span>
                        )}
                        {images.length > 3 && (
                          <span className="size-6 rounded-full bg-slate-900 text-white font-bold text-[10px] grid place-items-center shrink-0 -ml-2 border border-white z-10">
                            +{images.length - 3}
                          </span>
                        )}
                      </div>
                      <div className="min-w-0">
                        <Link
                          to={productDetailsHref(product.id)}
                          aria-label={t("openProductDetailsAction", { name: product.name })}
                          className="font-bold text-ink text-xs text-left hover:text-brand hover:underline block truncate max-w-[240px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand rounded"
                        >
                          {product.name}
                        </Link>
                        <small className="block text-[11px] text-slate-500 truncate">
                          {product.sku} · {product.pack}
                        </small>
                      </div>
                    </div>
                  );
                },
              },
              {
                key: "category",
                label: t("category"),
                render: (product) => (
                  <span className="text-xs text-slate-600 font-medium">
                    {categoryPathLabel(product.category, language, categoryHierarchy)}
                  </span>
                ),
              },
              {
                key: "price",
                label: t("price"),
                render: (product) => (
                  <span className="text-xs font-bold text-ink tabular-nums">
                    {formatCurrency(product.price)} /{" "}
                    {sellingUnitLabel(
                      product.priceUnit,
                      product.piecesPerUnit,
                      product.customUnitLabel,
                      t,
                      formatNumber,
                    )}
                  </span>
                ),
              },
              {
                key: "stock",
                label: t("stock"),
                render: (product) => (
                  <span className="text-xs font-semibold tabular-nums text-slate-700">
                    {formatNumber(product.stock)}
                  </span>
                ),
              },
              {
                key: "status",
                label: t("status"),
                render: (product) => {
                  const badgeClass = product.active
                    ? product.stock > 0
                      ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                      : "bg-amber-50 text-amber-700 border-amber-200"
                    : "bg-slate-100 text-slate-600 border-slate-200";
                  const label = product.active
                    ? product.stock > 0
                      ? t("active")
                      : t("outOfStock")
                    : t("archived");
                  return (
                    <span
                      className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${badgeClass}`}
                    >
                      {label}
                    </span>
                  );
                },
              },
              {
                key: "actions",
                label: t("actions"),
                render: (product) => (
                  <div className="flex flex-wrap items-center gap-1.5">
                    {promoteAction(product)}
                    <PermissionGate
                      anyOf={[
                        "catalog.write",
                        "catalog.prices.write",
                        "inventory.adjust",
                        "inventory.alerts.manage",
                        "media.write",
                      ]}
                    >
                      <IconButton
                        className="size-11 rounded-xl"
                        label={t("edit")}
                        tooltip={t("editProductAction", { name: product.name })}
                        icon={<Pencil size={14} />}
                        onClick={() => onEditProduct(product)}
                      />
                    </PermissionGate>
                    <PermissionGate
                      anyOf={[
                        "catalog.write",
                        "catalog.prices.write",
                        "inventory.adjust",
                        "media.write",
                      ]}
                    >
                      <IconButton
                        className="size-11 rounded-xl"
                        variant={product.active ? "danger" : "success"}
                        label={product.active ? t("archive") : t("restore")}
                        tooltip={
                          product.active
                            ? t("archiveProductAction", { name: product.name })
                            : t("restoreProductAction", { name: product.name })
                        }
                        icon={product.active ? <Archive size={14} /> : <ArchiveRestore size={14} />}
                        onClick={() => onStatus(product, !product.active)}
                      />
                    </PermissionGate>
                  </div>
                ),
              },
            ]}
          />
        </div>
        <div className="hidden max-tablet:block p-3" aria-label={t("catalogManagement")}>
          {loading ? (
            <div className="grid gap-3" role="status" aria-live="polite">
              <span className="sr-only">{t("loadingCatalog")}</span>
              {Array.from({ length: 4 }, (_, index) => (
                <div
                  key={index}
                  className="h-48 animate-pulse rounded-xl border border-slate-200 bg-slate-100"
                  aria-hidden="true"
                />
              ))}
            </div>
          ) : products.length ? (
            <div className="grid gap-3">
              {products.map((product) => (
                <CatalogMobileCard
                  key={product.id}
                  product={product}
                  promotion={promoteAction(product)}
                  onOpen={onOpenProduct}
                  onEdit={onEditProduct}
                  onStatus={onStatus}
                  selection={onToggleSelection ? selectionControl(product) : undefined}
                />
              ))}
            </div>
          ) : (
            <div className="min-h-[120px] py-8 text-center">
              <Package size={24} className="mx-auto mb-2 text-slate-400" aria-hidden="true" />
              <h3 className="font-display font-bold text-base text-ink">
                {t("noCatalogProducts")}
              </h3>
              <p className="mt-1 text-xs text-slate-500">{t("tryAnother")}</p>
            </div>
          )}
        </div>
        <Pagination
          page={page}
          pageSize={10}
          totalCount={totalCount}
          disabled={loading}
          onPageChange={onPage}
        />
      </section>
    </div>
  );
}
