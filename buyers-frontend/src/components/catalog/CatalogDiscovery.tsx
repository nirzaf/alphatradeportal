import { useRef } from "react";
import { ChevronLeft, ChevronRight, Zap } from "lucide-react";
import { CategoryIcon } from "./CategoryIcon";
import {
  categoryPathLabel,
  resolveLocalizedProductField,
  sellingUnitLabel,
  useLanguage,
  type CategoryHierarchyNode,
  type Product,
} from "@alphatrade/shared";
import { CatalogProductImage } from "./CatalogProductImage";
import { sortCategoriesByProductCount } from "./categoryOrdering";

function OfferPreview({ product, onOpen }: { product: Product; onOpen: () => void }) {
  const { t, language, formatNumber, formatCurrency } = useLanguage();
  const name = resolveLocalizedProductField(product.localized, language, "name", product.name);
  return (
    <li className="min-w-0">
      <button
        type="button"
        aria-label={`${t("catalogViewOfferProduct")}: ${name}`}
        onClick={onOpen}
        className="flex h-full w-full snap-start flex-col overflow-hidden rounded-lg border border-border text-left hover:border-brand focus-visible:outline-2 focus-visible:outline-brand"
      >
        <span className="relative grid aspect-square w-full place-items-center bg-white">
          {product.offerEndsAt &&
            product.asOfUtc &&
            Date.parse(product.offerEndsAt) > Date.parse(product.asOfUtc) && (
              <span className="absolute top-1 left-1 rounded bg-brand-btn px-2 py-1 text-xs font-bold text-white">
                {t("storeFlashDeal")}
              </span>
            )}
          <CatalogProductImage
            product={product}
            sizes="(min-width: 1200px) 204px, (min-width: 768px) 24vw, 46vw"
          />
        </span>
        <span className="grid w-full gap-1 p-2">
          <span className="line-clamp-2 min-h-10 text-sm font-semibold [overflow-wrap:anywhere]">
            {name}
          </span>
          <span className="text-lg font-bold text-brand-dark tabular-nums [overflow-wrap:anywhere]">
            {formatCurrency(product.price)}
          </span>
          <span className="text-xs text-ink-muted [overflow-wrap:anywhere]">
            {sellingUnitLabel(
              product.priceUnit,
              product.piecesPerUnit,
              product.customUnitLabel,
              t,
              formatNumber,
            )}
          </span>
          {product.oldPrice != null && (
            <del className="text-xs text-ink-muted">{formatCurrency(product.oldPrice)}</del>
          )}
          <span className="mt-1 text-sm font-semibold text-brand-dark">
            {t("catalogViewOfferProduct")}
          </span>
        </span>
      </button>
    </li>
  );
}

export function CatalogOffers({
  products,
  onViewOffers,
  onProductClick,
}: {
  products: Product[];
  onViewOffers: () => void;
  onProductClick: (product: Product) => void;
}) {
  const { t } = useLanguage();
  const rail = useRef<HTMLUListElement>(null);
  if (products.length === 0) return null;
  return (
    <section
      aria-labelledby="catalog-offers-title"
      className="order-last grid min-w-0 grid-cols-1 gap-2 rounded-xl bg-surface p-2 shadow-card sm:p-3 md:order-none"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2
          id="catalog-offers-title"
          className="flex items-center gap-1 font-display text-lg font-bold lg:text-2xl"
        >
          <Zap size={22} className="shrink-0 fill-brand text-brand" aria-hidden="true" />
          {t("specialOffers")}
        </h2>
        <div className="flex items-center gap-1">
          {products.length > 2 && (
            <div className={products.length > 4 ? "flex min-[75rem]:hidden" : "flex md:hidden"}>
              <button
                type="button"
                className="grid size-11 place-items-center rounded focus-visible:outline-2 focus-visible:outline-brand"
                aria-label={t("paginationPrevious")}
                onClick={() => rail.current?.scrollBy({ left: -rail.current.clientWidth })}
              >
                <ChevronLeft size={18} aria-hidden="true" />
              </button>
              <button
                type="button"
                className="grid size-11 place-items-center rounded focus-visible:outline-2 focus-visible:outline-brand"
                aria-label={t("paginationNext")}
                onClick={() => rail.current?.scrollBy({ left: rail.current.clientWidth })}
              >
                <ChevronRight size={18} aria-hidden="true" />
              </button>
            </div>
          )}
          <button
            type="button"
            className="min-h-11 rounded-lg border border-brand px-3 text-sm font-semibold text-brand-dark focus-visible:outline-2 focus-visible:outline-brand"
            onClick={onViewOffers}
          >
            {t("catalogViewOffers")}
          </button>
        </div>
      </div>
      <ul
        ref={rail}
        aria-labelledby="catalog-offers-title"
        className="grid min-w-0 auto-cols-[calc((100%-0.5rem)/2)] grid-flow-col gap-2 overflow-x-auto snap-x motion-safe:scroll-smooth md:auto-cols-[calc((100%-1.5rem)/4)] min-[75rem]:grid-flow-row min-[75rem]:grid-cols-6 min-[75rem]:overflow-visible"
      >
        {products.map((product) => (
          <OfferPreview key={product.id} product={product} onOpen={() => onProductClick(product)} />
        ))}
      </ul>
    </section>
  );
}

