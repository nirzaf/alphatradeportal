import { describe, expect, it } from "vitest";
import { sellingUnitLabel } from "../src/types";
import type { TranslationKey } from "../src/i18n";

const english = (key: TranslationKey, values?: Record<string, string | number>) => {
  if (key === "priceUnitEach") return "Each";
  if (key === "priceUnit10Pc") return "10 pcs";
  if (key === "priceUnit12Pc") return "12 pcs";
  if (key === "priceUnit24Pc") return "24 pcs";
  if (key === "priceUnit40Pc") return "40 pcs";
  if (key === "priceUnit60Pc") return "60 pcs";
  if (key === "priceUnitPieces") return "Pieces";
  if (key === "priceUnitBox") return "Box";
  if (key === "priceUnitCustom") return "Other (custom)";
  if (key === "sellingUnitPieceCount") return `${values?.count} pc`;
  if (key === "sellingUnitPiecesCount") return `${values?.count} pcs`;
  if (key === "sellingUnitWithContents") return `${values?.unit} (${values?.contents})`;
  throw new Error(`Unexpected translation key: ${key}`);
};

describe("selling unit labels", () => {
  it("keeps Each and legacy fixed-token labels stable", () => {
    expect(sellingUnitLabel("each", 1, null, english)).toBe("Each");
    expect(sellingUnitLabel("24pc", 24, null, english)).toBe("24 pcs");
  });

  it("localizes standard package composition with the contained count", () => {
    expect(sellingUnitLabel("box", 36, null, english)).toBe("Box (36 pcs)");
    expect(sellingUnitLabel("pcs", 1, null, english)).toBe("1 pc");
    expect(sellingUnitLabel("pcs", 48, null, english)).toBe("48 pcs");
  });

  it("preserves custom author text as text and includes its snapshotted count", () => {
    expect(sellingUnitLabel("custom", 30, "<b>Tray</b>", english)).toBe("<b>Tray</b> (30 pcs)");
  });
});
