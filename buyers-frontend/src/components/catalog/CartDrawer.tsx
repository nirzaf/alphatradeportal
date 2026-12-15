import type { ReferralMilestone } from "@/analytics/useReferralJourney";
import { DeliveryForm, deliveryLine, deliveryReady, profileDelivery } from "./DeliveryForm";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { queryKeys, RecoveryGuidance } from "@alphatrade/shared";
import type { PriceUnit, Product, User } from "@alphatrade/shared";
import { sellingUnitLabel, resolveLocalizedProductField, useLanguage } from "@alphatrade/shared";
import { useCart } from "@/contexts/CartContext";
import { ChevronRight, Minus, Plus, ShoppingCart, Trash2 } from "lucide-react";
import { CatalogProductImage } from "./CatalogProductImage";
import { submitOrder } from "@/api/orders";
import { quotePrices, type PriceQuote } from "@/api/pricing";
import {
  getMaximumValidQuantity,
  getMinimumQuantity,
  getOrderIncrement,
  normalizePurchaseQuantity,
} from "@/components/catalog/productRules";
import { quoteKey, quoteMatchesCart } from "@/components/catalog/quoteState";
import {
  AsyncButton,
  Dialog,
  IconButton,
  useAsyncAction,
  useUpdateBlocker,
} from "@alphatrade/shared";
import {
  getCatalogProduct,
  RequestError,
  resolveErrorPresentation,
  type ErrorTranslation,
} from "@alphatrade/shared/api";

type Props = {
  products: Product[];
  user?: Partial<User>;
  freeDeliveryThreshold?: number;
  onMilestone?: ReferralMilestone;
  onDeliverySaved?: () => void;
  onClose: () => void;
  showToast: (msg: string) => void;
  paymentDisclaimer?: string;
  onViewOrder?: (orderNumber: string) => void;
};

const checkoutTextLimits = {
  delivery_address: 500,
  billing_address: 500,
  po_reference: 80,
  payment_terms: 80,
  notes: 1000,
};

function createSubmissionKey(): string {
  const randomUuid =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  return `buyer-order-${randomUuid}`;
}

type StockRecoveryState = {
  productId: number | null;
  requestId: string | null;
  cartFingerprint: string;
};

function validProductId(value: unknown): number | null {
  const productId =
    typeof value === "number"
      ? value
      : typeof value === "string" && /^\d+$/.test(value)
        ? Number(value)
        : Number.NaN;
  return Number.isSafeInteger(productId) && productId > 0 ? productId : null;
}

