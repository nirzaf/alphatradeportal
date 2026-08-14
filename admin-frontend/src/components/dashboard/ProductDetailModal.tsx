import { useEffect, useMemo, useState } from "react";
import { Dialog, useLanguage } from "@alphatrade/shared";
import type { ProductImageAsset } from "@alphatrade/shared";
import { getProductDetail } from "@/api/catalog";
import type { AdminProductDetail } from "@/api/catalog";
import { ArrowLeft, Edit3, Image as ImageIcon, Package } from "lucide-react";

type Props = {
  productId: number;
  onClose: () => void;
  onEdit: (product: AdminProductDetail) => void;
};

function imageUrlForAsset(asset: ProductImageAsset) {
  return asset.status === "approved" && asset.optimizedUrl ? asset.optimizedUrl : asset.originalUrl;
}

export default function ProductDetailModal({ productId, onClose, onEdit }: Props) {
  const { t, formatCurrency, formatNumber, formatDate } = useLanguage();
  const [product, setProduct] = useState<AdminProductDetail | null>(null);
  const [selectedImage, setSelectedImage] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    let current = true;
    setLoading(true);
    setError("");
    setProduct(null);
    setSelectedImage(0);
    void getProductDetail(productId, controller.signal)
      .then(response => {
        if (!current) return;
        setProduct(response);
      })
      .catch(reason => {
        if (!current || (reason instanceof DOMException && reason.name === "AbortError")) return;
        setError(reason instanceof Error ? reason.message : t("productDetailLoadFailed"));
      })
      .finally(() => {
        if (current) setLoading(false);
      });
    return () => {
      current = false;
      controller.abort();
    };
  }, [productId, t]);

  const images = useMemo(() => {
    if (!product) return [];
    const assets = [...(product.imageAssets ?? [])].sort((left, right) => left.position - right.position);
    const preferred = assets.map(imageUrlForAsset);
    return Array.from(new Set([
      ...preferred,
      ...(product.images ?? []),
      product.image,
    ].filter((url): url is string => Boolean(url))));
  }, [product]);

  const safeImageIndex = images.length ? Math.min(selectedImage, images.length - 1) : 0;
  const reservedStock = product?.reservedStock ?? 0;
  const availableStock = product ? product.stock - reservedStock : 0;

  function detailValue(value: string | number | null | undefined) {
    return value === null || value === undefined || value === "" ? t("notProvided") : String(value);
  }

  return (
    <Dialog className="productDetailModal" kicker={t("productDetailReadOnly")} title={product?.name ?? t("productDetail")} closeLabel={t("close")} onClose={onClose}>
      {loading && <div className="productDetailLoading" role="status" aria-live="polite"><span className="loadingSkeletonBlock" /><strong>{t("loadingProductDetail")}</strong></div>}
      {!loading && error && <div className="productDetailError" role="alert"><p>{error}</p><button type="button" className="secondaryAction" onClick={onClose}><ArrowLeft size={15} aria-hidden="true" /> {t("backToCatalog")}</button></div>}
      {!loading && !error && !product && <div className="productDetailError" role="alert"><p>{t("productNotFound")}</p><button type="button" className="secondaryAction" onClick={onClose}><ArrowLeft size={15} aria-hidden="true" /> {t("backToCatalog")}</button></div>}
      {!loading && !error && product && (
        <div className="productDetailContent">
          <div className="productDetailToolbar">
            <button type="button" className="secondaryAction" onClick={onClose}><ArrowLeft size={15} aria-hidden="true" /> {t("backToCatalog")}</button>
            <button type="button" className="catalogActions" onClick={() => onEdit(product)}><Edit3 size={15} aria-hidden="true" /> {t("editProductActionLabel")}</button>
          </div>
          <section className="productDetailHero" aria-labelledby="product-detail-overview">
            <div className="productDetailGallery">
              <div className="productDetailMainImage">
                {images[safeImageIndex] ? <img src={images[safeImageIndex]} alt={`${product.name} ${t("productImageNumber", { number: safeImageIndex + 1 })}`} width={420} height={420} /> : <Package size={48} aria-hidden="true" />}
              </div>
              {images.length > 1 && <div className="productDetailThumbnails" aria-label={t("imageGallery")}>{images.map((url, index) => <button type="button" className={index === safeImageIndex ? "selected" : ""} key={url} onClick={() => setSelectedImage(index)} aria-label={t("productImageNumber", { number: index + 1 })}><img src={url} alt="" width={64} height={64} /></button>)}</div>}
            </div>
            <div className="productDetailIdentity">
              <span className="dashEyebrow">{t("productDetailReadOnly")}</span>
              <h3 id="product-detail-overview">{product.name}</h3>
              <p className="productDetailSku">{product.sku}</p>
              <span className={`dataStatus ${product.active ? "active" : "disabled"}`}>{product.active ? t("active") : t("archived")}</span>
              <dl className="productDetailStats">
                <div><dt>{t("price")}</dt><dd>{formatCurrency(product.price)}</dd></div>
                <div><dt>{t("stock")}</dt><dd>{formatNumber(product.stock)}</dd></div>
                <div><dt>{t("category")}</dt><dd>{product.category}</dd></div>
              </dl>
            </div>
          </section>
          <section className="productDetailSection"><h3>{t("productDescription")}</h3><p className="productDescriptionBlock">{product.description?.trim() || t("noDescription")}</p></section>
          <section className="productDetailSection"><h3>{t("productDetails")}</h3><dl className="productDetailGrid">
            <div><dt>{t("sku")}</dt><dd>{product.sku}</dd></div>
            <div><dt>{t("category")}</dt><dd>{product.category}</dd></div>
            <div><dt>{t("packSize")}</dt><dd>{detailValue(product.pack)}</dd></div>
            <div><dt>{t("offerPrice")}</dt><dd>{product.oldPrice == null ? t("notProvided") : formatCurrency(product.oldPrice)}</dd></div>
            <div><dt>{t("reservedStock")}</dt><dd>{formatNumber(reservedStock)}</dd></div>
            <div><dt>{t("availableStock")}</dt><dd>{formatNumber(availableStock)}</dd></div>
            <div><dt>{t("minimumOrderLabel")}</dt><dd>{formatNumber(product.min ?? 1)}</dd></div>
            <div><dt>{t("orderIncrement")}</dt><dd>{formatNumber(product.increment ?? 1)}</dd></div>
            <div><dt>{t("maxQuantity")}</dt><dd>{product.maxQuantity == null ? t("notProvided") : formatNumber(product.maxQuantity)}</dd></div>
            <div><dt>{t("badge")}</dt><dd>{detailValue(product.badge)}</dd></div>
            <div><dt>{t("featuredRank")}</dt><dd>{formatNumber(product.featuredRank ?? 100)}</dd></div>
            <div><dt>{t("createdAt")}</dt><dd>{product.createdAt ? formatDate(product.createdAt) : t("notProvided")}</dd></div>
            <div><dt>{t("updatedAt")}</dt><dd>{product.updatedAt ? formatDate(product.updatedAt) : t("notProvided")}</dd></div>
          </dl></section>
          {!images.length && <div className="productDetailEmptyMedia"><ImageIcon size={18} aria-hidden="true" /> {t("notProvided")}</div>}
        </div>
      )}
    </Dialog>
  );
}
