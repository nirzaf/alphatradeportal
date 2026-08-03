import type { PortalData, User } from "@/types";
import { useLanguage } from "@/i18n";
import { ChevronRight, Truck, PackageCheck, X } from "lucide-react";

type Props = {
  user: User;
  portalData: PortalData;
  onClose: () => void;
};

export default function NotificationMenu({ user, portalData, onClose }: Props) {
  const { t } = useLanguage();
  return (
    <div className="notificationMenu">
      <div className="notificationHead">
        <div>
          <span>{user.role === "admin" ? t("adminAlerts") : t("notifications")}</span>
          <h3>{user.role === "admin" ? t("newApprovalRequests") : t("yourUpdates")}</h3>
        </div>
        <button aria-label={t("close")} onClick={onClose}><X size={16} aria-hidden="true" /></button>
      </div>
      {user.role === "admin" ? (
        <>
          {portalData.userRetention.filter(b => b.status === "pending").slice(0, 3).map(b => (
            <div className="notificationItem unread" key={b.id}>
              <span className="avatar">{b.contact.split(" ").map(word => word[0]).join("").slice(0, 2)}</span>
              <div><b>{b.business} requested access</b><small>{b.contact}</small></div>
            </div>
          ))}
          {!portalData.userRetention.some(b => b.status === "pending") && <div className="empty">{t("noApprovalRequests")}</div>}
          <button className="notificationAction" onClick={onClose}>{t("reviewApprovals")} <ChevronRight size={14} aria-hidden="true" /></button>
        </>
      ) : (
        <>
          {portalData.orders.slice(0, 2).map(order => (
            <div className="notificationItem" key={order.id}>
              <span className="noticeIcon">{order.status === "delivered" ? <PackageCheck size={16} aria-hidden="true" /> : <Truck size={16} aria-hidden="true" />}</span>
              <div><b>{t("order")} #{order.id}: {order.status}</b><small>{order.date}</small></div>
            </div>
          ))}
          {!portalData.orders.length && <div className="empty">{t("noOrderUpdates")}</div>}
        </>
      )}
    </div>
  );
}
