import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Product, CategoryHierarchyNode } from "@alphatrade/shared";
import {
  Dialog,
  AsyncButton,
  IconButton,
  categoryPathLabel,
  sellingUnitLabel,
  resolveLocalizedProductField,
  useLanguage,
  useUpdateBlocker,
} from "@alphatrade/shared";
import { useCart } from "@/contexts/CartContext";
import {
  listStockAlerts,
  removeStockAlert,
  subscribeStockAlert,
  type StockAlert,
} from "@/api/buyerFeatures";
import { ChevronLeft, ChevronRight, Maximize2, Minus, Plus, PackageSearch, X } from "lucide-react";
import {
  canPurchaseProduct,
  getMaximumValidQuantity,
  getMinimumQuantity,
  getNextPurchaseQuantity,
  getProductSavings,
  getStockState,
  showsExactStock,
} from "./productRules";

type Props = {
  product: Product;
  categoryHierarchy?: CategoryHierarchyNode[];
  onClose: () => void;
  buyerId?: number;
};

export default function ProductDetailDrawer({
  product: p,
  categoryHierarchy,
  onClose,
  buyerId,
}: Props) {
  const { add, decrease, getProductQty } = useCart();
  const { t, language, formatCurrency, formatNumber } = useLanguage();
  const displayName = resolveLocalizedProductField(p.localized, language, "name", p.name);
  const displayPack = resolveLocalizedProductField(p.localized, language, "pack", p.pack);
  const hasDisplayPack = displayPack.trim().length > 0;
  const displayDescription = resolveLocalizedProductField(
    p.localized,
    language,
    "description",
    p.description ?? "",
  );
  const images = useMemo(() => {
    const candidates = [...(p.images ?? []), ...(p.image ? [p.image] : [])];
    return Array.from(new Set(candidates.filter(Boolean)));
  }, [p.image, p.images]);
  const [selectedImage, setSelectedImage] = useState(0);
  const [fullScreenOpen, setFullScreenOpen] = useState(false);
  const [failedImages, setFailedImages] = useState<Set<string>>(() => new Set());
  const [stockAlertSaving, setStockAlertSaving] = useState(false);
  const [stockAlertSaved, setStockAlertSaved] = useState(false);
  const [stockAlertError, setStockAlertError] = useState(false);
  const [stockAlertLoading, setStockAlertLoading] = useState(false);
  const [stockChannels, setStockChannels] = useState<StockAlert["channels"]>(["in_app"]);
  const stockChannelsBaseline = useRef<StockAlert["channels"]>(["in_app"]);
  useUpdateBlocker(
    !stockAlertSaved &&
      JSON.stringify([...stockChannels].sort()) !==
        JSON.stringify([...stockChannelsBaseline.current].sort()),
    "volatile_work",
    "stock_alert",
  );
  const stockGeneration = useRef(0);
  useEffect(() => {
    const generation = ++stockGeneration.current;
    setStockAlertSaved(false);
    setStockAlertError(false);
    setStockAlertSaving(false);
    stockChannelsBaseline.current = ["in_app"];
    setStockChannels(["in_app"]);
    if (!buyerId) return;
    const controller = new AbortController();
    setStockAlertLoading(true);
    void listStockAlerts(controller.signal)
      .then((alerts) => {
        if (generation !== stockGeneration.current) return;
        const alert = alerts.find((alert) => alert.productId === p.id && alert.active);
        setStockAlertSaved(Boolean(alert));
        if (alert) {
          stockChannelsBaseline.current = alert.channels;
          setStockChannels(alert.channels);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted && generation === stockGeneration.current)
          setStockAlertError(true);
      })
      .finally(() => {
        if (generation === stockGeneration.current) setStockAlertLoading(false);
      });
    return () => {
      stockGeneration.current = generation + 1;
      controller.abort();
    };
  }, [buyerId, p.id]);
  const minimumQuantity = getMinimumQuantity(p);
  const maximumQuantity = getMaximumValidQuantity(p);
  const stockState = getStockState(p);
  const cartQuantity = getProductQty(p.id);
  const canPurchase = canPurchaseProduct(p);
  const stockLabel =
    stockState === "out_of_stock"
      ? t("outOfStock")
      : stockState === "low_stock"
        ? showsExactStock(p) && p.stock != null
          ? t("lowStockWarning", { count: formatNumber(p.stock) })
          : t("lowStock")
        : t("inStock");
  useEffect(() => {
    setSelectedImage(0);
    setFailedImages(new Set());
  }, [p.id]);
  const currentImage = images[selectedImage];
  const hasCurrentImage = Boolean(currentImage) && !failedImages.has(currentImage);

  function markImageFailed(image: string) {
    setFailedImages((current) => new Set(current).add(image));
  }

  async function requestStockAlert() {
    if (stockAlertSaving || stockAlertLoading || !buyerId || !stockChannels.length) return;
    const generation = stockGeneration.current;
    setStockAlertSaving(true);
    setStockAlertError(false);
    try {
      if (stockAlertSaved) await removeStockAlert(p.id);
      else {
        await subscribeStockAlert(p.id, stockChannels);
        stockChannelsBaseline.current = stockChannels;
      }
      if (generation === stockGeneration.current) setStockAlertSaved(!stockAlertSaved);
    } catch {
      if (generation === stockGeneration.current) setStockAlertError(true);
    } finally {
      if (generation === stockGeneration.current) setStockAlertSaving(false);
    }
  }

  const showImage = useCallback(
    (offset: number) => {
      if (!images.length) return;
      setSelectedImage((index) => (index + offset + images.length) % images.length);
    },
    [images.length],
  );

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
  }, [fullScreenOpen, showImage]);

  return (
    <Dialog
      variant="drawer"
      className="md:max-w-[880px]"
      overlayClassName="bg-[rgba(6,15,34,.34)] !backdrop-blur-none"
      kicker={t("productDetails")}
      title={displayName}
      closeLabel={t("close")}
      onClose={onClose}
    >
      <div className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-6 md:grid md:grid-cols-[1.1fr_1fr] md:items-start md:gap-6 [overflow-wrap:anywhere]">
        <div className="mb-4 min-w-0 space-y-3 md:mb-0">
          <div className="relative aspect-square rounded-lg overflow-hidden bg-white border border-slate-200 flex items-center justify-center group">
            {hasCurrentImage ? (
              <img
                className="size-full object-contain"
                src={currentImage}
                alt={`${displayName} ${selectedImage + 1}`}
                width={720}
                height={520}
                onError={() => currentImage && markImageFailed(currentImage)}
              />
            ) : (
              <div
                className="size-full bg-slate-100 flex flex-col items-center justify-center gap-2 text-slate-600"
                aria-hidden="true"
              >
                <PackageSearch className="size-10" strokeWidth={1.5} />
                <span className="text-xs font-semibold">{t("imageUnavailable")}</span>
              </div>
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
            {hasCurrentImage && (
              <IconButton
                className="absolute bottom-2.5 right-2.5 size-11 rounded-lg bg-white/90 hover:bg-white shadow-xs text-slate-700 grid place-items-center cursor-pointer transition-colors"
                label={`${t("viewFullScreen")}: ${displayName}`}
                icon={<Maximize2 size={15} />}
                onClick={() => setFullScreenOpen(true)}
              />
            )}
            {images.length > 1 && (
              <span
                className="absolute bottom-3 left-3 rounded-full bg-white/90 px-2.5 py-1 text-[11px] font-bold text-slate-700 shadow-xs"
                aria-live="polite"
              >
                {t("imageCount", { current: selectedImage + 1, total: images.length })}
              </span>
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
                      className="size-full object-contain bg-slate-100 p-1"
                      width={72}
                      height={72}
                      onError={() => markImageFailed(image)}
                    />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className="space-y-4">
          <div>
            <span className="block text-[11px] font-extrabold uppercase tracking-wider text-slate-500 mb-1">
              {categoryPathLabel(p.category, language, categoryHierarchy, p.categoryLocalized)}
            </span>
            <dl className="grid grid-cols-2 gap-x-4 gap-y-2 mt-3 text-xs">
              <div>
                <dt className="font-bold uppercase tracking-wide text-slate-600">{t("sku")}</dt>
                <dd className="mt-0.5 font-semibold text-slate-700">{p.sku}</dd>
              </div>
              {hasDisplayPack && (
                <div>
                  <dt className="font-bold uppercase tracking-wide text-slate-600">
                    {t("packSize")}
                  </dt>
                  <dd className="mt-0.5 font-semibold text-slate-700">{displayPack}</dd>
                </div>
              )}
            </dl>
          </div>
          <div
            className={`inline-flex items-center gap-2 px-3 py-1 rounded-full text-xs font-bold ${
              stockState === "out_of_stock"
                ? "bg-slate-100 text-slate-600 border border-slate-200"
                : stockState === "low_stock"
                  ? "bg-amber-50 text-amber-700 border border-amber-200"
                  : "bg-emerald-50 text-emerald-700 border border-emerald-200"
            }`}
          >
            <span
              className={`size-2 rounded-full ${
                stockState === "out_of_stock"
                  ? "bg-slate-400"
                  : stockState === "low_stock"
                    ? "bg-amber-500"
                    : "bg-emerald-500"
              }`}
            />
            <span>{stockLabel}</span>
          </div>
          <div className="p-4 rounded-lg bg-brand-soft space-y-1.5">
            <div className="flex items-baseline gap-2 flex-wrap">
              <b className="font-display font-extrabold text-2xl text-brand-dark tabular-nums">
                {formatCurrency(p.price)}
              </b>
              {p.oldPrice != null && p.oldPrice > p.price && (
                <del className="text-sm font-semibold text-slate-600 tabular-nums">
                  {formatCurrency(p.oldPrice)}
                </del>
              )}
              <small className="text-xs text-slate-500 font-semibold">
                /{" "}
                {sellingUnitLabel(p.priceUnit, p.piecesPerUnit, p.customUnitLabel, t, formatNumber)}
              </small>
            </div>
            <small className="block text-xs text-slate-500 font-medium">
              {t("minimumOrderLabel", { count: formatNumber(minimumQuantity) })}
            </small>
            {p.oldPrice != null && p.oldPrice > p.price && (
              <small className="block text-xs font-bold text-red-700">
                {t("saveAmount", { amount: formatCurrency(getProductSavings(p)) })}
              </small>
            )}
          </div>
          <div className="space-y-2">
            <h4 className="font-display font-bold text-sm text-ink">{t("productDescription")}</h4>
            <p className="text-xs text-slate-600 leading-relaxed whitespace-pre-wrap wrap-break-word">
              {displayDescription.trim() || t("productDescriptionUnavailable")}
            </p>
          </div>
        </div>
      </div>
      <div className="max-h-[45dvh] overflow-y-auto p-3 sm:px-6 border-t border-slate-200 bg-white">
        {buyerId && (stockState === "out_of_stock" || stockAlertSaved) && (
          <div className="mb-3 space-y-2">
            {!stockAlertSaved && (
              <fieldset disabled={stockAlertSaving || stockAlertLoading}>
                <legend>{t("stockNotifications")}</legend>
                {(["in_app", "email", "sms"] as const).map((channel) => (
                  <label key={channel} className="inline-flex min-h-11 items-center gap-2 px-2">
                    <input
                      type="checkbox"
                      checked={stockChannels.includes(channel)}
                      onChange={(event) =>
                        setStockChannels((current) =>
                          event.target.checked
                            ? [...current, channel]
                            : current.filter((value) => value !== channel),
                        )
                      }
                    />
                    {t(
                      (
                        {
                          in_app: "inAppNotifications",
                          email: "emailNotifications",
                          sms: "smsNotifications",
                        } as const
                      )[channel],
                    )}
                  </label>
                ))}
              </fieldset>
            )}
            <AsyncButton
              type="button"
              className="w-full min-h-11 rounded-xl border border-brand/30 bg-brand-soft px-4 text-xs font-bold text-brand-dark hover:bg-brand-soft/70"
              pending={stockAlertSaving}
              pendingLabel={t("submitting")}
              disabled={stockAlertLoading || (!stockAlertSaved && !stockChannels.length)}
              onClick={() => void requestStockAlert()}
            >
              {stockAlertSaved ? t("cancel") : t("notifyWhenAvailable")}
            </AsyncButton>
            {stockAlertError && (
              <p className="text-xs font-semibold text-red-700" role="alert">
                {t("stockAlertFailed")}
              </p>
            )}
          </div>
        )}
        {cartQuantity ? (
          <div className="space-y-3">
            <div>
              <b className="font-display font-extrabold text-base text-ink tabular-nums">
                {formatNumber(cartQuantity)} {t("inCart")}
              </b>
              <span className="block text-xs text-slate-500 mt-0.5">
                {formatCurrency(p.price * cartQuantity)} {t("total").toLowerCase()}
              </span>
            </div>
            <div className="flex items-center justify-between gap-4 p-2 rounded-xl border border-slate-200 bg-slate-50">
              <IconButton
                className="size-11 rounded-lg bg-white hover:bg-slate-100 text-slate-700 grid place-items-center shadow-2xs cursor-pointer"
                label={t("decreaseProductAction", { name: displayName })}
                icon={<Minus size={16} />}
                onClick={() => decrease(p.id)}
              />
              <b className="font-display font-extrabold text-base text-ink tabular-nums">
                {formatNumber(cartQuantity)}
              </b>
              <IconButton
                className="size-11 rounded-lg bg-white hover:bg-slate-100 text-slate-700 grid place-items-center shadow-2xs cursor-pointer"
                label={t("increaseProductAction", { name: displayName })}
                icon={<Plus size={16} />}
                disabled={
                  !canPurchase ||
                  getNextPurchaseQuantity(p, cartQuantity) <= cartQuantity ||
                  maximumQuantity <= cartQuantity
                }
                onClick={() => add(p.id)}
              />
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            <div className="flex items-center justify-between text-xs text-slate-500">
              <span>{t("minimumOrderLabel", { count: formatNumber(minimumQuantity) })}</span>
              {canPurchase && (
                <b className="text-slate-800">
                  {formatCurrency(p.price * minimumQuantity)} {t("total").toLowerCase()}
                </b>
              )}
            </div>
            <button
              className="w-full min-h-[48px] px-6 rounded-lg bg-brand-btn hover:bg-brand-dark text-white font-bold text-sm cursor-pointer transition-colors disabled:bg-slate-200 disabled:text-slate-600 disabled:cursor-not-allowed"
              onClick={() => add(p.id)}
              disabled={!canPurchase}
            >
              {canPurchase ? t("addToCart") : t("outOfStock")}
            </button>
          </div>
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
              {hasCurrentImage ? (
                <img
                  src={currentImage}
                  alt={`${displayName} ${selectedImage + 1}`}
                  className="size-full object-contain p-4"
                  width={1400}
                  height={1400}
                  onError={() => currentImage && markImageFailed(currentImage)}
                />
              ) : (
                <div
                  className="size-full bg-slate-900 flex flex-col items-center justify-center gap-2 text-slate-300"
                  aria-hidden="true"
                >
                  <PackageSearch className="size-10" strokeWidth={1.5} />
                  <span className="text-xs font-semibold">{t("imageUnavailable")}</span>
                </div>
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
                        className="size-full object-contain bg-slate-100 p-1"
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
