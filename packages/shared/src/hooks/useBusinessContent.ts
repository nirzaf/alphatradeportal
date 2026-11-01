import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { getBusinessContent } from "../api/businessContent";
import { queryKeys } from "../query/keys";
import type { BusinessContent } from "../types";

export const DEFAULT_BUSINESS_CONTENT: BusinessContent = {
  delivery_enabled: true,
  free_delivery_enabled: true,
  pickup_enabled: true,
  delivery_headline: "Islandwide wholesale logistics",
  delivery_free_threshold: 50000,
  delivery_coverage:
    "We deliver to all 25 districts in Sri Lanka with reliable wholesale logistics.",
  delivery_metro_dispatch: "Metro dispatch: 24 to 48 hours for Western & Central provinces.",
  delivery_outstation_dispatch:
    "Outstation dispatch: 48 to 72 hours for Northern, Eastern & Southern provinces.",
  delivery_self_pickup: "Self-pickup: Central Warehouse pickup available on weekdays.",
  warehouse_quality_message: "Every batch undergoes a shelf-life check before dispatch.",
  supplier_assurance_description:
    "We source from verified suppliers and prepare every wholesale order for dependable business purchasing.",
  damaged_replacement_description:
    "Report damaged goods promptly through support. Our operations team reviews replacement requests outside the portal order lifecycle.",
  batch_traceability_description:
    "Batch details are retained to support consistent quality follow-up after delivery.",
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
  promo_banner_next_change_at: null,
};

function normalizeBusinessContent(content: BusinessContent | undefined): BusinessContent {
  const source = content ?? DEFAULT_BUSINESS_CONTENT;
  const promoBannerUrl = source.promo_banner_url || source.promoBannerUrl || "";
  return {
    ...DEFAULT_BUSINESS_CONTENT,
    ...source,
    promo_banner_url: promoBannerUrl,
    promoBannerUrl,
    promo_banner_link_url: source.promo_banner_link_url ?? "",
    campaign_type: source.campaign_type ?? "promotional_offers",
    promo_banner_active: source.promo_banner_active ?? false,
    promo_banner_next_change_at: source.promo_banner_next_change_at ?? null,
  };
}

export function useBusinessContent(_authenticated?: boolean) {
  const queryClient = useQueryClient();
  const [now, setNow] = useState(() => Date.now());
  const query = useQuery({
    queryKey: queryKeys.businessContent(),
    queryFn: ({ signal }) => getBusinessContent(signal),
    staleTime: 10_000,
    retry: 0,
  });

  const nextChange = query.data?.content?.promo_banner_next_change_at;
  const nextChangeAt = nextChange ? Date.parse(nextChange) : Number.NaN;

  useEffect(() => {
    setNow(Date.now());
  }, [query.dataUpdatedAt]);

  useEffect(() => {
    if (!Number.isFinite(nextChangeAt)) return;
    if (nextChangeAt <= now) {
      void queryClient.invalidateQueries({ queryKey: queryKeys.businessContent() });
      return;
    }
    const delay = Math.min(nextChangeAt - now, 2_147_000_000);
    const timeout = window.setTimeout(() => {
      setNow(Date.now());
      void queryClient.invalidateQueries({ queryKey: queryKeys.businessContent() });
    }, delay);
    return () => window.clearTimeout(timeout);
  }, [nextChangeAt, now, query.dataUpdatedAt, queryClient]);

  const normalized = normalizeBusinessContent(query.data?.content);
  const effectiveContent =
    Number.isFinite(nextChangeAt) && now >= nextChangeAt
      ? {
          ...normalized,
          promo_banner_active: false,
          promo_banner_url: "",
          promoBannerUrl: "",
          promo_banner_link_url: "",
        }
      : normalized;

  return {
    content: effectiveContent,
    sourceContent: query.data?.content,
    sourceUpdatedAtMs: query.dataUpdatedAt,
    sourceIsSuccess: query.isSuccess,
    isFetching: query.isFetching,
    error: query.error instanceof Error ? query.error.message : "",
    refetch: async () => {
      await query.refetch().catch(() => undefined);
    },
  };
}
