import { request, type RequestOptions } from "@alphatrade/shared/api";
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

export function getBusinessContent(signal?: AbortSignal) {
  return signal
    ? request<{ values: BusinessContentValues; defaults: BusinessContentValues }>(
        "/admin/business-content",
        { signal },
      )
    : request<{ values: BusinessContentValues; defaults: BusinessContentValues }>(
        "/admin/business-content",
      );
}

export function saveBusinessContent(values: Partial<BusinessContentValues>, reason: string) {
  const settingsValues = Object.fromEntries(
    Object.entries(values).filter(
      ([key]) =>
        ![
          "promo_banner_url",
          "promoBannerUrl",
          "promo_banner_link_url",
          "promo_banner_active",
          "campaign_type",
        ].includes(key),
    ),
  );
  return request<{ values: BusinessContentValues }>("/admin/business-content", {
    method: "PATCH",
    body: JSON.stringify({ values: settingsValues, reason }),
  });
}

export type CampaignAudience = {
  province?: string;
  district?: string;
  businessType?: string;
  purchasedCategory?: string;
  purchasedWithinDays?: number;
  inactiveDays?: number;
};

export type CampaignBroadcastIntent = {
  idempotencyKey: string;
  promotionRevisionId?: string;
  audience?: CampaignAudience;
  expectedAudienceCount: number;
};

export function broadcastPromo(intent: CampaignBroadcastIntent) {
  const options: RequestOptions = {
    method: "POST",
    headers: { "Idempotency-Key": intent.idempotencyKey },
    noAutomaticRetry: true,
  };
  options.body = JSON.stringify({
    ...(intent.audience ? { audience: intent.audience } : {}),
    expectedAudienceCount: intent.expectedAudienceCount,
    ...(intent.promotionRevisionId ? { promotionRevisionId: intent.promotionRevisionId } : {}),
  });
  return request<CampaignJobResponse & { ok: boolean }>(
    "/admin/business-content/broadcast",
    options,
  );
}

export function previewPromo(audience?: CampaignAudience, promotionRevisionId?: string) {
  return request<{ audience_count: number; audience_criteria: CampaignAudience | null }>(
    "/admin/business-content/broadcast/preview",
    {
      method: "POST",
      body: JSON.stringify({
        ...(audience && Object.keys(audience).length ? { audience } : {}),
        ...(promotionRevisionId ? { promotionRevisionId } : {}),
      }),
    },
  );
}

export type CampaignJobResponse = {
  job_id: string;
  campaign_type: string;
  status: "queued" | "processing" | "completed" | "failed";
  processed_count: number;
  sms_queued: number;
  emails_queued: number;
  notifications_created: number;
  last_error?: string | null;
  audience_count?: number;
  audience_criteria?: CampaignAudience | null;
};

export function getPromoBroadcastJob(jobId: string) {
  return request<CampaignJobResponse>(
    `/admin/business-content/broadcast/${encodeURIComponent(jobId)}`,
  );
}
