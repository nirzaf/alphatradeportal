import { describe, expect, it } from "vitest";
import { categoryPathLabel } from "../src/utils/categoryHierarchy";
import type { CategoryHierarchyNode } from "../src/types";

const nodes: CategoryHierarchyNode[] = [
  {
    id: 1,
    name: "Electronics",
    localized: { ta: "மின்னணு", si: "ඉලෙක්ට්‍රොනික" },
    path: ["Electronics"],
  },
  {
    id: 2,
    name: "Phones",
    parentId: 1,
    localized: { ta: "தொலைபேசிகள்", si: "දුරකථන" },
    path: ["Electronics", "Phones"],
  },
];

describe("localized category paths", () => {
  it("keeps English names as stable values", () => {
    expect(categoryPathLabel("Phones", "en", nodes)).toBe("Electronics › Phones");
    expect(nodes[1].name).toBe("Phones");
  });
  it("localizes every ancestor in Tamil and Sinhala", () => {
    expect(categoryPathLabel("Phones", "ta", nodes)).toBe("மின்னணு › தொலைபேசிகள்");
    expect(categoryPathLabel("Phones", "si", nodes)).toBe("ඉලෙක්ට්‍රොනික › දුරකථන");
  });
  it("supports legacy products and English fallback without hierarchy metadata", () => {
    expect(categoryPathLabel("Legacy", "ta", [], { en: "Legacy category" })).toBe(
      "Legacy category",
    );
    expect(categoryPathLabel("Legacy", "si")).toBe("Legacy");
  });
});
