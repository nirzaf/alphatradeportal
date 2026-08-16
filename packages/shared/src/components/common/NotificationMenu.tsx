import { useEffect, useMemo, useRef, useState } from "react";
import type { NotificationItem, PortalData, User } from "../../types";
import { useLanguage } from "../../i18n";
import { getNotifications, markNotificationRead } from "../../api/notifications";
import {
  Activity,
  AlertCircle,
  Bell,
  BellOff,
  Check,
  CheckCheck,
  CheckCircle2,
  ChevronRight,
  Clock,
  Package,
  PackageCheck,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Truck,
  UserCheck,
  X,
} from "lucide-react";

type Props = {
  user: User;
  portalData: PortalData;
  onClose: () => void;
  onNavigate?: (pathOrQuery: string) => void;
};

type AdminTab = "approvals" | "activity";
type BuyerTab = "all" | "unread";

export default function NotificationMenu({ user, portalData, onClose, onNavigate }: Props) {
  const { t, formatDate, formatCurrency } = useLanguage();
  const menuRef = useRef<HTMLDivElement>(null);
  const isStaff = user.role === "admin" || user.role === "super_admin";

  const [adminTab, setAdminTab] = useState<AdminTab>("approvals");
  const [buyerTab, setBuyerTab] = useState<BuyerTab>("all");

  const [notifications, setNotifications] = useState<NotificationItem[] | null>(null);
  const [notificationError, setNotificationError] = useState(false);
  const [markingId, setMarkingId] = useState<number | null>(null);
  const [markingAll, setMarkingAll] = useState(false);

  // Close on Escape or click outside
  useEffect(() => {
    function handleClickOutside(event: MouseEvent | TouchEvent) {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        onClose();
      }
    }
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        onClose();
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("touchstart", handleClickOutside);
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("touchstart", handleClickOutside);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [onClose]);

  // Fetch notifications for buyers
  useEffect(() => {
    if (isStaff) return;
    let active = true;
    setNotificationError(false);
    getNotifications(20)
      .then(data => {
        if (active) setNotifications(data.notifications);
      })
      .catch(() => {
        if (active) {
          setNotifications([]);
          setNotificationError(true);
        }
      });
    return () => {
      active = false;
    };
  }, [isStaff, user.role]);

  function handleNavigate(queryOrSection: string) {
    onClose();
    if (onNavigate) {
      onNavigate(queryOrSection);
      return;
    }
    const url = queryOrSection.startsWith("?") ? queryOrSection : `?${queryOrSection}`;
    window.history.pushState(null, "", url);
    window.dispatchEvent(new PopStateEvent("popstate"));
  }

  async function markRead(notification: NotificationItem) {
    if (notification.read || markingId !== null) return;
    setMarkingId(notification.id);
    setNotifications(current => current?.map(n => (n.id === notification.id ? { ...n, read: true } : n)) ?? current);
    try {
      await markNotificationRead(notification.id);
    } catch {
      setNotifications(current => current?.map(n => (n.id === notification.id ? { ...n, read: false } : n)) ?? current);
    } finally {
      setMarkingId(null);
    }
  }

  async function handleMarkAllAsRead() {
    if (!notifications || markingAll) return;
    const unread = notifications.filter(n => !n.read);
    if (!unread.length) return;
    setMarkingAll(true);
    setNotifications(current => current?.map(n => ({ ...n, read: true })) ?? current);
    try {
      await Promise.allSettled(unread.map(n => markNotificationRead(n.id)));
    } finally {
      setMarkingAll(false);
    }
  }

  const pendingApprovals = useMemo(() => {
    if (!isStaff) return [];
    return portalData.userRetention.filter(b => b.status === "pending" || b.status === "pending_approval");
  }, [isStaff, portalData.userRetention]);

  const recentOrders = useMemo(() => {
    return portalData.orders || [];
  }, [portalData.orders]);

  const unreadCount = useMemo(() => {
    if (isStaff) return 0;
    return notifications ? notifications.filter(n => !n.read).length : 0;
  }, [isStaff, notifications]);

  const displayedNotifications = useMemo(() => {
    if (!notifications) return [];
    if (buyerTab === "unread") return notifications.filter(n => !n.read);
    return notifications;
  }, [notifications, buyerTab]);

  return (
    <div
      ref={menuRef}
      role="dialog"
      aria-label={isStaff ? t("adminAlerts") : t("notifications")}
      className="absolute right-4 sm:right-6 top-[62px] sm:top-[68px] w-[min(410px,calc(100vw-32px))] bg-white/95 backdrop-blur-xl border border-slate-200/80 rounded-2xl shadow-[0_25px_60px_-15px_rgba(15,23,42,0.22)] z-50 overflow-hidden text-ink animate-in fade-in zoom-in-95 duration-150 flex flex-col"
    >
      {/* Header */}
      <div className="p-4 pb-3 border-b border-slate-100/90 bg-gradient-to-b from-slate-50/80 to-white/90">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <span className="size-8 rounded-xl bg-brand/10 text-brand grid place-items-center shrink-0">
              {isStaff ? <ShieldAlert size={16} aria-hidden="true" /> : <Bell size={16} aria-hidden="true" />}
            </span>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="font-display font-extrabold text-sm text-slate-900 leading-tight">
                  {isStaff ? t("adminAlerts") : t("notifications")}
                </h3>
                {isStaff && pendingApprovals.length > 0 && (
                  <span className="inline-flex items-center px-1.5 py-0.5 rounded-full text-[10px] font-extrabold bg-amber-100 text-amber-900 border border-amber-200/60">
                    {pendingApprovals.length}
                  </span>
                )}
                {!isStaff && unreadCount > 0 && (
                  <span className="inline-flex items-center px-1.5 py-0.5 rounded-full text-[10px] font-extrabold bg-brand text-white shadow-xs">
                    {unreadCount}
                  </span>
                )}
              </div>
              <p className="text-[11px] text-slate-500 font-medium leading-tight mt-0.5">
                {isStaff ? t("newApprovalRequests") : t("yourUpdates")}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1">
            {!isStaff && unreadCount > 0 && (
              <button
                type="button"
                onClick={() => void handleMarkAllAsRead()}
                disabled={markingAll}
                className="inline-flex items-center gap-1 text-[11px] font-bold text-slate-600 hover:text-brand px-2 py-1 rounded-lg hover:bg-slate-100/80 transition-colors cursor-pointer disabled:opacity-50"
                title={t("markAllAsRead")}
              >
                <CheckCheck size={13} className={markingAll ? "animate-spin text-brand" : "text-slate-400"} />
                <span className="hidden sm:inline">{t("markAllAsRead")}</span>
              </button>
            )}
            <button
              type="button"
              className="size-7 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 grid place-items-center cursor-pointer transition-colors"
              aria-label={t("close")}
              onClick={onClose}
            >
              <X size={15} aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* Tab Segmented Control */}
        <div className="mt-3 grid grid-cols-2 p-0.5 rounded-xl bg-slate-100 border border-slate-200/60 text-xs font-bold select-none">
          {isStaff ? (
            <>
              <button
                type="button"
                onClick={() => setAdminTab("approvals")}
                className={`py-1.5 px-3 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                  adminTab === "approvals"
                    ? "bg-white text-slate-900 shadow-2xs font-extrabold"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                <UserCheck size={13} aria-hidden="true" />
                <span>{t("pendingApprovalsTab")}</span>
                {pendingApprovals.length > 0 && (
                  <span className={`px-1 py-0.2 rounded-full text-[9px] font-black ${adminTab === "approvals" ? "bg-amber-100 text-amber-800" : "bg-slate-200 text-slate-700"}`}>
                    {pendingApprovals.length}
                  </span>
                )}
              </button>
              <button
                type="button"
                onClick={() => setAdminTab("activity")}
                className={`py-1.5 px-3 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                  adminTab === "activity"
                    ? "bg-white text-slate-900 shadow-2xs font-extrabold"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                <Activity size={13} aria-hidden="true" />
                <span>{t("recentActivity")}</span>
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={() => setBuyerTab("all")}
                className={`py-1.5 px-3 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                  buyerTab === "all"
                    ? "bg-white text-slate-900 shadow-2xs font-extrabold"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                <span>{t("allNotifications")}</span>
                {notifications && notifications.length > 0 && (
                  <span className="px-1 py-0.2 rounded-full text-[9px] font-black bg-slate-200 text-slate-700">
                    {notifications.length}
                  </span>
                )}
              </button>
              <button
                type="button"
                onClick={() => setBuyerTab("unread")}
                className={`py-1.5 px-3 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                  buyerTab === "unread"
                    ? "bg-white text-slate-900 shadow-2xs font-extrabold"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                <span>{t("unreadNotifications")}</span>
                {unreadCount > 0 && (
                  <span className="px-1 py-0.2 rounded-full text-[9px] font-black bg-brand text-white">
                    {unreadCount}
                  </span>
                )}
              </button>
            </>
          )}
        </div>
      </div>

      {/* Body List View */}
      <div className="max-h-[340px] overflow-y-auto overscroll-contain divide-y divide-slate-100 py-1">
        {isStaff ? (
          adminTab === "approvals" ? (
            pendingApprovals.length > 0 ? (
              pendingApprovals.map(buyer => {
                const initials =
                  buyer.business
                    .split(/\s+/)
                    .map(word => word[0])
                    .join("")
                    .slice(0, 2)
                    .toUpperCase() || "BY";

                return (
                  <div
                    key={buyer.id}
                    className="p-3 mx-2 my-1 rounded-xl bg-white hover:bg-slate-50 border border-transparent hover:border-slate-200/60 transition-all flex items-start gap-3 group"
                  >
                    <span className="size-10 rounded-xl bg-gradient-to-br from-brand to-rose-600 text-white font-display font-extrabold text-xs grid place-items-center shrink-0 shadow-xs group-hover:scale-105 transition-transform">
                      {initials}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-1">
                        <b className="text-xs font-bold text-slate-900 truncate group-hover:text-brand transition-colors">
                          {buyer.business}
                        </b>
                        <span className="px-1.5 py-0.5 rounded-md text-[9px] font-extrabold bg-amber-50 text-amber-800 border border-amber-200/80 uppercase shrink-0">
                          {t("pendingReview")}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-600 truncate mt-0.5">
                        {buyer.contact}
                      </p>
                      <div className="flex items-center justify-between mt-2 pt-1 border-t border-slate-100/80">
                        <span className="flex items-center gap-1 text-[10px] text-slate-400 font-medium">
                          <Clock size={10} aria-hidden="true" />
                          {buyer.lastActive ? formatDate(buyer.lastActive) : t("requestedAccess")}
                        </span>
                        <button
                          type="button"
                          onClick={() => handleNavigate(`section=buyers&buyerStatus=pending&buyerSearch=${encodeURIComponent(buyer.business)}`)}
                          className="inline-flex items-center gap-1 text-[11px] font-extrabold text-brand hover:text-brand-dark cursor-pointer transition-colors"
                        >
                          <span>{t("reviewNow")}</span>
                          <ChevronRight size={12} aria-hidden="true" className="group-hover:translate-x-0.5 transition-transform" />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })
            ) : (
              <div className="flex flex-col items-center justify-center py-10 px-6 text-center">
                <div className="size-14 rounded-2xl bg-gradient-to-br from-emerald-50 to-teal-50 text-emerald-600 flex items-center justify-center border border-emerald-200/60 shadow-inner mb-3">
                  <ShieldCheck size={26} aria-hidden="true" />
                </div>
                <h4 className="font-display font-extrabold text-sm text-slate-900 mb-1">
                  {t("allCaughtUp")}
                </h4>
                <p className="text-xs text-slate-500 max-w-[240px] leading-relaxed">
                  {t("noPendingApprovalsDesc")}
                </p>
              </div>
            )
          ) : (
            recentOrders.length > 0 ? (
              recentOrders.slice(0, 6).map(order => (
                <button
                  type="button"
                  key={order.id}
                  onClick={() => handleNavigate(`section=orders&orderSearch=${encodeURIComponent(order.id)}`)}
                  className="w-full p-3 px-4 text-left hover:bg-slate-50/90 transition-colors flex items-center gap-3 group cursor-pointer"
                >
                  <span className="size-8 rounded-xl bg-slate-100 text-slate-700 grid place-items-center shrink-0 group-hover:bg-brand-soft group-hover:text-brand transition-colors">
                    <Package size={15} aria-hidden="true" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-1">
                      <b className="text-xs font-bold text-slate-900 truncate">
                        Order #{order.id}
                      </b>
                      <span className="text-[10px] font-bold text-slate-700 bg-slate-100 px-1.5 py-0.5 rounded-md">
                        {order.status}
                      </span>
                    </div>
                    <div className="flex items-center justify-between text-[11px] text-slate-500 mt-0.5">
                      <span>{order.items} {t("items")} • {typeof order.amount === "number" ? formatCurrency(order.amount) : order.amount}</span>
                      <span className="text-[10px] text-slate-400">{order.date}</span>
                    </div>
                  </div>
                  <ChevronRight size={13} className="text-slate-300 group-hover:text-brand group-hover:translate-x-0.5 transition-all shrink-0" aria-hidden="true" />
                </button>
              ))
            ) : (
              <div className="flex flex-col items-center justify-center py-10 px-6 text-center">
                <div className="size-14 rounded-2xl bg-slate-100 text-slate-400 flex items-center justify-center border border-slate-200/60 shadow-inner mb-3">
                  <Package size={24} aria-hidden="true" />
                </div>
                <h4 className="font-display font-extrabold text-sm text-slate-900 mb-1">
                  {t("noOrderUpdates")}
                </h4>
                <p className="text-xs text-slate-500 max-w-[240px] leading-relaxed">
                  {t("noOrderUpdatesDesc")}
                </p>
              </div>
            )
          )
        ) : notifications === null ? (
          <div className="p-4 space-y-3 animate-pulse" role="status" aria-label={t("loadingOrders")}>
            {[1, 2, 3].map(i => (
              <div key={i} className="flex gap-3 items-center">
                <div className="size-9 rounded-xl bg-slate-200" />
                <div className="flex-1 space-y-1.5">
                  <div className="h-3 bg-slate-200 rounded w-3/4" />
                  <div className="h-2.5 bg-slate-100 rounded w-1/2" />
                </div>
              </div>
            ))}
          </div>
        ) : displayedNotifications.length > 0 ? (
          <>
            {notificationError && (
              <div className="bg-red-50 text-red-700 border border-red-200/80 rounded-xl p-2.5 text-xs m-3 font-semibold flex items-center gap-2" role="alert">
                <AlertCircle size={14} className="shrink-0" />
                <span>{t("unableLoad")}</span>
              </div>
            )}
            {displayedNotifications.map(notification => {
              const isDelivered =
                notification.type === "order_status" &&
                (notification.title.toLowerCase().includes("delivered") || notification.body?.toLowerCase().includes("delivered"));

              return (
                <div
                  key={notification.id}
                  onClick={() => void markRead(notification)}
                  className={`mx-2 my-1 p-3 rounded-xl transition-all flex items-start gap-3 cursor-pointer group ${
                    notification.read
                      ? "bg-white hover:bg-slate-50 border border-transparent hover:border-slate-200/60"
                      : "bg-brand/5 hover:bg-brand/10 border border-brand/15 shadow-2xs"
                  }`}
                >
                  <span
                    className={`size-9 rounded-xl grid place-items-center shrink-0 shadow-2xs transition-transform group-hover:scale-105 ${
                      isDelivered ? "bg-emerald-50 text-emerald-600 border border-emerald-200/50" : "bg-brand-soft text-brand border border-brand/20"
                    }`}
                  >
                    {isDelivered ? <PackageCheck size={16} aria-hidden="true" /> : <Truck size={16} aria-hidden="true" />}
                  </span>

                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-1.5">
                      <b
                        className={`text-xs truncate transition-colors ${
                          notification.read ? "text-slate-800 group-hover:text-brand" : "text-slate-950 font-extrabold text-brand-dark"
                        }`}
                      >
                        {notification.title}
                      </b>
                      {!notification.read && (
                        <span className="size-2 rounded-full bg-brand ring-2 ring-white shrink-0" aria-label="Unread" />
                      )}
                    </div>
                    <p className="text-[11px] text-slate-500 line-clamp-2 mt-0.5 leading-snug">
                      {notification.body ?? formatDate(notification.created_at)}
                    </p>
                    <div className="flex items-center justify-between mt-1.5 pt-1 border-t border-slate-100/60">
                      <span className="flex items-center gap-1 text-[10px] text-slate-400 font-medium">
                        <Clock size={10} aria-hidden="true" />
                        {formatDate(notification.created_at)}
                      </span>
                      {!notification.read && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            void markRead(notification);
                          }}
                          className="text-[10px] font-bold text-brand hover:underline"
                        >
                          {t("markAllAsRead")}
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </>
        ) : (
          <div className="flex flex-col items-center justify-center py-10 px-6 text-center">
            <div className="size-14 rounded-2xl bg-gradient-to-br from-slate-100 to-slate-200/60 text-slate-400 flex items-center justify-center border border-slate-200/60 shadow-inner mb-3">
              <BellOff size={24} aria-hidden="true" />
            </div>
            <h4 className="font-display font-extrabold text-sm text-slate-900 mb-1">
              {buyerTab === "unread" ? t("noUnreadNotifications") : t("allCaughtUp")}
            </h4>
            <p className="text-xs text-slate-500 max-w-[240px] leading-relaxed">
              {buyerTab === "unread" ? t("allCaughtUpDesc") : t("noOrderUpdatesDesc")}
            </p>
          </div>
        )}
      </div>

      {/* Footer CTA */}
      <div className="p-2.5 border-t border-slate-100/90 bg-slate-50/80">
        {isStaff ? (
          <button
            type="button"
            className="w-full min-h-[36px] rounded-xl bg-brand hover:bg-brand-dark text-white font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer shadow-xs transition-colors"
            onClick={() => handleNavigate("section=buyers&buyerStatus=pending")}
          >
            <UserCheck size={14} aria-hidden="true" />
            <span>{t("reviewApprovals")}</span>
            <ChevronRight size={13} aria-hidden="true" />
          </button>
        ) : (
          <button
            type="button"
            className="w-full min-h-[36px] rounded-xl bg-white hover:bg-slate-100/80 text-slate-800 border border-slate-200/80 font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer shadow-2xs transition-colors"
            onClick={() => handleNavigate("section=orders")}
          >
            <PackageCheck size={14} aria-hidden="true" />
            <span>{t("viewAllOrders")}</span>
            <ChevronRight size={13} aria-hidden="true" />
          </button>
        )}
      </div>
    </div>
  );
}
