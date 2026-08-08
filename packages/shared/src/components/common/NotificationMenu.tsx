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
    <div className="notificationMenu">
      <div className="notificationHead">
        <div>
          <span>{isStaff ? t("adminAlerts") : t("notifications")}</span>
          <h3>{isStaff ? t("newApprovalRequests") : t("yourUpdates")}</h3>
        </div>
        <button aria-label={t("close")} onClick={onClose}><X size={16} aria-hidden="true" /></button>
      </div>
      {isStaff ? (
        <>
          {portalData.userRetention.filter(b => b.status === "pending" || b.status === "pending_approval").slice(0, 3).map(b => (
            <div className="notificationItem unread" key={b.id}>
              <span className="avatar">{b.contact.split(" ").map(word => word[0]).join("").slice(0, 2)}</span>
              <div><b>{b.business} requested access</b><small>{b.contact}</small></div>
            </div>
          ))}
          {!portalData.userRetention.some(b => b.status === "pending" || b.status === "pending_approval") && <div className="empty">{t("noApprovalRequests")}</div>}
          <button className="notificationAction" onClick={onClose}>{t("reviewApprovals")} <ChevronRight size={14} aria-hidden="true" /></button>
        </>
      ) : notifications === null ? (
        <div className="empty" role="status">{t("loadingOrders")}</div>
      ) : (
        <>
          {notificationError && <div className="loginError" role="alert">{t("unableLoad")}</div>}
          {notifications.slice(0, 5).map(notification => (
            <button
              type="button"
              className={`notificationItem${notification.read ? "" : " unread"}`}
              key={notification.id}
              disabled={markingId !== null}
              onClick={() => void markRead(notification)}
            >
              <span className="noticeIcon">
                {notification.type === "order_status" && notification.title.includes("delivered")
                  ? <PackageCheck size={16} aria-hidden="true" />
                  : <Truck size={16} aria-hidden="true" />}
              </span>
              <div>
                <b>{notification.title}</b>
                <small>{notification.body ?? formatDate(notification.created_at)}</small>
              </div>
            </button>
          ))}
          {!notifications.length && <div className="empty">{t("noOrderUpdates")}</div>}
        </>
      )}
    </div>
  );
}
