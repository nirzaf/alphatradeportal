import type { Product } from "@/types";
import { useCart } from "@/contexts/CartContext";
import { ChevronRight, Minus, Plus, ShoppingCart, X } from "lucide-react";
import { submitOrder } from "@/api/orders";

const money = (n: number) => `Rs. ${n.toLocaleString("en-LK", { minimumFractionDigits: 2 })}`;

type Props = {
  products: Product[];
  onClose: () => void;
  showToast: (msg: string) => void;
};

export default function CartDrawer({ products, onClose, showToast }: Props) {
  const { items: cart, cartCount, cartTotal, add, decrease, clear } = useCart();

  async function handleSubmitOrder() {
    if (cartCount === 0) return;
    const orderItems = Object.entries(cart).map(([id, qty]) => ({
      product_id: Number(id),
      quantity: qty,
    }));
    try {
      const res = await submitOrder(orderItems);
      clear();
      onClose();
      showToast(`Order #${res.order_number} submitted successfully!`);
    } catch {
      showToast("Failed to submit order. Please try again.");
    }
  }

  return (
    <>
      <div className="scrim" onClick={onClose} />
      <aside className="cartDrawer">
        <div className="drawerHead">
          <div><span>YOUR ORDER</span><h2>Shopping cart</h2></div>
          <button autoFocus onClick={onClose}><X /></button>
        </div>
        <div className="drawerItems">
          {cartCount === 0 ? (
            <div className="emptyCart"><ShoppingCart /><h3>Your cart is empty</h3><p>Add wholesale products to start an order.</p></div>
          ) : (
            Object.entries(cart).map(([id, qty]) => {
              const p = products.find(x => x.id === +id);
              if (!p) return null;
              return (
                <div className="drawerItem" key={id}>
                  <div className="thumb" style={{ backgroundImage: `url("${p.image}")` }} />
                  <div>
                    <h4>{p.name}</h4>
                    <small>{p.pack}</small>
                    <b>{money(p.price * qty)}</b>
                    <div className="stepper">
                      <button onClick={() => decrease(p.id)}><Minus size={14} /></button>
                      <b>{qty}</b>
                      <button onClick={() => add(p.id)}><Plus size={14} /></button>
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
        {cartCount > 0 && (
          <div className="drawerFoot">
            <div><span>Subtotal</span><b>{money(cartTotal)}</b></div>
            <p>Payment will be arranged separately after order submission.</p>
            <button onClick={handleSubmitOrder}>Submit Order <ChevronRight size={18} /></button>
          </div>
        )}
      </aside>
    </>
  );
}
