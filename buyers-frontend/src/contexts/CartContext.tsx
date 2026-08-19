import { createContext, useCallback, useContext, useMemo, useState } from "react";
import type { Product } from "@alphatrade/shared";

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

export function CartProvider({ products, children }: { products: Product[]; children: React.ReactNode }) {
  const [cart, setCart] = useState<Record<number, number>>({});

  const add = useCallback((id: number, amount: number = 1) => {
    setCart(c => {
      const product = products.find(item => item.id === id);
      const isOutOfStock = !product || product.inStock === false || (product.stock != null && product.stock <= 0);
      if (!product || isOutOfStock) return c;
      const current = c[id] || 0;
      const maxAllowed = product.stock != null ? product.stock : (product.maxQuantity ?? 99999);
      const nextQty = Math.min(current + amount, maxAllowed);
      return { ...c, [id]: nextQty };
    });
  }, [products]);

  const decrease = useCallback((id: number, amount: number = 1) => {
    setCart(c => {
      const next = { ...c };
      const current = next[id] || 0;
      if (current <= amount) delete next[id];
      else next[id] = current - amount;
      return next;
    });
  }, []);

  const setProductQty = useCallback((id: number, qty: number) => {
    setCart(c => {
      const product = products.find(item => item.id === id);
      if (!product) return c;
      if (qty <= 0) {
        const next = { ...c };
        delete next[id];
        return next;
      }
      const maxAllowed = product.stock != null ? product.stock : (product.maxQuantity ?? 99999);
      const clamped = Math.min(qty, maxAllowed);
      return { ...c, [id]: clamped };
    });
  }, [products]);

  const clear = useCallback(() => setCart({}), []);

  const remove = useCallback((id: number) => {
    setCart(current => {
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
      (sum, [id, qty]) => sum + (products.find(p => p.id === +id)?.price || 0) * qty,
      0
    );
    return { cartCount: count, cartTotal: total };
  }, [cart, products]);

  return (
    <CartContext.Provider value={{ items: cart, cartCount, cartTotal, add, decrease, setProductQty, remove, clear, getProductQty }}>
      {children}
    </CartContext.Provider>
  );
}

export function useCart() {
  const ctx = useContext(CartContext);
  if (!ctx) throw new Error("useCart must be used within CartProvider");
  return ctx;
}
