import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "@alphatrade/shared";
import TrackingDrawer from "@/components/common/TrackingDrawer";

const { getOrderDetail, cancelMyOrder } = vi.hoisted(() => ({
  getOrderDetail: vi.fn(),
  cancelMyOrder: vi.fn(),
}));

vi.mock("@/api/orders", () => ({ getOrderDetail, cancelMyOrder }));

afterEach(() => {
  cleanup();
  getOrderDetail.mockReset();
  cancelMyOrder.mockReset();
});

describe("TrackingDrawer", () => {
  it("renders safely when opened from a notification before order details load", () => {
    getOrderDetail.mockReturnValue(new Promise(() => undefined));

    render(
      <LanguageProvider>
        <TrackingDrawer order={{ id: "AT-213B5049BC" }} onClose={vi.fn()} />
      </LanguageProvider>,
    );

    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(screen.getByText("Tracking #AT-213B5049BC")).toBeTruthy();
    expect(screen.getByRole("status")).toBeTruthy();
    expect(getOrderDetail).toHaveBeenCalledWith("AT-213B5049BC");
  });

  it("shows the cancellation reason field for cancellable orders", async () => {
    getOrderDetail.mockResolvedValue({
      order_number: "AT-213B5049BC",
      status: "submitted",
      total: 100,
      items: [{ id: 1, name: "Tea", sku: "TEA", quantity: 1, fulfilled: 0, unit_price: 100, line_total: 100 }],
      history: [],
    });

    render(
      <LanguageProvider>
        <TrackingDrawer order={{ id: "AT-213B5049BC" }} onClose={vi.fn()} />
      </LanguageProvider>,
    );

    await waitFor(() => expect(screen.getByRole("button", { name: "Cancel Order" })).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: "Cancel Order" }));
    expect(screen.getByLabelText(/Reason for cancellation/i)).toBeTruthy();
  });
});
