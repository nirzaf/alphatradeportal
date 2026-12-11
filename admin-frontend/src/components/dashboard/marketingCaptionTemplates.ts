import { translate, type Language, type TranslationKey } from "@alphatrade/shared/i18n";

export type MarketingCaptionTemplateId =
  | "new-arrival"
  | "availability"
  | "product-spotlight"
  | "promotional-offer"
  | "buyer-registration"
  | "category-spotlight";

export const MARKETING_CAPTION_TEMPLATE_IDS: readonly MarketingCaptionTemplateId[] = [
  "new-arrival",
  "availability",
  "product-spotlight",
  "promotional-offer",
  "buyer-registration",
  "category-spotlight",
];

const templateCopy: Record<
  MarketingCaptionTemplateId,
  { nameKey: TranslationKey; captionKey: TranslationKey }
> = {
  "new-arrival": {
    nameKey: "marketingTemplateNewArrivalName",
    captionKey: "marketingCaptionNewArrival",
  },
  availability: {
    nameKey: "marketingTemplateAvailabilityName",
    captionKey: "marketingCaptionAvailability",
  },
  "product-spotlight": {
    nameKey: "marketingTemplateProductSpotlightName",
    captionKey: "marketingCaptionProductSpotlight",
  },
  "promotional-offer": {
    nameKey: "marketingTemplatePromotionalOfferName",
    captionKey: "marketingCaptionPromotionalOffer",
  },
  "buyer-registration": {
    nameKey: "marketingTemplateBuyerRegistrationName",
    captionKey: "marketingCaptionBuyerRegistration",
  },
  "category-spotlight": {
    nameKey: "marketingTemplateCategorySpotlightName",
    captionKey: "marketingCaptionCategorySpotlight",
  },
};

const languages: readonly Language[] = ["en", "ta", "si"];

function containsControlCharacters(value: string): boolean {
  return [...value].some((character) => {
    const codePoint = character.codePointAt(0)!;
    return codePoint <= 0x1f || codePoint === 0x7f;
  });
}

function safeProductName(value?: string): string | null {
  const name = value?.trim() ?? "";
  if (!name || [...name].length > 180 || containsControlCharacters(name)) return null;
  return name;
}

export function marketingCaptionTemplateNameKey(id: MarketingCaptionTemplateId): TranslationKey {
  return templateCopy[id].nameKey;
}

export function buildMarketingCaptionTemplate(
  id: MarketingCaptionTemplateId,
  productName?: string,
): {
  captions: Record<Language, string>;
  codePointCounts: Record<Language, number>;
  valid: boolean;
} {
  const sourceName = safeProductName(productName);
  const captions = Object.fromEntries(
    languages.map((language) => {
      const name = sourceName ?? translate(language, "marketingGenericProduct");
      return [language, translate(language, templateCopy[id].captionKey, { productName: name })];
    }),
  ) as Record<Language, string>;
  const codePointCounts = Object.fromEntries(
    languages.map((language) => [language, [...captions[language]].length]),
  ) as Record<Language, number>;
  const valid = languages.every(
    (language) =>
      captions[language].trim().length > 0 &&
      !captions[language].includes("\0") &&
      codePointCounts[language] <= 500,
  );
  return { captions, codePointCounts, valid };
}
