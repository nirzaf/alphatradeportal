import type { ReferralMilestone } from "@/analytics/useReferralJourney";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { Product } from "@alphatrade/shared";
import type { BuyerOrderPayload } from "@/api/orders";
import { useLanguage } from "@alphatrade/shared";
import { getCatalogProduct, RequestError } from "@alphatrade/shared/api";
import { getDraftCart, saveDraftCart } from "@/api/buyerFeatures";
import {
  getMinimumQuantity,
  getOrderIncrement,
  normalizePurchaseQuantity,
  normalizeManualPurchaseQuantity,
} from "@/components/catalog/productRules";

type CartContextType = {
  buyerId: number | undefined;
  items: Record<number, number>;
  cartCount: number;
  productCount: number;
  cartTotal: number;
  checkoutDraft: CheckoutDraft;
  checkoutDraftDirty: boolean;
  pendingSubmission: PendingBuyerSubmission | null;
  checkoutLocked: boolean;
  orderReceipt: string | null;
  updateCheckoutDraft: (patch: Partial<CheckoutDraft>) => void;
  markSubmissionUncertain: (key: string, requestId: string | null) => void;
  setPendingSubmission: (submission: PendingBuyerSubmission | null) => void;
  setCheckoutLocked: (locked: boolean) => void;
  setOrderReceipt: (orderNumber: string | null) => void;
  add: (id: number, amount?: number) => void;
  addProduct: (product: Product, amount?: number) => void;
  decrease: (id: number, amount?: number) => void;
  setProductQty: (id: number, qty: number) => void;
  remove: (id: number) => void;
  clear: () => void;
  replaceItems: (items: Array<{ product: Product; quantity: number }>) => void;
  getProductQty: (id: number) => number;
  getProduct: (id: number) => Product | undefined;
  refreshProductDetails: (products: Product[]) => void;
};

export type CheckoutDraft = {
  delivery?: BuyerOrderPayload["delivery"];
  deliveryAddress: string;
  billingAddress: string;
  sameAddress: boolean;
  poReference: string;
  paymentTerms: string;
  requestedDeliveryDate: string;
  notes: string;
};

function defaultCheckoutDraft(deliveryAddress?: string, billingAddress?: string): CheckoutDraft {
  return {
    deliveryAddress: deliveryAddress ?? "",
    billingAddress: billingAddress ?? "",
    sameAddress: true,
    poReference: "",
    paymentTerms: "",
    requestedDeliveryDate: "",
    notes: "",
  };
}

export type PendingBuyerSubmission = {
  fingerprint: string;
  key: string;
  payload: BuyerOrderPayload;
  uncertainOutcome?: { requestId: string | null };
};

const CartContext = createContext<CartContextType | null>(null);
const DRAFT_LOAD_RETRY_DELAYS_MS = [150, 400] as const;
const draftErrorMessages = {
  failed: "draftSaveFailed",
  conflict: "draftConflict",
  load: "draftLoadFailed",
  details: "draftDetailsFailed",
} as const;

