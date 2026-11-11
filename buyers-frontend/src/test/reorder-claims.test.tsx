import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { BrowserRouter } from "react-router-dom";
import { LanguageProvider, QueryProvider, type Product } from "@alphatrade/shared";
import { getCatalogProduct } from "@alphatrade/shared/api";
import { getMyOrders } from "@/api/orders";
import { createClaim, getReorderPreview } from "@/api/buyerFeatures";
import { CartProvider, useCart } from "@/contexts/CartContext";
import BuyerOrders from "@/components/dashboard/buyer/BuyerOrders";
vi.mock("@/api/orders", () => ({ getMyOrders: vi.fn(), getInvoicePdf: vi.fn() }));
vi.mock("@/api/buyerFeatures", () => ({
  getReorderPreview: vi.fn(),
  createClaim: vi.fn(),
  uploadClaimAttachment: vi.fn(),
}));
vi.mock("@alphatrade/shared/api", async (original) => ({
  ...(await original<object>()),
  getCatalogProduct: vi.fn(),
}));
const product: Product = {
  id: 1,
  sku: "TEA",
  name: "Tea",
  category: "Tea",
  pack: "case",
  priceUnit: "each",
  price: 20,
  images: [],
  min: 10,
  increment: 6,
  maxQuantity: 17,
  stock: 19,
};
function CartState() {
  const cart = useCart();
  return (
    <>
      <output data-testid="cart-quantity">{cart.getProductQty(1)}</output>
      <button onClick={() => cart.addProduct(product)}>Seed cart</button>
    </>
  );
}
function mount() {
  render(
    <BrowserRouter>
      <LanguageProvider>
        <QueryProvider>
          <CartProvider products={[product]}>
            <CartState />
            <BuyerOrders deliveredOnly />
          </CartProvider>
        </QueryProvider>
      </LanguageProvider>
    </BrowserRouter>,
  );
}
beforeEach(() => {
  window.history.replaceState(null, "", "/");
  vi.mocked(getMyOrders).mockResolvedValue({
    orders: [
      {
        id: "AT-1",
        date: "2026-09-01",
        amount: 20,
        status: "delivered",
        items: 1,
        invoice_available: false,
        invoice_generated_at: null,
      },
    ],
    totalCount: 1,
    page: 1,
    limit: 10,
  });
  vi.mocked(getReorderPreview).mockResolvedValue({
    order_number: "AT-1",
    items: [
      {
        order_item_id: 2,
        product_id: 1,
        name: "Tea",
        requested_quantity: 10,
        suggested_quantity: 10,
        historical_price: 10,
        current_price: 20,
        current_price_unit: "each",
        historical_price_unit: "10pc",
        issues: ["PRICE_CHANGED", "PRICE_UNIT_CHANGED"],
        state: "adjusted",
      },
      {
        order_item_id: 3,
        product_id: 2,
        name: "Removed product",
        requested_quantity: 1,
        state: "unavailable",
        issues: ["PRODUCT_UNAVAILABLE"],
      },
    ],
  });
  vi.mocked(getCatalogProduct).mockResolvedValue(product);
});
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

it("defaults to Merge, reports final quantities, and requires a fresh preview before another reorder", async () => {
  vi.mocked(getReorderPreview).mockRejectedValueOnce(new Error("private preview failure"));
  const onOpenCart = vi.fn();
  render(
    <BrowserRouter>
      <LanguageProvider>
        <QueryProvider>
          <CartProvider products={[product]}>
            <CartState />
            <BuyerOrders deliveredOnly onOpenCart={onOpenCart} />
          </CartProvider>
        </QueryProvider>
      </LanguageProvider>
    </BrowserRouter>,
  );
  fireEvent.click(screen.getByText("Seed cart"));
  const orderLink = await screen.findByRole("link", { name: "View order #AT-1" });
  expect(orderLink.getAttribute("href")).toContain("buyerSection=orders");
  expect(orderLink.getAttribute("href")).toContain("buyerOrder=AT-1");
  fireEvent.click(await screen.findByRole("button", { name: "Buy again" }));
  expect(await screen.findByText("This order cannot be reordered right now.")).toBeTruthy();
  expect(screen.queryByText("private preview failure")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  expect(await screen.findByText("Removed product")).toBeTruthy();
  expect(screen.getByLabelText("Existing cart")).toHaveProperty("value", "merge");
  expect(await screen.findByText("Price unit changed: 10 pcs → Each")).toBeTruthy();
  expect(vi.mocked(getMyOrders).mock.calls[0][0]).toMatchObject({ deliveredOnly: true });
  fireEvent.click(screen.getByRole("button", { name: "Add available items to cart" }));
  await waitFor(() => expect(screen.getByTestId("cart-quantity").textContent).toBe("16"));
  expect(getCatalogProduct).toHaveBeenCalledTimes(1);
  expect(screen.getByText(/Added 0; skipped 1; adjusted 1/i)).toBeTruthy();
  expect(screen.getByText("Tea: 16 selling units")).toBeTruthy();
  expect(
    (screen.getByRole("button", { name: /Added\. Refresh preview/i }) as HTMLButtonElement)
      .disabled,
  ).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "Refresh preview" }));
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "Add available items to cart" })).toHaveProperty(
      "disabled",
      false,
    ),
  );
  fireEvent.change(screen.getByLabelText("Existing cart"), { target: { value: "replace" } });
  fireEvent.click(screen.getByRole("button", { name: "Add available items to cart" }));
  await waitFor(() => expect(screen.getByTestId("cart-quantity").textContent).toBe("10"));
  expect(screen.getByRole("button", { name: "Open cart" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Open cart" }));
  expect(onOpenCart).toHaveBeenCalledOnce();
});

it("reports product load failures without partially replacing a cart", async () => {
  vi.mocked(getCatalogProduct).mockRejectedValueOnce(new Error("offline"));
  mount();
  fireEvent.click(screen.getByText("Seed cart"));
  fireEvent.click(await screen.findByRole("button", { name: "Buy again" }));
  fireEvent.click(await screen.findByRole("button", { name: "Add available items to cart" }));
  await waitFor(() => expect(getCatalogProduct).toHaveBeenCalledOnce());
  expect(screen.getByTestId("cart-quantity").textContent).toBe("10");
  await screen.findByText("This order cannot be reordered right now.");
});

it("keeps a claim retry key for unchanged payloads and replaces it after an edit", async () => {
  vi.mocked(createClaim).mockRejectedValue(new Error("offline"));
  mount();
  fireEvent.click(await screen.findByRole("button", { name: "Submit claim" }));
  await screen.findByLabelText("Claim reason");
  const submit = () =>
    fireEvent.click(screen.getAllByRole("button", { name: "Submit claim" }).at(-1)!);
  submit();
  await waitFor(() => expect(createClaim).toHaveBeenCalledOnce());
  await waitFor(() =>
    expect(screen.getAllByRole("button", { name: "Submit claim" }).at(-1)).toHaveProperty(
      "disabled",
      false,
    ),
  );
  submit();
  await waitFor(() => expect(createClaim).toHaveBeenCalledTimes(2));
  expect(vi.mocked(createClaim).mock.calls[1][2]).toBe(vi.mocked(createClaim).mock.calls[0][2]);
  fireEvent.change(screen.getByLabelText(/Claim notes/), { target: { value: "New details" } });
  submit();
  await waitFor(() => expect(createClaim).toHaveBeenCalledTimes(3));
  expect(vi.mocked(createClaim).mock.calls[2][2]).not.toBe(vi.mocked(createClaim).mock.calls[1][2]);
});
