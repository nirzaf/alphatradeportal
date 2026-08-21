import React from "react";
import {
  IconButton,
  useLanguage,
  localizeCategory,
  cn,
} from "@alphatrade/shared";
import type { BusinessContent } from "@alphatrade/shared";
import {
  ChevronRight,
  Heart,
  PanelLeftClose,
  PanelLeftOpen,
  Store,
  Truck,
  X,
} from "lucide-react";

export interface CatalogSidebarProps {
  categories: string[];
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

  React.useEffect(() => {
    if (!mobileOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onCloseMobile();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [mobileOpen, onCloseMobile]);

  const uniqueCategories = Array.from(
    new Set([
      "All products",
      "Favourites",
      ...categories,
      ...Object.keys(categoryCounts).filter((c) => c !== "Favourites"),
    ]),
  );

  return (
    <>
      {/* Mobile Backdrop Scrim */}
      {mobileOpen && (
        <div
          className="fixed inset-0 bg-slate-950/40 backdrop-blur-xs z-50 lg:hidden transition-opacity"
          onClick={onCloseMobile}
          aria-hidden="true"
        />
      )}

      {/* Aside Container */}
      <aside
        className={cn(
          "bg-surface rounded-2xl border border-border transition-[transform,box-shadow] duration-200 overscroll-contain",
          // Mobile Sheet styling
          "fixed top-0 bottom-0 left-0 z-50 w-[min(340px,88vw)] p-5 overflow-y-auto shadow-2xl lg:shadow-none",
          "lg:static lg:w-auto lg:p-4 lg:z-auto",
          mobileOpen ? "translate-x-0" : "-translate-x-full max-lg:hidden lg:translate-x-0",
          collapsed ? "lg:w-16 lg:p-2" : "lg:w-[230px]",
        )}
      >
        {/* Header / Collapse Bar */}
        <div className="flex items-center justify-between pb-3 border-b border-border mb-3">
          {!collapsed && (
            <h3 className="font-display font-bold text-sm text-slate-900 tracking-tight">
              {t("categories")}
            </h3>
          )}

          {/* Desktop Toggle Button */}
          <div className="hidden lg:flex items-center mx-auto">
            <IconButton
              label={collapsed ? t("expandFilters") : t("collapseFilters")}
              icon={
                collapsed ? (
                  <PanelLeftOpen size={18} />
                ) : (
                  <PanelLeftClose size={18} />
                )
              }
              aria-expanded={!collapsed}
              className="size-8 text-slate-500 hover:text-slate-900 bg-transparent hover:bg-slate-100 rounded-lg"
              onClick={onToggleCollapsed}
            />
          </div>

          {/* Mobile Close Button */}
          <div className="flex lg:hidden">
            <IconButton
              label={t("closeFilters")}
              icon={<X size={18} />}
              className="size-11 text-slate-500 hover:text-slate-900 bg-slate-100 hover:bg-slate-200 rounded-full"
              onClick={onCloseMobile}
            />
          </div>
        </div>

        {/* Collapsed Shortcut Buttons */}
        {collapsed && (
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
        {!collapsed && (
          <div className="flex flex-col gap-5">
            {/* Category Navigation */}
            <div className="flex flex-col gap-0.5">
              {uniqueCategories.map((category) => {
                const isAll = category === "All products";
                const isFavourites = category === "Favourites";
                const count = isAll
                  ? totalCount
                  : isFavourites
                    ? favoritesCount
                    : categoryCounts[category] || 0;
                const isSelected = selectedCategory === category;

                return (
                  <button
                    key={category}
                    type="button"
                    onClick={() => {
                      onSelectCategory(category);
                      onCloseMobile();
                    }}
                    className={cn(
                      "flex min-h-11 items-center justify-between w-full px-3 py-2 text-xs font-sans rounded-xl transition-[background-color,color,border-color] text-left cursor-pointer group",
                      isSelected
                        ? "bg-brand-soft text-brand-dark font-bold border-l-3 border-brand"
                        : "text-slate-600 hover:bg-slate-100 hover:text-slate-900",
                    )}
                  >
                    <span className="truncate pr-2 flex items-center gap-2">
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
                      <span>{localizeCategory(category, language)}</span>
                    </span>
                    <span
                      className={cn(
                        "text-[11px] tabular-nums font-semibold shrink-0",
                        isSelected ? "text-brand font-bold" : "text-slate-400",
                      )}
                    >
                      {formatNumber(count)}
                    </span>
                  </button>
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
                    onChange={(e) =>
                      onToggleSpecialOffersOnly(e.target.checked)
                    }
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
                  amount: formatCurrency(
                    businessContent.delivery_free_threshold,
                  ),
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
      </aside>
    </>
  );
}
