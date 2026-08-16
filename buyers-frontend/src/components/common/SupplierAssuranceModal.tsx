import { Dialog, useLanguage } from "@alphatrade/shared";

export default function SupplierAssuranceModal({ onClose }: { onClose: () => void }) {
  const { t } = useLanguage();
  return (
    <Dialog kicker={t("qualityGuarantee")} title={t("supplierAssurance")} closeLabel={t("close")} onClose={onClose}>
        <div className="space-y-4 text-xs text-slate-600">
          <h4 className="font-display font-bold text-sm text-ink">{t("supplierAssurance")}</h4>
          <p className="leading-relaxed">{t("supplierAssuranceDesc")}</p>
          <ul className="list-disc pl-5 space-y-2 marker:text-brand">
            <li><b className="text-ink">{t("warehouseInspection")}:</b> {t("warehouseInspectionDesc")}</li>
            <li><b className="text-ink">{t("damagedReplacement")}:</b> {t("damagedReplacementDesc")}</li>
            <li><b className="text-ink">{t("batchTraceability")}:</b> {t("batchTraceabilityDesc")}</li>
          </ul>
          <div className="flex justify-end pt-3 border-t border-slate-100">
            <button type="button" className="min-h-[40px] px-5 rounded-xl bg-brand hover:bg-brand-dark text-white font-bold text-xs cursor-pointer transition-colors" onClick={onClose}>{t("close")}</button>
          </div>
        </div>
    </Dialog>
  );
}