export function CatalogCategories({
  categories,
  hierarchy,
  counts,
  onSelect,
  onOpenFilters,
}: {
  categories: string[];
  hierarchy?: CategoryHierarchyNode[];
  counts: Record<string, number>;
  onSelect: (category: string) => void;
  onOpenFilters: () => void;
}) {
  const { t, language } = useLanguage();
  const ids = new Set(hierarchy?.map((item) => item.id));
  const roots = hierarchy?.length
    ? hierarchy
        .filter((item) => item.parentId == null || !ids.has(item.parentId))
        .map((item) => item.name)
    : categories.filter((name) => name !== "All products" && name !== "Favourites");
  const label = (name: string) => categoryPathLabel(name, language, hierarchy);
  const tiles = sortCategoriesByProductCount(roots, (name) => name, counts, label, language).slice(
    0,
    16,
  );
  if (!tiles.length) return null;
  return (
    <section
      aria-labelledby="catalog-categories-title"
      className="grid min-w-0 grid-cols-1 rounded-xl py-1 md:gap-2 md:bg-surface md:p-3 md:shadow-card"
    >
      <div className="sr-only md:not-sr-only md:flex md:flex-wrap md:items-center md:justify-between md:gap-2">
        <h2 id="catalog-categories-title" className="font-display text-xl font-bold lg:text-2xl">
          {t("categories")}
        </h2>
        <button
          type="button"
          className="hidden md:inline-flex items-center min-h-11 rounded-lg px-2 text-sm font-semibold text-brand-dark underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-brand"
          onClick={onOpenFilters}
        >
          {t("allCategories")}
        </button>
      </div>
      <ul className="grid grid-flow-col auto-cols-[25%] max-[22rem]:auto-cols-[33.3333%] grid-rows-2 snap-x snap-mandatory overflow-x-auto md:grid-flow-row md:grid-cols-6 md:grid-rows-none md:gap-1 md:overflow-visible lg:grid-cols-8 min-[31rem]:max-md:auto-cols-[20%]">
        {tiles.map((name) => (
          <li key={name} className="min-w-0">
            <button
              type="button"
              className="group flex h-full w-full snap-start flex-col items-center gap-1 rounded-lg px-0.5 py-1 text-center text-[11px] leading-snug font-semibold hover:bg-surface-subtle hover:text-brand-dark sm:text-sm focus-visible:outline-2 focus-visible:outline-brand"
              aria-label={label(name)}
              onClick={() => onSelect(name)}
            >
              <span className="grid size-12 shrink-0 place-items-center rounded-2xl bg-brand-soft sm:size-16 motion-safe:transition-transform motion-safe:group-hover:scale-105">
                <CategoryIcon name={name} className="size-9 sm:size-11" />
              </span>
              <span className="max-w-full text-balance [overflow-wrap:anywhere]">
                {label(name)}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
