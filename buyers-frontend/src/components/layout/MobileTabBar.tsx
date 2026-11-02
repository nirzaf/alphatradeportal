import { Link, useLocation } from "react-router-dom";
import { useLanguage, cn } from "@alphatrade/shared";
import { useCart } from "@/contexts/CartContext";
import { ShieldCheck, ShoppingBag, ShoppingCart, Store } from "lucide-react";

type Props = {
  user?: unknown;
  view: string;
  setView: (v: "catalog" | "buyer") => void;
  onOpenBuyerSection: (section: "orders") => void;
  setCartOpen: (v: boolean) => void;
  onPromotionPrivacy?: () => void;
  promotionPending?: boolean;
};

export default function MobileTabBar({
  view,
  setCartOpen,
  onPromotionPrivacy,
  promotionPending = false,
}: Props) {
  const location = useLocation();
  const params = new URLSearchParams(location.search);
  const ordersActive = view === "buyer" && params.get("buyerSection") === "orders";
  function destination(orders: boolean) {
    const next = new URLSearchParams(params);
    next.delete("product");
    next.delete("buyerOrder");
    if (orders) {
      next.set("view", "buyer");
      next.set("buyerSection", "orders");
    } else {
      next.delete("view");
      next.delete("buyerSection");
    }
    return { pathname: location.pathname, search: next.toString() };
  }
  const { cartCount, productCount } = useCart();
  const { t, formatNumber } = useLanguage();

  return (
    <nav
      className="fixed bottom-0 left-0 right-0 z-40 bg-white/95 backdrop-blur-md border-t border-slate-200 px-2 pt-0.5 pb-[calc(2px+env(safe-area-inset-bottom,0px))] flex items-center justify-around md:hidden shadow-lg"
      aria-label={t("portalNavigation")}
    >
      <Link
        to={destination(false)}
        className={cn(
          "flex min-h-11 min-w-11 flex-1 flex-col items-center justify-center gap-0.5 rounded-xl px-1 py-1 transition-[background-color,color,box-shadow] cursor-pointer select-none text-[11px] font-bold font-sans",
          view === "catalog" ? "text-brand" : "text-slate-500 hover:text-slate-800",
        )}
        aria-current={view === "catalog" ? "page" : undefined}
      >
        <Store size={20} aria-hidden="true" />
        <span className="max-w-full truncate">{t("catalog")}</span>
      </Link>

      <Link
        to={destination(true)}
        className={cn(
          "flex min-h-11 min-w-11 flex-1 flex-col items-center justify-center gap-0.5 rounded-xl px-1 py-1 transition-[background-color,color,box-shadow] cursor-pointer select-none text-[11px] font-bold font-sans",
          ordersActive ? "text-brand" : "text-slate-500 hover:text-slate-800",
        )}
        aria-current={ordersActive ? "page" : undefined}
      >
        <ShoppingBag size={20} aria-hidden="true" />
        <span className="max-w-full truncate">{t("myOrders")}</span>
      </Link>

      {onPromotionPrivacy && (
        <button
          type="button"
          onClick={onPromotionPrivacy}
          aria-label={t("promotionPrivacyTitle")}
          aria-describedby={promotionPending ? "buyer-promotion-pending-mobile" : undefined}
          aria-haspopup="dialog"
          className="relative flex min-h-11 min-w-11 flex-1 flex-col items-center justify-center gap-0.5 rounded-xl px-1 py-1 text-[11px] font-bold font-sans text-slate-500 hover:text-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
        >
          <ShieldCheck size={20} aria-hidden="true" />
          <span className="max-w-full truncate">{t("promotionPrivacyNav")}</span>
          {promotionPending && (
            <>
              <span
                className="absolute top-0 right-1 size-2 rounded-full bg-brand"
                aria-hidden="true"
              />
              <span id="buyer-promotion-pending-mobile" className="sr-only">
                {t("promotionPending")}
              </span>
            </>
          )}
        </button>
      )}

      <button
        type="button"
        onClick={() => setCartOpen(true)}
        aria-label={`${t("cart")}${productCount > 0 ? ` (${t("cartItemsSummary", { products: formatNumber(productCount), units: formatNumber(cartCount) })})` : ""}`}
        className="relative flex min-h-11 min-w-11 flex-1 flex-col items-center justify-center gap-0.5 rounded-xl px-1 py-1 text-[11px] font-bold font-sans text-slate-500 transition-[background-color,color,box-shadow] cursor-pointer select-none hover:text-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
      >
        <span className="relative flex items-center justify-center">
          <ShoppingCart size={20} aria-hidden="true" />
          {productCount > 0 && (
            <em
              className="not-italic absolute -top-1.5 -right-2 size-4.5 rounded-full bg-brand text-white text-[10px] font-extrabold flex items-center justify-center ring-2 ring-white"
              aria-hidden="true"
            >
              {formatNumber(productCount)}
            </em>
          )}
        </span>
        <span className="max-w-full truncate">{t("cart")}</span>
      </button>
    </nav>
  );
}
