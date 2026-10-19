import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { Product } from "@alphatrade/shared";
import { LanguageProvider } from "@alphatrade/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import ProductDetailDrawer from "@/components/catalog/ProductDetailDrawer";
import { ProductCard } from "@/components/catalog/ProductCard";
import { CartProvider, useCart } from "@/contexts/CartContext";

afterEach(cleanup);

const product: Product = {
  id: 7,
  sku: "TEA-007",
  name: "Bulk tea",
  category: "Tea",
  pack: "12 x 500g",
  priceUnit: "12pc",
  price: 100,
  oldPrice: 120,
  stock: 6,
  inStock: true,
  min: 2,
  increment: 2,
  maxQuantity: 6,
  images: ["/tea-front.jpg", "/tea-side.jpg"],
  description: "Wholesale tea",
};

function renderCard(
  props: Partial<React.ComponentProps<typeof ProductCard>> = {},
  language: "en" | "ta" | "si" = "en",
) {
  return render(
    <LanguageProvider fixedLanguage={language}>
      <ProductCard
        product={product}
        isFavorite={false}
        onToggleFavorite={vi.fn()}
        onProductClick={vi.fn()}
        onAddToCart={vi.fn()}
        {...props}
      />
    </LanguageProvider>,
  );
}

describe("catalog purchase presentation", () => {
  it("shows the product-specific unit with the numeric price", () => {
    renderCard();
    expect(screen.getByText("12 x 500g")).toBeTruthy();
    expect(screen.getByText("/ 12 pcs")).toBeTruthy();
  });

  it.each(["", "   "])("omits a blank pack row while keeping purchase details (%j)", (pack) => {
    const { container } = renderCard({ product: { ...product, pack } });

    expect(container.querySelector("p.truncate")).toBeNull();
    expect(screen.getByText("Bulk tea")).toBeTruthy();
    expect(screen.getByText("/ 12 pcs")).toBeTruthy();
    expect(screen.getByRole("button", { name: /add to cart/i })).toBeTruthy();
  });

  it.each([
    {
      language: "en" as const,
      localized: { en: { pack: "English carton" } },
      expectedPack: "English carton",
      expectedUnit: "12 pcs",
    },
    {
      language: "ta" as const,
      localized: { ta: { pack: "தமிழ் பெட்டி" } },
      expectedPack: "தமிழ் பெட்டி",
      expectedUnit: "12 துண்டுகள்",
    },
    {
      language: "si" as const,
      localized: { si: { pack: "සිංහල පෙට්ටිය" } },
      expectedPack: "සිංහල පෙට්ටිය",
      expectedUnit: "කෑලි 12",
    },
  ])(
    "shows valid $language-localized pack text when base pack is empty",
    ({ language, localized, expectedPack, expectedUnit }) => {
      renderCard({ product: { ...product, pack: "", localized } }, language);

      expect(screen.getByText(expectedPack)).toBeTruthy();
      expect(screen.getByText(`/ ${expectedUnit}`)).toBeTruthy();
    },
  );

  it("omits a whitespace-only localized pack value", () => {
    const { container } = renderCard({
      product: { ...product, localized: { en: { pack: " \t " } } },
    });

    expect(container.querySelector("p.truncate")).toBeNull();
    expect(screen.getByText("/ 12 pcs")).toBeTruthy();
  });
  it("keeps card controls aligned with cart MOQ and increments", () => {
    const onToggleFavorite = vi.fn();
    const onProductClick = vi.fn();
    const onAddToCart = vi.fn();
    const onSetCartQty = vi.fn();
    const onDecreaseCart = vi.fn();
    renderCard({
      isFavorite: true,
      onToggleFavorite,
      onProductClick,
      onAddToCart,
      onSetCartQty,
      onDecreaseCart,
      inCartQty: 2,
    });

    fireEvent.click(screen.getByRole("button", { name: /favorite/i }));
    fireEvent.click(screen.getByRole("button", { name: "Bulk tea" }));
    fireEvent.click(screen.getByRole("button", { name: /decrease bulk tea/i }));
    fireEvent.click(screen.getByRole("button", { name: /increase bulk tea/i }));
    const quantityInput = screen.getByRole("textbox");
    fireEvent.change(quantityInput, { target: { value: "5" } });
    fireEvent.blur(quantityInput);

    expect(onToggleFavorite).toHaveBeenCalledWith(product.id);
    expect(onProductClick).toHaveBeenCalledWith(product);
    expect(onDecreaseCart).toHaveBeenCalledWith(product);
    expect(onSetCartQty).toHaveBeenCalledWith(product, 6);
    expect(screen.getByText(/2 in cart/i)).toBeTruthy();
  });

  it("does not change a valid quantity or cart value on an untouched blur", () => {
    const onSetCartQty = vi.fn();
    renderCard({ onSetCartQty, inCartQty: 4 });
    const quantityInput = screen.getByRole("textbox");

    fireEvent.focus(quantityInput);
    fireEvent.blur(quantityInput);

    expect((quantityInput as HTMLInputElement).value).toBe("4");
    expect(onSetCartQty).not.toHaveBeenCalled();
  });

  it("adds the MOQ and exposes an unavailable state when stock is below MOQ", () => {
    const onAddToCart = vi.fn();
    const { rerender } = renderCard({ onAddToCart });
    fireEvent.click(screen.getByRole("button", { name: /add to cart/i }));
    expect(onAddToCart).toHaveBeenCalledWith(product, 2);

    const unavailable = { ...product, stock: 1 };
    rerender(
      <LanguageProvider>
        <ProductCard
          product={unavailable}
          isFavorite={false}
          onToggleFavorite={vi.fn()}
          onProductClick={vi.fn()}
          onAddToCart={onAddToCart}
        />
      </LanguageProvider>,
    );
    expect(
      (screen.getByRole("button", { name: /add to cart/i }) as HTMLButtonElement).disabled,
    ).toBe(true);
  });

  it("advertises responsive card derivatives while retaining the original fallback", () => {
    const responsiveProduct: Product = {
      ...product,
      imageSources: [
        { url: "/tea-320.webp", width: 320, height: 160, type: "image/webp" },
        { url: "/tea-640.webp", width: 640, height: 320, type: "image/webp" },
      ],
    };
    const { container } = renderCard({ product: responsiveProduct });

    const image = container.querySelector("img") as HTMLImageElement;
    const source = image.parentElement?.querySelector("source");
    expect(image.getAttribute("src")).toBe("/tea-front.jpg");
    expect(source?.getAttribute("srcset")).toContain("/tea-320.webp 320w");
    expect(source?.getAttribute("sizes")).toContain("92vw");
  });
});

