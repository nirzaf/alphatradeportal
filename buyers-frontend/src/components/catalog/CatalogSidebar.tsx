import { useEffect, useState } from "react";
import { Dialog, IconButton, useLanguage, localizeCategory, cn } from "@alphatrade/shared";
import type { BusinessContent, CategoryHierarchyNode } from "@alphatrade/shared";
import { ChevronRight, Heart, PanelLeftClose, PanelLeftOpen, Store, Truck } from "lucide-react";

export interface CatalogSidebarProps {
  categories: string[];
  categoryHierarchy?: CategoryHierarchyNode[];
  categoryCounts: Record<string, number>;
  selectedCategory: string;
  totalCount: number;
  favoritesCount?: number;
  onSelectCategory: (cat: string) => void;
  inStockOnly: boolean;
  onToggleInStockOnly: (val: boolean) => void;
  inStockCount: number;
  specialOffersOnly: boolean;
  onToggleSpecialOffersOnly: (val: boolean) => void;
  offerCount: number;
  onDeliveryPolicy: () => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  collapsed: boolean;
  onToggleCollapsed: () => void;
  businessContent: BusinessContent;
}

export function CatalogSidebar({
  categories,
  categoryHierarchy = [],
  categoryCounts,
  selectedCategory,
  totalCount,
  favoritesCount = 0,
  onSelectCategory,
  inStockOnly,
  onToggleInStockOnly,
  inStockCount,
  specialOffersOnly,
  onToggleSpecialOffersOnly,
  offerCount,
  onDeliveryPolicy,
  mobileOpen,
  onCloseMobile,
  collapsed,
  onToggleCollapsed,
  businessContent,
}: CatalogSidebarProps) {
  const { t, language, formatCurrency, formatNumber } = useLanguage();

  const [expanded, setExpanded] = useState<Set<number>>(new Set());
  useEffect(() => {
    const ancestors =
      categoryHierarchy.find((node) => node.name === selectedCategory)?.ancestorIds ?? [];
    if (ancestors.length)
      setExpanded((current) =>
        ancestors.every((id) => current.has(id)) ? current : new Set([...current, ...ancestors]),
      );
  }, [selectedCategory, categoryHierarchy]);
  const hierarchyByName = new Map(categoryHierarchy.map((node) => [node.name, node]));
  const uniqueCategories = Array.from(
    new Set([
      "All products",
      "Favourites",
      ...(categoryHierarchy.length
        ? categoryHierarchy
            .filter((node) => (node.ancestorIds ?? []).every((id) => expanded.has(id)))
            .map((node) => node.name)
        : categories),
      ...Object.keys(categoryCounts).filter((c) => c !== "Favourites" && !hierarchyByName.has(c)),
    ]),
  );

  function sidebarBody(isMobile = false) {
    const showCollapsedShortcuts = collapsed && !isMobile;
    return (
      <>
        {/* Collapsed Shortcut Buttons */}
        {showCollapsedShortcuts && (
          <div className="flex flex-col items-center gap-2 mt-2">
            <IconButton
              label={t("allProducts")}
              icon={<Store size={18} />}
              className={cn(
                "size-10 rounded-xl transition-[background-color,color,box-shadow]",
                selectedCategory === "All products"
                  ? "bg-brand text-white shadow-xs"
                  : "text-slate-500 hover:bg-slate-100 hover:text-slate-900",
              )}
              onClick={() => onSelectCategory("All products")}
            />
            <IconButton
              label={`${t("favourites")} (${favoritesCount})`}
              icon={
                <Heart
                  size={18}
                  className={
                    selectedCategory === "Favourites"
                      ? "fill-white text-white"
                      : "fill-brand text-brand"
                  }
                />
              }
              className={cn(
                "size-10 rounded-xl transition-[background-color,color,box-shadow] relative",
                selectedCategory === "Favourites"
                  ? "bg-brand text-white shadow-xs"
                  : "text-brand hover:bg-brand-soft",
              )}
              onClick={() => onSelectCategory("Favourites")}
            />
          </div>
        )}

        {/* Sidebar Body */}
        {!showCollapsedShortcuts && (
          <div className="flex min-w-0 flex-col gap-5">
            {/* Category Navigation */}
            <div className="flex min-w-0 flex-col gap-0.5">
              {uniqueCategories.map((category) => {
                const isAll = category === "All products";
                const isFavourites = category === "Favourites";
                const count = isAll
                  ? categoryHierarchy.length && Object.keys(categoryCounts).length
                    ? categoryHierarchy
                        .filter((node) => (node.depth ?? 1) === 1)
                        .reduce((sum, node) => sum + (categoryCounts[node.name] ?? 0), 0)
                    : totalCount
                  : isFavourites
                    ? favoritesCount
                    : categoryCounts[category] || 0;
                const isSelected = selectedCategory === category;

                const node = hierarchyByName.get(category);
                const hasChildren =
                  node && categoryHierarchy.some((child) => child.parentId === node.id);
                return (
                  <div
                    key={category}
                    className="flex min-w-0 items-center gap-1"
                    style={{ marginInlineStart: ((node?.depth ?? 1) - 1) * 8 }}
                  >
                    {hasChildren && (
                      <IconButton
                        label={t("categoryExpand", {
                          name: localizeCategory(category, language, node.localized),
                        })}
                        aria-expanded={expanded.has(node.id)}
                        icon={
                          <ChevronRight
                            size={16}
                            className={expanded.has(node.id) ? "rotate-90" : ""}
                          />
                        }
                        onClick={() =>
                          setExpanded((current) => {
                            const next = new Set(current);
                            if (next.has(node.id)) next.delete(node.id);
                            else next.add(node.id);
                            return next;
                          })
                        }
                      />
                    )}
                    <button
                      key={category}
                      type="button"
                      onClick={() => {
                        onSelectCategory(category);
                        if (isMobile) onCloseMobile();
                      }}
                      className={cn(
                        "group flex min-h-11 min-w-0 flex-1 items-center justify-between gap-2 rounded-xl px-3 py-2 text-left font-sans text-xs transition-[background-color,color,border-color] cursor-pointer",
                        isSelected
                          ? "bg-brand-soft text-brand-dark font-bold border-l-3 border-brand"
                          : "text-slate-600 hover:bg-slate-100 hover:text-slate-900",
                      )}
                    >
                      <span className="flex min-w-0 flex-1 items-center gap-2">
                        {isFavourites && (
                          <Heart
                            size={13}
                            className={cn(
                              "shrink-0 transition-colors",
                              isSelected
                                ? "fill-brand text-brand"
                                : "text-slate-400 group-hover:text-brand",
                            )}
                            aria-hidden="true"
                          />
                        )}
                        <span
                          className="min-w-0 flex-1 truncate"
                          title={localizeCategory(category, language, node?.localized)}
                        >
                          {localizeCategory(category, language, node?.localized)}
                        </span>
                      </span>
                      <span
                        className={cn(
                          "shrink-0 pl-1 text-[11px] tabular-nums font-semibold",
                          isSelected ? "text-brand font-bold" : "text-slate-400",
                        )}
                      >
                        {formatNumber(count)}
                      </span>
                    </button>
                  </div>
                );
              })}
            </div>

            {/* Availability Filter Group */}
            <div className="pt-4 border-t border-border flex flex-col gap-2.5">
              <h3 className="font-display font-bold text-xs uppercase tracking-wider text-slate-500">
                {t("availability")}
              </h3>

              <label className="flex items-center justify-between text-xs text-slate-700 font-medium cursor-pointer select-none hover:text-slate-900">
                <span className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={inStockOnly}
                    onChange={(e) => onToggleInStockOnly(e.target.checked)}
                    className="size-4 rounded-md accent-brand cursor-pointer"
                  />
                  <span>{t("inStock")}</span>
                </span>
                <span className="text-[11px] text-slate-400 tabular-nums">
                  {formatNumber(inStockCount)}
                </span>
              </label>

              <label className="flex items-center justify-between text-xs text-slate-700 font-medium cursor-pointer select-none hover:text-slate-900">
                <span className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={specialOffersOnly}
                    onChange={(e) => onToggleSpecialOffersOnly(e.target.checked)}
                    className="size-4 rounded-md accent-brand cursor-pointer"
                  />
                  <span>{t("specialOffers")}</span>
                </span>
                <span className="text-[11px] text-slate-400 tabular-nums">
                  {formatNumber(offerCount)}
                </span>
              </label>
            </div>

            {/* Free Delivery Promo Card */}
            <div className="p-3.5 bg-brand-soft/70 rounded-xl border border-brand/15 flex flex-col gap-1.5 mt-2">
              <div className="flex items-center gap-2 text-brand font-bold text-xs">
                <Truck size={17} aria-hidden="true" />
                <span>{t("freeDelivery")}</span>
              </div>
              <p className="text-[11px] text-slate-600 leading-snug">
                {t("overAmount", {
                  amount: formatCurrency(businessContent.delivery_free_threshold),
                })}
              </p>
              <button
                type="button"
                onClick={onDeliveryPolicy}
                className="inline-flex min-h-11 items-center gap-1 text-[11px] font-bold text-brand hover:text-brand-dark transition-colors cursor-pointer mt-1"
              >
                <span>{t("viewDeliveryPolicy")}</span>
                <ChevronRight size={13} aria-hidden="true" />
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return (
    <>
      {mobileOpen && (
        <Dialog
          variant="drawer"
          kicker={t("tradeCatalog")}
          title={t("categories")}
          closeLabel={t("closeFilters")}
          onClose={onCloseMobile}
          className="!left-0 !right-auto !w-[min(340px,88vw)] !max-w-[340px]"
          contentClassName="p-5"
        >
          {sidebarBody(true)}
        </Dialog>
      )}

      <aside
        className={cn(
          "hidden bg-surface rounded-2xl border border-border transition-[transform,box-shadow] duration-200 overscroll-contain lg:block",
          collapsed ? "lg:w-16 lg:p-2" : "lg:w-[230px] lg:p-4",
        )}
        aria-label={t("categories")}
      >
        <div className="flex items-center justify-between pb-3 border-b border-border mb-3">
          {!collapsed && (
            <h3 className="font-display font-bold text-sm text-slate-900 tracking-tight">
              {t("categories")}
            </h3>
          )}
          <div className="flex items-center mx-auto">
            <IconButton
              label={collapsed ? t("expandFilters") : t("collapseFilters")}
              icon={collapsed ? <PanelLeftOpen size={18} /> : <PanelLeftClose size={18} />}
              aria-expanded={!collapsed}
              className="size-8 text-slate-500 hover:text-slate-900 bg-transparent hover:bg-slate-100 rounded-lg"
              onClick={onToggleCollapsed}
            />
          </div>
        </div>
        {sidebarBody()}
      </aside>
    </>
  );
}
