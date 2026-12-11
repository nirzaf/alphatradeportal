import type { Language } from "../i18n";

export type LocalizedText = {
  en: string;
  si: string;
  ta: string;
};

export function resolveLocalizedText(
  value: string | LocalizedText | null | undefined,
  language: Language,
  fallbackLanguage: Language = "en",
): string {
  if (typeof value === "string") return value;
  if (!value) return "";
  return value[language] || value[fallbackLanguage] || value.en || "";
}

export type BusinessContent = {
  whatsapp_contact_number?: string | null;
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
  promo_banner_next_change_at?: string | null;
};

export type BusinessContentLocalizedKey =
  | "delivery_headline"
  | "delivery_coverage"
  | "delivery_metro_dispatch"
  | "delivery_outstation_dispatch"
  | "delivery_self_pickup"
  | "warehouse_quality_message"
  | "supplier_assurance_description"
  | "damaged_replacement_description"
  | "batch_traceability_description"
  | "payment_disclaimer"
  | "finance_contact_message";
