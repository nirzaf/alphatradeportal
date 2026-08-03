import type { User } from "@/types";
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

  return (
    <div className="mobileTabBar">
      {user.role === "buyer" && (
        <button className={view === "catalog" ? "active" : ""} onClick={() => setView("catalog")}>
          <Store size={18} />Catalog
        </button>
      )}
      <button className={view === "buyer" || view === "admin" ? "active" : ""} onClick={() => setView(user.role)}>
        {user.role === "admin" ? <ShieldCheck size={18} /> : <LayoutDashboard size={18} />}Dashboard
      </button>
      {user.role === "buyer" && (
        <button onClick={() => setCartOpen(true)}>
          <ShoppingCart size={18} />Cart{cartCount > 0 ? ` (${cartCount})` : ""}
        </button>
      )}
      <button>
        <Bell size={18} />Alerts
      </button>
    </div>
  );
}
