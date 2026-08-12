import { useState } from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider, type Product } from "@alphatrade/shared";
import CatalogView from "@/components/catalog/CatalogView";
import CartDrawer from "@/components/catalog/CartDrawer";
import { CartProvider, useCart } from "@/contexts/CartContext";
import { submitOrder } from "@/api/orders";

vi.mock("@/api/orders", () => ({ submitOrder: vi.fn() }));
afterEach(cleanup);

const products: Product[] = [
  { id: 1, sku: "TEA", name: "Ceylon Tea", category: "Beverages", pack: "case", price: 100, oldPrice: 120, stock: 2, image: "/tea.png", images: ["/tea.png"], badge: "10% off", min: 1 },
  { id: 2, sku: "RICE", name: "Basmati Rice", category: "Rice", pack: "bag", price: 200, stock: 0, image: "/rice.png", images: ["/rice.png"], min: 1 },
];

function Providers({ children }: { children: React.ReactNode }) {
  return <LanguageProvider><CartProvider products={products}>{children}</CartProvider></LanguageProvider>;
}

describe("buyer catalog and cart", () => {
  it("filters, sorts, favorites, and adds catalog products", () => {
    const onProductClick = vi.fn();
    const onDeliveryPolicy = vi.fn();
    const onSupplierAssurance = vi.fn();
    const setSearchQuery = vi.fn();
    render(
      <CatalogView
        products={products}
        categories={["Beverages", "Rice"]}
        searchQuery=""
        setSearchQuery={setSearchQuery}
        onProductClick={onProductClick}
        onDeliveryPolicy={onDeliveryPolicy}
        onSupplierAssurance={onSupplierAssurance}
      />,
      { wrapper: Providers },
    );

    fireEvent.change(screen.getByLabelText("Sort by"), { target: { value: "Price: high to low" } });
    fireEvent.click(screen.getByRole("button", { name: /Beverages 1/ }));
    fireEvent.click(screen.getByRole("button", { name: "Favorite: Ceylon Tea" }));
    fireEvent.click(screen.getByRole("button", { name: /^Add$/ }));
    expect(screen.getByRole("button", { name: "Decrease Ceylon Tea" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "View details: Ceylon Tea" }));
    fireEvent.click(screen.getByRole("button", { name: "Verified suppliers" }));
    fireEvent.click(screen.getByRole("button", { name: /View delivery policy/i }));

    expect(onProductClick).toHaveBeenCalledWith(products[0]);
    expect(onSupplierAssurance).toHaveBeenCalledOnce();
    expect(onDeliveryPolicy).toHaveBeenCalledOnce();
  });

  it("submits and clears a populated cart", async () => {
    vi.mocked(submitOrder).mockResolvedValue({ ok: true, order_number: "AT-TEST", total: 100, items: 1 });
    const showToast = vi.fn();

    function CartHarness() {
      const cart = useCart();
      const [open, setOpen] = useState(true);
      return <>
        <button onClick={() => cart.add(1)}>Seed cart</button>
        <button onClick={() => cart.decrease(1)}>Decrease cart</button>
        {open && <CartDrawer products={products} onClose={() => setOpen(false)} showToast={showToast} />}
      </>;
    }

    render(<CartHarness />, { wrapper: Providers });
    expect(screen.getByText("Your cart is empty")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Seed cart" }));
    fireEvent.click(screen.getByRole("button", { name: /Submit order/i }));

    await waitFor(() => expect(submitOrder).toHaveBeenCalledWith([{ product_id: 1, quantity: 1 }]));
    expect(showToast).toHaveBeenCalledWith(expect.stringContaining("AT-TEST"));
  });

  it("reports order submission failures and keeps the cart", async () => {
    vi.mocked(submitOrder).mockRejectedValueOnce(new Error("timeout"));
    const showToast = vi.fn();

    function FailureHarness() {
      const cart = useCart();
      return <>
        <button onClick={() => cart.add(1)}>Seed cart</button>
        <CartDrawer products={products} onClose={vi.fn()} showToast={showToast} />
      </>;
    }

    render(<FailureHarness />, { wrapper: Providers });
    fireEvent.click(screen.getByRole("button", { name: "Seed cart" }));
    fireEvent.click(screen.getByRole("button", { name: /Submit order/i }));
    await waitFor(() => expect(showToast).toHaveBeenCalledWith(expect.stringMatching(/failed to submit/i)));
    expect(screen.getByText("Ceylon Tea")).toBeTruthy();
  });
});
