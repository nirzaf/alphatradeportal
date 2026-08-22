import React from "react";
import { useLanguage, cn } from "@alphatrade/shared";
import { useCart } from "@/contexts/CartContext";
import { ShoppingBag, ShoppingCart, Store } from "lucide-react";

type Props = {
  user?: unknown;
  view: string;
  setView: (v: "catalog" | "buyer") => void;
  onOpenBuyerSection: (section: "orders") => void;
  setCartOpen: (v: boolean) => void;
};

export default function MobileTabBar({ view, setView, onOpenBuyerSection, setCartOpen }: Props) {
  const { cartCount } = useCart();
  const { t } = useLanguage();

  return (
    <nav
      className="fixed bottom-0 left-0 right-0 z-40 bg-white/95 backdrop-blur-md border-t border-slate-200 px-2 pt-1.5 pb-[calc(6px+env(safe-area-inset-bottom,0px))] flex items-center justify-around md:hidden shadow-lg"
      aria-label={t("portalNavigation")}
    >
      <button
        type="button"
        className={cn(
          "flex min-h-11 min-w-16 flex-col items-center justify-center gap-1 rounded-xl px-3 py-1 transition-[background-color,color,box-shadow] cursor-pointer select-none text-[11px] font-bold font-sans",
          view === "catalog"
            ? "text-brand"
            : "text-slate-500 hover:text-slate-800",
        )}
        onClick={() => setView("catalog")}
        aria-current={view === "catalog" ? "page" : undefined}
      >
        <Store size={20} aria-hidden="true" />
        <span>{t("catalog")}</span>
      </button>

      <button
        type="button"
        className={cn(
          "flex min-h-11 min-w-16 flex-col items-center justify-center gap-1 rounded-xl px-3 py-1 transition-[background-color,color,box-shadow] cursor-pointer select-none text-[11px] font-bold font-sans",
          view === "buyer"
            ? "text-brand"
            : "text-slate-500 hover:text-slate-800",
        )}
        onClick={() => onOpenBuyerSection("orders")}
        aria-current={view === "buyer" ? "page" : undefined}
      >
          <ShoppingBag size={20} aria-hidden="true" />
        <span>{t("myOrders")}</span>
      </button>

      <button
        type="button"
        onClick={() => setCartOpen(true)}
        aria-label={`${t("cart")}${cartCount > 0 ? ` (${cartCount})` : ""}`}
        className="relative flex min-h-11 min-w-16 flex-col items-center justify-center gap-1 rounded-xl px-3 py-1 text-[11px] font-bold font-sans text-slate-500 transition-[background-color,color,box-shadow] cursor-pointer select-none hover:text-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
      >
        <span className="relative flex items-center justify-center">
          <ShoppingCart size={20} aria-hidden="true" />
          {cartCount > 0 && (
            <em className="not-italic absolute -top-1.5 -right-2 size-4.5 rounded-full bg-brand text-white text-[10px] font-extrabold flex items-center justify-center ring-2 ring-white" aria-hidden="true">
              {cartCount}
            </em>
          )}
        </span>
        <span>{t("cart")}</span>
      </button>
    </nav>
  );
}
