import PhysicalReturnsPanel from "./orders/PhysicalReturnsPanel";
import OrderActivityPanel from "./orders/OrderActivityPanel";
import SalesAttributionPanel from "./sales/SalesAttributionPanel";
import SalesAdjustmentsPanel from "./sales/SalesAdjustmentsPanel";
import { useEffectiveAccess } from "@alphatrade/shared";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { OrderDetail } from "@alphatrade/shared";
import {
  alterOrder,
  approveOrder,
  getAdminOrder,
  recordShipment,
  rejectOrder,
  updateFulfillment,
  updateOrderStatus,
} from "@/api/adminOrderDetail";
import {
  Dialog,
  localizeStatus,
  sellingUnitLabel,
  useLanguage,
  type TranslationKey,
} from "@alphatrade/shared";
import {
  RequestError,
  resolveErrorPresentation,
  type ErrorTranslation,
} from "@alphatrade/shared/api";
import { AlertCircle, Check, Edit3, RotateCcw, Trash2, X } from "lucide-react";

type Props = {
  orderId: number;
  onClose: () => void;
  onMutated: () => void;
  onDirtyChange?: (dirty: boolean) => void;
};

const STATUS_OPTIONS: Record<
  string,
  Array<"processing" | "dispatched" | "delivered" | "cancelled">
> = {
  approved: ["processing", "cancelled"],
  processing: ["dispatched", "cancelled"],
  dispatched: ["delivered"],
};

const KNOWN_ORDER_STATUSES = new Set([
  "submitted",
  "approved",
  "rejected",
  "processing",
  "dispatched",
  "delivered",
  "cancelled",
]);

type OrderAction =
  | "approve"
  | "reject"
  | "applyModifications"
  | "saveFulfillment"
  | "recordShipment"
  | "updateStatus"
  | "cancel";
type OrderField =
  | "modifyReasonCode"
  | "modifyReason"
  | "rejectReasonCode"
  | "rejectReason"
  | "cancelReason"
  | "status"
  | "carrier"
  | "tracking";

const ORDER_STATE_ERRORS = new Set([
  "INVALID_ORDER_STATUS_TRANSITION",
  "ORDER_ITEMS_FROZEN_AFTER_APPROVAL",
  "ORDER_FULFILLMENT_STATE_CHANGED",
]);
const ORDER_DOMAIN_ERRORS = new Map<string, TranslationKey>([
  ["FULFILLMENT_UNKNOWN", "adminOrderFulfillmentUnknown"],
  ["INVENTORY_ALLOCATION_MISMATCH", "adminOrderInventoryMismatch"],
]);
const ORDER_FIELD_MESSAGES: Record<OrderField, TranslationKey> = {
  modifyReasonCode: "adminOrderReasonChoiceInvalid",
  modifyReason: "adminOrderReasonInvalid",
  rejectReasonCode: "adminOrderReasonChoiceInvalid",
  rejectReason: "adminOrderReasonInvalid",
  cancelReason: "adminOrderReasonInvalid",
  status: "adminOrderStateChanged",
  carrier: "adminOrderCarrierInvalid",
  tracking: "adminOrderTrackingInvalid",
};

function orderField(action: OrderAction, field: string): OrderField | undefined {
  if (action === "applyModifications" || action === "reject") {
    const name = field.replace(/^items\.\d+\./, "");
    if (name === "reason_code")
      return action === "reject" ? "rejectReasonCode" : "modifyReasonCode";
    if (name === "reason" || name === "custom_reason") {
      return action === "reject" ? "rejectReason" : "modifyReason";
    }
  }
  if (field === "reason" && action === "cancel") return "cancelReason";
  if (field === "status" && (action === "updateStatus" || action === "cancel")) return "status";
  if (action === "recordShipment") {
    if (field === "carrier") return "carrier";
    if (field === "tracking_reference") return "tracking";
  }
  return undefined;
}

const MODIFICATION_REASONS = [
  { code: "out_of_stock", labelKey: "reasonOutOfStock" },
  { code: "insufficient_stock", labelKey: "reasonInsufficientStock" },
  { code: "customer_request", labelKey: "reasonCustomerRequest" },
  { code: "quality_issue", labelKey: "reasonQualityIssue" },
  { code: "pricing_discrepancy", labelKey: "reasonPricingDiscrepancy" },
  { code: "discontinued", labelKey: "reasonDiscontinued" },
  { code: "logistics_limit", labelKey: "reasonLogisticsLimit" },
  { code: "other", labelKey: "reasonOther" },
] as const;

function modificationReasonLabelKey(code: string): TranslationKey {
  return MODIFICATION_REASONS.find((reason) => reason.code === code)?.labelKey ?? "reasonOther";
}

