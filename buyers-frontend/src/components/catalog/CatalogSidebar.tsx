import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  categoryPathLabel,
  Dialog,
  IconButton,
  localizeCategory,
  useLanguage,
  cn,
} from "@alphatrade/shared";
import type { CategoryHierarchyNode } from "@alphatrade/shared";
import { CategoryIcon } from "./CategoryIcon";
import { sortCategoriesByProductCount } from "./categoryOrdering";
import {
  ChevronRight,
  Heart,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  Store,
  Truck,
  X,
} from "lucide-react";

export interface CatalogSidebarProps {
  categories: string[];
  categoryHierarchy?: CategoryHierarchyNode[];
  categoryCounts: Record<string, number>;
  categoryCountsVisible?: boolean;
  selectedCategory: string;
  totalCount: number | null;
  onShowProducts?: () => void;
  onClearFilters?: () => void;
  favoritesCount?: number | null;
  onSelectCategory: (cat: string) => void;
  inStockOnly: boolean;
  onToggleInStockOnly: (val: boolean) => void;
  inStockCount: number | null;
  specialOffersOnly: boolean;
  onToggleSpecialOffersOnly: (val: boolean) => void;
  offerCount: number | null;
  onDeliveryPolicy: () => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  collapsed: boolean;
  onToggleCollapsed: () => void;
}

