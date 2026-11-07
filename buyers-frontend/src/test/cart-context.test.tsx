import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { Product } from "@alphatrade/shared";
import { LanguageProvider } from "@alphatrade/shared";
import { afterEach, describe, expect, it } from "vitest";
import { CartProvider, useCart } from "@/contexts/CartContext";

afterEach(cleanup);

const product: Product = {
  id: 1,
  sku: "SKU-1",
  name: "Bulk tea",
  category: "Tea",
  pack: "Case",
  priceUnit: "each",
  price: 10,
  images: [],
  min: 100,
  increment: 10,
  maxQuantity: 115,
  stock: 115,
  inStock: true,
};

function CartHarness() {
  const { add, decrease, getProductQty, setProductQty, checkoutDraftDirty, updateCheckoutDraft } =
    useCart();
  return (
    <div>
      <output data-testid="quantity">{getProductQty(product.id)}</output>
      <output data-testid="checkout-draft-dirty">{String(checkoutDraftDirty)}</output>
      <button type="button" onClick={() => updateCheckoutDraft({ poReference: "PO-1" })}>
        edit-checkout
      </button>
      <button type="button" onClick={() => updateCheckoutDraft({ poReference: "" })}>
        reset-checkout
      </button>
      <button type="button" onClick={() => add(product.id)}>
        add
      </button>
      <button type="button" onClick={() => decrease(product.id)}>
        decrease
      </button>
      <button type="button" onClick={() => setProductQty(product.id, 105)}>
        set-invalid
      </button>
      <button type="button" onClick={() => setProductQty(product.id, 999)}>
        set-over-max
      </button>
    </div>
  );
}

describe("CartProvider purchase enforcement", () => {
  it("enforces MOQ, increments, maximum quantity, and removal", () => {
    render(
      <CartProvider products={[product]}>
        <CartHarness />
      </CartProvider>,
      { wrapper: LanguageProvider },
    );
    const quantity = () => screen.getByTestId("quantity").textContent;

    fireEvent.click(screen.getByRole("button", { name: "add" }));
    expect(quantity()).toBe("100");
    fireEvent.click(screen.getByRole("button", { name: "add" }));
    expect(quantity()).toBe("110");
    fireEvent.click(screen.getByRole("button", { name: "set-invalid" }));
    expect(quantity()).toBe("110");
    fireEvent.click(screen.getByRole("button", { name: "set-over-max" }));
    expect(quantity()).toBe("110");
    fireEvent.click(screen.getByRole("button", { name: "decrease" }));
    expect(quantity()).toBe("100");
    fireEvent.click(screen.getByRole("button", { name: "decrease" }));
    expect(quantity()).toBe("0");
  });

  it("detects changed checkout metadata without treating profile defaults as a draft", () => {
    render(
      <CartProvider
        products={[product]}
        checkoutDefaults={{ deliveryAddress: "1 Main St", billingAddress: "1 Main St" }}
      >
        <CartHarness />
      </CartProvider>,
      { wrapper: LanguageProvider },
    );

    const dirty = () => screen.getByTestId("checkout-draft-dirty").textContent;
    expect(dirty()).toBe("false");
    fireEvent.click(screen.getByRole("button", { name: "edit-checkout" }));
    expect(dirty()).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "reset-checkout" }));
    expect(dirty()).toBe("false");
  });
});
