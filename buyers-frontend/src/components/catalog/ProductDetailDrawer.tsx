import type { Product } from "@alphatrade/shared";
import { localizeCategory, useLanguage } from "@alphatrade/shared";
import { useCart } from "@/contexts/CartContext";
import { Minus, Plus, X } from "lucide-react";

type Props = {
  product: Product;
  onClose: () => void;
};

export default function ProductDetailDrawer({ product: p, onClose }: Props) {
  const { add, decrease, getProductQty } = useCart();
  const { t, language, formatCurrency, formatNumber } = useLanguage();

  return (
    <>
      <div className="scrim" onClick={onClose} aria-hidden="true" />
      <aside className="cartDrawer productDetailDrawer">
        <div className="drawerHead">
          <div><span>{t("productDetails")}</span><h2>{p.name}</h2></div>
          <button aria-label={t("close")} onClick={onClose}><X /></button>
        </div>
        <div className="drawerItems" style={{ padding: 0 }}>
          <div style={{ height: 300, backgroundImage: `url("${p.image}")`, backgroundSize: "cover", backgroundPosition: "center" }} />
          <div style={{ padding: 26 }}>
            <span className="productCategory">{localizeCategory(p.category, language)}</span>
            <h3 style={{ fontSize: 22, margin: "8px 0" }}>{p.name}</h3>
            <p style={{ color: "#7e8999", margin: 0 }}>{p.pack}</p>
            <div className="stock" style={{ margin: "16px 0", fontSize: 12 }}><i /> {t("inStock")} - {formatNumber(p.stock)} {t("cases")}</div>
            <div style={{ background: "#f8f9fb", padding: 16, borderRadius: 8, margin: "20px 0" }}>
              <div className="priceRow" style={{ border: 0, padding: 0 }}>
                <div><b style={{ fontSize: 20 }}>{formatCurrency(p.price)}</b>{p.oldPrice && <del style={{ marginLeft: 8 }}>{formatCurrency(p.oldPrice)}</del>}<small style={{ marginLeft: 8 }}>{t("perCase")}</small></div>
              </div>
              <small className="minimum" style={{ marginTop: 10 }}>{t("minimumOrder", { count: formatNumber(p.min), unit: p.min === 1 ? t("case") : t("cases") })}</small>
            </div>
            <div>
              <h4 style={{ fontSize: 14, margin: "0 0 10px" }}>{t("productDescription")}</h4>
              <p style={{ fontSize: 12, color: "#687487", lineHeight: 1.6 }}>
                {t("productDescriptionText")}
              </p>
            </div>
          </div>
        </div>
        <div className="drawerFoot" style={{ display: "flex", gap: 10 }}>
          {getProductQty(p.id) ? (
            <div className="stepper" style={{ flex: 1, height: 46, background: "#fff" }}>
              <button aria-label={`${t("decrease")} ${p.name}`} style={{ flex: 1, height: "100%" }} onClick={() => decrease(p.id)}><Minus size={16} aria-hidden="true" /></button>
              <b style={{ fontSize: 14, flex: 1, textAlign: "center" }}>{formatNumber(getProductQty(p.id))}</b>
              <button aria-label={`${t("add")} ${p.name}`} style={{ flex: 1, height: "100%" }} onClick={() => add(p.id)}><Plus size={16} aria-hidden="true" /></button>
            </div>
          ) : (
            <button onClick={() => add(p.id)} style={{ flex: 1 }}>{t("addToCart")}</button>
          )}
        </div>
      </aside>
    </>
  );
}
