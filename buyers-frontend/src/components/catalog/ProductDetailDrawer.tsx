import type { Product } from "@alphatrade/shared";
import { Dialog, localizeCategory, useLanguage } from "@alphatrade/shared";
import { useCart } from "@/contexts/CartContext";
import { Minus, Plus } from "lucide-react";

type Props = {
  product: Product;
  onClose: () => void;
};

export default function ProductDetailDrawer({ product: p, onClose }: Props) {
  const { add, decrease, getProductQty } = useCart();
  const { t, language, formatCurrency, formatNumber } = useLanguage();

  return (
    <Dialog variant="drawer" kicker={t("productDetails")} title={p.name} closeLabel={t("close")} onClose={onClose} className="productDetailDialog">
        <div className="drawerItems productDetailContent">
          <img className="productDetailImage" src={p.image ?? ""} alt="" width={720} height={520} />
          <div className="productDetailBody">
            <span className="productCategory">{localizeCategory(p.category, language)}</span>
            <h3>{p.name}</h3>
            <p className="productPack">{p.pack}</p>
            <div className="stock productDetailStock"><i /> {t("inStock")} - {formatNumber(p.stock)} {t("cases")}</div>
            <div className="productPriceCard">
              <div className="priceRow">
                <div><b>{formatCurrency(p.price)}</b>{p.oldPrice && <del>{formatCurrency(p.oldPrice)}</del>}<small>{t("perCase")}</small></div>
              </div>
              <small className="minimum">{t("minimumOrder", { count: formatNumber(p.min), unit: p.min === 1 ? t("case") : t("cases") })}</small>
            </div>
            <div className="productDescription">
              <h4>{t("productDescription")}</h4>
              <p>
                {t("productDescriptionText")}
              </p>
            </div>
          </div>
        </div>
        <div className="drawerFoot productDetailFoot">
          {getProductQty(p.id) ? (
            <div className="stepper productDetailStepper">
              <button aria-label={`${t("decrease")} ${p.name}`} onClick={() => decrease(p.id)}><Minus size={16} aria-hidden="true" /></button>
              <b>{formatNumber(getProductQty(p.id))}</b>
              <button aria-label={`${t("add")} ${p.name}`} onClick={() => add(p.id)}><Plus size={16} aria-hidden="true" /></button>
            </div>
          ) : (
            <button onClick={() => add(p.id)}>{t("addToCart")}</button>
          )}
        </div>
    </Dialog>
  );
}
