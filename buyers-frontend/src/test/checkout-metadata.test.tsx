import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { LanguageProvider, QueryProvider, type Product } from "@alphatrade/shared";
import { CartProvider, useCart } from "@/contexts/CartContext";
import CartDrawer from "@/components/catalog/CartDrawer";
import { submitOrder } from "@/api/orders";
import { quotePrices } from "@/api/pricing";
import { getDraftCart, saveDraftCart } from "@/api/buyerFeatures";
import { quoteFromDetails } from "./fixtures/mockQuote";

import { getCatalogProduct, RequestError } from "@alphatrade/shared/api";
vi.mock("@alphatrade/shared/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@alphatrade/shared/api")>()),
  getCatalogProduct: vi.fn(),
}));
vi.mock("@/api/orders", () => ({ submitOrder: vi.fn() }));
vi.mock("@/api/pricing", () => ({ quotePrices: vi.fn() }));
vi.mock("@/api/buyerFeatures", () => ({ getDraftCart: vi.fn(), saveDraftCart: vi.fn() }));
const products: Product[] = [
  {
    id: 1,
    sku: "TEA",
    name: "Tea",
    category: "Tea",
    pack: "case",
    priceUnit: "each",
    piecesPerUnit: 1,
    price: 10,
    min: 1,
    stock: 10,
    images: [],
  },
];
function Checkout({
  street,
  catalog = products,
  refreshProduct,
  deliveryProfile,
}: {
  street: string;
  catalog?: Product[];
  refreshProduct?: Product;
  deliveryProfile?: Partial<import("@alphatrade/shared").User>;
}) {
  const cart = useCart();
  return (
    <>
      <button onClick={() => cart.add(1)}>Seed</button>
      {refreshProduct && (
        <button onClick={() => cart.refreshProductDetails([refreshProduct])}>
          Refresh product
        </button>
      )}
      <CartDrawer
        products={catalog}
        user={
          deliveryProfile ?? {
            street_address: street,
            city: "Colombo",
            district: "Colombo",
            province: "Western",
          }
        }
        onClose={vi.fn()}
        showToast={vi.fn()}
      />
    </>
  );
}
function View({
  street = "Original",
  catalog = products,
  buyerId,
  refreshProduct,
  deliveryProfile,
}: {
  street?: string;
  catalog?: Product[];
  buyerId?: number;
  refreshProduct?: Product;
  deliveryProfile?: Partial<import("@alphatrade/shared").User>;
}) {
  return (
    <LanguageProvider>
      <QueryProvider>
        <CartProvider
          products={catalog}
          buyerId={buyerId}
          checkoutDefaults={{ deliveryAddress: street, billingAddress: street }}
        >
          <Checkout
            deliveryProfile={deliveryProfile}
            street={street}
            catalog={catalog}
            refreshProduct={refreshProduct}
          />
        </CartProvider>
      </QueryProvider>
    </LanguageProvider>
  );
}
beforeEach(() => {
  vi.mocked(getDraftCart).mockResolvedValue({ items: [], version: 0 });
  vi.mocked(saveDraftCart).mockResolvedValue({ items: [], version: 1 });
  vi.mocked(quotePrices).mockImplementation(async (items) =>
    quoteFromDetails(items, async (id) => {
      const calls = vi.mocked(getCatalogProduct).mock.calls;
      let index = calls.length - 1;
      while (index >= 0 && calls[index][0] !== id) index -= 1;
      if (index < 0) throw new Error("Missing fetched detail");
      return await vi.mocked(getCatalogProduct).mock.results[index].value;
    }),
  );
  vi.mocked(getCatalogProduct).mockImplementation(async () => products[0]);
});
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