describe("product detail purchase flow", () => {
  it("omits the pack label and value together when effective pack text is blank", () => {
    const packlessProduct: Product = {
      ...product,
      pack: "",
      localized: { en: { pack: " \t " } },
    };
    render(
      <LanguageProvider fixedLanguage="en">
        <CartProvider products={[packlessProduct]}>
          <ProductDetailDrawer product={packlessProduct} onClose={vi.fn()} />
        </CartProvider>
      </LanguageProvider>,
    );

    expect(screen.queryByText("Pack size")).toBeNull();
    expect(screen.queryByText("12 x 500g")).toBeNull();
    expect(screen.getByText("TEA-007")).toBeTruthy();
    expect(screen.getByText("/ 12 pcs")).toBeTruthy();
  });

  it.each([
    {
      language: "ta" as const,
      localized: { ta: { pack: "தமிழ் பெட்டி" } },
      expectedPack: "தமிழ் பெட்டி",
      expectedUnit: "12 துண்டுகள்",
    },
    {
      language: "si" as const,
      localized: { si: { pack: "සිංහල පෙට්ටිය" } },
      expectedPack: "සිංහල පෙට්ටිය",
      expectedUnit: "කෑලි 12",
    },
  ])(
    "shows valid $language-localized pack text when base pack is empty",
    ({ language, localized, expectedPack, expectedUnit }) => {
      const localizedOnlyProduct = { ...product, pack: "", localized };
      render(
        <LanguageProvider fixedLanguage={language}>
          <CartProvider products={[localizedOnlyProduct]}>
            <ProductDetailDrawer product={localizedOnlyProduct} onClose={vi.fn()} />
          </CartProvider>
        </LanguageProvider>,
      );

      expect(screen.getByText(expectedPack)).toBeTruthy();
      expect(screen.getByText(`/ ${expectedUnit}`)).toBeTruthy();
    },
  );

  it("uses MOQ and increment controls and supports image navigation", () => {
    const onClose = vi.fn();
    render(
      <LanguageProvider>
        <CartProvider products={[product]}>
          <ProductDetailDrawer product={product} onClose={onClose} />
        </CartProvider>
      </LanguageProvider>,
    );

    expect(screen.getByText("TEA-007")).toBeTruthy();
    expect(screen.getByText("/ 12 pcs")).toBeTruthy();
    expect(screen.getAllByText(/save/i).length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole("button", { name: /add to cart/i }));
    expect(screen.getByText(/2 in cart/i)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /increase bulk tea/i }));
    expect(screen.getByText(/4 in cart/i)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /decrease bulk tea/i }));
    expect(screen.getByText(/2 in cart/i)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /next product image/i }));
    fireEvent.click(screen.getByRole("button", { name: /view full screen/i }));
    fireEvent.keyDown(document, { key: "ArrowRight" });
    fireEvent.keyDown(document, { key: "ArrowLeft" });
    fireEvent.click(screen.getAllByRole("button", { name: /close full screen/i })[1]);
    fireEvent.click(screen.getByRole("button", { name: /^close$/i }));
    expect(onClose).toHaveBeenCalled();
  });
});

