import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider, QueryProvider } from "@alphatrade/shared";
import { RequestError } from "@alphatrade/shared/api";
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
      await screen.findByText(
        "Order details could not be refreshed. Reopen the order and check its status.",
      ),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Cancel Order" })).toBeNull();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
  });

  it.each([403, 404])(
    "shows the same private-safe tracking message for status %i",
    async (status) => {
      getOrderDetail.mockRejectedValue(new RequestError("internal order details", status));
      render(<TrackingDrawer order={{ id: "AT-213B5049BC" }} onClose={vi.fn()} />, {
        wrapper: Providers,
      });
      expect(await screen.findByText(/Return to My Orders/)).toBeTruthy();
      expect(screen.queryByText(/internal order details/)).toBeNull();
      expect(screen.queryByRole("button", { name: "Cancel Order" })).toBeNull();
    },
  );

  it.each([
    [409, "dispatched", /could not be cancelled in its current state/i],
    [0, "cancelled", /latest order status is Cancelled/i],
  ] as const)(
    "reads authoritative state after cancellation status %i",
    async (status, freshStatus, notice) => {
      const detail = {
        order_number: "AT-213B5049BC",
        status: "submitted",
        total: 100,
        items: [],
        history: [],
      };
      getOrderDetail
        .mockResolvedValueOnce(detail)
        .mockResolvedValue({ ...detail, status: freshStatus });
      cancelMyOrder.mockRejectedValue(new RequestError("internal cancellation error", status));
      render(<TrackingDrawer order={{ id: detail.order_number }} onClose={vi.fn()} />, {
        wrapper: Providers,
      });
      fireEvent.click(await screen.findByRole("button", { name: "Cancel Order" }));
      fireEvent.click(screen.getByRole("button", { name: /yes, cancel order/i }));
      expect(await screen.findByText(notice)).toBeTruthy();
      expect(getOrderDetail).toHaveBeenCalledTimes(2);
      expect(cancelMyOrder).toHaveBeenCalledTimes(1);
      expect(screen.queryByText(/internal cancellation error/i)).toBeNull();
      expect(screen.queryByRole("button", { name: /yes, cancel order/i })).toBeNull();
    },
  );

  it("preserves the reason and prevents another cancellation while tracking is unavailable", async () => {
    getOrderDetail
      .mockResolvedValueOnce({
        order_number: "AT-213B5049BC",
        status: "submitted",
        total: 100,
        items: [],
        history: [],
      })
      .mockRejectedValue(new Error("offline read"));
    cancelMyOrder.mockRejectedValue(new RequestError("offline write", 0));
    render(<TrackingDrawer order={{ id: "AT-213B5049BC" }} onClose={vi.fn()} />, {
      wrapper: Providers,
    });
    fireEvent.click(await screen.findByRole("button", { name: "Cancel Order" }));
    const reason = screen.getByLabelText(/Reason for cancellation/i) as HTMLInputElement;
    fireEvent.change(reason, { target: { value: "Delivery plans changed" } });
    const confirm = screen.getByRole("button", { name: /yes, cancel order/i }) as HTMLButtonElement;
    fireEvent.click(confirm);
    expect(await screen.findByText(/Cancellation is unconfirmed/i)).toBeTruthy();
    expect(confirm.disabled).toBe(true);
    expect(reason.value).toBe("Delivery plans changed");
    expect(cancelMyOrder).toHaveBeenCalledTimes(1);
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
