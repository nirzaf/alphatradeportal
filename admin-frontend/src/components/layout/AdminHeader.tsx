import { lazy, Suspense, useRef, useState } from "react";
import {
  AsyncButton,
  BrandLogo,
  IconButton,
  LanguageSwitcher,
  Tooltip,
  resolvePortalUrl,
  useLanguage,
  useNotifications,
} from "@alphatrade/shared";
import type { PortalData, User } from "@alphatrade/shared";
import { notificationMenuId } from "@alphatrade/shared/api/notification-menu";
import type { NotificationDestination } from "@alphatrade/shared/api";
import {
  Activity,
  Bell,
  ExternalLink,
  LogOut,
  Menu,
  MessageSquare,
  ShieldCheck,
  X,
} from "lucide-react";

const NotificationMenu = lazy(
  () => import("@alphatrade/shared/components/common/NotificationMenu"),
);

type Props = {
  user: User;
  portalData: PortalData;
  onLogout: () => void | Promise<void>;
  onProfile: () => void;
  onMenu: () => void;
  navOpen: boolean;
  navTriggerRef?: React.RefObject<HTMLButtonElement | null>;
  onPortalRefresh?: () => void | Promise<void>;
  onFeedback?: () => void;
  onNotificationNavigate: (destination: NotificationDestination) => void;
};

