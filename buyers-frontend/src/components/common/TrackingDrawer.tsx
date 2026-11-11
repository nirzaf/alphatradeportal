import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { queryKeys } from "@alphatrade/shared";
import { AlertTriangle, PackageCheck, XCircle } from "lucide-react";
import { Dialog, localizeStatus, sellingUnitLabel, useLanguage } from "@alphatrade/shared";
import { RequestError } from "@alphatrade/shared/api";
import { cancelMyOrder } from "@/api/orders";
import type { OrderDetail } from "@alphatrade/shared";
import { useBuyerOrderDetail } from "@/hooks/useBuyerOrderDetail";
import InvoiceActions from "./InvoiceActions";

export type TrackingOrder = {
  id: string;
  status?: string;
  items?: number;
};

type Props = {
  order: TrackingOrder;
  onClose: () => void;
};

export default function TrackingDrawer({ order, onClose }: Props) {
  const queryClient = useQueryClient();
  const { t, language, formatCurrency, formatNumber, formatDate } = useLanguage();
  const detailQuery = useBuyerOrderDetail(order.id);
  const [detailOverride, setDetailOverride] = useState<OrderDetail | null>(null);
  const [confirmingCancel, setConfirmingCancel] = useState(false);
  const [cancelReason, setCancelReason] = useState("");
  const [cancelling, setCancelling] = useState(false);
  const [cancelError, setCancelError] = useState<string | null>(null);
  const [cancelledMessage, setCancelledMessage] = useState<string | null>(null);
  const detailDenied =
    detailQuery.error instanceof RequestError && [401, 403, 404].includes(detailQuery.error.status);
  const detail = detailDenied ? null : (detailOverride ?? detailQuery.data ?? null);
  const loading = detailQuery.isPending && !detail;
  const error = Boolean(detailQuery.error);

  useEffect(() => {
    setDetailOverride(null);
  }, [order.id]);

  // Notifications open the drawer with only an order number. Keep the first
  // render safe while the authenticated detail request is in flight; the
  // resolved order status replaces this placeholder as soon as it arrives.
  const status = detailDenied ? null : (detail?.status ?? order.status ?? null);
  const shipment = [detail?.carrier, detail?.tracking_reference].filter(Boolean).join(" · ");
  const invoiceAvailable = Boolean(detail?.invoice_url && detail?.invoice_generated_at);
  const currentDetailLoaded = Boolean(detail && !error && !detailQuery.isFetching);
  const isCancellable = Boolean(
    currentDetailLoaded && ["submitted", "approved", "processing"].includes(detail!.status),
  );
  const isDispatchedOrBeyond = Boolean(
    currentDetailLoaded && ["dispatched", "delivered"].includes(detail!.status),
  );

  async function refreshTracking() {
    const refreshed = await detailQuery.refetch();
    if (!refreshed.error && refreshed.data) setDetailOverride(null);
    return refreshed;
  }

  async function handleCancelOrder() {
    if (!isCancellable || cancelling) return;
    const orderNum = detail?.order_number || order.id;
    const previousDetail = detail;
    setCancelling(true);
    setCancelError(null);
    try {
      const cancellation = await cancelMyOrder(orderNum, cancelReason.trim() || undefined);
      void queryClient.invalidateQueries({ queryKey: queryKeys.buyerOrders() });
      void queryClient.invalidateQueries({ queryKey: queryKeys.portalData("buyer") });
      setCancelledMessage(t("orderCancelledSuccess", { id: orderNum }));
      setConfirmingCancel(false);
      const refreshed = await detailQuery.refetch();
      if (refreshed.error || !refreshed.data) {
        setDetailOverride(
          previousDetail
            ? {
                ...previousDetail,
                status: cancellation.status,
                cancel_reason: cancelReason.trim() || t("cancelledByBuyer"),
              }
            : null,
        );
      } else {
        setDetailOverride(refreshed.data);
      }
    } catch (err: unknown) {
      const code = err instanceof RequestError ? err.status : 0;
      const reference = err instanceof RequestError ? err.requestId : null;
      const refreshed = await refreshTracking();
      const freshStatus = refreshed.error ? undefined : refreshed.data?.status;
      const message =
        freshStatus === "cancelled"
          ? t("buyerCancelObserved")
          : code === 409
            ? t("buyerCancelStateChanged")
            : [401, 403, 404].includes(code)
              ? t("buyerTrackingInaccessible")
              : code === 0 || code === 408 || code === 429 || code >= 500
                ? t("buyerCancelUnconfirmed")
                : t("orderActionRejected");
      setCancelError(reference ? `${message} ${t("errorReference")}: ${reference}` : message);
      if (freshStatus && !["submitted", "approved", "processing"].includes(freshStatus)) {
        setConfirmingCancel(false);
        void queryClient.invalidateQueries({ queryKey: queryKeys.buyerOrders() });
        void queryClient.invalidateQueries({ queryKey: queryKeys.portalData("buyer") });
      }
    } finally {
      setCancelling(false);
    }
  }

  return (
    <Dialog
      variant="drawer"
      kicker={t("orderStatus")}
      title={t("tracking", { id: order.id })}
      closeLabel={t("close")}
      onClose={onClose}
    >
      <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-5">
        {cancelledMessage && (
          <div
            className="p-3 rounded-xl border border-emerald-200 bg-emerald-50 text-emerald-800 text-xs font-semibold"
            role="status"
            aria-live="polite"
          >
            {cancelledMessage}
          </div>
        )}

        <div className="p-4 rounded-2xl border border-slate-200 bg-slate-50 space-y-1">
          <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
            {t("currentStatus")}
          </span>
          <h3 className="font-display font-extrabold text-lg text-ink">
            {status ? localizeStatus(status, language) : t("loadingPortal")}
          </h3>
          <p className="text-xs text-slate-500">{shipment || t("trackingUnavailable")}</p>
          {loading && (
            <p role="status" className="text-xs text-slate-600">
              {t("loadingPortal")}
            </p>
          )}
          {error && (
            <div role="alert" className="space-y-2 pt-2">
              <p className="text-xs text-red-700">
                {t(detailDenied ? "buyerTrackingInaccessible" : "orderDetailLoadFailed")}
              </p>
              <button
                type="button"
                className="min-h-11 rounded-lg border border-slate-300 bg-white px-3 text-xs font-bold text-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                onClick={() => void refreshTracking()}
              >
                {t("retry")}
              </button>
            </div>
          )}
          {detail?.rejection_reason && (
            <div className="mt-2 pt-2 border-t border-slate-200 text-xs text-red-700">
              <span className="font-bold">{t("rejectReason")}:</span> {detail.rejection_reason}
            </div>
          )}
          {detail?.cancel_reason && status === "cancelled" && (
            <div className="mt-2 pt-2 border-t border-slate-200 text-xs text-amber-800">
              <span className="font-bold">{t("cancel")}:</span> {detail.cancel_reason}
            </div>
          )}
        </div>

        {invoiceAvailable && (
          <div className="p-3.5 rounded-2xl border border-sky-100 bg-sky-50/50 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
            <div>
              <span className="block text-xs font-bold text-slate-800">{t("invoice")}</span>
              <span className="block text-[11px] text-slate-500">{t("downloadInvoiceDesc")}</span>
            </div>
            <InvoiceActions orderNumber={detail?.order_number || order.id} />
          </div>
        )}

        {isCancellable && !confirmingCancel && (
          <div className="p-3.5 rounded-2xl border border-amber-200/80 bg-amber-50/50 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
            <div className="space-y-0.5">
              <span className="block text-xs font-bold text-amber-900">{t("cancelOrder")}</span>
              <span className="block text-[11px] text-amber-700">
                {t("cancelOrderDescBeforeDispatch")}
              </span>
            </div>
            <button
              type="button"
              onClick={() => setConfirmingCancel(true)}
              className="inline-flex min-h-11 px-3.5 py-1.5 rounded-xl border border-amber-300 bg-white hover:bg-amber-100/60 text-amber-900 font-bold text-xs items-center justify-center gap-1.5 transition-colors cursor-pointer shrink-0 shadow-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500"
            >
              <XCircle size={14} className="text-amber-700" aria-hidden="true" />
              <span>{t("cancelOrder")}</span>
            </button>
          </div>
        )}

        {isDispatchedOrBeyond && (
          <div className="p-3 rounded-2xl border border-slate-200 bg-slate-100/70 text-slate-700 text-xs font-medium flex items-center gap-2">
            <PackageCheck size={16} className="text-purple-600 shrink-0" aria-hidden="true" />
            <span>{t("dispatchedCannotCancel")}</span>
          </div>
        )}

        {cancelError && (
          <p id="cancel-order-error" className="text-xs text-rose-700 font-medium" role="alert">
            {cancelError}
          </p>
        )}

        {confirmingCancel && (
          <div
            className="p-4 rounded-2xl border border-rose-200 bg-rose-50/60 space-y-3"
            role="alert"
          >
            <div className="flex items-start gap-2.5">
              <AlertTriangle
                size={18}
                className="text-rose-600 shrink-0 mt-0.5"
                aria-hidden="true"
              />
              <div>
                <h4 className="font-bold text-xs text-rose-950">{t("confirmCancelOrderTitle")}</h4>
                <p className="text-[11px] text-rose-800 mt-0.5">
                  {t("confirmCancelOrderDesc", { id: detail?.order_number || order.id })}
                </p>
              </div>
            </div>

            <label htmlFor="cancel-order-reason" className="sr-only">
              {t("cancelReasonPlaceholder")}
            </label>
            <input
              id="cancel-order-reason"
              name="cancel-order-reason"
              autoComplete="off"
              type="text"
              value={cancelReason}
              onChange={(e) => setCancelReason(e.target.value)}
              placeholder={t("cancelReasonPlaceholder")}
              className="w-full text-xs px-3 py-2 rounded-xl border border-rose-300 bg-white text-ink placeholder:text-slate-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500/20"
              maxLength={200}
              disabled={cancelling}
            />

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => {
                  setConfirmingCancel(false);
                  setCancelError(null);
                }}
                disabled={cancelling}
                className="min-h-11 px-3.5 py-1 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-400"
              >
                {t("keepOrder")}
              </button>
              <button
                type="button"
                onClick={handleCancelOrder}
                disabled={cancelling || !isCancellable}
                className="min-h-11 px-3.5 py-1 rounded-xl border border-rose-600 bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold transition-colors cursor-pointer disabled:opacity-50 flex items-center gap-1.5 shadow-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-600"
              >
                {cancelling ? t("cancellingOrder") : t("confirmCancelOrder")}
              </button>
            </div>
          </div>
        )}

        <h4 className="font-display font-bold text-xs uppercase tracking-wider text-slate-400">
          {t("packageBreakdown")}
        </h4>

        {loading ? (
          <p className="text-xs text-slate-500 animate-pulse" role="status" aria-live="polite">
            {t("loadingOrders")}
          </p>
        ) : error ? (
          <div
            className="p-3 rounded-xl border border-red-200 bg-red-50 text-red-700 text-xs font-medium"
            role="alert"
          >
            {t("trackingUnavailable")}
          </div>
        ) : detail ? (
          <div className="space-y-3">
            <div className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white overflow-hidden">
              {detail.items.map((item) => (
                <div className="p-3 flex items-center justify-between gap-3 text-xs" key={item.id}>
                  <div>
                    <b className="block font-bold text-ink">{item.name ?? item.sku}</b>
                    <small className="text-[11px] text-slate-500">
                      {formatNumber(item.quantity)} × {formatCurrency(Number(item.unit_price))}
                      {sellingUnitLabel(
                        item.price_unit,
                        item.pieces_per_unit,
                        item.custom_unit_label,
                        t,
                        formatNumber,
                      )
                        ? ` / ${sellingUnitLabel(item.price_unit, item.pieces_per_unit, item.custom_unit_label, t, formatNumber)}`
                        : ` · ${t("historicalUnitUnknown")}`}
                      {item.fulfillment_explicit
                        ? ` · ${t("fulfilled")}: ${formatNumber(item.fulfilled)}`
                        : ""}
                    </small>
                  </div>
                  <b className="font-bold text-ink tabular-nums">
                    {formatCurrency(
                      Number(item.line_total ?? Number(item.unit_price) * item.quantity),
                    )}
                  </b>
                </div>
              ))}
            </div>

            <div className="p-3.5 rounded-xl bg-slate-50 flex items-center justify-between text-xs">
              <span className="font-bold text-slate-600">{t("amount")}</span>
              <b className="font-display font-extrabold text-base text-ink tabular-nums">
                {formatCurrency(Number(detail.total))}
              </b>
            </div>

            {detail.history && detail.history.length > 0 && (
              <div className="space-y-1.5 pt-2">
                <h4 className="font-display font-bold text-xs uppercase tracking-wider text-slate-400">
                  {t("statusHistory")}
                </h4>
                <div className="p-3 rounded-xl border border-slate-200 bg-slate-50 space-y-2 text-xs text-slate-600">
                  {detail.history.map((entry, idx) => (
                    <div
                      key={idx}
                      className="border-b border-slate-200/60 pb-1.5 last:border-b-0 last:pb-0"
                    >
                      <div className="flex items-center justify-between">
                        <b className="text-ink">{localizeStatus(entry.to_status, language)}</b>
                        <span className="text-[10px] text-slate-400">
                          {formatDate(entry.created_at)}
                        </span>
                      </div>
                      {entry.reason && (
                        <p className="text-[11px] text-slate-500 mt-0.5">{entry.reason}</p>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        ) : (
          <p className="text-xs text-slate-500">
            {t("totalOrder", { count: formatNumber(order.items ?? 0) })}
          </p>
        )}
      </div>
      <div className="p-4 sm:p-6 border-t border-slate-200 bg-white">
        <button
          className="w-full min-h-[44px] px-5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-bold text-xs flex items-center justify-center gap-2 cursor-pointer transition-colors"
          onClick={onClose}
        >
          <PackageCheck size={16} aria-hidden="true" /> {t("closeTracking")}
        </button>
      </div>
    </Dialog>
  );
}
