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
import { getCatalogProduct } from "@alphatrade/shared/api";
import { getDraftCart, saveDraftCart } from "@/api/buyerFeatures";
import {
  getMinimumQuantity,
  getOrderIncrement,
  normalizePurchaseQuantity,
} from "@/components/catalog/productRules";

type CartContextType = {
  items: Record<number, number>;
  cartCount: number;
  cartTotal: number;
  add: (id: number, amount?: number) => void;
  addProduct: (product: Product, amount?: number) => void;
  decrease: (id: number, amount?: number) => void;
  setProductQty: (id: number, qty: number) => void;
  remove: (id: number) => void;
  clear: () => void;
  getProductQty: (id: number) => number;
  getProduct: (id: number) => Product | undefined;
};

const CartContext = createContext<CartContextType | null>(null);

export function CartProvider({
  products,
  children,
  buyerId,
}: {
  products: Product[];
  children: React.ReactNode;
  buyerId?: number;
}) {
  const [cart, setCart] = useState<Record<number, number>>({});
  const [draftLoaded, setDraftLoaded] = useState(!buyerId);
  const [draftProducts, setDraftProducts] = useState<Product[]>([]);
  const identityGeneration = useRef(0);
  const saveSequence = useRef(0);
  const skipNextDraftSave = useRef(false);
  const productsById = useMemo(
    () => new Map([...products, ...draftProducts].map((product) => [product.id, product])),
    [draftProducts, products],
  );

  useEffect(() => {
    const generation = ++identityGeneration.current;
    skipNextDraftSave.current = false;
    setCart({});
    setDraftProducts([]);
    setDraftLoaded(!buyerId);
    if (!buyerId) return;
    const controller = new AbortController();
    void getDraftCart(controller.signal)
      .then((snapshot) => {
        if (generation !== identityGeneration.current) return;
        setCart(
          Object.fromEntries(
            snapshot.items.map(({ productId, quantity }) => [productId, quantity]),
          ),
        );
      })
      .catch(() => undefined)
      .finally(() => {
        if (generation === identityGeneration.current) setDraftLoaded(true);
      });
    return () => controller.abort();
  }, [buyerId]);

  useEffect(() => {
    if (!buyerId || !draftLoaded || !cart) return;
    const unknownIds = Object.keys(cart)
      .map(Number)
      .filter((id) => !productsById.has(id));
    if (!unknownIds.length) return;
    const generation = identityGeneration.current;
    const controller = new AbortController();
    void Promise.all(
      unknownIds.map((id) => getCatalogProduct(id, controller.signal).catch(() => null)),
    ).then((loaded) => {
      if (generation !== identityGeneration.current) return;
      setDraftProducts((current) => {
        const byId = new Map(current.map((product) => [product.id, product]));
        for (const product of loaded) if (product) byId.set(product.id, product);
        return [...byId.values()];
      });
    });
    return () => controller.abort();
  }, [buyerId, cart, draftLoaded, productsById]);

  useEffect(() => {
    if (!buyerId || !draftLoaded) return;
    if (skipNextDraftSave.current) {
      skipNextDraftSave.current = false;
      return;
    }
    const generation = identityGeneration.current;
    const sequence = ++saveSequence.current;
    const items = Object.entries(cart).map(([productId, quantity]) => ({
      productId: Number(productId),
      quantity,
    }));
    const timer = window.setTimeout(() => {
      void saveDraftCart(items)
        .catch(() => undefined)
        .then(() => {
          if (generation !== identityGeneration.current || sequence !== saveSequence.current)
            return;
        });
    }, 450);
    return () => window.clearTimeout(timer);
  }, [buyerId, cart, draftLoaded]);

  const add = useCallback(
    (id: number, amount?: number) => {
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
    [productsById],
  );

  const addProduct = useCallback((product: Product, amount?: number) => {
    setDraftProducts((current) =>
      current.some((item) => item.id === product.id) ? current : [...current, product],
    );
    setCart((current) => {
      const existing = current[product.id] || 0;
      const requested = existing
        ? existing + (amount == null ? getOrderIncrement(product) : Math.max(Math.trunc(amount), 1))
        : (amount ?? getMinimumQuantity(product));
      const nextQty = normalizePurchaseQuantity(product, requested);
      return nextQty > 0 ? { ...current, [product.id]: nextQty } : current;
    });
  }, []);

  const decrease = useCallback(
    (id: number, amount?: number) => {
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
    [productsById],
  );

  const setProductQty = useCallback(
    (id: number, qty: number) => {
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
    [productsById],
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
    skipNextDraftSave.current = true;
    setCart({});
  }, []);

  const remove = useCallback((id: number) => {
    setCart((current) => {
      if (!(id in current)) return current;
      const next = { ...current };
      delete next[id];
      return next;
    });
  }, []);

  const getProductQty = useCallback((id: number) => cart[id] || 0, [cart]);
  const getProduct = useCallback((id: number) => productsById.get(id), [productsById]);

  const { cartCount, cartTotal } = useMemo(() => {
    const count = Object.values(cart).reduce((a, b) => a + b, 0);
    const total = Object.entries(cart).reduce(
      (sum, [id, qty]) => sum + (productsById.get(+id)?.price || 0) * qty,
      0,
    );
    return { cartCount: count, cartTotal: total };
  }, [cart, productsById]);

  const value = useMemo(
    () => ({
      items: cart,
      cartCount,
      cartTotal,
      add,
      addProduct,
      decrease,
      setProductQty,
      remove,
      clear,
      getProductQty,
      getProduct,
    }),
    [
      cart,
      cartCount,
      cartTotal,
      add,
      addProduct,
      decrease,
      setProductQty,
      remove,
      clear,
      getProductQty,
      getProduct,
    ],
  );

  return <CartContext.Provider value={value}>{children}</CartContext.Provider>;
}

export function useCart() {
  const ctx = useContext(CartContext);
  if (!ctx) throw new Error("useCart must be used within CartProvider");
  return ctx;
}