it("preserves metadata through profile refresh and failure, with payload-aware retry keys", async () => {
  vi.mocked(submitOrder)
    .mockRejectedValueOnce(new Error("network timeout"))
    .mockRejectedValueOnce(
      new RequestError("invalid order", 422, "INVALID_ORDER", null, "known-rejection"),
    )
    .mockRejectedValueOnce(new Error("network timeout"));
  const view = render(<View />);
  fireEvent.click(screen.getByText("Seed"));
  fireEvent.click(screen.getByRole("button", { name: /Submit order/i }));
  expect((screen.getByLabelText("Delivery address") as HTMLTextAreaElement).value).toContain(
    "Original",
  );
  fireEvent.change(screen.getByLabelText("Delivery address"), { target: { value: "Warehouse A" } });
  fireEvent.change(screen.getByLabelText(/PO reference/), { target: { value: "PO-42" } });
  fireEvent.change(screen.getByLabelText(/Order notes/), { target: { value: "Handle carefully" } });
  view.rerender(<View street="Changed profile" />);
  expect((screen.getByLabelText("Delivery address") as HTMLTextAreaElement).value).toBe(
    "Warehouse A",
  );
  await waitFor(() =>
    expect(
      (screen.getByRole("button", { name: "Confirm and submit order" }) as HTMLButtonElement)
        .disabled,
    ).toBe(false),
  );
  fireEvent.click(screen.getByRole("button", { name: "Confirm and submit order" }));
  await screen.findByRole("alert");
  expect(submitOrder).toHaveBeenLastCalledWith(
    expect.objectContaining({
      items: [
        {
          product_id: 1,
          quantity: 1,
          expected_unit_price: "10.00",
          expected_price_source: "base",
          expected_price_rule_id: null,
          expected_price_rule_version: null,
          expected_pricing_revision: 1,
          expected_inventory_unit_version: 1,
          expected_price_unit: "each",
          expected_pieces_per_unit: 1,
        },
      ],
      delivery_address: "Warehouse A",
      billing_address: "Warehouse A",
      po_reference: "PO-42",
      notes: "Handle carefully",
    }),
    expect.any(String),
  );
  const key = vi.mocked(submitOrder).mock.calls[0][1];
  await waitFor(() =>
    expect(
      (screen.getByRole("button", { name: "Retry same order" }) as HTMLButtonElement).disabled,
    ).toBe(false),
  );
  fireEvent.click(screen.getByRole("button", { name: "Retry same order" }));
  await waitFor(() => expect(submitOrder).toHaveBeenCalledTimes(2));
  expect(vi.mocked(submitOrder).mock.calls[1][1]).toBe(key);
  await waitFor(() =>
    expect(
      (screen.getByRole("button", { name: "Confirm and submit order" }) as HTMLButtonElement)
        .disabled,
    ).toBe(false),
  );
  fireEvent.change(screen.getByLabelText(/PO reference/), { target: { value: "PO-43" } });
  await waitFor(() =>
    expect(
      (screen.getByRole("button", { name: "Confirm and submit order" }) as HTMLButtonElement)
        .disabled,
    ).toBe(false),
  );
  fireEvent.click(screen.getByRole("button", { name: "Confirm and submit order" }));
  await waitFor(() => expect(submitOrder).toHaveBeenCalledTimes(3));
  expect(vi.mocked(submitOrder).mock.calls[2][1]).not.toBe(key);
  expect(vi.mocked(submitOrder).mock.calls[2][0]).toMatchObject({ po_reference: "PO-43" });
});

it("rejects a new checkout with a past date before sending the API request", async () => {
  render(<View />);
  fireEvent.click(screen.getByText("Seed"));
  fireEvent.click(screen.getByRole("button", { name: /Submit order/i }));
  fireEvent.change(screen.getByLabelText(/Requested delivery date/), {
    target: { value: "2000-01-01" },
  });
  await waitFor(() =>
    expect(
      (screen.getByRole("button", { name: "Confirm and submit order" }) as HTMLButtonElement)
        .disabled,
    ).toBe(false),
  );
  fireEvent.click(screen.getByRole("button", { name: "Confirm and submit order" }));
  await screen.findByText("Choose today or a future delivery date.");
  expect(submitOrder).not.toHaveBeenCalled();
});

