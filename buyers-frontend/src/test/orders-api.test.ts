import { Blob } from "node:buffer";
import { describe, expect, it, vi } from "vitest";

const request = vi.fn();
const requestFile = vi.fn();
vi.mock("@alphatrade/shared/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@alphatrade/shared/api")>();
  return { ...actual, request, requestFile };
});

const { submitOrder, getMyOrders, getInvoicePdf } = await import("@/api/orders");

describe("buyer order API", () => {
  it("retrieves a PDF from the encoded authenticated invoice path", async () => {
    const blob = new Blob(["%PDF-1.7\n"], { type: "application/pdf" });
    const file = { blob, filename: "invoice.pdf", requestId: "invoice-file-123" };
    requestFile.mockResolvedValueOnce(file);
    await expect(getInvoicePdf("AT/123")).resolves.toBe(file);
    expect(requestFile).toHaveBeenLastCalledWith("/orders/AT%2F123/invoice");
  });

  it.each([
    ["text/html", "<html>not an invoice</html>"],
    ["application/pdf", "invalid bytes"],
    ["application/pdf", ""],
  ])("rejects invalid %s invoice bodies and retains the response reference", async (type, body) => {
    const blob = new Blob([body], { type });
    requestFile.mockResolvedValueOnce({ blob, filename: null, requestId: "invoice-file-123" });
    await expect(getInvoicePdf("AT-123")).rejects.toMatchObject({
      code: "INVALID_INVOICE_PDF",
      requestId: "invoice-file-123",
    });
  });

  it("requests ten server-filtered orders with cancellation and maps decimals", async () => {
    const signal = new AbortController().signal;
    request.mockResolvedValueOnce({
      orders: [{ id: "AT-1", amount: "123.45" }],
      page: 2,
      nextPage: 3,
    });
    expect((await getMyOrders({ page: 2, search: " AT & 1 ", signal })).orders[0].amount).toBe(
      123.45,
    );
    expect(request).toHaveBeenLastCalledWith("/orders?page=2&limit=10&search=AT+%26+1", { signal });
  });
  it("sends the supplied idempotency key", async () => {
    request.mockResolvedValueOnce({
      ok: true,
      order_number: "AT-TEST",
      total: "100.00",
      items: 1,
      priceWarnings: [],
    });

    await expect(
      submitOrder([{ product_id: 7, quantity: 2 }], "buyer-order-test-key"),
    ).resolves.toMatchObject({ total: "100.00", priceWarnings: [] });

    expect(request).toHaveBeenCalledWith("/orders", {
      method: "POST",
      noAutomaticRetry: true,
      headers: { "Idempotency-Key": "buyer-order-test-key" },
      body: JSON.stringify({ items: [{ product_id: 7, quantity: 2 }] }),
    });
  });

  it("creates a key when callers omit one", async () => {
    request.mockResolvedValueOnce({
      ok: true,
      order_number: "AT-TEST",
      total: "100.00",
      items: 1,
      priceWarnings: [],
    });

    await submitOrder([{ product_id: 7, quantity: 2 }]);

    const options = request.mock.calls.at(-1)?.[1] as { headers: Record<string, string> };
    expect(options.headers["Idempotency-Key"]).toMatch(/^buyer-order-/);
  });
});
