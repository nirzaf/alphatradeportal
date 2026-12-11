import { describe, expect, it } from "vitest";
import {
  buildMarketingCaptionTemplate,
  MARKETING_CAPTION_TEMPLATE_IDS,
} from "@/components/dashboard/marketingCaptionTemplates";

describe("deterministic marketing caption templates", () => {
  it("builds all six localized captions within the server code-point limit", () => {
    for (const id of MARKETING_CAPTION_TEMPLATE_IDS) {
      const result = buildMarketingCaptionTemplate(id, "Tea set");
      expect(result.valid).toBe(true);
      expect(result.captions.en).toContain("Tea set");
      expect(result.captions.ta).toContain("Tea set");
      expect(result.captions.si).toContain("Tea set");
      expect(result.codePointCounts.en).toBe([...result.captions.en].length);
      expect(result.codePointCounts.ta).toBe([...result.captions.ta].length);
      expect(result.codePointCounts.si).toBe([...result.captions.si].length);
      expect(result.codePointCounts.en).toBeLessThanOrEqual(500);
      expect(result.codePointCounts.ta).toBeLessThanOrEqual(500);
      expect(result.codePointCounts.si).toBeLessThanOrEqual(500);
    }
  });

  it("uses neutral product wording for missing, control-containing, or overlong names", () => {
    const missing = buildMarketingCaptionTemplate("availability");
    const controlName = buildMarketingCaptionTemplate("availability", "Tea\u0000set");
    const longName = buildMarketingCaptionTemplate("availability", "x".repeat(181));

    expect(missing.captions.en).toContain("this product");
    expect(controlName.captions.en).toContain("this product");
    expect(longName.captions.en).toContain("this product");
    expect(longName.captions.en).not.toContain("x".repeat(181));
  });

  it("does not infer stock, discount, category, or price facts", () => {
    for (const id of MARKETING_CAPTION_TEMPLATE_IDS) {
      const result = buildMarketingCaptionTemplate(id, "Tea set");
      for (const caption of Object.values(result.captions)) {
        expect(caption).not.toMatch(/\b(?:in stock|\d+% off|Rs\.?\s*\d+)\b/i);
      }
    }
  });
});
