import React from "react";
import { useLanguage, cn } from "@alphatrade/shared";
import { useCart } from "@/contexts/CartContext";
import { LayoutDashboard, ShoppingCart, Store } from "lucide-react";

type Props = {
  user?: unknown;
  view: string;
  setView: (v: "catalog" | "buyer") => void;
  setCartOpen: (v: boolean) => void;
};

export default function MobileTabBar({ view, setView, setCartOpen }: Props) {
  const { cartCount } = useCart();
  const { t } = useLanguage();

  return (
    <nav
      className="mobileTabBar fixed bottom-0 left-0 right-0 z-40 bg-white/95 backdrop-blur-md border-t border-border px-2 py-1.5 flex items-center justify-around md:hidden shadow-lg"
      aria-label={t("portalNavigation")}
    >
      <button
        type="button"
        className={cn(
          "flex flex-col items-center justify-center gap-1 py-1 px-3 rounded-xl transition-all cursor-pointer select-none text-[11px] font-bold font-sans",
          view === "catalog"
            ? "text-brand active"
            : "text-slate-500 hover:text-slate-800"
        )}
        onClick={() => setView("catalog")}
      >
        <Store size={20} aria-hidden="true" />
        <span>{t("catalog")}</span>
      </button>

      <button
        type="button"
        className={cn(
          "flex flex-col items-center justify-center gap-1 py-1 px-3 rounded-xl transition-all cursor-pointer select-none text-[11px] font-bold font-sans",
          view === "buyer"
            ? "text-brand active"
            : "text-slate-500 hover:text-slate-800"
        )}
        onClick={() => setView("buyer")}
      >
        <LayoutDashboard size={20} aria-hidden="true" />
        <span>{t("dashboard")}</span>
      </button>

      <button
        type="button"
        onClick={() => setCartOpen(true)}
        className="flex flex-col items-center justify-center gap-1 py-1 px-3 rounded-xl transition-all cursor-pointer select-none text-[11px] font-bold font-sans text-slate-500 hover:text-slate-800 relative"
      >
        <span className="mobileTabIcon relative flex items-center justify-center">
          <ShoppingCart size={20} aria-hidden="true" />
          {cartCount > 0 && (
            <em className="not-italic absolute -top-1.5 -right-2 size-4.5 rounded-full bg-brand text-white text-[10px] font-extrabold flex items-center justify-center ring-2 ring-white">
              {cartCount}
            </em>
          )}
        </span>
        <span>{t("cart")}</span>
      </button>
    </nav>
  );
}
