import { Dialog, useLanguage } from "@alphatrade/shared";

export default function SupplierAssuranceModal({ onClose }: { onClose: () => void }) {
  const { t } = useLanguage();
  return (
    <Dialog kicker={t("qualityGuarantee")} title={t("supplierAssurance")} closeLabel={t("close")} onClose={onClose} className="infoDialog">
        <div className="infoContent">
          <h4>{t("supplierAssurance")}</h4>
          <p>{t("supplierAssuranceDesc")}</p>
          <ul>
            <li><b>{t("warehouseInspection")}:</b> {t("warehouseInspectionDesc")}</li>
            <li><b>{t("damagedReplacement")}:</b> {t("damagedReplacementDesc")}</li>
            <li><b>{t("batchTraceability")}:</b> {t("batchTraceabilityDesc")}</li>
          </ul>
          <div className="modalActions">
            <button type="button" onClick={onClose}>{t("close")}</button>
          </div>
        </div>
    </Dialog>
  );
}