it.each([
  [
    "a sold-out product",
    () => vi.mocked(getCatalogProduct).mockResolvedValue({ ...products[0], inStock: false }),
  ],
  [
    "an opaque pricing rejection",
    () =>
      vi
        .mocked(quotePrices)
        .mockRejectedValue(new RequestError("private buyer price rule", 422, "INPUT_INVALID")),
  ],
])("prevents submitting a quote for %s", async (_reason, arrange) => {
  arrange();
  render(<View />);
  fireEvent.click(screen.getByText("Seed"));
  fireEvent.click(screen.getByRole("button", { name: /Submit order/i }));
  await screen.findByText(/Unable to refresh all cart prices/i);
  expect(screen.queryByText(/private buyer price rule/i)).toBeNull();
  expect(submitOrder).not.toHaveBeenCalled();
});

it("requires another confirmation after PRICE_CHANGED, including a same-price unit change", async () => {
  vi.mocked(submitOrder)
    .mockRejectedValueOnce(
      new RequestError("price changed", 409, "PRICE_CHANGED", null, "price-ref"),
    )
    .mockRejectedValue(new Error("timeout"));
  vi.mocked(getCatalogProduct)
    .mockResolvedValueOnce(products[0])
    .mockResolvedValue({ ...products[0], priceUnit: "12pc", piecesPerUnit: 12 });
  render(<View />);
  fireEvent.click(screen.getByText("Seed"));
  fireEvent.click(screen.getByRole("button", { name: /Submit order/i }));
  await waitFor(() =>
    expect(
      (screen.getByRole("button", { name: "Confirm and submit order" }) as HTMLButtonElement)
        .disabled,
    ).toBe(false),
  );
  fireEvent.click(screen.getByRole("button", { name: "Confirm and submit order" }));
  await screen.findByText(
    /A price or price unit changed. Review the updated line prices and confirm again./,
  );
  expect(screen.getByRole("alert").textContent).toContain("price-ref");
  expect(submitOrder).toHaveBeenCalledTimes(1);
  const firstKey = vi.mocked(submitOrder).mock.calls[0][1];
  await waitFor(() =>
    expect(
      (screen.getByRole("button", { name: "Confirm and submit order" }) as HTMLButtonElement)
        .disabled,
    ).toBe(false),
  );
  fireEvent.click(screen.getByRole("button", { name: "Confirm and submit order" }));
  await waitFor(() => expect(submitOrder).toHaveBeenCalledTimes(2));
  expect(vi.mocked(submitOrder).mock.calls[1][0]).toMatchObject({
    items: [
      {
        product_id: 1,
        quantity: 1,
        expected_unit_price: "10.00",
        expected_price_source: "base",
        expected_price_rule_id: null,
        expected_price_rule_version: null,
        expected_pricing_revision: 1,
        expected_inventory_unit_version: 1,
        expected_price_unit: "12pc",
        expected_pieces_per_unit: 12,
      },
    ],
  });
  expect(vi.mocked(submitOrder).mock.calls[1][1]).not.toBe(firstKey);
});

it("sends the confirmed custom name and piece count with the checkout quote", async () => {
  const customProduct: Product = {
    ...products[0],
    priceUnit: "custom",
    piecesPerUnit: 30,
    customUnitLabel: "Tray",
  };
  vi.mocked(getCatalogProduct).mockResolvedValue(customProduct);
  vi.mocked(submitOrder).mockResolvedValue({
    ok: true,
    order_number: "AT-CUSTOM-UNIT",
    total: "10.00",
    items: 1,
    priceWarnings: [],
  });
  render(<View catalog={[customProduct]} />);
  fireEvent.click(screen.getByText("Seed"));
  fireEvent.click(screen.getByRole("button", { name: /Submit order/i }));
  await waitFor(() =>
    expect(
      (screen.getByRole("button", { name: "Confirm and submit order" }) as HTMLButtonElement)
        .disabled,
    ).toBe(false),
  );
  fireEvent.click(screen.getByRole("button", { name: "Confirm and submit order" }));

  await waitFor(() =>
    expect(submitOrder).toHaveBeenCalledWith(
      expect.objectContaining({
        items: [
          {
            product_id: 1,
            quantity: 1,
            expected_unit_price: "10.00",
            expected_price_source: "base",
            expected_price_rule_id: null,
            expected_price_rule_version: null,
            expected_pricing_revision: 1,
            expected_inventory_unit_version: 1,
            expected_price_unit: "custom",
            expected_pieces_per_unit: 30,
            expected_custom_unit_label: "Tray",
          },
        ],
      }),
      expect.any(String),
    ),
  );
});

