import { useEffect, useRef } from "react";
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
}

export function PromoBanner({
  imageUrl,
  title,
  subtitle,
  linkUrl,
  ctaText,
  onCtaClick,
  campaignType = "unknown",
}: PromoBannerProps) {
  const { t } = useLanguage();
  const bannerRef = useRef<HTMLDivElement>(null);
  const hasImage = Boolean(imageUrl && imageUrl.trim());
  const effectiveTitle = title || t("specialPromotion");
  const effectiveCta = ctaText || t("shopNow");

  useEffect(() => {
    const node = bannerRef.current;
    if (!node || typeof IntersectionObserver === "undefined") return;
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
  }, [campaignType]);

  if (!hasImage) {
    return null;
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
