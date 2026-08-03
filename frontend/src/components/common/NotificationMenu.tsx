import type { User } from "@/types";
import { ChevronRight, Truck, PackageCheck, X } from "lucide-react";

type Props = {
  user: User;
  onClose: () => void;
};

export default function NotificationMenu({ user, onClose }: Props) {
  return (
    <div className="notificationMenu">
      <div className="notificationHead">
        <div>
          <span>{user.role === "admin" ? "ADMIN ALERTS" : "NOTIFICATIONS"}</span>
          <h3>{user.role === "admin" ? "New approval requests" : "Your updates"}</h3>
        </div>
        <button onClick={onClose}><X size={16} /></button>
      </div>
      {user.role === "admin" ? (
        <>
          <div className="notificationItem unread">
            <span className="avatar">RK</span>
            <div><b>Ruwan Stores requested access</b><small>Retailer - Colombo - 12 minutes ago</small></div>
          </div>
          <div className="notificationItem unread">
            <span className="avatar">NS</span>
            <div><b>New Star Mart requested access</b><small>Supermarket - Kandy - 38 minutes ago</small></div>
          </div>
          <div className="notificationItem unread">
            <span className="avatar">JF</span>
            <div><b>Jaffna Foods requested access</b><small>Distributor - Jaffna - 1 hour ago</small></div>
          </div>
          <button className="notificationAction" onClick={onClose}>
            Review all new approvals <ChevronRight size={14} />
          </button>
        </>
      ) : (
        <>
          <div className="notificationItem">
            <span className="noticeIcon"><Truck size={16} /></span>
            <div><b>Order #AT-10482 is being prepared</b><small>Updated 24 minutes ago</small></div>
          </div>
          <div className="notificationItem">
            <span className="noticeIcon"><PackageCheck size={16} /></span>
            <div><b>Your last order was delivered</b><small>24 July 2026</small></div>
          </div>
        </>
      )}
    </div>
  );
}