export default function AdminOrderDetailModal({
  orderId,
  onClose,
  onMutated,
  onDirtyChange,
}: Props) {
  const { t, language, formatCurrency, formatNumber, formatDate } = useLanguage();
  const languageRef = useRef(language);
  languageRef.current = language;
  const access = useEffectiveAccess();
  const dirtyParts = useRef({
    attribution: false,
    adjustments: false,
    activity: false,
    returns: false,
  });
  const attributionDirty = useCallback(
    (dirty: boolean) => {
      dirtyParts.current.attribution = dirty;
      onDirtyChange?.(
        dirty ||
          dirtyParts.current.adjustments ||
          dirtyParts.current.activity ||
          dirtyParts.current.returns,
      );
    },
    [onDirtyChange],
  );
  const adjustmentsDirty = useCallback(
    (dirty: boolean) => {
      dirtyParts.current.adjustments = dirty;
      onDirtyChange?.(
        dirty ||
          dirtyParts.current.attribution ||
          dirtyParts.current.activity ||
          dirtyParts.current.returns,
      );
    },
    [onDirtyChange],
  );
  const activityDirty = useCallback(
    (dirty: boolean) => {
      dirtyParts.current.activity = dirty;
      onDirtyChange?.(
        dirty ||
          dirtyParts.current.attribution ||
          dirtyParts.current.adjustments ||
          dirtyParts.current.returns,
      );
    },
    [onDirtyChange],
  );
  const returnsDirty = useCallback(
    (dirty: boolean) => {
      dirtyParts.current.returns = dirty;
      onDirtyChange?.(
        dirty ||
          dirtyParts.current.attribution ||
          dirtyParts.current.adjustments ||
          dirtyParts.current.activity,
      );
    },
    [onDirtyChange],
  );
  const [detail, setDetail] = useState<OrderDetail | null>(null);
  const [error, setError] = useState<string | ErrorTranslation>("");
  const [errorAction, setErrorAction] = useState<OrderAction | null>(null);
  const [formFieldErrors, setFormFieldErrors] = useState<
    Partial<Record<OrderField, TranslationKey>>
  >({});
  const [lineFieldErrors, setLineFieldErrors] = useState<{
    quantity: Record<number, TranslationKey>;
    fulfilled: Record<number, TranslationKey>;
  }>({ quantity: {}, fulfilled: {} });
  const [errorRequestId, setErrorRequestId] = useState<string | null>(null);
  const [referenceCopied, setReferenceCopied] = useState(false);
  const [referenceCopyFailed, setReferenceCopyFailed] = useState(false);
  const requestReferenceRef = useRef<HTMLInputElement>(null);
  const [userActionErrorAttempt, setUserActionErrorAttempt] = useState(0);
  const [userActionError, setUserActionError] = useState(false);
  const errorSummaryRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    setReferenceCopied(false);
    setReferenceCopyFailed(false);
  }, [errorRequestId]);
  useEffect(() => {
    if (referenceCopyFailed) requestReferenceRef.current?.focus();
  }, [referenceCopyFailed]);
  const [loadingDetail, setLoadingDetail] = useState(true);
  const [busy, setBusy] = useState(false);
  const [refreshRequired, setRefreshRequired] = useState(false);
  const writeDisabled = busy || loadingDetail || refreshRequired;
  const detailRequestSequence = useRef(0);
  const lastMutationStatus = useRef<string | null>(null);

  useEffect(() => {
    if (userActionErrorAttempt > 0) errorSummaryRef.current?.focus();
  }, [userActionErrorAttempt]);

  // Line item modifications state
  const [editedQuantities, setEditedQuantities] = useState<Record<number, number>>({});
  const [modifyReasonCode, setModifyReasonCode] = useState<string>("out_of_stock");
  const [modifyCustomReason, setModifyCustomReason] = useState<string>("");

  // Rejection state
  const [rejectReasonCode, setRejectReasonCode] = useState<string>("out_of_stock");
  const [rejectCustomReason, setRejectCustomReason] = useState<string>("");
  const [rejectLegacyReason, setRejectLegacyReason] = useState<string>("");

  // Other order operations state
  const [nextStatus, setNextStatus] = useState("");
  const [cancelReason, setCancelReason] = useState("");
  const [fulfillment, setFulfillment] = useState<Record<number, number>>({});
  const [shipment, setShipment] = useState({ carrier: "", tracking_reference: "" });
  const [pendingAction, setPendingAction] = useState<{
    label: OrderAction;
    action: () => Promise<unknown>;
    lineIds?: readonly number[];
  } | null>(null);

  const loadDetail = useCallback(async (): Promise<boolean | null> => {
    const requestSequence = ++detailRequestSequence.current;
    setLoadingDetail(true);
    setUserActionError(false);
    setErrorAction(null);
    setErrorRequestId(null);
    setReferenceCopied(false);
    try {
      setError("");
      const data = await getAdminOrder(orderId);
      if (requestSequence !== detailRequestSequence.current) return null;
      // A mutation response is authoritative for this dialog. A follow-up
      // read can briefly observe the previous transaction while the response
      // dependency is committing; do not regress the visible state in that
      // window or strand the operator on the old set of controls.
      const mutationStatus = lastMutationStatus.current;
      if (mutationStatus === data.status) lastMutationStatus.current = null;
      setDetail(mutationStatus ? { ...data, status: mutationStatus } : data);
      setRefreshRequired(false);
      setLineFieldErrors({ quantity: {}, fulfilled: {} });
      setFormFieldErrors({});
      setEditedQuantities(Object.fromEntries(data.items.map((item) => [item.id, item.quantity])));
      setFulfillment(
        Object.fromEntries(
          data.items.map((item) => [
            item.id,
            item.fulfillment_explicit ? item.fulfilled : item.quantity,
          ]),
        ),
      );
      setShipment({
        carrier: data.carrier ?? "",
        tracking_reference: data.tracking_reference ?? "",
      });
      setNextStatus("");
      setModifyCustomReason("");
      setRejectCustomReason("");
      setRejectLegacyReason("");
      return true;
    } catch (err) {
      if (requestSequence !== detailRequestSequence.current) return null;
      const inaccessible = err instanceof RequestError && [401, 403, 404].includes(err.status);
      if (inaccessible) setDetail(null);
      const presentation = resolveErrorPresentation(err, {
        operation: "read",
        language: languageRef.current,
        fallback: inaccessible ? "adminOrderUnavailable" : "orderDetailLoadFailed",
      });
      setError(presentation.translation);
      setErrorRequestId(presentation.requestId);
      return false;
    } finally {
      if (requestSequence === detailRequestSequence.current) setLoadingDetail(false);
    }
  }, [orderId]);

  useEffect(() => {
    void loadDetail();
  }, [loadDetail]);

  function showActionFailure(label: OrderAction, err: unknown, lineIds: readonly number[]) {
    const request = err instanceof RequestError ? err : null;
    const status = request?.status ?? 0;
    const code = request?.code ?? "";
    const rejected = status >= 400 && status < 500 && status !== 408 && status !== 429;
    const denied =
      status === 401 || status === 403 || (rejected && code === "INSUFFICIENT_PERMISSION");
    const stale = rejected && ORDER_STATE_ERRORS.has(code);
    setErrorAction(label);
    setErrorRequestId(request?.requestId ?? null);
    setUserActionError(true);
    setUserActionErrorAttempt((attempt) => attempt + 1);
    setRefreshRequired(!rejected || stale || denied || status === 404);
    if (status === 422 && request?.fieldErrors.length) {
      const quantity: Record<number, TranslationKey> = {};
      const fulfilled: Record<number, TranslationKey> = {};
      const fields: Partial<Record<OrderField, TranslationKey>> = {};
      for (const fieldError of request.fieldErrors) {
        const match = /^items\.(\d+)\.(quantity|fulfilled_quantity|item_id)$/.exec(
          fieldError.field,
        );
        const lineId = match ? lineIds[Number(match[1])] : undefined;
        if (lineId !== undefined && match) {
          const errors = label === "saveFulfillment" ? fulfilled : quantity;
          errors[lineId] =
            match[2] === "item_id" ? "adminOrderLineChanged" : "orderLineQuantityRejected";
          if (match[2] === "item_id") setRefreshRequired(true);
        }
        const field = orderField(label, fieldError.field);
        if (field) fields[field] = ORDER_FIELD_MESSAGES[field];
      }
      setLineFieldErrors({ quantity, fulfilled });
      setFormFieldErrors(fields);
      setError({ key: "orderFieldRejectionSummary", values: {} });
      return;
    }
    const specific: TranslationKey | undefined = denied
      ? "adminOrderPermissionChanged"
      : status === 404
        ? "adminOrderUnavailable"
        : stale
          ? "adminOrderStateChanged"
          : rejected
            ? ORDER_DOMAIN_ERRORS.get(code)
            : undefined;
    const presentation = resolveErrorPresentation(err, {
      operation: "write",
      outcome: rejected ? "rejected" : "unknown",
      language,
      fallback: "orderActionRejected",
      unknownOutcomeFallback: "orderActionOutcomeUnknown",
    });
    setError(specific ? { key: specific, values: {} } : presentation.translation);
  }

  async function run(
    label: OrderAction,
    action: () => Promise<unknown>,
    lineIds: readonly number[] = [],
  ) {
    if (writeDisabled) return;
    if (!access.can("orders.manage")) {
      showActionFailure(label, new RequestError("", 403), lineIds);
      return;
    }
    setBusy(true);
    setError("");
    setErrorAction(null);
    setUserActionError(false);
    setErrorRequestId(null);
    setReferenceCopied(false);
    setLineFieldErrors({ quantity: {}, fulfilled: {} });
    setFormFieldErrors({});
    try {
      let result: unknown;
      try {
        result = await action();
      } catch (err) {
        showActionFailure(label, err, lineIds);
        return;
      }
      if (result && typeof result === "object" && "status" in result) {
        const mutationStatus = (result as { status?: unknown }).status;
        if (typeof mutationStatus === "string" && KNOWN_ORDER_STATUSES.has(mutationStatus)) {
          lastMutationStatus.current = mutationStatus;
          setDetail((current) => (current ? { ...current, status: mutationStatus } : current));
        }
      }
      let refreshed = await loadDetail();
      try {
        onMutated();
      } catch {
        refreshed = false;
      }
      if (refreshed === false) {
        setErrorAction(label);
        setError({ key: "orderActionCompletedRefreshFailed", values: {} });
        setRefreshRequired(true);
      }
    } finally {
      setBusy(false);
    }
  }

  function requestConfirmation(
    label: OrderAction,
    action: () => Promise<unknown>,
    lineIds?: readonly number[],
  ) {
    setPendingAction({ label, action, lineIds });
  }

  async function confirmPendingAction() {
    if (!pendingAction) return;
    const { label, action, lineIds } = pendingAction;
    setPendingAction(null);
    await run(label, action, lineIds);
  }

  // Calculate if items have been modified and new totals
  const isItemsModified = useMemo(() => {
    if (!detail) return false;
    return detail.items.some(
      (item) => (editedQuantities[item.id] ?? item.quantity) !== item.quantity,
    );
  }, [detail, editedQuantities]);

  const newTotals = useMemo(() => {
    if (!detail) return { total: 0, items: 0, removedCount: 0, reducedCount: 0 };
    let total = 0;
    let items = 0;
    let removedCount = 0;
    let reducedCount = 0;

    for (const item of detail.items) {
      const qty = editedQuantities[item.id] ?? item.quantity;
      if (qty === 0) removedCount++;
      else if (qty < item.quantity) reducedCount++;

      if (qty > 0) {
        items += qty;
        total += Number(item.unit_price) * qty;
      }
    }
    return { total, items, removedCount, reducedCount };
  }, [detail, editedQuantities]);

  const message = typeof error === "string" ? error : t(error.key, error.values);
  const errorText = errorAction ? `${t(errorAction)} — ${message}` : message;
  function fieldProps(field: OrderField) {
    return {
      "aria-invalid": formFieldErrors[field] ? true : undefined,
      "aria-describedby": formFieldErrors[field] ? `order-${field}-error` : undefined,
    };
  }
  function fieldMessage(field: OrderField) {
    const key = formFieldErrors[field];
    return (
      key && (
        <small id={`order-${field}-error`} className="block text-xs text-red-700">
          {t(key)}
        </small>
      )
    );
  }
  function clearFieldError(field: OrderField) {
    setFormFieldErrors((current) =>
      current[field] ? { ...current, [field]: undefined } : current,
    );
  }

  if (!detail) {
    return (
      <Dialog kicker={t("orderDetail")} title="…" closeLabel={t("close")} onClose={onClose}>
        <div
          className="py-8 text-center text-xs text-slate-500"
          role={error ? "alert" : "status"}
          aria-live="polite"
        >
          <p>{errorText || t("loadingOrders")}</p>
          {errorRequestId && <p>{t("readFailureReference", { requestId: errorRequestId })}</p>}
          {error && (
            <button
              type="button"
              className="min-h-11 px-3 font-bold underline"
              disabled={loadingDetail}
              onClick={() => void loadDetail()}
            >
              {t("retry")}
            </button>
          )}
        </div>
      </Dialog>
    );
  }

  const status = detail.status;
  const modifiable = access.can("orders.manage") && status === "submitted";
  const fulfillmentEditable =
    access.can("orders.manage") && (status === "approved" || status === "processing");
  const fulfillmentVisible =
    fulfillmentEditable || status === "dispatched" || status === "delivered";
  const options = access.can("orders.manage") ? (STATUS_OPTIONS[status] ?? []) : [];
  function handleSaveAlterations() {
    if (!detail || !isItemsModified) return;
    const payloadItems = detail.items.map((item) => ({
      item_id: item.id,
      quantity: editedQuantities[item.id] ?? item.quantity,
    }));
    const action = () =>
      alterOrder(orderId, {
        items: payloadItems,
        reason_code: modifyReasonCode,
        custom_reason: modifyCustomReason.trim() || undefined,
      });
    requestConfirmation(
      "applyModifications",
      action,
      payloadItems.map((item) => item.item_id),
    );
  }

  function handleRejectOrder() {
    const reasonText =
      rejectLegacyReason.trim() ||
      rejectCustomReason.trim() ||
      t(modificationReasonLabelKey(rejectReasonCode));
    const action = () =>
      rejectOrder(orderId, reasonText, {
        reason_code: rejectReasonCode,
        custom_reason: rejectCustomReason.trim() || undefined,
      });
    requestConfirmation("reject", action);
  }

  return (
    <>
      <Dialog
        kicker={t("orderDetail")}
        title={`#${detail.order_number} · ${localizeStatus(status, language)}`}
        closeLabel={t("close")}
        onClose={onClose}
      >
        <div className="space-y-5">
          {loadingDetail && (
            <div
              className="py-4 text-center text-xs text-slate-500 animate-pulse"
              role="status"
              aria-live="polite"
            >
              {t("loadingOrders")}
            </div>
          )}
          {error && (
            <div
              ref={errorSummaryRef}
              tabIndex={-1}
              aria-label={errorText}
              className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-700 [overflow-wrap:anywhere] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
              role={userActionError ? "region" : "status"}
              aria-live={userActionError ? undefined : "polite"}
            >
              <span>{errorText}</span>
              {refreshRequired && (
                <button
                  type="button"
                  className="min-h-11 px-2 font-bold underline"
                  disabled={busy || loadingDetail}
                  onClick={() => void loadDetail()}
                >
                  {t("refresh")}
                </button>
              )}
              {errorRequestId && (
                <div className="flex flex-wrap items-center gap-2">
                  <span>{errorRequestId}</span>
                  <button
                    type="button"
                    className="min-h-11 underline"
                    onClick={async () => {
                      setReferenceCopied(false);
                      setReferenceCopyFailed(false);
                      try {
                        await navigator.clipboard.writeText(errorRequestId);
                        setReferenceCopied(true);
                      } catch {
                        setReferenceCopyFailed(true);
                        requestReferenceRef.current?.focus();
                      }
                    }}
                  >
                    {t("copyRequestReference")}
                  </button>
                  {referenceCopied && <span role="status">{t("copiedToClipboard")}</span>}
                  {referenceCopyFailed && (
                    <>
                      <span role="status">{t("copyManually")}</span>
                      <input
                        ref={requestReferenceRef}
                        aria-label={t("errorReference")}
                        readOnly
                        value={errorRequestId}
                        onFocus={(event) => event.currentTarget.select()}
                        className="min-h-11 w-48 rounded-lg border px-2"
                      />
                    </>
                  )}
                </div>
              )}
            </div>
          )}

          <SalesAttributionPanel
            key={`attribution-${status}`}
            orderId={orderId}
            onDirtyChange={attributionDirty}
          />
          {status === "delivered" && (
            <SalesAdjustmentsPanel
              onDirtyChange={adjustmentsDirty}
              orderId={orderId}
              currency={detail.currency ?? "LKR"}
              items={detail.items.map((item) => ({ id: item.id, name: item.name }))}
            />
          )}

          {status === "delivered" && (
            <PhysicalReturnsPanel
              orderId={orderId}
              onDirtyChange={returnsDirty}
              productNames={Object.fromEntries(
                detail.items.map((item) => [String(item.product_id), item.name]),
              )}
            />
          )}

          {/* Order Metadata Snapshot */}
          <div className="p-4 rounded-xl border border-slate-200 bg-slate-50/50 space-y-1.5 text-xs text-slate-600">
            <div>
              <b className="text-ink">{t("business")}:</b> {detail.business ?? "—"} ·{" "}
              {detail.contact ?? "—"} {detail.phone ? `(${detail.phone})` : ""}
            </div>
            <div>
              <b className="text-ink">{t("date")}:</b> {formatDate(detail.created_at)} ·{" "}
              <b className="text-ink">{t("amount")}:</b> {formatCurrency(Number(detail.total))}
            </div>
            {detail.delivery_address && (
              <div>
                <b className="text-ink">{t("deliveryAddress")}:</b> {detail.delivery_address}
              </div>
            )}
            {detail.po_reference && (
              <div>
                <b className="text-ink">{t("poReference")}:</b> {detail.po_reference}
              </div>
            )}
            {detail.payment_terms && (
              <div>
                <b className="text-ink">{t("paymentTerms")}:</b> {detail.payment_terms}
              </div>
            )}
            {(detail.carrier || detail.tracking_reference) && (
              <div>
                <b className="text-ink">{t("shipment")}:</b>{" "}
                {[detail.carrier, detail.tracking_reference].filter(Boolean).join(" · ")}
              </div>
            )}
            {status === "rejected" && detail.rejection_reason && (
              <div>
                <b className="text-red-700">{t("rejectReason")}:</b> {detail.rejection_reason}
              </div>
            )}
            {status === "cancelled" && detail.cancel_reason && (
              <div>
                <b className="text-red-700">{t("status")}:</b> {detail.cancel_reason}
              </div>
            )}
          </div>

          {/* Order Items & Alteration Table */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-extrabold uppercase tracking-wider text-slate-500">
                {t("orderDetail")} ({formatNumber(detail.items.length)})
              </span>
              {modifiable && (
                <span className="text-[11px] text-slate-500 font-medium flex items-center gap-1">
                  <Edit3 size={12} className="text-brand" aria-hidden="true" />
                  <span>{t("modifyOrderDescription")}</span>
                </span>
              )}
            </div>

            <div className="overflow-x-auto rounded-xl border border-slate-200">
              <table className="w-full text-left text-xs border-collapse">
                <caption className="sr-only">{t("orderDetail")}</caption>
                <thead>
                  <tr className="bg-slate-50 text-slate-500 font-bold uppercase tracking-wider border-b border-slate-200">
                    <th scope="col" className="p-3">
                      {t("productName")}
                    </th>
                    <th scope="col" className="p-3">
                      {t("quantity")}
                    </th>
                    <th scope="col" className="p-3">
                      {t("price")}
                    </th>
                    <th scope="col" className="p-3">
                      {t("amount")}
                    </th>
                    {fulfillmentVisible && (
                      <th scope="col" className="p-3">
                        {t("fulfilled")}
                      </th>
                    )}
                    {modifiable && (
                      <th scope="col" className="p-3 text-right">
                        {t("actions")}
                      </th>
                    )}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {detail.items.map((item) => {
                    const currentQty = editedQuantities[item.id] ?? item.quantity;
                    const isRemoved = currentQty === 0;
                    const isReduced = currentQty < item.quantity && currentQty > 0;
                    const effectiveTotal = isRemoved ? 0 : Number(item.unit_price) * currentQty;

                    return (
                      <tr
                        key={item.id}
                        className={`transition-colors ${
                          isRemoved
                            ? "bg-red-50/40 text-slate-400"
                            : isReduced
                              ? "bg-amber-50/40"
                              : "hover:bg-slate-50/50"
                        }`}
                      >
                        <td className="p-3" data-label={t("productName")}>
                          <div className="flex flex-col gap-0.5">
                            <span
                              className={`font-bold ${isRemoved ? "line-through text-slate-400" : "text-ink"}`}
                            >
                              {item.name ?? item.sku}
                            </span>
                            {item.pack && (
                              <small className="text-slate-400 font-normal">· {item.pack}</small>
                            )}
                            {isRemoved && (
                              <span className="inline-flex items-center gap-1 text-[10px] font-bold text-red-600">
                                <AlertCircle size={10} aria-hidden="true" />
                                {t("itemRemoved")}
                              </span>
                            )}
                            {isReduced && (
                              <span className="text-[10px] font-bold text-amber-700">
                                {t("reducedFrom", {
                                  from: String(item.quantity),
                                  to: String(currentQty),
                                })}
                              </span>
                            )}
                          </div>
                        </td>

                        <td className="p-3 tabular-nums" data-label={t("quantity")}>
                          {modifiable ? (
                            <div className="flex flex-col items-start gap-1">
                              <div className="flex items-center gap-1">
                                <input
                                  type="number"
                                  min={0}
                                  max={item.quantity}
                                  value={currentQty}
                                  disabled={busy}
                                  aria-invalid={Boolean(lineFieldErrors.quantity[item.id])}
                                  aria-describedby={
                                    lineFieldErrors.quantity[item.id]
                                      ? `order-quantity-error-${item.id}`
                                      : undefined
                                  }
                                  onChange={(e) => {
                                    const val = Math.max(
                                      0,
                                      Math.min(item.quantity, +e.target.value || 0),
                                    );
                                    setEditedQuantities((prev) => ({ ...prev, [item.id]: val }));
                                    setLineFieldErrors((prev) => {
                                      const next = { ...prev.quantity };
                                      delete next[item.id];
                                      return { ...prev, quantity: next };
                                    });
                                  }}
                                  name={`quantity-${item.id}`}
                                  aria-label={`${t("quantity")} ${item.name ?? item.sku}`}
                                  className={`w-16 h-11 rounded-lg border px-2 text-xs text-center font-bold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand transition ${
                                    isRemoved
                                      ? "border-red-300 bg-red-50 text-red-700"
                                      : isReduced
                                        ? "border-amber-300 bg-amber-50 text-amber-800"
                                        : "border-slate-300 bg-white text-ink focus-visible:border-brand"
                                  }`}
                                />
                                <span className="text-[10px] text-slate-400">
                                  / {item.quantity}
                                </span>
                              </div>
                              {lineFieldErrors.quantity[item.id] && (
                                <small
                                  id={`order-quantity-error-${item.id}`}
                                  className="text-xs text-red-700"
                                >
                                  {t(lineFieldErrors.quantity[item.id])}
                                </small>
                              )}
                            </div>
                          ) : (
                            <span className="font-bold">{formatNumber(item.quantity)}</span>
                          )}
                        </td>

                        <td className="p-3 tabular-nums" data-label={t("price")}>
                          {formatCurrency(Number(item.unit_price))}
                          {sellingUnitLabel(
                            item.price_unit,
                            item.pieces_per_unit,
                            item.custom_unit_label,
                            t,
                            formatNumber,
                          )
                            ? ` / ${sellingUnitLabel(item.price_unit, item.pieces_per_unit, item.custom_unit_label, t, formatNumber)}`
                            : ` · ${t("historicalUnitUnknown")}`}
                        </td>

                        <td className="p-3 font-semibold tabular-nums" data-label={t("amount")}>
                          <span className={isRemoved ? "line-through text-slate-400" : "text-ink"}>
                            {formatCurrency(effectiveTotal)}
                          </span>
                        </td>

                        {fulfillmentVisible && (
                          <td className="p-3" data-label={t("fulfilled")}>
                            {fulfillmentEditable ? (
                              <div className="flex flex-col items-start gap-1">
                                <input
                                  type="number"
                                  min={0}
                                  max={currentQty}
                                  value={fulfillment[item.id] ?? currentQty}
                                  disabled={!fulfillmentEditable || busy}
                                  aria-invalid={Boolean(lineFieldErrors.fulfilled[item.id])}
                                  aria-describedby={
                                    lineFieldErrors.fulfilled[item.id]
                                      ? `order-fulfilled-error-${item.id}`
                                      : undefined
                                  }
                                  name={`fulfilled-${item.id}`}
                                  aria-label={`${t("fulfilled")} ${item.name ?? item.sku}`}
                                  onChange={(e) => {
                                    setFulfillment((current) => ({
                                      ...current,
                                      [item.id]: Math.max(
                                        0,
                                        Math.min(currentQty, +e.target.value || 0),
                                      ),
                                    }));
                                    setLineFieldErrors((prev) => {
                                      const next = { ...prev.fulfilled };
                                      delete next[item.id];
                                      return { ...prev, fulfilled: next };
                                    });
                                  }}
                                  className="w-16 h-11 rounded-lg border border-slate-300 bg-white px-2 text-xs text-center font-bold disabled:bg-slate-100 focus-visible:border-brand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                                />
                                {lineFieldErrors.fulfilled[item.id] && (
                                  <small
                                    id={`order-fulfilled-error-${item.id}`}
                                    className="text-xs text-red-700"
                                  >
                                    {t(lineFieldErrors.fulfilled[item.id])}
                                  </small>
                                )}
                              </div>
                            ) : (
                              <span className="font-bold tabular-nums">
                                {formatNumber(
                                  item.fulfillment_explicit ? item.fulfilled : item.quantity,
                                )}
                              </span>
                            )}
                          </td>
                        )}

                        {modifiable && (
                          <td className="p-3 text-right">
                            {isRemoved || isReduced ? (
                              <button
                                type="button"
                                title={t("restoreItem")}
                                aria-label={`${t("restoreItem")} ${item.name ?? item.sku}`}
                                onClick={() =>
                                  setEditedQuantities((prev) => ({
                                    ...prev,
                                    [item.id]: item.quantity,
                                  }))
                                }
                                className="inline-flex size-11 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-100 hover:text-ink cursor-pointer transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                              >
                                <RotateCcw size={13} aria-hidden="true" />
                              </button>
                            ) : (
                              <button
                                type="button"
                                title={t("removeItem")}
                                aria-label={`${t("removeItem")} ${item.name ?? item.sku}`}
                                onClick={() =>
                                  setEditedQuantities((prev) => ({ ...prev, [item.id]: 0 }))
                                }
                                className="inline-flex size-11 items-center justify-center rounded-lg border border-red-200 bg-red-50 text-red-600 hover:bg-red-100 hover:text-red-700 cursor-pointer transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-600"
                              >
                                <Trash2 size={13} aria-hidden="true" />
                              </button>
                            )}
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* Modifications Review & Justification Section */}
          {modifiable && isItemsModified && (
            <div className="p-4 rounded-xl border border-amber-300 bg-amber-50/70 space-y-4 shadow-2xs">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-amber-200 pb-3">
                <div className="space-y-0.5">
                  <span className="text-xs font-black uppercase tracking-wider text-amber-900 flex items-center gap-1.5">
                    <Edit3 size={14} className="text-amber-700" aria-hidden="true" />
                    {t("modifyOrder")}
                  </span>
                  <p className="text-[11px] text-amber-800" role="status" aria-live="polite">
                    {newTotals.removedCount > 0 &&
                      t("itemsRemovedNotice", { count: newTotals.removedCount }) + " "}
                    {newTotals.reducedCount > 0 &&
                      t("itemsReducedNotice", { count: newTotals.reducedCount })}
                  </p>
                </div>
                <div className="text-right">
                  <span className="text-[10px] uppercase font-bold text-amber-700 block">
                    {t("newOrderTotal")}
                  </span>
                  <b className="text-sm font-extrabold text-ink tabular-nums">
                    {formatCurrency(newTotals.total)}
                  </b>{" "}
                  <span className="text-xs text-slate-400 line-through tabular-nums">
                    {formatCurrency(Number(detail.total))}
                  </span>
                </div>
              </div>

              {/* Reason selection & custom note */}
              <div className="space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <label className="block text-xs font-bold text-amber-950 space-y-1">
                    <span>{t("selectReason")} *</span>
                    <select
                      name="modification-reason"
                      aria-label={t("selectReason")}
                      value={modifyReasonCode}
                      onChange={(e) => {
                        setModifyReasonCode(e.target.value);
                        clearFieldError("modifyReasonCode");
                      }}
                      {...fieldProps("modifyReasonCode")}
                      className="w-full h-11 rounded-xl border border-amber-300 bg-white px-3 text-xs font-semibold text-ink focus-visible:border-brand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                    >
                      {MODIFICATION_REASONS.map((reason) => (
                        <option key={reason.code} value={reason.code}>
                          {t(reason.labelKey)}
                        </option>
                      ))}
                    </select>
                    {fieldMessage("modifyReasonCode")}
                  </label>

                  <label className="block text-xs font-bold text-amber-950 space-y-1">
                    <span>
                      {t("notes")} {modifyReasonCode === "other" && "*"}
                    </span>
                    <input
                      type="text"
                      name="modification-notes"
                      aria-label={t("notes")}
                      maxLength={500}
                      value={modifyCustomReason}
                      onChange={(e) => {
                        setModifyCustomReason(e.target.value);
                        clearFieldError("modifyReason");
                      }}
                      {...fieldProps("modifyReason")}
                      placeholder={t("customReasonPlaceholder")}
                      className="w-full h-11 rounded-xl border border-amber-300 bg-white px-3 text-xs text-ink focus-visible:border-brand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                    />
                    {fieldMessage("modifyReason")}
                  </label>
                </div>

                <div className="flex items-center justify-end gap-2.5">
                  <button
                    type="button"
                    className="min-h-11 px-4 rounded-xl border border-amber-400 bg-white hover:bg-amber-100/50 text-amber-900 font-bold text-xs cursor-pointer transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500"
                    onClick={() => {
                      setEditedQuantities(
                        Object.fromEntries(detail.items.map((i) => [i.id, i.quantity])),
                      );
                      setModifyCustomReason("");
                    }}
                  >
                    {t("resetModifications")}
                  </button>
                  <button
                    type="button"
                    className="min-h-11 px-4 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-bold text-xs flex items-center gap-1.5 cursor-pointer disabled:opacity-50 transition shadow-2xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-600"
                    disabled={
                      writeDisabled ||
                      (modifyReasonCode === "other" && modifyCustomReason.trim().length < 3)
                    }
                    onClick={handleSaveAlterations}
                  >
                    <Check size={14} aria-hidden="true" /> {t("applyModifications")}
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Fulfillment Tracking Section */}
          {fulfillmentEditable && (
            <div className="p-4 rounded-xl border border-slate-200 bg-slate-50/50 space-y-3">
              <span className="block text-xs font-extrabold tracking-[0.14em] uppercase text-brand-dark">
                {t("fulfillmentStatus")}
              </span>
              <p className="text-sm text-slate-600">{t("fulfillmentQuantityHelp")}</p>
              <button
                type="button"
                className="min-h-11 px-4 rounded-xl bg-brand hover:bg-brand-dark text-white font-bold text-xs flex items-center gap-1.5 cursor-pointer disabled:opacity-50 transition-colors shadow-2xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                disabled={writeDisabled}
                onClick={() => {
                  const items = Object.entries(fulfillment).map(([id, qty]) => ({
                    item_id: Number(id),
                    fulfilled_quantity: qty,
                  }));
                  void run(
                    "saveFulfillment",
                    () => updateFulfillment(orderId, items),
                    items.map((item) => item.item_id),
                  );
                }}
              >
                <Check size={14} aria-hidden="true" /> {t("saveFulfillment")}
              </button>
            </div>
          )}

          {/* Review & Approval / Rejection Section for Submitted Orders */}
          {status === "submitted" && (
            <div className="p-4 rounded-xl border border-slate-200 bg-slate-50/50 space-y-4">
              <div className="flex items-center justify-between gap-3 border-b border-slate-200 pb-3">
                <span className="text-xs font-bold text-ink">{t("awaitingReview")}</span>
                <button
                  type="button"
                  className="min-h-11 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs flex items-center gap-1.5 cursor-pointer disabled:opacity-50 transition-colors shadow-2xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600"
                  disabled={writeDisabled || isItemsModified}
                  onClick={() => void run("approve", () => approveOrder(orderId))}
                >
                  <Check size={14} aria-hidden="true" /> {t("approve")}
                </button>
              </div>

              {/* Structured Rejection Controls */}
              <div className="space-y-3">
                <span className="block text-xs font-extrabold uppercase tracking-wider text-red-800">
                  {t("reject")}
                </span>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <label className="block text-xs font-bold text-slate-700 space-y-1">
                    <span>{t("selectReason")} *</span>
                    <select
                      name="reject-reason-code"
                      aria-label={t("selectReason")}
                      value={rejectReasonCode}
                      onChange={(e) => {
                        setRejectReasonCode(e.target.value);
                        clearFieldError("rejectReasonCode");
                      }}
                      {...fieldProps("rejectReasonCode")}
                      className="w-full h-11 rounded-xl border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 focus-visible:border-brand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                    >
                      {MODIFICATION_REASONS.map((reason) => (
                        <option key={reason.code} value={reason.code}>
                          {t(reason.labelKey)}
                        </option>
                      ))}
                    </select>
                    {fieldMessage("rejectReasonCode")}
                  </label>

                  <label className="block text-xs font-bold text-slate-700 space-y-1">
                    <span>
                      {t("notes")} {rejectReasonCode === "other" && "*"}
                    </span>
                    <input
                      type="text"
                      name="reject-reason"
                      aria-label={t("notes")}
                      maxLength={500}
                      value={rejectCustomReason || rejectLegacyReason}
                      onChange={(e) => {
                        setRejectCustomReason(e.target.value);
                        setRejectLegacyReason(e.target.value);
                        clearFieldError("rejectReason");
                      }}
                      {...fieldProps("rejectReason")}
                      placeholder={t("customReasonPlaceholder")}
                      className="w-full h-11 rounded-xl border border-slate-300 bg-white px-3 text-xs text-ink focus-visible:border-brand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                    />
                    {fieldMessage("rejectReason")}
                  </label>
                </div>

                <div className="flex justify-end">
                  <button
                    type="button"
                    className="min-h-11 px-4 rounded-xl bg-red-600 hover:bg-red-700 text-white font-bold text-xs flex items-center gap-1.5 cursor-pointer disabled:opacity-50 transition-colors shadow-2xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-600"
                    disabled={
                      writeDisabled ||
                      (rejectReasonCode === "other" &&
                        (rejectCustomReason || rejectLegacyReason).trim().length < 3)
                    }
                    onClick={handleRejectOrder}
                  >
                    <X size={14} aria-hidden="true" /> {t("reject")}
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Forward status transitions */}
          {options.length > 0 && (
            <div className="p-4 rounded-xl border border-slate-200 bg-slate-50/50 space-y-3">
              <span className="block text-xs font-extrabold tracking-[0.14em] uppercase text-brand-dark">
                {t("updateStatus")}
              </span>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <select
                  name="next-status"
                  value={nextStatus}
                  onChange={(e) => {
                    setNextStatus(e.target.value);
                    clearFieldError("status");
                  }}
                  aria-label={t("updateStatus")}
                  disabled={writeDisabled}
                  {...fieldProps("status")}
                  className="h-11 rounded-xl border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:border-brand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                >
                  <option value="">{t("status")}…</option>
                  {options.map((option) => (
                    <option key={option} value={option}>
                      {localizeStatus(option, language)}
                    </option>
                  ))}
                </select>
                {nextStatus === "cancelled" && (
                  <div className="flex flex-col gap-1">
                    <label
                      htmlFor="admin-cancel-reason"
                      className="text-xs font-semibold text-slate-700"
                    >
                      {t("rejectReason")}{" "}
                      <span className="text-red-600" aria-hidden="true">
                        *
                      </span>
                    </label>
                    <input
                      id="admin-cancel-reason"
                      name="cancel-reason"
                      placeholder={t("rejectReason")}
                      maxLength={500}
                      value={cancelReason}
                      onChange={(e) => {
                        setCancelReason(e.target.value);
                        clearFieldError("cancelReason");
                      }}
                      {...fieldProps("cancelReason")}
                      required
                      aria-required="true"
                      className="h-11 rounded-xl border border-slate-300 bg-white px-3 text-xs text-ink focus-visible:border-brand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                    />
                    {fieldMessage("cancelReason")}
                  </div>
                )}
              </div>
              {fieldMessage("status")}
              <div className="flex justify-end">
                <button
                  type="button"
                  className="min-h-11 px-4 rounded-xl bg-brand hover:bg-brand-dark text-white font-bold text-xs cursor-pointer disabled:opacity-50 transition-colors shadow-2xs"
                  disabled={
                    writeDisabled ||
                    !nextStatus ||
                    (nextStatus === "cancelled" && !cancelReason.trim())
                  }
                  onClick={() => {
                    const action = () =>
                      updateOrderStatus(
                        orderId,
                        nextStatus as "processing" | "dispatched" | "delivered" | "cancelled",
                        nextStatus === "cancelled" ? cancelReason.trim() : undefined,
                      );
                    if (nextStatus === "cancelled") requestConfirmation("cancel", action);
                    else void run("updateStatus", action);
                  }}
                >
                  {t("updateStatus")}
                </button>
              </div>
            </div>
          )}

          {/* Shipment Recording */}
          {(status === "dispatched" || status === "delivered") && (
            <form
              className="p-4 rounded-xl border border-slate-200 bg-slate-50/50 space-y-3"
              onSubmit={(e) => {
                e.preventDefault();
                void run("recordShipment", () =>
                  recordShipment(orderId, {
                    carrier: shipment.carrier || undefined,
                    tracking_reference: shipment.tracking_reference || undefined,
                  }),
                );
              }}
            >
              <span className="block text-xs font-extrabold tracking-[0.14em] uppercase text-brand-dark">
                {t("shipment")}
              </span>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="block text-xs font-bold text-slate-700 space-y-1">
                  <span>{t("carrier")}</span>
                  <input
                    name="carrier"
                    aria-label={t("carrier")}
                    maxLength={80}
                    value={shipment.carrier}
                    onChange={(e) => {
                      setShipment((s) => ({ ...s, carrier: e.target.value }));
                      clearFieldError("carrier");
                    }}
                    {...fieldProps("carrier")}
                    className="w-full h-11 rounded-xl border border-slate-300 bg-white px-3 text-xs text-ink focus-visible:border-brand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                  />
                  {fieldMessage("carrier")}
                </label>
                <label className="block text-xs font-bold text-slate-700 space-y-1">
                  <span>{t("trackingRef")}</span>
                  <input
                    name="tracking-reference"
                    aria-label={t("trackingRef")}
                    maxLength={120}
                    value={shipment.tracking_reference}
                    onChange={(e) => {
                      setShipment((s) => ({ ...s, tracking_reference: e.target.value }));
                      clearFieldError("tracking");
                    }}
                    {...fieldProps("tracking")}
                    className="w-full h-11 rounded-xl border border-slate-300 bg-white px-3 text-xs text-ink focus-visible:border-brand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                  />
                  {fieldMessage("tracking")}
                </label>
              </div>
              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={writeDisabled}
                  className="min-h-11 px-4 rounded-xl bg-brand hover:bg-brand-dark text-white font-bold text-xs cursor-pointer disabled:opacity-50 transition-colors shadow-2xs"
                >
                  {t("recordShipment")}
                </button>
              </div>
            </form>
          )}

          <OrderActivityPanel
            orderId={orderId}
            onDirtyChange={activityDirty}
            fallback={
              detail.history.length > 0 ? (
                <div>
                  <span className="block text-xs font-extrabold tracking-[0.14em] uppercase text-brand-dark mb-2">
                    {t("statusHistory")}
                  </span>
                  <div className="space-y-2 p-3 rounded-xl border border-slate-200 bg-slate-50 text-xs text-slate-600">
                    {detail.history.map((entry, index) => (
                      <div key={index} className="flex items-start gap-1.5 flex-wrap">
                        <b className="text-ink">{localizeStatus(entry.to_status, language)}</b>
                        {entry.from_status && entry.from_status !== entry.to_status ? (
                          <span className="text-slate-400">
                            ({localizeStatus(entry.from_status, language)} →)
                          </span>
                        ) : null}
                        <span className="text-slate-400">·</span>
                        <span className="text-slate-500 tabular-nums">
                          {formatDate(entry.created_at)}
                        </span>
                        {entry.actor_role && (
                          <span className="px-1.5 py-0.5 rounded-md bg-slate-200/80 text-[10px] font-bold text-slate-700 uppercase">
                            {entry.actor_role === "super_admin"
                              ? t("systemAdministrator")
                              : entry.actor_role === "admin"
                                ? t("administrator")
                                : entry.actor_role === "buyer"
                                  ? t("buyer")
                                  : entry.actor_role}
                          </span>
                        )}
                        {entry.reason && (
                          <p className="w-full text-slate-600 mt-0.5">{entry.reason}</p>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              ) : null
            }
          />

          <div className="flex justify-end pt-2 border-t border-slate-100">
            <button
              type="button"
              onClick={onClose}
              className="min-h-11 px-4 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-bold text-xs cursor-pointer transition-colors"
            >
              {t("close")}
            </button>
          </div>
        </div>
      </Dialog>

      {/* Confirmation Modal */}
      {pendingAction && (
        <Dialog
          kicker={t("confirmAction")}
          title={t(pendingAction.label)}
          closeLabel={t("close")}
          onClose={() => setPendingAction(null)}
        >
          <div className="p-4 rounded-xl border border-amber-200 bg-amber-50 text-xs text-amber-800 font-semibold mb-4">
            {t("orderActionWarning")}
          </div>
          <div className="flex justify-end gap-2.5">
            <button
              type="button"
              onClick={() => setPendingAction(null)}
              className="min-h-11 px-4 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-bold text-xs cursor-pointer"
            >
              {t("cancel")}
            </button>
            <button
              type="button"
              className="min-h-11 px-4 rounded-xl bg-red-600 hover:bg-red-700 text-white font-bold text-xs cursor-pointer shadow-2xs"
              onClick={() => void confirmPendingAction()}
            >
              {t("confirm")}
            </button>
          </div>
        </Dialog>
      )}
    </>
  );
}
