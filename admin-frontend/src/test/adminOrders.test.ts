import { beforeEach, describe, expect, it, vi } from "vitest";
import { request } from "@alphatrade/shared/api";
import {
  alterOrder,
  approveOrder,
  getAdminOrder,
  recordShipment,
  rejectOrder,
  updateFulfillment,
  updateOrderStatus,
} from "@/api/adminOrderDetail";
import { listAdminOrders } from "@/api/adminOrders";

vi.mock("@alphatrade/shared/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@alphatrade/shared/api")>();
  return { ...actual, request: vi.fn() };
});

describe("admin orders API client", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("normalizes the legacy and current list response fields", async () => {
    const signal = new AbortController().signal;
    vi.mocked(request).mockResolvedValue({
      items: [
        {
          id: "42",
          order_number: "AT-42",
          buyer_id: "7",
          business_name: "QTS",
          status: "approved",
          total: "1250.00",
          item_count: "3",
          date: "2026-08-30T00:00:00Z",
        },
        null,
        "not-an-order",
      ],
      page: "2",
      limit: "25",
      total_count: "50",
      nextPage: "3",
    });

    await expect(
      listAdminOrders({ page: 2, limit: 25, status: "approved", search: "QTS" }, signal),
    ).resolves.toEqual({
      items: [
        {
          id: 42,
          order_number: "AT-42",
          buyer_id: 7,
          business: "QTS",
          status: "approved",
          total: "1250.00",
          items: 3,
          created_at: "2026-08-30T00:00:00Z",
        },
      ],
      page: 2,
      limit: 25,
      totalCount: 50,
      nextPage: 3,
    });

    expect(request).toHaveBeenCalledWith(
      "/admin/orders?page=2&limit=25&status=approved&search=QTS",
      { signal },
    );
  });

  it("supports the orders alias, safe fallbacks, and absent pagination", async () => {
    vi.mocked(request).mockResolvedValueOnce({
      orders: [
        {
          id: "bad-id",
          business: "",
          buyer: "Buyer",
          amount: 500,
          status: 7,
          item_count: "bad-count",
          date: 20260830,
        },
      ],
      totalCount: "not-a-number",
      nextPage: null,
    });
    vi.mocked(request).mockResolvedValueOnce({ orders: null });

    await expect(listAdminOrders()).resolves.toEqual({
      items: [
        {
          id: 0,
          order_number: "0",
          buyer_id: 0,
          business: "Buyer",
          status: "",
          total: "0",
          items: 0,
          created_at: "",
        },
      ],
      page: 1,
      limit: 10,
      totalCount: 0,
      nextPage: null,
    });
    await expect(listAdminOrders()).resolves.toMatchObject({
      items: [],
      page: 1,
      limit: 10,
      totalCount: 0,
      nextPage: null,
    });

    expect(request).toHaveBeenNthCalledWith(1, "/admin/orders");
    expect(request).toHaveBeenNthCalledWith(2, "/admin/orders");
  });

  it("keeps the business field nullable when no buyer label is provided", async () => {
    vi.mocked(request).mockResolvedValue({ items: [{}] });

    await expect(listAdminOrders()).resolves.toMatchObject({
      items: [{ business: null }],
    });
  });

  it("maps the generated order-detail transport into numeric UI values", async () => {
    vi.mocked(request).mockResolvedValue({
      order_number: "AT-42",
      status: "approved",
      total: "1250.50",
      currency: "LKR",
      created_at: "2026-08-31T00:00:00Z",
      items: [
        {
          id: 9,
          product_id: 3,
          quantity: 2,
          unit_price: "625.25",
          original_price: null,
          line_total: "1250.50",
          fulfilled: 0,
          fulfillment_explicit: false,
        },
      ],
      history: [],
    });

    await expect(getAdminOrder(42)).resolves.toMatchObject({
      total: 1250.5,
      business: null,
      items: [
        {
          unit_price: 625.25,
          original_price: null,
          line_total: 1250.5,
          sku: null,
        },
      ],
    });
    expect(request).toHaveBeenCalledWith("/admin/orders/42");
  });

  it("sends each order mutation through its owned route and method", async () => {
    vi.mocked(request).mockResolvedValue({ ok: true, order_number: "AT-42" });

    await approveOrder(42);
    await rejectOrder(42, "Out of stock", {
      reason_code: "out_of_stock",
      custom_reason: "Supplier delay",
    });
    await alterOrder(42, {
      items: [{ item_id: 9, quantity: 1 }],
      reason_code: "customer_request",
    });
    await updateOrderStatus(42, "processing", "Packed");
    await updateFulfillment(42, [{ item_id: 9, fulfilled_quantity: 1 }]);
    await recordShipment(42, { carrier: "DHL", tracking_reference: "DHL-42" });

    expect(request).toHaveBeenNthCalledWith(1, "/admin/orders/42/approve", {
      method: "POST",
    });
    expect(request).toHaveBeenNthCalledWith(2, "/admin/orders/42/reject", {
      method: "POST",
      body: JSON.stringify({
        reason: "Out of stock",
        reason_code: "out_of_stock",
        custom_reason: "Supplier delay",
      }),
    });
    expect(request).toHaveBeenNthCalledWith(3, "/admin/orders/42/alter", {
      method: "POST",
      body: JSON.stringify({
        items: [{ item_id: 9, quantity: 1 }],
        reason_code: "customer_request",
      }),
    });
    expect(request).toHaveBeenNthCalledWith(4, "/admin/orders/42/status", {
      method: "PATCH",
      body: JSON.stringify({ status: "processing", reason: "Packed" }),
    });
    expect(request).toHaveBeenNthCalledWith(5, "/admin/orders/42/items", {
      method: "PUT",
      body: JSON.stringify({ items: [{ item_id: 9, fulfilled_quantity: 1 }] }),
    });
    expect(request).toHaveBeenNthCalledWith(6, "/admin/orders/42/shipment", {
      method: "POST",
      body: JSON.stringify({ carrier: "DHL", tracking_reference: "DHL-42" }),
    });
  });
});
