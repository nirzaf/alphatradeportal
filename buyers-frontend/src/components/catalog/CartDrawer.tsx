import type { Product } from "@alphatrade/shared";
import { useLanguage } from "@alphatrade/shared";
import { useCart } from "@/contexts/CartContext";
import { ChevronRight, Minus, Plus, ShoppingCart } from "lucide-react";
import { submitOrder } from "@/api/orders";
import { AsyncButton, Dialog, useAsyncAction } from "@alphatrade/shared";

type Props = {
  products: Product[];
  onClose: () => void;
  showToast: (msg: string) => void;
};

export default function CartDrawer({ products, onClose, showToast }: Props) {
  const { items: cart, cartCount, cartTotal, add, decrease, clear } = useCart();
  const { t, formatCurrency, formatNumber } = useLanguage();
  const submitAction = useAsyncAction();

  async function handleSubmitOrder() {
    if (cartCount === 0 || submitAction.isPending) return;
    const orderItems = Object.entries(cart).map(([id, qty]) => ({
      product_id: Number(id),
      quantity: qty,
    }));
    try {
      const res = await submitAction.run(() => submitOrder(orderItems));
      if (!res) return;
      clear();
      onClose();
      showToast(t("orderSubmitted", { id: res.order_number }));
    } catch {
      showToast(t("orderFailed"));
    }
  }

  return (
    <Dialog variant="drawer" kicker={t("yourOrder")} title={t("shoppingCart")} closeLabel={t("close")} onClose={onClose} className="cartDialog">
        <div className="drawerItems">
          {cartCount === 0 ? (
            <div className="emptyCart"><ShoppingCart aria-hidden="true" /><h3>{t("cartEmpty")}</h3><p>{t("cartEmptyDesc")}</p></div>
          ) : (
            Object.entries(cart).map(([id, qty]) => {
              const p = products.find(x => x.id === +id);
              if (!p) return null;
              return (
                <div className="drawerItem" key={id}>
                  <img className="thumb" src={p.image ?? ""} alt="" width={82} height={82} loading="lazy" />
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
            <AsyncButton className="drawerSubmitButton" type="button" pending={submitAction.isPending} pendingLabel={t("submitting")} onClick={() => void handleSubmitOrder()}>{t("submitOrder")} <ChevronRight size={18} aria-hidden="true" /></AsyncButton>
          </div>
        )}
    </Dialog>
  );
}
