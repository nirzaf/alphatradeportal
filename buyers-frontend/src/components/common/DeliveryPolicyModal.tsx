import { Dialog, useLanguage } from "@alphatrade/shared";

export default function DeliveryPolicyModal({ onClose }: { onClose: () => void }) {
  const { t } = useLanguage();
  return (
    <Dialog kicker={t("logisticsTerms")} title={t("deliveryPolicy")} closeLabel={t("close")} onClose={onClose} className="infoDialog">
        <div className="infoContent">
          <h4>{t("islandwideLogistics")}</h4>
          <p>{t("deliveryPolicyDesc")}</p>
          <ul>
            <li>{t("freeDeliveryRule")}</li>
            <li>{t("metroDispatch")}</li>
            <li>{t("outstationDispatch")}</li>
            <li>{t("selfPickup")}</li>
          </ul>
          <div className="modalActions">
            <button type="button" onClick={onClose}>{t("gotIt")}</button>
          </div>
        </div>
    </Dialog>
  );
}
