import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider, useLanguage } from "@alphatrade/shared";
import { RequestError } from "@alphatrade/shared/api";
import AdminOrderDetailModal from "@/components/dashboard/AdminOrderDetailModal";

const orderApi = vi.hoisted(() => ({
  getAdminOrder: vi.fn(),
  alterOrder: vi.fn(),
  approveOrder: vi.fn(),
  recordShipment: vi.fn(),
  rejectOrder: vi.fn(),
  updateFulfillment: vi.fn(),
  updateOrderStatus: vi.fn(),
}));
const accessState = vi.hoisted(() => ({ canManage: true }));
vi.mock("@/api/adminOrderDetail", () => orderApi);
// These domain panels have their own query-provider and permission tests.
vi.mock("@/components/dashboard/orders/PhysicalReturnsPanel", () => ({ default: () => null }));
vi.mock("@/components/dashboard/sales/SalesAttributionPanel", () => ({ default: () => null }));
vi.mock("@/components/dashboard/sales/SalesAdjustmentsPanel", () => ({ default: () => null }));

vi.mock("@/components/dashboard/orders/OrderActivityPanel", () => ({
  default: ({ fallback }: { fallback?: React.ReactNode }) => <>{fallback}</>,
}));

const submittedOrder = {
  id: 21,
  order_number: "AT-TEST-21",
  status: "submitted",
  business: "Royal Trade",
  contact: "Buyer One",
  phone: "+94770000000",
  total: 1200,
  created_at: "2026-08-21T00:00:00Z",
  delivery_address: "Colombo",
  po_reference: "PO-21",
  payment_terms: "Net 7",
  carrier: null,
  tracking_reference: null,
  rejection_reason: null,
  cancel_reason: null,
  items: [
    {
      id: 7,
      sku: "TEA",
      name: "Ceylon Tea",
      pack: "12 packs",
      quantity: 4,
      fulfilled: 0,
      fulfillment_explicit: false,
      unit_price: 300,
    },
  ],
  history: [
    {
      from_status: null,
      to_status: "submitted",
      created_at: "2026-08-21T00:00:00Z",
      actor_role: "buyer",
      reason: "New order",
    },
  ],
};

const approvedOrder = { ...submittedOrder, status: "approved" };

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  accessState.canManage = true;
});

