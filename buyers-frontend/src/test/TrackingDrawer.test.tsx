import { cleanup, render, screen } from "@testing-library/react";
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
});
