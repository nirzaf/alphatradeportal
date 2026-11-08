import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider, type LocalizedProductValues } from "@alphatrade/shared";
import ProductFormFields, {
  type ProductFormErrors,
  type ProductFormState,
} from "@/components/dashboard/ProductFormFields";

const categories = [
  { id: 1, name: "Beverages", sortOrder: 1, depth: 1, active: true, effectiveActive: true },
  { id: 2, name: "Offers", sortOrder: 2, depth: 1, active: true, effectiveActive: true },
  {
    id: 3,
    name: "Featured",
    parentId: 2,
    sortOrder: 1,
    depth: 2,
    active: true,
    effectiveActive: true,
  },
  {
    id: 4,
    name: "Tea",
    parentId: 1,
    sortOrder: 1,
    depth: 2,
    active: true,
    effectiveActive: true,
  },
  {
    id: 5,
    name: "Ceylon",
    parentId: 4,
    sortOrder: 1,
    depth: 3,
    active: true,
    effectiveActive: true,
  },
  {
    id: 6,
    name: "Dormant",
    parentId: 1,
    sortOrder: 2,
    depth: 2,
    active: false,
    effectiveActive: false,
  },
  { id: 7, name: "Orphan", sortOrder: 3, depth: 1, active: true, effectiveActive: true },
  { id: 8, name: "Paused", sortOrder: 4, depth: 1, active: false, effectiveActive: false },
  {
    id: 9,
    name: "Paused child",
    parentId: 8,
    sortOrder: 1,
    depth: 2,
    active: true,
    effectiveActive: false,
  },
];

const completeLocalized: LocalizedProductValues = {
  en: { name: "Ceylon Tea", description: "Black tea", pack: "case" },
  ta: { name: "இலங்கை தேநீர்", description: "கருப்பு தேநீர்", pack: "பெட்டி" },
  si: { name: "සිලෝන් තේ", description: "කළු තේ", pack: "කේස්" },
};

const baseValue: ProductFormState = {
  sku: "TEA",
  name: "Ceylon Tea",
  description: "Black tea",
  category: "Beverages",
  additional_category_ids: [],
  pack: "case",
  price_unit: "each",
  pieces_per_unit: "1",
  custom_unit_label: "",
  price: "100",
  stock: "10",
  show_stock_to_buyers: false,
  image_urls: [],
  localized: completeLocalized,
};

function renderFields(
  value: ProductFormState = baseValue,
  errors: ProductFormErrors = {},
  validationAttempt = 0,
  onAdditionalCategoriesChange = vi.fn(),
  onPriceUnitChange = vi.fn(),
  onFieldChange = vi.fn(),
  categoryList = categories,
  categoryState: { loading?: boolean; error?: string; onRetry?: () => void } = {},
  showLowStockThreshold = false,
) {
  return render(
    <LanguageProvider fixedLanguage="en">
      <ProductFormFields
        value={value}
        categories={categoryList}
        categoriesLoading={categoryState.loading}
        categoriesError={categoryState.error}
        onRetryCategories={categoryState.onRetry}
        errors={errors}
        validationAttempt={validationAttempt}
        skuEditable={false}
        imageUploading={false}
        pendingPreviews={[]}
        onFieldChange={onFieldChange}
        onPriceUnitChange={onPriceUnitChange}
        onAdditionalCategoriesChange={onAdditionalCategoriesChange}
        onImageUpload={vi.fn()}
        onRemoveImage={vi.fn()}
        showLowStockThreshold={showLowStockThreshold}
      />
    </LanguageProvider>,
  );
}

