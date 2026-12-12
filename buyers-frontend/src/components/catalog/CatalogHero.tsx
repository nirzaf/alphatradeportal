import { useRef, useState } from "react";
import {
  BrandLogo,
  resolveLocalizedProductField,
  sellingUnitLabel,
  useLanguage,
  type Product,
} from "@alphatrade/shared";
import { ArrowRight, ChevronLeft, ChevronRight, PackageCheck, Truck } from "lucide-react";
import { CatalogProductImage } from "./CatalogProductImage";
import { PromoBanner } from "./PromoBanner";

export interface CatalogHeroProps {
  totalCount: number | null;
  onSupplierAssurance: () => void;
  onDeliveryPolicy?: () => void;
  campaign?: { imageUrl: string; linkUrl?: string; campaignType?: string };
  featured?: Product[];
  onProductClick?: (product: Product) => void;
  onBrowse?: () => void;
}

// A manual carousel keeps each offer still while reading or using a keyboard.
// Only the displayed campaign mounts the impression observer.
export function CatalogHero({
  totalCount,
  onSupplierAssurance,
  onDeliveryPolicy,
  campaign,
  featured = [],
  onProductClick,
  onBrowse,
}: CatalogHeroProps) {
  const { t, language, formatCurrency, formatNumber } = useLanguage();
  const [failedBanner, setFailedBanner] = useState<string>();
  const [selection, setSelection] = useState<string>();
  const touch = useRef<{ x: number; y: number } | null>(null);
  const products = onProductClick
    ? featured.filter((p) => p.images?.[0] || p.image).slice(0, 3)
    : [];
  const ids = [
    ...(campaign && failedBanner !== campaign.imageUrl ? ["campaign"] : []),
    "welcome",
    ...products.map((p) => String(p.id)),
  ];
  const index = Math.max(0, ids.indexOf(selection ?? ""));
  const current = ids[index];
  const product = products.find((p) => String(p.id) === current);
  const move = (step: number) => setSelection(ids[(index + step + ids.length) % ids.length]);
  const controls = ids.length > 1;
  const name =
    product && resolveLocalizedProductField(product.localized, language, "name", product.name);

  return (
    <section
      className="grid min-w-0 gap-2 lg:grid-cols-[minmax(0,1fr)_196px]"
      aria-label={t("wholesaleMarketplace")}
    >
      <div
        className="relative min-w-0 overflow-hidden rounded-xl bg-brand-dark shadow-card touch-pan-y"
        onKeyDown={(event) => {
          if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
            event.preventDefault();
            move(event.key === "ArrowRight" ? 1 : -1);
            event.currentTarget
              .querySelector<HTMLButtonElement>("[data-slide-next]")
              ?.focus({ preventScroll: true });
          }
        }}
        onTouchStart={(event) => {
          const point = event.touches[0];
          touch.current =
            point && event.touches.length === 1 ? { x: point.clientX, y: point.clientY } : null;
        }}
        onTouchCancel={() => {
          touch.current = null;
        }}
        onTouchEnd={(event) => {
          const point = event.changedTouches[0];
          const start = touch.current;
          touch.current = null;
          if (
            start &&
            point &&
            Math.abs(start.x - point.clientX) >
              Math.max(48, Math.abs(start.y - point.clientY) * 1.5)
          )
            move(start.x > point.clientX ? 1 : -1);
        }}
      >
        <div aria-live="polite" aria-atomic="true">
          <div key={current} className="store-slide">
            {current === "campaign" && campaign ? (
              <PromoBanner
                {...campaign}
                storefront
                onImageError={() => setFailedBanner(campaign.imageUrl)}
              />
            ) : (
              <div className="store-hero flex items-center justify-between gap-2 px-4 py-3 md:px-9 md:pt-8 md:pb-12">
                <div className="relative z-10 min-w-0 max-w-[63%] text-white [overflow-wrap:anywhere]">
                  <p className="mb-1 text-[10px] font-bold uppercase tracking-wider text-red-100 sm:mb-2 sm:text-xs">
                    {product ? t("storeFeatured") : t("wholesaleMarketplace")}
                  </p>
                  <h1 className="text-balance font-display text-lg font-extrabold leading-tight tracking-tight sm:text-3xl xl:text-[38px]">
                    {product ? (
                      <span className="line-clamp-2">{name}</span>
                    ) : (
                      <>
                        {t("stockBusiness")}{" "}
                        <span className="block text-red-100">{t("growConfidence")}</span>
                      </>
                    )}
                  </h1>
                  {product && (
                    <p className="mt-1 text-sm font-bold sm:text-lg">
                      {formatCurrency(product.price)} /{" "}
                      {sellingUnitLabel(
                        product.priceUnit,
                        product.piecesPerUnit,
                        product.customUnitLabel,
                        t,
                        formatNumber,
                      )}
                    </p>
                  )}
                  {(product || onBrowse) && (
                    <button
                      type="button"
                      onClick={() => (product ? onProductClick?.(product) : onBrowse?.())}
                      className="mt-2 inline-flex min-h-11 items-center gap-2 rounded-full md:rounded-md bg-white px-3 text-sm font-bold text-brand-dark shadow-sm hover:bg-brand-soft focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white sm:px-5"
                    >
                      {product ? t("catalogViewOfferProduct") : t("shopNow")}
                      <ArrowRight size={16} aria-hidden="true" />
                    </button>
                  )}
                </div>
                {product ? (
                  <div className="relative aspect-square w-[32%] max-w-48 shrink-0 max-md:-translate-y-4 overflow-hidden rounded-xl bg-white shadow-lg">
                    <CatalogProductImage product={product} sizes="(min-width: 768px) 192px, 30vw" />
                  </div>
                ) : (
                  <div className="store-parcels max-md:-translate-y-4" aria-hidden="true">
                    <div />
                    <div />
                    <div>
                      <BrandLogo />
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
        {controls && (
          <div className="pointer-events-none absolute inset-x-0 bottom-0 flex items-center justify-between px-2 text-white md:bg-black/25 md:px-5">
            <div
              className="absolute bottom-1 left-1/2 flex -translate-x-1/2 gap-1.5 md:static md:translate-x-0"
              aria-hidden="true"
            >
              {ids.map((id) => (
                <span
                  key={id}
                  className={
                    id === current
                      ? "h-1.5 w-5 rounded-full bg-white"
                      : "size-1.5 rounded-full bg-white/50"
                  }
                />
              ))}
            </div>
            <div className="pointer-events-auto ml-auto flex items-center rounded-full bg-black/45 md:bg-transparent">
              <span className="mr-2 hidden md:block text-xs font-bold tabular-nums">
                {formatNumber(index + 1)} / {formatNumber(ids.length)}
              </span>
              <button
                type="button"
                className="grid size-11 place-items-center hover:bg-white/15 focus-visible:outline-2 focus-visible:-outline-offset-4"
                aria-label={t("storePreviousSlide")}
                onClick={() => move(-1)}
              >
                <ChevronLeft size={20} />
              </button>
              <button
                type="button"
                data-slide-next=""
                className="grid size-11 place-items-center hover:bg-white/15 focus-visible:outline-2 focus-visible:-outline-offset-4"
                aria-label={t("storeNextSlide")}
                onClick={() => move(1)}
              >
                <ChevronRight size={20} />
              </button>
            </div>
          </div>
        )}
      </div>
      <div className="grid min-w-0 grid-cols-2 divide-x divide-border rounded-lg bg-white text-xs font-semibold text-ink shadow-card lg:grid-cols-1 lg:divide-x-0 lg:divide-y lg:p-2 lg:text-sm">
        <div className="hidden items-center justify-center gap-2 rounded-md bg-brand-soft text-brand-dark lg:flex">
          <b className="text-xl tabular-nums">
            {totalCount === null ? "—" : formatNumber(totalCount)}
          </b>
          {t("products")}
        </div>
        <button
          type="button"
          onClick={onSupplierAssurance}
          className="flex min-h-11 items-center justify-center gap-2 p-2 hover:text-brand-dark lg:flex-col"
        >
          <PackageCheck className="size-5 shrink-0 text-brand-dark" aria-hidden="true" />
          {t("verifiedSuppliers")}
        </button>
        {onDeliveryPolicy && (
          <button
            type="button"
            onClick={onDeliveryPolicy}
            className="flex min-h-11 items-center justify-center gap-2 p-2 hover:text-brand-dark lg:flex-col"
          >
            <Truck className="size-5 shrink-0 text-brand-dark" aria-hidden="true" />
            {t("deliveryPolicy")}
          </button>
        )}
      </div>
    </section>
  );
}
