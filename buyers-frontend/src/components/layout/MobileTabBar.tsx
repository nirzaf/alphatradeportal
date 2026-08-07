import { useLanguage } from "@alphatrade/shared";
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
    <nav className="mobileTabBar" aria-label={t("portalNavigation")}>
      <button type="button" className={view === "catalog" ? "active" : ""} onClick={() => setView("catalog")}>
        <Store size={18} aria-hidden="true" />{t("catalog")}
      </button>
      <button type="button" className={view === "buyer" ? "active" : ""} onClick={() => setView("buyer")}>
        <LayoutDashboard size={18} aria-hidden="true" />{t("dashboard")}
      </button>
      <button type="button" onClick={() => setCartOpen(true)}>
        <ShoppingCart size={18} aria-hidden="true" />{t("shoppingCart")}{cartCount > 0 ? ` (${cartCount})` : ""}
      </button>
    </nav>
  );
}
