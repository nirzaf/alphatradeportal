import type { PromotionRevision } from "@/api/promotions";

// Display only. Mirror promotion_service.facebook_product_link for saved and
// approved previews. Signed previews and dispatch use the server's link.
export function facebookPostLink(revision: PromotionRevision): string {
  const buyerBase = revision.destinationUrl.split(/[?#]/, 1)[0].replace(/\/+$/, "");
  return `${buyerBase}/p/${encodeURIComponent(revision.revisionId)}?product=${revision.productId}&source=facebook`;
}
