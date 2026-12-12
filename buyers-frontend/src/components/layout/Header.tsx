import React, { lazy, Suspense, useEffect, useRef, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import {
  AsyncButton,
  BrandLogo,
  LanguageSwitcher,
  Tooltip,
  resolvePortalUrl,
  useNotifications,
  NotificationIntentPrompt,
  useLanguage,
} from "@alphatrade/shared";
import { notificationMenuId } from "@alphatrade/shared/api/notification-menu";
import type { NotificationDestination } from "@alphatrade/shared/api";
import type { BusinessContent, PortalData, User } from "@alphatrade/shared";
import { useCart } from "@/contexts/CartContext";
import {
  Bell,
  ChevronDown,
  Headphones,
  Heart,
  LayoutDashboard,
  ShoppingBag,
  Sparkles,
  LogOut,
  ShoppingCart,
  ShieldCheck,
  Store,
  User as UserIcon,
  MessageSquare,
  ExternalLink,
} from "lucide-react";

const NotificationMenu = lazy(
  () => import("@alphatrade/shared/components/common/NotificationMenu"),
);

type Props = {
  user: User;
  portalData: PortalData;
  setCartOpen: (v: boolean) => void;
  setView: (v: "catalog" | "buyer") => void;
  onOpenBuyerSection: (section: "overview" | "orders" | "saved") => void;
  onLogout: () => void | Promise<void>;
  onProfile: () => void;
  onPromotionPrivacy?: () => void;
  promotionPending?: boolean;
  onFeedback?: () => void;
  onNotificationNavigate?: (destination: NotificationDestination) => void;
  businessContent: BusinessContent;
  view?: "catalog" | "buyer";
  catalogSearch?: React.ReactNode;
};

export default function Header({
  user,
  setCartOpen,
  onLogout,
  onProfile,
  onPromotionPrivacy,
  promotionPending = false,
  onFeedback,
  onNotificationNavigate = () => undefined,
  businessContent,
  view = "catalog",
  catalogSearch,
}: Props) {
  const { cartCount, productCount, cartTotal } = useCart();
  const { t, formatCurrency, formatNumber } = useLanguage();
  const notificationQuery = useNotifications(user.id, 20, {
    realtime: true,
    surface: "buyer",
    role: user.role,
  });
  const location = useLocation();
  const buyerSection = new URLSearchParams(location.search).get("buyerSection") ?? "overview";
  function destination(nextView: "catalog" | "buyer", section = "overview") {
    const params = new URLSearchParams(location.search);
    params.delete("product");
    params.delete("buyerOrder");
    if (nextView === "catalog") {
      params.delete("view");
      params.delete("buyerSection");
    } else {
      params.set("view", "buyer");
      if (section === "overview") params.delete("buyerSection");
      else params.set("buyerSection", section);
    }
    return { pathname: location.pathname, search: params.toString() };
  }
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const accountMenuRef = useRef<HTMLDivElement>(null);
  const accountMenuItemsRef = useRef<HTMLDivElement>(null);
  const accountMenuTriggerRef = useRef<HTMLButtonElement>(null);
  const notificationTriggerRef = useRef<HTMLButtonElement>(null);
  const unreadNotificationCount = Math.max(0, notificationQuery.data?.unreadCount ?? 0);
  const notificationLabel =
    unreadNotificationCount > 0
      ? t("notificationsWithCount", { count: unreadNotificationCount })
      : t("notifications");

  async function handleLogout() {
    if (loggingOut) return;
    setLoggingOut(true);
    try {
      await onLogout();
    } finally {
      setLoggingOut(false);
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
      if (event.key === "Escape") {
        event.preventDefault();
        accountMenuTriggerRef.current?.focus();
        setAccountMenuOpen(false);
      }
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
    const items = Array.from(
      accountMenuItemsRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [],
    );
    if (!items.length) return;
    const index = items.indexOf(document.activeElement as HTMLElement);
    const focusItem = (nextIndex: number) =>
      items[(nextIndex + items.length) % items.length]?.focus();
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
      <div className="border-b border-slate-800 bg-slate-900 text-xs text-slate-200">
        <div
          className={
            catalogSearch
              ? "mx-auto flex max-w-[1320px] flex-wrap items-center justify-between gap-x-3 gap-y-1 px-3 text-[11px] md:px-4 md:text-xs lg:px-6"
              : "hidden items-center justify-between px-4 py-2 sm:flex"
          }
        >
          <span
            className="hidden min-h-7 items-center gap-2 font-medium md:flex"
            aria-live="polite"
          >
            <Sparkles size={13} className="text-amber-400 shrink-0" aria-hidden="true" />
            <span>
              {t("announcementMessage", {
                amount: formatCurrency(businessContent.delivery_free_threshold),
              })}
            </span>
          </span>
          <span
            className={
              catalogSearch
                ? "flex items-center gap-1.5 font-medium"
                : "hidden items-center gap-1.5 font-medium sm:flex"
            }
          >
            {businessContent.support_mobile_enabled && (
              <span className="inline-flex items-center gap-1">
                <Headphones size={14} className="shrink-0 text-slate-300" aria-hidden="true" />
                <span className="hidden md:inline">{t("needHelp")}</span>
                {catalogSearch ? (
                  <a
                    className="inline-flex min-h-11 items-center font-bold text-white underline underline-offset-2 focus-visible:outline-white md:min-h-8"
                    href={`tel:${businessContent.support_mobile_number.replace(/[^+0-9]/g, "")}`}
                  >
                    {businessContent.support_mobile_number}
                  </a>
                ) : (
                  <strong className="font-bold text-white tracking-wide">
                    {businessContent.support_mobile_number}
                  </strong>
                )}
              </span>
            )}
          </span>
          {catalogSearch &&
            /^\+[1-9][0-9]{1,14}$/.test(businessContent.whatsapp_contact_number ?? "") && (
              <a
                className="inline-flex min-h-11 items-center underline md:min-h-8"
                href={`https://wa.me/${businessContent.whatsapp_contact_number?.slice(1)}?text=${encodeURIComponent(t("whatsappChatGreeting"))}`}
                target="_blank"
                rel="noopener noreferrer"
              >
                {t("whatsappChannelTitle")}
              </a>
            )}
          {catalogSearch && onPromotionPrivacy && (
            <button
              type="button"
              onClick={onPromotionPrivacy}
              aria-haspopup="dialog"
              aria-label={t("promotionPrivacyTitle")}
              aria-describedby={promotionPending ? "store-privacy-pending" : undefined}
              className="inline-flex min-h-11 items-center gap-1 text-white md:hidden"
            >
              <ShieldCheck size={14} aria-hidden="true" />
              {t("promotionPrivacyNav")}
              {promotionPending && (
                <span id="store-privacy-pending" className="sr-only">
                  {t("promotionPending")}
                </span>
              )}
            </button>
          )}
          {catalogSearch && renderWorkflowNavigation()}
        </div>
      </div>

      {/* Main App Header */}
      <header
        className={
          catalogSearch
            ? "sticky -top-[52px] z-40 bg-white shadow-card has-[button:focus-visible]:top-0 has-[select:focus-visible]:top-0 has-[a:focus-visible]:top-0 has-[[aria-expanded=true]]:top-0 md:top-0 md:border-b-2 md:border-brand"
            : "sticky top-0 z-40 bg-white/95 backdrop-blur-md border-b border-slate-200 px-4 sm:px-6 lg:px-8 py-1.5 sm:py-3 flex items-center justify-between gap-2 sm:gap-4"
        }
      >
        {catalogSearch ? (
          <div className="mx-auto max-w-[1320px] px-3 pb-2 pt-1 md:py-2 md:px-4 lg:px-6">
            <div className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-x-1 gap-y-1 md:min-h-12 md:grid-cols-[auto_minmax(0,1fr)_auto_auto] md:gap-x-4">
              {renderHeaderContent()}
            </div>
          </div>
        ) : (
          renderHeaderContent()
        )}
      </header>
      <NotificationIntentPrompt user={user} surface="buyer" onContinue={onNotificationNavigate} />
    </>
  );

  function renderWorkflowNavigation() {
    return (
      <nav
        aria-label={t("portalNavigation")}
        className={
          catalogSearch ? "hidden items-center gap-1 md:flex" : "hidden md:flex items-center gap-1"
        }
      >
        <Link
          to={destination("catalog")}
          className={
            catalogSearch
              ? "inline-flex min-h-8 items-center gap-1.5 rounded px-2 text-xs font-bold text-white hover:bg-slate-700 focus-visible:outline-2 focus-visible:outline-white"
              : `inline-flex min-h-11 items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-bold transition-colors hover:bg-slate-100 hover:text-slate-900 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand ${view === "catalog" ? "bg-brand-soft text-brand-dark" : "text-slate-700"}`
          }
          aria-label={t("catalog")}
          aria-current={view === "catalog" ? "page" : undefined}
        >
          <Store size={15} aria-hidden="true" />
          <span>{t("catalog")}</span>
        </Link>
        <Link
          to={destination("buyer", "orders")}
          className={
            catalogSearch
              ? "inline-flex min-h-8 items-center gap-1.5 rounded px-2 text-xs font-bold text-white hover:bg-slate-700 focus-visible:outline-2 focus-visible:outline-white"
              : `inline-flex min-h-11 items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-bold transition-colors hover:bg-brand hover:text-white cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand ${view === "buyer" && buyerSection === "orders" ? "bg-brand-soft text-brand-dark" : "text-slate-700"}`
          }
          aria-label={t("myOrders")}
          aria-current={view === "buyer" && buyerSection === "orders" ? "page" : undefined}
        >
          <ShoppingBag size={15} aria-hidden="true" />
          <span>{t("myOrders")}</span>
        </Link>
        {onPromotionPrivacy && (
          <Tooltip label={t("promotionPrivacyNav")}>
            <button
              type="button"
              aria-label={t("promotionPrivacyTitle")}
              aria-describedby={promotionPending ? "buyer-promotion-pending-desktop" : undefined}
              aria-haspopup="dialog"
              onClick={onPromotionPrivacy}
              className={
                catalogSearch
                  ? "relative inline-flex min-h-8 min-w-8 items-center justify-center gap-2 rounded px-2 text-xs font-bold text-white hover:bg-slate-700 focus-visible:outline-2 focus-visible:outline-white"
                  : "relative inline-flex min-h-11 min-w-11 items-center justify-center gap-2 rounded-xl px-3 text-xs font-bold text-slate-700 hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
              }
            >
              <ShieldCheck size={16} aria-hidden="true" />
              <span className="hidden xl:inline">{t("promotionPrivacyNav")}</span>
              {promotionPending && (
                <>
                  <span
                    className="absolute top-1 right-1 size-2 rounded-full bg-brand"
                    aria-hidden="true"
                  />
                  <span id="buyer-promotion-pending-desktop" className="sr-only">
                    {t("promotionPending")}
                  </span>
                </>
              )}
            </button>
          </Tooltip>
        )}
      </nav>
    );
  }

  function renderHeaderContent() {
    return (
      <>
        {/* Brand Logo */}
        <Link
          className={
            catalogSearch
              ? "col-start-1 row-start-1 flex min-h-11 items-center gap-1.5 text-brand-black"
              : "shrink-0 flex items-center"
          }
          to={destination("catalog")}
          aria-label="ALPHA TRADE CENTRE"
        >
          <BrandLogo className="shrink-0" />
          {catalogSearch && (
            <span
              aria-hidden="true"
              translate="no"
              className="hidden font-display text-sm leading-none font-extrabold tracking-tight min-[23.75rem]:block md:hidden lg:block"
            >
              ALPHA<span className="text-brand-dark"> TRADE</span>
              <span className="mt-1 block text-[10px] tracking-[0.36em]">CENTRE</span>
            </span>
          )}
        </Link>

        {/* Primary Buyer Workflow Navigation */}
        {catalogSearch && (
          <div className="col-span-3 col-start-1 row-start-2 min-w-0 md:col-span-1 md:col-start-2 md:row-start-1">
            {catalogSearch}
          </div>
        )}
        {!catalogSearch && renderWorkflowNavigation()}

        {/* Actions & Navigation */}
        <nav
          className={
            catalogSearch
              ? "col-start-2 row-start-1 flex items-center gap-1 md:col-start-3 lg:gap-2"
              : "flex items-center gap-1.5 sm:gap-3"
          }
        >
          {/* Notifications */}
          <Tooltip label={t("notifications")}>
            <button
              ref={notificationTriggerRef}
              className="relative size-11 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 active:bg-slate-100 flex items-center justify-center text-slate-700 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
              type="button"
              aria-label={notificationLabel}
              aria-controls={notificationMenuId(user.id)}
              aria-expanded={notificationsOpen}
              onClick={() => setNotificationsOpen((v) => !v)}
            >
              <Bell size={19} aria-hidden="true" />
              {unreadNotificationCount > 0 && (
                <span
                  className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 bg-brand text-white text-[10px] font-extrabold rounded-full flex items-center justify-center shadow-xs ring-2 ring-white animate-in zoom-in duration-200"
                  aria-hidden="true"
                >
                  {unreadNotificationCount > 9 ? "9+" : unreadNotificationCount}
                </span>
              )}
            </button>
          </Tooltip>

          {/* Account Menu */}
          <div className="relative" ref={accountMenuRef}>
            <button
              ref={accountMenuTriggerRef}
              className="relative flex items-center gap-1 sm:gap-2.5 p-1 sm:p-1.5 pl-1 sm:pl-2 pr-1.5 sm:pr-3 min-h-11 bg-white hover:bg-slate-50 border border-slate-200 rounded-xl transition-[background-color,border-color,color,box-shadow] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
              type="button"
              aria-label={catalogSearch ? t("accountMenu") : undefined}
              aria-expanded={accountMenuOpen}
              aria-haspopup="menu"
              onClick={() => setAccountMenuOpen((open) => !open)}
            >
              <span className="size-8 rounded-lg bg-brand-soft text-brand-dark font-display font-extrabold text-xs flex items-center justify-center shrink-0">
                {initials}
              </span>
              <span className="hidden xl:flex flex-col text-left">
                <small className="text-[10px] uppercase font-extrabold tracking-wider text-emerald-700">
                  {user.role === "super_admin" ? t("superAdminPortal") : t("verifiedBuyer")}
                </small>
                <b className="text-xs font-bold text-slate-900 truncate max-w-[120px]">
                  {user.name}
                </b>
              </span>
              <ChevronDown size={14} className="text-slate-400 shrink-0" aria-hidden="true" />
              {promotionPending && (
                <>
                  <span
                    className="absolute -top-1 -right-1 size-2.5 rounded-full bg-brand"
                    aria-hidden="true"
                  />
                  <span className="sr-only">{t("promotionPending")}</span>
                </>
              )}
            </button>

            {accountMenuOpen && (
              <div
                ref={accountMenuItemsRef}
                className="absolute -right-24 mt-2 max-h-[min(65dvh,32rem)] w-60 overflow-y-auto bg-white sm:right-0 rounded-2xl border border-slate-200 shadow-xl p-2 z-50 animate-in fade-in zoom-in-95 duration-100"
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
                      <p className="text-xs font-bold text-slate-900 truncate leading-tight">
                        {user.name}
                      </p>
                      <p className="text-[10px] text-slate-500 truncate leading-tight mt-0.5">
                        {user.email}
                      </p>
                    </div>
                  </div>
                </div>

                <Link
                  to={destination("buyer")}
                  role="menuitem"
                  onClick={() => {
                    setAccountMenuOpen(false);
                  }}
                  className="w-full min-h-11 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 hover:text-slate-900 rounded-xl flex items-center gap-2.5 text-left transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                >
                  <LayoutDashboard
                    size={15}
                    className="text-slate-400 shrink-0"
                    aria-hidden="true"
                  />
                  <span>{t("overview")}</span>
                </Link>

                <Link
                  to={destination("buyer", "orders")}
                  role="menuitem"
                  onClick={() => {
                    setAccountMenuOpen(false);
                  }}
                  className="w-full min-h-11 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 hover:text-slate-900 rounded-xl flex items-center gap-2.5 text-left transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                >
                  <ShoppingBag size={15} className="text-slate-400 shrink-0" aria-hidden="true" />
                  <span>{t("myOrders")}</span>
                </Link>

                <Link
                  to={destination("buyer", "saved")}
                  role="menuitem"
                  onClick={() => {
                    setAccountMenuOpen(false);
                  }}
                  className="w-full min-h-11 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 hover:text-slate-900 rounded-xl flex items-center gap-2.5 text-left transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                >
                  <Heart size={15} className="text-slate-400 shrink-0" aria-hidden="true" />
                  <span>{t("favourites")}</span>
                </Link>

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

                {onPromotionPrivacy && (
                  <button
                    type="button"
                    role="menuitem"
                    aria-haspopup="dialog"
                    onClick={() => {
                      setAccountMenuOpen(false);
                      onPromotionPrivacy();
                    }}
                    className="w-full min-h-11 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 hover:text-slate-900 rounded-xl flex items-center gap-2.5 text-left transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                  >
                    <ShieldCheck size={15} className="text-slate-400 shrink-0" aria-hidden="true" />
                    <span>{t("promotionPrivacyTitle")}</span>
                  </button>
                )}

                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setAccountMenuOpen(false);
                    onFeedback?.();
                  }}
                  className="w-full min-h-11 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 hover:text-slate-900 rounded-xl flex items-center gap-2.5 text-left transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                >
                  <MessageSquare size={15} className="text-slate-400 shrink-0" aria-hidden="true" />
                  <span>{t("sendFeedback")}</span>
                </button>

                {user.role === "super_admin" && (
                  <>
                    <div className="border-t border-slate-100 my-1" />
                    <a
                      href={resolvePortalUrl("admin")}
                      role="menuitem"
                      onClick={() => setAccountMenuOpen(false)}
                      className="w-full min-h-11 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 hover:text-slate-900 rounded-xl flex items-center gap-2.5 text-left transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                    >
                      <ExternalLink
                        size={15}
                        className="text-slate-400 shrink-0"
                        aria-hidden="true"
                      />
                      <span>{t("adminConsole")}</span>
                    </a>
                    <a
                      href={resolvePortalUrl("superAdmin")}
                      role="menuitem"
                      onClick={() => setAccountMenuOpen(false)}
                      className="w-full min-h-11 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 hover:text-slate-900 rounded-xl flex items-center gap-2.5 text-left transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                    >
                      <ExternalLink
                        size={15}
                        className="text-slate-400 shrink-0"
                        aria-hidden="true"
                      />
                      <span>{t("superAdminPortal")}</span>
                    </a>
                  </>
                )}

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
            className={`relative flex items-center min-h-11 gap-2.5 px-3 sm:px-3.5 py-2 text-white rounded-xl shadow-xs transition-[background-color,box-shadow,transform] cursor-pointer select-none focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-brand focus-visible:ring-offset-2 ${catalogSearch ? "min-w-11 bg-brand-btn hover:bg-brand-btn-hover active:bg-brand-btn-hover" : "bg-brand hover:bg-brand-dark active:bg-brand-dark"}`}
            onClick={() => setCartOpen(true)}
            aria-haspopup="dialog"
            aria-label={t("shoppingCart")}
            aria-describedby={catalogSearch ? "catalog-cart-summary" : undefined}
          >
            <ShoppingCart size={19} aria-hidden="true" />
            <span className="hidden lg:flex flex-col text-left leading-tight">
              <span className="text-xs font-bold font-display">{t("shoppingCart")}</span>
              <small className="text-[10px] text-red-100/90 font-medium">
                {t("cartItemsSummary", {
                  products: formatNumber(productCount),
                  units: formatNumber(cartCount),
                })}
              </small>
              <small className="text-[10px] text-red-100/90 font-medium">
                {t("cartSubtotalSummary", { amount: formatCurrency(cartTotal) })}
              </small>
            </span>
            {productCount > 0 && (
              <span className="lg:hidden absolute -top-1.5 -right-1.5 size-5 rounded-full bg-white text-brand font-bold text-[11px] flex items-center justify-center shadow-xs border-2 border-brand">
                {productCount}
              </span>
            )}
            <span
              id={catalogSearch ? "catalog-cart-summary" : undefined}
              className="sr-only"
              aria-live="polite"
              aria-atomic="true"
            >
              {t("cartItemsSummary", {
                products: formatNumber(productCount),
                units: formatNumber(cartCount),
              })}
              {catalogSearch &&
                ` · ${t("cartSubtotalSummary", { amount: formatCurrency(cartTotal) })}`}
            </span>
          </button>
        </nav>

        {/* Language Switcher */}
        {catalogSearch ? (
          <div className="col-start-3 row-start-1 md:col-start-4 [&_select]:w-16">
            <LanguageSwitcher compact />
          </div>
        ) : (
          <LanguageSwitcher compact />
        )}

        {/* Notification Flyout Menu */}
        {notificationsOpen && (
          <Suspense fallback={null}>
            <NotificationMenu
              user={user}
              onClose={() => setNotificationsOpen(false)}
              onNavigate={onNotificationNavigate}
              surface="buyer"
              triggerRef={notificationTriggerRef}
            />
          </Suspense>
        )}
      </>
    );
  }
}
