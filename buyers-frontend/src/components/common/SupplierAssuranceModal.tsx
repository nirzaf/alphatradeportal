import { Dialog, useLanguage, type BusinessContent } from "@alphatrade/shared";

export default function SupplierAssuranceModal({ onClose, content }: { onClose: () => void; content: BusinessContent }) {
  const { t } = useLanguage();
  return (
    <Dialog kicker={t("qualityGuarantee")} title={t("supplierAssurance")} closeLabel={t("close")} onClose={onClose}>
        <div className="space-y-4 text-xs text-slate-600">
          <h4 className="font-display font-bold text-sm text-ink">{t("supplierAssurance")}</h4>
          <p className="leading-relaxed">{content.supplier_assurance_description}</p>
          <ul className="list-disc pl-5 space-y-2 marker:text-brand">
            <li><b className="text-ink">{t("warehouseInspection")}:</b> {content.warehouse_quality_message}</li>
            <li><b className="text-ink">{t("damagedReplacement")}:</b> {content.damaged_replacement_description}</li>
            <li><b className="text-ink">{t("batchTraceability")}:</b> {content.batch_traceability_description}</li>
          </ul>
          <div className="flex justify-end pt-3 border-t border-slate-100">
            <button type="button" className="min-h-[40px] px-5 rounded-xl bg-brand hover:bg-brand-dark text-white font-bold text-xs cursor-pointer transition-colors" onClick={onClose}>{t("close")}</button>
          </div>
        </div>
    </Dialog>
  );
}
