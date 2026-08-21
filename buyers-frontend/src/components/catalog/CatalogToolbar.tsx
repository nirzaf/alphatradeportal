import React from "react";
import { useLanguage, localizeCategory } from "@alphatrade/shared";
import { SlidersHorizontal, ChevronDown } from "lucide-react";

export interface CatalogToolbarProps {
  category: string;
  totalCount: number;
  itemsCount: number;
  sort: "Featured" | "Price: low to high" | "Price: high to low";
  onSortChange: (
    sort: "Featured" | "Price: low to high" | "Price: high to low",
  ) => void;
  onOpenMobileFilters: () => void;
}

export function CatalogToolbar({
  category,
  totalCount,
  itemsCount,
  sort,
  onSortChange,
  onOpenMobileFilters,
}: CatalogToolbarProps) {
  const { t, language, formatNumber } = useLanguage();

  return (
    <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-4">
      <div>
        <span className="text-[11px] font-extrabold uppercase tracking-wider text-brand">
          {t("tradeCatalog")}
        </span>
        <h2 className="font-display font-extrabold text-2xl sm:text-3xl text-slate-900 tracking-tight mt-0.5">
          {localizeCategory(category, language)}
        </h2>
        <p className="text-xs text-slate-500 font-medium mt-0.5">
          {totalCount === itemsCount
            ? t("availableProducts", { count: formatNumber(totalCount) })
            : t("matchingProducts", { count: formatNumber(totalCount) })}
        </p>
      </div>

      <div className="flex items-center gap-3 self-end sm:self-auto w-full sm:w-auto justify-between sm:justify-end">
        {/* Mobile Filter Button */}
        <button
          type="button"
          onClick={onOpenMobileFilters}
          className="flex min-h-11 lg:hidden items-center gap-2 px-3.5 py-2 text-xs font-bold text-slate-700 bg-white hover:bg-slate-50 active:bg-slate-100 border border-border rounded-xl shadow-2xs transition-[background-color,border-color,color,box-shadow] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
        >
          <SlidersHorizontal size={16} aria-hidden="true" />
          <span>{t("filters")}</span>
        </button>

        {/* Sort Select Dropdown */}
        <div className="flex items-center gap-2">
          <label
            htmlFor="catalog-sort"
            className="text-xs text-slate-500 font-medium whitespace-nowrap"
          >
            {t("sortBy")}
          </label>
          <div className="relative">
            <select
              id="catalog-sort"
              aria-label={t("sortBy")}
              value={sort}
              onChange={(e) =>
                onSortChange(
                  e.target.value as
                    "Featured" | "Price: low to high" | "Price: high to low",
                )
              }
              className="min-h-11 pl-3 pr-8 py-1.5 text-xs font-bold text-slate-700 bg-white border border-border rounded-xl appearance-none shadow-2xs cursor-pointer focus:outline-none focus:border-brand focus:ring-2 focus:ring-brand-soft"
            >
              <option value="Featured">{t("featured")}</option>
              <option value="Price: low to high">{t("priceLowHigh")}</option>
              <option value="Price: high to low">{t("priceHighLow")}</option>
            </select>
            <div className="absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none text-slate-400">
              <ChevronDown size={14} aria-hidden="true" />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
