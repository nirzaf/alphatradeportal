import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider, type LocalizedProductValues } from "@alphatrade/shared";
import ProductFormFields, {
  type ProductFormErrors,
  type ProductFormState,
} from "@/components/dashboard/ProductFormFields";

const categories = [
  { id: 1, name: "Beverages", sortOrder: 1, active: true },
  { id: 2, name: "Offers", sortOrder: 2, active: true },
  { id: 3, name: "Featured", parentId: 2, sortOrder: 1, active: true },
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
) {
  return render(
    <LanguageProvider fixedLanguage="en">
      <ProductFormFields
        value={value}
        categories={categories}
        errors={errors}
        validationAttempt={validationAttempt}
        skuEditable={false}
        imageUploading={false}
        pendingPreviews={[]}
        onFieldChange={vi.fn()}
        onPriceUnitChange={onPriceUnitChange}
        onAdditionalCategoriesChange={onAdditionalCategoriesChange}
        onImageUpload={vi.fn()}
        onRemoveImage={vi.fn()}
      />
    </LanguageProvider>,
  );
}

describe("ProductFormFields localization tabs", () => {
  afterEach(() => cleanup());

  it("searches, selects, restores, and clears additional category assignments", () => {
    const onAdditionalCategoriesChange = vi.fn();
    renderFields(baseValue, {}, 0, onAdditionalCategoriesChange);

    expect(screen.getByText("Primary category (required)")).toBeTruthy();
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
    fireEvent.click(screen.getByRole("button", { name: "Remove Featured" }));
    expect(onAdditionalCategoriesChange).toHaveBeenLastCalledWith([]);
    fireEvent.click(screen.getByRole("button", { name: "Clear additional categories" }));
    expect(onAdditionalCategoriesChange).toHaveBeenLastCalledWith([]);
  });

  it("renders additional-category validation once and associates it with search", () => {
    const error = "Choose an active category.";
    renderFields(baseValue, { additional_category_ids: error });

    const search = screen.getByRole("searchbox", { name: "Search categories" });
    expect(search.getAttribute("aria-describedby")).toBe("additional-categories-error");
    expect(screen.getAllByText(error)).toHaveLength(1);
    expect(screen.getByRole("alert").id).toBe("additional-categories-error");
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

  function renderEditable(value: ProductFormState, skuAvailable: boolean | null = null) {
    return render(
      <LanguageProvider fixedLanguage="en">
        <ProductFormFields
          value={value}
          categories={categories}
          errors={{}}
          skuEditable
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

  it("keeps availability messaging only for a supplied SKU", () => {
    renderEditable({ ...baseValue, sku: "TEA-100" }, true);
    expect(screen.getByText("SKU is available.")).toBeTruthy();
    expect(screen.queryByText("Leave blank to auto-generate.")).toBeNull();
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
