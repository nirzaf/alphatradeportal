import { useQuery } from "@tanstack/react-query";
import { useEffect, useId, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Link } from "react-router-dom";
import {
  localizeStatus,
  Pagination,
  queryKeys,
  sellingUnitLabel,
  ResponsiveTable,
  useLanguage,
  useUpdateBlocker,
  type TranslationKey,
} from "@alphatrade/shared";
import { getCatalogProduct, RequestError } from "@alphatrade/shared/api";
import { createClaim, getReorderPreview, uploadClaimAttachment } from "@/api/buyerFeatures";
import { getMyOrders } from "@/api/orders";
import { useCart } from "@/contexts/CartContext";
import InvoiceActions from "@/components/common/InvoiceActions";
import { normalizeManualPurchaseQuantity } from "@/components/catalog/productRules";

type ClaimField = "item" | "quantity" | "reason" | "notes" | "evidence";

export default function BuyerOrders({
  deliveredOnly = false,
  onOpenCart,
}: {
  deliveredOnly?: boolean;
  onOpenCart?: () => void;
}) {
  const { t, language, formatDate, formatCurrency, formatNumber } = useLanguage();
  const [params, setParams] = useSearchParams();
  const rawPage = Number(params.get("buyerOrderPage") ?? 1);
  const page = Number.isSafeInteger(rawPage) && rawPage > 0 ? rawPage : 1;
  const search = params.get("buyerOrderSearch") ?? "";
  const query = useQuery({
    queryKey: [...queryKeys.buyerOrders({ page, search: search.trim() }), deliveredOnly],
    queryFn: ({ signal }) =>
      getMyOrders({ page, search, signal, ...(deliveredOnly ? { deliveredOnly: true } : {}) }),
    retry: 0,
  });
  const { addProduct, replaceItems, cartCount, getProductQty, checkoutLocked } = useCart();
  const [reorderMode, setReorderMode] = useState<"merge" | "replace">("merge");
  const [reorderSaving, setReorderSaving] = useState(false);
  const [reorderResult, setReorderResult] = useState<{
    added: number;
    skipped: number;
    adjusted: number;
    finalQuantities: Array<{ name: string; quantity: number }>;
  } | null>(null);
  const [reorderPreviewVersion, setReorderPreviewVersion] = useState(0);
  const [reorderAppliedPreviewVersion, setReorderAppliedPreviewVersion] = useState<number | null>(
    null,
  );
  const [reorderOrder, setReorderOrder] = useState<string | null>(null);
  const [claimOrder, setClaimOrder] = useState<string | null>(null);
  const [claimItemId, setClaimItemId] = useState<number | null>(null);
  const [claimReason, setClaimReason] = useState("damaged");
  const [claimQuantity, setClaimQuantity] = useState("1");
  const [claimNotes, setClaimNotes] = useState("");
  const [claimFiles, setClaimFiles] = useState<File[]>([]);
  const [claimSaving, setClaimSaving] = useState(false);
  const [claimMessage, setClaimMessage] = useState("");
  const claimFeedbackId = useId();
  const [claimErrors, setClaimErrors] = useState<Partial<Record<ClaimField, TranslationKey>>>({});
  const [claimUncertain, setClaimUncertain] = useState(false);
  const claimLocked = claimSaving || claimUncertain;
  const [evidenceWarnings, setEvidenceWarnings] = useState<
    Array<{ name: string; key: TranslationKey }>
  >([]);
  const claimRequest = useRef<{
    fingerprint: string;
    key: string;
    body: Parameters<typeof createClaim>[1];
  } | null>(null);
  useUpdateBlocker(
    reorderOrder !== null && reorderMode === "replace",
    "volatile_work",
    "buyer_reorder",
  );
  useUpdateBlocker(
    Boolean(
      claimOrder &&
      (claimLocked ||
        claimItemId !== null ||
        claimReason !== "damaged" ||
        claimQuantity !== "1" ||
        claimNotes.trim() ||
        claimFiles.length),
    ),
    "volatile_work",
    "buyer_claim",
  );
  const reorderQuery = useQuery({
    queryKey: queryKeys.buyerReorder(reorderOrder ?? ""),
    enabled: Boolean(reorderOrder),
    retry: 0,
    queryFn: ({ signal }) => getReorderPreview(reorderOrder ?? "", signal),
  });
  function update(page: number, search: string, replace = false) {
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        if (page === 1) next.delete("buyerOrderPage");
        else next.set("buyerOrderPage", String(page));
        if (search) next.set("buyerOrderSearch", search);
        else next.delete("buyerOrderSearch");
        return next;
      },
      { replace },
    );
  }
  const count = query.data?.totalCount ?? 0;
  function orderDestination(orderNumber: string) {
    const next = new URLSearchParams(params);
    next.set("view", "buyer");
    next.set("buyerSection", "orders");
    next.set("buyerOrder", orderNumber);
    return `?${next.toString()}`;
  }
  const claimItems = (reorderQuery.data?.items ?? []).filter((item) => item.requested_quantity > 0);
  const availableReorderItems = claimItems.filter(
    (item) => item.state !== "unavailable" && item.suggested_quantity,
  );
  const selectedClaimItem =
    claimItems.find((item) => item.order_item_id === claimItemId) ?? claimItems[0];

  function openReorder(orderNumber: string) {
    if (claimLocked) return;
    setEvidenceWarnings([]);
    setReorderMode("merge");
    setReorderOrder(orderNumber);
    setClaimOrder(null);
    setClaimMessage("");
    setReorderResult(null);
    setReorderPreviewVersion(0);
    setReorderAppliedPreviewVersion(null);
  }

  function openClaim(orderNumber: string) {
    if (claimLocked) return;
    setClaimErrors({});
    setEvidenceWarnings([]);
    claimRequest.current = null;
    setClaimOrder(orderNumber);
    setReorderOrder(orderNumber);
    setClaimItemId(null);
    setClaimQuantity("1");
    setClaimReason("damaged");
    setClaimNotes("");
    setClaimMessage("");
    setClaimFiles([]);
  }

  async function addAvailableItems() {
    if (!reorderQuery.data || reorderSaving || checkoutLocked) return;
    setReorderSaving(true);
    setClaimMessage("");
    const available = reorderQuery.data.items.filter(
      (item) => item.state !== "unavailable" && item.suggested_quantity,
    );
    const loaded = await Promise.all(
      available.map(async (item) => ({
        item,
        product: await getCatalogProduct(item.product_id).catch(() => null),
      })),
    );
    setReorderSaving(false);
    if (loaded.some(({ product }) => !product)) {
      setClaimMessage(t("reorderUnavailable"));
      return;
    }
    const finalByProduct = new Map<
      number,
      { product: NonNullable<(typeof loaded)[number]["product"]>; quantity: number }
    >();
    let added = 0;
    let adjusted = 0;
    for (const { item, product } of loaded) {
      if (!product || !item.suggested_quantity) continue;
      const existingQuantity = reorderMode === "replace" ? 0 : getProductQty(product.id);
      const intendedQuantity = existingQuantity + item.suggested_quantity;
      const normalizedQuantity = normalizeManualPurchaseQuantity(product, intendedQuantity);
      if (reorderMode === "merge" && existingQuantity === 0) added += 1;
      if (item.state === "adjusted" || normalizedQuantity !== intendedQuantity) adjusted += 1;
      finalByProduct.set(product.id, { product, quantity: normalizedQuantity });
    }
    if (reorderMode === "replace") {
      replaceItems(
        [...finalByProduct.values()].map(({ product, quantity }) => ({ product, quantity })),
      );
      added = finalByProduct.size;
    } else {
      for (const { item, product } of loaded) {
        if (product && item.suggested_quantity) addProduct(product, item.suggested_quantity);
      }
    }
    setReorderResult({
      added,
      skipped: reorderQuery.data.items.length - available.length,
      adjusted,
      finalQuantities: [...finalByProduct.values()].map(({ product, quantity }) => ({
        name: product.name,
        quantity,
      })),
    });
    setReorderAppliedPreviewVersion(reorderPreviewVersion);
    setReorderSaving(false);
  }

  async function refreshReorderPreview() {
    const refreshed = await reorderQuery.refetch();
    if (!refreshed.isSuccess) return;
    setReorderPreviewVersion((version) => version + 1);
    setReorderAppliedPreviewVersion(null);
    setReorderResult(null);
  }

  function claimFieldProps(field: ClaimField) {
    return {
      "aria-invalid": claimErrors[field] ? true : undefined,
      "aria-describedby": claimErrors[field] ? `${claimFeedbackId}-${field}` : undefined,
      onChangeCapture: () => setClaimErrors((errors) => ({ ...errors, [field]: undefined })),
    };
  }

  function claimFieldError(field: ClaimField) {
    const key = claimErrors[field];
    return key ? (
      <span id={`${claimFeedbackId}-${field}`} className="block text-xs text-red-700">
        {t(key)}
      </span>
    ) : null;
  }

  async function submitClaim(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!claimOrder || claimSaving || (!selectedClaimItem && !claimUncertain)) return;
    const quantity = Number(claimQuantity);
    const errors: Partial<Record<ClaimField, TranslationKey>> = {};
    if (
      !claimUncertain &&
      (!Number.isSafeInteger(quantity) ||
        quantity < 1 ||
        quantity > Math.min(100000, selectedClaimItem!.requested_quantity))
    )
      errors.quantity = "claimQuantityInvalid";
    if (Array.from(claimNotes.trim()).length > 2000) errors.notes = "claimNotesTooLong";
    if (claimFiles.length > 4) errors.evidence = "claimEvidenceLimit";
    setClaimErrors(errors);
    if (Object.keys(errors).length) {
      setClaimMessage(t("claimCorrectFields"));
      return;
    }
    setClaimSaving(true);
    setClaimMessage("");
    const body = {
      reason: claimReason,
      notes: claimNotes.trim() || undefined,
      items: [{ order_item_id: selectedClaimItem?.order_item_id ?? 0, quantity }],
    };
    const fingerprint = JSON.stringify([claimOrder, body]);
    if (!claimUncertain && claimRequest.current?.fingerprint !== fingerprint) {
      claimRequest.current = { fingerprint, key: `buyer-claim-${crypto.randomUUID()}`, body };
    }
    const submission = claimRequest.current;
    try {
      if (!submission) return;
      const claim = await createClaim(claimOrder, submission.body, submission.key);
      const warnings: Array<{ name: string; key: TranslationKey }> = [];
      for (const file of claimFiles) {
        try {
          await uploadClaimAttachment(claim.id, file);
        } catch (cause) {
          const code = cause instanceof RequestError ? cause.code : null;
          warnings.push({
            name: file.name,
            key:
              code === "IMAGE_TOO_LARGE"
                ? "claimEvidenceTooLarge"
                : code === "IMAGE_INVALID"
                  ? "claimEvidenceInvalid"
                  : code === "CLAIM_ATTACHMENT_LIMIT"
                    ? "claimEvidenceLimit"
                    : code === "CLAIM_ATTACHMENT_STORAGE_UNAVAILABLE"
                      ? "claimAttachmentFailed"
                      : "claimEvidenceUnconfirmed",
          });
        }
      }
      setEvidenceWarnings(warnings);
      setClaimMessage(t("claimAcceptedForReview"));
      setClaimFiles([]);
      setClaimUncertain(false);
      setClaimOrder(null);
      setReorderOrder(null);
    } catch (cause) {
      const error = cause instanceof RequestError ? cause : null;
      const uncertain = !error || [0, 408, 429].includes(error.status) || error.status >= 500;
      setClaimUncertain(uncertain);
      const fieldErrors: Partial<Record<ClaimField, TranslationKey>> = {};
      if (error?.code === "CLAIM_QUANTITY_EXCEEDS_FULFILLED")
        fieldErrors.quantity = "claimQuantityCapacity";
      if (error?.code === "CLAIM_ITEM_NOT_IN_ORDER" || error?.code === "CLAIM_ITEMS_MUST_BE_UNIQUE")
        fieldErrors.item = "claimItemInvalid";
      for (const { field } of error?.fieldErrors ?? []) {
        if (field === "items.0.order_item_id" || field === "items")
          fieldErrors.item = "claimItemInvalid";
        if (field === "items.0.quantity") fieldErrors.quantity = "claimQuantityInvalid";
        if (field === "reason") fieldErrors.reason = "claimReasonInvalid";
        if (field === "notes") fieldErrors.notes = "claimNotesTooLong";
      }
      setClaimErrors(fieldErrors);
      const message = uncertain
        ? "claimOutcomeUnknown"
        : error?.code === "CLAIMS_REQUIRE_DELIVERED_ORDER"
          ? "claimRequiresDelivery"
          : error?.code === "IDEMPOTENCY_KEY_REUSED"
            ? "claimAlreadyRecorded"
            : error && [401, 403, 404].includes(error.status)
              ? "buyerTrackingInaccessible"
              : Object.keys(fieldErrors).length
                ? "claimCorrectFields"
                : "unableSave";
      setClaimMessage(
        error?.requestId ? `${t(message)} ${t("errorReference")}: ${error.requestId}` : t(message),
      );
    } finally {
      setClaimSaving(false);
    }
  }
  useEffect(() => {
    if (!query.isSuccess || query.data.totalCount == null) return;
    const lastPage = Math.max(1, Math.ceil(query.data.totalCount / 10));
    if (page <= lastPage) return;
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        if (lastPage === 1) next.delete("buyerOrderPage");
        else next.set("buyerOrderPage", String(lastPage));
        return next;
      },
      { replace: true },
    );
  }, [page, query.isSuccess, query.data?.totalCount, setParams]);
  return (
    <section
      className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4"
      aria-label={t("myOrders")}
    >
      <label className="block text-sm font-bold">
        {t("searchOrders")}
        <input
          className="block w-full min-h-11 border rounded-xl px-3 mt-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
          type="text"
          name="order-search"
          autoComplete="off"
          spellCheck={false}
          value={search}
          onChange={(event) => update(1, event.target.value, true)}
        />
      </label>
      {query.isPending ? (
        <p role="status">{t("loadingPortal")}</p>
      ) : query.isError ? (
        <div role="alert">
          <p>{t("unableLoad")}</p>
          <button type="button" className="min-h-11 px-3" onClick={() => void query.refetch()}>
            {t("retry")}
          </button>
        </div>
      ) : (
        <>
          <ResponsiveTable
            caption={t("myOrders")}
            rows={query.data.orders}
            getRowKey={(order) => order.id}
            empty={<p>{search.trim() ? t("buyerOrdersNoMatches") : t("noOrders")}</p>}
            columns={[
              {
                key: "id",
                label: t("order"),
                render: (order) => (
                  <Link
                    to={orderDestination(order.id)}
                    aria-label={`${t("viewOrder")} #${order.id}`}
                    className="inline-flex min-h-11 items-center break-all font-bold text-brand hover:text-brand-dark underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                  >
                    #{order.id}
                  </Link>
                ),
              },
              { key: "date", label: t("date"), render: (order) => formatDate(order.date) },
              {
                key: "items",
                label: t("items"),
                render: (order) => `${formatNumber(order.items)} ${t("sellingUnits")}`,
              },
              {
                key: "amount",
                label: t("totalSpend"),
                render: (order) => formatCurrency(order.amount),
              },
              {
                key: "status",
                label: t("status"),
                render: (order) => localizeStatus(order.status, language),
              },
              {
                key: "invoice",
                label: t("invoice"),
                render: (order) =>
                  order.invoice_available ? (
                    <InvoiceActions orderNumber={order.id} />
                  ) : (
                    t("invoiceUnavailable")
                  ),
              },
              {
                key: "buyer-actions",
                label: t("actions"),
                render: (order) =>
                  order.status === "delivered" ? (
                    <div className="flex flex-wrap items-center justify-end gap-2">
                      <button
                        type="button"
                        className="min-h-11 rounded-xl border border-slate-200 px-3 text-xs font-bold text-slate-700 hover:border-brand/40 hover:bg-brand-soft/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                        disabled={claimLocked}
                        onClick={() => openReorder(order.id)}
                      >
                        {t("buyAgain")}
                      </button>
                      <button
                        type="button"
                        className="min-h-11 rounded-xl border border-slate-200 px-3 text-xs font-bold text-slate-700 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                        disabled={claimLocked}
                        onClick={() => openClaim(order.id)}
                      >
                        {t("submitClaim")}
                      </button>
                    </div>
                  ) : null,
              },
            ]}
          />
          {search && (
            <button type="button" className="min-h-11 px-3" onClick={() => update(1, "")}>
              {t("clearSearch")}
            </button>
          )}
          <Pagination
            page={page}
            pageSize={10}
            totalCount={count}
            disabled={query.isPending}
            onPageChange={(next) => update(next, search)}
          />
          {(reorderOrder || claimMessage) && (
            <section
              className="space-y-4 rounded-2xl border border-brand/20 bg-brand-soft/20 p-4"
              aria-live="polite"
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h3 className="font-display text-sm font-extrabold text-ink">
                    {reorderOrder && !claimOrder ? t("reorderCurrent") : t("submitClaim")}
                  </h3>
                  {reorderOrder && <p className="mt-1 text-xs text-slate-600">#{reorderOrder}</p>}
                </div>
                <button
                  type="button"
                  className="min-h-11 rounded-xl px-3 text-xs font-bold text-slate-600 hover:bg-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                  disabled={claimLocked}
                  onClick={() => {
                    setClaimMessage("");
                    setEvidenceWarnings([]);
                    setReorderOrder(null);
                    setClaimOrder(null);
                  }}
                >
                  {t("close")}
                </button>
              </div>
              {!reorderOrder ? null : reorderQuery.isPending ? (
                <p role="status" className="text-xs font-semibold text-slate-600">
                  {t("reorderLoading")}
                </p>
              ) : reorderQuery.isError ? (
                <div className="space-y-2">
                  <p role="alert" className="text-xs font-semibold text-red-700">
                    {t("reorderUnavailable")}
                  </p>
                  <button
                    type="button"
                    disabled={reorderQuery.isFetching}
                    className="min-h-11 rounded-lg border border-slate-300 bg-white px-3 text-xs font-bold text-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                    onClick={() => void refreshReorderPreview()}
                  >
                    {t("retry")}
                  </button>
                </div>
              ) : (
                <>
                  <ul className="space-y-2">
                    {(reorderQuery.data?.items ?? []).map((item) => (
                      <li
                        key={item.order_item_id}
                        className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs"
                      >
                        <span className="min-w-0">
                          <b className="block truncate text-ink">
                            {item.name || item.sku || item.product_id}
                          </b>
                          <span className="text-slate-500">
                            {item.state === "adjusted"
                              ? `${t("reorderAdjusted")}: ${formatNumber(item.requested_quantity)} → ${formatNumber(item.suggested_quantity ?? 0)} ${t("sellingUnits")}`
                              : item.state === "unavailable"
                                ? t("reorderUnavailableItem")
                                : `${item.suggested_quantity} ${t("sellingUnits")}`}
                          </span>
                          {item.issues.includes("PRICE_UNIT_CHANGED") && (
                            <small className="block text-amber-800">
                              {t("priceUnitChanged")}:{" "}
                              {sellingUnitLabel(
                                item.historical_price_unit,
                                item.historical_pieces_per_unit,
                                item.historical_custom_unit_label,
                                t,
                                formatNumber,
                              )
                                ? sellingUnitLabel(
                                    item.historical_price_unit,
                                    item.historical_pieces_per_unit,
                                    item.historical_custom_unit_label,
                                    t,
                                    formatNumber,
                                  )
                                : t("historicalUnitUnknown")}{" "}
                              →{" "}
                              {sellingUnitLabel(
                                item.current_price_unit,
                                item.current_pieces_per_unit,
                                item.current_custom_unit_label,
                                t,
                                formatNumber,
                              )
                                ? sellingUnitLabel(
                                    item.current_price_unit,
                                    item.current_pieces_per_unit,
                                    item.current_custom_unit_label,
                                    t,
                                    formatNumber,
                                  )
                                : t("historicalUnitUnknown")}
                            </small>
                          )}
                        </span>
                        {item.current_price != null && (
                          <b className="shrink-0 text-brand">
                            {item.historical_price != null &&
                              Number(item.historical_price) !== Number(item.current_price) && (
                                <>
                                  <s>{formatCurrency(Number(item.historical_price))}</s>
                                  {" → "}
                                </>
                              )}
                            {formatCurrency(Number(item.current_price))}
                          </b>
                        )}
                      </li>
                    ))}
                  </ul>
                  {!claimOrder && availableReorderItems.length > 0 && (
                    <div>
                      {cartCount > 0 && (
                        <label>
                          {t("reorderCartChoice")}
                          <select
                            className="min-h-11 px-3"
                            value={reorderMode}
                            onChange={(event) =>
                              setReorderMode(event.target.value as "merge" | "replace")
                            }
                          >
                            <option value="merge">{t("mergeCart")}</option>
                            <option value="replace">{t("replaceCart")}</option>
                          </select>
                        </label>
                      )}
                      <button
                        type="button"
                        disabled={
                          reorderSaving ||
                          checkoutLocked ||
                          reorderAppliedPreviewVersion === reorderPreviewVersion
                        }
                        className="min-h-11 rounded-xl bg-brand px-4 text-xs font-bold text-white hover:bg-brand-dark focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2"
                        onClick={() => void addAvailableItems()}
                      >
                        {reorderAppliedPreviewVersion === reorderPreviewVersion
                          ? t("reorderAlreadyAdded")
                          : t("addAvailableToCart")}
                      </button>
                      {reorderAppliedPreviewVersion === reorderPreviewVersion && (
                        <button
                          type="button"
                          disabled={reorderQuery.isFetching}
                          className="ml-2 min-h-11 rounded-xl border border-slate-300 bg-white px-4 text-xs font-bold text-slate-700 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                          onClick={() => void refreshReorderPreview()}
                        >
                          {reorderQuery.isFetching ? t("loadingPortal") : t("refreshPreview")}
                        </button>
                      )}
                    </div>
                  )}
                  {reorderResult && (
                    <section
                      className="mt-3 space-y-3 rounded-xl border border-emerald-200 bg-emerald-50 p-3"
                      aria-live="polite"
                    >
                      <p className="text-xs font-semibold text-emerald-950">
                        {t("reorderResultSummary", {
                          added: reorderResult.added,
                          skipped: reorderResult.skipped,
                          adjusted: reorderResult.adjusted,
                        })}
                      </p>
                      <ul className="space-y-1 text-xs text-emerald-900">
                        {reorderResult.finalQuantities.map((line) => (
                          <li key={line.name}>
                            {line.name}: {formatNumber(line.quantity)} {t("sellingUnits")}
                          </li>
                        ))}
                      </ul>
                      {onOpenCart && (
                        <button
                          type="button"
                          className="min-h-11 rounded-xl bg-emerald-800 px-4 text-xs font-bold text-white hover:bg-emerald-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-700"
                          onClick={onOpenCart}
                        >
                          {t("openCart")}
                        </button>
                      )}
                    </section>
                  )}
                </>
              )}
              {claimOrder && (claimItems.length > 0 || claimUncertain) && (
                <form
                  className="space-y-3 border-t border-brand/15 pt-3"
                  noValidate
                  onSubmit={(event) => void submitClaim(event)}
                >
                  {(claimItems.length > 1 || claimErrors.item) && (
                    <label className="block text-xs font-bold text-slate-700">
                      {t("claimItem")}
                      <select
                        className="mt-1 block min-h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm font-normal text-ink"
                        {...claimFieldProps("item")}
                        disabled={claimLocked}
                        value={selectedClaimItem?.order_item_id ?? ""}
                        onChange={(event) => {
                          const itemId = Number(event.target.value);
                          setClaimItemId(itemId);
                          const item = claimItems.find(
                            (candidate) => candidate.order_item_id === itemId,
                          );
                          setClaimQuantity(
                            String(
                              Math.min(Number(claimQuantity) || 1, item?.requested_quantity ?? 1),
                            ),
                          );
                        }}
                      >
                        {claimItems.map((item) => (
                          <option key={item.order_item_id} value={item.order_item_id}>
                            {item.name || item.sku || item.product_id}
                          </option>
                        ))}
                      </select>
                      {claimFieldError("item")}
                    </label>
                  )}
                  <label className="block text-xs font-bold text-slate-700">
                    {t("claimReason")}
                    <select
                      className="mt-1 block min-h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm font-normal text-ink"
                      {...claimFieldProps("reason")}
                      disabled={claimLocked}
                      value={claimReason}
                      onChange={(event) => setClaimReason(event.target.value)}
                    >
                      <option value="damaged">{t("claimDamaged")}</option>
                      <option value="missing">{t("claimMissing")}</option>
                      <option value="wrong_item">{t("claimWrongItem")}</option>
                      <option value="quality_issue">{t("claimQualityIssue")}</option>
                      <option value="other">{t("claimOther")}</option>
                    </select>
                    {claimFieldError("reason")}
                  </label>
                  <label className="block text-xs font-bold text-slate-700">
                    {t("claimQuantity")}
                    <input
                      type="number"
                      min={1}
                      max={Math.min(100000, selectedClaimItem?.requested_quantity ?? 1)}
                      className="mt-1 block min-h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm font-normal text-ink"
                      {...claimFieldProps("quantity")}
                      disabled={claimLocked}
                      value={claimQuantity}
                      onChange={(event) => setClaimQuantity(event.target.value)}
                    />
                    {claimFieldError("quantity")}
                  </label>
                  <label className="block text-xs font-bold text-slate-700">
                    {t("claimAttachments")}
                    <input
                      type="file"
                      {...claimFieldProps("evidence")}
                      disabled={claimLocked}
                      accept="image/jpeg,image/png,image/webp"
                      multiple
                      className="mt-1 block min-h-11 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-normal text-ink"
                      onChange={(event) => setClaimFiles(Array.from(event.target.files ?? []))}
                    />
                    {claimFieldError("evidence")}
                  </label>
                  <label className="block text-xs font-bold text-slate-700">
                    {t("claimNotes")}{" "}
                    <span className="font-normal text-slate-500">({t("optional")})</span>
                    <textarea
                      className="mt-1 block min-h-20 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-normal text-ink"
                      {...claimFieldProps("notes")}
                      disabled={claimLocked}
                      value={claimNotes}
                      onChange={(event) => setClaimNotes(event.target.value)}
                    />
                    {claimFieldError("notes")}
                  </label>
                  <button
                    type="submit"
                    disabled={claimSaving}
                    className="min-h-11 rounded-xl bg-brand px-4 text-xs font-bold text-white hover:bg-brand-dark disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    {claimSaving
                      ? t("submitting")
                      : claimUncertain
                        ? t("claimRetrySame")
                        : t("submitClaim")}
                  </button>
                </form>
              )}
              {claimMessage && (
                <p
                  role={claimOrder ? "alert" : "status"}
                  className="text-xs font-semibold text-slate-700"
                >
                  {claimMessage}
                </p>
              )}
              {evidenceWarnings.length > 0 && (
                <ul className="space-y-1 text-xs text-red-700">
                  {evidenceWarnings.map(({ name, key }, index) => (
                    <li key={index}>
                      {name}: {t(key)}
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}
        </>
      )}
    </section>
  );
}
