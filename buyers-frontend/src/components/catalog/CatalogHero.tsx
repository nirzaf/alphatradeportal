import React from "react";
import { useLanguage } from "@alphatrade/shared";
import { PackageCheck, Truck } from "lucide-react";

export interface CatalogHeroProps {
  totalCount: number | null;
  onSupplierAssurance: () => void;
  onDeliveryPolicy?: () => void;
}

export function CatalogHero({
  totalCount,
  onSupplierAssurance,
  onDeliveryPolicy,
}: CatalogHeroProps) {
  const { t, formatNumber } = useLanguage();

  return (
    <section className="relative overflow-hidden rounded-lg bg-gradient-to-br from-brand-black via-brand-dark to-brand text-white px-4 py-3 sm:px-6 lg:min-h-[154px]">
      {/* Background Decorative Rings */}
      <div
        className="absolute -right-20 -top-28 size-80 rounded-full border border-white/10 pointer-events-none"
        aria-hidden="true"
      />
      <div
        className="absolute -right-10 -top-16 size-60 rounded-full border border-white/5 pointer-events-none"
        aria-hidden="true"
      />

      <div className="relative z-10 max-w-4xl flex flex-col gap-3">
        <div>
          <span className="text-[11px] font-extrabold uppercase tracking-widest text-red-200">
            {t("wholesaleMarketplace")}
          </span>
          <h1 className="font-display font-extrabold text-2xl lg:text-[34px] text-white tracking-tight mt-1 text-balance">
            {t("stockBusiness")} <em className="not-italic text-red-200">{t("growConfidence")}</em>
          </h1>
        </div>

        {/* Bottom Bar: Stats + Verified Action */}
        <div className="flex flex-wrap items-center justify-between gap-4 pt-3 border-t border-white/15">
          <div className="flex items-center divide-x divide-white/20">
            <div className="pr-4 sm:pr-6">
              <b className="font-display font-extrabold text-base sm:text-lg tabular-nums">
                {totalCount === null ? "—" : formatNumber(totalCount)}
              </b>
              <small className="block text-[11px] text-red-100/80 font-medium">
                {t("products")}
              </small>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onSupplierAssurance}
              className="inline-flex min-h-11 items-center gap-2 px-3.5 py-2 text-xs font-bold text-white bg-white/10 hover:bg-white/20 active:bg-white/25 border border-white/25 hover:border-white/50 rounded-xl transition-[background-color,border-color,color] cursor-pointer backdrop-blur-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
            >
              <PackageCheck size={16} aria-hidden="true" />
              <span>{t("verifiedSuppliers")}</span>
            </button>
            {onDeliveryPolicy && (
              <button
                type="button"
                onClick={onDeliveryPolicy}
                className="inline-flex min-h-11 items-center gap-2 rounded-lg px-3 text-xs font-bold text-white hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-white"
              >
                <Truck size={16} aria-hidden="true" />
                {t("deliveryPolicy")}
              </button>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
