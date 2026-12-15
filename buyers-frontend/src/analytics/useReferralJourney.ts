import { useCallback, useEffect, useRef } from "react";
import { recordReferralProgress, type ReferralStage } from "@/api/promotionAttribution";

export type ReferralMilestone = (stage: ReferralStage, products?: number[]) => void;

// Nothing is persisted in the browser. Before consent only screen progress lives in this tab.
// Closing this view, changing identity, or withdrawing discards any unreported steps.
export function useReferralJourney(
  product: number | null,
  buyerId: number | undefined,
  epoch: string | null | undefined,
  opened: number | undefined,
  restricted: boolean,
) {
  const journey = useRef<{
    product: number;
    stages: Set<ReferralStage>;
    buyer?: number;
    epoch?: string;
    id?: string;
    sent?: Set<ReferralStage>;
  } | null>(null);
  const first = useRef(true);
  const record: ReferralMilestone = useCallback((stage, products) => {
    const current = journey.current;
    if (!current || current.sent?.has(stage) || (products && !products.includes(current.product)))
      return;
    current.stages.add(stage);
    if (!current.epoch || !current.id || !current.buyer) return;
    // One event per stage and consent-scoped journey. The server also deduplicates replays.
    const stages = [...current.stages];
    current.sent ??= new Set();
    for (const step of stages) current.sent.add(step);
    current.stages.clear();
    // ui-feedback-ignore: Optional measurement must never block navigation, registration or an order.
    void recordReferralProgress(
      { journey_id: current.id, product_id: current.product, stages },
      current.epoch,
    ).catch(() => undefined);
  }, []);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      if (product) journey.current = { product, stages: new Set(["facebook_product_visit"]) };
    }
    const current = journey.current;
    if (!current) return;
    if (
      (current.buyer && current.buyer !== buyerId) ||
      (current.epoch && epoch !== current.epoch) ||
      restricted
    ) {
      journey.current = null;
      return;
    }
    if (buyerId) {
      current.buyer = buyerId;
      if (current.stages.has("otp_completed") && current.stages.has("registration_started"))
        current.stages.add("registration_completed");
    }
    if (epoch && buyerId && !current.id && typeof crypto.randomUUID === "function") {
      current.epoch = epoch;
      current.id = crypto.randomUUID();
      record("facebook_product_visit");
    }
  }, [product, buyerId, epoch, restricted, record]);
  useEffect(() => {
    if (opened) record("product_reopened", [opened]);
  }, [record, opened]);
  return record;
}
