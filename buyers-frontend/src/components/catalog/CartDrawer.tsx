import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { queryKeys } from "@alphatrade/shared";
import type { PriceUnit, Product, User } from "@alphatrade/shared";
import {
  localizeErrorCode,
  sellingUnitLabel,
  resolveLocalizedProductField,
  useLanguage,
} from "@alphatrade/shared";
import { useCart } from "@/contexts/CartContext";
import { ChevronRight, Minus, Plus, ShoppingCart, Trash2 } from "lucide-react";
import { submitOrder } from "@/api/orders";
import { AsyncButton, Dialog, IconButton, useAsyncAction } from "@alphatrade/shared";
import { getCatalogProduct, RequestError } from "@alphatrade/shared/api";

type Props = {
  products: Product[];
  user?: Pick<User, "street_address" | "city" | "district" | "province">;
  onClose: () => void;
  showToast: (msg: string) => void;
  paymentDisclaimer?: string;
};

function createSubmissionKey(): string {
  const randomUuid =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  return `buyer-order-${randomUuid}`;
}

function profileAddress(user?: Props["user"]): string {
  if (!user) return "";
  return [user.street_address, user.city, user.district, user.province]
    .filter((part): part is string => Boolean(part?.trim()))
    .map((part) => part.trim())
    .join(", ");
}

