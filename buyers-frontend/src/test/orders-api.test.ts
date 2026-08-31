import { describe, expect, it, vi } from "vitest";

const request = vi.fn();
vi.mock("@alphatrade/shared/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@alphatrade/shared/api")>();
  return { ...actual, request };
});

const { submitOrder } = await import("@/api/orders");

describe("buyer order API", () => {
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