it("fails closed when a cart line cannot be refreshed", async () => {
  vi.mocked(getCatalogProduct).mockRejectedValue(new Error("offline"));
  render(<View />);
  fireEvent.click(screen.getByText("Seed"));
  fireEvent.click(screen.getByRole("button", { name: /Submit order/i }));
  await screen.findByText("Unable to refresh all cart prices. Try again before confirming.");
  fireEvent.click(screen.getByRole("button", { name: "Confirm and submit order" }));
  expect(submitOrder).not.toHaveBeenCalled();
});

it("allows cancelling a pending quote without submitting or locking a later review", async () => {
  let signal: AbortSignal | undefined;
  vi.mocked(getCatalogProduct)
    .mockImplementationOnce(async (_id, currentSignal) => {
      signal = currentSignal;
      return new Promise<Product>(() => {});
    })
    .mockResolvedValue(products[0]);
  render(<View />);
  fireEvent.click(screen.getByText("Seed"));
  fireEvent.click(screen.getByRole("button", { name: /Submit order/i }));
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(signal?.aborted).toBe(true);
  expect(submitOrder).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: /Submit order/i }));
  await waitFor(() =>
    expect(
      (screen.getByRole("button", { name: "Confirm and submit order" }) as HTMLButtonElement)
        .disabled,
    ).toBe(false),
  );
});

it("submits the exact server decimal and revision after explicitly reviewing a quantity price", async () => {
  vi.mocked(quotePrices).mockImplementationOnce(async (items) => {
    const base = await quoteFromDetails(items, async () => products[0]);
    return {
      ...base,
      pricing_revision: 7,
      total: "19.98",
      items: base.items.map((line) => ({
        ...line,
        effective_price: "9.99",
        line_total: "19.98",
        price_source: "buyer_rule" as const,
        price_rule_id: "42",
        price_rule_version: 3,
      })),
    };
  });
  vi.mocked(submitOrder).mockResolvedValue({
    ok: true,
    order_number: "AT-QUOTE",
    total: "19.98",
    items: 2,
    priceWarnings: [],
  });
  render(<View />);
  fireEvent.click(screen.getByText("Seed"));
  fireEvent.click(screen.getByText("Seed"));
  fireEvent.click(screen.getByRole("button", { name: /Submit order/i }));
  await screen.findByText("Buyer price");
  expect(screen.getByText(/A price or price unit changed/i)).toBeTruthy();
  expect(submitOrder).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Confirm and submit order" }));
  await waitFor(() => expect(submitOrder).toHaveBeenCalledTimes(1));
  const sent = vi.mocked(submitOrder).mock.calls[0][0];
  expect(Array.isArray(sent) ? sent[0] : sent.items[0]).toMatchObject({
    quantity: 2,
    expected_unit_price: "9.99",
    expected_price_source: "buyer_rule",
    expected_price_rule_id: "42",
    expected_price_rule_version: 3,
    expected_pricing_revision: 7,
  });
});

