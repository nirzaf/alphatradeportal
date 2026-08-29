import {
  Dialog,
  resolveLocalizedText,
  useLanguage,
  type BusinessContent,
} from "@alphatrade/shared";

export default function SupplierAssuranceModal({
  onClose,
  content,
}: {
  onClose: () => void;
  content: BusinessContent;
}) {
  const { t, language } = useLanguage();
  const localized = content.localized;
  return (
    <Dialog
      kicker={t("qualityGuarantee")}
      title={t("supplierAssurance")}
      closeLabel={t("close")}
      onClose={onClose}
    >
      <div className="space-y-4 text-xs text-slate-600">
        <h4 className="font-display font-bold text-sm text-ink">{t("supplierAssurance")}</h4>
        <p className="leading-relaxed">
          {resolveLocalizedText(
            localized?.supplier_assurance_description ?? content.supplier_assurance_description,
            language,
          )}
        </p>
        <ul className="list-disc pl-5 space-y-2 marker:text-brand">
          <li>
            <b className="text-ink">{t("warehouseInspection")}:</b>{" "}
            {resolveLocalizedText(
              localized?.warehouse_quality_message ?? content.warehouse_quality_message,
              language,
            )}
          </li>
          <li>
            <b className="text-ink">{t("damagedReplacement")}:</b>{" "}
            {resolveLocalizedText(
              localized?.damaged_replacement_description ?? content.damaged_replacement_description,
              language,
            )}
          </li>
          <li>
            <b className="text-ink">{t("batchTraceability")}:</b>{" "}
            {resolveLocalizedText(
              localized?.batch_traceability_description ?? content.batch_traceability_description,
              language,
            )}
          </li>
        </ul>
        <div className="flex justify-end pt-3 border-t border-slate-100">
          <button
            type="button"
            className="min-h-11 px-5 rounded-xl bg-brand hover:bg-brand-dark text-white font-bold text-xs cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2"
            onClick={onClose}
          >
            {t("close")}
          </button>
        </div>
      </div>
    </Dialog>
  );
}
