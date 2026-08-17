import { Dialog, useLanguage, type BusinessContent } from "@alphatrade/shared";

export default function DeliveryPolicyModal({ onClose, content }: { onClose: () => void; content: BusinessContent }) {
  const { t, formatCurrency } = useLanguage();
  return (
    <Dialog kicker={t("logisticsTerms")} title={t("deliveryPolicy")} closeLabel={t("close")} onClose={onClose}>
        <div className="space-y-4 text-xs text-slate-600">
          <h4 className="font-display font-bold text-sm text-ink">{content.delivery_headline}</h4>
          <p className="leading-relaxed">{content.delivery_coverage}</p>
          <ul className="list-disc pl-5 space-y-2 marker:text-brand">
            {content.delivery_enabled && content.free_delivery_enabled && <li>{t("freeDeliveryRule", { amount: formatCurrency(content.delivery_free_threshold) })}</li>}
            <li>{content.delivery_metro_dispatch}</li>
            <li>{content.delivery_outstation_dispatch}</li>
            {content.delivery_enabled && content.pickup_enabled && <li>{content.delivery_self_pickup}</li>}
          </ul>
          <div className="flex justify-end pt-3 border-t border-slate-100">
            <button type="button" className="min-h-[40px] px-5 rounded-xl bg-brand hover:bg-brand-dark text-white font-bold text-xs cursor-pointer transition-colors" onClick={onClose}>{t("gotIt")}</button>
          </div>
        </div>
    </Dialog>
  );
}