it("ignores an old quote when the cart quantity changes while it is in flight", async () => {
  let finish: ((value: Awaited<ReturnType<typeof quotePrices>>) => void) | undefined;
  vi.mocked(quotePrices).mockImplementationOnce(async (items) => {
    const quote = await quoteFromDetails(items, async () => products[0]);
    return await new Promise((resolve) => {
      finish = () => resolve(quote);
    });
  });
  render(<View />);
  fireEvent.click(screen.getByText("Seed"));
  fireEvent.click(screen.getByRole("button", { name: /Submit order/i }));
  await waitFor(() => expect(finish).toBeDefined());
  fireEvent.click(screen.getByText("Seed"));
  finish!(null as never);
  await waitFor(() => expect(screen.queryByText("Standard price")).toBeNull());
  expect(submitOrder).not.toHaveBeenCalled();
});

it.each([
  ["selling unit", { priceUnit: "12pc" as const, piecesPerUnit: 12 }],
  ["piece count", { priceUnit: "custom" as const, piecesPerUnit: 24, customUnitLabel: "Box" }],
  ["custom label", { priceUnit: "custom" as const, piecesPerUnit: 12, customUnitLabel: "Tray" }],
])("invalidates a received quote after a cart product's %s changes", async (_field, change) => {
  const original: Product = {
    ...products[0],
    priceUnit: "custom",
    piecesPerUnit: 12,
    customUnitLabel: "Box",
  };
  const updated: Product = { ...original, ...change };
  vi.mocked(getCatalogProduct).mockResolvedValue(original);
  const view = render(<View catalog={[original]} />);
  fireEvent.click(screen.getByText("Seed"));
  fireEvent.click(screen.getByRole("button", { name: /Submit order/i }));
  await screen.findByText("Standard price");

  vi.mocked(getCatalogProduct).mockResolvedValue(updated);
  view.rerender(<View catalog={[updated]} />);
  expect(screen.queryByText("Standard price")).toBeNull();
  expect(submitOrder).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Confirm and submit order" }));
  await screen.findByText("Standard price");
  expect(submitOrder).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Confirm and submit order" }));
  await waitFor(() => expect(submitOrder).toHaveBeenCalledTimes(1));
  const sent = vi.mocked(submitOrder).mock.calls[0][0];
  expect(Array.isArray(sent) ? sent[0] : sent.items[0]).toMatchObject({
    expected_price_unit: updated.priceUnit,
    expected_pieces_per_unit: updated.piecesPerUnit,
  });
});

it("aborts an old unit quote and ignores its late failure while a fresh review is pending", async () => {
  const updated: Product = { ...products[0], priceUnit: "12pc", piecesPerUnit: 12 };
  let failOld: ((error: Error) => void) | undefined;
  let finishNew: (() => void) | undefined;
  let oldSignal: AbortSignal | undefined;
  vi.mocked(quotePrices)
    .mockImplementationOnce(async (_items, signal) => {
      oldSignal = signal;
      return await new Promise((_resolve, reject) => {
        failOld = reject;
      });
    })
    .mockImplementationOnce(async (items) => {
      const result = await quoteFromDetails(items, async () => updated);
      return await new Promise((resolve) => {
        finishNew = () => resolve(result);
      });
    });
  const view = render(<View />);
  fireEvent.click(screen.getByText("Seed"));
  fireEvent.click(screen.getByRole("button", { name: /Submit order/i }));
  await waitFor(() => expect(failOld).toBeDefined());
  vi.mocked(getCatalogProduct).mockResolvedValue(updated);
  view.rerender(<View catalog={[updated]} />);
  expect(oldSignal?.aborted).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "Confirm and submit order" }));
  await waitFor(() => expect(finishNew).toBeDefined());
  await act(async () => failOld!(new Error("late failure")));
  expect(
    screen.queryByText("Unable to refresh all cart prices. Try again before confirming."),
  ).toBeNull();
  expect((screen.getByRole("button", { name: /submitting/i }) as HTMLButtonElement).disabled).toBe(
    true,
  );
  await act(async () => finishNew!());
  await screen.findByText("Standard price");
  expect(submitOrder).not.toHaveBeenCalled();
});

