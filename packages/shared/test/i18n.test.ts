import { describe, expect, it, vi } from "vitest";

import {
  categoryNames,
  formatCurrencyForLanguage,
  formatDateForLanguage,
  formatDateTimeForLanguage,
  formatNumberForLanguage,
  statusNames,
  translate,
  translationDictionaries,
  normalizeSinhalaText,
  type Language,
  type TranslationKey,
} from "../src/i18n";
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
      "විද්‍යුත් තැපැල් පිටත පෙට්ටිය",
      "කපාහැරීමක්",
      "வெளிப்பெட்டி",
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

  it("preserves approved wording for high-risk journeys", () => {
    expect(translate("si", "signOut")).toBe("ගිණුමෙන් පිටවන්න");
    expect(translate("si", "addToCart")).toBe("කාට් එකට එක් කරන්න");
    expect(translate("ta", "addToCart")).toBe("கார்ட்டில் சேர்க்கவும்");
    expect(translate("si", "discountPercentage", { percent: 10 })).toBe("10% වට්ටම");
    expect(translate("si", "shipment")).toBe("බෙදාහැරීමේ පිටත් කිරීම");
    expect(translate("ta", "campaignType")).toBe("பிரச்சார வகை");
    expect(translate("si", "confirmCancelOrderDesc", { id: "AT-1" })).toContain("තොගය නිදහස්");
    expect(translate("ta", "allCaughtUp")).toBe("புதிய அறிவிப்புகள் எதுவும் இல்லை");
    expect(normalizeSinhalaText("අවශ්ය ප්රවෘත්තිය")).toBe("අවශ්‍ය ප්‍රවෘත්තිය");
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
