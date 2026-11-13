import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { LanguageProvider } from "@alphatrade/shared";
import { RequestError } from "@alphatrade/shared/api";
import type {
  PhysicalReturn,
  ReturnOption,
  ReceivedLine,
  ReturnCommand,
} from "@/api/physicalReturns";
const mocks = vi.hoisted(() => ({
  order: vi.fn(),
  user: 12,
  principal: "A",
  read: true,
  manage: true,
  adjust: true,
  approve: true,
  support: false,
  list: vi.fn(),
  detail: vi.fn(),
  options: vi.fn(),
  receipts: vi.fn(),
  execute: vi.fn(),
  balances: vi.fn(),
  locations: vi.fn(),
}));
vi.mock("@alphatrade/shared", async (original) => ({
  ...(await original<typeof import("@alphatrade/shared")>()),
  useEffectiveAccess: () => ({
    state: "ready",
    principalKey: mocks.principal,
    data: { access_version: 1 },
    can: (key: string) =>
      ({
        "orders.read": mocks.read,
        "orders.manage": mocks.manage,
        "inventory.adjust": mocks.adjust,
        "inventory.approve": mocks.approve,
      })[key] ?? false,
  }),
}));
vi.mock("@alphatrade/shared/auth", () => ({
  getAccessTokenClaims: () => (mocks.support ? { support_session_id: "support" } : {}),
  useAuth: () => ({ user: { id: mocks.user } }),
}));
vi.mock("@/api/physicalReturns", () => ({
  getPhysicalReturns: mocks.list,
  getPhysicalReturn: mocks.detail,
  getReturnOptions: mocks.options,
  getReturnReceipts: mocks.receipts,
  executeReturn: mocks.execute,
}));
vi.mock("@/api/inventory", () => ({ getBalances: mocks.balances, getLocations: mocks.locations }));
vi.mock("@/api/adminOrderDetail", async (original) => ({
  ...(await original<typeof import("@/api/adminOrderDetail")>()),
  getAdminOrder: mocks.order,
}));
vi.mock("@/components/dashboard/sales/SalesAttributionPanel", () => ({ default: () => null }));
vi.mock("@/components/dashboard/sales/SalesAdjustmentsPanel", () => ({ default: () => null }));
vi.mock("@/components/dashboard/orders/OrderActivityPanel", () => ({ default: () => null }));
import AdminOrderDetailModal from "@/components/dashboard/AdminOrderDetailModal";
import PhysicalReturnsPanel from "@/components/dashboard/orders/PhysicalReturnsPanel";

