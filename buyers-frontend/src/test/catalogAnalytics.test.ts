import { beforeEach, describe, expect, it, vi } from "vitest";

const sendCatalogAnalytics = vi.fn();
vi.mock("@alphatrade/shared/api", () => ({ sendCatalogAnalytics }));

const {
  flushCatalogAnalytics,
  pendingCatalogAnalyticsCount,
  resetCatalogAnalyticsForTests,
  trackCatalogEvent,
} = await import("@/analytics/catalogAnalytics");

describe("buyer catalog analytics", () => {
  beforeEach(() => {
    resetCatalogAnalyticsForTests();
    sessionStorage.clear();
    sendCatalogAnalytics.mockReset();
    sendCatalogAnalytics.mockResolvedValue({ accepted: 1, duplicates: 0 });
  });

  it("creates UUID-backed, bounded events and flushes them through the shared API", async () => {
    trackCatalogEvent("product_view", { productId: 7, category: "Snacks" });
    expect(pendingCatalogAnalyticsCount()).toBe(1);

    await flushCatalogAnalytics();

    const [events] = sendCatalogAnalytics.mock.calls[0];
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      eventType: "product_view",
      productId: 7,
      category: "Snacks",
    });
    expect(events[0].eventId).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
    expect(sessionStorage.getItem("atc.buyer.analytics.session")).toBe(events[0].sessionId);
    expect(pendingCatalogAnalyticsCount()).toBe(0);
  });

  it("drops failed batches without affecting the next catalog interaction", async () => {
    sendCatalogAnalytics.mockRejectedValueOnce(new Error("analytics unavailable"));
    trackCatalogEvent("catalog_view");
    await flushCatalogAnalytics();
    expect(pendingCatalogAnalyticsCount()).toBe(0);

    trackCatalogEvent("cart_opened");
    expect(pendingCatalogAnalyticsCount()).toBe(1);
  });
});
