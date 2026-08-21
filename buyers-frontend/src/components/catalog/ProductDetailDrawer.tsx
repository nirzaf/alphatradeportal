import { useEffect, useMemo, useState } from "react";
import type { Product } from "@alphatrade/shared";
import {
  Dialog,
  IconButton,
  localizeCategory,
  resolveLocalizedProductField,
  useLanguage,
} from "@alphatrade/shared";
import { useCart } from "@/contexts/CartContext";
import {
  ChevronLeft,
  ChevronRight,
  Maximize2,
  Minus,
  Plus,
  X,
} from "lucide-react";

type Props = {
  product: Product;
  onClose: () => void;
};

export default function ProductDetailDrawer({ product: p, onClose }: Props) {
  const { add, decrease, getProductQty } = useCart();
  const { t, language, formatCurrency, formatNumber } = useLanguage();
  const displayName = resolveLocalizedProductField(p.localized, language, "name", p.name);
  const displayPack = resolveLocalizedProductField(p.localized, language, "pack", p.pack);
  const displayDescription = resolveLocalizedProductField(p.localized, language, "description", "");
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
    setSelectedImage(
      (index) => (index + offset + images.length) % images.length,
    );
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
    <Dialog
      variant="drawer"
      kicker={t("productDetails")}
      title={displayName}
      closeLabel={t("close")}
      onClose={onClose}
    >
      <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-6">
        <div className="relative aspect-4/3 rounded-2xl overflow-hidden bg-slate-100 border border-slate-200 flex items-center justify-center group">
          {currentImage ? (
            <img
              className="size-full object-contain"
              src={currentImage}
              alt={`${displayName} ${selectedImage + 1}`}
              width={720}
              height={520}
            />
          ) : (
            <div
              className="size-full bg-slate-100 flex items-center justify-center text-slate-400"
              aria-hidden="true"
            />
          )}
          {images.length > 1 && (
            <>
              <IconButton
                className="absolute left-2.5 top-1/2 -translate-y-1/2 size-11 rounded-full bg-white/90 hover:bg-white shadow-md text-slate-700 grid place-items-center cursor-pointer transition-colors"
                label={t("previousImage")}
                icon={<ChevronLeft size={18} />}
                onClick={() => showImage(-1)}
              />
              <IconButton
                className="absolute right-2.5 top-1/2 -translate-y-1/2 size-11 rounded-full bg-white/90 hover:bg-white shadow-md text-slate-700 grid place-items-center cursor-pointer transition-colors"
                label={t("nextImage")}
                icon={<ChevronRight size={18} />}
                onClick={() => showImage(1)}
              />
            </>
          )}
          {currentImage && (
            <IconButton
              className="absolute bottom-2.5 right-2.5 size-11 rounded-lg bg-white/90 hover:bg-white shadow-xs text-slate-700 grid place-items-center cursor-pointer transition-colors"
              label={`${t("viewFullScreen")}: ${displayName}`}
              icon={<Maximize2 size={15} />}
              onClick={() => setFullScreenOpen(true)}
            />
          )}
        </div>
        {images.length > 1 && (
          <ul
            className="flex items-center gap-2 overflow-x-auto pb-1 m-0 p-0 list-none"
            role="list"
            aria-label={t("productImages")}
          >
            {images.map((image, index) => (
              <li
                key={image}
                role="listitem"
                aria-label={t("productImageNumber", { number: index + 1 })}
                className="list-none"
              >
                <button
                  type="button"
                  className={`size-14 rounded-xl overflow-hidden border-2 shrink-0 cursor-pointer transition-[border-color,box-shadow,opacity] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand ${selectedImage === index ? "border-brand ring-2 ring-brand/20" : "border-slate-200 hover:border-slate-300 opacity-70 hover:opacity-100"}`}
                  aria-label={t("productImageNumber", { number: index + 1 })}
                  aria-current={selectedImage === index ? "true" : undefined}
                  onClick={() => setSelectedImage(index)}
                >
                  <img
                    src={image}
                    alt=""
                    className="size-full object-cover"
                    width={72}
                    height={72}
                  />
                </button>
              </li>
            ))}
          </ul>
        )}
        <div className="space-y-4">
          <div>
            <span className="block text-[11px] font-extrabold uppercase tracking-wider text-slate-500 mb-1">
              {localizeCategory(p.category, language, p.categoryLocalized)}
            </span>
            <h3 className="font-display font-extrabold text-xl text-ink tracking-tight">
              {displayName}
            </h3>
            <p className="text-xs font-semibold text-slate-500 mt-0.5">
              {displayPack}
            </p>
          </div>
          <div
            className={`inline-flex items-center gap-2 px-3 py-1 rounded-full text-xs font-bold ${
              (p.inStock === false || (p.stock != null && p.stock <= 0))
                ? "bg-amber-50 text-amber-700 border border-amber-200"
                : "bg-emerald-50 text-emerald-700 border border-emerald-200"
            }`}
          >
            <span
              className={`size-2 rounded-full ${
                (p.inStock === false || (p.stock != null && p.stock <= 0)) ? "bg-amber-500" : "bg-emerald-500"
              }`}
            />
            <span>{(p.inStock === false || (p.stock != null && p.stock <= 0)) ? t("outOfStock") : t("inStock")}</span>
          </div>
          <div className="p-4 rounded-2xl border border-slate-200 bg-slate-50/50 space-y-1.5">
            <div className="flex items-baseline gap-2 flex-wrap">
              <b className="font-display font-extrabold text-2xl text-ink tabular-nums">
                {formatCurrency(p.price)}
              </b>
              {p.oldPrice && (
                <del className="text-sm font-semibold text-slate-400 tabular-nums">
                  {formatCurrency(p.oldPrice)}
                </del>
              )}
              <small className="text-xs text-slate-500 font-semibold">
                {t("perCase")}
              </small>
            </div>
            <small className="block text-xs text-slate-500 font-medium">
              {t("minimumOrder", {
                count: formatNumber(p.min),
                unit: p.min === 1 ? t("case") : t("cases"),
              })}
            </small>
          </div>
          <div className="space-y-2">
            <h4 className="font-display font-bold text-sm text-ink">
              {t("productDescription")}
            </h4>
            <p className="text-xs text-slate-600 leading-relaxed">
              {displayDescription || t("productDescriptionText")}
            </p>
          </div>
        </div>
      </div>
      <div className="p-4 sm:p-6 border-t border-slate-200 bg-white">
        {getProductQty(p.id) ? (
          <div className="flex items-center justify-between gap-4 p-2 rounded-xl border border-slate-200 bg-slate-50">
            <IconButton
              className="size-11 rounded-lg bg-white hover:bg-slate-100 text-slate-700 grid place-items-center shadow-2xs cursor-pointer"
              label={t("decreaseProductAction", { name: displayName })}
              icon={<Minus size={16} />}
              onClick={() => decrease(p.id)}
            />
            <b className="font-display font-extrabold text-base text-ink tabular-nums">
              {formatNumber(getProductQty(p.id))}
            </b>
            <IconButton
              className="size-11 rounded-lg bg-white hover:bg-slate-100 text-slate-700 grid place-items-center shadow-2xs cursor-pointer"
              label={t("increaseProductAction", { name: displayName })}
              icon={<Plus size={16} />}
              onClick={() => add(p.id)}
            />
          </div>
        ) : (
          <button
            className="w-full min-h-[48px] px-6 rounded-xl bg-brand hover:bg-brand-dark text-white font-bold text-sm cursor-pointer transition-colors"
            onClick={() => add(p.id)}
          >
            {t("addToCart")}
          </button>
        )}
      </div>
      {fullScreenOpen && (
        <Dialog
          title={displayName}
          kicker={t("productImage")}
          closeLabel={t("closeFullScreen")}
          onClose={() => setFullScreenOpen(false)}
        >
          <div className="space-y-4">
            <div className="relative aspect-4/3 rounded-2xl overflow-hidden bg-black flex items-center justify-center">
              {currentImage ? (
                <img
                  src={currentImage}
                  alt={`${displayName} ${selectedImage + 1}`}
                  className="size-full object-contain"
                  width={1400}
                  height={1400}
                />
              ) : (
                <div className="size-full bg-slate-900" aria-hidden="true" />
              )}
              {images.length > 1 && (
                <>
                  <IconButton
                    className="absolute left-3 top-1/2 -translate-y-1/2 size-11 rounded-full bg-white/80 hover:bg-white text-slate-900 grid place-items-center cursor-pointer shadow-lg"
                    label={t("previousImage")}
                    icon={<ChevronLeft size={20} />}
                    onClick={() => showImage(-1)}
                  />
                  <IconButton
                    className="absolute right-3 top-1/2 -translate-y-1/2 size-11 rounded-full bg-white/80 hover:bg-white text-slate-900 grid place-items-center cursor-pointer shadow-lg"
                    label={t("nextImage")}
                    icon={<ChevronRight size={20} />}
                    onClick={() => showImage(1)}
                  />
                </>
              )}
            </div>
            <div className="flex items-center justify-between text-xs text-slate-500">
              <span aria-live="polite">
                {t("imageCount", {
                  current: selectedImage + 1,
                  total: images.length,
                })}
              </span>
              <IconButton
                className="size-11 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100 grid place-items-center cursor-pointer"
                label={t("closeFullScreen")}
                icon={<X size={16} />}
                onClick={() => setFullScreenOpen(false)}
              />
            </div>
            {images.length > 1 && (
              <ul
                className="flex items-center gap-2 overflow-x-auto pb-1 m-0 p-0 list-none"
                role="list"
                aria-label={t("productImages")}
              >
                {images.map((image, index) => (
                  <li
                    key={image}
                    role="listitem"
                    aria-label={t("productImageNumber", { number: index + 1 })}
                    className="list-none"
                  >
                    <button
                      type="button"
                      className={`size-14 rounded-xl overflow-hidden border-2 shrink-0 cursor-pointer transition-[border-color,box-shadow,opacity] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand ${selectedImage === index ? "border-brand ring-2 ring-brand/20" : "border-slate-200 hover:border-slate-300 opacity-70 hover:opacity-100"}`}
                      aria-label={t("productImageNumber", { number: index + 1 })}
                      aria-current={selectedImage === index ? "true" : undefined}
                      onClick={() => setSelectedImage(index)}
                    >
                      <img
                        src={image}
                        alt=""
                        className="size-full object-cover"
                        width={72}
                        height={72}
                      />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </Dialog>
      )}
    </Dialog>
  );
}
