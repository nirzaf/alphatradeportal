import { Dialog, useLanguage } from "@alphatrade/shared";

export default function DeliveryPolicyModal({ onClose }: { onClose: () => void }) {
  const { t } = useLanguage();
  return (
    <Dialog kicker={t("logisticsTerms")} title={t("deliveryPolicy")} closeLabel={t("close")} onClose={onClose}>
        <div className="space-y-4 text-xs text-slate-600">
          <h4 className="font-display font-bold text-sm text-ink">{t("islandwideLogistics")}</h4>
          <p className="leading-relaxed">{t("deliveryPolicyDesc")}</p>
          <ul className="list-disc pl-5 space-y-2 marker:text-brand">
            <li>{t("freeDeliveryRule")}</li>
            <li>{t("metroDispatch")}</li>
            <li>{t("outstationDispatch")}</li>
            <li>{t("selfPickup")}</li>
          </ul>
          <div className="flex justify-end pt-3 border-t border-slate-100">
            <button type="button" className="min-h-[40px] px-5 rounded-xl bg-brand hover:bg-brand-dark text-white font-bold text-xs cursor-pointer transition-colors" onClick={onClose}>{t("gotIt")}</button>
          </div>
        </div>
    </Dialog>
  );
}
