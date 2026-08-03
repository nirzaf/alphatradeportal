import type { Product } from "@/types";
import { useLanguage } from "@/i18n";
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
  const { t, formatCurrency, formatNumber } = useLanguage();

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
      showToast(t("orderSubmitted", { id: res.order_number }));
    } catch {
      showToast(t("orderFailed"));
    }
  }

  return (
    <>
      <div className="scrim" onClick={onClose} aria-hidden="true" />
      <aside className="cartDrawer">
        <div className="drawerHead">
          <div><span>{t("yourOrder")}</span><h2>{t("shoppingCart")}</h2></div>
          <button aria-label={t("close")} onClick={onClose}><X /></button>
        </div>
        <div className="drawerItems">
          {cartCount === 0 ? (
            <div className="emptyCart"><ShoppingCart aria-hidden="true" /><h3>{t("cartEmpty")}</h3><p>{t("cartEmptyDesc")}</p></div>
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
                    <b>{formatCurrency(p.price * qty)}</b>
                    <div className="stepper">
                      <button aria-label={`${t("decrease")} ${p.name}`} onClick={() => decrease(p.id)}><Minus size={14} aria-hidden="true" /></button>
                      <b>{formatNumber(qty)}</b>
                      <button aria-label={`${t("add")} ${p.name}`} onClick={() => add(p.id)}><Plus size={14} aria-hidden="true" /></button>
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
        {cartCount > 0 && (
          <div className="drawerFoot">
            <div><span>{t("subtotal")}</span><b>{formatCurrency(cartTotal)}</b></div>
            <p>{t("paymentSeparately")}</p>
            <button onClick={handleSubmitOrder}>{t("submitOrder")} <ChevronRight size={18} aria-hidden="true" /></button>
          </div>
        )}
      </aside>
    </>
  );
}
