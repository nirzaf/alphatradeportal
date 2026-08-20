import { request } from "@alphatrade/shared/api";
import type { BusinessContentLocalizedKey, LocalizedText } from "@alphatrade/shared";

export type BusinessContentValues = {
  delivery_enabled: boolean;
  free_delivery_enabled: boolean;
  pickup_enabled: boolean;
  delivery_headline: string;
  delivery_free_threshold: number;
  delivery_coverage: string;
  delivery_metro_dispatch: string;
  delivery_outstation_dispatch: string;
  delivery_self_pickup: string;
  warehouse_quality_message: string;
  supplier_assurance_description: string;
  damaged_replacement_description: string;
  batch_traceability_description: string;
  payment_disclaimer: string;
  finance_contact_message: string;
  localized?: Partial<Record<BusinessContentLocalizedKey, LocalizedText>>;
  support_mobile_enabled: boolean;
  support_mobile_number: string;
  promo_banner_url?: string;
  promoBannerUrl?: string;
  promo_banner_link_url?: string;
  campaign_type?: "new_products" | "promotional_offers";
  promo_banner_active?: boolean;
};

export function getBusinessContent() {
  return request<{ values: BusinessContentValues; defaults: BusinessContentValues }>("/admin/business-content");
}

export function saveBusinessContent(values: Partial<BusinessContentValues>, reason: string) {
  return request<{ values: BusinessContentValues }>("/admin/business-content", {
    method: "PATCH",
    body: JSON.stringify({ values, reason }),
  });
}

export function broadcastPromo() {
  return request<{ ok: boolean; campaign_type: string; sms_queued: number; emails_queued: number; notifications_created: number }>(
    "/admin/business-content/broadcast",
    { method: "POST" },
  );
}