export function CatalogSidebar({
  categories,
  categoryHierarchy = [],
  categoryCounts,
  categoryCountsVisible = true,
  selectedCategory,
  totalCount,
  onShowProducts,
  onClearFilters,
  favoritesCount,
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
}: CatalogSidebarProps) {
  const { t, language, formatNumber } = useLanguage();
  const [expanded, setExpanded] = useState<Set<number>>(new Set());
  const [categorySearch, setCategorySearch] = useState("");
  const categoryListRef = useRef<HTMLElement>(null);
  const selectedCategoryRef = useRef<HTMLButtonElement>(null);
  const autoExpandedSelection = useRef("");
  const userSelectedCategory = useRef("");

  const hierarchyByName = new Map(categoryHierarchy.map((node) => [node.name, node]));
  const hierarchyById = new Map(categoryHierarchy.map((node) => [node.id, node]));
  const childrenByParentId = new Map<number | null, CategoryHierarchyNode[]>();
  for (const node of categoryHierarchy) {
    const parentId = node.parentId ?? null;
    const siblings = childrenByParentId.get(parentId) ?? [];
    siblings.push(node);
    childrenByParentId.set(parentId, siblings);
  }
  const categoryLabel = (name: string) =>
    localizeCategory(name, language, hierarchyByName.get(name)?.localized);
  const sortCategories = <T,>(items: readonly T[], getName: (item: T) => string) =>
    sortCategoriesByProductCount(items, getName, categoryCounts, categoryLabel, language);

  useEffect(() => {
    const ancestors =
      categoryHierarchy.find((node) => node.name === selectedCategory)?.ancestorIds ?? [];
    const selectionKey = `${selectedCategory}:${ancestors.join(",")}`;
    if (autoExpandedSelection.current === selectionKey) return;
    autoExpandedSelection.current = selectionKey;
    if (ancestors.length) {
      setExpanded((current) =>
        ancestors.every((id) => current.has(id)) ? current : new Set([...current, ...ancestors]),
      );
    }
  }, [selectedCategory, categoryHierarchy]);

  useEffect(() => {
    if (categorySearch.trim()) return;
    if (userSelectedCategory.current === selectedCategory) {
      userSelectedCategory.current = "";
      return;
    }
    const list = categoryListRef.current;
    const selected = selectedCategoryRef.current;
    if (!list || !selected || !list.contains(selected)) return;

    const listRect = list.getBoundingClientRect();
    const selectedRect = selected.getBoundingClientRect();
    const scrollable = list.scrollHeight > list.clientHeight;
    if (!scrollable) return;
    if (selectedRect.top < listRect.top) {
      list.scrollTop -= listRect.top - selectedRect.top;
    } else if (selectedRect.bottom > listRect.bottom) {
      list.scrollTop += selectedRect.bottom - listRect.bottom;
    }
  }, [selectedCategory, expanded, categorySearch]);

  const unlistedCategories = sortCategories(
    Object.keys(categoryCounts).filter(
      (name) => name !== "Favourites" && name !== "All products" && !hierarchyByName.has(name),
    ),
    (name) => name,
  );
  const allCategoryNames = Array.from(
    new Set([
      ...(categoryHierarchy.length ? categoryHierarchy.map((node) => node.name) : categories),
      ...unlistedCategories,
    ]),
  );
  const query = categorySearch.trim().toLocaleLowerCase(language);
  const matchesCategorySearch = (name: string) => {
    if (!query) return true;
    const node = hierarchyByName.get(name);
    const pathParts = node?.path?.length ? node.path : [name];
    const searchText = pathParts.flatMap((part) => {
      const pathNode = hierarchyByName.get(part);
      return [part, ...Object.values(pathNode?.localized ?? {})];
    });
    searchText.push(...Object.values(node?.localized ?? {}));
    return searchText.some((value) => value?.toLocaleLowerCase(language).includes(query));
  };
  const visibleCategoryNames = sortCategories(
    allCategoryNames.filter(matchesCategorySearch),
    (name) => name,
  );
  function selectCategory(category: string, isMobile: boolean, fromSearch = false) {
    if (!fromSearch) userSelectedCategory.current = category;
    if (fromSearch) {
      const ancestors = hierarchyByName.get(category)?.ancestorIds ?? [];
      if (ancestors.length) {
        setExpanded((current) => new Set([...current, ...ancestors]));
      }
      setCategorySearch("");
    }
    onSelectCategory(category);
    if (isMobile) (onShowProducts ?? onCloseMobile)();
  }

  function renderCategoryRow(
    category: string,
    isMobile: boolean,
    options: { node?: CategoryHierarchyNode; searchResult?: boolean } = {},
  ): ReactNode {
    const { node, searchResult = false } = options;
    const isSelected = selectedCategory === category;
    const categoryLabel = localizeCategory(category, language, node?.localized);
    const childCategories = node
      ? sortCategories(childrenByParentId.get(node.id) ?? [], (child) => child.name)
      : [];
    const hasChildren = childCategories.length > 0;
    const count = categoryCounts[category];
    const categoryAccessibilityLabel = [
      categoryLabel,
      searchResult && node
        ? categoryPathLabel(category, language, categoryHierarchy, node.localized)
        : undefined,
      categoryCountsVisible ? formatNumber(count ?? 0) : undefined,
    ]
      .filter((value): value is string => Boolean(value))
      .join(" ");

    return (
      <li key={node?.id ?? category} className="min-w-0">
        <div className="flex min-w-0 items-start gap-1">
          {!searchResult && hasChildren ? (
            <IconButton
              label={t("categoryExpand", { name: categoryLabel })}
              aria-expanded={expanded.has(node!.id)}
              icon={
                <ChevronRight
                  size={16}
                  className={cn("transition-transform", expanded.has(node!.id) && "rotate-90")}
                />
              }
              className="size-11 shrink-0 rounded-lg text-slate-500 hover:bg-slate-100"
              onClick={() =>
                setExpanded((current) => {
                  const next = new Set(current);
                  if (next.has(node!.id)) next.delete(node!.id);
                  else next.add(node!.id);
                  return next;
                })
              }
            />
          ) : (
            <span aria-hidden="true" className="grid size-11 shrink-0 place-items-center">
              {category !== "All products" && category !== "Favourites" && !node?.parentId && (
                <CategoryIcon name={category} className="size-6" />
              )}
            </span>
          )}
          <button
            ref={isSelected ? selectedCategoryRef : undefined}
            type="button"
            aria-pressed={isSelected}
            aria-label={categoryAccessibilityLabel}
            onClick={() => selectCategory(category, isMobile, searchResult)}
            className={cn(
              "group flex min-h-11 min-w-0 flex-1 items-start justify-between gap-2 rounded-xl border-l-3 px-3 py-2 text-left font-sans text-xs font-semibold transition-[background-color,color,border-color] cursor-pointer",
              isSelected
                ? "border-brand bg-brand-soft text-brand-dark"
                : "border-transparent text-slate-600 hover:bg-slate-100 hover:text-slate-900",
            )}
          >
            <span className="flex min-w-0 flex-1 items-start gap-2">
              {category === "Favourites" && (
                <Heart
                  size={13}
                  className={cn(
                    "mt-0.5 shrink-0 transition-colors",
                    isSelected ? "fill-brand text-brand" : "text-slate-400 group-hover:text-brand",
                  )}
                  aria-hidden="true"
                />
              )}
              <span
                title={categoryLabel}
                className="min-w-0 flex-1 whitespace-normal break-words leading-4"
              >
                {categoryLabel}
                {searchResult && node && (
                  <span className="mt-1 block font-normal leading-4 text-slate-500">
                    {categoryPathLabel(category, language, categoryHierarchy, node.localized)}
                  </span>
                )}
              </span>{" "}
            </span>
            <span
              className={cn(
                "min-w-8 shrink-0 pt-0.5 pl-1 text-right text-[11px] tabular-nums font-semibold",
                isSelected ? "text-brand font-bold" : "text-slate-400",
              )}
            >
              {categoryCountsVisible ? formatNumber(count ?? 0) : "—"}
            </span>
          </button>
        </div>
        {!searchResult && hasChildren && expanded.has(node!.id) && (
          <ul className="ml-2 border-l border-slate-100 pl-1.5">
            {childCategories.map((child) =>
              renderCategoryRow(child.name, isMobile, { node: child }),
            )}
          </ul>
        )}
      </li>
    );
  }

  function sidebarBody(isMobile = false) {
    const showCollapsedShortcuts = collapsed && !isMobile;
    if (showCollapsedShortcuts) {
      return (
        <div className="mt-2 flex flex-col items-center gap-2">
          <IconButton
            label={t("allProducts")}
            icon={<Store size={18} />}
            className={cn(
              "size-11 rounded-xl transition-[background-color,color,box-shadow]",
              selectedCategory === "All products"
                ? "bg-brand-btn text-white shadow-xs"
                : "text-slate-500 hover:bg-slate-100 hover:text-slate-900",
            )}
            onClick={() => selectCategory("All products", false)}
          />
          <IconButton
            label={
              favoritesCount == null ? t("favourites") : `${t("favourites")} (${favoritesCount})`
            }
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
              "size-11 rounded-xl transition-[background-color,color,box-shadow] relative",
              selectedCategory === "Favourites"
                ? "bg-brand-btn text-white shadow-xs"
                : "text-brand hover:bg-brand-soft",
            )}
            onClick={() => selectCategory("Favourites", false)}
          />
        </div>
      );
    }

    const availability = (
      <>
        <h3
          className={
            isMobile
              ? "sr-only"
              : "font-display text-xs font-bold uppercase tracking-wider text-slate-500"
          }
        >
          {t("availability")}
        </h3>
        <label
          className={cn(
            "flex min-h-11 cursor-pointer select-none items-center justify-between gap-2 text-xs font-medium text-slate-700 hover:text-slate-900",
            isMobile &&
              "rounded-xl border border-border px-3 has-checked:border-brand/30 has-checked:bg-brand-soft has-checked:text-brand-dark",
          )}
        >
          <span className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={inStockOnly}
              onChange={(event) => onToggleInStockOnly(event.target.checked)}
              className="size-4 rounded-md accent-brand cursor-pointer"
            />
            <span>{t("inStock")}</span>
          </span>
          {inStockCount !== null && (
            <span className="text-xs tabular-nums text-slate-600">
              {formatNumber(inStockCount)}
            </span>
          )}
        </label>
        <label
          className={cn(
            "flex min-h-11 cursor-pointer select-none items-center justify-between gap-2 text-xs font-medium text-slate-700 hover:text-slate-900",
            isMobile &&
              "rounded-xl border border-border px-3 has-checked:border-brand/30 has-checked:bg-brand-soft has-checked:text-brand-dark",
          )}
        >
          <span className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={specialOffersOnly}
              onChange={(event) => onToggleSpecialOffersOnly(event.target.checked)}
              className="size-4 rounded-md accent-brand cursor-pointer"
            />
            <span>{t("specialOffers")}</span>
          </span>
          {offerCount !== null && (
            <span className="text-xs tabular-nums text-slate-600">{formatNumber(offerCount)}</span>
          )}
        </label>
      </>
    );

    const rootCategories = sortCategories(
      categoryHierarchy.filter(
        (node) => node.parentId == null || !hierarchyById.has(node.parentId),
      ),
      (node) => node.name,
    );
    const searchResults = query
      ? visibleCategoryNames.map((name) => ({ name, node: hierarchyByName.get(name) }))
      : [];

    function renderTree(node: CategoryHierarchyNode): ReactNode {
      return renderCategoryRow(node.name, isMobile, { node });
    }

    const categoryRows = query
      ? searchResults.map(({ name, node }) =>
          renderCategoryRow(name, isMobile, { node, searchResult: true }),
        )
      : categoryHierarchy.length
        ? [
            ...rootCategories.map(renderTree),
            ...unlistedCategories.map((name) => renderCategoryRow(name, isMobile)),
          ]
        : visibleCategoryNames.map((name) => renderCategoryRow(name, isMobile));

    return (
      <div
        className={cn(
          "flex min-w-0 flex-col gap-3",
          !isMobile && "catalog-sidebar-content min-h-0 flex-1",
          isMobile && "gap-4",
        )}
      >
        <div className="flex shrink-0 flex-col gap-3">
          {isMobile && <div className="grid gap-1.5">{availability}</div>}
          <div className="relative">
            <Search
              size={16}
              className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
              aria-hidden="true"
            />
            <input
              type="search"
              aria-label={t("searchCategories")}
              placeholder={t("searchCategories")}
              value={categorySearch}
              onChange={(event) => setCategorySearch(event.target.value)}
              className="h-11 w-full min-w-0 rounded-xl border border-border bg-white pl-9 pr-10 text-sm text-slate-800 placeholder:text-slate-400 focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20"
            />
            {categorySearch && (
              <span className="absolute right-0 top-0">
                <IconButton
                  label={t("clearSearch")}
                  icon={<X size={15} />}
                  className="size-11 rounded-xl border-0 text-slate-500 hover:text-slate-900"
                  onClick={() => setCategorySearch("")}
                />
              </span>
            )}
          </div>

          <div className="flex flex-col gap-1.5">
            <button
              type="button"
              onClick={() => selectCategory("All products", isMobile)}
              className={cn(
                "flex min-h-11 min-w-0 items-center justify-between gap-2 rounded-xl px-3 py-2 text-left text-xs font-semibold transition-colors cursor-pointer",
                selectedCategory === "All products"
                  ? "bg-brand-btn text-white"
                  : "text-slate-600 hover:bg-slate-100",
              )}
            >
              <span className="flex min-w-0 items-center gap-2">
                <Store size={15} className="shrink-0" aria-hidden="true" />
                <span className="min-w-0 whitespace-normal">{t("allProducts")}</span>
              </span>
            </button>
            <button
              type="button"
              onClick={() => selectCategory("Favourites", isMobile)}
              className={cn(
                "flex min-h-11 min-w-0 items-center justify-between gap-2 rounded-xl px-3 py-2 text-left text-xs font-semibold transition-colors cursor-pointer",
                selectedCategory === "Favourites"
                  ? "bg-brand-btn text-white"
                  : "text-slate-600 hover:bg-slate-100",
              )}
            >
              <span className="flex min-w-0 items-center gap-2">
                <Heart
                  size={14}
                  className={cn("shrink-0", selectedCategory === "Favourites" && "fill-white")}
                  aria-hidden="true"
                />
                <span className="min-w-0 whitespace-normal">{t("favourites")}</span>
              </span>
              {favoritesCount != null && (
                <span className="shrink-0 tabular-nums">{formatNumber(favoritesCount)}</span>
              )}
            </button>
          </div>
        </div>

        <nav
          ref={categoryListRef}
          aria-label={t("categories")}
          className={cn("catalog-sidebar-category-list", isMobile && "min-w-0")}
        >
          {categoryRows.length ? (
            <ul className="flex min-w-0 flex-col gap-0.5">{categoryRows}</ul>
          ) : (
            <p className="px-3 py-4 text-sm text-slate-500" role="status">
              {t("noMatchingCategories")}
            </p>
          )}
        </nav>

        <div className="shrink-0 border-t border-border pt-3">
          <div className="flex flex-col gap-1.5">
            {!isMobile && availability}
            <button
              type="button"
              onClick={onDeliveryPolicy}
              className="inline-flex min-h-11 items-center gap-1 self-start text-[11px] font-bold text-brand transition-colors hover:text-brand-dark cursor-pointer"
            >
              <Truck size={15} aria-hidden="true" />
              <span>{t("viewDeliveryPolicy")}</span>
              <ChevronRight size={13} aria-hidden="true" />
            </button>
          </div>
        </div>
      </div>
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
          contentClassName="overflow-hidden"
        >
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-4">
            {sidebarBody(true)}
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-2 border-t border-border bg-white p-3">
            {onClearFilters && (
              <button
                type="button"
                onClick={() => {
                  setCategorySearch("");
                  onClearFilters();
                }}
                className="min-h-11 rounded-lg px-2 text-sm font-bold text-brand hover:bg-brand-soft focus-visible:outline-2 focus-visible:outline-brand"
              >
                {t("clearFilters")}
              </button>
            )}
            <button
              type="button"
              onClick={onShowProducts ?? onCloseMobile}
              className="min-h-11 grow rounded-xl bg-brand-btn px-3 py-2 text-sm font-bold text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand"
            >
              {totalCount == null
                ? t("showProducts")
                : t("showProductsCount", { count: formatNumber(totalCount) })}
            </button>
          </div>
        </Dialog>
      )}

      <aside
        id="catalog-desktop-filters"
        className={cn(
          "catalog-sidebar-panel hidden min-w-0 rounded-lg border border-border bg-surface overscroll-contain lg:flex lg:flex-col lg:p-3",
          collapsed ? "lg:w-16 lg:p-2" : "lg:w-[216px]",
        )}
        aria-label={t("categories")}
      >
        <div className="mb-3 flex shrink-0 items-center justify-between border-b border-border pb-3">
          {!collapsed && (
            <h3 className="font-display text-sm font-bold tracking-tight text-slate-900">
              {t("categories")}
            </h3>
          )}
          <div className="mx-auto flex items-center">
            <IconButton
              label={collapsed ? t("expandFilters") : t("collapseFilters")}
              icon={collapsed ? <PanelLeftOpen size={18} /> : <PanelLeftClose size={18} />}
              aria-expanded={!collapsed}
              className="size-11 rounded-lg bg-transparent text-slate-500 hover:bg-slate-100 hover:text-slate-900"
              onClick={onToggleCollapsed}
            />
          </div>
        </div>
        {sidebarBody()}
      </aside>
    </>
  );
}