export default function AdminHeader({
  user,
  portalData,
  onLogout,
  onProfile,
  onMenu,
  navOpen,
  navTriggerRef,
  onPortalRefresh,
  onFeedback,
  onNotificationNavigate,
}: Props) {
  const { t } = useLanguage();
  const notificationQuery = useNotifications(user.id, 20, { realtime: true });
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const notificationTriggerRef = useRef<HTMLButtonElement>(null);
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
      .trim()
      .split(/\s+/)
      .map((part) => part[0])
      .join("")
      .slice(0, 2)
      .toUpperCase() || "AD";
  const unreadCount = notificationQuery.data?.unreadCount ?? portalData.unreadNotifications ?? 0;
  const notificationLabel =
    unreadCount > 0 ? t("notificationsWithCount", { count: unreadCount }) : t("notifications");

  return (
    <>
      <div
        className="flex items-center justify-between px-4 sm:px-6 py-1.5 bg-slate-900 text-slate-300 text-xs font-semibold"
        role="status"
      >
        <span className="flex items-center gap-1.5">
          <ShieldCheck size={14} className="text-brand" aria-hidden="true" /> {t("adminConsole")}
        </span>
        <span className="hidden sm:flex items-center gap-1.5 text-slate-400">
          <Activity size={14} className="text-emerald-400" aria-hidden="true" />{" "}
          {t("allSystemsOperational")}
        </span>
      </div>

      <header className="sticky top-0 z-30 flex flex-nowrap items-center justify-between gap-x-1 px-2 py-2.5 sm:gap-x-4 sm:px-6 sm:py-3 bg-white/95 backdrop-blur-xs border-b border-slate-200 shadow-xs">
        <div className="flex min-w-0 flex-1 items-center gap-0.5 sm:gap-2.5">
          <IconButton
            ref={navTriggerRef}
            className="lg:hidden size-11 rounded-xl"
            label={navOpen ? t("close") : t("openMenu")}
            aria-controls="admin-dashboard-navigation"
            aria-expanded={navOpen}
            icon={navOpen ? <X /> : <Menu />}
            onClick={onMenu}
          />
          <a
            className="flex items-center gap-3 no-underline text-ink"
            href="/"
            aria-label={t("secureTradePortal")}
          >
            <span className="size-10 rounded-xl bg-white border border-slate-200 shadow-xs flex items-center justify-center p-1.5">
              <BrandLogo />
            </span>
            <span className="hidden sm:flex flex-col text-left">
              <strong className="font-display font-extrabold text-sm text-ink leading-tight">
                {t("brandName")}
              </strong>
              <small className="text-[10px] text-ink-muted uppercase font-bold tracking-wider">
                {t("adminConsole")}
              </small>
            </span>
          </a>
          {user.role === "super_admin" && (
            <nav
              aria-label={t("portalNavigation")}
              className="hidden lg:flex items-center gap-1 ml-2"
            >
              <a
                href={resolvePortalUrl("buyer")}
                className="inline-flex min-h-11 items-center gap-1.5 rounded-xl px-3 text-xs font-bold text-slate-700 hover:bg-slate-100 hover:text-slate-900 no-underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
              >
                <ExternalLink size={14} aria-hidden="true" />
                {t("buyerPortal")}
              </a>
              <a
                href={resolvePortalUrl("superAdmin")}
                className="inline-flex min-h-11 items-center gap-1.5 rounded-xl px-3 text-xs font-bold text-slate-700 hover:bg-slate-100 hover:text-slate-900 no-underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
              >
                <ExternalLink size={14} aria-hidden="true" />
                {t("superAdminPortal")}
              </a>
            </nav>
          )}
          <span className="md:hidden ml-1 inline-flex shrink-0" data-mobile-language-switcher>
            <LanguageSwitcher compact />
          </span>
        </div>
        <div className="ml-auto flex shrink-0 items-center justify-end gap-px sm:gap-2.5">
          <span className="hidden lg:inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-50 text-emerald-700 text-xs font-bold border border-emerald-200/60">
            <i className="size-2 rounded-full bg-emerald-500" aria-hidden="true" />
            {t("allSystemsOperational")}
          </span>
          <span className="hidden md:inline-flex shrink-0">
            <LanguageSwitcher compact />
          </span>
          <Tooltip label={t("notifications")}>
            <button
              ref={notificationTriggerRef}
              className="relative size-11 shrink-0 rounded-xl border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 flex items-center justify-center cursor-pointer transition-colors focus-visible:outline-2 focus-visible:outline-brand"
              type="button"
              aria-label={notificationLabel}
              aria-controls={notificationMenuId(user.id)}
              aria-expanded={notificationsOpen}
              onClick={() => setNotificationsOpen((v) => !v)}
            >
              <Bell size={18} aria-hidden="true" />
              {unreadCount > 0 && !notificationsOpen && (
                <span
                  aria-hidden="true"
                  className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 bg-brand text-white text-[10px] font-extrabold rounded-full flex items-center justify-center shadow-xs ring-2 ring-white animate-in zoom-in duration-200"
                >
                  {unreadCount > 9 ? "9+" : unreadCount}
                </span>
              )}
            </button>
          </Tooltip>
          {user.role !== "catalog_staff" && (
            <Tooltip label={t("sendFeedback")}>
              <IconButton
                className="size-11"
                label={t("sendFeedback")}
                icon={<MessageSquare size={18} />}
                onClick={onFeedback}
              />
            </Tooltip>
          )}
          <button
            className="flex size-10 shrink-0 items-center justify-center gap-2.5 rounded-xl border border-slate-200 bg-slate-50/50 p-1.5 transition-colors cursor-pointer text-left hover:bg-slate-100/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2 sm:h-auto sm:w-auto sm:justify-start sm:pr-3"
            type="button"
            onClick={onProfile}
            aria-label={t("openProfile")}
          >
            <span className="size-8 rounded-lg bg-brand text-white font-display font-extrabold text-xs grid place-items-center">
              {initials}
            </span>
            <span className="hidden md:flex flex-col text-left">
              <small className="text-[10px] uppercase font-bold text-slate-500 leading-tight">
                {t(user.role === "catalog_staff" ? "catalogStaff" : "administrator")}
              </small>
              <b className="text-xs font-bold text-ink leading-tight">{user.name}</b>
            </span>
          </button>
          <AsyncButton
            className="inline-flex min-h-11 shrink-0 items-center gap-1 rounded-xl border border-red-200 bg-red-50 px-1.5 text-[11px] font-bold text-red-700 transition-colors hover:border-red-300 hover:bg-red-100 focus-visible:ring-red-500 sm:gap-1.5 sm:px-3.5 sm:text-xs"
            type="button"
            pending={loggingOut}
            pendingLabel={t("submitting")}
            onClick={() => void handleLogout()}
            title={t("logout")}
          >
            <LogOut size={15} aria-hidden="true" />
            <span>{t("logout")}</span>
          </AsyncButton>
        </div>
        {notificationsOpen && (
          <Suspense fallback={null}>
            <NotificationMenu
              user={user}
              portalData={portalData}
              onClose={() => setNotificationsOpen(false)}
              onNavigate={onNotificationNavigate}
              onRefresh={onPortalRefresh}
              triggerRef={notificationTriggerRef}
            />
          </Suspense>
        )}
      </header>
    </>
  );
}
