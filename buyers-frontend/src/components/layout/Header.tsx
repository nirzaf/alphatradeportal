import React, { useEffect, useMemo, useRef, useState } from "react";
import { AsyncButton, BrandLogo, IconButton, LanguageSwitcher, Tooltip, useLanguage, cn } from "@alphatrade/shared";
import { NotificationMenu } from "@alphatrade/shared/api";
import type { BusinessContent, PortalData, Product, User } from "@alphatrade/shared";
import { useCart } from "@/contexts/CartContext";
import {
  Bell, ChevronDown, Headphones, LayoutDashboard, Sparkles,
  LogOut, Package, Search, ShoppingCart, Store, User as UserIcon, X,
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
  searchProducts: Product[];
  onProductSelect: (product: Product) => void;
  businessContent: BusinessContent;
};

export default function Header({
  user,
  portalData,
  setCartOpen,
  view,
  setView,
  onLogout,
  onProfile,
  searchQuery,
  onSearchChange,
  searchProducts,
  onProductSelect,
  businessContent,
}: Props) {
  const { cartCount } = useCart();
  const { t, formatCurrency } = useLanguage();
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [activeSuggestion, setActiveSuggestion] = useState(-1);
  const accountMenuRef = useRef<HTMLDivElement>(null);
  const accountMenuItemsRef = useRef<HTMLDivElement>(null);

  const searchSuggestions = useMemo(() => {
    const query = searchQuery.trim().toLocaleLowerCase();
    if (!query) return [];
    return searchProducts
      .filter((product) =>
        [product.name, product.sku, product.category, product.pack].some((value) =>
          value?.toLocaleLowerCase().includes(query),
        ),
      )
      .slice(0, 5);
  }, [searchProducts, searchQuery]);

  async function handleLogout() {
    if (loggingOut) return;
    setLoggingOut(true);
    try {
      await onLogout();
    } finally {
      setLoggingOut(false);
    }
  }

  function handleCatalogSearch(query: string) {
    setView("catalog");
    onSearchChange(query);
    setSearchOpen(Boolean(query.trim()));
    setActiveSuggestion(-1);
  }

  function selectSearchSuggestion(product: Product) {
    setView("catalog");
    onSearchChange(product.name);
    setSearchOpen(false);
    setActiveSuggestion(-1);
    onProductSelect(product);
  }

  function handleSearchKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Escape") {
      setSearchOpen(false);
      setActiveSuggestion(-1);
      return;
    }
    if (!searchSuggestions.length) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setSearchOpen(true);
      setActiveSuggestion((current) => (current + 1) % searchSuggestions.length);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setSearchOpen(true);
      setActiveSuggestion((current) =>
        current <= 0 ? searchSuggestions.length - 1 : current - 1,
      );
    } else if (event.key === "Enter" && searchOpen && activeSuggestion >= 0) {
      event.preventDefault();
      selectSearchSuggestion(searchSuggestions[activeSuggestion]);
    }
  }

  const initials =
    user.name
      .split(" ")
      .map((word) => word[0])
      .join("")
      .slice(0, 2)
      .toUpperCase() || "TB";

  useEffect(() => {
    if (!accountMenuOpen) return;
    const frame = window.requestAnimationFrame(() => {
      accountMenuItemsRef.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
    });
    const handlePointerDown = (event: PointerEvent) => {
      if (!accountMenuRef.current?.contains(event.target as Node)) {
        setAccountMenuOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setAccountMenuOpen(false);
    };
    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      window.cancelAnimationFrame(frame);
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [accountMenuOpen]);

  function handleAccountMenuKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
    const items = Array.from(accountMenuItemsRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? []);
    if (!items.length) return;
    const index = items.indexOf(document.activeElement as HTMLElement);
    const focusItem = (nextIndex: number) => items[(nextIndex + items.length) % items.length]?.focus();
    if (event.key === "ArrowDown") {
      event.preventDefault();
      focusItem(index < 0 ? 0 : index + 1);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      focusItem(index <= 0 ? items.length - 1 : index - 1);
    } else if (event.key === "Home") {
      event.preventDefault();
      items[0]?.focus();
    } else if (event.key === "End") {
      event.preventDefault();
      items[items.length - 1]?.focus();
    }
  }

  return (
    <>
      {/* Top Announcement Bar */}
      <div className="bg-slate-900 text-slate-200 text-xs px-4 py-2 flex items-center justify-between border-b border-slate-800">
        <span className="flex items-center gap-2 font-medium" aria-live="polite">
          <Sparkles size={13} className="text-amber-400 shrink-0" aria-hidden="true" />
          <span>
            {t("announcementMessage", {
              amount: formatCurrency(businessContent.delivery_free_threshold),
            })}
          </span>
        </span>
        <span className="hidden sm:flex items-center gap-1.5 text-slate-200 text-xs font-medium">
          <Headphones size={14} className="shrink-0 text-slate-300" aria-hidden="true" />
          {businessContent.support_mobile_enabled && (
            <span>
              {t("needHelp")} <strong className="font-bold text-white tracking-wide">{businessContent.support_mobile_number}</strong>
            </span>
          )}
        </span>
      </div>

      {/* Main App Header */}
      <header className="sticky top-0 z-40 bg-white/95 backdrop-blur-md border-b border-slate-200 px-4 sm:px-6 lg:px-8 py-3 flex items-center justify-between gap-4">
        {/* Brand Logo */}
        <a className="shrink-0 flex items-center" href="/" aria-label="ALPHA TRADE CENTRE">
          <BrandLogo />
        </a>

        {/* Search Bar */}
        <div className="hidden md:block relative flex-1 max-w-md mx-2">
          <label className="sr-only" htmlFor="catalog-search">{t("searchProducts")}</label>
          <Search
            size={18}
            className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none"
            aria-hidden="true"
          />
          <input
            id="catalog-search"
            name="catalog-search"
            value={searchQuery}
            onChange={(e) => handleCatalogSearch(e.target.value)}
            onFocus={() => setSearchOpen(Boolean(searchQuery.trim()))}
            onBlur={() => setSearchOpen(false)}
            onKeyDown={handleSearchKeyDown}
            placeholder={t("searchProducts")}
            role="combobox"
            aria-autocomplete="list"
            aria-expanded={searchOpen && searchSuggestions.length > 0}
            aria-controls="catalog-search-suggestions"
            aria-activedescendant={
              searchOpen && activeSuggestion >= 0
                ? `catalog-search-option-${searchSuggestions[activeSuggestion]?.id}`
                : undefined
            }
            autoComplete="off"
            spellCheck={false}
            className="w-full min-h-[42px] pl-10 pr-10 py-2 text-sm text-slate-900 bg-slate-100 hover:bg-slate-100/80 focus-visible:bg-white border border-transparent focus-visible:border-brand rounded-xl transition-[background-color,border-color,box-shadow,color] outline-none focus-visible:ring-3 focus-visible:ring-brand/20"
          />
          {searchQuery && (
            <div className="absolute right-2.5 flex items-center">
              <IconButton
                className="size-7 rounded-full bg-slate-200 hover:bg-slate-300 text-slate-600 grid place-items-center cursor-pointer"
                label={t("clearSearch")}
                icon={<X size={14} />}
                onClick={() => handleCatalogSearch("")}
              />
            </div>
          )}
          {searchOpen && searchSuggestions.length > 0 && (
            <div
              id="catalog-search-suggestions"
              role="listbox"
              aria-label={t("searchProducts")}
              className="absolute left-0 right-0 top-[calc(100%+8px)] z-50 overflow-hidden rounded-2xl border border-slate-200 bg-white p-1.5 shadow-xl"
            >
              {searchSuggestions.map((product, index) => (
                <button
                  key={product.id}
                  id={`catalog-search-option-${product.id}`}
                  type="button"
                  role="option"
                  aria-selected={activeSuggestion === index}
                  onMouseDown={(event) => event.preventDefault()}
                  onMouseEnter={() => setActiveSuggestion(index)}
                  onClick={() => selectSearchSuggestion(product)}
                  className={cn(
                    "flex w-full items-center gap-3 rounded-xl px-2.5 py-2 text-left transition-colors cursor-pointer",
                    activeSuggestion === index ? "bg-brand-soft" : "hover:bg-slate-50",
                  )}
                >
                  <span className="grid size-11 shrink-0 place-items-center overflow-hidden rounded-lg border border-slate-200 bg-slate-50">
                    {product.image || product.images[0] ? (
                      <img src={product.image || product.images[0]} alt="" className="size-full object-cover" width={88} height={88} />
                    ) : (
                      <Package size={18} className="text-slate-400" aria-hidden="true" />
                    )}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-bold text-slate-900">{product.name}</span>
                    <span className="block truncate text-[11px] font-medium text-slate-500">
                      {product.category} · {product.sku}
                    </span>
                  </span>
                  <span className="shrink-0 text-xs font-extrabold tabular-nums text-slate-900">
                    {formatCurrency(product.price)}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>

        {/* View Switch */}
        <div className="hidden lg:inline-flex items-center p-1 bg-slate-100 rounded-xl border border-slate-200">
          <button
            type="button"
            className={cn(
              "inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-bold rounded-lg transition-[background-color,color,box-shadow] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand",
              view === "catalog"
                ? "bg-white text-slate-900 shadow-2xs"
                : "text-slate-500 hover:text-slate-900"
            )}
            aria-label={t("catalog")}
            aria-pressed={view === "catalog"}
            onClick={() => setView("catalog")}
          >
            <Store size={15} aria-hidden="true" />
            <span>{t("catalog")}</span>
          </button>
          <button
            type="button"
            className={cn(
              "inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-bold rounded-lg transition-[background-color,color,box-shadow] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand",
              view === "buyer"
                ? "bg-white text-slate-900 shadow-2xs"
                : "text-slate-500 hover:text-slate-900"
            )}
            aria-label={t("dashboard")}
            aria-pressed={view === "buyer"}
            onClick={() => setView("buyer")}
          >
            <LayoutDashboard size={15} aria-hidden="true" />
            <span>{t("dashboard")}</span>
          </button>
        </div>

        {/* Actions & Navigation */}
        <nav className="flex items-center gap-3">
          {/* Notifications */}
          <Tooltip label={t("notifications")}>
            <button
              className="relative size-11 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 active:bg-slate-100 flex items-center justify-center text-slate-700 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
              type="button"
              aria-label={t("notifications")}
              aria-expanded={notificationsOpen}
              onClick={() => setNotificationsOpen((v) => !v)}
            >
              <Bell size={19} aria-hidden="true" />
              {(portalData.unreadNotifications ?? 0) > 0 && !notificationsOpen && (
                <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 bg-brand text-white text-[10px] font-extrabold rounded-full flex items-center justify-center shadow-xs ring-2 ring-white animate-in zoom-in duration-200" aria-live="polite" aria-atomic="true">
                  {(portalData.unreadNotifications ?? 0) > 9 ? "9+" : portalData.unreadNotifications}
                </span>
              )}
            </button>
          </Tooltip>

          {/* Account Menu */}
          <div className="relative" ref={accountMenuRef}>
            <button
              className="flex items-center gap-2.5 p-1.5 pl-2 pr-3 min-h-11 bg-white hover:bg-slate-50 border border-slate-200 rounded-xl transition-[background-color,border-color,color,box-shadow] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
              type="button"
              aria-expanded={accountMenuOpen}
              aria-haspopup="menu"
              onClick={() => setAccountMenuOpen((open) => !open)}
            >
              <span className="size-8 rounded-lg bg-brand-soft text-brand font-display font-extrabold text-xs flex items-center justify-center shrink-0">
                {initials}
              </span>
              <span className="hidden xl:flex flex-col text-left">
                <small className="text-[10px] uppercase font-extrabold tracking-wider text-emerald-700">
                  {t("verifiedBuyer")}
                </small>
                <b className="text-xs font-bold text-slate-900 truncate max-w-[120px]">
                  {user.name}
                </b>
              </span>
              <ChevronDown size={14} className="text-slate-400 shrink-0" aria-hidden="true" />
            </button>

            {accountMenuOpen && (
              <div
                ref={accountMenuItemsRef}
                className="absolute right-0 mt-2 w-60 bg-white rounded-2xl border border-slate-200 shadow-xl p-2 z-50 animate-in fade-in zoom-in-95 duration-100"
                role="menu"
                aria-label={t("accountMenu")}
                onKeyDown={handleAccountMenuKeyDown}
              >
                <div className="px-3 py-2 bg-slate-50/80 rounded-xl mb-1.5 border border-slate-100/80">
                  <div className="flex items-center gap-2.5">
                    <span className="size-7 rounded-lg bg-brand-soft text-brand font-display font-extrabold text-[11px] flex items-center justify-center shrink-0">
                      {initials}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-bold text-slate-900 truncate leading-tight">{user.name}</p>
                      <p className="text-[10px] text-slate-500 truncate leading-tight mt-0.5">{user.email}</p>
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setAccountMenuOpen(false);
                    onProfile();
                  }}
                  className="w-full min-h-11 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 hover:text-slate-900 rounded-xl flex items-center gap-2.5 text-left transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                >
                  <UserIcon size={15} className="text-slate-400 shrink-0" aria-hidden="true" />
                  <span>{t("manageProfile")}</span>
                </button>

                <div className="border-t border-slate-100 my-1" />

                <AsyncButton
                  className="w-full px-3 py-2 min-h-11 bg-transparent hover:bg-red-50 text-red-600 hover:text-red-700 active:bg-red-100 justify-start rounded-xl text-xs font-bold flex items-center gap-2.5 transition-colors cursor-pointer border-0 shadow-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-500"
                  type="button"
                  role="menuitem"
                  pending={loggingOut}
                  pendingLabel={t("submitting")}
                  onClick={() => void handleLogout()}
                >
                  <LogOut size={15} className="shrink-0 text-red-500" aria-hidden="true" />
                  <span>{t("logout")}</span>
                </AsyncButton>
              </div>
            )}
          </div>

          {/* Cart Button */}
          <button
            type="button"
            className="relative flex items-center min-h-11 gap-2.5 px-3.5 py-2 bg-brand hover:bg-brand-dark active:bg-brand-dark text-white rounded-xl shadow-xs transition-[background-color,box-shadow,transform] cursor-pointer select-none focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-brand focus-visible:ring-offset-2"
            onClick={() => setCartOpen(true)}
            aria-haspopup="dialog"
            aria-label={t("shoppingCart")}
          >
            <ShoppingCart size={19} aria-hidden="true" />
            <span className="hidden sm:flex flex-col text-left leading-tight">
              <span className="text-xs font-bold font-display">{t("shoppingCart")}</span>
              <small className="text-[10px] text-red-100/90 font-medium">
                {cartCount} {cartCount === 1 ? t("item") : t("items")}
              </small>
            </span>
            {cartCount > 0 && (
              <span className="sm:hidden absolute -top-1.5 -right-1.5 size-5 rounded-full bg-white text-brand font-bold text-[11px] flex items-center justify-center shadow-xs border-2 border-brand">
                {cartCount}
              </span>
            )}
            <span className="sr-only" aria-live="polite" aria-atomic="true">
              {t("cartItemsSummary", { products: cartCount, cases: cartCount })}
            </span>
          </button>
        </nav>

        {/* Language Switcher */}
        <LanguageSwitcher />

        {/* Notification Flyout Menu */}
        {notificationsOpen && (
          <NotificationMenu
            user={user}
            portalData={portalData}
            onClose={() => setNotificationsOpen(false)}
          />
        )}
      </header>
    </>
  );
}