function CartEdgeHarness({ product: currentProduct }: { product: Product }) {
  const { add, decrease, getProductQty, setProductQty } = useCart();
  return (
    <>
      <output data-testid="edge-quantity">{getProductQty(currentProduct.id)}</output>
      <button type="button" onClick={() => add(999)}>
        missing-add
      </button>
      <button type="button" onClick={() => decrease(999)}>
        missing-decrease
      </button>
      <button type="button" onClick={() => setProductQty(currentProduct.id, 100)}>
        set-edge
      </button>
    </>
  );
}

it("rejects cart writes for missing products and stock below MOQ", () => {
  const unavailable = { ...product, stock: 1 };
  render(
    <CartProvider products={[unavailable]}>
      <CartEdgeHarness product={unavailable} />
    </CartProvider>,
    { wrapper: LanguageProvider },
  );
  fireEvent.click(screen.getByRole("button", { name: "missing-add" }));
  fireEvent.click(screen.getByRole("button", { name: "missing-decrease" }));
  fireEvent.click(screen.getByRole("button", { name: "set-edge" }));
  expect(screen.getByTestId("edge-quantity").textContent).toBe("0");
});

describe("saved product descriptions", () => {
  function detail(overrides: Partial<Product>, language: "en" | "ta" | "si" = "en") {
    return render(
      <LanguageProvider fixedLanguage={language}>
        <CartProvider products={[product]}>
          <ProductDetailDrawer product={{ ...product, ...overrides }} onClose={vi.fn()} />
        </CartProvider>
      </LanguageProvider>,
    );
  }
  it("shows the saved base description with line breaks when no translations exist", () => {
    const description = "Made from stainless steel.\nPack of 12; dishwasher safe.";
    detail({ description, localized: null });
    const text = screen.getByText("Made from stainless steel. Pack of 12; dishwasher safe.");
    expect(text.textContent).toBe(description);
    expect(text.className).toContain("whitespace-pre-wrap");
    expect(screen.queryByText(/This wholesale product is sourced/)).toBeNull();
  });
  it("uses the selected translation and falls back to the saved base description", () => {
    detail({ localized: { ta: { description: "தமிழ் தயாரிப்பு விளக்கம்" } } }, "ta");
    expect(screen.getByText("தமிழ் தயாரிப்பு விளக்கம்")).toBeTruthy();
    cleanup();
    detail({ localized: { ta: { name: "தேநீர்" } } }, "ta");
    expect(screen.getByText("Wholesale tea")).toBeTruthy();
  });
  it("renders description markup as text and reports a missing description honestly", () => {
    const { container } = detail({ description: '<script>alert("unsafe")</script>' });
    expect(screen.getByText('<script>alert("unsafe")</script>')).toBeTruthy();
    expect(container.querySelector("script")).toBeNull();
    cleanup();
    detail({ description: "  " });
    expect(screen.getByText("No description has been provided for this product.")).toBeTruthy();
  });
});
