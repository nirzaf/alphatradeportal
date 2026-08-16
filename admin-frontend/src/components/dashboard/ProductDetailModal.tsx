import { useEffect, useMemo, useState } from "react";
import { Dialog, isAbortError, useLanguage } from "@alphatrade/shared";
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
        if (!current || isAbortError(reason, controller.signal)) return;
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
    <Dialog kicker={t("productDetailReadOnly")} title={product?.name ?? t("productDetail")} closeLabel={t("close")} onClose={onClose}>
      {loading && (
        <div className="py-12 text-center space-y-3" role="status" aria-live="polite">
          <div className="size-10 rounded-xl bg-slate-100 animate-pulse mx-auto" />
          <strong className="block text-xs font-bold text-slate-500">{t("loadingProductDetail")}</strong>
        </div>
      )}
      {!loading && error && (
        <div className="py-8 text-center space-y-4" role="alert">
          <p className="text-xs text-red-600 font-semibold">{error}</p>
          <button type="button" className="inline-flex items-center gap-1.5 min-h-[38px] px-4 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-bold text-xs cursor-pointer" onClick={onClose}>
            <ArrowLeft size={15} aria-hidden="true" /> {t("backToCatalog")}
          </button>
        </div>
      )}
      {!loading && !error && !product && (
        <div className="py-8 text-center space-y-4" role="alert">
          <p className="text-xs text-slate-500 font-semibold">{t("productNotFound")}</p>
          <button type="button" className="inline-flex items-center gap-1.5 min-h-[38px] px-4 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-bold text-xs cursor-pointer" onClick={onClose}>
            <ArrowLeft size={15} aria-hidden="true" /> {t("backToCatalog")}
          </button>
        </div>
      )}
      {!loading && !error && product && (
        <div className="space-y-6">
          <div className="flex items-center justify-between gap-3 pb-3 border-b border-slate-100">
            <button type="button" className="inline-flex items-center gap-1.5 min-h-[38px] px-4 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-bold text-xs cursor-pointer transition-colors" onClick={onClose}>
              <ArrowLeft size={15} aria-hidden="true" /> {t("backToCatalog")}
            </button>
            <button type="button" className="inline-flex items-center gap-1.5 min-h-[38px] px-4 rounded-xl bg-brand hover:bg-brand-dark text-white font-bold text-xs cursor-pointer transition-colors" onClick={() => onEdit(product)}>
              <Edit3 size={15} aria-hidden="true" /> {t("editProductActionLabel")}
            </button>
          </div>

          <section className="grid grid-cols-1 md:grid-cols-2 gap-6 items-start" aria-labelledby="product-detail-overview">
            <div className="space-y-3">
              <div className="aspect-square rounded-2xl overflow-hidden bg-slate-50 border border-slate-200 flex items-center justify-center">
                {images[safeImageIndex] ? (
                  <img src={images[safeImageIndex]} alt={`${product.name} ${t("productImageNumber", { number: safeImageIndex + 1 })}`} className="size-full object-contain" width={420} height={420} />
                ) : (
                  <Package size={48} className="text-slate-300" aria-hidden="true" />
                )}
              </div>
              {images.length > 1 && (
                <div className="flex items-center gap-2 overflow-x-auto pb-1" aria-label={t("imageGallery")}>
                  {images.map((url, index) => (
                    <button
                      type="button"
                      className={`size-14 rounded-xl overflow-hidden border-2 shrink-0 cursor-pointer transition-all ${index === safeImageIndex ? "border-brand ring-2 ring-brand/20" : "border-slate-200 hover:border-slate-300 opacity-70 hover:opacity-100"}`}
                      key={url}
                      onClick={() => setSelectedImage(index)}
                      aria-label={t("productImageNumber", { number: index + 1 })}
                    >
                      <img src={url} alt="" className="size-full object-cover" width={64} height={64} />
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="space-y-4">
              <div>
                <span className="block text-xs font-extrabold tracking-[0.14em] uppercase text-brand-dark mb-1">{t("productDetailReadOnly")}</span>
                <h3 id="product-detail-overview" className="font-display font-extrabold text-xl text-ink tracking-tight">{product.name}</h3>
                <p className="text-xs font-semibold text-slate-500 mt-0.5">{product.sku}</p>
                <div className="mt-2">
                  <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${product.active ? "bg-emerald-50 text-emerald-700 border-emerald-200" : "bg-slate-100 text-slate-600 border-slate-200"}`}>
                    {product.active ? t("active") : t("archived")}
                  </span>
                </div>
              </div>

              <dl className="grid grid-cols-3 gap-3 p-3.5 rounded-xl border border-slate-200 bg-slate-50/50">
                <div>
                  <dt className="text-[10px] font-bold uppercase tracking-wider text-slate-400">{t("price")}</dt>
                  <dd className="font-display font-extrabold text-base text-ink mt-0.5 tabular-nums">{formatCurrency(product.price)}</dd>
                </div>
                <div>
                  <dt className="text-[10px] font-bold uppercase tracking-wider text-slate-400">{t("stock")}</dt>
                  <dd className="font-display font-extrabold text-base text-ink mt-0.5 tabular-nums">{formatNumber(product.stock)}</dd>
                </div>
                <div>
                  <dt className="text-[10px] font-bold uppercase tracking-wider text-slate-400">{t("category")}</dt>
                  <dd className="text-xs font-bold text-ink mt-1 truncate">{product.category}</dd>
                </div>
              </dl>
            </div>
          </section>

          <section className="space-y-2">
            <h3 className="font-display font-bold text-sm text-ink">{t("productDescription")}</h3>
            <p className="p-4 rounded-xl border border-slate-200 bg-slate-50/50 text-xs text-slate-600 leading-relaxed">
              {product.description?.trim() || t("noDescription")}
            </p>
          </section>

          <section className="space-y-3">
            <h3 className="font-display font-bold text-sm text-ink">{t("productDetails")}</h3>
            <dl className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3 p-4 rounded-xl border border-slate-200 bg-slate-50/50 text-xs">
              <div><dt className="text-[10px] font-bold uppercase text-slate-400">{t("sku")}</dt><dd className="font-bold text-ink mt-0.5">{product.sku}</dd></div>
              <div><dt className="text-[10px] font-bold uppercase text-slate-400">{t("category")}</dt><dd className="font-bold text-ink mt-0.5">{product.category}</dd></div>
              <div><dt className="text-[10px] font-bold uppercase text-slate-400">{t("packSize")}</dt><dd className="font-bold text-ink mt-0.5">{detailValue(product.pack)}</dd></div>
              <div><dt className="text-[10px] font-bold uppercase text-slate-400">{t("offerPrice")}</dt><dd className="font-bold text-ink mt-0.5">{product.oldPrice == null ? t("notProvided") : formatCurrency(product.oldPrice)}</dd></div>
              <div><dt className="text-[10px] font-bold uppercase text-slate-400">{t("reservedStock")}</dt><dd className="font-bold text-ink mt-0.5 tabular-nums">{formatNumber(reservedStock)}</dd></div>
              <div><dt className="text-[10px] font-bold uppercase text-slate-400">{t("availableStock")}</dt><dd className="font-bold text-ink mt-0.5 tabular-nums">{formatNumber(availableStock)}</dd></div>
              <div><dt className="text-[10px] font-bold uppercase text-slate-400">{t("minimumOrderLabel")}</dt><dd className="font-bold text-ink mt-0.5 tabular-nums">{formatNumber(product.min ?? 1)}</dd></div>
              <div><dt className="text-[10px] font-bold uppercase text-slate-400">{t("orderIncrement")}</dt><dd className="font-bold text-ink mt-0.5 tabular-nums">{formatNumber(product.increment ?? 1)}</dd></div>
              <div><dt className="text-[10px] font-bold uppercase text-slate-400">{t("maxQuantity")}</dt><dd className="font-bold text-ink mt-0.5 tabular-nums">{product.maxQuantity == null ? t("notProvided") : formatNumber(product.maxQuantity)}</dd></div>
              <div><dt className="text-[10px] font-bold uppercase text-slate-400">{t("badge")}</dt><dd className="font-bold text-ink mt-0.5">{detailValue(product.badge)}</dd></div>
              <div><dt className="text-[10px] font-bold uppercase text-slate-400">{t("featuredRank")}</dt><dd className="font-bold text-ink mt-0.5 tabular-nums">{formatNumber(product.featuredRank ?? 100)}</dd></div>
              <div><dt className="text-[10px] font-bold uppercase text-slate-400">{t("createdAt")}</dt><dd className="font-bold text-ink mt-0.5">{product.createdAt ? formatDate(product.createdAt) : t("notProvided")}</dd></div>
              <div><dt className="text-[10px] font-bold uppercase text-slate-400">{t("updatedAt")}</dt><dd className="font-bold text-ink mt-0.5">{product.updatedAt ? formatDate(product.updatedAt) : t("notProvided")}</dd></div>
            </dl>
          </section>
        </div>
      )}
    </Dialog>
  );
}