describe("ProductFormFields localization tabs", () => {
  afterEach(() => cleanup());

  it("searches, selects, restores, and clears additional category assignments", () => {
    const onAdditionalCategoriesChange = vi.fn();
    renderFields(baseValue, {}, 0, onAdditionalCategoriesChange);

    expect(screen.getByText("Main category (required)")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Choose other categories" }));
    fireEvent.change(screen.getByRole("searchbox", { name: "Search categories" }), {
      target: { value: "Feat" },
    });
    const featured = screen.getByRole("checkbox", { name: "Featured" });
    fireEvent.click(featured);
    expect(onAdditionalCategoriesChange).toHaveBeenCalledWith([3]);

    cleanup();
    renderFields(
      { ...baseValue, additional_category_ids: [3] },
      {},
      0,
      onAdditionalCategoriesChange,
    );
    expect((screen.getByRole("checkbox", { name: "Featured" }) as HTMLInputElement).checked).toBe(
      true,
    );
    onAdditionalCategoriesChange.mockClear();
    fireEvent.click(screen.getByRole("button", { name: "Hide category choices" }));
    expect(screen.queryByRole("checkbox", { name: "Featured" })).toBeNull();
    expect(screen.getByRole("button", { name: "Remove Featured" })).toBeTruthy();
    expect(onAdditionalCategoriesChange).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Remove Featured" }));
    expect(onAdditionalCategoriesChange).toHaveBeenLastCalledWith([]);
    fireEvent.click(screen.getByRole("button", { name: "Clear additional categories" }));
    expect(onAdditionalCategoriesChange).toHaveBeenLastCalledWith([]);
  });

  it("shows only root categories initially and requires just the main category", () => {
    renderFields({ ...baseValue, category: "" });

    const mainCategory = screen.getByRole("combobox", { name: "Main category (required)" });
    expect((mainCategory as HTMLSelectElement).required).toBe(true);
    expect((mainCategory as HTMLSelectElement).value).toBe("");
    expect(
      within(screen.getByRole("list", { name: "Category placement" })).getAllByRole("listitem"),
    ).toHaveLength(1);
    expect(
      Array.from((mainCategory as HTMLSelectElement).options).map((option) => option.value),
    ).toEqual(["", "Beverages", "Offers", "Orphan"]);
    expect(screen.queryByRole("combobox", { name: "Subcategory (optional)" })).toBeNull();
    expect(screen.queryByRole("combobox", { name: "Specific subcategory (optional)" })).toBeNull();
    expect(screen.getByText(/deepest selection is saved/i)).toBeTruthy();
  });

  it("derives the saved lineage and emits the chosen deepest category without mount changes", () => {
    const onFieldChange = vi.fn();
    const view = renderFields(
      { ...baseValue, category: "Beverages" },
      {},
      0,
      vi.fn(),
      vi.fn(),
      onFieldChange,
    );
    expect(
      (screen.getByRole("combobox", { name: "Main category (required)" }) as HTMLSelectElement)
        .value,
    ).toBe("Beverages");
    const subcategory = screen.getByRole("combobox", { name: "Subcategory (optional)" });
    expect(
      within(screen.getByRole("list", { name: "Category placement" })).getAllByRole("listitem"),
    ).toHaveLength(2);
    expect((subcategory as HTMLSelectElement).value).toBe("");
    expect(
      Array.from((subcategory as HTMLSelectElement).options).map((option) => option.value),
    ).toEqual(["", "Tea"]);
    expect(onFieldChange).not.toHaveBeenCalled();

    fireEvent.change(subcategory, { target: { value: "Tea" } });
    expect(onFieldChange).toHaveBeenLastCalledWith("category", "Tea");

    view.rerender(
      <LanguageProvider fixedLanguage="en">
        <ProductFormFields
          value={{ ...baseValue, category: "Tea" }}
          categories={categories}
          errors={{}}
          skuEditable={false}
          imageUploading={false}
          pendingPreviews={[]}
          onFieldChange={onFieldChange}
          onPriceUnitChange={vi.fn()}
          onAdditionalCategoriesChange={vi.fn()}
          onImageUpload={vi.fn()}
          onRemoveImage={vi.fn()}
        />
      </LanguageProvider>,
    );
    const leaf = screen.getByRole("combobox", { name: "Specific subcategory (optional)" });
    expect(
      within(screen.getByRole("list", { name: "Category placement" })).getAllByRole("listitem"),
    ).toHaveLength(3);
    expect((leaf as HTMLSelectElement).value).toBe("");
    fireEvent.change(leaf, { target: { value: "Ceylon" } });
    expect(onFieldChange).toHaveBeenLastCalledWith("category", "Ceylon");
    fireEvent.change(leaf, { target: { value: "" } });
    expect(onFieldChange).toHaveBeenLastCalledWith("category", "Tea");
    fireEvent.change(screen.getByRole("combobox", { name: "Subcategory (optional)" }), {
      target: { value: "" },
    });
    expect(onFieldChange).toHaveBeenLastCalledWith("category", "Beverages");
  });

  it("clears descendants when a different root is selected", () => {
    const onFieldChange = vi.fn();
    renderFields({ ...baseValue, category: "Ceylon" }, {}, 0, vi.fn(), vi.fn(), onFieldChange);
    fireEvent.change(screen.getByRole("combobox", { name: "Main category (required)" }), {
      target: { value: "Offers" },
    });
    expect(onFieldChange).toHaveBeenCalledWith("category", "Offers");
  });

  it("keeps inactive saved assignments visible but prevents choosing inactive descendants", () => {
    renderFields({ ...baseValue, category: "Dormant" });
    expect(screen.getByText(/Saved category “Dormant” is inactive/)).toBeTruthy();
    const subcategory = screen.getByRole("combobox", { name: "Subcategory (optional)" });
    expect((subcategory as HTMLSelectElement).value).toBe("Dormant");
    expect((subcategory as HTMLSelectElement).selectedOptions[0].disabled).toBe(true);
    expect(
      Array.from((subcategory as HTMLSelectElement).options).map((option) => option.value),
    ).toEqual(["", "Dormant", "Tea"]);
  });

  it("hides empty levels and excludes active descendants under an inactive ancestor", () => {
    renderFields({ ...baseValue, category: "Orphan" });
    expect(screen.queryByRole("combobox", { name: "Subcategory (optional)" })).toBeNull();

    cleanup();
    renderFields({ ...baseValue, category: "Paused child" });
    const mainCategory = screen.getByRole("combobox", { name: "Main category (required)" });
    expect(
      Array.from((mainCategory as HTMLSelectElement).options).map((option) => option.value),
    ).toEqual(["", "Paused", "Beverages", "Offers", "Orphan"]);
    const child = screen.getByRole("combobox", { name: "Subcategory (optional)" });
    expect((child as HTMLSelectElement).options[1].value).toBe("Paused child");
    expect((child as HTMLSelectElement).options[1].disabled).toBe(true);
    expect((child as HTMLSelectElement).options[2]).toBeUndefined();
  });

  it("does not invent a root for malformed category ancestry", () => {
    const cyclicCategories = [
      {
        id: 20,
        name: "Loop A",
        parentId: 21,
        sortOrder: 1,
        depth: 2,
        active: true,
        effectiveActive: true,
      },
      {
        id: 21,
        name: "Loop B",
        parentId: 20,
        sortOrder: 1,
        depth: 3,
        active: true,
        effectiveActive: true,
      },
    ];
    const onFieldChange = vi.fn();
    renderFields(
      { ...baseValue, category: "Loop A" },
      {},
      0,
      vi.fn(),
      vi.fn(),
      onFieldChange,
      cyclicCategories,
    );

    const mainCategory = screen.getByRole("combobox", { name: "Main category (required)" });
    expect((mainCategory as HTMLSelectElement).value).toBe("Loop A");
    expect(screen.getByText(/incomplete hierarchy data/i)).toBeTruthy();
    expect(screen.queryByRole("combobox", { name: "Subcategory (optional)" })).toBeNull();
    expect(onFieldChange).not.toHaveBeenCalled();
  });

  it("preserves unresolved category values and offers a retry after a fetch error", () => {
    const onRetry = vi.fn();
    const onFieldChange = vi.fn();
    renderFields(
      { ...baseValue, category: "Legacy category" },
      {},
      0,
      vi.fn(),
      vi.fn(),
      onFieldChange,
      [],
      { error: "Category service unavailable.", onRetry },
    );

    const mainCategory = screen.getByRole("combobox", { name: "Main category (required)" });
    expect((mainCategory as HTMLSelectElement).value).toBe("Legacy category");
    expect((mainCategory as HTMLSelectElement).disabled).toBe(true);
    expect(screen.getByText("Category service unavailable.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(onRetry).toHaveBeenCalledOnce();
    expect(onFieldChange).not.toHaveBeenCalled();

    cleanup();
    renderFields(
      { ...baseValue, category: "Removed category" },
      {},
      0,
      vi.fn(),
      vi.fn(),
      onFieldChange,
    );
    const refreshedMainCategory = screen.getByRole("combobox", {
      name: "Main category (required)",
    });
    expect((refreshedMainCategory as HTMLSelectElement).value).toBe("Removed category");
    expect((refreshedMainCategory as HTMLSelectElement).disabled).toBe(false);
    expect(screen.getByText(/not in the current category list/i)).toBeTruthy();
    fireEvent.change(refreshedMainCategory, { target: { value: "Offers" } });
    expect(onFieldChange).toHaveBeenLastCalledWith("category", "Offers");
  });

  it("renders additional-category validation once and associates it with search", () => {
    const error = "Choose an active category.";
    renderFields(baseValue, { additional_category_ids: error });

    const search = screen.getByRole("searchbox", { name: "Search categories" });
    expect(search.getAttribute("aria-describedby")).toBe("additional-categories-error");
    expect(screen.getAllByText(error)).toHaveLength(1);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByText(error).id).toBe("additional-categories-error");
  });

  it("associates multiple field errors and focuses one field without multiple alerts", async () => {
    const view = renderFields(baseValue, {
      name: "Enter a product name.",
      pack: "Enter a pack size.",
    });
    view.rerender(
      <LanguageProvider fixedLanguage="en">
        <ProductFormFields
          value={baseValue}
          categories={categories}
          errors={{ name: "Enter a product name.", pack: "Enter a pack size." }}
          validationAttempt={1}
          skuEditable={false}
          imageUploading={false}
          pendingPreviews={[]}
          onFieldChange={vi.fn()}
          onPriceUnitChange={vi.fn()}
          onAdditionalCategoriesChange={vi.fn()}
          onImageUpload={vi.fn()}
          onRemoveImage={vi.fn()}
        />
      </LanguageProvider>,
    );

    const name = screen.getByRole("textbox", {
      name: /Product name Enter a product name/,
    }) as HTMLInputElement;
    const pack = screen.getByRole("textbox", {
      name: /Pack size Enter a pack size/,
    }) as HTMLInputElement;
    await waitFor(() => expect(document.activeElement).toBe(name));
    expect(name.getAttribute("aria-invalid")).toBe("true");
    expect(name.getAttribute("aria-describedby")).toBe("product-name-error");
    expect(pack.getAttribute("aria-invalid")).toBe("true");
    expect(pack.getAttribute("aria-describedby")).toBe("product-localized-pack-error");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("offers the configurable localized selling units and emits supported selections", () => {
    const onPriceUnitChange = vi.fn();
    renderFields(baseValue, {}, 0, vi.fn(), onPriceUnitChange);
    const selector = screen.getByRole("combobox", { name: "Price unit" });
    expect(
      Array.from((selector as HTMLSelectElement).options).map((option) => [
        option.value,
        option.textContent?.trim(),
      ]),
    ).toEqual([
      ["each", "Each"],
      ["pcs", "Pieces"],
      ["card", "Card"],
      ["case", "Case"],
      ["box", "Box"],
      ["bottle", "Bottle"],
      ["pack", "Pack"],
      ["bundle", "Bundle"],
      ["custom", "Other / custom"],
    ]);
    fireEvent.change(selector, { target: { value: "box" } });
    expect(onPriceUnitChange).toHaveBeenLastCalledWith("box");
    expect(screen.getByText(/price is for one selected selling unit/i)).toBeTruthy();
  });

  it("shows the count, custom name, and price basis preview", () => {
    renderFields({
      ...baseValue,
      price: "900",
      price_unit: "box",
      pieces_per_unit: "36",
    });
    expect((screen.getByLabelText("Pieces per selling unit") as HTMLInputElement).value).toBe("36");
    expect(screen.getByText(/Box \(36 pcs\)/)).toBeTruthy();

    cleanup();
    renderFields({
      ...baseValue,
      price_unit: "custom",
      pieces_per_unit: "30",
      custom_unit_label: "Tray",
    });
    expect((screen.getByLabelText("Unit name") as HTMLInputElement).value).toBe("Tray");
    expect(screen.getByText(/Tray \(30 pcs\)/)).toBeTruthy();
  });

  it("preserves the selected legacy token until the count is deliberately changed", () => {
    const onPriceUnitChange = vi.fn();
    renderFields(
      { ...baseValue, price_unit: "40pc", pieces_per_unit: "40" },
      {},
      0,
      vi.fn(),
      onPriceUnitChange,
    );
    const selector = screen.getByRole("combobox", { name: "Price unit" });
    expect((selector as HTMLSelectElement).value).toBe("40pc");
    fireEvent.change(screen.getByLabelText("Pieces per selling unit"), {
      target: { value: "48" },
    });
    expect(onPriceUnitChange).toHaveBeenLastCalledWith("pcs");
  });

  it("disables autocomplete on product metadata in every locale", () => {
    const { container } = renderFields();
    for (const tab of ["English", "தமிழ்", "සිංහල"]) {
      fireEvent.click(screen.getByRole("button", { name: tab }));
      const fields = container.querySelectorAll(
        "input:not([type=file]):not([type=checkbox]), textarea, select",
      );
      expect(fields.length).toBeGreaterThan(0);
      for (const field of fields) expect(field.getAttribute("autocomplete")).toBe("off");
    }
  });

  it.each([
    ["English", true],
    ["தமிழ்", false],
    ["සිංහල", false],
  ])("requires the canonical product name only on the %s tab", (tab, required) => {
    renderFields();

    fireEvent.click(screen.getByRole("button", { name: tab }));

    expect((screen.getByLabelText("Product name") as HTMLInputElement).required).toBe(required);
  });

  it("keeps optional incomplete translations editable while showing complete translations", () => {
    renderFields({
      ...baseValue,
      localized: {
        ...completeLocalized,
        ta: { name: "", description: "", pack: "" },
      },
    });

    fireEvent.click(screen.getByRole("button", { name: "தமிழ்" }));
    expect((screen.getByLabelText("Product name") as HTMLInputElement).value).toBe("");
    expect((screen.getByLabelText("Product name") as HTMLInputElement).required).toBe(false);

    fireEvent.click(screen.getByRole("button", { name: "සිංහල" }));
    expect((screen.getByLabelText("Product name") as HTMLInputElement).value).toBe("සිලෝන් තේ");
    expect((screen.getByLabelText("Product name") as HTMLInputElement).required).toBe(false);
  });

  it("returns canonical name validation to English and focuses it for each attempt", async () => {
    const view = renderFields(baseValue, { name: "Product name is required." });
    const tamilTab = screen.getByRole("button", { name: "தமிழ்" });
    fireEvent.click(tamilTab);
    tamilTab.focus();

    view.rerender(
      <LanguageProvider fixedLanguage="en">
        <ProductFormFields
          value={baseValue}
          categories={categories}
          errors={{ name: "Product name is required." }}
          validationAttempt={1}
          skuEditable={false}
          imageUploading={false}
          pendingPreviews={[]}
          onFieldChange={vi.fn()}
          onPriceUnitChange={vi.fn()}
          onAdditionalCategoriesChange={vi.fn()}
          onImageUpload={vi.fn()}
          onRemoveImage={vi.fn()}
        />
      </LanguageProvider>,
    );

    const canonicalName = screen.getByLabelText(/Product name/) as HTMLInputElement;
    await waitFor(() => expect(document.activeElement).toBe(canonicalName));
    expect(screen.getByRole("button", { name: "English" }).getAttribute("aria-pressed")).toBe(
      "true",
    );
    expect(canonicalName.getAttribute("aria-invalid")).toBe("true");
    expect(canonicalName.getAttribute("aria-describedby")).toBe("product-name-error");

    fireEvent.click(tamilTab);
    tamilTab.focus();
    view.rerender(
      <LanguageProvider fixedLanguage="en">
        <ProductFormFields
          value={baseValue}
          categories={categories}
          errors={{ name: "Product name is required." }}
          validationAttempt={2}
          skuEditable={false}
          imageUploading={false}
          pendingPreviews={[]}
          onFieldChange={vi.fn()}
          onPriceUnitChange={vi.fn()}
          onAdditionalCategoriesChange={vi.fn()}
          onImageUpload={vi.fn()}
          onRemoveImage={vi.fn()}
        />
      </LanguageProvider>,
    );
    await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText(/Product name/)));
  });
});

describe("ProductFormFields optional SKU", () => {
  afterEach(() => cleanup());

  function renderEditable(
    value: ProductFormState,
    skuAvailable: boolean | null = null,
    skuOptional = true,
  ) {
    return render(
      <LanguageProvider fixedLanguage="en">
        <ProductFormFields
          value={value}
          categories={categories}
          errors={{}}
          skuEditable
          skuOptional={skuOptional}
          skuAvailable={skuAvailable}
          imageUploading={false}
          pendingPreviews={[]}
          onFieldChange={vi.fn()}
          onPriceUnitChange={vi.fn()}
          onAdditionalCategoriesChange={vi.fn()}
          onImageUpload={vi.fn()}
          onRemoveImage={vi.fn()}
        />
      </LanguageProvider>,
    );
  }

  it("marks SKU optional, shows the auto-generate hint once, and never requires a value", () => {
    renderEditable({ ...baseValue, sku: "" });
    const sku = screen.getByLabelText(/SKU/) as HTMLInputElement;
    expect(sku.required).toBe(false);
    // The visible hint is the only auto-generate copy; a placeholder would repeat it.
    expect(sku.getAttribute("placeholder")).toBeNull();
    expect(screen.getByText("Optional")).toBeTruthy();
    expect(screen.getAllByText("Leave blank to auto-generate.")).toHaveLength(1);
  });

  it("renders a non-editable SKU read-only without the Optional badge or hint", () => {
    renderFields({ ...baseValue, sku: "ATC-GH-261013-A7K9Q2" });
    const sku = screen.getByLabelText(/SKU/) as HTMLInputElement;
    expect(sku.readOnly).toBe(true);
    expect(sku.value).toBe("ATC-GH-261013-A7K9Q2");
    expect(screen.queryByText("Optional")).toBeNull();
    expect(screen.queryByText("Leave blank to auto-generate.")).toBeNull();
  });

  it("renders an editable required SKU without creation-only guidance", () => {
    renderEditable(baseValue, null, false);
    const sku = screen.getByRole("textbox", { name: "SKU" }) as HTMLInputElement;
    expect(sku.readOnly).toBe(false);
    expect(sku.required).toBe(true);
    expect(screen.queryByText("Optional")).toBeNull();
    expect(screen.queryByText("Leave blank to auto-generate.")).toBeNull();
  });

  it("keeps availability messaging only for a supplied SKU", () => {
    renderEditable({ ...baseValue, sku: "TEA-100" }, true);
    expect(screen.getByText("SKU is available.")).toBeTruthy();
    expect(screen.queryByText("Leave blank to auto-generate.")).toBeNull();
  });
});

describe("ProductFormFields low-stock threshold", () => {
  afterEach(() => cleanup());

  it("exposes the threshold only when the dedicated permission surface is enabled", () => {
    const view = renderFields(
      { ...baseValue, low_stock_threshold: "0" },
      {},
      0,
      vi.fn(),
      vi.fn(),
      vi.fn(),
      categories,
      {},
      true,
    );
    const threshold = screen.getByLabelText(/Low stock threshold/) as HTMLInputElement;
    expect(threshold.type).toBe("number");
    expect(threshold.min).toBe("0");
    expect(threshold.max).toBe("2147483647");
    expect(threshold.value).toBe("0");
    expect(screen.getByText(/Leave blank to disable alerts/)).toBeTruthy();

    view.unmount();
    renderFields();
    expect(screen.queryByLabelText(/Low stock threshold/)).toBeNull();
  });
});

it("converts Colombo times without using the browser timezone and rejects invalid dates", async () => {
  const { colomboInputToUtc, utcToColomboInput } =
    await import("@/components/dashboard/scheduledOfferForm");
  expect(colomboInputToUtc("2030-10-20T09:00")).toBe("2030-10-20T03:30:00.000Z");
  expect(utcToColomboInput("2030-10-20T03:30:00Z")).toBe("2030-10-20T09:00");
  expect(colomboInputToUtc("2030-02-30T09:00")).toBeNull();
  expect(colomboInputToUtc("2030-10-20")).toBeNull();
});

it("labels scheduled offer inputs and links inline errors", () => {
  renderFields(
    {
      ...baseValue,
      offer_price: "75",
      offer_starts_at: "2030-10-20T09:00",
      offer_ends_at: "2030-10-20T12:00",
    },
    { offer_ends_at: "Invalid period" },
  );
  expect(screen.getByLabelText("Scheduled offer price").getAttribute("type")).toBe("number");
  expect(screen.getByLabelText("Offer starts").getAttribute("type")).toBe("datetime-local");
  expect(screen.getByLabelText("Offer ends").getAttribute("aria-describedby")).toBe(
    "product-offer_ends_at-error",
  );
  cleanup();
});

vi.mock("../../../packages/shared/src/hooks/useEffectiveAccess", async () => {
  const { accessFixture } = await import("../../../packages/shared/test/accessFixture");
  return { useEffectiveAccess: () => accessFixture() };
});
