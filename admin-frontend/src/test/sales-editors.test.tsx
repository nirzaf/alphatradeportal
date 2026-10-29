import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { LanguageProvider } from "@alphatrade/shared";
const mocks = vi.hoisted(() => ({
  principal: "manager",
  getAttribution: vi.fn(),
  setAttribution: vi.fn(),
  getBuyerOwner: vi.fn(),
  setBuyerOwner: vi.fn(),
  getSalesOptions: vi.fn(),
  getTargets: vi.fn(),
  getTarget: vi.fn(),
  createTarget: vi.fn(),
  patchTarget: vi.fn(),
  getAdjustments: vi.fn(),
  createAdjustment: vi.fn(),
  reverseAdjustment: vi.fn(),
}));
vi.mock("@alphatrade/shared", async (original) => ({
  ...(await original<typeof import("@alphatrade/shared")>()),
  useEffectiveAccess: () => ({
    principalKey: mocks.principal,
    data: { permissions: ["all"] },
    state: "ready",
    can: () => true,
    canAll: () => true,
  }),
}));
vi.mock("@alphatrade/shared/auth", () => ({ getAccessTokenClaims: () => ({}) }));
vi.mock("@/api/sales", () => mocks);
import SalesAttributionPanel, {
  BuyerSalesOwner,
} from "@/components/dashboard/sales/SalesAttributionPanel";
import SalesAdjustmentsPanel from "@/components/dashboard/sales/SalesAdjustmentsPanel";
import SalesSection from "@/components/dashboard/sales/SalesSection";
import TargetsTab from "@/components/dashboard/sales/TargetsTab";
import { readSalesQuery } from "@/components/dashboard/sales/salesState";
import { RequestError } from "@alphatrade/shared/api";
const clients: QueryClient[] = [];
function mount(children: React.ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(client);
  return render(children, {
    wrapper: ({ children }) => (
      <QueryClientProvider client={client}>
        <LanguageProvider>{children}</LanguageProvider>
      </QueryClientProvider>
    ),
  });
}
afterEach(() => {
  cleanup();
  clients.forEach((c) => c.clear());
  clients.length = 0;
  vi.clearAllMocks();
});
beforeEach(() => {
  mocks.principal = "manager";
  mocks.getSalesOptions.mockResolvedValue({
    staff: [
      { id: 17, display_name: "Example Staff A", assignable: true, account_status: "active" },
    ],
    segments: [],
    page: 1,
    limit: 25,
    staff_total_count: 1,
    segment_total_count: 0,
  });
  mocks.getTargets.mockResolvedValue({
    rows: [],
    page: 1,
    limit: 25,
    total_count: 0,
    as_of_utc: "2026-10-29T12:00:00Z",
  });
  mocks.getAttribution.mockResolvedValue({
    sales_owner_id: 17,
    sales_attribution_version: 3,
    sales_attribution_source: "buyer_default",
    business_type_snapshot: "Hardware",
    business_type_key: "hardware",
    editable: true,
    attribution_quality: "captured",
  });
  mocks.getBuyerOwner.mockResolvedValue({ sales_owner_id: 17, sales_assignment_version: 2 });
  mocks.getAdjustments.mockResolvedValue({
    items: [],
    lines: [
      {
        order_item_id: 8,
        remaining_selling_units: 2,
        remaining_value: "200.00",
        pieces_per_unit: 12,
        value_complete: true,
        quantity_complete: true,
      },
    ],
    page: 1,
    limit: 25,
    total: 0,
  });
});
async function submitUnconfirmedTarget() {
  fireEvent.click(screen.getByRole("button", { name: "Create target" }));
  const dialog = await screen.findByRole("dialog", { name: "Create target" });
  await waitFor(() =>
    expect(within(dialog).getByLabelText("Credited salesperson")).not.toHaveProperty(
      "disabled",
      true,
    ),
  );
  fireEvent.change(within(dialog).getByLabelText("Credited salesperson"), {
    target: { value: "17" },
  });
  fireEvent.change(within(dialog).getByLabelText("Value goal (LKR)"), {
    target: { value: "250.00" },
  });
  fireEvent.change(within(dialog).getByLabelText("Reason (10–500 characters)"), {
    target: { value: "Agreed target pending outcome reconciliation" },
  });
  fireEvent.click(within(dialog).getByRole("button", { name: "Save changes" }));
  await screen.findByText(/outcome is unconfirmed/i);
  return dialog;
}
describe("versioned ownership editors", () => {
  it("shows frozen delivered attribution and no correction button", async () => {
    mocks.getAttribution.mockResolvedValue({
      sales_owner_id: 17,
      sales_attribution_version: 3,
      sales_attribution_source: "manual",
      business_type_snapshot: null,
      business_type_key: null,
      editable: false,
      attribution_quality: "captured",
    });
    mount(<SalesAttributionPanel orderId={9} />);
    await screen.findByText("Attribution is frozen for delivered, cancelled and rejected orders.");
    expect(screen.queryByRole("button", { name: "Set sales owner" })).toBeNull();
    expect(mocks.setAttribution).not.toHaveBeenCalled();
  });
  it("sends the read version/reason, keeps the conflict draft and reloads deliberately", async () => {
    mocks.setAttribution.mockRejectedValue(new RequestError("conflict", 409));
    mount(<SalesAttributionPanel orderId={9} />);
    fireEvent.click(await screen.findByRole("button", { name: "Set sales owner" }));
    const dialog = await screen.findByRole("dialog");
    await within(dialog).findByText(/Version: 3/);
    fireEvent.change(within(dialog).getByLabelText("Reason (10–500 characters)"), {
      target: { value: "Correct the agreed credit owner" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save changes" }));
    await screen.findByText("The record changed. Reload and review before submitting again.");
    expect(mocks.setAttribution.mock.calls[0][1]).toEqual({
      sales_owner_id: 17,
      expected_version: 3,
      reason: "Correct the agreed credit owner",
    });
    expect(within(dialog).getByLabelText("Reason (10–500 characters)")).toHaveProperty(
      "value",
      "Correct the agreed credit owner",
    );
  });
  it("clears the buyer default for future orders with its independent business version", async () => {
    mocks.setBuyerOwner.mockResolvedValue({ sales_owner_id: null, sales_assignment_version: 3 });
    mount(<BuyerSalesOwner buyerId={7} />);
    fireEvent.click(screen.getByRole("button", { name: "Set sales owner" }));
    const dialog = await screen.findByRole("dialog");
    await within(dialog).findByText(/Applies to new orders only/);
    await waitFor(() =>
      expect(within(dialog).getByLabelText("Credited salesperson")).not.toHaveProperty(
        "disabled",
        true,
      ),
    );
    fireEvent.change(within(dialog).getByLabelText("Credited salesperson"), {
      target: { value: "" },
    });
    fireEvent.change(within(dialog).getByLabelText("Reason (10–500 characters)"), {
      target: { value: "Clear future-order assignment" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(mocks.setBuyerOwner).toHaveBeenCalled());
    expect(mocks.setBuyerOwner.mock.calls[0][1]).toEqual({
      sales_owner_id: null,
      expected_version: 2,
      reason: "Clear future-order assignment",
    });
  });
});
describe("target creation and adjustment operation identity", () => {
  it("keeps a closed unresolved create dirty when another target editor opens and closes", async () => {
    const state = readSalesQuery(new URLSearchParams("salesTab=targets"));
    const target = {
      target_id: 91,
      user_id: 17,
      staff_name: "Existing target",
      account_status: "active",
      period_kind: "monthly",
      period_start: state.targetPeriod,
      period_end_exclusive: "2099-01-01",
      timezone: "Asia/Colombo",
      currency: "LKR",
      value_target: "300.00",
      quantity_target_pieces: null,
      value: null,
      quantity: null,
      version: 1,
      target_status: "active",
      progress_status: "in_progress",
      as_of_utc: "2026-10-29T12:00:00Z",
      amendments: [],
    };
    mocks.getTargets.mockResolvedValue({
      rows: [target],
      page: 1,
      limit: 25,
      total_count: 1,
      as_of_utc: target.as_of_utc,
    });
    mocks.getTarget.mockResolvedValue(target);
    mocks.createTarget.mockRejectedValue(new Error("response lost"));
    const dirty = vi.fn();
    mount(<TargetsTab state={state} update={vi.fn()} onDirtyChange={dirty} />);
    const createDialog = await submitUnconfirmedTarget();
    fireEvent.click(within(createDialog).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryAllByRole("dialog")).toHaveLength(0));
    expect(dirty.mock.calls.at(-1)).toEqual([true]);
    fireEvent.click(screen.getByRole("button", { name: "Amend target" }));
    const edit = await screen.findByRole("dialog", { name: "Amend target" });
    expect(dirty.mock.calls.at(-1)).toEqual([true]);
    fireEvent.click(within(edit).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryAllByRole("dialog")).toHaveLength(0));
    expect(dirty.mock.calls.at(-1)).toEqual([true]);
    expect(mocks.createTarget).toHaveBeenCalledTimes(1);
  });
  it("shows retry denial instead of hiding it behind the unknown-outcome warning", async () => {
    mocks.createTarget
      .mockRejectedValueOnce(new Error("response lost"))
      .mockRejectedValueOnce(new RequestError("denied", 403));
    mount(
      <TargetsTab
        state={readSalesQuery(new URLSearchParams("salesTab=targets"))}
        update={vi.fn()}
      />,
    );
    const dialog = await submitUnconfirmedTarget();
    const original = { ...mocks.createTarget.mock.calls[0][0] };
    fireEvent.click(within(dialog).getByRole("button", { name: "Retry original target request" }));
    await screen.findByText(
      "You do not have access to this section. Choose an available section from the menu.",
    );
    expect(within(dialog).getByLabelText("Value goal (LKR)").matches(":disabled")).toBe(true);
    expect(mocks.createTarget.mock.calls[1][0]).toEqual(original);
  });
  it("clears retained create context when the real sales principal-key boundary remounts", async () => {
    mocks.createTarget.mockRejectedValue(new Error("response lost"));
    const view = mount(
      <MemoryRouter initialEntries={["/?section=sales&salesTab=targets"]}>
        <SalesSection onOpenOrder={vi.fn()} />
      </MemoryRouter>,
    );
    await submitUnconfirmedTarget();
    mocks.principal = "different-manager";
    view.rerender(
      <MemoryRouter initialEntries={["/?section=sales&salesTab=targets"]}>
        <SalesSection onOpenOrder={vi.fn()} />
      </MemoryRouter>,
    );
    await waitFor(() => expect(screen.queryAllByRole("dialog")).toHaveLength(0));
    fireEvent.click(screen.getByRole("button", { name: "Create target" }));
    const fresh = await screen.findByRole("dialog", { name: "Create target" });
    expect(within(fresh).getByLabelText("Value goal (LKR)")).toHaveProperty("value", "");
    expect(within(fresh).getByLabelText("Value goal (LKR)").matches(":disabled")).toBe(false);
    expect(screen.queryByRole("button", { name: "Retry original target request" })).toBeNull();
    expect(mocks.createTarget).toHaveBeenCalledTimes(1);
  });

  it("restores focus to Create target after closing a dirty form through nested discard", async () => {
    mount(
      <TargetsTab
        state={readSalesQuery(new URLSearchParams("salesTab=targets"))}
        update={vi.fn()}
      />,
    );
    const trigger = screen.getByRole("button", { name: "Create target" });
    trigger.focus();
    fireEvent.click(trigger);
    const formDialog = await screen.findByRole("dialog", { name: "Create target" });
    fireEvent.change(within(formDialog).getByLabelText("Value goal (LKR)"), {
      target: { value: "250.00" },
    });
    fireEvent.change(within(formDialog).getByLabelText("Reason (10–500 characters)"), {
      target: { value: "Agreed current-period sales goal" },
    });
    const close = within(formDialog).getByRole("button", { name: "Close" });
    close.focus();
    fireEvent.click(close);
    const discardDialog = await screen.findByRole("dialog", { name: "Discard unsaved changes?" });
    const discard = within(discardDialog).getByRole("button", { name: "Discard changes" });
    discard.focus();
    fireEvent.click(discard);
    await waitFor(() => expect(screen.queryAllByRole("dialog")).toHaveLength(0));
    await waitFor(() => expect(document.activeElement).toBe(trigger));
  });

  it("retains the full unconfirmed create across close/reopen and explicitly replays before a fresh create", async () => {
    mocks.createTarget
      .mockResolvedValue({ target_id: 43 })
      .mockRejectedValueOnce(new Error("response lost after commit"))
      .mockResolvedValueOnce({ target_id: 42, replayed: true });
    mount(
      <TargetsTab
        state={readSalesQuery(new URLSearchParams("salesTab=targets"))}
        update={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Create target" }));
    let dialog = await screen.findByRole("dialog", { name: "Create target" });
    await waitFor(() =>
      expect(within(dialog).getByLabelText("Credited salesperson")).not.toHaveProperty(
        "disabled",
        true,
      ),
    );
    fireEvent.change(within(dialog).getByLabelText("Credited salesperson"), {
      target: { value: "17" },
    });
    fireEvent.change(within(dialog).getByLabelText("Targets"), { target: { value: "weekly" } });
    fireEvent.change(within(dialog).getByLabelText("Period start"), {
      target: { value: "2026-12-28" },
    });
    fireEvent.change(within(dialog).getByLabelText("Value goal (LKR)"), {
      target: { value: "250.00" },
    });
    fireEvent.change(within(dialog).getByLabelText("Base-piece goal"), { target: { value: "20" } });
    fireEvent.change(within(dialog).getByLabelText("Reason (10–500 characters)"), {
      target: { value: "Agreed weekly goal with the team" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save changes" }));
    await screen.findByText(/outcome is unconfirmed/i);
    const original = { ...mocks.createTarget.mock.calls[0][0] };
    fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));
    const discard = screen.queryByRole("dialog", { name: "Discard unsaved changes?" });
    if (discard) fireEvent.click(within(discard).getByRole("button", { name: "Discard changes" }));
    await waitFor(() => expect(screen.queryAllByRole("dialog")).toHaveLength(0));
    fireEvent.click(screen.getByRole("button", { name: "Create target" }));
    dialog = await screen.findByRole("dialog", { name: "Create target" });
    expect(within(dialog).getByLabelText("Credited salesperson")).toHaveProperty("value", "17");
    expect(within(dialog).getByLabelText("Targets")).toHaveProperty("value", "weekly");
    expect(within(dialog).getByLabelText("Period start")).toHaveProperty("value", "2026-12-28");
    expect(within(dialog).getByLabelText("Value goal (LKR)")).toHaveProperty("value", "250.00");
    expect(within(dialog).getByLabelText("Base-piece goal")).toHaveProperty("value", "20");
    expect(within(dialog).getByLabelText("Reason (10–500 characters)")).toHaveProperty(
      "value",
      "Agreed weekly goal with the team",
    );
    expect(within(dialog).getByLabelText("Value goal (LKR)").matches(":disabled")).toBe(true);
    expect(within(dialog).getByLabelText("Credited salesperson").matches(":disabled")).toBe(true);
    expect(mocks.createTarget).toHaveBeenCalledTimes(1);
    fireEvent.click(within(dialog).getByRole("button", { name: "Retry original target request" }));
    await waitFor(() => expect(mocks.createTarget).toHaveBeenCalledTimes(2));
    expect(mocks.createTarget.mock.calls[1][0]).toEqual(original);
    await waitFor(() => expect(screen.queryAllByRole("dialog")).toHaveLength(0));
    expect(mocks.createTarget).toHaveBeenCalledTimes(2);
    fireEvent.click(screen.getByRole("button", { name: "Create target" }));
    const fresh = await screen.findByRole("dialog", { name: "Create target" });
    expect(within(fresh).getByLabelText("Value goal (LKR)")).toHaveProperty("value", "");
    await waitFor(() =>
      expect(within(fresh).getByLabelText("Credited salesperson")).not.toHaveProperty(
        "disabled",
        true,
      ),
    );
    fireEvent.change(within(fresh).getByLabelText("Credited salesperson"), {
      target: { value: "17" },
    });
    fireEvent.change(within(fresh).getByLabelText("Value goal (LKR)"), {
      target: { value: "300.00" },
    });
    fireEvent.change(within(fresh).getByLabelText("Reason (10–500 characters)"), {
      target: { value: "Deliberately create another target after reconciliation" },
    });
    fireEvent.click(within(fresh).getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(mocks.createTarget).toHaveBeenCalledTimes(3));
    expect(mocks.createTarget.mock.calls[2][0].operation_id).not.toBe(original.operation_id);
  });
  it("shows exact caps, posts report-only reduction, and suppresses double submit", async () => {
    let finish!: (value: unknown) => void;
    mocks.createAdjustment.mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    mount(
      <SalesAdjustmentsPanel
        orderId={9}
        currency="LKR"
        items={[{ id: 8, name: "Pack snapshot" }]}
      />,
    );
    await screen.findByText("Pack snapshot");
    fireEvent.change(screen.getByLabelText("Order line"), { target: { value: "8" } });
    await screen.findByText(/Remaining reduction limits: 200.00 LKR/);
    fireEvent.change(screen.getByLabelText("Returned selling units"), { target: { value: "1" } });
    fireEvent.change(screen.getByLabelText("Confirmed value reduction (LKR)"), {
      target: { value: "100.00" },
    });
    fireEvent.change(
      screen.getByLabelText("Reason (10–500 characters)", { selector: "textarea" }),
      { target: { value: "Confirmed one pack returned intact" } },
    );
    const form = screen.getByRole("button", { name: "Save changes" }).closest("form")!;
    fireEvent.submit(form);
    fireEvent.submit(form);
    await waitFor(() => expect(mocks.createAdjustment).toHaveBeenCalledTimes(1));
    expect(mocks.createAdjustment.mock.calls[0][1]).toMatchObject({
      order_item_id: 8,
      kind: "return",
      selling_units_reduction: 1,
      value_reduction: "100.00",
      currency: "LKR",
    });
    expect(
      screen.getByText("Reporting performance only. No refund, restock or invoice change."),
    ).toBeTruthy();
    await act(async () => finish({ id: 1 }));
  });
});
