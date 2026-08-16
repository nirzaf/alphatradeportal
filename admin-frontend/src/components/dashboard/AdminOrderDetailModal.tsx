import { useCallback, useEffect, useState } from "react";
import type { OrderDetail } from "@alphatrade/shared";
import {
  approveOrder, getAdminOrder, recordShipment, rejectOrder, updateFulfillment, updateOrderStatus,
} from "@/api/adminOrders";
import { Dialog, localizeStatus, useLanguage } from "@alphatrade/shared";
import { Check, X } from "lucide-react";

type Props = {
  orderId: number;
  onClose: () => void;
  onMutated: () => void;
};

// Forward transitions per the §9 state machine; approve/reject handled by dedicated endpoints
const STATUS_OPTIONS: Record<string, Array<"processing" | "dispatched" | "delivered" | "cancelled">> = {
  approved: ["processing", "cancelled"],
  processing: ["dispatched", "cancelled"],
  dispatched: ["delivered"],
};

export default function AdminOrderDetailModal({ orderId, onClose, onMutated }: Props) {
  const { t, language, formatCurrency, formatNumber, formatDate } = useLanguage();
  const [detail, setDetail] = useState<OrderDetail | null>(null);
  const [error, setError] = useState("");
  const [loadingDetail, setLoadingDetail] = useState(true);
  const [busy, setBusy] = useState(false);
  const [rejectReason, setRejectReason] = useState("");
  const [nextStatus, setNextStatus] = useState("");
  const [cancelReason, setCancelReason] = useState("");
  const [fulfillment, setFulfillment] = useState<Record<number, number>>({});
  const [shipment, setShipment] = useState({ carrier: "", tracking_reference: "" });
  const [pendingAction, setPendingAction] = useState<{ label: string; action: () => Promise<unknown> } | null>(null);

  const loadDetail = useCallback(async () => {
    setLoadingDetail(true);
    try {
      setError("");
      const data = await getAdminOrder(orderId);
      setDetail(data);
      setFulfillment(Object.fromEntries(data.items.map(item => [item.id, item.fulfilled])));
      setShipment({ carrier: data.carrier ?? "", tracking_reference: data.tracking_reference ?? "" });
      setNextStatus("");
    } catch (err) {
      setError(err instanceof Error ? err.message : t("unableLoad"));
    } finally {
      setLoadingDetail(false);
    }
  }, [orderId, t]);

  useEffect(() => {
    void loadDetail();
  }, [loadDetail]);

  async function run(action: () => Promise<unknown>) {
    setBusy(true);
    setError("");
    try {
      await action();
      await loadDetail();
      onMutated();
    } catch (err) {
      setError(err instanceof Error ? err.message : t("unableLoad"));
    } finally {
      setBusy(false);
    }
  }

  function requestConfirmation(label: string, action: () => Promise<unknown>) {
    setPendingAction({ label, action });
  }

  async function confirmPendingAction() {
    if (!pendingAction) return;
    const action = pendingAction.action;
    setPendingAction(null);
    await run(action);
  }

  if (!detail) {
    return (
      <Dialog kicker={t("orderDetail")} title="…" closeLabel={t("close")} onClose={onClose}>
        <div className="py-8 text-center text-xs text-slate-500" role={error ? "alert" : "status"} aria-live="polite">
          {error || t("loadingOrders")}
        </div>
      </Dialog>
    );
  }

  const status = detail.status;
  const fulfillmentEditable = status === "approved" || status === "processing";
  const options = STATUS_OPTIONS[status] ?? [];
  const fulfillmentDirty = detail.items.some(item => fulfillment[item.id] !== item.fulfilled);

  return (
    <>
      <Dialog kicker={t("orderDetail")} title={`#${detail.order_number} · ${localizeStatus(status, language)}`} closeLabel={t("close")} onClose={onClose}>
        <div className="space-y-5">
          {loadingDetail && <div className="py-4 text-center text-xs text-slate-500 animate-pulse" role="status" aria-live="polite">{t("loadingOrders")}</div>}
          {error && <div className="p-3 rounded-xl border border-red-200 bg-red-50 text-red-700 text-xs" role="alert">{error}</div>}

          <div className="p-4 rounded-xl border border-slate-200 bg-slate-50/50 space-y-1.5 text-xs text-slate-600">
            <div><b className="text-ink">{t("business")}:</b> {detail.business ?? "—"} · {detail.contact ?? "—"} {detail.phone ? `(${detail.phone})` : ""}</div>
            <div><b className="text-ink">{t("date")}:</b> {formatDate(detail.created_at)} · <b className="text-ink">{t("amount")}:</b> {formatCurrency(Number(detail.total))}</div>
            {detail.delivery_address && <div><b className="text-ink">{t("deliveryAddress")}:</b> {detail.delivery_address}</div>}
            {detail.po_reference && <div><b className="text-ink">{t("poReference")}:</b> {detail.po_reference}</div>}
            {detail.payment_terms && <div><b className="text-ink">{t("paymentTerms")}:</b> {detail.payment_terms}</div>}
            {(detail.carrier || detail.tracking_reference) && (
              <div><b className="text-ink">{t("shipment")}:</b> {[detail.carrier, detail.tracking_reference].filter(Boolean).join(" · ")}</div>
            )}
            {status === "rejected" && detail.rejection_reason && <div><b className="text-red-700">{t("rejectReason")}:</b> {detail.rejection_reason}</div>}
            {status === "cancelled" && detail.cancel_reason && <div><b className="text-red-700">{t("status")}:</b> {detail.cancel_reason}</div>}
          </div>

          <div className="overflow-x-auto rounded-xl border border-slate-200">
            <table className="w-full text-left text-xs border-collapse">
              <caption className="sr-only">{t("orderDetail")}</caption>
              <thead>
                <tr className="bg-slate-50 text-slate-500 font-bold uppercase tracking-wider border-b border-slate-200">
                  {[t("productName"), t("quantity"), t("price"), t("amount"), t("fulfilled")].map(header => (
                    <th key={header} scope="col" className="p-3">{header}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {detail.items.map(item => (
                  <tr key={item.id} className="hover:bg-slate-50/50">
                    <td className="p-3 font-bold text-ink" data-label={t("productName")}>
                      {item.name ?? item.sku}
                      {item.pack ? <small className="block text-slate-400 font-normal mt-0.5">· {item.pack}</small> : null}
                    </td>
                    <td className="p-3 tabular-nums" data-label={t("quantity")}>{formatNumber(item.quantity)}</td>
                    <td className="p-3 tabular-nums" data-label={t("price")}>{formatCurrency(Number(item.unit_price))}</td>
                    <td className="p-3 font-semibold tabular-nums" data-label={t("amount")}>{formatCurrency(Number(item.line_total ?? Number(item.unit_price) * item.quantity))}</td>
                    <td className="p-3" data-label={t("fulfilled")}>
                      <input
                        type="number" min={0} max={item.quantity}
                        value={fulfillment[item.id] ?? 0}
                        disabled={!fulfillmentEditable || busy}
                        aria-label={`${t("fulfilled")} ${item.name ?? item.sku}`}
                        onChange={e => setFulfillment(current => ({ ...current, [item.id]: Math.max(0, Math.min(item.quantity, +e.target.value || 0)) }))}
                        className="w-16 h-8 rounded-lg border border-slate-300 bg-white px-2 text-xs text-center font-bold disabled:bg-slate-100 focus:border-brand focus:outline-none"
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {fulfillmentEditable && fulfillmentDirty && (
            <div className="flex justify-end pt-2">
              <button className="min-h-[38px] px-4 rounded-xl bg-brand hover:bg-brand-dark text-white font-bold text-xs flex items-center gap-1.5 cursor-pointer disabled:opacity-50 transition-colors" disabled={busy} onClick={() => void run(() => updateFulfillment(orderId, Object.entries(fulfillment).map(([id, qty]) => ({ item_id: Number(id), fulfilled_quantity: qty }))))}>
                <Check size={14} /> {t("saveFulfillment")}
              </button>
            </div>
          )}

          {status === "submitted" && (
            <div className="p-4 rounded-xl border border-slate-200 bg-slate-50/50 space-y-3">
              <div className="flex items-center justify-between gap-3">
                <span className="text-xs font-bold text-ink">{t("awaitingReview")}</span>
                <button className="min-h-[38px] px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs flex items-center gap-1.5 cursor-pointer disabled:opacity-50 transition-colors" disabled={busy} onClick={() => void run(() => approveOrder(orderId))}>
                  <Check size={14} /> {t("approve")}
                </button>
              </div>
              <div className="space-y-1.5">
                <label className="block text-xs font-bold text-slate-700">
                  {t("rejectReason")}
                  <textarea name="reject-reason" rows={2} maxLength={500} value={rejectReason} onChange={e => setRejectReason(e.target.value)} className="w-full rounded-xl border border-slate-300 bg-white p-2.5 text-xs text-ink mt-1 focus:border-brand focus:outline-none" />
                </label>
                <div className="flex justify-end">
                  <button className="min-h-[36px] px-3.5 rounded-xl bg-red-600 hover:bg-red-700 text-white font-bold text-xs flex items-center gap-1.5 cursor-pointer disabled:opacity-50 transition-colors" disabled={busy || !rejectReason.trim()} onClick={() => requestConfirmation(t("reject"), () => rejectOrder(orderId, rejectReason.trim()))}>
                    <X size={14} /> {t("reject")}
                  </button>
                </div>
              </div>
            </div>
          )}

          {options.length > 0 && (
            <div className="p-4 rounded-xl border border-slate-200 bg-slate-50/50 space-y-3">
              <span className="block text-xs font-extrabold tracking-[0.14em] uppercase text-brand-dark">{t("updateStatus")}</span>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <select name="next-status" value={nextStatus} onChange={e => setNextStatus(e.target.value)} aria-label={t("updateStatus")} className="h-10 rounded-xl border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 focus:border-brand focus:outline-none">
                  <option value="">{t("status")}…</option>
                  {options.map(option => <option key={option} value={option}>{localizeStatus(option, language)}</option>)}
                </select>
                {nextStatus === "cancelled" && (
                  <input name="cancel-reason" placeholder={t("rejectReason")} maxLength={500} value={cancelReason} onChange={e => setCancelReason(e.target.value)} className="h-10 rounded-xl border border-slate-300 bg-white px-3 text-xs text-ink focus:border-brand focus:outline-none" />
                )}
              </div>
              <div className="flex justify-end">
                <button
                  className="min-h-[38px] px-4 rounded-xl bg-brand hover:bg-brand-dark text-white font-bold text-xs cursor-pointer disabled:opacity-50 transition-colors"
                  disabled={busy || !nextStatus || (nextStatus === "cancelled" && !cancelReason.trim())}
                  onClick={() => {
                    const action = () => updateOrderStatus(orderId, nextStatus as "processing" | "dispatched" | "delivered" | "cancelled", nextStatus === "cancelled" ? cancelReason.trim() : undefined);
                    if (nextStatus === "cancelled") requestConfirmation(t("cancel"), action);
                    else void run(action);
                  }}
                >
                  {t("updateStatus")}
                </button>
              </div>
            </div>
          )}

          {(status === "dispatched" || status === "delivered") && (
            <form
              className="p-4 rounded-xl border border-slate-200 bg-slate-50/50 space-y-3"
              onSubmit={e => { e.preventDefault(); void run(() => recordShipment(orderId, { carrier: shipment.carrier || undefined, tracking_reference: shipment.tracking_reference || undefined })); }}
            >
              <span className="block text-xs font-extrabold tracking-[0.14em] uppercase text-brand-dark">{t("shipment")}</span>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="block text-xs font-bold text-slate-700 space-y-1">
                  <span>{t("carrier")}</span>
                  <input name="carrier" maxLength={80} value={shipment.carrier} onChange={e => setShipment(s => ({ ...s, carrier: e.target.value }))} className="w-full h-10 rounded-xl border border-slate-300 bg-white px-3 text-xs text-ink focus:border-brand focus:outline-none" />
                </label>
                <label className="block text-xs font-bold text-slate-700 space-y-1">
                  <span>{t("trackingRef")}</span>
                  <input name="tracking-reference" maxLength={120} value={shipment.tracking_reference} onChange={e => setShipment(s => ({ ...s, tracking_reference: e.target.value }))} className="w-full h-10 rounded-xl border border-slate-300 bg-white px-3 text-xs text-ink focus:border-brand focus:outline-none" />
                </label>
              </div>
              <div className="flex justify-end">
                <button type="submit" disabled={busy} className="min-h-[38px] px-4 rounded-xl bg-brand hover:bg-brand-dark text-white font-bold text-xs cursor-pointer disabled:opacity-50 transition-colors">{t("recordShipment")}</button>
              </div>
            </form>
          )}

          {detail.history.length > 0 && (
            <div>
              <span className="block text-xs font-extrabold tracking-[0.14em] uppercase text-brand-dark mb-2">{t("statusHistory")}</span>
              <div className="space-y-1.5 p-3 rounded-xl border border-slate-200 bg-slate-50 text-xs text-slate-600">
                {detail.history.map((entry, index) => (
                  <div key={index} className="flex items-center gap-1.5 flex-wrap">
                    <b className="text-ink">{localizeStatus(entry.to_status, language)}</b>
                    {entry.from_status ? <span className="text-slate-400">({localizeStatus(entry.from_status, language)} →)</span> : ""}
                    <span className="text-slate-400">·</span>
                    <span className="text-slate-500 tabular-nums">{formatDate(entry.created_at)}</span>
                    {entry.reason ? <span className="text-slate-500">— {entry.reason}</span> : ""}
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="flex justify-end pt-2 border-t border-slate-100">
            <button type="button" onClick={onClose} className="min-h-[38px] px-4 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-bold text-xs cursor-pointer transition-colors">{t("close")}</button>
          </div>
        </div>
      </Dialog>
      {pendingAction && (
        <Dialog kicker={t("confirmAction")} title={pendingAction.label} closeLabel={t("close")} onClose={() => setPendingAction(null)}>
          <div className="p-4 rounded-xl border border-amber-200 bg-amber-50 text-xs text-amber-800 font-semibold mb-4">{t("orderActionWarning")}</div>
          <div className="flex justify-end gap-2.5">
            <button type="button" onClick={() => setPendingAction(null)} className="min-h-[38px] px-4 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-bold text-xs cursor-pointer">{t("cancel")}</button>
            <button type="button" className="min-h-[38px] px-4 rounded-xl bg-red-600 hover:bg-red-700 text-white font-bold text-xs cursor-pointer" onClick={() => void confirmPendingAction()}>{t("confirm")}</button>
          </div>
        </Dialog>
      )}
    </>
  );
}
