import { useEffect, useMemo, useState } from "react";
import { Dialog, isAbortError, useLanguage } from "@alphatrade/shared";
import type { ProductImageAsset } from "@alphatrade/shared";
import { getProductDetail } from "@/api/catalog";
import type { AdminProductDetail } from "@/api/catalog";
import {
  ArrowLeft,
  Boxes,
  Calendar,
  CheckCircle2,
  Edit3,
  Hash,
  Layers,
  Package,
  ShieldAlert,
  Tag,
} from "lucide-react";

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
    <Dialog
      kicker={t("productDetailReadOnly")}
      title={product?.name ?? t("productDetail")}
      closeLabel={t("close")}
      onClose={onClose}
      className="w-[min(880px,calc(100%-32px))] max-h-[min(90dvh,860px)]"
      headerActions={
        product ? (
          <button
            type="button"
            className="inline-flex items-center gap-1.5 min-h-[36px] px-3.5 rounded-xl bg-brand hover:bg-brand-dark active:bg-brand-dark text-white font-bold text-xs cursor-pointer transition-colors shadow-xs"
            onClick={() => onEdit(product)}
          >
            <Edit3 size={14} aria-hidden="true" />
            <span className="hidden sm:inline">{t("editProductActionLabel")}</span>
            <span className="sm:hidden">{t("edit")}</span>
          </button>
        ) : undefined
      }
    >
      {loading && (
        <div className="py-16 text-center space-y-3" role="status" aria-live="polite">
          <div className="size-12 rounded-2xl bg-brand-soft text-brand grid place-items-center mx-auto animate-pulse">
            <Package size={24} />
          </div>
          <strong className="block text-sm font-bold text-slate-700">{t("loadingProductDetail")}</strong>
          <p className="text-xs text-slate-400">{t("loading")}</p>
        </div>
      )}

      {!loading && error && (
        <div className="py-12 text-center space-y-4" role="alert">
          <div className="size-12 rounded-2xl bg-red-50 text-red-600 grid place-items-center mx-auto">
            <ShieldAlert size={24} />
          </div>
          <p className="text-sm text-red-600 font-bold">{error}</p>
          <button
            type="button"
            className="inline-flex items-center gap-1.5 min-h-[38px] px-4 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-bold text-xs cursor-pointer transition-colors"
            onClick={onClose}
          >
            <ArrowLeft size={15} aria-hidden="true" /> {t("backToCatalog")}
          </button>
        </div>
      )}

      {!loading && !error && !product && (
        <div className="py-12 text-center space-y-4" role="alert">
          <div className="size-12 rounded-2xl bg-slate-100 text-slate-400 grid place-items-center mx-auto">
            <Package size={24} />
          </div>
          <p className="text-sm text-slate-600 font-bold">{t("productNotFound")}</p>
          <button
            type="button"
            className="inline-flex items-center gap-1.5 min-h-[38px] px-4 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-bold text-xs cursor-pointer transition-colors"
            onClick={onClose}
          >
            <ArrowLeft size={15} aria-hidden="true" /> {t("backToCatalog")}
          </button>
        </div>
      )}

      {!loading && !error && product && (
        <div className="space-y-6">
          {/* Top Section: Media + Key Overview */}
          <section className="grid grid-cols-1 md:grid-cols-12 gap-6 items-start">
            {/* Gallery Column */}
            <div className="md:col-span-5 space-y-3">
              <div className="aspect-square rounded-2xl overflow-hidden bg-slate-50 border border-slate-200/90 shadow-2xs flex items-center justify-center p-2">
                {images[safeImageIndex] ? (
                  <img
                    src={images[safeImageIndex]}
                    alt={`${product.name} ${t("productImageNumber", { number: safeImageIndex + 1 })}`}
                    className="size-full object-contain"
                    width={420}
                    height={420}
                  />
                ) : (
                  <div className="flex flex-col items-center gap-2 text-slate-400">
                    <Package size={48} aria-hidden="true" />
                    <span className="text-xs font-semibold">{t("noImageUploaded")}</span>
                  </div>
                )}
              </div>

              {images.length > 1 && (
                <div className="flex items-center gap-2.5 overflow-x-auto pb-1.5 pt-0.5" aria-label={t("imageGallery")}>
                  {images.map((url, index) => (
                    <button
                      type="button"
                      className={`size-14 rounded-xl overflow-hidden border-2 shrink-0 cursor-pointer p-0.5 bg-white transition-all ${
                        index === safeImageIndex
                          ? "border-brand ring-2 ring-brand/20 shadow-2xs"
                          : "border-slate-200 hover:border-slate-300 opacity-75 hover:opacity-100"
                      }`}
                      key={url}
                      onClick={() => setSelectedImage(index)}
                      aria-label={t("productImageNumber", { number: index + 1 })}
                    >
                      <img src={url} alt="" className="size-full object-contain" width={56} height={56} />
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Overview Column */}
            <div className="md:col-span-7 space-y-4">
              <div>
                <div className="flex flex-wrap items-center gap-2 mb-2">
                  <span className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-extrabold border ${
                    product.active
                      ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                      : "bg-slate-100 text-slate-600 border-slate-200"
                  }`}>
                    {product.active ? <CheckCircle2 size={12} aria-hidden="true" /> : null}
                    {product.active ? t("active") : t("archived")}
                  </span>
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-slate-100 text-slate-700 border border-slate-200">
                    <Layers size={11} aria-hidden="true" />
                    {product.category}
                  </span>
                  {product.badge && (
                    <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-extrabold bg-brand-soft text-brand-dark border border-brand/20">
                      <Tag size={11} aria-hidden="true" />
                      {product.badge}
                    </span>
                  )}
                </div>

                <h3 className="font-display font-extrabold text-2xl text-slate-900 leading-snug">
                  {product.name}
                </h3>
                <p className="text-xs font-bold text-slate-500 font-mono mt-1">
                  SKU: {product.sku}
                </p>
              </div>

              {/* Highlight Cards */}
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                <div className="p-3.5 rounded-2xl border border-slate-200/90 bg-gradient-to-br from-slate-50/80 to-white shadow-2xs">
                  <span className="block text-[10px] font-extrabold uppercase tracking-wider text-slate-400">
                    {t("price")}
                  </span>
                  <strong className="block font-display font-extrabold text-lg text-slate-900 mt-0.5 tabular-nums">
                    {formatCurrency(product.price)}
                  </strong>
                  {product.oldPrice != null && (
                    <span className="block text-[11px] font-semibold text-slate-400 line-through tabular-nums mt-0.5">
                      {formatCurrency(product.oldPrice)}
                    </span>
                  )}
                </div>

                <div className="p-3.5 rounded-2xl border border-slate-200/90 bg-gradient-to-br from-slate-50/80 to-white shadow-2xs">
                  <span className="block text-[10px] font-extrabold uppercase tracking-wider text-slate-400">
                    {t("availableStock")}
                  </span>
                  <strong className="block font-display font-extrabold text-lg text-emerald-600 mt-0.5 tabular-nums">
                    {formatNumber(availableStock)}
                  </strong>
                  <span className="block text-[10px] font-semibold text-slate-500 mt-0.5">
                    {t("total")}: {formatNumber(product.stock)}
                  </span>
                </div>

                <div className="p-3.5 rounded-2xl border border-slate-200/90 bg-gradient-to-br from-slate-50/80 to-white shadow-2xs col-span-2 sm:col-span-1">
                  <span className="block text-[10px] font-extrabold uppercase tracking-wider text-slate-400">
                    {t("packSize")}
                  </span>
                  <strong className="block font-display font-bold text-sm text-slate-800 mt-1 leading-snug break-words">
                    {detailValue(product.pack)}
                  </strong>
                </div>
              </div>
            </div>
          </section>

          {/* Product Description */}
          <section className="space-y-2">
            <h4 className="font-display font-bold text-sm text-slate-900 flex items-center gap-2">
              <span>{t("productDescription")}</span>
            </h4>
            <div className="p-4 rounded-2xl border border-slate-200/90 bg-slate-50/60 text-xs text-slate-700 leading-relaxed">
              {product.description?.trim() || <span className="text-slate-400 italic">{t("noDescription")}</span>}
            </div>
          </section>

          {/* Comprehensive Specifications Grid */}
          <section className="space-y-2.5">
            <h4 className="font-display font-bold text-sm text-slate-900">
              {t("productDetails")}
            </h4>
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3 p-4 rounded-2xl border border-slate-200/90 bg-slate-50/40 text-xs">
              <div className="space-y-0.5">
                <span className="block text-[10px] font-bold uppercase tracking-wider text-slate-400">{t("sku")}</span>
                <span className="block font-mono font-bold text-slate-800">{product.sku}</span>
              </div>
              <div className="space-y-0.5">
                <span className="block text-[10px] font-bold uppercase tracking-wider text-slate-400">{t("category")}</span>
                <span className="block font-bold text-slate-800">{product.category}</span>
              </div>
              <div className="space-y-0.5">
                <span className="block text-[10px] font-bold uppercase tracking-wider text-slate-400">{t("packSize")}</span>
                <span className="block font-bold text-slate-800">{detailValue(product.pack)}</span>
              </div>
              <div className="space-y-0.5">
                <span className="block text-[10px] font-bold uppercase tracking-wider text-slate-400">{t("offerPrice")}</span>
                <span className="block font-bold text-slate-800 tabular-nums">
                  {product.oldPrice == null ? t("notProvided") : formatCurrency(product.oldPrice)}
                </span>
              </div>
              <div className="space-y-0.5">
                <span className="block text-[10px] font-bold uppercase tracking-wider text-slate-400">{t("stock")}</span>
                <span className="block font-bold text-slate-800 tabular-nums">{formatNumber(product.stock)}</span>
              </div>
              <div className="space-y-0.5">
                <span className="block text-[10px] font-bold uppercase tracking-wider text-slate-400">{t("availableStock")}</span>
                <span className="block font-bold text-emerald-700 tabular-nums">{formatNumber(availableStock)}</span>
              </div>
              <div className="space-y-0.5">
                <span className="block text-[10px] font-bold uppercase tracking-wider text-slate-400">{t("reservedStock")}</span>
                <span className="block font-bold text-slate-800 tabular-nums">{formatNumber(reservedStock)}</span>
              </div>
              <div className="space-y-0.5">
                <span className="block text-[10px] font-bold uppercase tracking-wider text-slate-400">{t("minimumOrder")}</span>
                <span className="block font-bold text-slate-800 tabular-nums">{formatNumber(product.min ?? 1)}</span>
              </div>
              <div className="space-y-0.5">
                <span className="block text-[10px] font-bold uppercase tracking-wider text-slate-400">{t("orderIncrement")}</span>
                <span className="block font-bold text-slate-800 tabular-nums">{formatNumber(product.increment ?? 1)}</span>
              </div>
              <div className="space-y-0.5">
                <span className="block text-[10px] font-bold uppercase tracking-wider text-slate-400">{t("maxQuantity")}</span>
                <span className="block font-bold text-slate-800 tabular-nums">
                  {product.maxQuantity == null ? t("notProvided") : formatNumber(product.maxQuantity)}
                </span>
              </div>
              <div className="space-y-0.5">
                <span className="block text-[10px] font-bold uppercase tracking-wider text-slate-400">{t("badge")}</span>
                <span className="block font-bold text-slate-800">{detailValue(product.badge)}</span>
              </div>
              <div className="space-y-0.5">
                <span className="block text-[10px] font-bold uppercase tracking-wider text-slate-400">{t("featuredRank")}</span>
                <span className="block font-bold text-slate-800 tabular-nums">{formatNumber(product.featuredRank ?? 100)}</span>
              </div>
              <div className="space-y-0.5">
                <span className="block text-[10px] font-bold uppercase tracking-wider text-slate-400">{t("createdAt")}</span>
                <span className="block font-medium text-slate-600">
                  {product.createdAt ? formatDate(product.createdAt) : t("notProvided")}
                </span>
              </div>
              <div className="space-y-0.5">
                <span className="block text-[10px] font-bold uppercase tracking-wider text-slate-400">{t("updatedAt")}</span>
                <span className="block font-medium text-slate-600">
                  {product.updatedAt ? formatDate(product.updatedAt) : t("notProvided")}
                </span>
              </div>
            </div>
          </section>

          {/* Bottom Action Footer */}
          <div className="flex items-center justify-between gap-3 pt-4 border-t border-slate-100">
            <button
              type="button"
              className="inline-flex items-center gap-1.5 min-h-[38px] px-4 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-bold text-xs cursor-pointer transition-colors"
              onClick={onClose}
            >
              <ArrowLeft size={15} aria-hidden="true" /> {t("backToCatalog")}
            </button>
            <button
              type="button"
              className="inline-flex items-center gap-1.5 min-h-[38px] px-4 rounded-xl bg-brand hover:bg-brand-dark active:bg-brand-dark text-white font-bold text-xs cursor-pointer transition-colors shadow-xs"
              onClick={() => onEdit(product)}
            >
              <Edit3 size={15} aria-hidden="true" /> {t("editProductActionLabel")}
            </button>
          </div>
        </div>
      )}
    </Dialog>
  );
}
