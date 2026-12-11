import { useEffect, useRef, useState, type ReactNode } from "react";
import { useLanguage } from "@alphatrade/shared";
import { ArrowRight, Sparkles } from "lucide-react";
import { trackCatalogEvent } from "@/analytics/catalogAnalytics";

export interface PromoBannerProps {
  imageUrl: string;
  title?: string;
  subtitle?: string;
  linkUrl?: string;
  ctaText?: string;
  onCtaClick?: () => void;
  campaignType?: string;
  storefront?: boolean;
  fallback?: ReactNode;
  companion?: ReactNode;
}

export function PromoBanner({
  imageUrl,
  title,
  subtitle,
  linkUrl,
  ctaText,
  onCtaClick,
  campaignType = "unknown",
  storefront = false,
  fallback,
  companion,
}: PromoBannerProps) {
  const { t } = useLanguage();
  const bannerRef = useRef<HTMLDivElement>(null);
  const hasImage = Boolean(imageUrl && imageUrl.trim());
  const [failedImage, setFailedImage] = useState<string>();
  const [loadedImage, setLoadedImage] = useState<string>();
  const ready = !storefront || loadedImage === imageUrl;
  const effectiveTitle = title || t("specialPromotion");
  const effectiveCta = ctaText || t("shopNow");

  useEffect(() => {
    const node = bannerRef.current;
    if (!node || !ready || typeof IntersectionObserver === "undefined") return;
    const storageKey = `atc.buyer.analytics.promo.${campaignType}`;
    let seen = false;
    try {
      seen = sessionStorage.getItem(storageKey) === "1";
    } catch {
      // Impression tracking must not affect banner rendering.
    }
    if (seen) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries[0]?.isIntersecting || entries[0].intersectionRatio < 0.5) return;
        try {
          sessionStorage.setItem(storageKey, "1");
        } catch {
          // Impression tracking is best effort.
        }
        trackCatalogEvent("promo_impression", { metadata: { campaignType } });
        observer.disconnect();
      },
      { threshold: 0.5 },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [campaignType, imageUrl, ready]);

  if (!hasImage || imageUrl === failedImage) {
    return fallback ?? null;
  }

  const recordClick = () => trackCatalogEvent("promo_clicked", { metadata: { campaignType } });

  const ContentWrapper = linkUrl ? "a" : "div";
  const linkProps = linkUrl
    ? {
        href: linkUrl,
        target: linkUrl.startsWith("http") ? "_blank" : undefined,
        rel: linkUrl.startsWith("http") ? "noopener noreferrer" : undefined,
      }
    : {};

  if (storefront) {
    return (
      <div className="grid gap-2 lg:grid-cols-[minmax(0,1fr)_190px]">
        <div
          ref={bannerRef}
          className="promoBanner min-w-0 overflow-hidden rounded-lg border border-border bg-surface"
          role="region"
          aria-label={effectiveTitle}
        >
          <ContentWrapper
            {...linkProps}
            onClick={linkUrl ? recordClick : undefined}
            className="block focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-brand"
          >
            <img
              src={imageUrl}
              alt=""
              width={1600}
              height={600}
              fetchPriority="high"
              decoding="async"
              onError={() => setFailedImage(imageUrl)}
              onLoad={() => setLoadedImage(imageUrl)}
              className="aspect-[8/3] w-full bg-surface-subtle object-contain lg:h-[274px]"
            />
            <div className="flex min-h-11 flex-wrap items-center justify-between gap-2 px-3 py-2">
              <div className="min-w-0 [overflow-wrap:anywhere]">
                <h1 className="font-display text-2xl font-bold lg:text-[34px]">{effectiveTitle}</h1>
                {subtitle && <p className="text-sm text-ink-muted">{subtitle}</p>}
              </div>
              {linkUrl && (
                <span className="inline-flex items-center gap-2 font-semibold text-brand-dark">
                  {effectiveCta}
                  <ArrowRight size={16} aria-hidden="true" />
                </span>
              )}
            </div>
          </ContentWrapper>
        </div>
        {companion}
      </div>
    );
  }

  return (
    <div
      ref={bannerRef}
      role="region"
      aria-label={effectiveTitle}
      className="promoBanner hidden sm:block relative w-full mb-5 overflow-hidden rounded-2xl border border-border bg-surface-subtle shadow-card transition-[box-shadow] duration-300 hover:shadow-card-hover group"
    >
      <ContentWrapper
        {...linkProps}
        onClick={recordClick}
        className="block relative w-full min-h-[120px] sm:min-h-[150px] md:min-h-[180px] lg:min-h-[210px] overflow-hidden no-underline"
      >
        {/* Banner Hero Image */}
        <img
          src={imageUrl}
          alt={effectiveTitle}
          role="img"
          fetchPriority="high"
          width={1600}
          height={600}
          decoding="async"
          className="size-full max-h-[280px] w-full object-cover object-center transition-transform duration-500 group-hover:scale-[1.02]"
        />

        {/* Gradient Overlay for Text Readability if title, subtitle, CTA or link is present */}
        {(title || subtitle || ctaText || linkUrl) && (
          <div className="absolute inset-0 bg-gradient-to-r from-slate-950/85 via-slate-900/40 to-transparent flex flex-col justify-center p-4 sm:p-6 md:p-8 text-white pointer-events-none">
            <div className="max-w-xl space-y-2 pointer-events-auto">
              <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-brand/90 text-white text-[11px] font-extrabold tracking-wider uppercase backdrop-blur-xs">
                <Sparkles size={12} aria-hidden="true" />
                <span>{t("specialPromotion")}</span>
              </div>

              {title && (
                <h2 className="font-display font-black text-xl sm:text-2xl md:text-3xl text-white tracking-tight leading-snug drop-shadow-xs">
                  {title}
                </h2>
              )}

              {subtitle && (
                <p className="text-xs sm:text-sm text-slate-200 font-medium max-w-md line-clamp-2 leading-relaxed">
                  {subtitle}
                </p>
              )}

              {(linkUrl || onCtaClick) && (
                <div className="pt-2">
                  {linkUrl ? (
                    <span className="inline-flex min-h-11 items-center gap-2 px-4 py-2 rounded-xl bg-white text-ink hover:bg-slate-100 text-xs font-bold transition-[background-color,color,box-shadow,transform] shadow-md cursor-pointer select-none">
                      <span>{effectiveCta}</span>
                      <ArrowRight size={14} aria-hidden="true" />
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={(e) => {
                        if (onCtaClick) {
                          e.preventDefault();
                          onCtaClick();
                        }
                      }}
                      className="inline-flex min-h-11 items-center gap-2 px-4 py-2 rounded-xl bg-white text-ink hover:bg-slate-100 active:scale-95 text-xs font-bold transition-[background-color,color,box-shadow,transform] shadow-md cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                    >
                      <span>{effectiveCta}</span>
                      <ArrowRight size={14} aria-hidden="true" />
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>
        )}
      </ContentWrapper>
    </div>
  );
}

export default PromoBanner;
