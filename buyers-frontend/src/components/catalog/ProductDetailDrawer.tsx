import { useEffect, useMemo, useState } from "react";
import type { Product } from "@alphatrade/shared";
import { Dialog, IconButton, localizeCategory, useLanguage } from "@alphatrade/shared";
import { useCart } from "@/contexts/CartContext";
import { ChevronLeft, ChevronRight, Maximize2, Minus, Plus, X } from "lucide-react";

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
  const [fullScreenOpen, setFullScreenOpen] = useState(false);
  useEffect(() => setSelectedImage(0), [p.id]);
  const currentImage = images[selectedImage];

  function showImage(offset: number) {
    if (!images.length) return;
    setSelectedImage(index => (index + offset + images.length) % images.length);
  }

  useEffect(() => {
    if (!fullScreenOpen) return;
    const handleKeyboard = (event: KeyboardEvent) => {
      if (event.key === "ArrowLeft") {
        event.preventDefault();
        showImage(-1);
      } else if (event.key === "ArrowRight") {
        event.preventDefault();
        showImage(1);
      }
    };
    document.addEventListener("keydown", handleKeyboard);
    return () => document.removeEventListener("keydown", handleKeyboard);
  }, [fullScreenOpen, images.length]);

  return (
    <Dialog variant="drawer" kicker={t("productDetails")} title={p.name} closeLabel={t("close")} onClose={onClose} className="productDetailDialog">
        <div className="drawerItems productDetailContent">
          <div className="productGallery">
            {currentImage ? <img className="productDetailImage" src={currentImage} alt={`${p.name} ${selectedImage + 1}`} width={720} height={520} /> : <div className="productDetailImage productImagePlaceholder" aria-hidden="true" />}
            {images.length > 1 && <><IconButton className="galleryArrow galleryPrevious" label={t("previousImage")} icon={<ChevronLeft />} onClick={() => showImage(-1)} /><IconButton className="galleryArrow galleryNext" label={t("nextImage")} icon={<ChevronRight />} onClick={() => showImage(1)} /></>}
            {currentImage && <IconButton className="galleryFullscreen" label={`${t("viewFullScreen")}: ${p.name}`} icon={<Maximize2 size={17} />} onClick={() => setFullScreenOpen(true)} />}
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
              <IconButton className="stepperControl" label={t("decreaseProductAction", { name: p.name })} icon={<Minus size={16} />} onClick={() => decrease(p.id)} />
              <b>{formatNumber(getProductQty(p.id))}</b>
              <IconButton className="stepperControl" label={t("increaseProductAction", { name: p.name })} icon={<Plus size={16} />} onClick={() => add(p.id)} />
            </div>
          ) : (
            <button onClick={() => add(p.id)}>{t("addToCart")}</button>
          )}
        </div>
        {fullScreenOpen && <Dialog title={p.name} kicker={t("productImage")} closeLabel={t("closeFullScreen")} onClose={() => setFullScreenOpen(false)} className="fullScreenViewer">
          <div className="fullScreenGallery">
            <div className="fullScreenStage">
              {currentImage ? <img src={currentImage} alt={`${p.name} ${selectedImage + 1}`} width={1400} height={1400} /> : <div className="productImagePlaceholder" aria-hidden="true" />}
              {images.length > 1 && <><IconButton className="galleryArrow galleryPrevious" label={t("previousImage")} icon={<ChevronLeft />} onClick={() => showImage(-1)} /><IconButton className="galleryArrow galleryNext" label={t("nextImage")} icon={<ChevronRight />} onClick={() => showImage(1)} /></>}
            </div>
            <div className="fullScreenToolbar"><span aria-live="polite">{t("imageCount", { current: selectedImage + 1, total: images.length })}</span><IconButton label={t("closeFullScreen")} icon={<X size={16} />} onClick={() => setFullScreenOpen(false)} /></div>
            {images.length > 1 && <div className="productThumbnails" role="list" aria-label={t("productImages")}>{images.map((image, index) => <button key={image} type="button" role="listitem" className={selectedImage === index ? "active" : ""} aria-label={t("productImageNumber", { number: index + 1 })} aria-current={selectedImage === index ? "true" : undefined} onClick={() => setSelectedImage(index)}><img src={image} alt="" width={72} height={72} /></button>)}</div>}
          </div>
        </Dialog>}
    </Dialog>
  );
}
