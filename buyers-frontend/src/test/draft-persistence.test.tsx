import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider, type Product } from "@alphatrade/shared";
import { RequestError } from "@alphatrade/shared/api";
import { CartProvider, useCart } from "@/contexts/CartContext";
import { getDraftCart, saveDraftCart, type DraftCartSnapshot } from "@/api/buyerFeatures";

vi.mock("@/api/buyerFeatures", () => ({ getDraftCart: vi.fn(), saveDraftCart: vi.fn() }));
const products: Product[] = [
  {
    id: 1,
    sku: "TEA",
    name: "Tea",
    category: "Tea",
    pack: "case",
    priceUnit: "each",
    price: 10,
    min: 1,
    stock: 100,
    images: [],
  },
];
function Controls() {
  const cart = useCart();
  return (
    <>
      <output data-testid="quantity">{cart.getProductQty(1)}</output>
      <button onClick={() => cart.add(1)}>Add</button>
    </>
  );
}
function View({ buyerId }: { buyerId?: number }) {
  return (
    <LanguageProvider>
      <CartProvider products={products} buyerId={buyerId}>
        <Controls />
      </CartProvider>
    </LanguageProvider>
  );
}
beforeEach(() => {
  vi.mocked(getDraftCart).mockResolvedValue({ items: [], version: 0 });
  vi.mocked(saveDraftCart).mockImplementation(async (items, expectedVersion) => ({
    items,
    version: expectedVersion + 1,
  }));
});
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

describe("versioned draft persistence", () => {
  it("restores without overwriting the server and fences identity changes", async () => {
    vi.mocked(getDraftCart).mockResolvedValueOnce({
      items: [{ productId: 1, quantity: 3 }],
      version: 7,
    });
    const view = render(<View buyerId={1} />);
    await waitFor(() => expect(screen.getByTestId("quantity").textContent).toBe("3"));
    expect(saveDraftCart).not.toHaveBeenCalled();
    view.rerender(<View buyerId={2} />);
    await waitFor(() => expect(screen.getByTestId("quantity").textContent).toBe("0"));
  });

  it("keeps a local edit when the initial draft response is delayed", async () => {
    let resolveDraft!: (snapshot: DraftCartSnapshot) => void;
    vi.mocked(getDraftCart).mockImplementationOnce(
      () => new Promise((resolve) => (resolveDraft = resolve)),
    );
    render(<View buyerId={1} />);

    fireEvent.click(screen.getByText("Add"));
    expect(screen.getByTestId("quantity").textContent).toBe("1");

    await act(async () => {
      resolveDraft({ items: [{ productId: 1, quantity: 7 }], version: 9 });
    });
    await waitFor(() =>
      expect(saveDraftCart).toHaveBeenCalledWith([{ productId: 1, quantity: 1 }], 9),
    );
  });

  it("serializes saves and uses the returned version for a coalesced edit", async () => {
    let finish!: (snapshot: DraftCartSnapshot) => void;
    vi.mocked(saveDraftCart).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    render(<View buyerId={1} />);
    await waitFor(() => expect(getDraftCart).toHaveBeenCalledOnce());
    await act(async () => {});
    fireEvent.click(screen.getByText("Add"));
    await waitFor(() => expect(saveDraftCart).toHaveBeenCalledOnce());
    fireEvent.click(screen.getByText("Add"));
    fireEvent.click(screen.getByText("Add"));
    await act(async () => {
      finish({ items: [{ productId: 1, quantity: 1 }], version: 1 });
    });
    await waitFor(() =>
      expect(saveDraftCart).toHaveBeenLastCalledWith([{ productId: 1, quantity: 3 }], 1),
    );
  });

  it("preserves local contents on conflict until explicit recovery", async () => {
    vi.mocked(saveDraftCart).mockRejectedValueOnce(
      new RequestError("conflict", 409, "DRAFT_VERSION_CONFLICT"),
    );
    render(<View buyerId={1} />);
    await act(async () => {});
    fireEvent.click(screen.getByText("Add"));
    await screen.findByRole("alert");
    expect(screen.getByTestId("quantity").textContent).toBe("1");
    vi.mocked(getDraftCart).mockResolvedValueOnce({ items: [], version: 8 });
    fireEvent.click(screen.getByText("Keep my cart"));
    await waitFor(() =>
      expect(saveDraftCart).toHaveBeenLastCalledWith([{ productId: 1, quantity: 1 }], 8),
    );
  });

  it("does not save after a failed initial load or in support mode", async () => {
    vi.mocked(getDraftCart).mockRejectedValueOnce(new Error("offline"));
    const view = render(<View buyerId={1} />);
    await screen.findByRole("alert");
    fireEvent.click(screen.getByText("Add"));
    view.rerender(<View />);
    fireEvent.click(screen.getByText("Add"));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 500));
    });
    expect(saveDraftCart).not.toHaveBeenCalled();
  });
});
