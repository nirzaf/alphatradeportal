import { useRef, useState } from "react";
import { ChevronLeft, ChevronRight, LayoutGrid, PackageSearch } from "lucide-react";
import {
  categoryPathLabel,
  resolveLocalizedProductField,
  sellingUnitLabel,
  useLanguage,
  type CategoryHierarchyNode,
  type Product,
} from "@alphatrade/shared";
import { sortCategoriesByProductCount } from "./categoryOrdering";

function OfferPreview({ product, onOpen }: { product: Product; onOpen: () => void }) {
  const { t, language, formatNumber, formatCurrency } = useLanguage();
  const name = resolveLocalizedProductField(product.localized, language, "name", product.name);
  const image = product.images?.[0] || product.image;
  const [failedImage, setFailedImage] = useState<string | undefined>();
  return (
    <li className="min-w-0">
      <button
        type="button"
        aria-label={`${t("catalogViewOfferProduct")}: ${name}`}
        onClick={onOpen}
        className="flex h-full w-full flex-col overflow-hidden rounded-lg border border-border text-left hover:border-brand focus-visible:outline-2 focus-visible:outline-brand"
      >
        <span className="grid aspect-square w-full place-items-center bg-surface-subtle">
          {image && image !== failedImage ? (
            <img
              src={image}
              alt=""
              width="160"
              height="160"
              loading="lazy"
              decoding="async"
              className="size-full min-h-0 object-contain p-2"
              onError={() => setFailedImage(image)}
            />
          ) : (
            <PackageSearch className="text-ink-muted" aria-hidden="true" />
          )}
        </span>
        <span className="grid w-full gap-1 p-2">
          <span className="line-clamp-2 min-h-10 text-sm font-semibold [overflow-wrap:anywhere]">
            {name}
          </span>
          <span className="text-lg font-bold text-brand-dark">{formatCurrency(product.price)}</span>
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
      className="grid gap-3 rounded-lg border border-border bg-surface p-3 sm:p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="catalog-offers-title" className="font-display text-xl font-bold lg:text-2xl">
          {t("specialOffers")}
        </h2>
        <div className="flex items-center gap-1">
          {products.length > 2 && (
            <div className={products.length > 3 ? "flex lg:hidden" : "flex md:hidden"}>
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
        className="grid min-w-0 auto-cols-[calc((100%-0.5rem)/2)] grid-flow-col gap-2 overflow-x-auto md:auto-cols-[calc((100%-1rem)/3)] lg:grid-flow-row lg:grid-cols-6 lg:overflow-visible"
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
      className="grid gap-3 rounded-lg border border-border bg-surface p-3 sm:p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="catalog-categories-title" className="font-display text-xl font-bold lg:text-2xl">
          {t("categories")}
        </h2>
        <button
          type="button"
          className="min-h-11 rounded-lg px-2 text-sm font-semibold text-brand-dark underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-brand"
          onClick={onOpenFilters}
        >
          {t("allCategories")}
        </button>
      </div>
      <ul className="grid grid-cols-2 gap-2 min-[360px]:grid-cols-4 md:grid-cols-6 lg:grid-cols-8">
        {tiles.map((name) => (
          <li key={name} className="min-w-0">
            <button
              type="button"
              className="flex h-full w-full flex-col items-center gap-1 rounded-lg border border-border px-1 py-2 text-center text-sm font-semibold hover:border-brand focus-visible:outline-2 focus-visible:outline-brand [overflow-wrap:anywhere]"
              onClick={() => onSelect(name)}
            >
              <span className="grid size-11 shrink-0 place-items-center rounded-lg bg-brand-soft text-brand-dark">
                <LayoutGrid size={20} aria-hidden="true" />
              </span>
              <span>{label(name)}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
