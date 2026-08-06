import { useEffect, useState } from "react";
import { PackageCheck, X } from "lucide-react";
import { localizeStatus, useLanguage } from "@alphatrade/shared";
import { getOrderDetail } from "@/api/orders";
import type { OrderDetail } from "@alphatrade/shared";

type Props = {
  order: any;
  onClose: () => void;
};

export default function TrackingDrawer({ order, onClose }: Props) {
  const { t, language, formatCurrency, formatNumber } = useLanguage();
  const [detail, setDetail] = useState<OrderDetail | null>(null);

  useEffect(() => {
    let active = true;
    getOrderDetail(order.id)
      .then(data => { if (active) setDetail(data); })
      .catch(() => undefined);
    return () => { active = false; };
  }, [order.id]);

  const status = detail?.status ?? order.status;
  const shipment = [detail?.carrier, detail?.tracking_reference].filter(Boolean).join(" · ");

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
            <h3 style={{ margin: "4px 0 2px", fontSize: 17, color: "#0d3b91" }}>{localizeStatus(status, language)}</h3>
            <p style={{ fontSize: 12, color: "#3f5680", margin: 0 }}>{shipment || t("trackingUnavailable")}</p>
          </div>
          <h4 style={{ fontSize: 13, margin: "0 0 10px" }}>{t("packageBreakdown")}</h4>
          {detail ? (
            <>
              {detail.items.map(item => (
                <div className="drawerItem" key={item.id}>
                  <div>
                    <b style={{ fontSize: 13 }}>{item.name ?? item.sku}</b>
                    <small style={{ display: "block", fontSize: 11, color: "#687589" }}>
                      {formatNumber(item.quantity)} × {formatCurrency(Number(item.unit_price))}
                      {item.fulfilled > 0 ? ` · ${t("fulfilled")}: ${formatNumber(item.fulfilled)}` : ""}
                    </small>
                  </div>
                  <b style={{ fontSize: 13 }}>{formatCurrency(Number(item.line_total ?? Number(item.unit_price) * item.quantity))}</b>
                </div>
              ))}
              <p style={{ fontSize: 13, fontWeight: 700, margin: "12px 0 0" }}>
                {t("amount")}: {formatCurrency(Number(detail.total))}
              </p>
            </>
          ) : (
            <p style={{ fontSize: 12, color: "#687589" }}>{t("totalOrder", { count: formatNumber(order.items) })}</p>
          )}
        </div>
        <div className="drawerFoot"><button onClick={onClose}><PackageCheck size={18} aria-hidden="true" /> {t("closeTracking")}</button></div>
      </aside>
    </>
  );
}