export default function CartDrawer({
  products: _products,
  user,
  onClose,
  showToast,
  paymentDisclaimer,
}: Props) {
  const queryClient = useQueryClient();
  const {
    items: cart,
    cartCount,
    cartTotal,
    add,
    decrease,
    remove,
    clear,
    getProduct,
    refreshProductDetails,
  } = useCart();
  const { t, language, formatCurrency, formatNumber } = useLanguage();
  const effectivePaymentDisclaimer = paymentDisclaimer ?? t("paymentSeparately");
  const submitAction = useAsyncAction();
  const [reviewOpen, setReviewOpen] = useState(false);
  const [quotePending, setQuotePending] = useState(false);
  const [quote, setQuote] = useState<Product[] | null>(null);
  const [quoteChanges, setQuoteChanges] = useState<
    Array<{
      id: number;
      oldPrice: number;
      oldUnit: PriceUnit;
      oldPieces: number | undefined;
      oldCustomLabel: string | null | undefined;
      newPrice: number;
      newUnit: PriceUnit;
      newPieces: number | undefined;
      newCustomLabel: string | null | undefined;
    }>
  >([]);
  const quoteController = useRef<AbortController | null>(null);
  const quoteInFlight = useRef(false);
  useEffect(() => () => quoteController.current?.abort(), []);
  const [orderError, setOrderError] = useState("");
  const [removalProduct, setRemovalProduct] = useState<Product | null>(null);
  const [deliveryAddress, setDeliveryAddress] = useState(() => profileAddress(user));
  const [billingAddress, setBillingAddress] = useState(() => profileAddress(user));
  const [sameAddress, setSameAddress] = useState(true);
  const [poReference, setPoReference] = useState("");
  const [paymentTerms, setPaymentTerms] = useState("");
  const [requestedDeliveryDate, setRequestedDeliveryDate] = useState("");
  const [notes, setNotes] = useState("");
  const submissionRef = useRef<{ fingerprint: string; key: string } | null>(null);

  const productCount = Object.keys(cart).length;
  const removalProductName = removalProduct
    ? resolveLocalizedProductField(removalProduct.localized, language, "name", removalProduct.name)
    : "";

  function cancelQuote() {
    quoteController.current?.abort();
    quoteController.current = null;
    quoteInFlight.current = false;
    setQuotePending(false);
    setQuote(null);
  }

  function requestDrawerClose() {
    if (submitAction.isPending) return;
    cancelQuote();
    onClose();
  }

  function requestReviewClose() {
    if (submitAction.isPending) return;
    cancelQuote();
    setReviewOpen(false);
  }

  function requestRemovalClose() {
    if (submitAction.isPending || quoteInFlight.current) return;
    setRemovalProduct(null);
  }

  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Colombo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());

  async function handleSubmitOrder() {
    if (cartCount === 0 || submitAction.isPending || quoteInFlight.current) return;
    if (!quote || Object.keys(cart).some((id) => !quote.some((p) => p.id === Number(id)))) {
      setOrderError(t("checkoutQuoteFailed"));
      return;
    }
    const orderItems = Object.entries(cart).map(([id, qty]) => {
      const product = quote.find((item) => item.id === Number(id))!;
      return {
        product_id: Number(id),
        quantity: qty,
        expected_unit_price: product.price.toFixed(2),
        expected_price_unit: product.priceUnit,
        expected_pieces_per_unit: product.piecesPerUnit,
        ...(product.priceUnit === "custom"
          ? { expected_custom_unit_label: product.customUnitLabel }
          : {}),
      };
    });
    const payload = {
      items: orderItems,
      po_reference: poReference.trim() || undefined,
      payment_terms: paymentTerms.trim() || undefined,
      requested_delivery_date: requestedDeliveryDate || undefined,
      delivery_address: deliveryAddress.trim() || undefined,
      billing_address: (sameAddress ? deliveryAddress : billingAddress).trim() || undefined,
      notes: notes.trim() || undefined,
    };
    const fingerprint = JSON.stringify(payload);
    if (
      requestedDeliveryDate &&
      requestedDeliveryDate < today &&
      submissionRef.current?.fingerprint !== fingerprint
    ) {
      setOrderError(t("deliveryDateInPast"));
      return;
    }
    if (submissionRef.current?.fingerprint !== fingerprint) {
      submissionRef.current = {
        fingerprint,
        key: createSubmissionKey(),
      };
    }
    try {
      setOrderError("");
      const res = await submitAction.run(() =>
        submitOrder(user ? payload : orderItems, submissionRef.current?.key),
      );
      if (!res) return;
      void queryClient.invalidateQueries({ queryKey: queryKeys.buyerOrders() });
      void queryClient.invalidateQueries({ queryKey: queryKeys.portalData("buyer") });
      submissionRef.current = null;
      setReviewOpen(false);
      setRemovalProduct(null);
      clear();
      onClose();
      showToast(t("orderSubmitted", { id: res.order_number }));
    } catch (cause) {
      if (
        cause instanceof RequestError &&
        ["PRICE_CHANGED", "SELLING_UNIT_CONFIRMATION_REQUIRED"].includes(cause.code ?? "")
      ) {
        submissionRef.current = null;
        setQuote(null);
        void queryClient.invalidateQueries({ queryKey: ["catalog"] });
        await refreshQuote(true, cause.requestId);
        return;
      }
      const localized =
        cause instanceof RequestError
          ? localizeErrorCode(language, cause.code, cause.requestId)
          : null;
      setOrderError(
        localized ||
          (cause instanceof RequestError && cause.requestId
            ? t("orderFailedWithReference", { requestId: cause.requestId })
            : t("orderFailed")),
      );
    }
  }

  async function refreshQuote(forceChanged = false, requestId?: string | null) {
    const reference = requestId ? ` ${t("errorReference")}: ${requestId}` : "";
    if (quoteInFlight.current) return;
    quoteInFlight.current = true;
    quoteController.current?.abort();
    const controller = new AbortController();
    quoteController.current = controller;
    setQuotePending(true);
    setQuote(null);
    setQuoteChanges([]);
    const ids = Object.keys(cart).map(Number);
    const displayed = new Map(
      ids.map((id) => {
        const product = getProduct(id);
        return [
          id,
          product
            ? {
                price: product.price,
                priceUnit: product.priceUnit,
                piecesPerUnit: product.piecesPerUnit,
                customUnitLabel: product.customUnitLabel,
              }
            : undefined,
        ];
      }),
    );
    try {
      const fresh: Product[] = [];
      // Bound concurrent requests for large carts; all lines must be known.
      for (let offset = 0; offset < ids.length; offset += 6) {
        fresh.push(
          ...(await Promise.all(
            ids.slice(offset, offset + 6).map((id) => getCatalogProduct(id, controller.signal)),
          )),
        );
      }
      if (controller.signal.aborted) return;
      if (
        fresh.some(
          (p) =>
            !p ||
            !Number.isFinite(p.price) ||
            p.price <= 0 ||
            p.active === false ||
            p.inStock === false,
        )
      )
        throw new Error("Invalid quote");
      const changedLines = fresh.flatMap((product) => {
        const prior = displayed.get(product.id);
        return prior &&
          (prior.price !== product.price ||
            prior.priceUnit !== product.priceUnit ||
            prior.piecesPerUnit !== product.piecesPerUnit ||
            prior.customUnitLabel !== product.customUnitLabel)
          ? [
              {
                id: product.id,
                oldPrice: prior.price,
                oldUnit: prior.priceUnit,
                oldPieces: prior.piecesPerUnit,
                oldCustomLabel: prior.customUnitLabel,
                newPrice: product.price,
                newUnit: product.priceUnit,
                newPieces: product.piecesPerUnit,
                newCustomLabel: product.customUnitLabel,
              },
            ]
          : [];
      });
      refreshProductDetails(fresh);
      setQuote(fresh);
      setQuoteChanges(changedLines);
      setOrderError(
        forceChanged || changedLines.length > 0 ? t("checkoutPriceChanged") + reference : "",
      );
    } catch {
      if (!controller.signal.aborted) setOrderError(t("checkoutQuoteFailed") + reference);
    } finally {
      if (quoteController.current === controller) {
        if (!controller.signal.aborted) setQuotePending(false);
        quoteInFlight.current = false;
      }
    }
  }

  function openReview() {
    if (cartCount > 0 && !submitAction.isPending && !quoteInFlight.current) {
      setOrderError("");
      setReviewOpen(true);
      void refreshQuote();
    }
  }

  return (
    <Dialog
      variant="drawer"
      kicker={t("yourOrder")}
      title={t("shoppingCart")}
      closeLabel={t("close")}
      onClose={requestDrawerClose}
    >
      {submitAction.isPending && (
        <p
          className="border-b border-brand/15 bg-brand-soft px-4 py-2.5 text-xs font-semibold text-brand-dark sm:px-6"
          role="status"
          aria-live="polite"
          aria-atomic="true"
        >
          {t("submitting")}
        </p>
      )}
      <div
        className="flex-1 overflow-y-auto p-4 sm:p-6 divide-y divide-slate-100"
        aria-busy={submitAction.isPending}
      >
        {cartCount === 0 ? (
          <div className="py-16 text-center space-y-3">
            <ShoppingCart size={48} className="mx-auto text-slate-300" aria-hidden="true" />
            <h3 className="font-display font-bold text-base text-ink">{t("cartEmpty")}</h3>
            <p className="text-xs text-slate-500 max-w-xs mx-auto">{t("cartEmptyDesc")}</p>
          </div>
        ) : (
          Object.entries(cart).map(([id, qty]) => {
            const p = getProduct(+id);
            if (!p) return null;
            const displayName = resolveLocalizedProductField(p.localized, language, "name", p.name);
            const displayPack = resolveLocalizedProductField(p.localized, language, "pack", p.pack);
            const hasDisplayPack = displayPack.trim().length > 0;
            return (
              <div className="py-3.5 flex gap-3.5 items-start" key={id}>
                <img
                  className="size-16 rounded-xl object-contain p-1 bg-slate-100 shrink-0 border border-slate-200"
                  src={p.images?.[0] ?? p.image ?? ""}
                  alt={displayName}
                  width={82}
                  height={82}
                  loading="lazy"
                />
                <div className="flex-1 min-w-0 space-y-1">
                  <div className="flex items-start justify-between gap-2">
                    <h4
                      className="font-display font-bold text-xs text-ink truncate"
                      title={displayName}
                    >
                      {displayName}
                    </h4>
                    <IconButton
                      className="size-11 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 grid place-items-center cursor-pointer transition-colors shrink-0"
                      variant="danger"
                      label={t("removeCartItemAction", { name: displayName })}
                      icon={<Trash2 size={14} />}
                      disabled={submitAction.isPending}
                      onClick={() => {
                        if (!submitAction.isPending) setRemovalProduct(p);
                      }}
                    />
                  </div>
                  {hasDisplayPack && (
                    <small className="block text-[11px] text-slate-500">{displayPack}</small>
                  )}
                  <small className="block text-[11px] font-medium text-slate-600">
                    {formatCurrency(p.price)} /{" "}
                    {sellingUnitLabel(
                      p.priceUnit,
                      p.piecesPerUnit,
                      p.customUnitLabel,
                      t,
                      formatNumber,
                    )}
                  </small>
                  <small className="block text-[11px] text-slate-500">
                    {formatNumber(qty)} ×{" "}
                    {sellingUnitLabel(
                      p.priceUnit,
                      p.piecesPerUnit,
                      p.customUnitLabel,
                      t,
                      formatNumber,
                    )}
                  </small>
                  <div className="flex items-center justify-between pt-1">
                    <b className="font-display font-extrabold text-sm text-ink tabular-nums">
                      {formatCurrency(p.price * qty)}
                    </b>
                    <div className="flex items-center rounded-lg border border-slate-200 bg-slate-50 overflow-hidden">
                      <IconButton
                        className="size-11 rounded-none bg-transparent hover:bg-slate-200 text-slate-700 grid place-items-center cursor-pointer transition-colors"
                        label={t("decreaseProductAction", { name: displayName })}
                        icon={<Minus size={12} />}
                        disabled={submitAction.isPending}
                        onClick={() => {
                          if (!submitAction.isPending) decrease(p.id);
                        }}
                      />
                      <b className="px-2 font-display font-extrabold text-xs text-ink tabular-nums">
                        {formatNumber(qty)}
                      </b>
                      <IconButton
                        className="size-11 rounded-none bg-transparent hover:bg-slate-200 text-slate-700 grid place-items-center cursor-pointer transition-colors"
                        label={t("increaseProductAction", { name: displayName })}
                        icon={<Plus size={12} />}
                        disabled={submitAction.isPending}
                        onClick={() => {
                          if (!submitAction.isPending) add(p.id);
                        }}
                      />
                    </div>
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>
      {cartCount > 0 && (
        <div className="p-4 sm:p-6 border-t border-slate-200 bg-white space-y-3">
          <p className="text-xs font-semibold text-slate-500">
            {t("cartItemsSummary", {
              products: formatNumber(productCount),
              units: formatNumber(cartCount),
            })}
          </p>
          <div className="flex items-center justify-between">
            <span className="font-display font-bold text-sm text-slate-600">{t("subtotal")}</span>
            <b className="font-display font-extrabold text-xl text-ink tabular-nums">
              {formatCurrency(cartTotal)}
            </b>
          </div>
          <p className="text-[11px] text-slate-600">{effectivePaymentDisclaimer}</p>
          <AsyncButton
            className="w-full min-h-[48px] px-6 rounded-xl bg-brand hover:bg-brand-dark text-white font-bold text-sm flex items-center justify-center gap-2 cursor-pointer transition-colors"
            type="button"
            pending={submitAction.isPending}
            pendingLabel={t("submitting")}
            onClick={openReview}
          >
            {t("submitOrder")} <ChevronRight size={18} aria-hidden="true" />
          </AsyncButton>
        </div>
      )}
      {reviewOpen && (
        <Dialog
          title={t("reviewOrder")}
          kicker={t("yourOrder")}
          closeLabel={t("close")}
          onClose={requestReviewClose}
        >
          <div className="space-y-4">
            <p className="text-xs text-slate-600">
              {t("reviewOrderDescription", {
                amount: formatCurrency(
                  quote
                    ? quote.reduce((sum, p) => sum + p.price * (cart[p.id] ?? 0), 0)
                    : cartTotal,
                ),
              })}
            </p>
            {quote && (
              <ul className="max-h-48 space-y-2 overflow-y-auto rounded-xl border border-slate-200 bg-white p-3 text-xs">
                {quote.map((product) => {
                  const quantity = cart[product.id] ?? 0;
                  const name = resolveLocalizedProductField(
                    product.localized,
                    language,
                    "name",
                    product.name,
                  );
                  return (
                    <li key={product.id} className="flex items-start justify-between gap-3">
                      <span className="min-w-0">
                        <b className="block truncate text-ink">{name}</b>
                        <span className="text-slate-500">
                          {formatCurrency(product.price)} /{" "}
                          {sellingUnitLabel(
                            product.priceUnit,
                            product.piecesPerUnit,
                            product.customUnitLabel,
                            t,
                            formatNumber,
                          )}{" "}
                          · {formatNumber(quantity)} ×{" "}
                          {sellingUnitLabel(
                            product.priceUnit,
                            product.piecesPerUnit,
                            product.customUnitLabel,
                            t,
                            formatNumber,
                          )}
                        </span>
                      </span>
                      <b className="shrink-0 tabular-nums text-ink">
                        {formatCurrency(product.price * quantity)}
                      </b>
                    </li>
                  );
                })}
              </ul>
            )}
            {quoteChanges.length > 0 && (
              <ul
                className="space-y-1 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-950"
                aria-label={t("checkoutPriceChanged")}
              >
                {quoteChanges.map((change) => {
                  const product = quote?.find((item) => item.id === change.id);
                  const name = product
                    ? resolveLocalizedProductField(
                        product.localized,
                        language,
                        "name",
                        product.name,
                      )
                    : String(change.id);
                  return (
                    <li key={change.id}>
                      <b>{name}: </b>
                      {formatCurrency(change.oldPrice)} /{" "}
                      {sellingUnitLabel(
                        change.oldUnit,
                        change.oldPieces,
                        change.oldCustomLabel,
                        t,
                        formatNumber,
                      )}
                      {" → "}
                      {formatCurrency(change.newPrice)} /{" "}
                      {sellingUnitLabel(
                        change.newUnit,
                        change.newPieces,
                        change.newCustomLabel,
                        t,
                        formatNumber,
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
            <dl className="grid grid-cols-2 gap-3 p-3.5 rounded-xl border border-slate-200 bg-slate-50 text-xs">
              <div>
                <dt className="text-slate-600 font-bold uppercase text-[10px]">{t("products")}</dt>
                <dd className="font-extrabold text-ink mt-0.5 tabular-nums">
                  {formatNumber(productCount)}
                </dd>
              </div>
              <div>
                <dt className="text-slate-600 font-bold uppercase text-[10px]">
                  {t("sellingUnits")}
                </dt>
                <dd className="font-extrabold text-ink mt-0.5 tabular-nums">
                  {formatNumber(cartCount)}
                </dd>
              </div>
            </dl>
            <div className="space-y-3 border-t border-slate-100 pt-4">
              <h3 className="font-display text-sm font-extrabold text-ink">
                {t("checkoutDetails")}
              </h3>
              <label className="block text-xs font-bold text-slate-700">
                {t("deliveryAddress")}
                <textarea
                  className="mt-1 block min-h-20 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-normal text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                  value={deliveryAddress}
                  onChange={(event) => {
                    setDeliveryAddress(event.target.value);
                    if (sameAddress) setBillingAddress(event.target.value);
                  }}
                  aria-label={t("deliveryAddress")}
                />
              </label>
              <label className="flex min-h-11 items-center gap-2 text-xs font-bold text-slate-700">
                <input
                  type="checkbox"
                  checked={sameAddress}
                  onChange={(event) => {
                    setSameAddress(event.target.checked);
                    if (event.target.checked) setBillingAddress(deliveryAddress);
                  }}
                  className="size-4 accent-brand"
                />
                {t("billingSameAsDelivery")}
              </label>
              {!sameAddress && (
                <label className="block text-xs font-bold text-slate-700">
                  {t("billingAddress")}
                  <textarea
                    className="mt-1 block min-h-20 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-normal text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                    value={billingAddress}
                    onChange={(event) => setBillingAddress(event.target.value)}
                    aria-label={t("billingAddress")}
                  />
                </label>
              )}
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="block text-xs font-bold text-slate-700">
                  {t("poReference")}{" "}
                  <span className="font-normal text-slate-500">({t("optional")})</span>
                  <input
                    className="mt-1 block min-h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm font-normal text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                    value={poReference}
                    onChange={(event) => setPoReference(event.target.value)}
                  />
                </label>
                <label className="block text-xs font-bold text-slate-700">
                  {t("requestedDeliveryDate")}{" "}
                  <span className="font-normal text-slate-500">({t("optional")})</span>
                  <input
                    type="date"
                    min={today}
                    className="mt-1 block min-h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm font-normal text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                    value={requestedDeliveryDate}
                    onChange={(event) => setRequestedDeliveryDate(event.target.value)}
                  />
                </label>
              </div>
              <label className="block text-xs font-bold text-slate-700">
                {t("paymentTerms")}{" "}
                <span className="font-normal text-slate-500">({t("optional")})</span>
                <input
                  className="mt-1 block min-h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm font-normal text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                  value={paymentTerms}
                  onChange={(event) => setPaymentTerms(event.target.value)}
                />
              </label>
              <label className="block text-xs font-bold text-slate-700">
                {t("orderNotes")}{" "}
                <span className="font-normal text-slate-500">({t("optional")})</span>
                <textarea
                  className="mt-1 block min-h-20 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-normal text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                  value={notes}
                  onChange={(event) => setNotes(event.target.value)}
                />
              </label>
            </div>
            <p className="text-[11px] text-slate-600">{effectivePaymentDisclaimer}</p>
            {orderError && (
              <p
                className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm font-semibold leading-6 text-red-800"
                role="alert"
                aria-live="assertive"
              >
                {orderError}
              </p>
            )}
            <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-slate-100">
              <button
                type="button"
                className="min-h-11 px-4 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-bold text-xs cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2"
                onClick={requestReviewClose}
                disabled={submitAction.isPending}
              >
                {t("cancel")}
              </button>
              <AsyncButton
                type="button"
                className="min-h-11 px-5 rounded-xl bg-brand hover:bg-brand-dark text-white font-bold text-xs cursor-pointer transition-colors"
                pending={submitAction.isPending || quotePending}
                pendingLabel={t("submitting")}
                onClick={() => {
                  if (!quote) void refreshQuote();
                  else void handleSubmitOrder();
                }}
              >
                {t("confirmSubmitOrder")}
              </AsyncButton>
            </div>
          </div>
        </Dialog>
      )}
      {removalProduct && (
        <Dialog
          title={t("removeFromCart")}
          kicker={t("shoppingCart")}
          closeLabel={t("close")}
          onClose={requestRemovalClose}
        >
          <form
            className="space-y-5"
            onSubmit={(event) => {
              event.preventDefault();
              if (submitAction.isPending || quoteInFlight.current) return;
              remove(removalProduct.id);
              setRemovalProduct(null);
            }}
          >
            <p className="text-sm leading-6 text-slate-600">
              {t("removeCartItemConfirm", { name: removalProductName })}
            </p>
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <button
                type="button"
                onClick={requestRemovalClose}
                disabled={submitAction.isPending}
                className="min-h-11 rounded-xl border border-slate-200 bg-white px-4 text-xs font-bold text-slate-700 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2"
              >
                {t("cancel")}
              </button>
              <AsyncButton
                type="submit"
                disabled={submitAction.isPending}
                className="min-h-11 bg-error text-white hover:bg-error/90"
              >
                {t("removeFromCart")}
              </AsyncButton>
            </div>
          </form>
        </Dialog>
      )}
    </Dialog>
  );
}
