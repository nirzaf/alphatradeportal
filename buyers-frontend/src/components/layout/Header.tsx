import { useEffect, useRef, useState } from "react";
import { AsyncButton, BrandLogo, IconButton, LanguageSwitcher, Tooltip, useLanguage } from "@alphatrade/shared";
import { NotificationMenu } from "@alphatrade/shared/api";
import type { PortalData, User } from "@alphatrade/shared";
import { useCart } from "@/contexts/CartContext";
import {
  Bell, ChevronDown, Headphones, LayoutDashboard, Sparkles,
  LogOut, Search, ShoppingCart, Store, X,
} from "lucide-react";

type Props = {
  user: User;
  portalData: PortalData;
  setCartOpen: (v: boolean) => void;
  view: string;
  setView: (v: "catalog" | "buyer") => void;
  onLogout: () => void | Promise<void>;
  onProfile: () => void;
  searchQuery: string;
  onSearchChange: (query: string) => void;
};

export default function Header({ user, portalData, setCartOpen, view, setView, onLogout, onProfile, searchQuery, onSearchChange }: Props) {
  const { cartCount } = useCart();
  const { t } = useLanguage();
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const accountMenuRef = useRef<HTMLDivElement>(null);
  async function handleLogout() { if (loggingOut) return; setLoggingOut(true); try { await onLogout(); } finally { setLoggingOut(false); } }
  const initials = user.name.split(" ").map(word => word[0]).join("").slice(0, 2).toUpperCase() || "TB";

  useEffect(() => {
    if (!accountMenuOpen) return;
    const handlePointerDown = (event: PointerEvent) => {
      if (!accountMenuRef.current?.contains(event.target as Node)) setAccountMenuOpen(false);
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setAccountMenuOpen(false);
    };
    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [accountMenuOpen]);

  return (
    <>
      <div className="announcement">
        <span className="announcementText" aria-live="polite"><Sparkles size={13} aria-hidden="true" />{t("announcementMessage")}</span>
        <span className="announcementHelp"><Headphones size={14} aria-hidden="true" /> {t("needHelp")} +94 77 123 4567</span>
      </div>

      <header>
        <a className="brand" href="/" aria-label="ALPHA TRADE CENTRE"><BrandLogo /></a>
        <label className="search" aria-label={t("searchProducts")}>
          <Search size={19} aria-hidden="true" />
          <input name="catalog-search" value={searchQuery} onChange={e => onSearchChange(e.target.value)} placeholder={t("searchProducts")} />
          {searchQuery && <IconButton className="searchClearControl" label={t("clearSearch")} icon={<X size={16} />} onClick={() => onSearchChange("")} />}
        </label>
        <div className="viewSwitch">
          <button type="button" className={view === "catalog" ? "active" : ""} aria-label={t("catalog")} aria-pressed={view === "catalog"} onClick={() => setView("catalog")}>
            <Store size={15} aria-hidden="true" /> {t("catalog")}
          </button>
          <button type="button" className={view === "buyer" ? "active" : ""} aria-label={t("dashboard")} aria-pressed={view === "buyer"} onClick={() => setView("buyer")}>
            <LayoutDashboard size={15} aria-hidden="true" /> {t("dashboard")}
          </button>
        </div>
        <nav>
          <Tooltip label={t("notifications")}>
            <button className="iconButton" type="button" aria-label={t("notifications")} aria-expanded={notificationsOpen} onClick={() => setNotificationsOpen(v => !v)}>
              <Bell size={21} aria-hidden="true" />{!notificationsOpen && <i aria-hidden="true" />}
            </button>
          </Tooltip>
          <div className="buyerAccountMenu" ref={accountMenuRef}>
          <button className="account" type="button" aria-expanded={accountMenuOpen} aria-haspopup="menu" onClick={() => setAccountMenuOpen(open => !open)}>
            <span>{initials}</span>
            <span>
              <small>{t("verifiedBuyer")}</small>
              <b>{user.name}</b>
            </span>
            <ChevronDown size={15} aria-hidden="true" />
          </button>
          {accountMenuOpen && <div className="buyerAccountDropdown" role="menu" aria-label={t("accountMenu")}>
            <button type="button" role="menuitem" onClick={() => { setAccountMenuOpen(false); onProfile(); }}>{t("manageProfile")}</button>
            <AsyncButton className="logoutButton" type="button" role="menuitem" pending={loggingOut} pendingLabel={t("submitting")} onClick={() => void handleLogout()}>
              <LogOut size={18} aria-hidden="true" /><span>{t("logout")}</span>
            </AsyncButton>
          </div>}
          </div>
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
