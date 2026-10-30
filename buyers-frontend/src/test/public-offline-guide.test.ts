import { afterEach, describe, expect, it, vi } from "vitest";
import { readPublicGuide, sanitizePublicGuide, savePublicGuide } from "@/pwa/publicOfflineGuide";

const key = "atc:public-offline-guide:v1";
const now = Date.parse("2026-10-30T10:00:00.000Z");
const content = {
  delivery_enabled: true,
  pickup_enabled: false,
  delivery_headline: "Islandwide delivery",
  delivery_coverage: "Delivery to all districts",
  delivery_metro_dispatch: "Metro dispatch within two days",
  delivery_outstation_dispatch: "Other areas within three days",
  delivery_self_pickup: "Pickup on weekdays",
  localized: {
    delivery_headline: { en: "Delivery", ta: "விநியோகம்", si: "බෙදාහැරීම" },
    finance_contact_message: { en: "secret contact" },
  },
  support_mobile_number: "+94 77 123 4567",
  finance_contact_message: "private@example.test",
  promo_banner_url: "https://example.test/banner",
  products: [{ price: 123 }],
  token: "secret-token",
};
afterEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
});

describe("public offline delivery snapshot", () => {
  it("strips non-whitelisted fields and never persists account, contact, price or banner data", () => {
    expect(savePublicGuide(content, now, localStorage, now)).toBe(true);
    const raw = localStorage.getItem(key)!;
    for (const forbidden of [
      "support_mobile",
      "finance_contact",
      "promo_banner",
      "products",
      "price",
      "secret-token",
      "private@example.test",
      "+94 77",
    ]) {
      expect(raw).not.toContain(forbidden);
    }
    expect(readPublicGuide(localStorage, now)?.content.delivery_headline).toBe(
      "Islandwide delivery",
    );
  });

  it("rejects expired, future, malformed, oversized and invalid snapshots", () => {
    const snapshot = { schema_version: 1, fetched_at_utc: new Date(now).toISOString(), content };
    for (const invalid of [
      "not json",
      JSON.stringify({ ...snapshot, fetched_at_utc: new Date(now - 86_400_001).toISOString() }),
      JSON.stringify({ ...snapshot, fetched_at_utc: new Date(now + 300_001).toISOString() }),
      JSON.stringify({ ...snapshot, schema_version: 2 }),
      JSON.stringify({ ...snapshot, content: { ...content, delivery_enabled: "true" } }),
      JSON.stringify({ ...snapshot, junk: "x".repeat(33_000) }),
    ]) {
      localStorage.setItem(key, invalid);
      expect(readPublicGuide(localStorage, now)).toBeNull();
    }
    expect(sanitizePublicGuide({ ...content, delivery_headline: "x".repeat(501) })).toBeNull();
    expect(savePublicGuide(content, 0, localStorage, now)).toBe(false);
  });

  it("round-trips only the approved language fields without extending the original fetch time", () => {
    expect(savePublicGuide(content, now - 1000, localStorage, now)).toBe(true);
    const saved = readPublicGuide(localStorage, now)!;
    expect(saved.fetched_at_utc).toBe("2026-10-30T09:59:59.000Z");
    expect(saved.content.localized.delivery_headline).toEqual({
      en: "Delivery",
      ta: "விநியோகம்",
      si: "බෙදාහැරීම",
    });
    expect(readPublicGuide(localStorage, now + 86_399_001)).toBeNull();
    expect(localStorage.getItem(key)).toBeNull();
  });

  it("rejects embedded contact details and keeps storage exceptions nonfatal", () => {
    for (const contact of [
      "Call +94 77 123 4567",
      "Email help@example.test",
      "Visit https://example.test",
      "Delivery fee LKR 250",
    ]) {
      expect(sanitizePublicGuide({ ...content, delivery_coverage: contact })).toBeNull();
    }
    const storage = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
    } as unknown as Storage;
    expect(readPublicGuide(storage, now)).toBeNull();
    expect(savePublicGuide(content, now, storage, now)).toBe(false);
  });

  it("does not replace a newer valid snapshot with an older response", () => {
    expect(savePublicGuide(content, now, localStorage, now)).toBe(true);
    expect(
      savePublicGuide({ ...content, delivery_headline: "Older" }, now - 1000, localStorage, now),
    ).toBe(false);
    expect(readPublicGuide(localStorage, now)?.content.delivery_headline).toBe(
      "Islandwide delivery",
    );
  });
});