export function CartProvider({
  onMilestone,
  products,
  children,
  buyerId,
  checkoutDefaults,
}: {
  onMilestone?: ReferralMilestone;
  products: Product[];
  children: React.ReactNode;
  buyerId?: number;
  checkoutDefaults?: Pick<CheckoutDraft, "deliveryAddress" | "billingAddress">;
}) {
  const [cart, setCart] = useState<Record<number, number>>({});
  const [checkoutDraft, setCheckoutDraft] = useState<CheckoutDraft>(() =>
    defaultCheckoutDraft(checkoutDefaults?.deliveryAddress, checkoutDefaults?.billingAddress),
  );
  const [checkoutDraftBaseline, setCheckoutDraftBaseline] = useState<CheckoutDraft>(() =>
    defaultCheckoutDraft(checkoutDefaults?.deliveryAddress, checkoutDefaults?.billingAddress),
  );
  const [pendingSubmission, setPendingSubmissionState] = useState<PendingBuyerSubmission | null>(
    null,
  );
  const [checkoutLocked, setCheckoutLockedState] = useState(false);
  const [orderReceipt, setOrderReceipt] = useState<string | null>(null);
  const checkoutLockedRef = useRef(false);
  const checkoutIdentity = useRef(buyerId);
  const identityMatches = checkoutIdentity.current === buyerId;
  const [draftLoaded, setDraftLoaded] = useState(!buyerId);
  const [draftProducts, setDraftProducts] = useState<Product[]>([]);
  const [quotedProducts, setQuotedProducts] = useState<Product[]>([]);
  const refreshProductDetails = useCallback((fresh: Product[]) => {
    setQuotedProducts((current) => [
      ...current.filter((p) => !fresh.some((next) => next.id === p.id)),
      ...fresh,
    ]);
  }, []);
  const { t } = useLanguage();
  const [draftError, setDraftError] = useState<keyof typeof draftErrorMessages | null>(null);
  const [draftPending, setDraftPending] = useState(false);
  const [draftAdjusted, setDraftAdjusted] = useState(false);
  const [reload, setReload] = useState(0);
  const version = useRef(0);
  const saveQueue = useRef<Promise<void>>(Promise.resolve());
  const saveBlocked = useRef(false);
  const identityGeneration = useRef(0);
  const draftOwner = useRef<number | undefined>(undefined);
  const localCartEdited = useRef(false);
  const saveSequence = useRef(0);
  const skipNextDraftSave = useRef(false);
  const productsById = useMemo(() => {
    const result = new Map<number, Product>();
    for (const product of [...draftProducts, ...products, ...quotedProducts]) {
      const previous = result.get(product.id);
      if (
        !previous ||
        (Date.parse(product.asOfUtc ?? "") || 0) >= (Date.parse(previous.asOfUtc ?? "") || 0)
      )
        result.set(product.id, product);
    }
    return result;
  }, [draftProducts, products, quotedProducts]);

  useEffect(() => {
    if (checkoutIdentity.current === buyerId) return;
    checkoutIdentity.current = buyerId;
    const defaults = defaultCheckoutDraft(
      checkoutDefaults?.deliveryAddress,
      checkoutDefaults?.billingAddress,
    );
    setCheckoutDraft(defaults);
    setCheckoutDraftBaseline(defaults);
    setPendingSubmissionState(null);
    checkoutLockedRef.current = false;
    setCheckoutLockedState(false);
    setOrderReceipt(null);
  }, [buyerId, checkoutDefaults?.billingAddress, checkoutDefaults?.deliveryAddress]);

  useEffect(() => {
    const generation = ++identityGeneration.current;
    const ownerChanged = draftOwner.current !== buyerId;
    draftOwner.current = buyerId;
    version.current = 0;
    saveBlocked.current = true;
    localCartEdited.current = false;
    setDraftError(null);
    setDraftPending(false);
    setDraftAdjusted(false);
    skipNextDraftSave.current = false;
    if (ownerChanged) {
      saveQueue.current = Promise.resolve();
      setCart({});
      setDraftProducts([]);
      setQuotedProducts([]);
    }
    setDraftLoaded(!buyerId);
    if (!buyerId) return;
    const controller = new AbortController();
    let retryTimer: number | undefined;
    let attempts = 0;
    const loadDraft = async () => {
      if (generation !== identityGeneration.current || controller.signal.aborted) return;
      try {
        const snapshot = await getDraftCart(controller.signal);
        if (generation !== identityGeneration.current || controller.signal.aborted) return;
        version.current = snapshot.version;
        saveBlocked.current = false;
        setDraftError(null);
        setDraftAdjusted(Boolean(snapshot.notices?.length));
        if (localCartEdited.current) {
          // A delayed restore must establish the server version without
          // discarding quantities the buyer changed while it was loading.
          skipNextDraftSave.current = false;
        } else {
          skipNextDraftSave.current = true;
          setCart(
            Object.fromEntries(
              snapshot.items.map(({ productId, quantity }) => [productId, quantity]),
            ),
          );
        }
        setDraftLoaded(true);
      } catch (error) {
        if (generation !== identityGeneration.current || controller.signal.aborted) return;
        const retryable =
          !(error instanceof RequestError) || error.status < 400 || error.status >= 500;
        if (retryable && attempts < DRAFT_LOAD_RETRY_DELAYS_MS.length) {
          setDraftError("load");
          const delay = DRAFT_LOAD_RETRY_DELAYS_MS[attempts];
          attempts += 1;
          retryTimer = window.setTimeout(() => void loadDraft(), delay);
          return;
        }
        saveBlocked.current = true;
        setDraftError("load");
      }
    };
    void loadDraft();
    return () => {
      controller.abort();
      if (retryTimer !== undefined) window.clearTimeout(retryTimer);
    };
  }, [buyerId, reload]);

  const updateCheckoutDraft = useCallback((patch: Partial<CheckoutDraft>) => {
    if (checkoutLockedRef.current) return;
    setCheckoutDraft((current) => ({ ...current, ...patch }));
  }, []);

  const setPendingSubmission = useCallback((submission: PendingBuyerSubmission | null) => {
    setPendingSubmissionState(submission);
  }, []);

  const markSubmissionUncertain = useCallback((key: string, requestId: string | null) => {
    setPendingSubmissionState((current) =>
      current?.key === key
        ? {
            ...current,
            uncertainOutcome: { requestId: current.uncertainOutcome?.requestId ?? requestId },
          }
        : current,
    );
  }, []);

  const setCheckoutLocked = useCallback((locked: boolean) => {
    checkoutLockedRef.current = locked;
    setCheckoutLockedState(locked);
  }, []);

  const markLocalCartEdited = useCallback(() => {
    localCartEdited.current = true;
  }, []);

  useEffect(() => {
    if (!identityMatches || !buyerId || !draftLoaded) return;
    const unknownIds = Object.keys(cart)
      .map(Number)
      .filter((id) => !productsById.has(id));
    if (!unknownIds.length) {
      setDraftError((current) => (current === "details" ? null : current));
      return;
    }
    const generation = identityGeneration.current;
    const controller = new AbortController();
    void Promise.all(
      unknownIds.map((id) => getCatalogProduct(id, controller.signal).catch(() => null)),
    ).then((loaded) => {
      if (generation !== identityGeneration.current || controller.signal.aborted) return;
      if (!loaded.some(Boolean)) {
        setDraftError((current) => current ?? "details");
        return;
      }
      setDraftProducts((current) => {
        const byId = new Map(current.map((product) => [product.id, product]));
        for (const product of loaded) if (product) byId.set(product.id, product);
        return [...byId.values()];
      });
    });
    return () => controller.abort();
  }, [buyerId, cart, draftLoaded, identityMatches, productsById]);

  useEffect(() => {
    if (!identityMatches || !buyerId || !draftLoaded || saveBlocked.current) return;
    if (skipNextDraftSave.current) {
      skipNextDraftSave.current = false;
      return;
    }
    setDraftPending(true);
    const generation = identityGeneration.current;
    const sequence = ++saveSequence.current;
    const items = Object.entries(cart).map(([productId, quantity]) => ({
      productId: Number(productId),
      quantity,
    }));
    const timer = window.setTimeout(() => {
      saveQueue.current = saveQueue.current.then(async () => {
        if (
          generation !== identityGeneration.current ||
          sequence !== saveSequence.current ||
          saveBlocked.current
        )
          return;
        try {
          const snapshot = await saveDraftCart(items, version.current);
          if (generation !== identityGeneration.current) return;
          version.current = snapshot.version;
          setDraftAdjusted(Boolean(snapshot.notices?.length));
          if (sequence === saveSequence.current) {
            setDraftPending(false);
            setDraftError((current) => (current === "details" ? current : null));
            localCartEdited.current = false;
            skipNextDraftSave.current = true;
            setCart(
              Object.fromEntries(
                snapshot.items.map(({ productId, quantity }) => [productId, quantity]),
              ),
            );
          }
        } catch (error) {
          if (generation !== identityGeneration.current) return;
          saveBlocked.current = true;
          setDraftError(
            error instanceof RequestError && error.status === 409 ? "conflict" : "failed",
          );
        }
      });
    }, 450);
    return () => window.clearTimeout(timer);
  }, [buyerId, cart, draftLoaded, identityMatches]);

  const added = useRef(new Set<number>());
  useEffect(() => {
    for (const id of added.current) if (cart[id] > 0) onMilestone?.("referral_cart_added", [id]);
    added.current.clear();
  }, [cart, onMilestone]);
  const add = useCallback(
    (id: number, amount?: number) => {
      if (checkoutLockedRef.current) return;
      markLocalCartEdited();
      added.current.add(id);
      setCart((c) => {
        const product = productsById.get(id);
        if (!product) return c;
        const current = c[id] || 0;
        const requested =
          current > 0
            ? current +
              (amount == null ? getOrderIncrement(product) : Math.max(Math.trunc(amount), 1))
            : (amount ?? getMinimumQuantity(product));
        const nextQty = normalizePurchaseQuantity(product, requested);
        return nextQty > 0 ? { ...c, [id]: nextQty } : c;
      });
    },
    [markLocalCartEdited, productsById],
  );

  const addProduct = useCallback(
    (product: Product, amount?: number) => {
      if (checkoutLockedRef.current) return;
      markLocalCartEdited();
      added.current.add(product.id);
      setDraftProducts((current) => [...current.filter((item) => item.id !== product.id), product]);
      setCart((current) => {
        const existing = current[product.id] || 0;
        const requested = existing
          ? existing +
            (amount == null ? getOrderIncrement(product) : Math.max(Math.trunc(amount), 1))
          : (amount ?? getMinimumQuantity(product));
        const nextQty = normalizeManualPurchaseQuantity(product, requested);
        return nextQty > 0 ? { ...current, [product.id]: nextQty } : current;
      });
    },
    [markLocalCartEdited],
  );

  const decrease = useCallback(
    (id: number, amount?: number) => {
      if (checkoutLockedRef.current) return;
      markLocalCartEdited();
      setCart((c) => {
        const next = { ...c };
        const current = next[id] || 0;
        const product = productsById.get(id);
        if (!product) {
          delete next[id];
          return next;
        }
        const requested =
          current - (amount == null ? getOrderIncrement(product) : Math.max(Math.trunc(amount), 1));
        const nextQty =
          requested < getMinimumQuantity(product)
            ? 0
            : normalizePurchaseQuantity(product, requested);
        if (nextQty <= 0) delete next[id];
        else next[id] = nextQty;
        return next;
      });
    },
    [markLocalCartEdited, productsById],
  );

  const setProductQty = useCallback(
    (id: number, qty: number) => {
      if (checkoutLockedRef.current) return;
      markLocalCartEdited();
      setCart((c) => {
        const product = productsById.get(id);
        if (!product) return c;
        if (qty <= 0) {
          const next = { ...c };
          delete next[id];
          return next;
        }
        const normalized = normalizePurchaseQuantity(product, qty);
        if (normalized <= 0) {
          const next = { ...c };
          delete next[id];
          return next;
        }
        return { ...c, [id]: normalized };
      });
    },
    [markLocalCartEdited, productsById],
  );

  useEffect(() => {
    setCart((current) => {
      let changed = false;
      const next: Record<number, number> = {};
      for (const [id, qty] of Object.entries(current)) {
        const product = productsById.get(Number(id));
        const normalized = product ? normalizePurchaseQuantity(product, qty) : qty;
        if (normalized !== qty) changed = true;
        if (normalized > 0) next[Number(id)] = normalized;
      }
      return changed ? next : current;
    });
  }, [productsById]);

  const clear = useCallback(() => {
    if (checkoutLockedRef.current) return;
    const reset = defaultCheckoutDraft(
      checkoutDefaults?.deliveryAddress,
      checkoutDefaults?.billingAddress,
    );
    setCheckoutDraft(reset);
    setCheckoutDraftBaseline(reset);
    ++identityGeneration.current;
    ++saveSequence.current;
    saveBlocked.current = true;
    setDraftPending(false);
    skipNextDraftSave.current = true;
    setCart({});
    if (buyerId) {
      const generation = identityGeneration.current;
      void getDraftCart()
        .then((snapshot) => {
          if (generation !== identityGeneration.current) return;
          version.current = snapshot.version;
          saveBlocked.current = false;
          skipNextDraftSave.current = false;
          setCart((current) => ({ ...current }));
        })
        .catch(() => {
          if (generation === identityGeneration.current) setDraftError("load");
        });
    }
  }, [buyerId, checkoutDefaults?.deliveryAddress, checkoutDefaults?.billingAddress]);

  async function keepLocalCart() {
    const generation = ++identityGeneration.current;
    saveBlocked.current = true;
    try {
      const snapshot = await getDraftCart();
      if (generation !== identityGeneration.current) return;
      version.current = snapshot.version;
      saveBlocked.current = false;
      skipNextDraftSave.current = false;
      setDraftError(null);
      setDraftLoaded(true);
      setCart((current) => ({ ...current }));
    } catch {
      if (generation === identityGeneration.current) setDraftError("load");
    }
  }

  const remove = useCallback(
    (id: number) => {
      if (checkoutLockedRef.current) return;
      markLocalCartEdited();
      setCart((current) => {
        if (!(id in current)) return current;
        const next = { ...current };
        delete next[id];
        return next;
      });
    },
    [markLocalCartEdited],
  );

  const replaceItems = useCallback(
    (items: Array<{ product: Product; quantity: number }>) => {
      if (checkoutLockedRef.current) return;
      markLocalCartEdited();
      setDraftProducts(items.map(({ product }) => product));
      setCart(
        Object.fromEntries(
          items
            .map(({ product, quantity }) => [
              product.id,
              normalizeManualPurchaseQuantity(product, quantity),
            ])
            .filter(([, quantity]) => quantity > 0),
        ),
      );
    },
    [markLocalCartEdited],
  );

  const getProductQty = useCallback((id: number) => cart[id] || 0, [cart]);
  const getProduct = useCallback((id: number) => productsById.get(id), [productsById]);

  const { cartCount, productCount, cartTotal } = useMemo(() => {
    const count = Object.values(cart).reduce((a, b) => a + b, 0);
    const productsCount = Object.values(cart).filter((quantity) => quantity > 0).length;
    const total = Object.entries(cart).reduce(
      (sum, [id, qty]) => sum + (productsById.get(+id)?.price || 0) * qty,
      0,
    );
    return { cartCount: count, productCount: productsCount, cartTotal: total };
  }, [cart, productsById]);

  const checkoutDraftDirty = Object.entries(checkoutDraft).some(
    ([key, value]) => value !== checkoutDraftBaseline[key as keyof CheckoutDraft],
  );
  const value = useMemo(
    () => ({
      buyerId,
      items: identityMatches ? cart : {},
      cartCount: identityMatches ? cartCount : 0,
      productCount: identityMatches ? productCount : 0,
      cartTotal: identityMatches ? cartTotal : 0,
      checkoutDraft,
      checkoutDraftDirty,
      pendingSubmission: identityMatches ? pendingSubmission : null,
      checkoutLocked: identityMatches && checkoutLocked,
      orderReceipt: identityMatches ? orderReceipt : null,
      updateCheckoutDraft,
      setPendingSubmission,
      markSubmissionUncertain,
      setCheckoutLocked,
      setOrderReceipt,
      add,
      addProduct,
      decrease,
      setProductQty,
      remove,
      clear,
      replaceItems,
      getProductQty,
      getProduct,
      refreshProductDetails,
    }),
    [
      buyerId,
      identityMatches,
      cart,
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
      addProduct,
      decrease,
      setProductQty,
      remove,
      clear,
      replaceItems,
      getProductQty,
      getProduct,
      refreshProductDetails,
    ],
  );

  return (
    <CartContext.Provider value={value}>
      {identityMatches && buyerId && draftError && (
        <div role="alert" className="p-4">
          <p>{t(draftErrorMessages[draftError])}</p>
          <button className="min-h-11 px-3" onClick={() => setReload((value) => value + 1)}>
            {t("reloadSavedCart")}
          </button>
          <button className="min-h-11 px-3" onClick={() => void keepLocalCart()}>
            {t("keepMyCart")}
          </button>
        </div>
      )}
      {identityMatches && buyerId && draftPending && !draftError && (
        <p role="status" className="px-4 py-2">
          {t("draftSaving")}
        </p>
      )}
      {identityMatches && buyerId && draftAdjusted && (
        <p role="status" className="p-4">
          {t("draftAdjusted")}
        </p>
      )}
      {children}
    </CartContext.Provider>
  );
}

export function useCart() {
  const ctx = useContext(CartContext);
  if (!ctx) throw new Error("useCart must be used within CartProvider");
  return ctx;
}
