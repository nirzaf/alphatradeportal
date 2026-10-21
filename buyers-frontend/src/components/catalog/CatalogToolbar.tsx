import React from "react";
import type { CategoryHierarchyNode } from "@alphatrade/shared";
import { IconButton, useLanguage, categoryPathLabel } from "@alphatrade/shared";
import { SlidersHorizontal, ChevronDown, Search, X } from "lucide-react";
import { sortCategoriesByProductCount } from "./categoryOrdering";

export interface CatalogToolbarProps {
  category: string;
  totalCount: number | null;
  isLoading?: boolean;
  itemsCount: number;
  searchQuery: string;
  onSearchChange: (query: string) => void;
  sort: "Featured" | "Price: low to high" | "Price: high to low";
  onSortChange: (sort: "Featured" | "Price: low to high" | "Price: high to low") => void;
  onOpenMobileFilters: () => void;
  activeFilterCount?: number;
  categories?: string[];
  categoryHierarchy?: CategoryHierarchyNode[];
  categoryCounts?: Record<string, number>;
  categoryCountsVisible?: boolean;
  favouritesCount?: number | null;
  onSelectCategory?: (category: string) => void;
  compactCategoryVisible?: boolean;
  resultsHeadingRef?: React.RefObject<HTMLHeadingElement | null>;
}

export function CatalogToolbar({
  category,
  totalCount,
  isLoading = false,
  itemsCount,
  searchQuery,
  onSearchChange,
  sort,
  onSortChange,
  onOpenMobileFilters,
  activeFilterCount = 0,
  categories = [],
  categoryHierarchy,
  categoryCounts = {},
  categoryCountsVisible = true,
  favouritesCount,
  onSelectCategory,
  compactCategoryVisible = false,
  resultsHeadingRef,
}: CatalogToolbarProps) {
  const { t, language, formatNumber } = useLanguage();
  const sortedCategories = sortCategoriesByProductCount(
    categories.filter((value) => !["All products", "Favourites"].includes(value)),
    (value) => value,
    categoryCounts,
    (value) => categoryPathLabel(value, language, categoryHierarchy),
    language,
  );

  return (
    <div className="sm:sticky sm:top-[69px] z-30 -mx-2 mb-3 flex min-w-0 flex-col gap-2 rounded-2xl bg-surface-subtle/95 px-2 py-2 backdrop-blur-md sm:mb-4 sm:gap-4 sm:py-3">
      <div className="flex min-w-0 flex-col items-start gap-1 sm:block">
        <span className="hidden sm:inline text-[11px] font-extrabold uppercase tracking-wider text-brand">
          {t("tradeCatalog")}
        </span>
        <h2
          ref={resultsHeadingRef}
          tabIndex={-1}
          className="mt-0.5 min-w-0 max-w-full whitespace-normal break-words font-display text-xl font-extrabold tracking-tight text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand sm:text-3xl"
        >
          {categoryPathLabel(category, language, categoryHierarchy)}
        </h2>
        <p className="text-xs text-slate-500 font-medium mt-0.5">
          {totalCount === null
            ? t(isLoading ? "loadingPortal" : "productCountUnavailable")
            : totalCount === itemsCount
              ? t("availableProducts", { count: formatNumber(totalCount) })
              : t("matchingProducts", { count: formatNumber(totalCount) })}
        </p>
      </div>

      {onSelectCategory && (
        <div
          className={`flex items-center gap-1.5 sm:gap-2 overflow-x-auto pb-1 ${compactCategoryVisible ? "lg:flex" : "lg:hidden"}`}
          aria-label={t("categories")}
        >
          {["All products", "Favourites", ...sortedCategories].map((value) => {
            const selected = category === value;
            const count = value === "Favourites" ? favouritesCount : categoryCounts[value];
            const showCount = value === "Favourites" ? count != null : categoryCountsVisible;
            return (
              <button
                key={value}
                type="button"
                aria-pressed={selected}
                onClick={() => onSelectCategory(value)}
                className={`min-h-11 shrink-0 rounded-full border px-3 sm:px-3.5 text-xs font-bold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand ${selected ? "border-brand bg-brand text-white" : "border-border bg-white text-slate-700 hover:border-brand/40 hover:bg-brand-soft"}`}
              >
                {value === "All products"
                  ? t("allProducts")
                  : value === "Favourites"
                    ? t("favourites")
                    : categoryPathLabel(value, language, categoryHierarchy)}
                {showCount && value !== "All products" && (
                  <span className="ml-1.5 inline-block min-w-6 text-right tabular-nums opacity-75">
                    {count != null
                      ? formatNumber(count)
                      : categoryCountsVisible
                        ? formatNumber(0)
                        : "—"}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      )}

      <div className="flex flex-col gap-2 sm:gap-3 sm:flex-row sm:items-center">
        <div className="relative min-w-0 flex-1 sm:max-w-[500px]">
          <label className="sr-only" htmlFor="catalog-search">
            {t("searchProducts")}
          </label>
          <Search
            size={18}
            className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400"
            aria-hidden="true"
          />
          <input
            id="catalog-search"
            name="catalog-search"
            type="search"
            value={searchQuery}
            onChange={(event) => onSearchChange(event.target.value)}
            placeholder={t("searchProducts")}
            autoComplete="off"
            spellCheck={false}
            className="min-h-11 w-full rounded-xl border border-border bg-white py-2 pl-10 pr-11 text-sm text-slate-900 shadow-2xs outline-none transition-[border-color,box-shadow] placeholder:text-slate-400 focus:border-brand focus:ring-2 focus:ring-brand-soft"
          />
          {searchQuery ? (
            <IconButton
              className="absolute right-1.5 top-1/2 size-8 -translate-y-1/2 rounded-lg text-slate-500 hover:bg-slate-100"
              label={t("clearSearch")}
              icon={<X size={15} />}
              onClick={() => onSearchChange("")}
            />
          ) : null}
        </div>

        <div className="flex w-full flex-row items-center gap-2 sm:gap-3 sm:w-auto sm:flex-row sm:items-center sm:justify-end">
          {/* Mobile Filter Button */}
          <button
            type="button"
            onClick={onOpenMobileFilters}
            aria-label={t("openFilters")}
            className="flex min-h-11 self-start shrink-0 lg:hidden items-center gap-2 px-3.5 py-2 text-xs font-bold text-slate-700 bg-white hover:bg-slate-50 active:bg-slate-100 border border-border rounded-xl shadow-2xs transition-[background-color,border-color,color,box-shadow] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
          >
            <SlidersHorizontal size={16} aria-hidden="true" />
            <span>
              {t("filters")}
              {activeFilterCount > 0 ? ` (${formatNumber(activeFilterCount)})` : ""}
            </span>
          </button>

          {/* Sort Select Dropdown */}
          <div className="flex min-w-0 flex-1 items-center gap-2 sm:flex-initial">
            <label
              htmlFor="catalog-sort"
              className="text-xs text-slate-500 font-medium whitespace-nowrap"
            >
              {t("sortBy")}
            </label>
            <div className="relative min-w-0 flex-1 sm:flex-initial">
              <select
                id="catalog-sort"
                aria-label={t("sortBy")}
                value={sort}
                onChange={(e) =>
                  onSortChange(
                    e.target.value as "Featured" | "Price: low to high" | "Price: high to low",
                  )
                }
                className="min-h-11 w-full min-w-0 pl-3 pr-8 py-1.5 text-xs font-bold text-slate-700 bg-white border border-border rounded-xl appearance-none shadow-2xs cursor-pointer focus:outline-none focus:border-brand focus:ring-2 focus:ring-brand-soft"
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
    </div>
  );
}