it("ignores a late successful quote for an old cart-context unit, even after a new quote finishes", async () => {
  const updated: Product = { ...products[0], priceUnit: "12pc", piecesPerUnit: 12 };
  let finishOld: (() => void) | undefined;
  let oldSignal: AbortSignal | undefined;
  vi.mocked(quotePrices).mockImplementationOnce(async (items, signal) => {
    oldSignal = signal;
    const result = await quoteFromDetails(items, async () => products[0]);
    return await new Promise((resolve) => {
      finishOld = () => resolve(result);
    });
  });
  render(<View refreshProduct={updated} />);
  fireEvent.click(screen.getByText("Seed"));
  fireEvent.click(screen.getByRole("button", { name: /Submit order/i }));
  await waitFor(() => expect(finishOld).toBeDefined());
  vi.mocked(getCatalogProduct).mockResolvedValue(updated);
  fireEvent.click(screen.getByText("Refresh product"));
  expect(oldSignal?.aborted).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "Confirm and submit order" }));
  await screen.findByText("Standard price");
  await act(async () => finishOld!());
  expect(submitOrder).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Confirm and submit order" }));
  await waitFor(() => expect(submitOrder).toHaveBeenCalledTimes(1));
  const sent = vi.mocked(submitOrder).mock.calls[0][0];
  expect(Array.isArray(sent) ? sent[0] : sent.items[0]).toMatchObject({
    expected_price_unit: "12pc",
    expected_pieces_per_unit: 12,
  });
});

it("accepts changed fresh unit details only after displaying them for explicit review", async () => {
  const updated: Product = { ...products[0], priceUnit: "12pc", piecesPerUnit: 12 };
  vi.mocked(getCatalogProduct).mockResolvedValue(updated);
  render(<View />);
  fireEvent.click(screen.getByText("Seed"));
  fireEvent.click(screen.getByRole("button", { name: /Submit order/i }));
  await screen.findByText("Standard price");
  expect(screen.getByText(/A price or price unit changed/i)).toBeTruthy();
  expect(submitOrder).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Confirm and submit order" }));
  await waitFor(() => expect(submitOrder).toHaveBeenCalledTimes(1));
  const sent = vi.mocked(submitOrder).mock.calls[0][0];
  expect(Array.isArray(sent) ? sent[0] : sent.items[0]).toMatchObject({
    expected_price_unit: "12pc",
    expected_pieces_per_unit: 12,
  });
});

it("retains the exact unresolved submission across a cart product unit change", async () => {
  vi.mocked(submitOrder).mockRejectedValue(new Error("unknown outcome"));
  const view = render(<View />);
  fireEvent.click(screen.getByText("Seed"));
  fireEvent.click(screen.getByRole("button", { name: /Submit order/i }));
  await screen.findByText("Standard price");
  fireEvent.click(screen.getByRole("button", { name: "Confirm and submit order" }));
  await screen.findByRole("button", { name: /retry same order/i });
  const original = vi.mocked(submitOrder).mock.calls[0];
  const quoteCount = vi.mocked(quotePrices).mock.calls.length;
  view.rerender(<View catalog={[{ ...products[0], priceUnit: "12pc", piecesPerUnit: 12 }]} />);
  fireEvent.click(screen.getByRole("button", { name: /retry same order/i }));
  await waitFor(() => expect(submitOrder).toHaveBeenCalledTimes(2));
  expect(vi.mocked(submitOrder).mock.calls[1]).toEqual(original);
  expect(quotePrices).toHaveBeenCalledTimes(quoteCount);
});

it("clears another buyer's quote and unresolved submission on identity change", async () => {
  vi.mocked(submitOrder).mockRejectedValueOnce(new Error("unknown outcome"));
  const view = render(<View buyerId={1} />);
  await waitFor(() => expect(getDraftCart).toHaveBeenCalled());
  fireEvent.click(screen.getByText("Seed"));
  fireEvent.click(screen.getByRole("button", { name: /Submit order/i }));
  await screen.findByText("Standard price");
  fireEvent.click(screen.getByRole("button", { name: "Confirm and submit order" }));
  await screen.findByRole("button", { name: /retry same order/i });
  view.rerender(<View buyerId={2} />);
  await waitFor(() =>
    expect(screen.queryByRole("button", { name: /retry same order/i })).toBeNull(),
  );
  expect(screen.queryByText("Standard price")).toBeNull();
  expect(submitOrder).toHaveBeenCalledTimes(1);
});

