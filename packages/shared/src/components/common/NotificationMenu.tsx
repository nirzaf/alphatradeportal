import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type RefObject,
} from "react";
import type { NotificationItem, NotificationListResponse, PortalData, User } from "../../types";
import { isTranslationKey, useLanguage } from "../../i18n";
import { markNotificationRead } from "../../api/notifications";
import { notificationMenuId } from "../../api/notification-menu";
import { useNotifications } from "../../hooks/useNotifications";
import { queryKeys } from "../../query/keys";
import { useQueryClient } from "@tanstack/react-query";
import {
  Activity,
  AlertCircle,
  Bell,
  BellOff,
  CheckCheck,
  ChevronRight,
  Clock,
  Package,
  PackageCheck,
  ShieldAlert,
  ShieldCheck,
  Truck,
  UserCheck,
  X,
} from "lucide-react";

export type NotificationDestination =
  | { kind: "order"; orderNumber: string }
  | {
      kind: "buyer";
      buyerId: number;
      search?: string;
      status?: string;
    }
  | { kind: "feedback"; feedbackId: number }
  | { kind: "product"; productId: number }
  | { kind: "claim"; claimId: number }
  | { kind: "productImage"; productId: number }
  | { kind: "mediaAsset"; assetId: number };

type Props = {
  user: User;
  portalData: PortalData;
  onClose: () => void;
  onNavigate: (destination: NotificationDestination) => void;
  onRefresh?: () => void | Promise<void>;
  triggerRef?: RefObject<HTMLButtonElement | null>;
};

type AdminTab = "approvals" | "activity";
type BuyerTab = "all" | "unread";

