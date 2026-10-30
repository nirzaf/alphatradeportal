import { afterEach, describe, expect, it, vi } from "vitest";
import { readPublicGuide, sanitizePublicGuide, savePublicGuide } from "@/pwa/publicOfflineGuide";

const key = "atc:public-offline-guide:v1";
const now = Date.parse("2026-10-30T10:00:00.000Z");
const content = {
  delivery_enabled: true,
  pickup_enabled: false,
  delivery_headline: "Islandwide wholesale delivery",
  delivery_coverage:
    "We deliver to all 25 districts in Sri Lanka with reliable wholesale logistics.",
  delivery_metro_dispatch: "Metro dispatch: 24 to 48 hours for Western & Central provinces.",
  delivery_outstation_dispatch:
    "Outstation dispatch: 48 to 72 hours for Northern, Eastern & Southern provinces.",
  delivery_self_pickup: "Self-pickup: Central Warehouse pickup available on weekdays.",
  localized: {
    delivery_headline: {
      en: "Islandwide wholesale delivery",
      ta: "இலங்கை முழுவதும் மொத்த விநியோகம்",
      si: "දිවයින පුරා තොග බෙදාහැරීම",
    },
    delivery_coverage: {
      en: "We deliver to all 25 districts in Sri Lanka with reliable wholesale delivery service.",
      si: "ශ්‍රී ලංකාවේ දිස්ත්‍රික්ක 25ටම විශ්වාසදායක තොග බෙදාහැරීමේ සේවාවක් ලබා දෙමු.",
      ta: "இலங்கையின் 25 மாவட்டங்களுக்கும் நம்பகமான மொத்த விநியோக சேவையை வழங்குகிறோம்.",
    },
    delivery_metro_dispatch: {
      en: "Metro dispatch: 24 to 48 hours for Western and Central provinces.",
      si: "ප්‍රධාන නගර වෙත බෙදාහැරීම: බස්නාහිර සහ මධ්‍යම පළාත්වලට පැය 24–48ක්.",
      ta: "முக்கிய நகரங்களுக்கு விநியோகம்: மேல் மற்றும் மத்திய மாகாணங்களுக்கு 24–48 மணி நேரம்.",
    },
    delivery_outstation_dispatch: {
      en: "Outstation dispatch: 48 to 72 hours for Northern, Eastern and Southern provinces.",
      si: "පිට පළාත් වෙත බෙදාහැරීම: උතුරු, නැගෙනහිර සහ දකුණු පළාත්වලට පැය 48–72ක්.",
      ta: "வெளிமாவட்டங்களுக்கு விநியோகம்: வடக்கு, கிழக்கு மற்றும் தென் மாகாணங்களுக்கு 48–72 மணி நேரம்.",
    },
    delivery_self_pickup: {
      en: "Self-pickup: Central Warehouse pickup is available on weekdays.",
      si: "ස්වයං ලබාගැනීම: මධ්‍යම ගබඩාවෙන් වැඩ කරන දිනවල භාණ්ඩ ලබාගත හැක.",
      ta: "சுயமாகப் பெறுதல்: மத்திய கிடங்கிலிருந்து வேலை நாட்களில் பொருட்களைப் பெறலாம்.",
    },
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
      "Islandwide wholesale delivery",
    );
  });

  it("rejects expired, future, malformed, oversized and invalid snapshots", () => {
    const snapshot = { schema_version: 1, fetched_at_utc: new Date(now).toISOString(), content };
    for (const invalid of [
      "",
      "not json",
      JSON.stringify({ ...snapshot, fetched_at_utc: new Date(now - 86_400_001).toISOString() }),
      JSON.stringify({ ...snapshot, fetched_at_utc: new Date(now + 300_001).toISOString() }),
      JSON.stringify({ ...snapshot, schema_version: 2 }),
      JSON.stringify({ ...snapshot, content: { ...content, delivery_enabled: "true" } }),
      JSON.stringify({ ...snapshot, junk: "x".repeat(33_000) }),
    ]) {
      localStorage.setItem(key, invalid);
      expect(readPublicGuide(localStorage, now)).toBeNull();
      expect(localStorage.getItem(key)).toBeNull();
    }
    expect(sanitizePublicGuide({ ...content, delivery_headline: "x".repeat(501) })).toBeNull();
    expect(savePublicGuide(content, 0, localStorage, now)).toBe(false);
  });

  it("round-trips only the approved language fields without extending the original fetch time", () => {
    expect(savePublicGuide(content, now - 1000, localStorage, now)).toBe(true);
    const saved = readPublicGuide(localStorage, now)!;
    expect(saved.fetched_at_utc).toBe("2026-10-30T09:59:59.000Z");
    for (const field of [
      "delivery_headline",
      "delivery_coverage",
      "delivery_metro_dispatch",
      "delivery_outstation_dispatch",
      "delivery_self_pickup",
    ] as const) {
      expect(saved.content.localized[field]).toEqual(content.localized[field]);
    }
    expect(readPublicGuide(localStorage, now + 86_399_001)).toBeNull();
    expect(localStorage.getItem(key)).toBeNull();
  });

  it("accepts the backend legacy base-English and empty-translation fallback shape", () => {
    const localized = {
      delivery_headline: { en: content.delivery_headline, ta: "", si: "" },
      delivery_coverage: { en: content.delivery_coverage, ta: "", si: "" },
      delivery_metro_dispatch: { en: content.delivery_metro_dispatch, ta: "", si: "" },
      delivery_outstation_dispatch: { en: content.delivery_outstation_dispatch, ta: "", si: "" },
      delivery_self_pickup: { en: content.delivery_self_pickup, ta: "", si: "" },
    };
    expect(savePublicGuide({ ...content, localized }, now, localStorage, now)).toBe(true);
    expect(readPublicGuide(localStorage, now)?.content.localized).toEqual(localized);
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

  it("does not save common embedded currency forms in any approved text field", () => {
    for (const price of [
      "Delivery for 1,000 rupees",
      "Rs. 250",
      "250 LKR",
      "₹250",
      "රුපියල් 250",
      "ரூபாய் 250",
    ]) {
      expect(
        savePublicGuide({ ...content, delivery_coverage: price }, now, localStorage, now),
      ).toBe(false);
      expect(
        sanitizePublicGuide({
          ...content,
          localized: { delivery_headline: { ta: price } },
        }),
      ).toBeNull();
      expect(localStorage.getItem(key)).toBeNull();
    }
  });

  it("accepts only exact field- and language-specific defaults, not arbitrary editable text", () => {
    const fields = [
      "delivery_headline",
      "delivery_coverage",
      "delivery_metro_dispatch",
      "delivery_outstation_dispatch",
      "delivery_self_pickup",
    ] as const;
    // Includes plain names, obfuscated contact and prices with no currency marker.
    const unreviewed = [
      "Nimal Perera",
      "සේනක",
      "அருண்",
      "price twenty five thousand",
      "delivery 250",
      "help at example dot com",
      "Call zero seven seven one two three four five six seven",
      "A harmless custom delivery message",
    ];
    for (const field of fields) {
      for (const text of unreviewed) {
        expect(savePublicGuide({ ...content, [field]: text }, now, localStorage, now)).toBe(false);
        for (const language of ["en", "ta", "si"] as const) {
          expect(
            savePublicGuide(
              {
                ...content,
                localized: {
                  ...content.localized,
                  [field]: { ...content.localized[field], [language]: text },
                },
              },
              now,
              localStorage,
              now,
            ),
          ).toBe(false);
        }
        expect(localStorage.getItem(key)).toBeNull();
      }
      expect(sanitizePublicGuide({ ...content, [field]: `${content[field]} ` })).toBeNull();
      expect(
        sanitizePublicGuide({
          ...content,
          localized: {
            ...content.localized,
            [field]: { ...content.localized[field], ta: content.localized[field].si },
          },
        }),
      ).toBeNull();
    }
    expect(
      sanitizePublicGuide({ ...content, delivery_headline: content.delivery_coverage }),
    ).toBeNull();
  });

  it("removes legacy snapshots with unreviewed text, including on unsuccessful saves", () => {
    const legacy = {
      schema_version: 1,
      fetched_at_utc: new Date(now).toISOString(),
      content: { ...content, delivery_headline: "Nimal Perera" },
    };
    localStorage.setItem(key, JSON.stringify(legacy));
    expect(readPublicGuide(localStorage, now)).toBeNull();
    expect(localStorage.getItem(key)).toBeNull();

    localStorage.setItem(key, JSON.stringify(legacy));
    expect(savePublicGuide(null, 0, localStorage, now)).toBe(false);
    expect(localStorage.getItem(key)).toBeNull();

    localStorage.setItem(
      key,
      JSON.stringify({
        ...legacy,
        content: {
          ...content,
          localized: { ...content.localized, delivery_headline: { si: "සේනක" } },
        },
      }),
    );
    expect(readPublicGuide(localStorage, now)).toBeNull();
    expect(localStorage.getItem(key)).toBeNull();
  });

  it("rewrites valid legacy snapshots to remove unknown fields from the stored JSON", () => {
    localStorage.setItem(
      key,
      JSON.stringify({
        schema_version: 1,
        fetched_at_utc: new Date(now).toISOString(),
        content,
        private_note: "Nimal Perera",
      }),
    );
    expect(readPublicGuide(localStorage, now)?.content.delivery_headline).toBe(
      content.delivery_headline,
    );
    const raw = localStorage.getItem(key)!;
    for (const privateValue of ["Nimal Perera", "secret-token", "private@example.test", "price"]) {
      expect(raw).not.toContain(privateValue);
    }
    expect(JSON.parse(raw).content.localized.finance_contact_message).toBeUndefined();
  });

  it("fails closed if a legacy snapshot cannot be rewritten, and attempts removal", () => {
    const removeItem = vi.fn();
    const storage = {
      getItem: () =>
        JSON.stringify({
          schema_version: 1,
          fetched_at_utc: new Date(now).toISOString(),
          content,
        }),
      setItem: () => {
        throw new Error("blocked");
      },
      removeItem,
    } as unknown as Storage;
    expect(readPublicGuide(storage, now)).toBeNull();
    expect(removeItem).toHaveBeenCalledWith(key);
  });

  it("does not replace a newer valid snapshot with an older response", () => {
    expect(savePublicGuide(content, now, localStorage, now)).toBe(true);
    expect(
      savePublicGuide({ ...content, pickup_enabled: true }, now - 1000, localStorage, now),
    ).toBe(false);
    expect(readPublicGuide(localStorage, now)?.content.delivery_headline).toBe(
      "Islandwide wholesale delivery",
    );
    expect(readPublicGuide(localStorage, now)?.content.pickup_enabled).toBe(false);
  });

  it("does not replace a still-valid approved snapshot with new unreviewed text", () => {
    expect(savePublicGuide(content, now - 1000, localStorage, now)).toBe(true);
    const saved = localStorage.getItem(key);
    expect(
      savePublicGuide({ ...content, delivery_coverage: "Custom coverage" }, now, localStorage, now),
    ).toBe(false);
    expect(localStorage.getItem(key)).toBe(saved);
    expect(readPublicGuide(localStorage, now)?.fetched_at_utc).toBe("2026-10-30T09:59:59.000Z");
  });
});
