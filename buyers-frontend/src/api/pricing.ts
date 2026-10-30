import { request } from "@alphatrade/shared/api";
import type { components } from "@alphatrade/shared";

export type PriceQuote = components["schemas"]["PriceQuoteOut"];
export type PriceQuoteItem = components["schemas"]["PriceQuoteItem"];

/** Read-only price calculation; the server revalidates again at submission. */
export function quotePrices(items: PriceQuoteItem[], signal?: AbortSignal): Promise<PriceQuote> {
  return request<PriceQuote>("/buyer/pricing/quote", {
    method: "POST",
    body: JSON.stringify({ items }),
    signal,
    noAutomaticRetry: true,
  });
}
