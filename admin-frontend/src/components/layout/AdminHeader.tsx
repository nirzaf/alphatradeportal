import { useState } from "react";
import {
  AsyncButton,
  BrandLogo,
  IconButton,
  LanguageSwitcher,
  Tooltip,
  useLanguage,
} from "@alphatrade/shared";
import { NotificationMenu } from "@alphatrade/shared/api";
import type { PortalData, User } from "@alphatrade/shared";
import { Activity, Bell, LogOut, Menu, MessageSquare, ShieldCheck, X } from "lucide-react";

type Props = {
  user: User;
  portalData: PortalData;
  onLogout: () => void | Promise<void>;
  onProfile: () => void;
  onMenu: () => void;
  navOpen: boolean;
  onPortalRefresh?: () => void | Promise<void>;
  onFeedback?: () => void;
};

export default function AdminHeader({
  user,
  portalData,
  onLogout,
  onProfile,
  onMenu,
  navOpen,
  onPortalRefresh,
  onFeedback,
}: Props) {
  const { t } = useLanguage();
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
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
  const unreadCount = portalData.unreadNotifications ?? 0;

  return (
    <>
      <div
        className="flex items-center justify-between px-4 sm:px-6 py-1.5 bg-slate-900 text-slate-300 text-xs font-semibold"
        role="status"
      >
        <span className="flex items-center gap-1.5">
          <ShieldCheck size={14} className="text-brand" aria-hidden="true" />{" "}
          {t("adminConsole")}
        </span>
        <span className="hidden sm:flex items-center gap-1.5 text-slate-400">
          <Activity size={14} className="text-emerald-400" aria-hidden="true" />{" "}
          {t("allSystemsOperational")}
        </span>
      </div>

      <header className="sticky top-0 z-30 flex items-center justify-between gap-4 px-4 sm:px-6 py-3 bg-white/95 backdrop-blur-xs border-b border-slate-200 shadow-xs">
        <div className="flex items-center gap-3">
          <IconButton
            className="md:hidden size-10 rounded-xl"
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
        </div>
        <div className="flex items-center gap-2.5">
          <span className="hidden lg:inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-50 text-emerald-700 text-xs font-bold border border-emerald-200/60">
            <i
              className="size-2 rounded-full bg-emerald-500"
              aria-hidden="true"
            />
            {t("allSystemsOperational")}
          </span>
          <LanguageSwitcher />
          <Tooltip label={t("notifications")}>
            <button
              className="relative size-10 rounded-xl border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 flex items-center justify-center cursor-pointer transition-colors focus-visible:outline-2 focus-visible:outline-brand"
              type="button"
              aria-label={t("notifications")}
              aria-expanded={notificationsOpen}
              onClick={() => setNotificationsOpen((v) => !v)}
            >
              <Bell size={18} aria-hidden="true" />
              {unreadCount > 0 && !notificationsOpen && (
                <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 bg-brand text-white text-[10px] font-extrabold rounded-full flex items-center justify-center shadow-xs ring-2 ring-white animate-in zoom-in duration-200">
                  {unreadCount > 9 ? "9+" : unreadCount}
                </span>
              )}
            </button>
          </Tooltip>
          <Tooltip label={t("sendFeedback")}>
            <IconButton className="size-11" label={t("sendFeedback")} icon={<MessageSquare size={18} />} onClick={onFeedback} />
          </Tooltip>
          <button
            className="flex items-center gap-2.5 p-1.5 pr-3 rounded-xl border border-slate-200 bg-slate-50/50 hover:bg-slate-100/80 transition-colors cursor-pointer text-left"
            onClick={onProfile}
            aria-label={t("openProfile")}
          >
            <span className="size-8 rounded-lg bg-brand text-white font-display font-extrabold text-xs grid place-items-center">
              {initials}
            </span>
            <span className="hidden md:flex flex-col text-left">
              <small className="text-[10px] uppercase font-bold text-slate-500 leading-tight">
                {t("administrator")}
              </small>
              <b className="text-xs font-bold text-ink leading-tight">
                {user.name}
              </b>
            </span>
          </button>
          <IconButton
            className="sm:hidden"
            variant="danger"
            label={t("logout")}
            icon={<LogOut size={17} />}
            pending={loggingOut}
            onClick={() => void handleLogout()}
          />
          <AsyncButton
            className="hidden sm:inline-flex items-center gap-1.5 min-h-11 px-3.5 rounded-xl border border-slate-200 bg-white text-slate-700 hover:text-red-700 hover:border-red-200 hover:bg-red-50 text-xs font-bold transition-colors cursor-pointer"
            type="button"
            pending={loggingOut}
            pendingLabel={t("submitting")}
            onClick={() => void handleLogout()}
            title={t("logout")}
          >
            <LogOut size={16} aria-hidden="true" />
            <span>{t("logout")}</span>
          </AsyncButton>
        </div>
        {notificationsOpen && (
          <NotificationMenu
            user={user}
            portalData={portalData}
            onClose={() => setNotificationsOpen(false)}
            onRefresh={onPortalRefresh}
          />
        )}
      </header>
    </>
  );
}
