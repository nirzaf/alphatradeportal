import { X } from "lucide-react";
import { useLanguage } from "@alphatrade/shared";

export default function DeliveryPolicyModal({ onClose }: { onClose: () => void }) {
  const { t } = useLanguage();
  return (
    <>
      <div className="scrim" onClick={onClose} aria-hidden="true" />
      <div className="productModal" style={{ maxWidth: 500 }}>
        <div className="drawerHead">
          <div><span>{t("logisticsTerms")}</span><h2>{t("deliveryPolicy")}</h2></div>
          <button aria-label={t("close")} onClick={onClose}><X /></button>
        </div>
        <div style={{ padding: 24, fontSize: 13, lineHeight: 1.6, color: "#4a5668" }}>
          <h4 style={{ margin: "0 0 6px", color: "#17233b" }}>{t("islandwideLogistics")}</h4>
          <p>{t("deliveryPolicyDesc")}</p>
          <ul style={{ paddingLeft: 18, margin: "10px 0" }}>
            <li>{t("freeDeliveryRule")}</li>
            <li>{t("metroDispatch")}</li>
            <li>{t("outstationDispatch")}</li>
            <li>{t("selfPickup")}</li>
          </ul>
          <div className="modalActions" style={{ marginTop: 18 }}>
            <button type="button" onClick={onClose}>{t("gotIt")}</button>
          </div>
        </div>
      </div>
    </>
  );
}
