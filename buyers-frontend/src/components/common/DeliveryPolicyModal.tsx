import {
  Dialog,
  resolveLocalizedText,
  useLanguage,
  type BusinessContent,
} from "@alphatrade/shared";

export default function DeliveryPolicyModal({
  onClose,
  content,
}: {
  onClose: () => void;
  content: BusinessContent;
}) {
  const { t, formatCurrency, language } = useLanguage();
  const localized = content.localized;
  return (
    <Dialog
      kicker={t("logisticsTerms")}
      title={t("deliveryPolicy")}
      closeLabel={t("close")}
      onClose={onClose}
    >
      <div className="space-y-4 text-xs text-slate-600">
        <h4 className="font-display font-bold text-sm text-ink">
          {resolveLocalizedText(
            localized?.delivery_headline ?? content.delivery_headline,
            language,
          )}
        </h4>
        <p className="leading-relaxed">
          {resolveLocalizedText(
            localized?.delivery_coverage ?? content.delivery_coverage,
            language,
          )}
        </p>
        <ul className="list-disc pl-5 space-y-2 marker:text-brand">
          {content.delivery_enabled && content.free_delivery_enabled && (
            <li>
              {t("freeDeliveryRule", { amount: formatCurrency(content.delivery_free_threshold) })}
            </li>
          )}
          <li>
            {resolveLocalizedText(
              localized?.delivery_metro_dispatch ?? content.delivery_metro_dispatch,
              language,
            )}
          </li>
          <li>
            {resolveLocalizedText(
              localized?.delivery_outstation_dispatch ?? content.delivery_outstation_dispatch,
              language,
            )}
          </li>
          {content.delivery_enabled && content.pickup_enabled && (
            <li>
              {resolveLocalizedText(
                localized?.delivery_self_pickup ?? content.delivery_self_pickup,
                language,
              )}
            </li>
          )}
        </ul>
        <div className="flex justify-end pt-3 border-t border-slate-100">
          <button
            type="button"
            className="min-h-11 px-5 rounded-xl bg-brand hover:bg-brand-dark text-white font-bold text-xs cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2"
            onClick={onClose}
          >
            {t("gotIt")}
          </button>
        </div>
      </div>
    </Dialog>
  );
}