export default function CartDrawer({
  products,
  user,
  onClose,
  showToast,
  paymentDisclaimer,
  freeDeliveryThreshold,
  onMilestone,
  onDeliverySaved,
  onViewOrder = () => undefined,
}: Props) {
  const queryClient = useQueryClient();
  const {
    buyerId,
    items: cart,
    cartCount,
    productCount,
    cartTotal,
    checkoutDraft,
    checkoutDraftDirty,
    pendingSubmission,
    checkoutLocked,
    orderReceipt,
    updateCheckoutDraft,
    setPendingSubmission,
    markSubmissionUncertain,
    setCheckoutLocked,
    setOrderReceipt,
    add,
    decrease,
    setProductQty,
    remove,
    clear,
    getProduct,
    refreshProductDetails,
  } = useCart();
  const { t, language, formatCurrency, formatNumber } = useLanguage();
  const effectivePaymentDisclaimer = paymentDisclaimer ?? t("paymentSeparately");
  const submitAction = useAsyncAction();
  useUpdateBlocker(Boolean(pendingSubmission || checkoutLocked), "outcome_unknown", "checkout");
  const [editingDelivery, setEditingDelivery] = useState(false);
  const [deliveryError, setDeliveryError] = useState<string>();
  const delivery = checkoutDraft.delivery ?? profileDelivery(user ?? {});
  const structured = !!user?.id;
  const finalAddress = structured ? deliveryLine(delivery) : checkoutDraft.deliveryAddress.trim();
  const reviewing = useRef<HTMLDivElement>(null);
  const [reviewOpen, setReviewOpen] = useState(false);
  const [stockRecovery, setStockRecovery] = useState<StockRecoveryState | null>(null);
  const [focusCartProductId, setFocusCartProductId] = useState<number | null>(null);
  const quantityInputsRef = useRef(new Map<number, HTMLInputElement>());
  const [quotePending, setQuotePending] = useState(false);
  const [quote, setQuote] = useState<Product[] | null>(null);
  const [priceQuote, setPriceQuote] = useState<PriceQuote | null>(null);
  const quotedProductsById = useMemo(
    () => new Map(quote?.map((product) => [product.id, product])),
    [quote],
  );
  const quotedLinesById = useMemo(
    () => new Map(priceQuote?.items.map((line) => [line.product_id, line])),
    [priceQuote],
  );
  const currentQuoteKey = quoteKey(buyerId, cart, getProduct, products);
  const cartFingerprint = JSON.stringify(
    Object.entries(cart)
      .map(([id, quantity]) => [Number(id), quantity] as const)
      .sort(([left], [right]) => left - right),
  );
  const currentStockRecovery =
    stockRecovery?.cartFingerprint === cartFingerprint ? stockRecovery : null;
  useEffect(() => {
    if (stockRecovery && stockRecovery.cartFingerprint !== cartFingerprint) {
      setStockRecovery(null);
    }
  }, [cartFingerprint, stockRecovery]);
  useEffect(() => {
    if (reviewOpen || focusCartProductId === null) return;
    const input = quantityInputsRef.current.get(focusCartProductId);
    input?.focus();
    input?.select();
    setFocusCartProductId(null);
  }, [focusCartProductId, reviewOpen]);
  const currentQuoteKeyRef = useRef(currentQuoteKey);
  currentQuoteKeyRef.current = currentQuoteKey;
  const acceptedQuoteKey = useRef<string | null>(null);
  const quoteIsCurrent = acceptedQuoteKey.current === currentQuoteKey;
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
  useEffect(() => {
    if (pendingSubmission) setReviewOpen(true);
  }, [pendingSubmission]);
  const [orderError, setOrderError] = useState<string | ErrorTranslation>("");
  const [removalProduct, setRemovalProduct] = useState<Product | null>(null);
  const checkoutFeedbackId = useId();
  const [checkoutFeedback, setCheckoutFeedback] = useState<Record<string, ErrorTranslation>>({});

  function checkoutFieldProps(field: string) {
    return {
      "aria-invalid": checkoutFeedback[field] ? true : undefined,
      "aria-describedby": checkoutFeedback[field] ? `${checkoutFeedbackId}-${field}` : undefined,
      onChangeCapture: () => {
        if (!checkoutFeedback[field]) return;
        setCheckoutFeedback(({ [field]: _cleared, ...remaining }) => remaining);
      },
    };
  }

  function checkoutFieldMessage(field: string) {
    const feedback = checkoutFeedback[field];
    return feedback ? (
      <span id={`${checkoutFeedbackId}-${field}`} className="block text-xs text-red-700">
        {t(feedback.key, feedback.values)}
      </span>
    ) : null;
  }

  const quantityFeedbackId = useId();
  const [quantityDrafts, setQuantityDrafts] = useState<Record<number, string>>({});
  const [quantityFeedback, setQuantityFeedback] = useState<
    Record<number, "invalid" | "adjusted" | "capped">
  >({});
  useUpdateBlocker(
    Object.keys(quantityDrafts).length > 0 || (reviewOpen && checkoutDraftDirty),
    "volatile_work",
    "checkout",
  );
  const {
    deliveryAddress,
    billingAddress,
    sameAddress,
    poReference,
    paymentTerms,
    requestedDeliveryDate,
    notes,
  } = checkoutDraft;

  const removalProductName = removalProduct
    ? resolveLocalizedProductField(removalProduct.localized, language, "name", removalProduct.name)
    : "";

  function clearQuantityFeedback(productId: number) {
    setQuantityFeedback((current) => {
      if (!current[productId]) return current;
      const next = { ...current };
      delete next[productId];
      return next;
    });
  }

  function clearQuantityDraft(productId: number) {
    setQuantityDrafts((current) => {
      if (current[productId] === undefined) return current;
      const next = { ...current };
      delete next[productId];
      return next;
    });
  }

  function commitQuantityDraft(product: Product, currentQuantity: number) {
    const raw = quantityDrafts[product.id];
    if (raw === undefined || submitAction.isPending || checkoutLocked) return;
    const parsed = Number(raw);
    if (!raw.trim() || !Number.isSafeInteger(parsed) || parsed < 0) {
      setQuantityFeedback((current) => ({ ...current, [product.id]: "invalid" }));
      return;
    }

    clearQuantityDraft(product.id);
    const normalized = normalizePurchaseQuantity(product, parsed);
    if (normalized !== currentQuantity) setProductQty(product.id, parsed);
    if (parsed > 0 && normalized === 0) {
      clearQuantityFeedback(product.id);
      showToast(t("cartQuantityUnavailable"));
    } else if (parsed !== normalized) {
      const kind =
        normalized === getMaximumValidQuantity(product) && parsed > normalized
          ? "capped"
          : "adjusted";
      setQuantityFeedback((current) => ({ ...current, [product.id]: kind }));
    } else {
      clearQuantityFeedback(product.id);
    }
  }

  function cancelQuote() {
    quoteController.current?.abort();
    quoteController.current = null;
    quoteInFlight.current = false;
    setQuotePending(false);
    setQuote(null);
    setPriceQuote(null);
    acceptedQuoteKey.current = null;
  }

  useEffect(() => {
    if (acceptedQuoteKey.current !== null && acceptedQuoteKey.current !== currentQuoteKey) {
      cancelQuote();
    }
  }, [currentQuoteKey]);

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
    if (submitAction.isPending || quoteInFlight.current) return;
    if (pendingSubmission) {
      await submitStoredSubmission(pendingSubmission);
      return;
    }
    if (cartCount === 0) return;
    if (
      structured &&
      user &&
      (!deliveryReady(delivery, user) || (!sameAddress && !billingAddress.trim()))
    ) {
      setEditingDelivery(true);
      return;
    }
    if (
      !quote ||
      !priceQuote ||
      acceptedQuoteKey.current !== currentQuoteKey ||
      !quoteMatchesCart(priceQuote, cart) ||
      Object.keys(cart).some((id) => !quotedProductsById.has(Number(id)))
    ) {
      setOrderError(t("checkoutQuoteFailed"));
      return;
    }
    const orderItems = Object.entries(cart).map(([id, qty]) => {
      const product = quotedProductsById.get(Number(id))!;
      const line = quotedLinesById.get(id)!;
      return {
        product_id: Number(id),
        quantity: qty,
        expected_unit_price: line.effective_price,
        expected_price_source: line.price_source,
        expected_price_rule_id: line.price_rule_id,
        expected_price_rule_version: line.price_rule_version,
        expected_pricing_revision: priceQuote.pricing_revision,
        expected_inventory_unit_version: line.inventory_unit_version,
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
      ...(structured ? { delivery } : { delivery_address: finalAddress || undefined }),
      billing_address: (sameAddress ? finalAddress : billingAddress).trim() || undefined,
      notes: notes.trim() || undefined,
    };
    const fingerprint = JSON.stringify(payload);
    if (requestedDeliveryDate && requestedDeliveryDate < today) {
      setCheckoutFeedback({ requested_delivery_date: { key: "deliveryDateInPast", values: {} } });
      setOrderError({ key: "checkoutCorrectHighlighted", values: {} });
      return;
    }
    const submission = {
      fingerprint,
      key: createSubmissionKey(),
      payload: user ? payload : { items: orderItems },
    };
    setPendingSubmission(submission);
    setCheckoutLocked(true);
    await submitStoredSubmission(submission);
  }

  async function submitStoredSubmission(submission = pendingSubmission) {
    if (!submission || submitAction.isPending) return;
    try {
      setOrderError("");
      setCheckoutFeedback({});
      const res = await submitAction.run(() => submitOrder(submission.payload, submission.key));
      if (!res) return;
      void queryClient.invalidateQueries({ queryKey: queryKeys.buyerOrders() });
      void queryClient.invalidateQueries({ queryKey: queryKeys.portalData("buyer") });
      setPendingSubmission(null);
      setCheckoutLocked(false);
      setOrderReceipt(res.order_number);
      onMilestone?.(
        "referral_order_submitted",
        submission.payload.items.map((line) => Number(line.product_id)),
      );
      setReviewOpen(false);
      setRemovalProduct(null);
      clear();
      showToast(t("orderSubmitted", { id: res.order_number }));
      if (submission.payload.delivery?.save_for_future) onDeliverySaved?.();
    } catch (cause) {
      if (
        cause instanceof RequestError &&
        ["PRICE_CHANGED", "SELLING_UNIT_CONFIRMATION_REQUIRED"].includes(cause.code ?? "")
      ) {
        setPendingSubmission(null);
        setCheckoutLocked(false);
        setQuote(null);
        void queryClient.invalidateQueries({ queryKey: ["catalog"] });
        await refreshQuote(true, cause.requestId);
        return;
      }
      if (cause instanceof RequestError && cause.code === "INSUFFICIENT_STOCK") {
        const rejectedProductId = validProductId(cause.details?.product_id);
        const submittedProductIds = new Set(
          submission.payload.items.map((item) => Number(item.product_id)),
        );
        const identifiedProductId =
          rejectedProductId !== null &&
          submittedProductIds.has(rejectedProductId) &&
          Object.hasOwn(cart, String(rejectedProductId))
            ? rejectedProductId
            : null;
        setStockRecovery({
          productId: identifiedProductId,
          requestId: cause.requestId,
          cartFingerprint,
        });
        setOrderError("");
        setPendingSubmission(null);
        setCheckoutLocked(false);
        setQuote(null);
        setPriceQuote(null);
        setQuoteChanges([]);
        acceptedQuoteKey.current = null;
        void queryClient.invalidateQueries({ queryKey: ["catalog"] });
        return;
      }
      if (cause instanceof RequestError && cause.status === 422) {
        const feedback: Record<string, ErrorTranslation> = {};
        if (cause.code === "REQUESTED_DELIVERY_DATE_IN_PAST") {
          feedback.requested_delivery_date = { key: "deliveryDateInPast", values: {} };
        }
        for (const { field, code } of cause.fieldErrors) {
          if (structured && field.startsWith("delivery.")) {
            setDeliveryError(field.split(".")[1]);
            setEditingDelivery(true);
            feedback[field] = { key: "catalogInvalidField", values: {} };
          } else if (field === "requested_delivery_date") {
            feedback[field] = { key: "checkoutDateInvalid", values: {} };
          } else if (Object.hasOwn(checkoutTextLimits, field)) {
            const target = sameAddress && field === "billing_address" ? "delivery_address" : field;
            feedback[target] =
              code === "string_too_long"
                ? {
                    key: "mediaDetailsFieldTooLong",
                    values: { max: checkoutTextLimits[field as keyof typeof checkoutTextLimits] },
                  }
                : { key: "catalogInvalidField", values: {} };
          } else {
            const match = /^items\.(0|[1-9]\d*)\.quantity$/.exec(field);
            const item = match && submission.payload.items[Number(match[1])];
            if (item)
              feedback[`quantity-${item.product_id}`] = {
                key: "checkoutQuantityRejected",
                values: {},
              };
          }
        }
        if (Object.keys(feedback).length) {
          setCheckoutFeedback(feedback);
          setOrderError({ key: "checkoutCorrectHighlighted", values: {} });
          setPendingSubmission(null);
          setCheckoutLocked(false);
          return;
        }
      }
      const outcomeMayBeUnknown =
        !(cause instanceof RequestError) ||
        cause.status === 0 ||
        cause.status >= 500 ||
        cause.status === 408 ||
        cause.status === 429;
      if (outcomeMayBeUnknown) {
        markSubmissionUncertain(
          submission.key,
          cause instanceof RequestError ? cause.requestId : null,
        );
        return;
      }
      const hasRequestId = cause instanceof RequestError && Boolean(cause.requestId);
      const presentation = resolveErrorPresentation(cause, {
        operation: "write",
        outcome: "rejected",
        language,
        fallback: hasRequestId ? "orderFailedWithReference" : "orderFailed",
        unknownOutcomeFallback: "orderOutcomeUnknown",
      });
      setOrderError(presentation.translation);
      setPendingSubmission(null);
      setCheckoutLocked(false);
    }
  }

  async function refreshQuote(forceChanged = false, requestId?: string | null) {
    const reference = requestId ? ` ${t("errorReference")}: ${requestId}` : "";
    if (quoteInFlight.current) return;
    quoteInFlight.current = true;
    quoteController.current?.abort();
    const controller = new AbortController();
    quoteController.current = controller;
    const startedKey = currentQuoteKey;
    acceptedQuoteKey.current = startedKey;
    setPriceQuote(null);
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
      if (controller.signal.aborted || currentQuoteKeyRef.current !== startedKey) return;
      const quoteResponse = await quotePrices(
        Object.entries(cart).map(([id, quantity]) => ({ product_id: id, quantity })),
        controller.signal,
      );
      if (controller.signal.aborted || currentQuoteKeyRef.current !== startedKey) return;
      if (!quoteMatchesCart(quoteResponse, cart)) throw new Error("Invalid quote");
      if (
        fresh.some(
          (p) =>
            !p ||
            !Number.isFinite(p.price) ||
            p.price < 0 ||
            p.active === false ||
            p.inStock === false,
        )
      )
        throw new Error("Invalid quote");
      const linesById = new Map(quoteResponse.items.map((line) => [line.product_id, line]));
      const priced = fresh.map((product) => {
        const line = linesById.get(String(product.id))!;
        if (
          line.price_unit !== product.priceUnit ||
          (product.piecesPerUnit !== undefined && line.pieces_per_unit !== product.piecesPerUnit) ||
          line.custom_unit_label !== (product.customUnitLabel ?? null)
        )
          throw new Error("Quote unit changed");
        return {
          ...product,
          price: Number(line.effective_price),
          piecesPerUnit: line.pieces_per_unit,
        };
      });
      const changedLines = priced.flatMap((product) => {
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
      // CartContext chooses the newest of catalog/draft and refreshed details. Bind
      // the accepted quote to that post-refresh basis, not the pre-refresh basis.
      const refreshedById = new Map(fresh.map((product) => [product.id, product]));
      const projectedProduct = (id: number) => {
        const current = getProduct(id);
        const next = refreshedById.get(id);
        return next &&
          (!current ||
            (Date.parse(next.asOfUtc ?? "") || 0) >= (Date.parse(current.asOfUtc ?? "") || 0))
          ? next
          : current;
      };
      if (
        fresh.some((product) => {
          const projected = projectedProduct(product.id);
          return (
            !projected ||
            product.priceUnit !== projected.priceUnit ||
            product.piecesPerUnit !== projected.piecesPerUnit ||
            (product.customUnitLabel ?? null) !== (projected.customUnitLabel ?? null)
          );
        })
      )
        throw new Error("Quote unit changed");
      acceptedQuoteKey.current = quoteKey(buyerId, cart, projectedProduct, products);
      refreshProductDetails(fresh);
      setPriceQuote(quoteResponse);
      setQuote(priced);
      setQuoteChanges(changedLines);
      setOrderError(
        forceChanged || changedLines.length > 0 ? t("checkoutPriceChanged") + reference : "",
      );
    } catch {
      if (!controller.signal.aborted && currentQuoteKeyRef.current === startedKey)
        setOrderError(t("checkoutQuoteFailed") + reference);
    } finally {
      if (quoteController.current === controller) {
        if (!controller.signal.aborted) setQuotePending(false);
        quoteInFlight.current = false;
      }
    }
  }

  useEffect(() => {
    const summary = reviewing.current;
    if (!reviewOpen || editingDelivery || !summary) return;
    // Both steps share a scrollable dialog. Start review at the quote, even after
    // the buyer scrolled to the end of the delivery form on a phone.
    if (summary.parentElement) summary.parentElement.scrollTop = 0;
    summary.focus({ preventScroll: true });
  }, [reviewOpen, editingDelivery]);
  useEffect(() => {
    if (
      reviewOpen &&
      structured &&
      !editingDelivery &&
      !pendingSubmission &&
      user &&
      deliveryReady(delivery, user)
    )
      onMilestone?.("delivery_completed", Object.keys(cart).map(Number));
  }, [
    reviewOpen,
    structured,
    editingDelivery,
    pendingSubmission,
    user,
    delivery,
    onMilestone,
    cart,
  ]);

  function openReview() {
    if (pendingSubmission && !submitAction.isPending) {
      setOrderError("");
      setReviewOpen(true);
      return;
    }
    if (cartCount > 0 && !submitAction.isPending && !quoteInFlight.current) {
      setOrderError("");
      onMilestone?.("referral_checkout_started", Object.keys(cart).map(Number));
      setEditingDelivery(
        !!(
          structured &&
          user &&
          (!deliveryReady(delivery, user) ||
            deliveryError ||
            (!sameAddress && !billingAddress.trim()))
        ),
      );
      setReviewOpen(true);
      void refreshQuote();
    }
  }

  return (
    <Dialog
      variant="drawer"
      className="sm:max-w-[530px]"
      kicker={structured ? t("checkoutStep", { step: 1 }) : t("yourOrder")}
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
        className="min-h-0 flex-1 overflow-y-auto bg-surface-muted p-2 sm:p-4 space-y-2"
        aria-busy={submitAction.isPending}
      >
        {orderReceipt ? (
          <section className="my-8 space-y-4 rounded-2xl border border-emerald-200 bg-emerald-50 p-5 text-center">
            <h3 className="font-display text-lg font-extrabold text-emerald-950">
              {t("orderSubmitted", { id: orderReceipt })}
            </h3>
            <p className="text-sm font-semibold text-emerald-800">{t("awaitingReview")}</p>
            <div className="flex flex-col justify-center gap-2 sm:flex-row">
              <button
                type="button"
                className="min-h-11 rounded-xl bg-brand px-4 text-sm font-bold text-white hover:bg-brand-dark focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                onClick={() => {
                  setOrderReceipt(null);
                  onViewOrder(orderReceipt);
                }}
              >
                {t("viewOrder")}
              </button>
              <button
                type="button"
                className="min-h-11 rounded-xl border border-slate-300 bg-white px-4 text-sm font-bold text-slate-700 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                onClick={() => {
                  setOrderReceipt(null);
                  onClose();
                }}
              >
                {t("browseCatalog")}
              </button>
            </div>
          </section>
        ) : cartCount === 0 ? (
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
            const feedback = quantityFeedback[p.id];
            const serverQuantityProps = checkoutFieldProps(`quantity-${id}`);
            const feedbackId = `${quantityFeedbackId}-${p.id}`;
            return (
              <div
                className="rounded-lg bg-white p-2 sm:p-3 shadow-card flex gap-2 sm:gap-4 items-start [overflow-wrap:anywhere]"
                key={id}
              >
                <div className="size-14 shrink-0 overflow-hidden rounded-lg border border-slate-200 bg-white sm:size-24">
                  <CatalogProductImage
                    product={p}
                    alt={displayName}
                    sizes="(min-width: 640px) 96px, 56px"
                    compact
                  />
                </div>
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
                      disabled={submitAction.isPending || checkoutLocked}
                      onClick={() => {
                        if (!submitAction.isPending && !checkoutLocked) setRemovalProduct(p);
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
                  <div className="flex flex-wrap items-center justify-between gap-1 pt-1">
                    <b className="font-display font-extrabold text-sm text-ink tabular-nums">
                      {formatCurrency(p.price * qty)}{" "}
                      <span className="text-xs font-normal">{t("priceEstimateLabel")}</span>
                    </b>
                    <div className="flex items-center rounded-lg border border-slate-200 bg-slate-50 overflow-hidden">
                      <IconButton
                        className="size-11 shrink-0 rounded-none bg-transparent hover:bg-slate-200 text-slate-700 grid place-items-center cursor-pointer transition-colors"
                        label={t("decreaseProductAction", { name: displayName })}
                        icon={<Minus size={12} />}
                        disabled={submitAction.isPending || checkoutLocked}
                        onClick={() => {
                          if (!submitAction.isPending && !checkoutLocked) {
                            clearQuantityDraft(p.id);
                            clearQuantityFeedback(p.id);
                            decrease(p.id);
                          }
                        }}
                      />
                      <input
                        type="number"
                        min={0}
                        step={1}
                        inputMode="numeric"
                        aria-label={t("quantityForProduct", { name: displayName })}
                        ref={(input) => {
                          if (input) quantityInputsRef.current.set(p.id, input);
                          else quantityInputsRef.current.delete(p.id);
                        }}
                        {...serverQuantityProps}
                        aria-invalid={
                          feedback === "invalid" ||
                          Boolean(checkoutFeedback[`quantity-${id}`]) ||
                          undefined
                        }
                        aria-describedby={
                          [feedback ? feedbackId : null, serverQuantityProps["aria-describedby"]]
                            .filter(Boolean)
                            .join(" ") || undefined
                        }
                        value={quantityDrafts[p.id] ?? String(qty)}
                        disabled={submitAction.isPending || checkoutLocked}
                        onChange={(event) => {
                          const { value } = event.currentTarget;
                          clearQuantityFeedback(p.id);
                          setQuantityDrafts((current) => ({ ...current, [p.id]: value }));
                        }}
                        onBlur={() => commitQuantityDraft(p, qty)}
                        onKeyDown={(event) => {
                          if (event.key === "Enter") {
                            event.preventDefault();
                            event.currentTarget.blur();
                          }
                        }}
                        className="h-11 w-16 border-x border-slate-200 bg-white px-1 text-center text-xs font-bold text-ink tabular-nums focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand disabled:bg-slate-100"
                      />
                      <IconButton
                        className="size-11 shrink-0 rounded-none bg-transparent hover:bg-slate-200 text-slate-700 grid place-items-center cursor-pointer transition-colors"
                        label={t("increaseProductAction", { name: displayName })}
                        icon={<Plus size={12} />}
                        disabled={submitAction.isPending || checkoutLocked}
                        onClick={() => {
                          if (!submitAction.isPending && !checkoutLocked) {
                            clearQuantityDraft(p.id);
                            clearQuantityFeedback(p.id);
                            add(p.id);
                          }
                        }}
                      />
                    </div>
                  </div>
                  {checkoutFieldMessage(`quantity-${id}`)}
                  {feedback && (
                    <p
                      id={feedbackId}
                      role={feedback === "invalid" ? "alert" : "status"}
                      className={
                        feedback === "invalid" ? "text-xs text-red-700" : "text-xs text-slate-600"
                      }
                    >
                      {feedback === "invalid"
                        ? t("cartQuantityInvalid")
                        : feedback === "capped"
                          ? t("cartQuantityCapped", { quantity: formatNumber(qty) })
                          : t("cartQuantityAdjusted", {
                              quantity: formatNumber(qty),
                              minimum: formatNumber(getMinimumQuantity(p)),
                              increment: formatNumber(getOrderIncrement(p)),
                            })}
                    </p>
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>
      {!orderReceipt && cartCount > 0 && (
        <div className="max-h-[48dvh] overflow-y-auto p-3 sm:p-5 border-t border-slate-200 bg-white space-y-3">
          <p className="text-xs font-semibold text-slate-500">
            {t("cartItemsSummary", {
              products: formatNumber(productCount),
              units: formatNumber(cartCount),
            })}
          </p>
          <div className="flex items-center justify-between">
            <span className="font-display font-bold text-sm text-slate-600">
              {t("estimatedSubtotal")}
            </span>
            <b className="font-display font-extrabold text-xl text-brand-dark tabular-nums">
              {formatCurrency(cartTotal)}
            </b>
          </div>
          <p className="text-[11px] text-slate-600">{effectivePaymentDisclaimer}</p>
          <AsyncButton
            className="w-full min-h-[48px] px-6 rounded-lg bg-brand-btn hover:bg-brand-dark text-white font-bold text-sm flex items-center justify-center gap-2 cursor-pointer transition-colors"
            type="button"
            pending={submitAction.isPending}
            pendingLabel={t("submitting")}
            onClick={openReview}
          >
            {t("submitOrder")} <ChevronRight size={18} aria-hidden="true" />
          </AsyncButton>
        </div>
      )}
      {reviewOpen && !orderReceipt && (
        <Dialog
          title={editingDelivery ? t("deliveryAddress") : t("reviewOrder")}
          className="md:w-[min(944px,calc(100%-30px))]"
          contentClassName="bg-surface-muted p-3 sm:p-5"
          kicker={
            structured ? t("checkoutStep", { step: editingDelivery ? 2 : 3 }) : t("yourOrder")
          }
          closeLabel={t("close")}
          onClose={requestReviewClose}
        >
          {editingDelivery && user && !pendingSubmission ? (
            <DeliveryForm
              user={user}
              value={delivery}
              draft={checkoutDraft}
              update={updateCheckoutDraft}
              invalid={deliveryError}
              onClear={() => setDeliveryError(undefined)}
              onReview={() => {
                setEditingDelivery(false);
                setDeliveryError(undefined);
                if (deliveryError) setOrderError("");
              }}
            />
          ) : (
            <div
              ref={reviewing}
              tabIndex={-1}
              role="group"
              aria-label={t("reviewOrder")}
              className="grid grid-cols-1 gap-3 md:grid-cols-[minmax(0,1fr)_minmax(0,0.85fr)] md:items-start [overflow-wrap:anywhere]"
            >
              <div className="space-y-3 rounded-lg bg-white p-3 shadow-card md:col-start-2 md:row-start-1">
                <p
                  className="rounded-md bg-brand-soft p-3 text-sm font-bold text-brand-dark"
                  role={
                    pendingSubmission?.uncertainOutcome
                      ? "alert"
                      : quotePending
                        ? "status"
                        : undefined
                  }
                >
                  {pendingSubmission
                    ? pendingSubmission.uncertainOutcome?.requestId
                      ? t("orderOutcomeUnknownWithReference", {
                          requestId: pendingSubmission.uncertainOutcome.requestId,
                        })
                      : t("orderOutcomeUnknown")
                    : priceQuote && quoteIsCurrent
                      ? t("reviewOrderDescription", {
                          amount: formatCurrency(Number(priceQuote.total)),
                        })
                      : t("quoteCalculating")}
                </p>
                {quote && quoteIsCurrent && (
                  <ul className="max-h-48 md:max-h-80 divide-y divide-border overflow-y-auto text-sm">
                    {quote.map((product) => {
                      const quantity = cart[product.id] ?? 0;
                      const line = quotedLinesById.get(String(product.id))!;
                      const quantityError = checkoutFeedback[`quantity-${product.id}`];
                      const name = resolveLocalizedProductField(
                        product.localized,
                        language,
                        "name",
                        product.name,
                      );
                      return (
                        <li
                          key={product.id}
                          className="flex flex-wrap items-start justify-between gap-2 py-2"
                        >
                          <span className="min-w-0">
                            <b className="block text-ink">{name}</b>
                            {quantityError && (
                              <span className="block text-red-700">
                                {t(quantityError.key, quantityError.values)}
                              </span>
                            )}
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
                            <span className="block text-slate-600">
                              {t(
                                (
                                  {
                                    base: "quoteSourceBase",
                                    offer: "quoteSourceOffer",
                                    category_rule: "quoteSourceCategory",
                                    buyer_rule: "quoteSourceBuyer",
                                  } as const
                                )[line.price_source],
                              )}
                            </span>
                          </span>
                          <b className="shrink-0 tabular-nums text-ink">
                            {formatCurrency(Number(line.line_total))}
                          </b>
                        </li>
                      );
                    })}
                  </ul>
                )}
                {quoteIsCurrent && quoteChanges.length > 0 && (
                  <ul
                    className="space-y-1 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-950"
                    aria-label={t("checkoutPriceChanged")}
                  >
                    {quoteChanges.map((change) => {
                      const product = quotedProductsById.get(change.id);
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
                    <dt className="text-slate-600 font-bold uppercase text-[10px]">
                      {t("products")}
                    </dt>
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
              </div>
              <div className="space-y-3 rounded-lg bg-white p-3 shadow-card md:col-start-1 md:row-start-1">
                <h3 className="font-display text-sm font-extrabold text-ink">
                  {structured ? t("deliveryAddress") : t("checkoutDetails")}
                </h3>
                {structured ? (
                  <section className="space-y-1 text-sm">
                    <p className="font-bold">
                      {delivery.recipient_name} · {user?.phone}
                    </p>
                    <p>{finalAddress}</p>
                    <p>
                      {[delivery.business_name, delivery.business_type].filter(Boolean).join(" · ")}
                    </p>
                    {!sameAddress && (
                      <p>
                        {t("billingAddress")} · {billingAddress}
                      </p>
                    )}
                    {checkoutFieldMessage("billing_address")}
                    {!pendingSubmission && (
                      <button
                        type="button"
                        className="min-h-11 underline font-bold text-brand-dark"
                        onClick={() => setEditingDelivery(true)}
                      >
                        {t("editDelivery")}
                      </button>
                    )}
                  </section>
                ) : (
                  <>
                    <label className="block text-xs font-bold text-slate-700">
                      {t("deliveryAddress")}
                      <textarea
                        className="mt-1 block min-h-20 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-normal text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                        {...checkoutFieldProps("delivery_address")}
                        value={deliveryAddress}
                        disabled={checkoutLocked || submitAction.isPending}
                        onChange={(event) =>
                          updateCheckoutDraft({
                            deliveryAddress: event.target.value,
                            ...(sameAddress ? { billingAddress: event.target.value } : {}),
                          })
                        }
                        aria-label={t("deliveryAddress")}
                      />
                      {checkoutFieldMessage("delivery_address")}
                    </label>
                    <label className="flex min-h-11 items-center gap-2 text-xs font-bold text-slate-700">
                      <input
                        type="checkbox"
                        checked={sameAddress}
                        disabled={checkoutLocked || submitAction.isPending}
                        onChange={(event) => {
                          updateCheckoutDraft({
                            sameAddress: event.target.checked,
                            ...(event.target.checked ? { billingAddress: deliveryAddress } : {}),
                          });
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
                          {...checkoutFieldProps("billing_address")}
                          value={billingAddress}
                          disabled={checkoutLocked || submitAction.isPending}
                          onChange={(event) =>
                            updateCheckoutDraft({ billingAddress: event.target.value })
                          }
                          aria-label={t("billingAddress")}
                        />
                        {checkoutFieldMessage("billing_address")}
                      </label>
                    )}
                  </>
                )}
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="block text-xs font-bold text-slate-700">
                    {t("poReference")}{" "}
                    <span className="font-normal text-slate-500">({t("optional")})</span>
                    <input
                      className="mt-1 block min-h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm font-normal text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                      {...checkoutFieldProps("po_reference")}
                      value={poReference}
                      disabled={checkoutLocked || submitAction.isPending}
                      onChange={(event) => updateCheckoutDraft({ poReference: event.target.value })}
                    />
                    {checkoutFieldMessage("po_reference")}
                  </label>
                  <label className="block text-xs font-bold text-slate-700">
                    {t("requestedDeliveryDate")}{" "}
                    <span className="font-normal text-slate-500">({t("optional")})</span>
                    <input
                      type="date"
                      min={today}
                      className="mt-1 block min-h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm font-normal text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                      {...checkoutFieldProps("requested_delivery_date")}
                      value={requestedDeliveryDate}
                      disabled={checkoutLocked || submitAction.isPending}
                      onChange={(event) =>
                        updateCheckoutDraft({ requestedDeliveryDate: event.target.value })
                      }
                    />
                    {checkoutFieldMessage("requested_delivery_date")}
                  </label>
                </div>
                <label className="block text-xs font-bold text-slate-700">
                  {t("paymentTerms")}{" "}
                  <span className="font-normal text-slate-500">({t("optional")})</span>
                  <input
                    className="mt-1 block min-h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm font-normal text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                    {...checkoutFieldProps("payment_terms")}
                    value={paymentTerms}
                    disabled={checkoutLocked || submitAction.isPending}
                    onChange={(event) => updateCheckoutDraft({ paymentTerms: event.target.value })}
                  />
                  {checkoutFieldMessage("payment_terms")}
                </label>
                <label className="block text-xs font-bold text-slate-700">
                  {t("orderNotes")}{" "}
                  <span className="font-normal text-slate-500">({t("optional")})</span>
                  <textarea
                    className="mt-1 block min-h-20 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-normal text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                    {...checkoutFieldProps("notes")}
                    value={notes}
                    disabled={checkoutLocked || submitAction.isPending}
                    onChange={(event) => updateCheckoutDraft({ notes: event.target.value })}
                  />
                  {checkoutFieldMessage("notes")}
                </label>
              </div>
              <div className="space-y-3 rounded-lg bg-white p-3 shadow-card md:col-span-2">
                {structured && priceQuote && quoteIsCurrent && (
                  <div className="flex flex-wrap gap-2 justify-between items-center">
                    <span className="text-sm">
                      {freeDeliveryThreshold !== undefined &&
                      Number(priceQuote.total) >= freeDeliveryThreshold
                        ? t("freeDelivery")
                        : t("deliveryChargePending")}
                    </span>
                    <strong className="text-base">
                      {t("checkoutAmount", { amount: formatCurrency(Number(priceQuote.total)) })}
                    </strong>
                  </div>
                )}
                <p className="text-xs text-slate-600">{effectivePaymentDisclaimer}</p>
                {orderError && (
                  <p
                    className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm font-semibold leading-6 text-red-800"
                    role="alert"
                    aria-live="assertive"
                  >
                    {typeof orderError === "string"
                      ? orderError
                      : t(orderError.key, orderError.values)}
                  </p>
                )}
                {currentStockRecovery && (
                  <RecoveryGuidance
                    titleKey="checkoutStockRecoveryTitle"
                    descriptionKey="checkoutStockRecoveryDescription"
                    severity="error"
                    defaultExpanded
                    requestId={currentStockRecovery.requestId}
                    steps={[
                      {
                        key: currentStockRecovery.productId
                          ? "checkoutStockRecoveryStepIdentified"
                          : "checkoutStockRecoveryStepReviewAll",
                        values: currentStockRecovery.productId
                          ? {
                              productName: resolveLocalizedProductField(
                                getProduct(currentStockRecovery.productId)?.localized,
                                language,
                                "name",
                                getProduct(currentStockRecovery.productId)?.name ?? "",
                              ),
                            }
                          : undefined,
                      },
                      { key: "checkoutStockRecoveryStepAdjust" },
                      { key: "checkoutStockRecoveryStepConfirm" },
                    ]}
                    note={{ key: "checkoutStockRecoveryNote" }}
                    actions={[
                      {
                        id: "review-cart",
                        type: "button",
                        labelKey: "checkoutStockRecoveryReviewCart",
                        primary: true,
                        onClick: () => {
                          setFocusCartProductId(currentStockRecovery.productId);
                          setReviewOpen(false);
                        },
                      },
                      {
                        id: "refresh-availability",
                        type: "button",
                        labelKey: "checkoutStockRecoveryRefresh",
                        pending: quotePending,
                        disabled: quotePending,
                        onClick: () => refreshQuote(true, currentStockRecovery.requestId),
                      },
                    ]}
                  />
                )}
                <div className="flex flex-wrap items-center justify-end gap-2.5 pt-2 border-t border-slate-100">
                  <button
                    type="button"
                    className="min-h-11 px-4 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-bold text-xs cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2"
                    onClick={requestReviewClose}
                    disabled={submitAction.isPending}
                  >
                    {pendingSubmission ? t("close") : t("cancel")}
                  </button>
                  <AsyncButton
                    type="button"
                    className="min-h-11 px-5 rounded-lg bg-brand-btn hover:bg-brand-dark text-white font-bold text-xs cursor-pointer transition-colors"
                    pending={submitAction.isPending || quotePending}
                    pendingLabel={
                      currentStockRecovery && quotePending ? t("quoteCalculating") : t("submitting")
                    }
                    onClick={() => {
                      if (pendingSubmission) void submitStoredSubmission(pendingSubmission);
                      else if (!quote) void refreshQuote();
                      else void handleSubmitOrder();
                    }}
                  >
                    {pendingSubmission
                      ? t("retryExactOrder")
                      : currentStockRecovery && !quote
                        ? t("checkoutStockRecoveryRefresh")
                        : t("confirmSubmitOrder")}
                  </AsyncButton>
                </div>
              </div>
            </div>
          )}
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
              clearQuantityDraft(removalProduct.id);
              clearQuantityFeedback(removalProduct.id);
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
