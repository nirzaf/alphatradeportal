import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import type { Product } from "@alphatrade/shared";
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
  decrease: (id: number, amount?: number) => void;
  setProductQty: (id: number, qty: number) => void;
  remove: (id: number) => void;
  clear: () => void;
  getProductQty: (id: number) => number;
};

const CartContext = createContext<CartContextType | null>(null);

export function CartProvider({
  products,
  children,
}: {
  products: Product[];
  children: React.ReactNode;
}) {
  const [cart, setCart] = useState<Record<number, number>>({});
  const productsById = useMemo(
    () => new Map(products.map((product) => [product.id, product])),
    [products],
  );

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
        const normalized = product ? normalizePurchaseQuantity(product, qty) : 0;
        if (normalized !== qty) changed = true;
        if (normalized > 0) next[Number(id)] = normalized;
      }
      return changed ? next : current;
    });
  }, [productsById]);

  const clear = useCallback(() => setCart({}), []);

  const remove = useCallback((id: number) => {
    setCart((current) => {
      if (!(id in current)) return current;
      const next = { ...current };
      delete next[id];
      return next;
    });
  }, []);

  const getProductQty = useCallback((id: number) => cart[id] || 0, [cart]);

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
      decrease,
      setProductQty,
      remove,
      clear,
      getProductQty,
    }),
    [cart, cartCount, cartTotal, add, decrease, setProductQty, remove, clear, getProductQty],
  );

  return <CartContext.Provider value={value}>{children}</CartContext.Provider>;
}

export function useCart() {
  const ctx = useContext(CartContext);
  if (!ctx) throw new Error("useCart must be used within CartProvider");
  return ctx;
}
