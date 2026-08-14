import { useState } from "react";
import type { Product } from "@alphatrade/shared";
import { useLanguage } from "@alphatrade/shared";
import { useCart } from "@/contexts/CartContext";
import { ChevronRight, Minus, Plus, ShoppingCart, Trash2 } from "lucide-react";
import { submitOrder } from "@/api/orders";
import { AsyncButton, Dialog, IconButton, useAsyncAction } from "@alphatrade/shared";

type Props = {
  products: Product[];
  onClose: () => void;
  showToast: (msg: string) => void;
};

export default function CartDrawer({ products, onClose, showToast }: Props) {
  const { items: cart, cartCount, cartTotal, add, decrease, remove, clear } = useCart();
  const { t, formatCurrency, formatNumber } = useLanguage();
  const submitAction = useAsyncAction();
  const [reviewOpen, setReviewOpen] = useState(false);

  const productCount = Object.keys(cart).length;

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

  function openReview() {
    if (cartCount > 0 && !submitAction.isPending) setReviewOpen(true);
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
                  <img className="thumb" src={p.image ?? ""} alt={p.name} width={82} height={82} loading="lazy" />
                  <div className="drawerItemContent">
                    <div className="drawerItemTitle"><h4 title={p.name}>{p.name}</h4><IconButton className="drawerRemoveButton" variant="danger" label={t("removeCartItemAction", { name: p.name })} icon={<Trash2 size={16} />} onClick={() => remove(p.id)} /></div>
                    <small>{p.pack}</small>
                    <div className="drawerItemControls"><b>{formatCurrency(p.price * qty)}</b><div className="stepper">
                      <IconButton className="stepperControl" label={t("decreaseProductAction", { name: p.name })} icon={<Minus size={14} />} onClick={() => decrease(p.id)} />
                      <b>{formatNumber(qty)}</b>
                      <IconButton className="stepperControl" label={t("increaseProductAction", { name: p.name })} icon={<Plus size={14} />} onClick={() => add(p.id)} />
                    </div></div>
                  </div>
                </div>
              );
            })
          )}
        </div>
        {cartCount > 0 && (
          <div className="drawerFoot">
            <p className="cartSummary">{t("cartItemsSummary", { products: formatNumber(productCount), cases: formatNumber(cartCount) })}</p>
            <div><span>{t("subtotal")}</span><b>{formatCurrency(cartTotal)}</b></div>
            <p className="paymentNotice">{t("paymentSeparately")}</p>
            <AsyncButton className="drawerSubmitButton" type="button" pending={submitAction.isPending} pendingLabel={t("submitting")} onClick={openReview}>{t("submitOrder")} <ChevronRight size={18} aria-hidden="true" /></AsyncButton>
          </div>
        )}
        {reviewOpen && <Dialog title={t("reviewOrder")} kicker={t("yourOrder")} closeLabel={t("close")} onClose={() => setReviewOpen(false)} className="buyerOrderReview">
          <div className="buyerOrderReviewBody">
            <p>{t("reviewOrderDescription", { amount: formatCurrency(cartTotal) })}</p>
            <dl><div><dt>{t("products")}</dt><dd>{formatNumber(productCount)}</dd></div><div><dt>{t("cases")}</dt><dd>{formatNumber(cartCount)}</dd></div></dl>
            <p className="paymentNotice">{t("paymentSeparately")}</p>
            <div className="buyerOrderReviewActions"><button type="button" onClick={() => setReviewOpen(false)} disabled={submitAction.isPending}>{t("cancel")}</button><AsyncButton type="button" pending={submitAction.isPending} pendingLabel={t("submitting")} onClick={() => void handleSubmitOrder()}>{t("confirmSubmitOrder")}</AsyncButton></div>
          </div>
        </Dialog>}
    </Dialog>
  );
}
