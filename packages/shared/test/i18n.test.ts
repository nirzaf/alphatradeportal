import { describe, expect, it, vi } from "vitest";

import {
  categoryNames,
  formatCurrencyForLanguage,
  formatDateForLanguage,
  formatNumberForLanguage,
  statusNames,
  translate,
  translationDictionaries,
  type Language,
  type TranslationKey,
} from "../src/i18n";

const languages: Language[] = ["en", "ta", "si"];

function placeholders(value: string): string[] {
  return [...value.matchAll(/\{(\w+)\}/g)].map(match => match[1]).sort();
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
        expect(placeholders(translationDictionaries[language][key]), `${language}:${key}`).toEqual(expected);
      }
    }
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
    const formatted = Object.fromEntries(languages.map(language => [language, {
      currency: formatCurrencyForLanguage(language, 1234567.5),
      number: formatNumberForLanguage(language, 1234567.5),
      date: formatDateForLanguage(language, date),
    }]));

    expect(formatted.si.date).toMatch(/^2026 (?:නිකිණි|අගෝ) 14$/);
    expect({
      ...formatted,
      si: { ...formatted.si, date: "<localized August>" },
    }).toMatchSnapshot();
  });
});
