import { PermissionGate } from "@alphatrade/shared";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Dialog,
  IconButton,
  localizeCategory,
  sellingUnitLabel,
  useLanguage,
} from "@alphatrade/shared";
import type { ProductImageAsset } from "@alphatrade/shared";
import type { AdminProductDetail } from "@/api/catalog";
import { useAdminProduct } from "@/hooks/useAdminData";
import {
  ArrowLeft,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Copy,
  Edit3,
  FileText,
  Hash,
  Layers,
  Package,
  ShieldAlert,
  Sparkles,
  Tag,
  TrendingDown,
} from "lucide-react";

export type ImageReviewIntent = "approve" | "reject";

export type ImageReviewContext = {
  imageId: number;
  intent?: ImageReviewIntent;
};

type Props = {
  productId: number;
  onClose: () => void;
  onEdit: (product: AdminProductDetail, review: ImageReviewContext | null) => void;
  review: ImageReviewContext | null;
};

function imageUrlForAsset(asset: ProductImageAsset) {
  return asset.status === "approved" && asset.optimizedUrl ? asset.optimizedUrl : asset.originalUrl;
}

export default function ProductDetailModal({ productId, onClose, onEdit, review }: Props) {
  const { t, language, formatCurrency, formatNumber, formatDate } = useLanguage();
  const productQuery = useAdminProduct(productId);
  const product = productQuery.data ?? null;
  const [selectedImage, setSelectedImage] = useState(0);
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const [copiedSku, setCopiedSku] = useState(false);
  const [copyError, setCopyError] = useState("");
  const manualSkuRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (copyError) manualSkuRef.current?.focus();
  }, [copyError]);
  const loading = productQuery.isPending;
  const error = productQuery.error instanceof Error ? productQuery.error.message : "";
  const reviewOpened = useRef<string | null>(null);

  const images = useMemo(() => {
    if (!product) return [];
    const assets = [...(product.imageAssets ?? [])].sort(
      (left, right) => left.position - right.position,
    );
    const preferred = assets.map(imageUrlForAsset);
    return Array.from(
      new Set(
        [...preferred, ...(product.images ?? []), product.image].filter((url): url is string =>
          Boolean(url),
        ),
      ),
    );
  }, [product]);

  useEffect(() => setSelectedImage(0), [productId]);

  useEffect(() => {
    if (!review || !product) return;
    if (review.intent) {
      const reviewKey = `${productId}:${review.imageId}:${review.intent}`;
      if (reviewOpened.current === reviewKey) return;
      reviewOpened.current = reviewKey;
      onEdit(product, review as ImageReviewContext & { intent: ImageReviewIntent });
      return;
    }
    const requested = product.imageAssets?.find((asset) => asset.imageId === review.imageId);
    if (!requested) return;
    const requestedUrl = imageUrlForAsset(requested);
    const requestedIndex = images.indexOf(requestedUrl);
    if (requestedIndex >= 0) setSelectedImage(requestedIndex);
  }, [images, onEdit, product, productId, review]);

  const safeImageIndex = images.length ? Math.min(selectedImage, images.length - 1) : 0;
  const currentImage = images[safeImageIndex];
  const requestedImageUnavailable = Boolean(
    review && product && !product.imageAssets?.some((asset) => asset.imageId === review.imageId),
  );
  const reservedStock = product?.reservedStock ?? 0;
  const availableStock = product ? Math.max(0, product.stock - reservedStock) : 0;

  const showImage = useCallback(
    (offset: number) => {
      if (!images.length) return;
      setSelectedImage((index) => (index + offset + images.length) % images.length);
    },
    [images.length],
  );

  // Keyboard navigation for image lightbox
  useEffect(() => {
    if (!lightboxOpen) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "ArrowLeft") {
        e.preventDefault();
        showImage(-1);
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        showImage(1);
      } else if (e.key === "Escape") {
        e.preventDefault();
        setLightboxOpen(false);
      }
    };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [lightboxOpen, showImage]);

  async function handleCopySku() {
    if (!product?.sku) return;
    setCopiedSku(false);
    try {
      setCopyError("");
      await navigator.clipboard.writeText(product.sku);
      setCopiedSku(true);
      setTimeout(() => setCopiedSku(false), 2000);
    } catch {
      setCopyError(t("catalogCopyFailed"));
    }
  }

  function detailValue(value: string | number | null | undefined) {
    return value === null || value === undefined || value === "" ? t("notProvided") : String(value);
  }

  const discountPercent = product?.discountPercent ?? null;

  const stockStatus = useMemo(() => {
    if (!product) return null;
    if (availableStock <= 0) {
      return { label: t("outOfStock"), color: "bg-red-50 text-red-700 border-red-200" };
    }
    const lowThreshold = product.lowStockThreshold ?? 10;
    if (availableStock <= lowThreshold) {
      return { label: t("lowStock"), color: "bg-amber-50 text-amber-700 border-amber-200" };
    }
    return { label: t("inStock"), color: "bg-emerald-50 text-emerald-700 border-emerald-200" };
  }, [product, availableStock, t]);

  return (
    <>
      <Dialog
        kicker={t("productDetailReadOnly")}
        title={product?.name ?? t("productDetail")}
        closeLabel={t("close")}
        onClose={onClose}
        className="w-[min(960px,calc(100%-32px))] max-h-[min(92dvh,880px)]"
        headerActions={
          product ? (
            <PermissionGate
              anyOf={[
                "catalog.write",
                "catalog.prices.write",
                "inventory.adjust",
                "inventory.alerts.manage",
                "media.write",
              ]}
            >
              <button
                type="button"
                className="inline-flex items-center gap-1.5 min-h-11 px-3.5 rounded-xl bg-brand hover:bg-brand-dark active:bg-brand-dark text-white font-bold text-xs cursor-pointer transition-colors shadow-xs"
                onClick={() => onEdit(product, null)}
              >
                <Edit3 size={14} aria-hidden="true" />
                <span className="hidden sm:inline">{t("editProductActionLabel")}</span>
                <span className="sm:hidden">{t("edit")}</span>
              </button>
            </PermissionGate>
          ) : undefined
        }
      >
        {copyError && product && (
          <div className="space-y-2">
            <p role="alert">{copyError}</p>
            <input
              ref={manualSkuRef}
              aria-label={t("sku")}
              className="min-h-11 rounded-lg border px-2"
              readOnly
              value={product.sku}
              onFocus={(event) => event.currentTarget.select()}
            />
          </div>
        )}
        {loading && (
          <div className="py-16 text-center space-y-3" role="status" aria-live="polite">
            <div className="size-12 rounded-2xl bg-brand-soft text-brand grid place-items-center mx-auto animate-pulse">
              <Package size={24} />
            </div>
            <strong className="block text-sm font-bold text-slate-700">
              {t("loadingProductDetail")}
            </strong>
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
              className="inline-flex items-center gap-1.5 min-h-11 px-4 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-bold text-xs cursor-pointer transition-colors"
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
              className="inline-flex items-center gap-1.5 min-h-11 px-4 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-bold text-xs cursor-pointer transition-colors"
              onClick={onClose}
            >
              <ArrowLeft size={15} aria-hidden="true" /> {t("backToCatalog")}
            </button>
          </div>
        )}

        {!loading && !error && product && (
          <div className="space-y-6">
            {requestedImageUnavailable && (
              <p
                className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900"
                role="status"
              >
                {t("notificationImageUnavailable", { id: review?.imageId ?? "" })}
              </p>
            )}
            {/* Top Metadata Badges Strip */}
            <div className="flex flex-wrap items-center justify-between gap-2.5 pb-3 border-b border-slate-100">
              <div className="flex flex-wrap items-center gap-2">
                {/* SKU with Copy Pill */}
                <button
                  type="button"
                  onClick={handleCopySku}
                  title={t("copySku")}
                  aria-label={`${t("copySku")}: ${product.sku}`}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200/80 text-slate-800 text-xs font-mono font-bold cursor-pointer transition-colors group"
                >
                  <Hash
                    size={12}
                    className="text-slate-400 group-hover:text-slate-600"
                    aria-hidden="true"
                  />
                  <span>{product.sku}</span>
                  {copiedSku ? (
                    <Check size={12} className="text-emerald-600" aria-hidden="true" />
                  ) : (
                    <Copy
                      size={11}
                      className="text-slate-400 group-hover:text-slate-600"
                      aria-hidden="true"
                    />
                  )}
                </button>
                {copiedSku && <span role="status">{t("skuCopied")}</span>}

                {/* Category Pill */}
                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-100 text-slate-700 text-xs font-semibold">
                  <Layers size={12} className="text-slate-400" aria-hidden="true" />
                  {localizeCategory(product.category, language)}
                </span>

                {/* Promotional Badge if present */}
                {product.badge && (
                  <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-brand-soft text-brand-dark text-xs font-bold border border-brand/20">
                    <Sparkles size={12} aria-hidden="true" />
                    {product.badge}
                  </span>
                )}
              </div>

              {/* Status & Featured Rank */}
              <div className="flex items-center gap-2">
                {product.featuredRank != null && product.featuredRank < 100 && (
                  <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-50 text-amber-800 text-xs font-bold border border-amber-200">
                    <Tag size={11} aria-hidden="true" />
                    {t("featuredRank")}: {product.featuredRank}
                  </span>
                )}

                <span
                  className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold border ${
                    product.active
                      ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                      : "bg-slate-100 text-slate-600 border-slate-200"
                  }`}
                >
                  <span
                    className={`size-1.5 rounded-full ${product.active ? "bg-emerald-500" : "bg-slate-400"}`}
                  />
                  {product.active ? t("active") : t("archived")}
                </span>
              </div>
            </div>

            {/* Main Product Showcase Section */}
            <div className="grid grid-cols-1 md:grid-cols-12 gap-6 items-start">
              {/* Media Gallery Showcase */}
              <div className="md:col-span-5 space-y-3">
                <div className="relative aspect-4/3 sm:aspect-square rounded-2xl overflow-hidden bg-slate-100 border border-slate-200/90 shadow-2xs flex items-center justify-center p-2 group">
                  {currentImage ? (
                    <>
                      <button
                        type="button"
                        className="size-full rounded-xl cursor-zoom-in focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-brand focus-visible:ring-offset-2"
                        aria-label={t("viewFullScreen")}
                        onClick={() => setLightboxOpen(true)}
                      >
                        <img
                          src={currentImage}
                          alt={`${product.name} ${safeImageIndex + 1}`}
                          className="size-full object-contain transition-transform duration-200 group-hover:scale-[1.02]"
                          width={420}
                          height={420}
                        />
                      </button>
                      {images.length > 1 && (
                        <>
                          <IconButton
                            className="absolute left-2 top-1/2 -translate-y-1/2 size-11 rounded-full bg-white/90 hover:bg-white text-slate-700 shadow-xs grid place-items-center cursor-pointer transition-colors"
                            label={t("previousImage")}
                            icon={<ChevronLeft size={16} />}
                            onClick={() => showImage(-1)}
                          />
                          <IconButton
                            className="absolute right-2 top-1/2 -translate-y-1/2 size-11 rounded-full bg-white/90 hover:bg-white text-slate-700 shadow-xs grid place-items-center cursor-pointer transition-colors"
                            label={t("nextImage")}
                            icon={<ChevronRight size={16} />}
                            onClick={() => showImage(1)}
                          />
                        </>
                      )}
                      <span className="absolute top-2.5 left-2.5 px-2 py-0.5 rounded-md bg-black/60 text-white text-[11px] font-mono font-medium backdrop-blur-xs">
                        {safeImageIndex + 1} / {images.length}
                      </span>
                    </>
                  ) : (
                    <div className="flex flex-col items-center gap-2 text-slate-400 py-10">
                      <Package size={48} aria-hidden="true" />
                      <span className="text-xs font-semibold">{t("noImageUploaded")}</span>
                    </div>
                  )}
                </div>

                {/* Thumbnails */}
                {images.length > 1 && (
                  <div
                    className="flex items-center gap-2 overflow-x-auto pb-1"
                    aria-label={t("imageGallery")}
                  >
                    {images.map((url, index) => (
                      <button
                        type="button"
                        key={url}
                        className={`size-14 rounded-xl overflow-hidden border-2 shrink-0 cursor-pointer p-0.5 bg-white transition-[border-color,box-shadow,opacity] ${
                          index === safeImageIndex
                            ? "border-brand ring-2 ring-brand/20 shadow-xs"
                            : "border-slate-200 hover:border-slate-300 opacity-75 hover:opacity-100"
                        }`}
                        onClick={() => setSelectedImage(index)}
                        aria-label={t("productImageNumber", { number: index + 1 })}
                      >
                        <img
                          src={url}
                          alt=""
                          className="size-full object-contain"
                          width={56}
                          height={56}
                        />
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* Bento Cards: Commercials, Inventory, Rules */}
              <div className="md:col-span-7 space-y-4">
                {/* Product Name Title */}
                <div>
                  <h3 className="font-display font-extrabold text-2xl text-slate-900 leading-tight">
                    {product.name}
                  </h3>
                  <p className="text-xs font-medium text-slate-500 mt-1">
                    {detailValue(product.pack)}
                  </p>
                </div>

                {/* Pricing & Commercials Card */}
                <div className="p-4 rounded-2xl border border-slate-200/90 bg-gradient-to-br from-slate-50/90 via-white to-red-50/20 shadow-2xs">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <span className="block text-[10px] font-extrabold uppercase tracking-wider text-slate-400">
                        {t("price")}
                      </span>
                      <div className="flex items-baseline gap-2.5 mt-0.5 flex-wrap">
                        <strong className="font-display font-extrabold text-2xl text-slate-900 tabular-nums">
                          {formatCurrency(product.price)}
                        </strong>
                        {product.oldPrice != null && (
                          <span className="text-sm font-bold text-slate-400 line-through tabular-nums">
                            {formatCurrency(product.oldPrice)}
                          </span>
                        )}
                        <span className="text-xs font-semibold text-slate-500">
                          /{" "}
                          {sellingUnitLabel(
                            product.priceUnit,
                            product.piecesPerUnit,
                            product.customUnitLabel,
                            t,
                            formatNumber,
                          )}
                        </span>
                      </div>
                    </div>

                    {discountPercent != null && (
                      <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-extrabold bg-red-100 text-red-700 border border-red-200">
                        <TrendingDown size={13} />
                        {t("discountPercentage", { percent: discountPercent })}
                      </span>
                    )}
                  </div>
                </div>

                {/* Live Stock & Inventory Card */}
                <div className="p-4 rounded-2xl border border-slate-200/90 bg-gradient-to-br from-slate-50/90 via-white to-emerald-50/20 shadow-2xs space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10px] font-extrabold uppercase tracking-wider text-slate-400">
                      {t("inventoryStatus")}
                    </span>
                    {stockStatus && (
                      <span
                        className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${stockStatus.color}`}
                      >
                        <CheckCircle2 size={11} />
                        {stockStatus.label}
                      </span>
                    )}
                  </div>

                  <div className="grid grid-cols-3 gap-3">
                    <div className="p-2.5 rounded-xl bg-white border border-slate-200/80">
                      <span className="block text-[10px] font-bold uppercase text-slate-400">
                        {t("availableStock")}
                      </span>
                      <strong className="block font-display font-extrabold text-lg text-emerald-600 mt-0.5 tabular-nums">
                        {formatNumber(availableStock)}
                      </strong>
                    </div>
                    <div className="p-2.5 rounded-xl bg-white border border-slate-200/80">
                      <span className="block text-[10px] font-bold uppercase text-slate-400">
                        {t("reservedStock")}
                      </span>
                      <strong className="block font-display font-extrabold text-lg text-slate-700 mt-0.5 tabular-nums">
                        {formatNumber(reservedStock)}
                      </strong>
                    </div>
                    <div className="p-2.5 rounded-xl bg-white border border-slate-200/80">
                      <span className="block text-[10px] font-bold uppercase text-slate-400">
                        {t("total")}
                      </span>
                      <strong className="block font-display font-extrabold text-lg text-slate-900 mt-0.5 tabular-nums">
                        {formatNumber(product.stock)}
                      </strong>
                    </div>
                  </div>
                </div>

                {/* Ordering Constraints Card */}
                <div className="p-4 rounded-2xl border border-slate-200/90 bg-slate-50/60 shadow-2xs">
                  <span className="block text-[10px] font-extrabold uppercase tracking-wider text-slate-400 mb-2">
                    {t("orderingRules")}
                  </span>
                  <div className="grid grid-cols-3 gap-3 text-xs">
                    <div>
                      <span className="block text-[10px] font-bold text-slate-500">
                        {t("minimumOrder")}
                      </span>
                      <span className="block font-bold text-slate-800 tabular-nums mt-0.5">
                        {formatNumber(product.min ?? 1)}
                      </span>
                    </div>
                    <div>
                      <span className="block text-[10px] font-bold text-slate-500">
                        {t("orderIncrement")}
                      </span>
                      <span className="block font-bold text-slate-800 tabular-nums mt-0.5">
                        {formatNumber(product.increment ?? 1)}
                      </span>
                    </div>
                    <div>
                      <span className="block text-[10px] font-bold text-slate-500">
                        {t("maxQuantity")}
                      </span>
                      <span className="block font-bold text-slate-800 tabular-nums mt-0.5">
                        {product.maxQuantity != null
                          ? formatNumber(product.maxQuantity)
                          : t("noLimit")}
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* Product Description Section */}
            <div className="space-y-2">
              <h4 className="font-display font-bold text-sm text-slate-900 flex items-center gap-1.5">
                <FileText size={15} className="text-slate-400" />
                <span>{t("productDescription")}</span>
              </h4>
              <div className="p-4 rounded-2xl border border-slate-200/90 bg-slate-50/50 text-xs text-slate-700 leading-relaxed min-h-[60px]">
                {product.description?.trim() ? (
                  <p className="whitespace-pre-line">{product.description.trim()}</p>
                ) : (
                  <span className="text-slate-400 italic">{t("noDescription")}</span>
                )}
              </div>
            </div>

            {/* Comprehensive Specifications & Audit Grid */}
            <div className="space-y-2.5">
              <h4 className="font-display font-bold text-sm text-slate-900">
                {t("productDetails")}
              </h4>
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3 p-4 rounded-2xl border border-slate-200/90 bg-slate-50/40 text-xs">
                <div className="space-y-0.5">
                  <span className="block text-[10px] font-bold uppercase tracking-wider text-slate-400">
                    {t("sku")}
                  </span>
                  <span className="block font-mono font-bold text-slate-800">{product.sku}</span>
                </div>
                <div className="space-y-0.5">
                  <span className="block text-[10px] font-bold uppercase tracking-wider text-slate-400">
                    {t("category")}
                  </span>
                  <span className="block font-bold text-slate-800">
                    {localizeCategory(product.category, language)}
                  </span>
                </div>
                <div className="space-y-0.5">
                  <span className="block text-[10px] font-bold uppercase tracking-wider text-slate-400">
                    {t("packSize")}
                  </span>
                  <span className="block font-bold text-slate-800">
                    {detailValue(product.pack)}
                  </span>
                </div>
                <div className="space-y-0.5">
                  <span className="block text-[10px] font-bold uppercase tracking-wider text-slate-400">
                    {t("offerPrice")}
                  </span>
                  <span className="block font-bold text-slate-800 tabular-nums">
                    {product.oldPrice == null ? t("notProvided") : formatCurrency(product.oldPrice)}
                  </span>
                </div>
                <div className="space-y-0.5">
                  <span className="block text-[10px] font-bold uppercase tracking-wider text-slate-400">
                    {t("stock")}
                  </span>
                  <span className="block font-bold text-slate-800 tabular-nums">
                    {formatNumber(product.stock)}
                  </span>
                </div>
                <div className="space-y-0.5">
                  <span className="block text-[10px] font-bold uppercase tracking-wider text-slate-400">
                    {t("availableStock")}
                  </span>
                  <span className="block font-bold text-emerald-700 tabular-nums">
                    {formatNumber(availableStock)}
                  </span>
                </div>
                <div className="space-y-0.5">
                  <span className="block text-[10px] font-bold uppercase tracking-wider text-slate-400">
                    {t("reservedStock")}
                  </span>
                  <span className="block font-bold text-slate-800 tabular-nums">
                    {formatNumber(reservedStock)}
                  </span>
                </div>
                <div className="space-y-0.5">
                  <span className="block text-[10px] font-bold uppercase tracking-wider text-slate-400">
                    {t("minimumOrder")}
                  </span>
                  <span className="block font-bold text-slate-800 tabular-nums">
                    {formatNumber(product.min ?? 1)}
                  </span>
                </div>
                <div className="space-y-0.5">
                  <span className="block text-[10px] font-bold uppercase tracking-wider text-slate-400">
                    {t("orderIncrement")}
                  </span>
                  <span className="block font-bold text-slate-800 tabular-nums">
                    {formatNumber(product.increment ?? 1)}
                  </span>
                </div>
                <div className="space-y-0.5">
                  <span className="block text-[10px] font-bold uppercase tracking-wider text-slate-400">
                    {t("maxQuantity")}
                  </span>
                  <span className="block font-bold text-slate-800 tabular-nums">
                    {product.maxQuantity == null ? t("noLimit") : formatNumber(product.maxQuantity)}
                  </span>
                </div>
                <div className="space-y-0.5">
                  <span className="block text-[10px] font-bold uppercase tracking-wider text-slate-400">
                    {t("badge")}
                  </span>
                  <span className="block font-bold text-slate-800">
                    {detailValue(product.badge)}
                  </span>
                </div>
                <div className="space-y-0.5">
                  <span className="block text-[10px] font-bold uppercase tracking-wider text-slate-400">
                    {t("featuredRank")}
                  </span>
                  <span className="block font-bold text-slate-800 tabular-nums">
                    {formatNumber(product.featuredRank ?? 100)}
                  </span>
                </div>
                <div className="space-y-0.5">
                  <span className="block text-[10px] font-bold uppercase tracking-wider text-slate-400">
                    {t("productId")}
                  </span>
                  <span className="block font-mono font-semibold text-slate-700">
                    #{product.id}
                  </span>
                </div>
                <div className="space-y-0.5">
                  <span className="block text-[10px] font-bold uppercase tracking-wider text-slate-400">
                    {t("lowStockThreshold")}
                  </span>
                  <span className="block font-semibold text-slate-700 tabular-nums">
                    {product.lowStockThreshold != null
                      ? formatNumber(product.lowStockThreshold)
                      : t("notProvided")}
                  </span>
                </div>
                <div className="space-y-0.5">
                  <span className="block text-[10px] font-bold uppercase tracking-wider text-slate-400">
                    {t("createdAt")}
                  </span>
                  <span className="block font-medium text-slate-600">
                    {product.createdAt ? formatDate(product.createdAt) : t("notProvided")}
                  </span>
                </div>
                <div className="space-y-0.5">
                  <span className="block text-[10px] font-bold uppercase tracking-wider text-slate-400">
                    {t("updatedAt")}
                  </span>
                  <span className="block font-medium text-slate-600">
                    {product.updatedAt ? formatDate(product.updatedAt) : t("notProvided")}
                  </span>
                </div>
              </div>
            </div>

            {/* Bottom Action Footer */}
            <div className="sticky bottom-0 bg-white/95 backdrop-blur-xs -mx-6 -mb-6 p-4 px-6 border-t border-slate-100 flex items-center justify-between gap-3 shadow-xs">
              <button
                type="button"
                className="inline-flex items-center gap-1.5 min-h-11 px-4 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 active:bg-slate-100 text-slate-700 font-bold text-xs cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                onClick={onClose}
              >
                <ArrowLeft size={15} aria-hidden="true" /> {t("backToCatalog")}
              </button>
              <PermissionGate
                anyOf={[
                  "catalog.write",
                  "catalog.prices.write",
                  "inventory.adjust",
                  "inventory.alerts.manage",
                  "media.write",
                ]}
              >
                <button
                  type="button"
                  className="inline-flex items-center gap-1.5 min-h-11 px-4.5 rounded-xl bg-brand hover:bg-brand-dark active:bg-brand-dark text-white font-bold text-xs cursor-pointer transition-colors shadow-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2"
                  onClick={() => onEdit(product, null)}
                >
                  <Edit3 size={15} aria-hidden="true" /> {t("editProductActionLabel")}
                </button>
              </PermissionGate>
            </div>
          </div>
        )}
      </Dialog>

      {/* Lightbox / Fullscreen Image Viewer */}
      {lightboxOpen && currentImage && (
        <Dialog
          title={t("viewFullScreen")}
          closeLabel={t("close")}
          onClose={() => setLightboxOpen(false)}
          className="z-[50] w-[min(1100px,calc(100%-2rem))] max-h-[94dvh] bg-slate-950 text-white"
          contentClassName="flex items-center justify-center p-4"
        >
          <div className="relative max-w-4xl max-h-[82dvh] flex flex-col items-center justify-center">
            <img
              src={currentImage}
              alt={`${product?.name ?? ""} ${safeImageIndex + 1}`}
              className="max-w-full max-h-[80vh] object-contain rounded-xl shadow-2xl bg-white/5"
              width={1400}
              height={1400}
            />

            {images.length > 1 && (
              <div className="flex items-center justify-between w-full mt-4 text-white">
                <IconButton
                  className="size-11 rounded-full bg-white/20 hover:bg-white/30 text-white grid place-items-center cursor-pointer transition-colors"
                  label={t("previousImage")}
                  icon={<ChevronLeft size={20} />}
                  onClick={() => showImage(-1)}
                />
                <span className="text-xs font-mono font-medium">
                  {safeImageIndex + 1} / {images.length}
                </span>
                <IconButton
                  className="size-11 rounded-full bg-white/20 hover:bg-white/30 text-white grid place-items-center cursor-pointer transition-colors"
                  label={t("nextImage")}
                  icon={<ChevronRight size={20} />}
                  onClick={() => showImage(1)}
                />
              </div>
            )}
          </div>
        </Dialog>
      )}
    </>
  );
}