const basis = {
  price_unit: "each",
  pieces_per_unit: 1,
  custom_unit_label: null,
  inventory_unit_version: 1,
};
const header: PhysicalReturn = {
  id: "51",
  order_id: "21",
  claim_id: "31",
  status: "authorized",
  version: 1,
  created_by: "12",
  reason: "Documented original authorization",
  operation_id: "11111111-1111-4111-8111-111111111111",
  created_at: "2026-10-30T00:00:00Z",
  closed_at: null,
  replayed: false,
  lines: [
    {
      id: "61",
      claim_item_id: "41",
      order_item_id: "7",
      product_id: "101",
      authorized_quantity: 5,
      received_quantity: 0,
      disposed_quantity: 0,
      ...basis,
    },
  ],
};
const option: ReturnOption = {
  claim_id: "31",
  claim_item_id: "41",
  order_item_id: "7",
  product_id: "101",
  product_name: "Synthetic returned tea",
  claimed_quantity: 5,
  shipped_quantity: 5,
  maximum_quantity: 5,
  blocked_code: null,
  price_unit: "each",
  pieces_per_unit: 1,
  custom_unit_label: null,
};
const receipt: ReceivedLine = {
  id: "81",
  receipt_id: "71",
  return_line_id: "61",
  product_id: "101",
  location_id: "104",
  quantity: 3,
  disposed_quantity: 0,
  received_by: "99",
  received_at: "2026-10-30T00:00:00Z",
  reference: "QA-RCV-71",
  ...basis,
};
const product = {
  product_id: "101",
  sku: "TEA",
  product_name: "Synthetic returned tea",
  location_id: "104",
  location_path: ["QA", "Bin"],
  location_path_ids: ["101", "104"],
  location_is_system_unallocated: false,
  inventory_initialized: true,
  provenance: "location_balance",
  on_hand: 3,
  reserved: 0,
  non_sellable: 3,
  picked: 0,
  available: 0,
  balance_version: 1,
  active: true,
  ...basis,
};
const page = <T,>(rows: T[]) => ({ rows, total_count: rows.length, page: 1, limit: 25 });
let client: QueryClient;
function tree(onDirtyChange = vi.fn(), language: "en" | "ta" | "si" = "en") {
  return (
    <QueryClientProvider client={client}>
      <LanguageProvider fixedLanguage={language}>
        <PhysicalReturnsPanel orderId={21} onDirtyChange={onDirtyChange} />
      </LanguageProvider>
    </QueryClientProvider>
  );
}
async function openReturn() {
  fireEvent.click(await screen.findByRole("button", { name: "Open return #51" }));
  await screen.findByRole("heading", { name: /Return #51 · version/ });
}
async function receiveReview() {
  await openReturn();
  fireEvent.click(screen.getByRole("button", { name: "Receive into quarantine" }));
  fireEvent.change(
    await screen.findByRole("combobox", { name: "Choose the next location level" }),
    {
      target: { value: "104" },
    },
  );
  fireEvent.change(screen.getByRole("textbox", { name: "Quantity physically received" }), {
    target: { value: "3" },
  });
  fireEvent.change(screen.getByRole("textbox", { name: "Receipt reference" }), {
    target: { value: "QA-RECEIPT" },
  });
  fireEvent.change(screen.getByRole("textbox", { name: "Operator reason (10–500 characters)" }), {
    target: { value: "Received actual returned goods" },
  });
  const review = screen.getByRole("button", { name: "Review physical-return action" });
  await waitFor(() => expect((review as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(review);
}
beforeEach(() => {
  vi.resetAllMocks();
  Object.assign(mocks, {
    user: 12,
    principal: "A",
    read: true,
    manage: true,
    adjust: true,
    approve: true,
    support: false,
  });
  client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  mocks.list.mockResolvedValue(page([header]));
  mocks.detail.mockResolvedValue(header);
  mocks.options.mockResolvedValue(page([option]));
  mocks.receipts.mockResolvedValue(page([]));
  mocks.balances.mockResolvedValue(page([product]));
  mocks.locations.mockResolvedValue({
    ...page([
      {
        id: "104",
        kind: "bin",
        active: true,
        is_system_unallocated: false,
        name: "QA Bin",
        code: "BIN",
        parent_id: null,
        path: ["QA", "Bin"],
      },
    ]),
    parent: null,
  });
  mocks.execute.mockImplementation(async (command: ReturnCommand) => {
    const result = { ...header, operation_id: command.body.operation_id, replayed: false };
    if (command.action === "receive")
      return { ...result, received_by: "12", command_id: "91", lines: command.body.lines };
    if (command.action === "inspect")
      return {
        ...result,
        restock_quantity: command.body.restock_quantity,
        write_off_quantity: command.body.write_off_quantity,
        command_id: "92",
      };
    if (command.action === "close" || command.action === "cancel")
      return {
        ...result,
        action: command.action,
        status: command.action === "close" ? "closed" : "cancelled",
      };
    return result;
  });
});
afterEach(() => {
  cleanup();
  client.clear();
});

describe("physical returns", () => {
  it("identifies missing bin, excess quantity, invalid reference and short reason before review", async () => {
    render(tree());
    await openReturn();
    fireEvent.click(screen.getByRole("button", { name: "Receive into quarantine" }));
    const review = screen.getByRole("button", { name: "Review physical-return action" });
    const picker = await screen.findByRole("combobox", { name: "Choose the next location level" });
    fireEvent.click(review);
    await waitFor(() => expect(document.activeElement).toBe(picker));
    expect(picker.getAttribute("aria-invalid")).toBe("true");
    fireEvent.change(picker, { target: { value: "104" } });
    await waitFor(() => expect(review).toHaveProperty("disabled", false));
    const quantity = screen.getByRole("textbox", { name: "Quantity physically received" });
    fireEvent.change(quantity, { target: { value: "6" } });
    fireEvent.click(review);
    await waitFor(() => expect(document.activeElement).toBe(quantity));
    expect(screen.getByText(/within the remaining units shown/)).toBeTruthy();
    fireEvent.change(quantity, { target: { value: "3" } });
    const reference = screen.getByRole("textbox", { name: "Receipt reference" });
    fireEvent.click(review);
    await waitFor(() => expect(document.activeElement).toBe(reference));
    expect(screen.getByText(/Enter a reference of 1–120 characters/)).toBeTruthy();
    fireEvent.change(reference, { target: { value: "QA-RECEIPT" } });
    const reason = screen.getByRole("textbox", { name: "Operator reason (10–500 characters)" });
    fireEvent.change(reason, { target: { value: "short" } });
    fireEvent.click(review);
    await waitFor(() => expect(document.activeElement).toBe(reason));
    expect(reason.getAttribute("aria-invalid")).toBe("true");
    expect(mocks.execute).not.toHaveBeenCalled();
  });
  it.each([
    ["RETURN_QUANTITY_EXCEEDED", null, /Return capacity changed/],
    ["RETURN_LOCATION_INVALID", null, /Choose an active physical bin/],
    [
      "INPUT_INVALID",
      { errors: [{ field: "reference" }] },
      /Enter a reference of 1–120 characters/,
    ],
    ["INPUT_INVALID", { errors: [{ field: "quantity", row: 1 }] }, /Line 1.*remaining units shown/],
  ] as const)(
    "explains a definitive %s rejection without resending",
    async (code, details, message) => {
      mocks.execute.mockRejectedValueOnce(
        new RequestError(
          "private",
          code === "INPUT_INVALID" || code === "RETURN_LOCATION_INVALID" ? 422 : 409,
          code,
          details,
          "return-ref",
        ),
      );
      render(tree());
      await receiveReview();
      fireEvent.click(screen.getByRole("button", { name: "Confirm and record action" }));
      const error = await screen.findByRole("alert");
      expect(error.textContent).toMatch(message);
      expect(error.textContent).toContain("return-ref");
      expect(document.activeElement).toBe(error);
      expect(screen.getByRole("button", { name: "Retry exact original request" })).toHaveProperty(
        "disabled",
        true,
      );
      expect(mocks.execute).toHaveBeenCalledOnce();
    },
  );
  it("return_panel_distinguishes_physical_and_report_only_actions", async () => {
    render(tree());
    await screen.findByRole("button", { name: "Open return #51" });
    expect(screen.getByText(/do not issue refunds or change invoices/)).toBeTruthy();
    await openReturn();
    expect(screen.getByText(/Authorized 5 · received 0 · unreceived 5 · inspected 0/)).toBeTruthy();
    expect(mocks.execute).not.toHaveBeenCalled();
  });
  it.each([0, 408])(
    "an unconfirmed receipt (%s) retains the exact operation across reopening",
    async (status) => {
      mocks.execute.mockRejectedValueOnce(
        new RequestError("Network connection interrupted", status),
      );
      const rendered = render(tree());
      await receiveReview();
      expect(mocks.execute).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole("button", { name: "Confirm and record action" }));
      await screen.findByText(/The result is not confirmed/);
      expect(
        screen.queryByText("Inventory data could not be loaded. Refresh to retry."),
      ).toBeNull();
      const original = mocks.execute.mock.calls[0][0];
      expect(original.action).toBe("receive");
      expect(original.body.lines[0]).toEqual({
        return_line_id: "61",
        location_id: "104",
        quantity: 3,
        expected_balance_version: 1,
      });
      expect(screen.queryByRole("button", { name: "Return to current evidence" })).toBeNull();
      rendered.unmount();
      render(tree());
      fireEvent.click(await screen.findByRole("button", { name: "Retry exact original request" }));
      await screen.findByText("Receipt recorded in non-sellable quarantine.");
      expect(mocks.execute.mock.calls[1][0]).toEqual(original);
      expect(mocks.execute).toHaveBeenCalledTimes(2);
    },
  );
  it("unknown_fulfillment_blocks_receive_with_reason", async () => {
    mocks.options.mockResolvedValue(
      page([
        {
          ...option,
          maximum_quantity: 0,
          shipped_quantity: null,
          blocked_code: "FULFILLMENT_UNKNOWN",
        },
      ]),
    );
    render(tree());
    await screen.findByRole("button", { name: "Open return #51" });
    fireEvent.click(screen.getByRole("button", { name: "Authorize return" }));
    await screen.findByText(/Shipped quantity is unknown/);
    expect((screen.getByRole("checkbox") as HTMLInputElement).disabled).toBe(true);
    expect(mocks.execute).not.toHaveBeenCalled();
  });
  it("authorizes only selected approved claim lines after explicit review", async () => {
    render(tree());
    await screen.findByRole("button", { name: "Open return #51" });
    fireEvent.click(screen.getByRole("button", { name: "Authorize return" }));
    fireEvent.click(await screen.findByRole("checkbox"));
    fireEvent.change(screen.getByRole("textbox", { name: "Quantity to authorize" }), {
      target: { value: "2" },
    });
    fireEvent.change(screen.getByRole("textbox", { name: "Operator reason (10–500 characters)" }), {
      target: { value: "Authorize damaged claimed goods" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Review physical-return action" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm and record action" }));
    await waitFor(() => expect(mocks.execute).toHaveBeenCalledOnce());
    expect(mocks.execute.mock.calls[0][0]).toMatchObject({
      action: "authorize",
      target: 21,
      body: { claim_id: "31", lines: [{ claim_item_id: "41", quantity: 2 }] },
    });
    await screen.findByText("Return authorized. Goods can now be received into quarantine.");
  });
  it("inspector_cannot_inspect_own_receipt", async () => {
    mocks.receipts.mockResolvedValue(page([{ ...receipt, received_by: "12" }]));
    mocks.detail.mockResolvedValue({
      ...header,
      status: "receiving",
      version: 2,
      lines: [{ ...header.lines[0], received_quantity: 3 }],
    });
    render(tree());
    await openReturn();
    await screen.findByText(/The inspector must be a different person/);
    expect(screen.queryByRole("button", { name: "Inspect received goods" })).toBeNull();
  });
  it.each([false, true])(
    "independent inspector can review a mixed disposition without adjust permission (server denial %s)",
    async (denied) => {
      mocks.adjust = false;
      if (denied)
        mocks.execute.mockRejectedValueOnce(
          new RequestError("private", 409, "SELF_APPROVAL_FORBIDDEN"),
        );
      mocks.receipts.mockResolvedValue(page([receipt]));
      mocks.detail.mockResolvedValue({
        ...header,
        status: "receiving",
        version: 2,
        lines: [{ ...header.lines[0], received_quantity: 3 }],
      });
      render(tree());
      fireEvent.click(await screen.findByRole("button", { name: "Open return #51" }));
      fireEvent.click(await screen.findByRole("button", { name: "Inspect received goods" }));
      fireEvent.change(screen.getByRole("textbox", { name: "Quantity to make sellable" }), {
        target: { value: "2" },
      });
      fireEvent.change(screen.getByRole("textbox", { name: "Quantity to write off" }), {
        target: { value: "1" },
      });
      fireEvent.change(
        screen.getByRole("textbox", { name: "Operator reason (10–500 characters)" }),
        {
          target: { value: "Inspected actual damaged goods" },
        },
      );
      const review = screen.getByRole("button", { name: "Review physical-return action" });
      await waitFor(() => expect((review as HTMLButtonElement).disabled).toBe(false));
      fireEvent.click(review);
      fireEvent.click(screen.getByRole("button", { name: "Confirm and record action" }));
      await waitFor(() => expect(mocks.execute).toHaveBeenCalledOnce());
      expect(mocks.execute.mock.calls[0][0]).toMatchObject({
        action: "inspect",
        body: {
          restock_quantity: 2,
          write_off_quantity: 1,
          receipt_line_id: "81",
          expected_version: 2,
          expected_balance_version: 1,
        },
      });
      if (denied) {
        expect((await screen.findByRole("alert")).textContent).toMatch(
          /inspector must be a different person/,
        );
        expect(screen.queryByText("Inspection recorded.")).toBeNull();
      } else {
        await screen.findByText("Inspection recorded.");
        expect(screen.getByText("Made sellable 2 · written off 1.")).toBeTruthy();
      }
    },
  );
  it("defers short closure until the manager explicitly waives unreceived units", async () => {
    mocks.adjust = mocks.approve = false;
    mocks.detail.mockResolvedValue({
      ...header,
      status: "receiving",
      version: 3,
      lines: [{ ...header.lines[0], received_quantity: 3, disposed_quantity: 3 }],
    });
    render(tree());
    fireEvent.click(await screen.findByRole("button", { name: "Open return #51" }));
    fireEvent.click(await screen.findByRole("button", { name: "Close return" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Operator reason (10–500 characters)" }), {
      target: { value: "The remaining two units will not arrive" },
    });
    const review = screen.getByRole("button", { name: "Review physical-return action" });
    fireEvent.click(review);
    expect(screen.getByText(/Confirm the waiver for the unreceived units/)).toBeTruthy();
    expect(mocks.execute).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("checkbox", { name: /Explicitly waive 2/ }));
    fireEvent.click(review);
    fireEvent.click(screen.getByRole("button", { name: "Confirm and record action" }));
    await waitFor(() => expect(mocks.execute).toHaveBeenCalledOnce());
    expect(mocks.execute.mock.calls[0][0]).toMatchObject({
      action: "close",
      body: { waive_unreceived: true, expected_version: 3 },
    });
    await screen.findByText("Return closed.");
  });
  it("keeps a dirty return version frozen during background reads", async () => {
    render(tree());
    await openReturn();
    fireEvent.click(screen.getByRole("button", { name: "Cancel authorization" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Operator reason (10–500 characters)" }), {
      target: { value: "These goods will not be returned" },
    });
    mocks.detail.mockResolvedValue({ ...header, version: 8 });
    await client.invalidateQueries({ predicate: (query) => query.queryKey.includes("detail") });
    fireEvent.click(screen.getByRole("button", { name: "Review physical-return action" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm and record action" }));
    await waitFor(() => expect(mocks.execute).toHaveBeenCalledOnce());
    expect(mocks.execute.mock.calls[0][0].body.expected_version).toBe(1);
  });
  it("support mode and read-only authority expose no write actions", async () => {
    mocks.support = true;
    render(tree());
    await openReturn();
    for (const name of [
      "Authorize return",
      "Receive into quarantine",
      "Inspect received goods",
      "Close return",
      "Cancel authorization",
    ])
      expect(screen.queryByRole("button", { name })).toBeNull();
  });
  it("purges uncertain commands and private data across identity changes", async () => {
    mocks.execute.mockRejectedValue(new TypeError("Network connection interrupted"));
    const rendered = render(tree());
    await receiveReview();
    fireEvent.click(screen.getByRole("button", { name: "Confirm and record action" }));
    await screen.findByText(/The result is not confirmed/);
    mocks.principal = "B";
    mocks.user = 99;
    rendered.rerender(tree());
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Retry exact original request" })).toBeNull(),
    );
    expect(
      client
        .getQueryCache()
        .findAll()
        .filter((query) => JSON.stringify(query.queryKey).includes('\\"A\\"')),
    ).toHaveLength(0);
  });
  it("hides cached data after access denial", async () => {
    mocks.detail.mockRejectedValue(new RequestError("Denied", 403));
    render(tree());
    fireEvent.click(await screen.findByRole("button", { name: "Open return #51" }));
    await screen.findByRole("alert");
    expect(screen.queryByText(/Authorized 5/)).toBeNull();
  });
  it("labels retained return details as stale and disables stock writes until refreshed", async () => {
    render(tree());
    await openReturn();
    mocks.detail.mockRejectedValueOnce(
      new RequestError("Temporary failure", 503, null, null, "return-trace"),
    );
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    const notice = await screen.findByText(/Showing the last authorized result/);
    expect(notice.textContent).toContain("Reference: return-trace");
    expect(screen.getByText(/Authorized 5/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Receive into quarantine" })).toHaveProperty(
      "disabled",
      true,
    );
    expect(mocks.execute).not.toHaveBeenCalled();
  });
  it("requires explicit discard confirmation for an unsent dirty form", async () => {
    const dirty = vi.fn();
    render(tree(dirty));
    await openReturn();
    fireEvent.click(screen.getByRole("button", { name: "Cancel authorization" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Operator reason (10–500 characters)" }), {
      target: { value: "Draft reason" },
    });
    await waitFor(() => expect(dirty).toHaveBeenLastCalledWith(true));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    const dialog = await screen.findByRole("dialog", { name: "Discard return draft?" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Discard changes" }));
    await waitFor(() =>
      expect(
        screen.queryByRole("textbox", { name: "Operator reason (10–500 characters)" }),
      ).toBeNull(),
    );
    expect(mocks.execute).not.toHaveBeenCalled();
  });
});

it("propagates a return draft through the actual parent order dialog", async () => {
  const dirty = vi.fn();
  mocks.order.mockResolvedValue({
    order_number: "QA-21",
    status: "delivered",
    total: 500,
    currency: "LKR",
    created_at: "2026-10-30T00:00:00Z",
    items: [
      {
        id: 7,
        product_id: 101,
        name: "Synthetic returned tea",
        quantity: 5,
        fulfilled: 5,
        fulfillment_explicit: true,
        unit_price: 100,
        price_unit: "each",
        pieces_per_unit: 1,
      },
    ],
    history: [],
    adjustments: [],
  });
  render(
    <QueryClientProvider client={client}>
      <LanguageProvider>
        <AdminOrderDetailModal
          orderId={21}
          onDirtyChange={dirty}
          onClose={vi.fn()}
          onMutated={vi.fn()}
        />
      </LanguageProvider>
    </QueryClientProvider>,
  );
  await openReturn();
  expect(
    within(screen.getByRole("region", { name: "Physical returns" })).getByText(
      "Synthetic returned tea",
      { exact: true },
    ),
  ).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Cancel authorization" }));
  fireEvent.change(screen.getByRole("textbox", { name: "Operator reason (10–500 characters)" }), {
    target: { value: "A private unsent return cancellation" },
  });
  await waitFor(() => expect(dirty).toHaveBeenLastCalledWith(true));
  expect(mocks.execute).not.toHaveBeenCalled();
});

it("requires an explicit fresh preview after a definitive version refusal", async () => {
  mocks.execute.mockRejectedValueOnce(new RequestError("Stale", 409, "VERSION_CONFLICT"));
  render(tree());
  await receiveReview();
  fireEvent.click(screen.getByRole("button", { name: "Confirm and record action" }));
  await screen.findByText(/The return or bin balance changed/);
  expect(
    (screen.getByRole("button", { name: "Retry exact original request" }) as HTMLButtonElement)
      .disabled,
  ).toBe(true);
  expect(mocks.execute).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByRole("button", { name: "Return to current evidence" }));
  await waitFor(() => expect(screen.queryByText(/The return or bin balance changed/)).toBeNull());
  expect(mocks.execute).toHaveBeenCalledOnce();
});

it.each(["ta", "si"] as const)(
  "renders the physical-return notice and controls in %s",
  async (language) => {
    render(tree(vi.fn(), language));
    const title = language === "ta" ? "பொருட்களின் நேரடி திருப்பி வரவு" : "භෞතික භාණ්ඩ ආපසු ගැනීම්";
    await screen.findByRole("region", { name: title });
    expect(screen.queryByText(/Physical returns do not issue refunds/)).toBeNull();
    expect(screen.getByRole("heading", { name: title })).toBeTruthy();
  },
);
