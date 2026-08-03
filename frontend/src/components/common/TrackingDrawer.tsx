import { PackageCheck, X } from "lucide-react";
import { useLanguage } from "@/i18n";

type Props = {
  order: any;
  onClose: () => void;
};

export default function TrackingDrawer({ order, onClose }: Props) {
  const { t, formatNumber } = useLanguage();
  return (
    <>
      <div className="scrim" onClick={onClose} aria-hidden="true" />
      <aside className="cartDrawer">
        <div className="drawerHead">
          <div><span>{t("orderStatus")}</span><h2>{t("tracking", { id: order.id })}</h2></div>
          <button aria-label={t("close")} onClick={onClose}><X /></button>
        </div>
        <div className="drawerItems">
          <div style={{ background: "#eaf3ff", border: "1px solid #cce0ff", padding: 14, borderRadius: 10, marginBottom: 18 }}>
            <span style={{ fontSize: 10, fontWeight: 700, color: "#1557d6", letterSpacing: "0.1em" }}>{t("currentStatus")}</span>
            <h3 style={{ margin: "4px 0 2px", fontSize: 17, color: "#0d3b91" }}>{order.status}</h3>
            <p style={{ fontSize: 12, color: "#3f5680", margin: 0 }}>{t("trackingUnavailable")}</p>
          </div>
          <h4 style={{ fontSize: 13, margin: "0 0 10px" }}>{t("packageBreakdown")}</h4>
          <p style={{ fontSize: 12, color: "#687589" }}>{t("totalOrder", { count: formatNumber(order.items) })}</p>
        </div>
        <div className="drawerFoot"><button onClick={onClose}><PackageCheck size={18} aria-hidden="true" /> {t("closeTracking")}</button></div>
      </aside>
    </>
  );
}