const firstTime = {
  id: 8,
  phone: "+94770000001",
  phone_verified: true,
  email: "first@example.test",
  contact_name: "",
};
it("asks only for missing delivery data, cascades locations, and sends the reviewed snapshot once", async () => {
  vi.mocked(submitOrder).mockResolvedValue({
    ok: true,
    order_number: "AT-CHECKOUT",
    total: "10",
    items: 1,
    priceWarnings: [],
  });
  render(<View deliveryProfile={firstTime} />);
  fireEvent.click(screen.getByText("Seed"));
  fireEvent.click(screen.getByRole("button", { name: /Submit order/i }));
  expect(screen.getByText(firstTime.email)).toBeTruthy();
  const review = screen.getByRole("button", { name: "Review your order" }) as HTMLButtonElement;
  expect(review.disabled).toBe(true);
  const fill = (name: string, value: string) =>
    fireEvent.change(document.querySelector('[name="' + name + '"]')!, { target: { value } });
  fill("recipient_name", " Test Recipient ");
  fill("province", "Western");
  fill("district", "Colombo");
  fill("city", "Fort");
  fill("province", "Central");
  expect((document.querySelector('[name="district"]') as HTMLSelectElement).value).toBe("");
  fill("province", "Western");
  fill("district", "Colombo");
  fill("city", "Fort");
  fill("street_address", "Main Street");
  expect(review.disabled).toBe(false);
  const consent = screen.getByRole("checkbox", { name: /save this name/i }) as HTMLInputElement;
  expect(consent.checked).toBe(false);
  fireEvent.click(consent);
  const step = review.closest("form")!.parentElement!;
  step.scrollTop = 140;
  fireEvent.click(review);
  expect(step.scrollTop).toBe(0);
  expect(document.activeElement).toBe(screen.getByRole("group", { name: "Review your order" }));
  expect(screen.getByText("Main Street, Fort, Colombo, Western")).toBeTruthy();
  expect(submitOrder).not.toHaveBeenCalled();
  const confirm = (await screen.findByRole("button", {
    name: "Confirm and submit order",
  })) as HTMLButtonElement;
  await waitFor(() => expect(confirm.disabled).toBe(false));
  fireEvent.click(confirm);
  fireEvent.click(confirm);
  await screen.findByText(/submitted successfully/i);
  expect(submitOrder).toHaveBeenCalledTimes(1);
  const payload = vi.mocked(submitOrder).mock.calls[0][0];
  expect(payload).toMatchObject({
    delivery: {
      recipient_name: "Test Recipient",
      street_address: "Main Street",
      province: "Western",
      district: "Colombo",
      city: "Fort",
      save_for_future: true,
    },
  });
  expect(JSON.stringify(payload)).not.toContain(firstTime.phone);
});
it("takes a saved recipient straight to editable review with no automatic profile write", async () => {
  render(
    <View
      deliveryProfile={{
        ...firstTime,
        contact_name: "First Buyer",
        province: "Western",
        city: "Fort",
        district: "Colombo",
        street_address: "Original",
      }}
    />,
  );
  fireEvent.click(screen.getByText("Seed"));
  fireEvent.click(screen.getByRole("button", { name: /Submit order/i }));
  fireEvent.click(await screen.findByRole("button", { name: /edit delivery details/i }));
  expect((screen.getByLabelText("Street address") as HTMLInputElement).value).toBe("Original");
  expect(
    (screen.getByRole("checkbox", { name: /save this name/i }) as HTMLInputElement).checked,
  ).toBe(false);
  expect(submitOrder).not.toHaveBeenCalled();
});
