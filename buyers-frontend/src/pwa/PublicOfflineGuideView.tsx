import { useEffect, useRef, useState } from "react";
import { useLanguage } from "@alphatrade/shared";
import {
  readPublicGuide,
  type PublicOfflineGuideV1,
  type PublicGuideContent,
} from "./publicOfflineGuide";

const MAX_AGE_MS = 24 * 60 * 60 * 1000;
const textKeys = [
  "delivery_headline",
  "delivery_coverage",
  "delivery_metro_dispatch",
  "delivery_outstation_dispatch",
  "delivery_self_pickup",
] as const;

export default function PublicOfflineGuide() {
  const { t, language } = useLanguage();
  const [guide, setGuide] = useState<PublicOfflineGuideV1 | null>(() => readPublicGuide());
  const [open, setOpen] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const returnFocus = useRef(false);
  useEffect(() => {
    const changed = () => setGuide(readPublicGuide());
    window.addEventListener("storage", changed);
    return () => window.removeEventListener("storage", changed);
  }, []);
  useEffect(() => {
    if (!guide) return;
    const remaining = Date.parse(guide.fetched_at_utc) + MAX_AGE_MS - Date.now();
    const timer = window.setTimeout(
      () => {
        setGuide(readPublicGuide());
        setOpen(false);
      },
      Math.max(0, remaining + 1),
    );
    return () => window.clearTimeout(timer);
  }, [guide]);
  useEffect(() => {
    if (open) heading.current?.focus();
    else if (returnFocus.current) {
      returnFocus.current = false;
      trigger.current?.focus();
    }
  }, [open]);
  if (!guide) return null;
  const formatText = (content: PublicGuideContent, key: (typeof textKeys)[number]) =>
    content.localized[key]?.[language] || content.localized[key]?.en || content[key];
  const timestamp = new Intl.DateTimeFormat(language, {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "UTC",
  }).format(new Date(guide.fetched_at_utc));
  return (
    <section className="space-y-3 border-t border-slate-200 pt-4">
      {!open ? (
        <button
          ref={trigger}
          type="button"
          className="min-h-11 rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold focus-visible:outline-2"
          onClick={() => {
            const fresh = readPublicGuide();
            setGuide(fresh);
            if (fresh) setOpen(true);
          }}
        >
          {t("pwaGuideOpen")}
        </button>
      ) : (
        <div className="space-y-3 text-sm">
          <h2 ref={heading} tabIndex={-1} className="text-lg font-bold">
            {formatText(guide.content, "delivery_headline")}
          </h2>
          <p role="status">{t("pwaGuideWarning")}</p>
          <p>{t("pwaGuideSaved", { date: timestamp })}</p>
          <dl className="space-y-1">
            <div>
              <dt className="font-semibold">{t("pwaGuideDelivery")}</dt>
              <dd>{t(guide.content.delivery_enabled ? "pwaGuideEnabled" : "pwaGuideDisabled")}</dd>
            </div>
            <div>
              <dt className="font-semibold">{t("pwaGuidePickup")}</dt>
              <dd>{t(guide.content.pickup_enabled ? "pwaGuideEnabled" : "pwaGuideDisabled")}</dd>
            </div>
          </dl>
          {textKeys.slice(1).map((key) => (
            <p key={key} className="whitespace-pre-wrap break-words">
              {formatText(guide.content, key)}
            </p>
          ))}
          <button
            type="button"
            className="min-h-11 rounded-xl border border-slate-300 bg-white px-4 py-2 font-semibold focus-visible:outline-2"
            onClick={() => {
              returnFocus.current = true;
              setOpen(false);
            }}
          >
            {t("pwaGuideClose")}
          </button>
        </div>
      )}
    </section>
  );
}
