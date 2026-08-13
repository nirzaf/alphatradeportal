import { createContext, useCallback, useContext, useMemo, useState } from "react";
import type { Product } from "@alphatrade/shared";

type CartContextType = {
  items: Record<number, number>;
  cartCount: number;
  cartTotal: number;
  add: (id: number) => void;
  decrease: (id: number) => void;
  remove: (id: number) => void;
  clear: () => void;
  getProductQty: (id: number) => number;
};

const CartContext = createContext<CartContextType | null>(null);

export function CartProvider({ products, children }: { products: Product[]; children: React.ReactNode }) {
  const [cart, setCart] = useState<Record<number, number>>({});

  const add = useCallback((id: number) => {
    setCart(c => {
      const product = products.find(item => item.id === id);
      if (!product || (c[id] || 0) >= product.stock) return c;
      return { ...c, [id]: (c[id] || 0) + 1 };
    });
  }, [products]);

  const decrease = useCallback((id: number) => {
    setCart(c => {
      const next = { ...c };
      if ((next[id] || 0) <= 1) delete next[id];
      else next[id]--;
      return next;
    });
  }, []);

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
    <CartContext.Provider value={{ items: cart, cartCount, cartTotal, add, decrease, remove, clear, getProductQty }}>
      {children}
    </CartContext.Provider>
  );
}

export function useCart() {
  const ctx = useContext(CartContext);
  if (!ctx) throw new Error("useCart must be used within CartProvider");
  return ctx;
}
