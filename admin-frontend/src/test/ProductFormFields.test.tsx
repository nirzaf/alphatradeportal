import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider, type LocalizedProductValues } from "@alphatrade/shared";
import ProductFormFields, {
  type ProductFormErrors,
  type ProductFormState,
} from "@/components/dashboard/ProductFormFields";

const categories = [{ id: 1, name: "Beverages", sortOrder: 1, active: true }];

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
  pack: "case",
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
        onImageUpload={vi.fn()}
        onRemoveImage={vi.fn()}
      />
    </LanguageProvider>,
  );
}

describe("ProductFormFields localization tabs", () => {
  afterEach(() => cleanup());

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
          onImageUpload={vi.fn()}
          onRemoveImage={vi.fn()}
        />
      </LanguageProvider>,
    );
    await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText(/Product name/)));
  });
});
