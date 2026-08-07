import { useEffect, useMemo, useState } from "react";
import type { Product } from "@alphatrade/shared";
import { Dialog, localizeCategory, useLanguage } from "@alphatrade/shared";
import { useCart } from "@/contexts/CartContext";
import { ChevronLeft, ChevronRight, Minus, Plus } from "lucide-react";

type Props = {
  product: Product;
  onClose: () => void;
};

export default function ProductDetailDrawer({ product: p, onClose }: Props) {
  const { add, decrease, getProductQty } = useCart();
  const { t, language, formatCurrency, formatNumber } = useLanguage();
  const images = useMemo(() => {
    const candidates = [...(p.images ?? []), ...(p.image ? [p.image] : [])];
    return Array.from(new Set(candidates.filter(Boolean)));
  }, [p.image, p.images]);
  const [selectedImage, setSelectedImage] = useState(0);
  useEffect(() => setSelectedImage(0), [p.id]);
  const currentImage = images[selectedImage];

  function showImage(offset: number) {
    setSelectedImage(index => (index + offset + images.length) % images.length);
  }

  return (
    <Dialog variant="drawer" kicker={t("productDetails")} title={p.name} closeLabel={t("close")} onClose={onClose} className="productDetailDialog">
        <div className="drawerItems productDetailContent">
          <div className="productGallery">
            {currentImage ? <img className="productDetailImage" src={currentImage} alt={`${p.name} ${selectedImage + 1}`} width={720} height={520} /> : <div className="productDetailImage productImagePlaceholder" aria-hidden="true" />}
            {images.length > 1 && <><button className="galleryArrow galleryPrevious" type="button" aria-label={t("previousImage")} onClick={() => showImage(-1)}><ChevronLeft aria-hidden="true" /></button><button className="galleryArrow galleryNext" type="button" aria-label={t("nextImage")} onClick={() => showImage(1)}><ChevronRight aria-hidden="true" /></button></>}
          </div>
          {images.length > 1 && <div className="productThumbnails" role="list" aria-label={t("productImages")}>{images.map((image, index) => <button key={image} type="button" role="listitem" className={selectedImage === index ? "active" : ""} aria-label={t("productImageNumber", { number: index + 1 })} aria-current={selectedImage === index ? "true" : undefined} onClick={() => setSelectedImage(index)}><img src={image} alt="" width={72} height={72} /></button>)}</div>}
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
