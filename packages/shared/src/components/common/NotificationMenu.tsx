import { useEffect, useState } from "react";
import type { NotificationItem, PortalData, User } from "../../types";
import { useLanguage } from "../../i18n";
import { getNotifications, markNotificationRead } from "../../api/notifications";
import { ChevronRight, Truck, PackageCheck, X } from "lucide-react";

type Props = {
  user: User;
  portalData: PortalData;
  onClose: () => void;
};

export default function NotificationMenu({ user, portalData, onClose }: Props) {
  const { t, formatDate } = useLanguage();
  const isStaff = user.role === "admin" || user.role === "super_admin";
  const [notifications, setNotifications] = useState<NotificationItem[] | null>(null);
  const [notificationError, setNotificationError] = useState(false);
  const [markingId, setMarkingId] = useState<number | null>(null);

  useEffect(() => {
    if (isStaff) return;
    let active = true;
    setNotificationError(false);
    getNotifications(10)
      .then(data => { if (active) setNotifications(data.notifications); })
      .catch(() => { if (active) { setNotifications([]); setNotificationError(true); } });
    return () => { active = false; };
  }, [isStaff, user.role]);

  async function markRead(notification: NotificationItem) {
    if (notification.read) return;
    if (markingId !== null) return;
    setMarkingId(notification.id);
    setNotifications(current => current?.map(n => (n.id === notification.id ? { ...n, read: true } : n)) ?? current);
    try {
      await markNotificationRead(notification.id);
    } catch {
      setNotifications(current => current?.map(n => (n.id === notification.id ? { ...n, read: false } : n)) ?? current);
    } finally { setMarkingId(null);
    }
  }

  return (
    <div className="absolute right-[5vw] md:right-6 top-[68px] w-[min(390px,calc(100vw-24px))] bg-white border border-[#dfe4eb] rounded-xl shadow-[0_18px_45px_rgba(10,29,61,.2)] z-[31] overflow-hidden overscroll-contain text-ink">
      <div className="flex justify-between px-[17px] py-4 border-b border-[#e5e9ef]">
        <div>
          <span className="block text-[9px] text-brand font-extrabold tracking-[0.12em]">{isStaff ? t("adminAlerts") : t("notifications")}</span>
          <h3 className="font-display font-extrabold text-[17px] mt-1">{isStaff ? t("newApprovalRequests") : t("yourUpdates")}</h3>
        </div>
        <button className="border-0 bg-[#f0f3f7] rounded-full size-[30px] grid place-items-center" aria-label={t("close")} onClick={onClose}><X size={16} aria-hidden="true" /></button>
      </div>
      {isStaff ? (
        <>
          {portalData.userRetention.filter(b => b.status === "pending" || b.status === "pending_approval").slice(0, 3).map(b => (
            <div className="relative grid grid-cols-[39px_1fr] gap-2.5 px-[17px] py-[13px] border-b border-[#edf0f3] after:content-[''] after:absolute after:right-[15px] after:top-[18px] after:size-[7px] after:bg-brand after:rounded-full" key={b.id}>
              <span className="size-[34px] rounded-lg bg-[#e9f0fb] text-[#315a9a] grid place-items-center text-[9px] font-extrabold">{b.contact.split(" ").map(word => word[0]).join("").slice(0, 2)}</span>
              <div><b className="block text-xs">{b.business} requested access</b><small className="block text-[11px] mt-1">{b.contact}</small></div>
            </div>
          ))}
          {!portalData.userRetention.some(b => b.status === "pending" || b.status === "pending_approval") && <div className="min-h-[180px]">{t("noApprovalRequests")}</div>}
          <button className="w-full border-0 bg-[#f5f8fd] py-3 px-[17px] text-[#0c3e91] text-[11px] font-bold flex items-center justify-center gap-1.5" onClick={onClose}>{t("reviewApprovals")} <ChevronRight size={14} aria-hidden="true" /></button>
        </>
      ) : notifications === null ? (
        <div className="min-h-[180px]" role="status">{t("loadingOrders")}</div>
      ) : (
        <>
          {notificationError && <div className="bg-[#fff0f2] text-[#b83d4e] border border-[#f4ced4] rounded-md px-2.5 py-2 text-[9px] mt-2.5 mx-2.5" role="alert">{t("unableLoad")}</div>}
          {notifications.slice(0, 5).map(notification => (
            <button
              type="button"
              className={`relative grid w-full grid-cols-[39px_1fr] gap-2.5 border-0 border-b border-[#edf0f3] bg-white px-[17px] py-[13px] text-left text-inherit hover:bg-[#f8fafc]${notification.read ? "" : " after:content-[''] after:absolute after:right-[15px] after:top-[18px] after:size-[7px] after:bg-brand after:rounded-full"}`}
              key={notification.id}
              disabled={markingId !== null}
              onClick={() => void markRead(notification)}
            >
              <span className="size-[34px] rounded-lg bg-brand-soft text-brand grid place-items-center">
                {notification.type === "order_status" && notification.title.includes("delivered")
                  ? <PackageCheck size={16} aria-hidden="true" />
                  : <Truck size={16} aria-hidden="true" />}
              </span>
              <div>
                <b className="block text-xs">{notification.title}</b>
                <small className="block text-[11px] mt-1">{notification.body ?? formatDate(notification.created_at)}</small>
              </div>
            </button>
          ))}
          {!notifications.length && <div className="min-h-[180px]">{t("noOrderUpdates")}</div>}
        </>
      )}
    </div>
  );
}