export default function NotificationMenu({
  user,
  portalData,
  onClose,
  onNavigate,
  onRefresh,
  triggerRef,
}: Props) {
  const { t, formatDate, formatCurrency } = useLanguage();
  const menuRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  const isStaff =
    user.role === "admin" || user.role === "super_admin" || user.role === "catalog_staff";
  const queryClient = useQueryClient();
  const notificationQuery = useNotifications(user.id, 20);
  const notificationQueryKey = queryKeys.notifications(user.id, 20);

  const [adminTab, setAdminTab] = useState<AdminTab>("approvals");
  const [buyerTab, setBuyerTab] = useState<BuyerTab>("all");

  const [markingId, setMarkingId] = useState<number | null>(null);
  const [markingAll, setMarkingAll] = useState(false);
  const notifications = notificationQuery.data?.notifications ?? null;
  const serverUnreadCount = notificationQuery.data?.unreadCount ?? 0;
  const notificationError = Boolean(notificationQuery.error);
  const menuId = notificationMenuId(user.id);
  const headingId = `${menuId}-heading`;
  const activeTab = isStaff ? adminTab : buyerTab;
  const activeTabId = `${menuId}-tab-${activeTab}`;
  const activePanelId = `${menuId}-panel-${activeTab}`;

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  function updateNotificationData(
    updater: (current: NotificationListResponse) => NotificationListResponse,
  ) {
    queryClient.setQueryData(
      notificationQueryKey,
      (current: NotificationListResponse | undefined) => (current ? updater(current) : current),
    );
  }

  function localizedNotificationText(notification: NotificationItem, field: "title" | "body") {
    const key = field === "title" ? notification.title_key : notification.body_key;
    const fallback = field === "title" ? notification.title : (notification.body ?? "");
    if (!key || !isTranslationKey(key)) return fallback;
    if (field === "title" && key === "notificationCampaignTitle") {
      const campaignKey =
        notification.variables?.campaignType === "new_products"
          ? "notificationCampaignNewProductsTitle"
          : notification.variables?.campaignType === "promotional_offers"
            ? "notificationCampaignOffersTitle"
            : null;
      if (campaignKey) return t(campaignKey);
    }
    const values = notification.variables
      ? Object.fromEntries(
          Object.entries(notification.variables).map(([name, value]) => [name, value ?? ""]),
        )
      : undefined;
    return t(key, values);
  }

  function handleTabKeyDown(
    event: ReactKeyboardEvent<HTMLButtonElement>,
    tabIds: string[],
    selectTab: (tabId: string) => void,
  ) {
    const currentIndex = tabIds.indexOf(event.currentTarget.id);
    if (currentIndex < 0) return;
    let nextIndex: number | null = null;
    if (event.key === "ArrowRight") nextIndex = (currentIndex + 1) % tabIds.length;
    if (event.key === "ArrowLeft") nextIndex = (currentIndex - 1 + tabIds.length) % tabIds.length;
    if (event.key === "Home") nextIndex = 0;
    if (event.key === "End") nextIndex = tabIds.length - 1;
    if (nextIndex === null) return;

    event.preventDefault();
    const nextTabId = tabIds[nextIndex];
    selectTab(nextTabId.replace(`${menuId}-tab-`, ""));
    window.requestAnimationFrame(() => {
      document.getElementById(nextTabId)?.focus();
    });
  }

  const closeAndRestoreFocus = useCallback(() => {
    triggerRef?.current?.focus();
    onCloseRef.current();
  }, [triggerRef]);

  function handleMenuBlur(event: React.FocusEvent<HTMLDivElement>) {
    const nextTarget = event.relatedTarget as Node | null;
    if (
      !nextTarget ||
      (!menuRef.current?.contains(nextTarget) && !triggerRef?.current?.contains(nextTarget))
    )
      onCloseRef.current();
  }

  // Keep this flyout non-modal: outside interaction and keyboard departure close
  // it without moving focus away from the user's destination.
  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      if (menuRef.current?.contains(document.activeElement)) return;
      menuRef.current?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.focus();
    });
    function handleClickOutside(event: MouseEvent | TouchEvent) {
      const target = event.target as Node | null;
      if (!target || menuRef.current?.contains(target) || triggerRef?.current?.contains(target))
        return;
      onCloseRef.current();
    }
    function handleKeyDown(event: globalThis.KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        closeAndRestoreFocus();
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("touchstart", handleClickOutside);
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.cancelAnimationFrame(frame);
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("touchstart", handleClickOutside);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [closeAndRestoreFocus, triggerRef]);

  function handleNavigate(destination: NotificationDestination) {
    onNavigate(destination);
    onCloseRef.current();
  }

  async function markRead(notification: NotificationItem): Promise<boolean> {
    if (notification.read) return true;
    if (markingId !== null) return false;
    setMarkingId(notification.id);
    updateNotificationData((current) => ({
      ...current,
      notifications: current.notifications.map((n) =>
        n.id === notification.id ? { ...n, read: true } : n,
      ),
      unreadCount: Math.max(0, current.unreadCount - 1),
    }));
    try {
      await markNotificationRead(notification.id);
      void onRefresh?.();
      return true;
    } catch {
      updateNotificationData((current) => ({
        ...current,
        notifications: current.notifications.map((n) =>
          n.id === notification.id ? { ...n, read: false } : n,
        ),
        unreadCount: current.unreadCount + 1,
      }));
      return false;
    } finally {
      setMarkingId(null);
    }
  }

  function positiveInteger(value: string | null): number | null {
    if (!value || !/^\d+$/.test(value)) return null;
    const parsed = Number(value);
    return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
  }

  function destinationForNotification(
    notification: NotificationItem,
  ): NotificationDestination | null {
    const entityId = notification.entity_id?.trim() || "";
    if (notification.entity_type === "order" && entityId) {
      return { kind: "order", orderNumber: entityId };
    }
    if (notification.entity_type === "buyer") {
      const buyerId = positiveInteger(entityId);
      return buyerId === null ? null : { kind: "buyer", buyerId };
    }
    if (notification.entity_type === "feedback") {
      const feedbackId = positiveInteger(entityId);
      return feedbackId === null ? null : { kind: "feedback", feedbackId };
    }
    if (notification.entity_type === "product") {
      const productId = positiveInteger(entityId);
      return productId === null ? null : { kind: "product", productId };
    }
    if (notification.entity_type === "claim") {
      const claimId = positiveInteger(entityId);
      return claimId === null ? null : { kind: "claim", claimId };
    }
    if (notification.entity_type === "product_image") {
      const productId = positiveInteger(entityId);
      return productId === null ? null : { kind: "productImage", productId };
    }
    if (notification.entity_type === "media_asset") {
      const assetId = positiveInteger(entityId);
      return assetId === null ? null : { kind: "mediaAsset", assetId };
    }
    return null;
  }

  async function handleMarkAllAsRead() {
    if (!notifications || markingAll) return;
    const unread = notifications.filter((n) => !n.read);
    if (!unread.length) return;
    setMarkingAll(true);
    updateNotificationData((current) => ({
      ...current,
      notifications: current.notifications.map((n) => ({ ...n, read: true })),
      unreadCount: Math.max(0, current.unreadCount - unread.length),
    }));
    try {
      const results = await Promise.allSettled(unread.map((n) => markNotificationRead(n.id)));
      const failedIds = new Set(
        results.flatMap((result, index) =>
          result.status === "rejected" ? [unread[index].id] : [],
        ),
      );
      if (failedIds.size > 0) {
        updateNotificationData((current) => ({
          ...current,
          notifications: current.notifications.map((n) =>
            failedIds.has(n.id) ? { ...n, read: false } : n,
          ),
          unreadCount: current.unreadCount + failedIds.size,
        }));
      }
      void onRefresh?.();
    } finally {
      setMarkingAll(false);
    }
  }

  async function handleStaffNotificationClick(notification: NotificationItem) {
    if (!(await markRead(notification))) return;
    const destination = destinationForNotification(notification);
    if (destination) handleNavigate(destination);
  }

  async function handleBuyerNotificationClick(notification: NotificationItem) {
    if (!(await markRead(notification))) return;
    const destination = destinationForNotification(notification);
    if (destination) handleNavigate(destination);
  }

  function renderStaffNotification(notification: NotificationItem) {
    return (
      <button
        type="button"
        key={notification.id}
        onClick={() => void handleStaffNotificationClick(notification)}
        className={`w-full p-3 px-4 text-left transition-colors flex items-start gap-3 group cursor-pointer ${
          notification.read ? "hover:bg-slate-50" : "bg-brand/5 hover:bg-brand/10"
        }`}
      >
        <span className="size-8 rounded-xl bg-slate-100 text-slate-700 grid place-items-center shrink-0 group-hover:bg-brand-soft group-hover:text-brand transition-colors">
          <Bell size={15} aria-hidden="true" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex items-center justify-between gap-2">
            <b className="text-xs font-bold text-slate-900 truncate">
              {localizedNotificationText(notification, "title")}
            </b>
            {!notification.read && (
              <span className="size-2 rounded-full bg-brand shrink-0" aria-hidden="true" />
            )}
          </span>
          <span className="block text-[11px] text-slate-500 line-clamp-2 mt-0.5">
            {localizedNotificationText(notification, "body")}
          </span>
          <span className="block text-[10px] text-slate-400 mt-1">
            {formatDate(notification.created_at)}
          </span>
        </span>
        {notification.entity_type && (
          <ChevronRight
            size={13}
            className="text-slate-300 group-hover:text-brand shrink-0 mt-2"
            aria-hidden="true"
          />
        )}
      </button>
    );
  }

  const pendingApprovals = useMemo(() => {
    if (!isStaff) return [];
    return portalData.userRetention.filter(
      (b) =>
        b.status === "email_unverified" ||
        b.status === "pending" ||
        b.status === "pending_approval",
    );
  }, [isStaff, portalData.userRetention]);

  const recentOrders = useMemo(() => {
    return portalData.orders || [];
  }, [portalData.orders]);

  const unreadCount = useMemo(() => {
    return notifications ? notifications.filter((n) => !n.read).length : 0;
  }, [notifications]);

  const displayedNotifications = useMemo(() => {
    if (!notifications) return [];
    if (buyerTab === "unread") return notifications.filter((n) => !n.read);
    return notifications;
  }, [notifications, buyerTab]);

  const displayedStaffNotifications = useMemo(() => notifications ?? [], [notifications]);

  return (
    <div
      ref={menuRef}
      id={menuId}
      role="region"
      aria-labelledby={headingId}
      tabIndex={-1}
      className="absolute right-4 sm:right-6 top-[62px] sm:top-[68px] w-[min(410px,calc(100vw-32px))] bg-white/95 backdrop-blur-xl border border-slate-200/80 rounded-2xl shadow-[0_25px_60px_-15px_rgba(15,23,42,0.22)] z-50 overflow-hidden text-ink animate-in fade-in zoom-in-95 duration-150 flex flex-col"
      onBlur={handleMenuBlur}
    >
      {/* Header */}
      <div className="p-4 pb-3 border-b border-slate-100/90 bg-gradient-to-b from-slate-50/80 to-white/90">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <span className="size-8 rounded-xl bg-brand/10 text-brand grid place-items-center shrink-0">
              {isStaff ? (
                <ShieldAlert size={16} aria-hidden="true" />
              ) : (
                <Bell size={16} aria-hidden="true" />
              )}
            </span>
            <div>
              <div className="flex items-center gap-2">
                <h3
                  id={headingId}
                  className="font-display font-extrabold text-sm text-slate-900 leading-tight"
                >
                  {isStaff ? t("adminAlerts") : t("notifications")}
                </h3>
                {isStaff && pendingApprovals.length > 0 && (
                  <span
                    aria-hidden="true"
                    className="inline-flex items-center px-1.5 py-0.5 rounded-full text-[10px] font-extrabold bg-amber-100 text-amber-900 border border-amber-200/60"
                  >
                    {pendingApprovals.length}
                  </span>
                )}
                {isStaff && serverUnreadCount > 0 && (
                  <span
                    aria-hidden="true"
                    className="inline-flex items-center px-1.5 py-0.5 rounded-full text-[10px] font-extrabold bg-brand text-white shadow-xs"
                  >
                    {serverUnreadCount > 9 ? "9+" : serverUnreadCount}
                  </span>
                )}
                {!isStaff && unreadCount > 0 && (
                  <span
                    aria-hidden="true"
                    className="inline-flex items-center px-1.5 py-0.5 rounded-full text-[10px] font-extrabold bg-brand text-white shadow-xs"
                  >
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
            {unreadCount > 0 && (
              <button
                type="button"
                onClick={() => void handleMarkAllAsRead()}
                disabled={markingAll}
                className="inline-flex min-h-11 items-center gap-1.5 text-[11px] font-bold text-slate-600 hover:text-brand px-2.5 py-1.5 rounded-lg hover:bg-slate-100/80 transition-colors cursor-pointer disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                aria-label={t("markAllAsRead")}
                title={t("markAllAsRead")}
              >
                <CheckCheck
                  size={14}
                  aria-hidden="true"
                  className={markingAll ? "animate-spin text-brand" : "text-slate-400"}
                />
                <span className="hidden sm:inline">{t("markAllAsRead")}</span>
              </button>
            )}
            <button
              type="button"
              className="size-11 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 grid place-items-center cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
              aria-label={t("close")}
              onClick={closeAndRestoreFocus}
            >
              <X size={16} aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* Tab Segmented Control */}
        <div
          role="tablist"
          aria-label={isStaff ? t("adminAlerts") : t("notifications")}
          className="mt-3 grid grid-cols-2 p-0.5 rounded-xl bg-slate-100 border border-slate-200/60 text-xs font-bold select-none"
        >
          {isStaff ? (
            <>
              <button
                type="button"
                role="tab"
                id={`${menuId}-tab-approvals`}
                aria-selected={adminTab === "approvals"}
                aria-controls={`${menuId}-panel-approvals`}
                tabIndex={adminTab === "approvals" ? 0 : -1}
                onClick={() => setAdminTab("approvals")}
                onKeyDown={(event) =>
                  handleTabKeyDown(
                    event,
                    [`${menuId}-tab-approvals`, `${menuId}-tab-activity`],
                    (tab) => setAdminTab(tab as AdminTab),
                  )
                }
                className={`py-2 px-3 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer min-h-11 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand ${
                  adminTab === "approvals"
                    ? "bg-white text-slate-900 shadow-2xs font-extrabold"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                <UserCheck size={13} aria-hidden="true" />
                <span>{t("pendingApprovalsTab")}</span>
                {pendingApprovals.length > 0 && (
                  <span
                    className={`px-1 py-0.2 rounded-full text-[9px] font-black ${adminTab === "approvals" ? "bg-amber-100 text-amber-800" : "bg-slate-200 text-slate-700"}`}
                  >
                    {pendingApprovals.length}
                  </span>
                )}
              </button>
              <button
                type="button"
                role="tab"
                id={`${menuId}-tab-activity`}
                aria-selected={adminTab === "activity"}
                aria-controls={`${menuId}-panel-activity`}
                tabIndex={adminTab === "activity" ? 0 : -1}
                onClick={() => setAdminTab("activity")}
                onKeyDown={(event) =>
                  handleTabKeyDown(
                    event,
                    [`${menuId}-tab-approvals`, `${menuId}-tab-activity`],
                    (tab) => setAdminTab(tab as AdminTab),
                  )
                }
                className={`py-2 px-3 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer min-h-11 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand ${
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
                role="tab"
                id={`${menuId}-tab-all`}
                aria-selected={buyerTab === "all"}
                aria-controls={`${menuId}-panel-all`}
                tabIndex={buyerTab === "all" ? 0 : -1}
                onClick={() => setBuyerTab("all")}
                onKeyDown={(event) =>
                  handleTabKeyDown(event, [`${menuId}-tab-all`, `${menuId}-tab-unread`], (tab) =>
                    setBuyerTab(tab as BuyerTab),
                  )
                }
                className={`py-2 px-3 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer min-h-11 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand ${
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
                role="tab"
                id={`${menuId}-tab-unread`}
                aria-selected={buyerTab === "unread"}
                aria-controls={`${menuId}-panel-unread`}
                tabIndex={buyerTab === "unread" ? 0 : -1}
                onClick={() => setBuyerTab("unread")}
                onKeyDown={(event) =>
                  handleTabKeyDown(event, [`${menuId}-tab-all`, `${menuId}-tab-unread`], (tab) =>
                    setBuyerTab(tab as BuyerTab),
                  )
                }
                className={`py-2 px-3 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer min-h-11 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand ${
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
      <div
        id={activePanelId}
        role="tabpanel"
        aria-labelledby={activeTabId}
        className="max-h-[340px] overflow-y-auto overscroll-contain divide-y divide-slate-100 py-1"
      >
        {isStaff ? (
          adminTab === "approvals" ? (
            pendingApprovals.length > 0 ? (
              pendingApprovals.map((buyer) => {
                const initials =
                  buyer.business
                    .split(/\s+/)
                    .map((word) => word[0])
                    .join("")
                    .slice(0, 2)
                    .toUpperCase() || "BY";

                return (
                  <div
                    key={buyer.id}
                    className="p-3 mx-2 my-1 rounded-xl bg-white hover:bg-slate-50 border border-transparent hover:border-slate-200/60 transition-[background-color,border-color,box-shadow] flex items-start gap-3 group"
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
                      <p className="text-[11px] text-slate-600 truncate mt-0.5">{buyer.contact}</p>
                      <div className="flex items-center justify-between mt-2 pt-1 border-t border-slate-100/80">
                        <span className="flex items-center gap-1 text-[10px] text-slate-400 font-medium">
                          <Clock size={10} aria-hidden="true" />
                          {buyer.lastActive ? formatDate(buyer.lastActive) : t("requestedAccess")}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            handleNavigate({
                              kind: "buyer",
                              buyerId: buyer.id,
                              search: buyer.business,
                              status: "pending",
                            })
                          }
                          className="inline-flex items-center gap-1 text-[11px] font-extrabold text-brand hover:text-brand-dark cursor-pointer transition-colors"
                        >
                          <span>{t("reviewNow")}</span>
                          <ChevronRight
                            size={12}
                            aria-hidden="true"
                            className="group-hover:translate-x-0.5 transition-transform"
                          />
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
          ) : displayedStaffNotifications.length > 0 ? (
            displayedStaffNotifications.slice(0, 20).map(renderStaffNotification)
          ) : recentOrders.length > 0 ? (
            recentOrders.slice(0, 6).map((order) => (
              <button
                type="button"
                key={order.id}
                onClick={() => handleNavigate({ kind: "order", orderNumber: order.id })}
                className="w-full p-3 px-4 text-left hover:bg-slate-50/90 transition-colors flex items-center gap-3 group cursor-pointer"
              >
                <span className="size-8 rounded-xl bg-slate-100 text-slate-700 grid place-items-center shrink-0 group-hover:bg-brand-soft group-hover:text-brand transition-colors">
                  <Package size={15} aria-hidden="true" />
                </span>
                <span className="min-w-0 flex-1">
                  <b className="block text-xs font-bold text-slate-900 truncate">
                    {t("order")} #{order.id}
                  </b>
                  <span className="block text-[11px] text-slate-500 mt-0.5">
                    {order.items} {t("items")} ·{" "}
                    {typeof order.amount === "number" ? formatCurrency(order.amount) : order.amount}
                  </span>
                  <span className="block text-[10px] font-bold text-slate-700 mt-0.5">
                    {order.status}
                  </span>
                </span>
                <ChevronRight
                  size={13}
                  className="text-slate-300 group-hover:text-brand shrink-0"
                  aria-hidden="true"
                />
              </button>
            ))
          ) : (
            <div className="flex flex-col items-center justify-center py-10 px-6 text-center">
              <div className="size-14 rounded-2xl bg-slate-100 text-slate-400 flex items-center justify-center border border-slate-200/60 shadow-inner mb-3">
                <BellOff size={24} aria-hidden="true" />
              </div>
              <h4 className="font-display font-extrabold text-sm text-slate-900 mb-1">
                {t("allCaughtUp")}
              </h4>
              <p className="text-xs text-slate-500 max-w-[240px] leading-relaxed">
                {t("noOrderUpdatesDesc")}
              </p>
            </div>
          )
        ) : notifications === null ? (
          <div
            className="p-4 space-y-3 animate-pulse"
            role="status"
            aria-label={t("loadingOrders")}
          >
            {[1, 2, 3].map((i) => (
              <div key={i} className="flex gap-3 items-center">
                <div className="size-9 rounded-xl bg-slate-200" />
                <div className="flex-1 space-y-1.5">
                  <div className="h-3.5 bg-slate-200 rounded-md w-3/4" />
                  <div className="h-2.5 bg-slate-100 rounded-md w-1/2" />
                </div>
              </div>
            ))}
          </div>
        ) : displayedNotifications.length > 0 ? (
          <>
            {notificationError && (
              <div
                className="bg-red-50 text-red-700 border border-red-200/80 rounded-xl p-2.5 text-xs m-3 font-semibold flex items-center gap-2"
                role="alert"
              >
                <AlertCircle size={14} className="shrink-0" />
                <span>{t("unableLoad")}</span>
              </div>
            )}
            {displayedNotifications.map((notification) => {
              const isDelivered =
                notification.type === "order_status" &&
                String(notification.variables?.status ?? "").toLowerCase() === "delivered";

              return (
                <article
                  key={notification.id}
                  className={`mx-2 my-1 rounded-xl transition-[background-color,border-color,box-shadow] overflow-hidden group ${
                    notification.read
                      ? "bg-white hover:bg-slate-50 border border-transparent hover:border-slate-200/60"
                      : "bg-brand/5 hover:bg-brand/10 border border-brand/15 shadow-2xs"
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => void handleBuyerNotificationClick(notification)}
                    aria-label={localizedNotificationText(notification, "title")}
                    className="flex w-full items-start gap-3 p-3 text-left cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand"
                  >
                    <span
                      className={`size-9 rounded-xl grid place-items-center shrink-0 shadow-2xs transition-transform group-hover:scale-105 ${
                        isDelivered
                          ? "bg-emerald-50 text-emerald-600 border border-emerald-200/50"
                          : "bg-brand-soft text-brand border border-brand/20"
                      }`}
                    >
                      {isDelivered ? (
                        <PackageCheck size={16} aria-hidden="true" />
                      ) : (
                        <Truck size={16} aria-hidden="true" />
                      )}
                    </span>

                    <span className="min-w-0 flex-1">
                      <span className="flex items-center justify-between gap-1.5">
                        <b
                          className={`text-xs truncate transition-colors ${
                            notification.read
                              ? "text-slate-800 group-hover:text-brand"
                              : "text-slate-950 font-extrabold text-brand-dark"
                          }`}
                        >
                          {localizedNotificationText(notification, "title")}
                        </b>
                        {!notification.read && (
                          <span
                            className="size-2 rounded-full bg-brand ring-2 ring-white shrink-0"
                            aria-hidden="true"
                          ></span>
                        )}
                      </span>
                      <span className="block text-[11px] text-slate-500 line-clamp-2 mt-0.5 leading-snug">
                        {localizedNotificationText(notification, "body") ||
                          formatDate(notification.created_at)}
                      </span>
                      <span className="flex items-center gap-1 text-[10px] text-slate-400 font-medium mt-1.5 pt-1 border-t border-slate-100/60">
                        <Clock size={10} aria-hidden="true" />
                        {formatDate(notification.created_at)}
                      </span>
                    </span>
                    {notification.entity_type === "order" && notification.entity_id && (
                      <ChevronRight
                        size={13}
                        className="text-slate-300 group-hover:text-brand shrink-0 mt-2"
                        aria-hidden="true"
                      />
                    )}
                  </button>
                  {!notification.read && (
                    <div className="flex justify-end px-3 pb-2">
                      <button
                        type="button"
                        onClick={() => void markRead(notification)}
                        className="min-h-11 px-2 text-[10px] font-bold text-brand hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand rounded-md cursor-pointer"
                      >
                        {t("markAsRead")}
                      </button>
                    </div>
                  )}
                </article>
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
            className="w-full min-h-11 rounded-xl bg-brand hover:bg-brand-dark text-white font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer shadow-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
            onClick={() => {
              const buyer = pendingApprovals[0];
              if (!buyer) return;
              handleNavigate({
                kind: "buyer",
                buyerId: buyer.id,
                search: buyer.business,
                status: "pending",
              });
            }}
          >
            <UserCheck size={14} aria-hidden="true" />
            <span>{t("reviewApprovals")}</span>
            <ChevronRight size={13} aria-hidden="true" />
          </button>
        ) : (
          <button
            type="button"
            className="w-full min-h-11 rounded-xl bg-white hover:bg-slate-100/80 text-slate-800 border border-slate-200/80 font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer shadow-2xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
            onClick={() => {
              const order = recentOrders[0];
              if (!order) return;
              handleNavigate({ kind: "order", orderNumber: order.id });
            }}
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
