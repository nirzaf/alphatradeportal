import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider, QueryProvider } from "@alphatrade/shared";
import type { ReactNode } from "react";
import TrackingDrawer from "@/components/common/TrackingDrawer";

const { getOrderDetail, cancelMyOrder } = vi.hoisted(() => ({
  getOrderDetail: vi.fn(),
  cancelMyOrder: vi.fn(),
}));

vi.mock("@/api/orders", () => ({ getOrderDetail, cancelMyOrder }));

function Providers({ children }: { children: ReactNode }) {
  return (
    <LanguageProvider>
      <QueryProvider>{children}</QueryProvider>
    </LanguageProvider>
  );
}

afterEach(() => {
  cleanup();
  getOrderDetail.mockReset();
  cancelMyOrder.mockReset();
});

describe("TrackingDrawer", () => {
  it("renders safely when opened from a notification before order details load", () => {
    getOrderDetail.mockReturnValue(new Promise(() => undefined));

    render(
      <TrackingDrawer order={{ id: "AT-213B5049BC", status: "submitted" }} onClose={vi.fn()} />,
      {
        wrapper: Providers,
      },
    );

    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(screen.getByText("Tracking #AT-213B5049BC")).toBeTruthy();
    expect(screen.getByText("Loading orders…")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Cancel Order" })).toBeNull();
    expect(getOrderDetail).toHaveBeenCalledWith("AT-213B5049BC", expect.any(AbortSignal));
  });

  it("does not offer cancellation when the current order detail request fails", async () => {
    getOrderDetail.mockRejectedValueOnce(new Error("offline"));

    render(
      <TrackingDrawer order={{ id: "AT-213B5049BC", status: "submitted" }} onClose={vi.fn()} />,
      {
        wrapper: Providers,
      },
    );

    expect(
      await screen.findByText("Unable to load portal data. Check your connection and try again."),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Cancel Order" })).toBeNull();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
  });

  it("shows the cancellation reason field for cancellable orders", async () => {
    getOrderDetail.mockResolvedValue({
      order_number: "AT-213B5049BC",
      status: "submitted",
      total: 100,
      items: [
        {
          id: 1,
          name: "Tea",
          sku: "TEA",
          quantity: 1,
          fulfilled: 0,
          fulfillment_explicit: false,
          unit_price: 100,
          line_total: 100,
        },
      ],
      history: [],
    });

    render(<TrackingDrawer order={{ id: "AT-213B5049BC" }} onClose={vi.fn()} />, {
      wrapper: Providers,
    });

    await waitFor(() => expect(screen.getByRole("button", { name: "Cancel Order" })).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: "Cancel Order" }));
    expect(screen.getByLabelText(/Reason for cancellation/i)).toBeTruthy();
  });

  it("shows that no units were fulfilled when zero was explicitly recorded", async () => {
    getOrderDetail.mockResolvedValue({
      order_number: "AT-213B5049BC",
      status: "dispatched",
      total: 100,
      items: [
        {
          id: 1,
          name: "Tea",
          sku: "TEA",
          quantity: 1,
          fulfilled: 0,
          fulfillment_explicit: true,
          unit_price: 100,
          line_total: 100,
        },
      ],
      history: [],
    });

    render(<TrackingDrawer order={{ id: "AT-213B5049BC" }} onClose={vi.fn()} />, {
      wrapper: Providers,
    });

    expect(await screen.findByText(/Fulfilled: 0/)).toBeTruthy();
  });
});
