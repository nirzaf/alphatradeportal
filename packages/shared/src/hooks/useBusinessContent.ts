import { useCallback, useEffect, useState } from "react";
import { getBusinessContent } from "../api/businessContent";
import type { BusinessContent } from "../types";

export const DEFAULT_BUSINESS_CONTENT: BusinessContent = {
  delivery_enabled: true,
  free_delivery_enabled: true,
  pickup_enabled: true,
  delivery_headline: "Islandwide wholesale logistics",
  delivery_free_threshold: 50000,
  delivery_coverage: "We deliver to all 25 districts in Sri Lanka with reliable wholesale logistics.",
  delivery_metro_dispatch: "Metro dispatch: 24 to 48 hours for Western & Central provinces.",
  delivery_outstation_dispatch: "Outstation dispatch: 48 to 72 hours for Northern, Eastern & Southern provinces.",
  delivery_self_pickup: "Self-pickup: Central Warehouse pickup available on weekdays.",
  warehouse_quality_message: "Every batch undergoes a shelf-life check before dispatch.",
  supplier_assurance_description: "We source from verified suppliers and prepare every wholesale order for dependable business purchasing.",
  damaged_replacement_description: "Report damaged goods promptly through support. Our operations team reviews replacement requests outside the portal order lifecycle.",
  batch_traceability_description: "Batch details are retained to support consistent quality follow-up after delivery.",
  payment_disclaimer: "Payment will be arranged separately after order submission.",
  finance_contact_message: "Contact finance for payment terms",
  localized: {},
  support_mobile_enabled: true,
  support_mobile_number: "+94 77 123 4567",
  promo_banner_url: "",
  promoBannerUrl: "",
  promo_banner_link_url: "",
  campaign_type: "promotional_offers" as const,
  promo_banner_active: false,
};

export function useBusinessContent(_authenticated?: boolean) {
  const [content, setContent] = useState<BusinessContent>(DEFAULT_BUSINESS_CONTENT);
  const [isFetching, setIsFetching] = useState(false);
  const [error, setError] = useState("");

  const fetchContent = useCallback(() => {
    setIsFetching(true);
    return getBusinessContent()
      .then((response) => {
        const promoBannerUrl =
          response.content.promo_banner_url ||
          response.content.promoBannerUrl ||
          "";
        setContent({
          ...DEFAULT_BUSINESS_CONTENT,
          ...response.content,
          promo_banner_url: promoBannerUrl,
          promoBannerUrl,
          promo_banner_link_url: response.content.promo_banner_link_url ?? "",
          campaign_type: response.content.campaign_type ?? "promotional_offers",
          promo_banner_active: response.content.promo_banner_active ?? false,
        });
        setError("");
      })
      .catch((cause) => setError(cause instanceof Error ? cause.message : ""))
      .finally(() => setIsFetching(false));
  }, []);

  useEffect(() => {
    void fetchContent();
  }, [fetchContent]);

  return { content, isFetching, error, refetch: fetchContent };
}
