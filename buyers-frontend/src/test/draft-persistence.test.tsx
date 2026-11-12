import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider, type Product } from "@alphatrade/shared";
import { getCatalogProduct, RequestError } from "@alphatrade/shared/api";
import { CartProvider, useCart } from "@/contexts/CartContext";
import { getDraftCart, saveDraftCart, type DraftCartSnapshot } from "@/api/buyerFeatures";

vi.mock("@/api/buyerFeatures", () => ({ getDraftCart: vi.fn(), saveDraftCart: vi.fn() }));
vi.mock("@alphatrade/shared/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@alphatrade/shared/api")>()),
  getCatalogProduct: vi.fn(),
}));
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
function View({
  buyerId,
  visibleProducts = products,
}: {
  buyerId?: number;
  visibleProducts?: Product[];
}) {
  return (
    <LanguageProvider>
      <CartProvider products={visibleProducts} buyerId={buyerId}>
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
    expect(screen.getByText("Saving your cart…")).toBeTruthy();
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

  it("keeps offline edits when reloading fails and saves them only after explicit recovery", async () => {
    vi.mocked(saveDraftCart).mockRejectedValueOnce(new Error("offline"));
    render(<View buyerId={1} />);
    await act(async () => {});
    fireEvent.click(screen.getByText("Add"));
    await screen.findByText(/couldn’t confirm the cart save/);
    fireEvent.click(screen.getByText("Add"));
    expect(saveDraftCart).toHaveBeenCalledOnce();

    vi.mocked(getDraftCart).mockRejectedValueOnce(new RequestError("unavailable", 403));
    fireEvent.click(screen.getByText("Reload saved cart"));
    await screen.findByText(/saved cart couldn’t be loaded/);
    expect(screen.getByTestId("quantity").textContent).toBe("2");
    expect(saveDraftCart).toHaveBeenCalledOnce();

    vi.mocked(getDraftCart).mockRejectedValueOnce(new Error("still offline"));
    fireEvent.click(screen.getByText("Keep my cart"));
    await waitFor(() => expect(getDraftCart).toHaveBeenCalledTimes(3));
    expect(screen.getByTestId("quantity").textContent).toBe("2");
    expect(saveDraftCart).toHaveBeenCalledOnce();

    vi.mocked(getDraftCart).mockResolvedValueOnce({ items: [], version: 5 });
    fireEvent.click(screen.getByText("Keep my cart"));
    await waitFor(() =>
      expect(saveDraftCart).toHaveBeenLastCalledWith([{ productId: 1, quantity: 2 }], 5),
    );
    await waitFor(() => expect(screen.queryByText("Saving your cart…")).toBeNull());
  });

  it("distinguishes a product detail read failure from a cart write failure", async () => {
    vi.mocked(getDraftCart).mockResolvedValueOnce({
      items: [{ productId: 2, quantity: 1 }],
      version: 7,
    });
    vi.mocked(getCatalogProduct).mockRejectedValueOnce(new Error("offline"));
    const view = render(<View buyerId={1} />);
    await screen.findByText(/product details in your cart couldn’t be loaded/);
    view.rerender(<View buyerId={1} visibleProducts={[...products, { ...products[0], id: 2 }]} />);
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    expect(saveDraftCart).not.toHaveBeenCalled();
  });

  it("lets a new Buyer save while the old Buyer's write is still pending", async () => {
    let rejectOldSave!: (error: Error) => void;
    vi.mocked(saveDraftCart).mockImplementationOnce(
      () => new Promise((_, reject) => (rejectOldSave = reject)),
    );
    const view = render(<View buyerId={1} />);
    await act(async () => {});
    fireEvent.click(screen.getByText("Add"));
    await waitFor(() => expect(saveDraftCart).toHaveBeenCalledOnce());

    vi.mocked(getDraftCart).mockResolvedValueOnce({ items: [], version: 12 });
    view.rerender(<View buyerId={2} />);
    await act(async () => {});
    fireEvent.click(screen.getByText("Add"));
    await waitFor(() =>
      expect(saveDraftCart).toHaveBeenLastCalledWith([{ productId: 1, quantity: 1 }], 12),
    );
    await act(async () => rejectOldSave(new Error("old account offline")));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByTestId("quantity").textContent).toBe("1");
  });
});
