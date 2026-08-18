import { useEffect, useState } from "react";
import { FileText, PackageCheck } from "lucide-react";
import { Dialog, localizeStatus, useLanguage } from "@alphatrade/shared";
import { getOrderDetail } from "@/api/orders";
import type { OrderDetail } from "@alphatrade/shared";

type Props = {
  order: any;
  onClose: () => void;
};

export default function TrackingDrawer({ order, onClose }: Props) {
  const { t, language, formatCurrency, formatNumber, formatDate } = useLanguage();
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
  const isApprovedOrBeyond = ["approved", "processing", "dispatched", "delivered"].includes(status);

  return (
    <Dialog variant="drawer" kicker={t("orderStatus")} title={t("tracking", { id: order.id })} closeLabel={t("close")} onClose={onClose}>
        <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-5">
          <div className="p-4 rounded-2xl border border-slate-200 bg-slate-50 space-y-1">
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">{t("currentStatus")}</span>
            <h3 className="font-display font-extrabold text-lg text-ink">{localizeStatus(status, language)}</h3>
            <p className="text-xs text-slate-500">{shipment || t("trackingUnavailable")}</p>
            {detail?.rejection_reason && (
              <div className="mt-2 pt-2 border-t border-slate-200 text-xs text-red-700">
                <span className="font-bold">{t("rejectReason")}:</span> {detail.rejection_reason}
              </div>
            )}
          </div>

          {isApprovedOrBeyond && (
            <div className="p-3.5 rounded-2xl border border-sky-100 bg-sky-50/50 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
              <div>
                <span className="block text-xs font-bold text-slate-800">{t("invoice")}</span>
                <span className="block text-[11px] text-slate-500">{t("downloadInvoiceDesc")}</span>
              </div>
              <a
                href={`/api/v1/orders/${detail?.order_number || order.id}/invoice`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-[40px] px-3.5 py-1.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 font-bold text-xs items-center justify-center gap-1.5 transition-colors cursor-pointer shrink-0 shadow-xs"
              >
                <FileText size={14} className="text-slate-600" aria-hidden="true" />
                <span>{t("downloadInvoice")}</span>
              </a>
            </div>
          )}

          <h4 className="font-display font-bold text-xs uppercase tracking-wider text-slate-400">{t("packageBreakdown")}</h4>

          {loading ? (
            <p className="text-xs text-slate-500 animate-pulse" role="status" aria-live="polite">{t("loadingOrders")}</p>
          ) : error ? (
            <div className="p-3 rounded-xl border border-red-200 bg-red-50 text-red-700 text-xs font-medium" role="alert">{t("trackingUnavailable")}</div>
          ) : detail ? (
            <div className="space-y-3">
              <div className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white overflow-hidden">
                {detail.items.map(item => (
                  <div className="p-3 flex items-center justify-between gap-3 text-xs" key={item.id}>
                    <div>
                      <b className="block font-bold text-ink">{item.name ?? item.sku}</b>
                      <small className="text-[11px] text-slate-500">
                        {formatNumber(item.quantity)} × {formatCurrency(Number(item.unit_price))}
                        {item.fulfilled > 0 ? ` · ${t("fulfilled")}: ${formatNumber(item.fulfilled)}` : ""}
                      </small>
                    </div>
                    <b className="font-bold text-ink tabular-nums">{formatCurrency(Number(item.line_total ?? Number(item.unit_price) * item.quantity))}</b>
                  </div>
                ))}
              </div>

              <div className="p-3.5 rounded-xl bg-slate-50 flex items-center justify-between text-xs">
                <span className="font-bold text-slate-600">{t("amount")}</span>
                <b className="font-display font-extrabold text-base text-ink tabular-nums">{formatCurrency(Number(detail.total))}</b>
              </div>

              {detail.history && detail.history.length > 0 && (
                <div className="space-y-1.5 pt-2">
                  <h4 className="font-display font-bold text-xs uppercase tracking-wider text-slate-400">{t("statusHistory")}</h4>
                  <div className="p-3 rounded-xl border border-slate-200 bg-slate-50 space-y-2 text-xs text-slate-600">
                    {detail.history.map((entry, idx) => (
                      <div key={idx} className="border-b border-slate-200/60 pb-1.5 last:border-b-0 last:pb-0">
                        <div className="flex items-center justify-between">
                          <b className="text-ink">{localizeStatus(entry.to_status, language)}</b>
                          <span className="text-[10px] text-slate-400">{formatDate(entry.created_at)}</span>
                        </div>
                        {entry.reason && <p className="text-[11px] text-slate-500 mt-0.5">{entry.reason}</p>}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          ) : (
            <p className="text-xs text-slate-500">{t("totalOrder", { count: formatNumber(order.items) })}</p>
          )}
        </div>
        <div className="p-4 sm:p-6 border-t border-slate-200 bg-white">
          <button className="w-full min-h-[44px] px-5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-bold text-xs flex items-center justify-center gap-2 cursor-pointer transition-colors" onClick={onClose}>
            <PackageCheck size={16} aria-hidden="true" /> {t("closeTracking")}
          </button>
        </div>
    </Dialog>
  );
}
