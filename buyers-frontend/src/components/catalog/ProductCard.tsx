import React, { useEffect, useState } from "react";
import type { Product, CategoryHierarchyNode } from "@alphatrade/shared";
import {
  IconButton,
  StatusBadge,
  useLanguage,
  categoryPathLabel,
  resolveLocalizedProductField,
  sellingUnitLabel,
  cn,
} from "@alphatrade/shared";
import { Heart, Plus, Minus, Check, PackageSearch } from "lucide-react";
import {
  canPurchaseProduct,
  getMaximumValidQuantity,
  getMinimumQuantity,
  getNextPurchaseQuantity,
  getPreviousPurchaseQuantity,
  getProductSavings,
  getStockState,
  normalizeManualPurchaseQuantity,
  showsExactStock,
} from "./productRules";

export interface ProductCardProps {
  product: Product;
  categoryHierarchy?: CategoryHierarchyNode[];
  isFavorite: boolean;
  onToggleFavorite: (id: number) => void;
  onProductClick: (p: Product) => void;
  onAddToCart: (p: Product, qty: number) => void;
  onSetCartQty?: (p: Product, qty: number) => void;
  onDecreaseCart?: (p: Product) => void;
  inCartQty?: number;
  cartLocked?: boolean;
  favoritesAvailable?: boolean;
}

