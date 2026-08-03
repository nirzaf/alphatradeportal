import type { User } from "@/types";
import { useLanguage } from "@/i18n";
import { useCart } from "@/contexts/CartContext";
import { LayoutDashboard, Bell, ShoppingCart, Store, ShieldCheck } from "lucide-react";

type Props = {
  user: User;
  view: string;
  setView: (v: "catalog" | "buyer" | "admin") => void;
  setCartOpen: (v: boolean) => void;
};

export default function MobileTabBar({ user, view, setView, setCartOpen }: Props) {
  const { cartCount } = useCart();
  const { t } = useLanguage();

  return (
    <div className="mobileTabBar">
      {user.role === "buyer" && (
        <button className={view === "catalog" ? "active" : ""} onClick={() => setView("catalog")}>
          <Store size={18} aria-hidden="true" />{t("catalog")}
        </button>
      )}
      <button className={view === "buyer" || view === "admin" ? "active" : ""} onClick={() => setView(user.role)}>
        {user.role === "admin" ? <ShieldCheck size={18} aria-hidden="true" /> : <LayoutDashboard size={18} aria-hidden="true" />}{t("dashboard")}
      </button>
      {user.role === "buyer" && (
        <button onClick={() => setCartOpen(true)}>
          <ShoppingCart size={18} aria-hidden="true" />{t("shoppingCart")}{cartCount > 0 ? ` (${cartCount})` : ""}
        </button>
      )}
      <button>
        <Bell size={18} aria-hidden="true" />{t("notifications")}
      </button>
    </div>
  );
}
