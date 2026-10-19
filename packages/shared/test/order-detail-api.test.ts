import { describe, expect, it } from "vitest";
import { mapOrderDetail, type OrderDetailWire } from "../src/api/orderDetail";

describe("order detail API transport", () => {
  it("maps generated decimal and optional fields into the shared UI model", () => {
    const wire: OrderDetailWire = {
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
          price_unit: "12pc",
          pieces_per_unit: 12,
          original_price: "700.00",
          line_total: "1250.50",
          fulfilled: 0,
        },
      ],
      history: [
        {
          to_status: "approved",
          created_at: "2026-08-31T01:00:00Z",
        },
      ],
      adjustments: [],
    };

    expect(mapOrderDetail(wire)).toMatchObject({
      total: 1250.5,
      business: null,
      contact: null,
      delivery_address: null,
      items: [
        {
          sku: null,
          name: null,
          pack: null,
          unit_price: 625.25,
          price_unit: "12pc",
          pieces_per_unit: 12,
          custom_unit_label: null,
          original_price: 700,
          line_total: 1250.5,
        },
      ],
      history: [
        {
          from_status: null,
          actor_role: null,
          reason: null,
        },
      ],
    });
  });

  it("keeps absent item totals nullable", () => {
    const order = mapOrderDetail({
      order_number: "AT-43",
      status: "submitted",
      total: "0",
      currency: "LKR",
      created_at: "2026-08-31T00:00:00Z",
      items: [
        {
          id: 10,
          product_id: 4,
          quantity: 1,
          unit_price: "0",
          fulfilled: 0,
        },
      ],
      history: [],
      adjustments: [],
    });

    expect(order.items[0]).toMatchObject({
      original_price: null,
      line_total: null,
      price_unit: null,
      pieces_per_unit: null,
      custom_unit_label: null,
    });
  });
});