function ProductCardComponent({
  product,
  categoryHierarchy,
  isFavorite,
  onToggleFavorite,
  onProductClick,
  onAddToCart,
  onSetCartQty,
  onDecreaseCart,
  inCartQty = 0,
  cartLocked = false,
  favoritesAvailable = true,
}: ProductCardProps) {
  const { t, language, formatCurrency, formatNumber } = useLanguage();
  const displayName = resolveLocalizedProductField(
    product.localized,
    language,
    "name",
    product.name,
  );
  const displayPack = resolveLocalizedProductField(
    product.localized,
    language,
    "pack",
    product.pack,
  );
  const hasDisplayPack = displayPack.trim().length > 0;
  const minQty = getMinimumQuantity(product);
  const maxQty = getMaximumValidQuantity(product);
  const stockState = getStockState(product);
  const isOutOfStock = stockState === "out_of_stock";
  const canPurchase = canPurchaseProduct(product);

  const [quantity, setQuantity] = useState<number>(minQty);
  const [typedQty, setTypedQty] = useState<string>(String(minQty));
  const [justAdded, setJustAdded] = useState(false);
  const [imageFailed, setImageFailed] = useState(false);
  const imgSrc = product.images?.[0] ?? product.image ?? "";
  const webpSources = (product.imageSources ?? [])
    .filter((source) => source.type === "image/webp")
    .sort((left, right) => left.width - right.width);
  const avifSources = (product.imageSources ?? [])
    .filter((source) => source.type === "image/avif")
    .sort((left, right) => left.width - right.width);

  useEffect(() => {
    const next = inCartQty > 0 ? inCartQty : minQty;
    setQuantity(next);
    setTypedQty(String(next));
  }, [inCartQty, minQty]);

  useEffect(() => {
    setImageFailed(false);
  }, [imgSrc]);

  useEffect(() => {
    if (!justAdded) return;
    const timer = window.setTimeout(() => setJustAdded(false), 1200);
    return () => window.clearTimeout(timer);
  }, [justAdded]);

  const hasDiscount = product.oldPrice != null && product.oldPrice > product.price;

  const handleDecrease = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (inCartQty > 0 && onSetCartQty) {
      onSetCartQty(product, getPreviousPurchaseQuantity(product, inCartQty));
      return;
    }
    if (inCartQty > 0 && onDecreaseCart) {
      onDecreaseCart(product);
      return;
    }
    if (quantity > minQty) {
      const next = getPreviousPurchaseQuantity(product, quantity);
      setQuantity(next);
      setTypedQty(String(next));
    }
  };

  const handleIncrease = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (inCartQty > 0 && onSetCartQty) {
      onSetCartQty(product, getNextPurchaseQuantity(product, inCartQty));
      return;
    }
    if (quantity < maxQty) {
      const next = getNextPurchaseQuantity(product, quantity);
      setQuantity(next);
      setTypedQty(String(next));
    }
  };

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const raw = e.target.value;
    setTypedQty(raw);
    if (raw === "") return;
    const parsed = parseInt(raw, 10);
    if (!isNaN(parsed) && parsed >= minQty && parsed <= maxQty) {
      setQuantity(parsed);
    }
  };

  const handleInputBlur = () => {
    const parsed = parseInt(typedQty, 10);
    const nextQuantity = normalizeManualPurchaseQuantity(product, parsed);
    setQuantity(nextQuantity);
    setTypedQty(String(nextQuantity));
    if (inCartQty > 0 && onSetCartQty && nextQuantity !== inCartQty) {
      onSetCartQty(product, nextQuantity);
    }
  };

  const handleAdd = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!canPurchase) return;
    onAddToCart(product, quantity);
    setJustAdded(true);
  };

  const stockStatusVariant =
    stockState === "out_of_stock" ? "empty" : stockState === "low_stock" ? "low" : "ok";

  const stockStatusLabel =
    product.inventoryEnabled === false
      ? t("availableToOrder")
      : stockState === "out_of_stock"
        ? t("outOfStock")
        : stockState === "low_stock"
          ? showsExactStock(product) && product.stock != null
            ? t("lowStockWarning", { count: formatNumber(product.stock) })
            : t("lowStock")
          : t("inStock");

  return (
    <article
      className={cn(
        "productCard group flex h-full flex-col w-full min-w-0 bg-surface rounded-2xl border border-border overflow-hidden",
        "transition-[border-color,box-shadow,transform,background-color] duration-200 hover:border-slate-300 hover:shadow-card-hover hover:-translate-y-0.5",
        "focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-brand focus-visible:ring-offset-2",
        isOutOfStock && "bg-slate-50/70",
      )}
    >
      {/* Product Image Box */}
      <div className="relative w-full h-32 sm:h-52 bg-slate-100 overflow-hidden shrink-0">
        <button
          type="button"
          onClick={() => onProductClick(product)}
          className="size-full cursor-pointer focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-brand focus-visible:ring-inset"
          aria-label={`${t("viewDetails")}: ${displayName}`}
        >
          {imgSrc ? (
            <>
              <picture className="block size-full">
                {avifSources.length > 0 && (
                  <source
                    type="image/avif"
                    srcSet={avifSources
                      .map((source) => `${source.url} ${source.width}w`)
                      .join(", ")}
                    sizes="(min-width: 1536px) 260px, (min-width: 1280px) 300px, (min-width: 640px) 45vw, (min-width: 360px) 46vw, 92vw"
                  />
                )}
                {webpSources.length > 0 && (
                  <source
                    type="image/webp"
                    srcSet={webpSources
                      .map((source) => `${source.url} ${source.width}w`)
                      .join(", ")}
                    sizes="(min-width: 1536px) 260px, (min-width: 1280px) 300px, (min-width: 640px) 45vw, (min-width: 360px) 46vw, 92vw"
                  />
                )}
                <img
                  src={imgSrc}
                  alt=""
                  width={640}
                  height={480}
                  loading="lazy"
                  decoding="async"
                  onError={() => setImageFailed(true)}
                  className={cn(
                    "w-full h-full object-contain object-center p-2 sm:p-4 transition-transform duration-300 group-hover:scale-[1.02]",
                    imageFailed && "hidden",
                  )}
                />
              </picture>
              {imageFailed && (
                <span
                  className="absolute inset-0 flex size-full flex-col items-center justify-center gap-2 bg-slate-100 text-slate-400"
                  aria-hidden="true"
                >
                  <PackageSearch className="size-9" strokeWidth={1.5} />
                  <span className="text-xs font-semibold">{t("imageUnavailable")}</span>
                </span>
              )}
            </>
          ) : (
            <span
              className="flex size-full flex-col items-center justify-center gap-2 bg-slate-100 text-slate-400"
              aria-hidden="true"
            >
              <PackageSearch className="size-9" strokeWidth={1.5} />
              <span className="text-xs font-semibold">{t("imageUnavailable")}</span>
            </span>
          )}
        </button>

        {/* One controlled merchandising badge; discount takes precedence. */}
        {(hasDiscount || product.merchandisingBadge) && (
          <span
            className={cn(
              "max-w-[calc(100%-3.5rem)] max-sm:truncate sm:max-w-none absolute left-1 top-1 sm:left-3 sm:top-3 px-1.5 sm:px-2.5 py-0.5 text-[9px] sm:text-[11px] font-extrabold uppercase tracking-wider rounded-md border shadow-xs select-none",
              hasDiscount
                ? "bg-amber-50 text-amber-800 border-amber-200"
                : product.merchandisingBadge === "best_seller"
                  ? "bg-emerald-50 text-emerald-800 border-emerald-200"
                  : "bg-slate-50 text-slate-700 border-slate-200",
            )}
          >
            {hasDiscount
              ? t("discountPercentage", {
                  percent:
                    product.discountPercent ??
                    Math.round(((product.oldPrice! - product.price) / product.oldPrice!) * 100),
                })
              : product.merchandisingBadge === "best_seller"
                ? t("bestSeller")
                : t("newProductBadge")}
          </span>
        )}

        {/* Favorite Button */}
        <div
          className="absolute right-1 top-1 sm:right-2.5 sm:top-2.5 z-10"
          onClick={(e) => e.stopPropagation()}
        >
          <IconButton
            label={`${t("favorite")}: ${displayName}`}
            icon={
              <Heart
                size={18}
                className={cn(
                  "transition-colors",
                  isFavorite ? "fill-brand text-brand" : "text-slate-500 hover:text-brand",
                )}
              />
            }
            aria-pressed={isFavorite}
            disabled={!favoritesAvailable}
            className="size-11 bg-white/90 hover:bg-white backdrop-blur-xs rounded-full shadow-xs border-0 flex items-center justify-center"
            onClick={() => onToggleFavorite(product.id)}
          />
        </div>
      </div>

      {/* Product Info */}
      <div className="flex flex-col flex-1 p-2 sm:p-4 min-w-0">
        <span className="text-[11px] font-extrabold uppercase tracking-wider text-slate-500 mb-1 truncate">
          {categoryPathLabel(
            product.category,
            language,
            categoryHierarchy,
            product.categoryLocalized,
          )}
        </span>

        <h3 className="mb-1">
          <button
            type="button"
            onClick={() => onProductClick(product)}
            className="line-clamp-2 text-left font-display font-bold text-sm sm:text-base leading-snug text-slate-900 hover:text-brand-dark focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
          >
            {displayName}
          </button>
        </h3>

        {hasDisplayPack && (
          <p className="text-xs text-slate-500 mb-2 sm:mb-3 truncate">{displayPack}</p>
        )}

        {/* Stock Status Pill */}
        <div className="mb-2 sm:mb-4">
          <StatusBadge status={stockStatusVariant} label={stockStatusLabel} />
        </div>

        {/* Purchasing Controls Area */}
        <div
          className="mt-auto pt-2 sm:pt-3 border-t border-slate-100 flex flex-col gap-2 sm:gap-3"
          onClick={(e) => e.stopPropagation()}
        >
          {/* Price Block */}
          <div>
            <div className="flex items-baseline gap-1.5 flex-wrap">
              <b className="font-display font-extrabold text-base sm:text-lg text-slate-900 tabular-nums">
                {formatCurrency(product.price)}
              </b>
              <span className="text-xs text-slate-500 font-semibold">
                /{" "}
                {sellingUnitLabel(
                  product.priceUnit,
                  product.piecesPerUnit,
                  product.customUnitLabel,
                  t,
                  formatNumber,
                )}
              </span>
            </div>

            {product.quantityPricingAvailable && (
              <p className="mt-1 text-xs text-slate-600">
                {t("quantityPricingAvailableFor", {
                  quantity: formatNumber(product.pricedForQuantity ?? product.min),
                })}
              </p>
            )}
            {hasDiscount && product.oldPrice != null && (
              <div className="flex flex-wrap sm:flex-nowrap items-center gap-2 mt-0.5 text-xs">
                <del className="text-slate-400 line-through">
                  {formatCurrency(product.oldPrice)}
                </del>
                <span className="bg-red-50 text-red-700 font-bold text-[11px] px-1.5 py-0.5 rounded-sm">
                  {t("saveAmount", {
                    amount: formatCurrency(getProductSavings(product)),
                  })}
                </span>
              </div>
            )}
          </div>

          {/* Minimum Order Label */}
          <span className="text-xs text-slate-500 font-medium -mt-1">
            {t("minimumOrderLabel", { count: formatNumber(minQty) })}
          </span>

          {/* Quantity Controls Row */}
          <div className="flex items-center justify-between gap-2 mt-0.5">
            <span className="hidden sm:inline text-xs font-bold text-slate-700 font-sans">
              {t("quantityLabel")}
            </span>

            <div
              role="group"
              aria-label={`${t("quantityLabel")}: ${displayName}`}
              className="inline-flex w-full sm:w-auto justify-center items-center border border-border rounded-xl overflow-hidden bg-white shadow-2xs"
            >
              <button
                type="button"
                disabled={cartLocked || !canPurchase || (inCartQty === 0 && quantity <= minQty)}
                onClick={handleDecrease}
                aria-label={t("decreaseProductAction", { name: displayName })}
                className="size-11 shrink-0 flex items-center justify-center bg-slate-50 hover:bg-slate-100 active:bg-slate-200 text-slate-700 disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:z-10"
              >
                <Minus className="size-3.5" aria-hidden="true" />
              </button>

              <input
                type="text"
                name={`quantity-${product.id}`}
                inputMode="numeric"
                pattern="[0-9]*"
                disabled={cartLocked || !canPurchase}
                aria-label={`${t("quantityLabel")}: ${displayName}`}
                value={typedQty}
                onChange={handleInputChange}
                onBlur={handleInputBlur}
                className="w-11 h-11 shrink-0 text-center font-display font-bold text-sm text-slate-900 bg-white border-x border-border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:z-10 disabled:bg-slate-50"
              />

              <button
                type="button"
                disabled={cartLocked || !canPurchase || quantity >= maxQty}
                onClick={handleIncrease}
                aria-label={t("increaseProductAction", { name: displayName })}
                className="size-11 shrink-0 flex items-center justify-center bg-slate-50 hover:bg-slate-100 active:bg-slate-200 text-slate-700 disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:z-10"
              >
                <Plus className="size-3.5" aria-hidden="true" />
              </button>
            </div>
          </div>

          {/* Add to Cart Button */}
          {inCartQty > 0 ? (
            <p
              className="w-full min-h-[44px] px-2 sm:px-4 py-2 text-xs sm:text-sm font-display font-bold tracking-tight text-emerald-800 rounded-xl bg-emerald-50 border border-emerald-200 inline-flex items-center justify-center gap-2"
              role="status"
              aria-label={`${t("inCart")}: ${formatNumber(inCartQty)} ${t("sellingUnits")}`}
            >
              <Check className="size-4 shrink-0" aria-hidden="true" />
              <span>
                {isOutOfStock ? t("outOfStock") : `${formatNumber(inCartQty)} ${t("inCart")}`}
              </span>
            </p>
          ) : (
            <button
              type="button"
              disabled={cartLocked || !canPurchase}
              onClick={handleAdd}
              aria-label={t("addToCart")}
              className={cn(
                "w-full min-h-[44px] px-2 sm:px-4 py-2 text-xs sm:text-sm font-display font-bold tracking-tight text-white rounded-xl select-none",
                "inline-flex items-center justify-center gap-2 transition-[background-color,color,box-shadow,transform] duration-200 cursor-pointer shadow-xs active:scale-[0.98]",
                "focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-brand focus-visible:ring-offset-2",
                justAdded
                  ? "bg-emerald-600 hover:bg-emerald-700"
                  : "bg-brand hover:bg-brand-dark active:bg-brand-dark",
                isOutOfStock && "bg-slate-200 text-slate-400 cursor-not-allowed shadow-none",
              )}
            >
              {justAdded ? (
                <>
                  <Check className="size-4 shrink-0" aria-hidden="true" />
                  <span>{t("added")}</span>
                </>
              ) : isOutOfStock ? (
                <span>{t("outOfStock")}</span>
              ) : (
                <>
                  <Plus className="size-4 shrink-0" aria-hidden="true" />
                  <span>{t("addToCart")}</span>
                </>
              )}
            </button>
          )}
          <p className="sr-only" role="status" aria-live="polite">
            {justAdded ? t("addedToCart", { name: displayName }) : ""}
          </p>
        </div>
      </div>
    </article>
  );
}

export const ProductCard = React.memo(ProductCardComponent);
