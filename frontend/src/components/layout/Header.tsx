import { useState } from "react";
import type { User, Product, PortalData } from "@/types";
import { useCart } from "@/contexts/CartContext";
import {
  Activity, Bell, ChevronRight, Headphones, LayoutDashboard,
  LogOut, Menu, Search, ShieldCheck, ShoppingCart, Store, X,
} from "lucide-react";
import NotificationMenu from "@/components/common/NotificationMenu";

type Props = {
  user: User;
  products: Product[];
  portalData: PortalData;
  cartOpen: boolean;
  setCartOpen: (v: boolean) => void;
  view: string;
  setView: (v: "catalog" | "buyer" | "admin") => void;
  onLogout: () => void;
  onProfile: () => void;
  refetch: () => void;
};

export default function Header({ user, products, portalData, cartOpen, setCartOpen, view, setView, onLogout, onProfile, refetch }: Props) {
  const { cartCount } = useCart();
  const [query, setQuery] = useState("");
  const [notificationsOpen, setNotificationsOpen] = useState(false);

  return (
    <>
      <div className="announcement">
        {user.role === "buyer" ? (
          <>
            <span className="announcementText" />
            <span className="announcementHelp"><Headphones size={14} /> Need help? +94 77 123 4567</span>
          </>
        ) : (
          <>
            <span><ShieldCheck size={14} /> Alpha Trade Center administration console</span>
            <span className="announcementHelp"><Activity size={14} /> All systems operational</span>
          </>
        )}
      </div>

      <header>
        <button className="iconButton mobileOnly" aria-label="Menu"><Menu /></button>
        <a className="brand" href="#"><span className="brandMark">A</span><span><b>ALPHA</b><small>TRADE CENTER</small></span></a>
        {user.role === "buyer" && (
          <label className="search" aria-label="Search products">
            <Search size={19} />
            <input value={query} onChange={e => setQuery(e.target.value)} placeholder="Search over 100,000 products..." />
            {query && <button onClick={() => setQuery("")}><X size={16} /></button>}
          </label>
        )}
        <div className="viewSwitch">
          {user.role === "buyer" && (
            <button className={view === "catalog" ? "active" : ""} onClick={() => setView("catalog")}>
              <Store size={15} /> Catalog
            </button>
          )}
          <button className={view === user.role ? "active" : ""} onClick={() => setView(user.role)}>
            {user.role === "admin" ? <ShieldCheck size={15} /> : <LayoutDashboard size={15} />} Dashboard
          </button>
        </div>
        <nav>
          <button className="iconButton" aria-label="Notifications" onClick={() => setNotificationsOpen(v => !v)}>
            <Bell size={21} />{!notificationsOpen && <i />}
          </button>
          <button className="account" onClick={onProfile}>
            <span>{user.role === "admin" ? "SA" : "MF"}</span>
            <span>
              <small>{user.role === "admin" ? "Administrator" : "Verified buyer"}</small>
              <b>{user.name}</b>
            </span>
          </button>
          <button className="logoutButton" onClick={onLogout} title="Log out">
            <LogOut size={18} /><span>Logout</span>
          </button>
          {user.role === "buyer" && (
            <button className="cartButton" onClick={() => setCartOpen(true)}>
              <ShoppingCart size={21} />
              <span className="cartText">My cart<small>{cartCount} {cartCount === 1 ? "item" : "items"}</small></span>
              {cartCount > 0 && <em>{cartCount}</em>}
            </button>
          )}
        </nav>
        {notificationsOpen && (
          <NotificationMenu user={user} onClose={() => setNotificationsOpen(false)} />
        )}
      </header>
    </>
  );
}
