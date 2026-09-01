import { describe, expect, it, vi } from "vitest";

import {
  categoryNames,
  formatCurrencyForLanguage,
  formatDateForLanguage,
  formatDateTimeForLanguage,
  formatNumberForLanguage,
  isTranslationKey,
  statusNames,
  translate,
  translationDictionaries,
  normalizeSinhalaText,
  type Language,
  type TranslationKey,
} from "../src/i18n";
import { translations } from "../src/i18n/translations";
import { resolveLocalizedText } from "../src/types/businessContent";

const languages: Language[] = ["en", "ta", "si"];

function placeholders(value: string): string[] {
  return [...value.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort();
}

describe("translation contract", () => {
  it("keeps every locale in exact key parity with English", () => {
    const englishKeys = Object.keys(translationDictionaries.en).sort();
    for (const language of languages) {
      expect(Object.keys(translationDictionaries[language]).sort()).toEqual(englishKeys);
    }
  });

  it("keeps interpolation placeholders identical across locales", () => {
    for (const key of Object.keys(translationDictionaries.en) as TranslationKey[]) {
      const expected = placeholders(translationDictionaries.en[key]);
      for (const language of languages) {
        expect(placeholders(translationDictionaries[language][key]), `${language}:${key}`).toEqual(
          expected,
        );
      }
    }
  });

  it("keeps runtime dictionaries Unicode-safe and free of known literal terminology", () => {
    const malformed = ["ප්ර", "ක්ර", "ව්යා", "විද්ය", "සත්යා", "ශ්රී", "අවශ්ය", "මූල්ය", "ද්ර"];
    const forbidden = [
      "කරත්තය",
      "සාප්පු කරත්තය",
      "නැව්ගත කර ඇත",
      "ප්‍රවාහන නැව්ගත කිරීම",
      "විකාශය කරන්න",
      "විකාශ",
      "විද්‍යුත් තැපැල් පිටත පෙට්ටිය",
      "විද්‍යුත් තැපෑල",
      "කපාහැරීමක්",
      "வெளிப்பெட்டி",
      "விக்காச",
      "ஒளிபர",
      "ஒளிபரப்பு",
    ];
    for (const language of ["ta", "si"] as const) {
      for (const [key, value] of Object.entries(translationDictionaries[language])) {
        expect(value, `${language}:${key}`).toBe(value.normalize("NFC"));
        expect(value, `${language}:${key}`).not.toContain("�");
        expect(
          Array.from(value).some((character) => {
            const codePoint = character.charCodeAt(0);
            return (
              codePoint <= 0x08 ||
              codePoint === 0x0b ||
              codePoint === 0x0c ||
              (codePoint >= 0x0e && codePoint <= 0x1f) ||
              codePoint === 0x7f
            );
          }),
          `${language}:${key}`,
        ).toBe(false);
        if (language === "si") {
          for (const sequence of malformed)
            expect(value, `${language}:${key}`).not.toContain(sequence);
        }
        for (const phrase of forbidden) expect(value, `${language}:${key}`).not.toContain(phrase);
      }
    }
  });

  it("keeps the canonical Sinhala source free of known malformed sequences", () => {
    const malformed = ["ප්ර", "ක්ර", "ව්යා", "විද්ය", "සත්යා", "ශ්රී", "මූල්ය", "අවශ්ය", "ද්ර"];
    for (const [key, value] of Object.entries(translations.si)) {
      expect(value, `si:${key}`).toBe(value.normalize("NFC"));
      for (const sequence of malformed) expect(value, `si:${key}`).not.toContain(sequence);
    }
  });

  it("retains approved technical tokens in translated UI copy", () => {
    const tokens = ["Admin", "OTP", "SMS", "SKU", "API"] as const;
    for (const [key, source] of Object.entries(translations.en)) {
      for (const token of tokens) {
        if (!new RegExp(`\\b${token}\\b`, "i").test(source)) continue;
        expect(translations.ta[key as keyof typeof translations.ta], `ta:${key}`).toContain(token);
        expect(translations.si[key as keyof typeof translations.si], `si:${key}`).toContain(token);
      }
    }
  });

  it("keeps approved values unchanged across locales", () => {
    const unchangedKeys = [
      "english",
      "tamil",
      "sinhala",
      "feedbackSourceAdmin",
      "systemAdmin",
      "notificationCampaignTitle",
      "brandName",
      "mfa",
      "sku",
      "rpoLabel",
      "rtoLabel",
      "correlationId",
      "actorRoleSuperAdmin",
      "actorRoleAdmin",
    ] as const;
    for (const key of unchangedKeys) {
      expect(translations.ta[key], `ta:${key}`).toBe(translations.en[key]);
      expect(translations.si[key], `si:${key}`).toBe(translations.en[key]);
    }
  });

  it("preserves approved wording for high-risk journeys", () => {
    expect(translate("si", "signOut")).toBe("ගිණුමෙන් පිටවන්න");
    expect(translate("si", "addToCart")).toBe("කාට් එකට එක් කරන්න");
    expect(translate("ta", "addToCart")).toBe("கார்ட்டில் சேர்க்கவும்");
    expect(translate("si", "shoppingCart")).toBe("කාට් එක");
    expect(translate("ta", "shoppingCart")).toBe("கார்ட்");
    expect(translate("si", "cartEmpty")).toBe("ඔබේ කාට් එක හිස්.");
    expect(translate("ta", "cartEmpty")).toBe("உங்கள் கார்ட் காலியாக உள்ளது");
    expect(translate("si", "emailOutbox")).toBe("යැවීමට නියමිත ඊමේල් පෝලිම");
    expect(translate("ta", "emailOutbox")).toBe("அனுப்ப வேண்டிய மின்னஞ்சல் வரிசை");
    expect(translate("si", "broadcastToAllBuyers")).toBe("සියලු ගැනුම්කරුවන්ට දැනුම්දීම යවන්න");
    expect(translate("ta", "broadcastToAllBuyers")).toBe(
      "அனைத்து வாங்குபவர்களுக்கும் அறிவிப்பை அனுப்பவும்",
    );
    expect(translate("si", "broadcastQueued", { count: 3 })).toBe(
      "ප්‍රචාරණ දැනුම්දීම ආරක්ෂිතව පෝලිමට එක් කර ඇත. මෙතෙක් ගැනුම්කරුවන් 3ක් සකසා ඇත.",
    );
    expect(translate("ta", "broadcastQueued", { count: 3 })).toBe(
      "பிரச்சார அறிவிப்பு பாதுகாப்பாக வரிசைப்படுத்தப்பட்டது. இதுவரை 3 வாங்குபவர்கள் செயலாக்கப்பட்டுள்ளனர்.",
    );
    expect(translate("si", "discountPercentage", { percent: 10 })).toBe("10% වට්ටම");
    expect(translate("si", "shipment")).toBe("බෙදාහැරීමේ පිටත් කිරීම");
    expect(translate("ta", "campaignType")).toBe("பிரச்சார வகை");
    expect(translate("si", "confirmCancelOrderDesc", { id: "AT-1" })).toContain("තොගය නිදහස්");
    expect(translate("ta", "allCaughtUp")).toBe("புதிய அறிவிப்புகள் எதுவும் இல்லை");
    expect(normalizeSinhalaText("අවශ්ය ප්රවෘත්තිය")).toBe("අවශ්‍ය ප්‍රවෘත්තිය");
  });

  it("keeps practical lifecycle, consent, and recovery wording aligned", () => {
    expect(statusNames.ta).toMatchObject({
      processing: "செயலாக்கப்படுகிறது",
      dispatched: "விநியோகத்திற்காக அனுப்பப்பட்டுள்ளது",
      delivered: "வழங்கப்பட்டுள்ளது",
    });
    expect(statusNames.si).toMatchObject({
      processing: "සකස් කරමින් පවතී",
      approved: "අනුමත කර ඇත",
      dispatched: "බෙදාහැරීමට පිටත් කර ඇත",
      delivered: "භාර දී ඇත",
      cancelled: "අවලංගු කර ඇත",
    });
    expect(translate("si", "resetLinkInvalid")).toBe(
      "මෙම මුරපද නැවත සැකසුම් සබැඳිය වලංගු නොවේ හෝ කල් ඉකුත් වී ඇත.",
    );
    expect(translate("si", "reviewOrderDescription", { amount: "රු. 10,000" })).toContain(
      "ඇණවුමක් ඉදිරිපත් කිරීමට",
    );
    expect(translate("si", "orderSubmitted", { id: "AT-1" })).toContain("ඉදිරිපත් කරන ලදී");
    expect(translate("si", "noOrders")).toContain("ඉදිරිපත් කර නැත");
    expect(translate("ta", "feedbackPrivacyNotice")).toContain("தொடர்பு விவரங்கள்");
    expect(translate("si", "feedbackPrivacyNotice")).toContain("සම්බන්ධතා තොරතුරු");
    expect(translate("ta", "feedbackPrivacyAcknowledgement")).toContain("புரிந்துகொண்டு");
    expect(translate("si", "feedbackPrivacyAcknowledgement")).toContain("තේරුම් ගෙන");
    expect(translate("si", "feedbackArtifactStorageUnavailable")).not.toContain("කලාකෘති");
    expect(translate("ta", "feedbackArtifactStorageUnavailable")).not.toContain("கலைப்பொருட்கள்");
  });

  it("recognizes only keys present in the canonical English dictionary", () => {
    expect(isTranslationKey("notificationOrderDeliveredBody")).toBe(true);
    expect(isTranslationKey("notificationFutureBody")).toBe(false);
  });

  it("resolves dynamic localized content with an English fallback", () => {
    const content = { en: "English", si: "සිංහල", ta: "" };
    expect(resolveLocalizedText(content, "si")).toBe("සිංහල");
    expect(resolveLocalizedText(content, "ta")).toBe("English");
  });

  it("renders the announcement threshold supplied by business content", () => {
    expect(translate("en", "announcementMessage", { amount: "Rs. 75,000" })).toContain(
      "Rs. 75,000",
    );
    expect(translate("ta", "announcementMessage", { amount: "ரூ. 75,000" })).toContain(
      "ரூ. 75,000",
    );
    expect(translate("si", "announcementMessage", { amount: "රු. 75,000" })).toContain(
      "රු. 75,000",
    );
  });

  it("does not silently leak English when a localized key is missing", () => {
    const warning = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const missingKey = "__missing_translation_test__" as TranslationKey;

    expect(translate("ta", missingKey)).toBe(`[missing:${missingKey}]`);
    expect(warning).toHaveBeenCalledWith(expect.stringContaining(missingKey));
    warning.mockRestore();
  });

  it("keeps category and status localization maps in key parity", () => {
    for (const map of [categoryNames, statusNames]) {
      const englishKeys = Object.keys(map.en).sort();
      expect(Object.keys(map.ta).sort()).toEqual(englishKeys);
      expect(Object.keys(map.si).sort()).toEqual(englishKeys);
    }
  });

  it("formats currency, numbers, and dates consistently for every locale", () => {
    const date = new Date("2026-08-14T00:00:00.000Z");
    const formatted = Object.fromEntries(
      languages.map((language) => [
        language,
        {
          currency: formatCurrencyForLanguage(language, 1234567.5),
          number: formatNumberForLanguage(language, 1234567.5),
          date: formatDateForLanguage(language, date),
        },
      ]),
    );

    expect(formatted.si.date).toMatch(/^2026 (?:නිකිණි|අගෝ) 14$/);
    expect({
      ...formatted,
      si: { ...formatted.si, date: "<localized August>" },
    }).toMatchSnapshot();
  });

  it("formats timestamps with both date and time", () => {
    const formatted = formatDateTimeForLanguage("en", new Date(2026, 7, 14, 9, 7, 5));

    expect(formatted).toContain("2026");
    expect(formatted).toMatch(/\d{1,2}:\d{2}:\d{2}/);
  });
});