describe("admin order detail", () => {
  it("requires confirmation before a changed order is applied", async () => {
    orderApi.getAdminOrder.mockResolvedValue(submittedOrder);
    orderApi.alterOrder.mockResolvedValue(undefined);
    const onMutated = vi.fn();
    render(
      <LanguageProvider>
        <AdminOrderDetailModal orderId={21} onClose={vi.fn()} onMutated={onMutated} />
      </LanguageProvider>,
    );

    await screen.findByText("Ceylon Tea");
    fireEvent.change(screen.getByRole("spinbutton", { name: /Quantity Ceylon Tea/i }), {
      target: { value: "2" },
    });
    expect(screen.getByRole("button", { name: /apply modifications/i })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /apply modifications/i }));
    expect(screen.getByRole("dialog", { name: /apply modifications/i })).toBeTruthy();
    expect(orderApi.alterOrder).not.toHaveBeenCalled();
    fireEvent.click(screen.getAllByRole("button", { name: /confirm/i }).at(-1)!);
    await waitFor(() =>
      expect(orderApi.alterOrder).toHaveBeenCalledWith(
        21,
        expect.objectContaining({ items: [{ item_id: 7, quantity: 2 }] }),
      ),
    );
    expect(onMutated).toHaveBeenCalledOnce();
  });

  it("maps an array-row validation error to its quantity control and preserves the draft", async () => {
    orderApi.getAdminOrder.mockResolvedValue(submittedOrder);
    orderApi.alterOrder.mockRejectedValueOnce(
      new RequestError(
        "Internal validation detail must not be shown",
        422,
        "VALIDATION_ERROR",
        {
          errors: [
            {
              field: "items.0.quantity",
              message: "Internal validation detail must not be shown",
              code: "greater_than_equal",
            },
          ],
        },
        "support-reference-42",
      ),
    );
    render(
      <LanguageProvider>
        <AdminOrderDetailModal orderId={21} onClose={vi.fn()} onMutated={vi.fn()} />
      </LanguageProvider>,
    );

    await screen.findByText("Ceylon Tea");
    const quantity = screen.getByRole("spinbutton", { name: /Quantity Ceylon Tea/i });
    fireEvent.change(quantity, { target: { value: "2" } });
    fireEvent.click(screen.getByRole("button", { name: /apply modifications/i }));
    fireEvent.click(
      within(screen.getByRole("dialog", { name: /apply modifications/i })).getByRole("button", {
        name: "Confirm",
      }),
    );

    const summary = await screen.findByRole("region", {
      name: /Apply modifications.*The server rejected one or more order fields/i,
    });
    expect(summary.textContent).toContain(
      "The server rejected one or more order fields. Review the order details and try again.",
    );
    expect(summary.textContent).not.toContain("Internal validation detail");
    expect(quantity.getAttribute("aria-invalid")).toBe("true");
    expect(quantity.getAttribute("aria-describedby")).toBe("order-quantity-error-7");
    expect(
      screen.getByText("This quantity was rejected. Enter a valid amount for this item."),
    ).toBeTruthy();
    expect((quantity as HTMLInputElement).value).toBe("2");
    await waitFor(() => expect(document.activeElement).toBe(summary));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(summary.textContent).toContain("support-reference-42");
    const originalClipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });
    fireEvent.click(screen.getByRole("button", { name: "Copy support reference" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith("support-reference-42"));
    writeText.mockRejectedValueOnce(new Error("Clipboard permission denied"));
    fireEvent.click(screen.getByRole("button", { name: "Copy support reference" }));
    expect(
      (await screen.findByText("Clipboard unavailable. Copy this value manually.")).textContent,
    ).toContain("Copy this value manually");
    expect((screen.getByRole("textbox", { name: "Reference" }) as HTMLInputElement).value).toBe(
      "support-reference-42",
    );
    if (originalClipboard) Object.defineProperty(navigator, "clipboard", originalClipboard);
    else Reflect.deleteProperty(navigator, "clipboard");
  });

  it("keeps a post-action background refresh failure polite and unfocused", async () => {
    orderApi.getAdminOrder
      .mockResolvedValueOnce(submittedOrder)
      .mockRejectedValueOnce(
        new RequestError("Read failed", 503, "SERVICE_UNAVAILABLE", null, "order-read-17"),
      );
    orderApi.approveOrder.mockResolvedValue({ status: "approved" });
    render(
      <LanguageProvider>
        <AdminOrderDetailModal orderId={21} onClose={vi.fn()} onMutated={vi.fn()} />
      </LanguageProvider>,
    );

    await screen.findByText("Ceylon Tea");
    fireEvent.click(screen.getByRole("button", { name: /^Approve$/i }));
    const notice = await screen.findByRole("status", {
      name: /order update succeeded/i,
    });
    expect(notice.textContent).toContain("The order update succeeded");
    expect(notice.textContent).toContain("Approve");
    expect(notice.textContent).toContain("order-read-17");
    expect(notice.textContent).not.toContain("Read failed");
    expect(document.activeElement).not.toBe(notice);
    expect(screen.getByRole("dialog", { name: /AT-TEST-21.*Approved/i })).toBeTruthy();
  });

  it("separates an unconfirmed order write from a confirmed validation rejection", async () => {
    orderApi.getAdminOrder.mockResolvedValue(submittedOrder);
    orderApi.approveOrder
      .mockRejectedValueOnce(
        new RequestError("private server detail", 503, "NEW_INTERNAL_CODE", null, "order-write-9"),
      )
      .mockRejectedValueOnce(
        new RequestError(
          "private validation detail",
          422,
          "VALIDATION_ERROR",
          null,
          "order-write-10",
        ),
      );
    render(
      <LanguageProvider>
        <AdminOrderDetailModal orderId={21} onClose={vi.fn()} onMutated={vi.fn()} />
      </LanguageProvider>,
    );
    await screen.findByText("Ceylon Tea");
    fireEvent.click(screen.getByRole("button", { name: /^Approve$/i }));
    const uncertain = await screen.findByRole("region", { name: /status is not confirmed/i });
    expect(uncertain.textContent).toContain("order-write-9");
    expect(uncertain.textContent).not.toContain("private server detail");
    expect(screen.getByRole("button", { name: /^Approve$/i })).toHaveProperty("disabled", true);
    expect(orderApi.approveOrder).toHaveBeenCalledOnce();
    fireEvent.click(within(uncertain).getByRole("button", { name: "Refresh" }));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /^Approve$/i })).toHaveProperty("disabled", false),
    );
    expect(orderApi.approveOrder).toHaveBeenCalledOnce();

    fireEvent.click(screen.getByRole("button", { name: /^Approve$/i }));
    const rejected = await screen.findByRole("region", { name: /update was rejected/i });
    expect(rejected.textContent).toContain("order-write-10");
    expect(rejected.textContent).not.toContain("private validation detail");
  });

  it("relocalizes an order outcome error without repeating the failed request", async () => {
    orderApi.getAdminOrder.mockResolvedValue(submittedOrder);
    orderApi.approveOrder.mockRejectedValueOnce(
      new RequestError("private detail", 503, "NEW_INTERNAL_CODE", null, "order-write-11"),
    );
    function LanguageHarness() {
      const { setLanguage } = useLanguage();
      return (
        <>
          <button onClick={() => setLanguage("ta")}>Switch to Tamil</button>
          <AdminOrderDetailModal orderId={21} onClose={vi.fn()} onMutated={vi.fn()} />
        </>
      );
    }
    render(
      <LanguageProvider>
        <LanguageHarness />
      </LanguageProvider>,
    );

    await screen.findByText("Ceylon Tea");
    fireEvent.click(screen.getByRole("button", { name: /^Approve$/i }));
    const summary = await screen.findByRole("region", { name: /status is not confirmed/i });
    const englishMessage = summary.textContent;
    fireEvent.click(screen.getByRole("button", { name: "Switch to Tamil" }));

    await waitFor(() => expect(summary.textContent).not.toBe(englishMessage));
    expect(summary.textContent).toContain("order-write-11");
    expect(orderApi.approveOrder).toHaveBeenCalledTimes(1);
    expect(orderApi.getAdminOrder).toHaveBeenCalledTimes(1);
  });

  it("keeps approval direct and confirms structured rejections", async () => {
    orderApi.getAdminOrder.mockResolvedValue(submittedOrder);
    orderApi.approveOrder.mockResolvedValue(undefined);
    render(
      <LanguageProvider>
        <AdminOrderDetailModal orderId={21} onClose={vi.fn()} onMutated={vi.fn()} />
      </LanguageProvider>,
    );
    await screen.findByText("Ceylon Tea");
    fireEvent.click(screen.getByRole("button", { name: /^Approve$/i }));
    await waitFor(() => expect(orderApi.approveOrder).toHaveBeenCalledWith(21));

    fireEvent.change(screen.getByRole("textbox", { name: /Notes/i }), {
      target: { value: "Inventory is unavailable" },
    });
    fireEvent.click(screen.getByRole("button", { name: /^Reject$/i }));
    expect(screen.getByRole("dialog", { name: /^Reject$/i })).toBeTruthy();
  });

  it.each([
    [409, "INVALID_ORDER_STATUS_TRANSITION", /order’s current state/i],
    [403, "INSUFFICIENT_PERMISSION", /no longer have permission/i],
    [409, "FULFILLMENT_UNKNOWN", /save the fulfillment quantities/i],
    [409, "INVENTORY_ALLOCATION_MISMATCH", /inventory allocations could not be reconciled/i],
  ])(
    "labels a failed order status operation with its verified server outcome (%s, %s)",
    async (status, code, reason) => {
      orderApi.getAdminOrder.mockResolvedValue({ ...approvedOrder, status: "processing" });
      orderApi.updateOrderStatus.mockRejectedValueOnce(
        new RequestError("Private order details", status, code, null, "status-error-42"),
      );
      render(
        <LanguageProvider>
          <AdminOrderDetailModal orderId={21} onClose={vi.fn()} onMutated={vi.fn()} />
        </LanguageProvider>,
      );
      fireEvent.change(await screen.findByRole("combobox", { name: "Update status" }), {
        target: { value: "dispatched" },
      });
      fireEvent.click(screen.getByRole("button", { name: "Update status" }));
      const feedback = await screen.findByRole("region", { name: /Update status —/i });
      expect(feedback.textContent).toMatch(reason);
      expect(feedback.textContent).toContain("status-error-42");
      expect(feedback.textContent).not.toContain("Private order details");
      expect(orderApi.updateOrderStatus).toHaveBeenCalledOnce();
    },
  );

  it("associates fulfillment errors with the submitted line ID instead of display position", async () => {
    orderApi.getAdminOrder.mockResolvedValue({
      ...approvedOrder,
      items: [{ ...approvedOrder.items[0], id: 31, name: "Coffee" }, approvedOrder.items[0]],
    });
    orderApi.updateFulfillment.mockRejectedValueOnce(
      new RequestError("Rejected", 422, "VALIDATION_ERROR", {
        errors: [{ field: "items.0.fulfilled_quantity" }],
      }),
    );
    render(
      <LanguageProvider>
        <AdminOrderDetailModal orderId={21} onClose={vi.fn()} onMutated={vi.fn()} />
      </LanguageProvider>,
    );
    const tea = await screen.findByRole("spinbutton", { name: /Fulfilled Ceylon Tea/i });
    const coffee = screen.getByRole("spinbutton", { name: /Fulfilled Coffee/i });
    fireEvent.click(screen.getByRole("button", { name: "Save fulfillment" }));
    await screen.findByRole("region", { name: /Save fulfillment —/i });
    expect(tea.getAttribute("aria-describedby")).toBe("order-fulfilled-error-7");
    expect(coffee.getAttribute("aria-invalid")).toBe("false");
  });

  it("associates a rejection reason error with its notes and retains the draft", async () => {
    orderApi.getAdminOrder.mockResolvedValue(submittedOrder);
    orderApi.rejectOrder.mockRejectedValueOnce(
      new RequestError("Rejected", 422, "VALIDATION_ERROR", { errors: [{ field: "reason" }] }),
    );
    render(
      <LanguageProvider>
        <AdminOrderDetailModal orderId={21} onClose={vi.fn()} onMutated={vi.fn()} />
      </LanguageProvider>,
    );
    const notes = await screen.findByRole("textbox", { name: /Notes/i });
    fireEvent.change(notes, { target: { value: "Draft reason" } });
    fireEvent.click(screen.getByRole("button", { name: /^Reject$/i }));
    fireEvent.click(
      within(screen.getByRole("dialog", { name: "Reject" })).getByRole("button", {
        name: "Confirm",
      }),
    );
    await screen.findByRole("region", { name: /Reject —/i });
    expect(notes.getAttribute("aria-describedby")).toBe("order-rejectReason-error");
    expect(notes).toHaveProperty("value", "Draft reason");
  });

  it("blocks a confirmed rejection if permission changed while the prompt was open", async () => {
    orderApi.getAdminOrder.mockResolvedValue(submittedOrder);
    const dialog = (
      <LanguageProvider>
        <AdminOrderDetailModal orderId={21} onClose={vi.fn()} onMutated={vi.fn()} />
      </LanguageProvider>
    );
    const view = render(dialog);
    fireEvent.click(await screen.findByRole("button", { name: /^Reject$/i }));
    accessState.canManage = false;
    view.rerender(
      <LanguageProvider>
        <AdminOrderDetailModal orderId={21} onClose={vi.fn()} onMutated={vi.fn()} />
      </LanguageProvider>,
    );
    fireEvent.click(
      within(screen.getByRole("dialog", { name: "Reject" })).getByRole("button", {
        name: "Confirm",
      }),
    );
    expect(
      await screen.findByRole("region", { name: /Reject.*no longer have permission/i }),
    ).toBeTruthy();
    expect(orderApi.rejectOrder).not.toHaveBeenCalled();
  });

  it("associates shipment validation with its carrier and tracking controls", async () => {
    orderApi.getAdminOrder.mockResolvedValue({ ...approvedOrder, status: "dispatched" });
    orderApi.recordShipment.mockRejectedValueOnce(
      new RequestError("Rejected", 422, "VALIDATION_ERROR", {
        errors: [{ field: "carrier" }, { field: "tracking_reference" }],
      }),
    );
    render(
      <LanguageProvider>
        <AdminOrderDetailModal orderId={21} onClose={vi.fn()} onMutated={vi.fn()} />
      </LanguageProvider>,
    );
    const tracking = await screen.findByRole("textbox", { name: "Tracking reference" });
    fireEvent.click(screen.getByRole("button", { name: "Record shipment" }));
    await screen.findByRole("region", { name: /Record shipment —/i });
    expect(screen.getByRole("textbox", { name: "Carrier" }).getAttribute("aria-invalid")).toBe(
      "true",
    );
    expect(tracking.getAttribute("aria-describedby")).toBe("order-tracking-error");
    fireEvent.change(tracking, { target: { value: "corrected" } });
    expect(tracking.getAttribute("aria-invalid")).toBeNull();
  });

  it("shows the reference and lets the Admin retry an unavailable first read", async () => {
    orderApi.getAdminOrder
      .mockRejectedValueOnce(new RequestError("Private", 403, null, null, "read-denied-21"))
      .mockResolvedValueOnce(submittedOrder);
    render(
      <LanguageProvider>
        <AdminOrderDetailModal orderId={21} onClose={vi.fn()} onMutated={vi.fn()} />
      </LanguageProvider>,
    );
    const feedback = await screen.findByRole("alert");
    expect(feedback.textContent).toContain("This order is unavailable");
    expect(feedback.textContent).toContain("read-denied-21");
    fireEvent.click(within(feedback).getByRole("button", { name: "Try again" }));
    await screen.findByText("Ceylon Tea");
  });

  it("submits a structured rejection only after confirmation", async () => {
    orderApi.getAdminOrder.mockResolvedValue(submittedOrder);
    orderApi.rejectOrder.mockResolvedValue(undefined);
    render(
      <LanguageProvider>
        <AdminOrderDetailModal orderId={21} onClose={vi.fn()} onMutated={vi.fn()} />
      </LanguageProvider>,
    );

    await screen.findByText("Ceylon Tea");
    fireEvent.click(screen.getByRole("button", { name: /^Reject$/i }));
    const confirmation = screen.getByRole("dialog", { name: /^Reject$/i });
    expect(orderApi.rejectOrder).not.toHaveBeenCalled();
    fireEvent.click(within(confirmation).getByRole("button", { name: "Confirm" }));

    await waitFor(() =>
      expect(orderApi.rejectOrder).toHaveBeenCalledWith(
        21,
        expect.any(String),
        expect.objectContaining({ reason_code: "out_of_stock" }),
      ),
    );
  });

  it("does not let an older detail response overwrite a post-approval response", async () => {
    let resolveOlderRequest!: (value: typeof submittedOrder) => void;
    const olderRequest = new Promise<typeof submittedOrder>((resolve) => {
      resolveOlderRequest = resolve;
    });
    orderApi.getAdminOrder
      .mockReturnValueOnce(olderRequest)
      .mockResolvedValueOnce(submittedOrder)
      .mockResolvedValueOnce(approvedOrder);
    orderApi.approveOrder.mockResolvedValue({ status: "approved" });

    render(
      <StrictMode>
        <LanguageProvider>
          <AdminOrderDetailModal orderId={21} onClose={vi.fn()} onMutated={vi.fn()} />
        </LanguageProvider>
      </StrictMode>,
    );

    await screen.findByText("Ceylon Tea");
    fireEvent.click(screen.getByRole("button", { name: /^Approve$/i }));
    await screen.findByLabelText(/Update status/i);

    resolveOlderRequest(submittedOrder);
    await waitFor(() => expect(screen.getByLabelText(/Update status/i)).toBeTruthy());
    expect(orderApi.getAdminOrder).toHaveBeenCalledTimes(3);
  });

  it("keeps status transitions disabled until the post-approval refresh completes", async () => {
    let resolveApprovalRefresh!: (value: typeof approvedOrder) => void;
    const approvalRefresh = new Promise<typeof approvedOrder>((resolve) => {
      resolveApprovalRefresh = resolve;
    });
    orderApi.getAdminOrder
      .mockResolvedValueOnce(submittedOrder)
      .mockReturnValueOnce(approvalRefresh);
    orderApi.approveOrder.mockResolvedValue({ status: "approved" });

    render(
      <LanguageProvider>
        <AdminOrderDetailModal orderId={21} onClose={vi.fn()} onMutated={vi.fn()} />
      </LanguageProvider>,
    );

    await screen.findByText("Ceylon Tea");
    fireEvent.click(screen.getByRole("button", { name: /^Approve$/i }));
    const statusSelect = (await screen.findByLabelText(/Update status/i)) as HTMLSelectElement;
    expect(statusSelect.disabled).toBe(true);

    resolveApprovalRefresh(approvedOrder);
    await waitFor(() => expect(statusSelect.disabled).toBe(false));
  });

  it("freezes commercial quantities after approval while keeping fulfillment editable", async () => {
    orderApi.getAdminOrder.mockResolvedValue(approvedOrder);
    render(
      <LanguageProvider>
        <AdminOrderDetailModal orderId={21} onClose={vi.fn()} onMutated={vi.fn()} />
      </LanguageProvider>,
    );

    await screen.findByText("Ceylon Tea");
    expect(screen.queryByRole("spinbutton", { name: /Quantity Ceylon Tea/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /apply modifications/i })).toBeNull();
    expect(
      (screen.getByRole("spinbutton", { name: /Fulfilled Ceylon Tea/i }) as HTMLInputElement).value,
    ).toBe("4");
    expect(screen.getByRole("button", { name: /save fulfillment/i })).toBeTruthy();
  });

  it("saves an explicitly entered zero instead of treating it as the full line", async () => {
    orderApi.getAdminOrder.mockResolvedValue(approvedOrder);
    orderApi.updateFulfillment.mockResolvedValue({ ok: true });
    render(
      <LanguageProvider>
        <AdminOrderDetailModal orderId={21} onClose={vi.fn()} onMutated={vi.fn()} />
      </LanguageProvider>,
    );

    const input = (await screen.findByRole("spinbutton", {
      name: /Fulfilled Ceylon Tea/i,
    })) as HTMLInputElement;
    expect(input.value).toBe("4");
    fireEvent.change(input, { target: { value: "0" } });
    fireEvent.click(screen.getByRole("button", { name: /save fulfillment/i }));

    await waitFor(() =>
      expect(orderApi.updateFulfillment).toHaveBeenCalledWith(21, [
        { item_id: 7, fulfilled_quantity: 0 },
      ]),
    );
  });
});

vi.mock("../../../packages/shared/src/hooks/useEffectiveAccess", async () => {
  const { accessFixture, baselineAdminPermissions } =
    await import("../../../packages/shared/test/accessFixture");
  return {
    useEffectiveAccess: () =>
      accessFixture(
        accessState.canManage
          ? baselineAdminPermissions
          : baselineAdminPermissions.filter((key) => key !== "orders.manage"),
      ),
  };
});
