import { useEffect, useState } from "react";
import { PackageCheck } from "lucide-react";
import { Dialog, localizeStatus, useLanguage } from "@alphatrade/shared";
import { getOrderDetail } from "@/api/orders";
import type { OrderDetail } from "@alphatrade/shared";

type Props = {
  order: any;
  onClose: () => void;
};

export default function TrackingDrawer({ order, onClose }: Props) {
  const { t, language, formatCurrency, formatNumber } = useLanguage();
  const [detail, setDetail] = useState<OrderDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);

  useEffect(() => {
    let active = true;
    setLoading(true); setError(false); setDetail(null);
    getOrderDetail(order.id)
      .then(data => { if (active) setDetail(data); })
      .catch(() => { if (active) setError(true); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [order.id]);

  const status = detail?.status ?? order.status;
  const shipment = [detail?.carrier, detail?.tracking_reference].filter(Boolean).join(" · ");

  return (
    <Dialog variant="drawer" kicker={t("orderStatus")} title={t("tracking", { id: order.id })} closeLabel={t("close")} onClose={onClose} className="trackingDialog">
        <div className="drawerItems trackingContent">
          <div className="trackingStatusCard">
            <span>{t("currentStatus")}</span>
            <h3>{localizeStatus(status, language)}</h3>
            <p>{shipment || t("trackingUnavailable")}</p>
          </div>
          <h4>{t("packageBreakdown")}</h4>
          {loading ? <p className="asyncRegion" role="status" aria-live="polite">{t("loadingOrders")}</p> : error ? <div className="loginError" role="alert">{t("trackingUnavailable")}</div> : detail ? (
            <>
              {detail.items.map(item => (
                <div className="drawerItem" key={item.id}>
                  <div>
                    <b>{item.name ?? item.sku}</b>
                    <small>
                      {formatNumber(item.quantity)} × {formatCurrency(Number(item.unit_price))}
                      {item.fulfilled > 0 ? ` · ${t("fulfilled")}: ${formatNumber(item.fulfilled)}` : ""}
                    </small>
                  </div>
                  <b>{formatCurrency(Number(item.line_total ?? Number(item.unit_price) * item.quantity))}</b>
                </div>
              ))}
              <p className="trackingTotal">
                {t("amount")}: {formatCurrency(Number(detail.total))}
              </p>
            </>
          ) : (
            <p className="mutedText">{t("totalOrder", { count: formatNumber(order.items) })}</p>
          )}
        </div>
        <div className="drawerFoot"><button onClick={onClose}><PackageCheck size={18} aria-hidden="true" /> {t("closeTracking")}</button></div>
    </Dialog>
  );
}
