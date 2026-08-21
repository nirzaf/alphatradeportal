import React from "react";
import { useLanguage } from "@alphatrade/shared";
import { PackageCheck } from "lucide-react";

export interface CatalogHeroProps {
  totalCount: number;
  inStockCount: number;
  categoriesCount: number;
  onSupplierAssurance: () => void;
}

export function CatalogHero({
  totalCount,
  inStockCount,
  categoriesCount,
  onSupplierAssurance,
}: CatalogHeroProps) {
  const { t, formatNumber } = useLanguage();

  return (
    <section className="relative overflow-hidden rounded-2xl bg-gradient-to-br from-brand-black via-brand-dark to-brand text-white p-6 sm:p-8 mb-6 shadow-md">
      {/* Background Decorative Rings */}
      <div
        className="absolute -right-20 -top-28 size-80 rounded-full border border-white/10 pointer-events-none"
        aria-hidden="true"
      />
      <div
        className="absolute -right-10 -top-16 size-60 rounded-full border border-white/5 pointer-events-none"
        aria-hidden="true"
      />

      <div className="relative z-10 max-w-3xl flex flex-col gap-4">
        <div>
          <span className="text-[11px] font-extrabold uppercase tracking-widest text-red-200">
            {t("wholesaleMarketplace")}
          </span>
          <h1 className="font-display font-extrabold text-2xl sm:text-3xl lg:text-4xl text-white tracking-tight mt-1 text-balance">
            {t("stockBusiness")}{" "}
            <em className="not-italic text-red-200">{t("growConfidence")}</em>
          </h1>
        </div>

        {/* Bottom Bar: Stats + Verified Action */}
        <div className="flex flex-wrap items-center justify-between gap-4 pt-3 border-t border-white/15">
          <div className="flex items-center divide-x divide-white/20">
            <div className="pr-4 sm:pr-6">
              <b className="font-display font-extrabold text-base sm:text-lg tabular-nums">
                {formatNumber(totalCount)}
              </b>
              <small className="block text-[11px] text-red-100/80 font-medium">
                {t("products")}
              </small>
            </div>
            <div className="px-4 sm:px-6">
              <b className="font-display font-extrabold text-base sm:text-lg tabular-nums">
                {formatNumber(inStockCount)}
              </b>
              <small className="block text-[11px] text-red-100/80 font-medium">
                {t("inStock")}
              </small>
            </div>
            <div className="pl-4 sm:px-6">
              <b className="font-display font-extrabold text-base sm:text-lg tabular-nums">
                {formatNumber(categoriesCount)}
              </b>
              <small className="block text-[11px] text-red-100/80 font-medium">
                {t("categories")}
              </small>
            </div>
          </div>

          <div>
            <button
              type="button"
              onClick={onSupplierAssurance}
              className="inline-flex min-h-11 items-center gap-2 px-3.5 py-2 text-xs font-bold text-white bg-white/10 hover:bg-white/20 active:bg-white/25 border border-white/25 hover:border-white/50 rounded-xl transition-[background-color,border-color,color] cursor-pointer backdrop-blur-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
            >
              <PackageCheck size={16} aria-hidden="true" />
              <span>{t("verifiedSuppliers")}</span>
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}
