import { useState } from "react";
import { LanguageSwitcher, useLanguage } from "@alphatrade/shared";
import { NotificationMenu } from "@alphatrade/shared/api";
import type { PortalData, User } from "@alphatrade/shared";
import { useCart } from "@/contexts/CartContext";
import {
  Bell, Headphones, LayoutDashboard,
  LogOut, Menu, Search, ShoppingCart, Store, X,
} from "lucide-react";

type Props = {
  user: User;
  portalData: PortalData;
  setCartOpen: (v: boolean) => void;
  view: string;
  setView: (v: "catalog" | "buyer") => void;
  onLogout: () => void;
  onProfile: () => void;
  searchQuery: string;
  onSearchChange: (query: string) => void;
};

export default function Header({ user, portalData, setCartOpen, view, setView, onLogout, onProfile, searchQuery, onSearchChange }: Props) {
  const { cartCount } = useCart();
  const { t } = useLanguage();
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const initials = user.name.split(" ").map(word => word[0]).join("").slice(0, 2).toUpperCase() || "TB";

  return (
    <>
      <div className="announcement">
        <span className="announcementText" />
        <span className="announcementHelp"><Headphones size={14} aria-hidden="true" /> {t("needHelp")} +94 77 123 4567</span>
      </div>

      <header>
        <button className="iconButton mobileOnly" aria-label={t("openMenu")}><Menu aria-hidden="true" /></button>
        <a className="brand" href="/"><span className="brandMark">A</span><span><b>ALPHA</b><small>TRADE CENTER</small></span></a>
        <label className="search" aria-label={t("searchProducts")}>
          <Search size={19} />
          <input name="catalog-search" value={searchQuery} onChange={e => onSearchChange(e.target.value)} placeholder={t("searchProducts")} />
          {searchQuery && <button aria-label={t("clearSearch")} onClick={() => onSearchChange("")}><X size={16} /></button>}
        </label>
        <div className="viewSwitch">
          <button className={view === "catalog" ? "active" : ""} onClick={() => setView("catalog")}>
            <Store size={15} aria-hidden="true" /> {t("catalog")}
          </button>
          <button className={view === "buyer" ? "active" : ""} onClick={() => setView("buyer")}>
            <LayoutDashboard size={15} aria-hidden="true" /> {t("dashboard")}
          </button>
        </div>
        <nav>
          <button className="iconButton" aria-label={t("notifications")} onClick={() => setNotificationsOpen(v => !v)}>
            <Bell size={21} aria-hidden="true" />{!notificationsOpen && <i />}
          </button>
          <button className="account" onClick={onProfile}>
            <span>{initials}</span>
            <span>
              <small>{t("verifiedBuyer")}</small>
              <b>{user.name}</b>
            </span>
          </button>
          <button className="logoutButton" onClick={onLogout} title={t("logout")}>
            <LogOut size={18} aria-hidden="true" /><span>{t("logout")}</span>
          </button>
          <button className="cartButton" onClick={() => setCartOpen(true)} aria-label={t("shoppingCart")}>
            <ShoppingCart size={21} aria-hidden="true" />
            <span className="cartText">{t("shoppingCart")}<small>{cartCount} {cartCount === 1 ? t("item") : t("items")}</small></span>
            {cartCount > 0 && <em>{cartCount}</em>}
          </button>
        </nav>
        <LanguageSwitcher />
        {notificationsOpen && (
          <NotificationMenu user={user} portalData={portalData} onClose={() => setNotificationsOpen(false)} />
        )}
      </header>
    </>
  );
}
