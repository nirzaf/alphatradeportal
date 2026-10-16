import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { LanguageProvider, type Product } from "@alphatrade/shared";
import { CartProvider } from "@/contexts/CartContext";
import ProductDetailDrawer from "@/components/catalog/ProductDetailDrawer";
import { listStockAlerts, removeStockAlert, subscribeStockAlert } from "@/api/buyerFeatures";

vi.mock("@/api/buyerFeatures", () => ({
  listStockAlerts: vi.fn(),
  removeStockAlert: vi.fn(),
  subscribeStockAlert: vi.fn(),
}));
const product: Product = {
  id: 1,
  sku: "TEA",
  name: "Tea",
  pack: "case",
  priceUnit: "each",
  category: "Tea",
  price: 10,
  min: 1,
  stock: 0,
  inStock: false,
  images: [],
};
function View({ id = 1 }: { id?: number }) {
  return (
    <LanguageProvider>
      <CartProvider products={[product]}>
        <ProductDetailDrawer product={{ ...product, id }} buyerId={1} onClose={vi.fn()} />
      </CartProvider>
    </LanguageProvider>
  );
}
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

it("loads a saved subscription, cancels it, and resets on product change", async () => {
  vi.mocked(listStockAlerts).mockResolvedValue([
    { id: 1, productId: 1, active: true, channels: ["email"], notifiedCycle: null },
  ]);
  vi.mocked(removeStockAlert).mockResolvedValue(undefined);
  const view = render(<View />);
  fireEvent.click(await screen.findByRole("button", { name: "Cancel" }));
  await waitFor(() => expect(removeStockAlert).toHaveBeenCalledWith(1));
  await screen.findByRole("button", { name: "Notify me when available" });
  view.rerender(<View id={2} />);
  await waitFor(() =>
    expect((screen.getByRole("checkbox", { name: "In-app" }) as HTMLInputElement).checked).toBe(
      true,
    ),
  );
  expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull();
});

it("submits selected channels and reports errors without claiming success", async () => {
  vi.mocked(listStockAlerts).mockResolvedValue([]);
  vi.mocked(subscribeStockAlert).mockRejectedValue(new Error("offline"));
  render(<View />);
  await waitFor(() =>
    expect(
      (screen.getByRole("button", { name: "Notify me when available" }) as HTMLButtonElement)
        .disabled,
    ).toBe(false),
  );
  fireEvent.click(screen.getByRole("checkbox", { name: "Email" }));
  fireEvent.click(screen.getByRole("button", { name: "Notify me when available" }));
  await screen.findByRole("alert");
  expect(subscribeStockAlert).toHaveBeenCalledWith(1, ["in_app", "email"]);
  expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull();
});
