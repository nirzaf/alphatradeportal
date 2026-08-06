import { useCallback, useEffect, useState } from "react";
import type { OrderDetail } from "@alphatrade/shared";
import {
  approveOrder, getAdminOrder, recordShipment, rejectOrder, updateFulfillment, updateOrderStatus,
} from "@/api/adminOrders";
import { localizeStatus, useLanguage } from "@alphatrade/shared";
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
  const [busy, setBusy] = useState(false);
  const [rejectReason, setRejectReason] = useState("");
  const [nextStatus, setNextStatus] = useState("");
  const [cancelReason, setCancelReason] = useState("");
  const [fulfillment, setFulfillment] = useState<Record<number, number>>({});
  const [shipment, setShipment] = useState({ carrier: "", tracking_reference: "" });

  const loadDetail = useCallback(async () => {
    try {
      setError("");
      const data = await getAdminOrder(orderId);
      setDetail(data);
      setFulfillment(Object.fromEntries(data.items.map(item => [item.id, item.fulfilled])));
      setShipment({ carrier: data.carrier ?? "", tracking_reference: data.tracking_reference ?? "" });
      setNextStatus("");
    } catch (err) {
      setError(err instanceof Error ? err.message : t("unableLoad"));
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

  if (!detail) {
    return (
      <>
        <div className="scrim" onClick={onClose} aria-hidden="true" />
        <div className="productModal" style={{ maxWidth: 760 }}>
          <div className="drawerHead">
            <div><span>{t("orderDetail")}</span><h2>…</h2></div>
            <button aria-label={t("close")} onClick={onClose}><X /></button>
          </div>
          <div style={{ padding: 24 }}>{error || t("loadingOrders")}</div>
        </div>
      </>
    );
  }

  const status = detail.status;
  const fulfillmentEditable = status === "approved" || status === "processing";
  const options = STATUS_OPTIONS[status] ?? [];
  const fulfillmentDirty = detail.items.some(item => fulfillment[item.id] !== item.fulfilled);

  return (
    <>
      <div className="scrim" onClick={onClose} aria-hidden="true" />
      <div className="productModal" style={{ maxWidth: 760 }}>
        <div className="drawerHead">
          <div>
            <span>{t("orderDetail")}</span>
            <h2>#{detail.order_number} · {localizeStatus(status, language)}</h2>
          </div>
          <button aria-label={t("close")} onClick={onClose}><X /></button>
        </div>

        <div style={{ padding: 24, display: "grid", gap: 18 }}>
          {error && <div className="apiError" role="alert">{error}</div>}

          <div style={{ fontSize: 12, display: "grid", gap: 8, color: "#4a5668" }}>
            <div><b>{t("business")}:</b> {detail.business ?? "—"} · {detail.contact ?? "—"} {detail.phone ? `(${detail.phone})` : ""}</div>
            <div><b>{t("date")}:</b> {formatDate(detail.created_at)} · <b>{t("amount")}:</b> {formatCurrency(Number(detail.total))}</div>
            {detail.delivery_address && <div><b>{t("deliveryAddress")}:</b> {detail.delivery_address}</div>}
            {detail.po_reference && <div><b>{t("poReference")}:</b> {detail.po_reference}</div>}
            {detail.payment_terms && <div><b>{t("paymentTerms")}:</b> {detail.payment_terms}</div>}
            {(detail.carrier || detail.tracking_reference) && (
              <div><b>{t("shipment")}:</b> {[detail.carrier, detail.tracking_reference].filter(Boolean).join(" · ")}</div>
            )}
            {status === "rejected" && detail.rejection_reason && <div><b>{t("rejectReason")}:</b> {detail.rejection_reason}</div>}
            {status === "cancelled" && detail.cancel_reason && <div><b>{t("status")}:</b> {detail.cancel_reason}</div>}
          </div>

          <div className="adminGridRow adminGridHead" style={{ "--columns": 5 } as React.CSSProperties}>
            {[t("productName"), t("quantity"), t("price"), t("amount"), t("fulfilled")].map((h, i) => <span key={i}>{h}</span>)}
          </div>
          {detail.items.map(item => (
            <div className="adminGridRow" key={item.id} style={{ "--columns": 5 } as React.CSSProperties}>
              <span className="primaryCell">{item.name ?? item.sku}{item.pack ? <small> · {item.pack}</small> : null}</span>
              <span>{formatNumber(item.quantity)}</span>
              <span>{formatCurrency(Number(item.unit_price))}</span>
              <span>{formatCurrency(Number(item.line_total ?? Number(item.unit_price) * item.quantity))}</span>
              <span>
                <input
                  type="number" min={0} max={item.quantity} style={{ width: 72 }}
                  value={fulfillment[item.id] ?? 0}
                  disabled={!fulfillmentEditable || busy}
                  aria-label={`${t("fulfilled")} ${item.name ?? item.sku}`}
                  onChange={e => setFulfillment(current => ({ ...current, [item.id]: Math.max(0, Math.min(item.quantity, +e.target.value || 0)) }))}
                />
              </span>
            </div>
          ))}

          {fulfillmentEditable && fulfillmentDirty && (
            <div className="modalActions">
              <button disabled={busy} onClick={() => void run(() => updateFulfillment(orderId, Object.entries(fulfillment).map(([id, qty]) => ({ item_id: Number(id), fulfilled_quantity: qty }))))}>
                <Check size={14} /> {t("saveFulfillment")}
              </button>
            </div>
          )}

          {status === "submitted" && (
            <div style={{ display: "grid", gap: 10 }}>
              <div className="modalActions">
                <button className="approve" disabled={busy} onClick={() => void run(() => approveOrder(orderId))}>
                  <Check size={14} /> {t("approve")}
                </button>
              </div>
              <label>{t("rejectReason")}
                <textarea name="reject-reason" rows={2} maxLength={500} value={rejectReason} onChange={e => setRejectReason(e.target.value)} />
              </label>
              <div className="modalActions">
                <button className="reject" disabled={busy || !rejectReason.trim()} onClick={() => void run(() => rejectOrder(orderId, rejectReason.trim()))}>
                  <X size={14} /> {t("reject")}
                </button>
              </div>
            </div>
          )}

          {options.length > 0 && (
            <div style={{ display: "grid", gap: 10 }}>
              <span className="dashEyebrow">{t("updateStatus")}</span>
              <div className="formTwo">
                <select name="next-status" value={nextStatus} onChange={e => setNextStatus(e.target.value)} aria-label={t("updateStatus")}>
                  <option value="">{t("status")}…</option>
                  {options.map(option => <option key={option} value={option}>{localizeStatus(option, language)}</option>)}
                </select>
                {nextStatus === "cancelled" && (
                  <input name="cancel-reason" placeholder={t("rejectReason")} maxLength={500} value={cancelReason} onChange={e => setCancelReason(e.target.value)} />
                )}
              </div>
              <div className="modalActions">
                <button
                  disabled={busy || !nextStatus || (nextStatus === "cancelled" && !cancelReason.trim())}
                  onClick={() => void run(() => updateOrderStatus(
                    orderId,
                    nextStatus as "processing" | "dispatched" | "delivered" | "cancelled",
                    nextStatus === "cancelled" ? cancelReason.trim() : undefined,
                  ))}
                >
                  {t("updateStatus")}
                </button>
              </div>
            </div>
          )}

          {(status === "dispatched" || status === "delivered") && (
            <form
              style={{ display: "grid", gap: 10 }}
              onSubmit={e => { e.preventDefault(); void run(() => recordShipment(orderId, { carrier: shipment.carrier || undefined, tracking_reference: shipment.tracking_reference || undefined })); }}
            >
              <span className="dashEyebrow">{t("shipment")}</span>
              <div className="formTwo">
                <label>{t("carrier")} <input name="carrier" maxLength={80} value={shipment.carrier} onChange={e => setShipment(s => ({ ...s, carrier: e.target.value }))} /></label>
                <label>{t("trackingRef")} <input name="tracking-reference" maxLength={120} value={shipment.tracking_reference} onChange={e => setShipment(s => ({ ...s, tracking_reference: e.target.value }))} /></label>
              </div>
              <div className="modalActions">
                <button type="submit" disabled={busy}>{t("recordShipment")}</button>
              </div>
            </form>
          )}

          {detail.history.length > 0 && (
            <div>
              <span className="dashEyebrow">{t("statusHistory")}</span>
              <div style={{ fontSize: 12, display: "grid", gap: 6, marginTop: 8, color: "#4a5668" }}>
                {detail.history.map((entry, index) => (
                  <div key={index}>
                    <b>{localizeStatus(entry.to_status, language)}</b>
                    {entry.from_status ? ` (${localizeStatus(entry.from_status, language)} →)` : ""} · {formatDate(entry.created_at)}
                    {entry.reason ? ` — ${entry.reason}` : ""}
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="modalActions">
            <button type="button" onClick={onClose}>{t("close")}</button>
          </div>
        </div>
      </div>
    </>
  );
}
