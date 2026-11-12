import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, useLocation, useNavigate } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { LanguageProvider } from "@alphatrade/shared";
import { RequestError } from "@alphatrade/shared/api";
import type { Adjustment, InventoryBalanceRow } from "@/api/inventory";

const mocks = vi.hoisted(() => ({
  read: true,
  adjust: true,
  approve: true,
  user: 12,
  principal: "A",
  support: false,
  list: vi.fn(),
  detail: vi.fn(),
  balances: vi.fn(),
  propose: vi.fn(),
  decide: vi.fn(),
  cancel: vi.fn(),
}));
vi.mock("@alphatrade/shared", async (original) => ({
  ...(await original<typeof import("@alphatrade/shared")>()),
  useEffectiveAccess: () => ({
    state: "ready",
    principalKey: mocks.principal,
    data: { access_version: 1 },
    can: (key: string) =>
      key === "inventory.read"
        ? mocks.read
        : key === "inventory.adjust"
          ? mocks.adjust
          : key === "inventory.approve" && mocks.approve,
  }),
}));
vi.mock("@alphatrade/shared/auth", () => ({
  getAccessTokenClaims: () => (mocks.support ? { support_session_id: "support" } : {}),
  useAuth: () => ({ user: { id: mocks.user } }),
}));
vi.mock("@/api/inventory", () => ({
  getAdjustments: mocks.list,
  getAdjustment: mocks.detail,
  getBalances: mocks.balances,
  proposeAdjustment: mocks.propose,
  decideAdjustment: mocks.decide,
  cancelAdjustment: mocks.cancel,
  getLocations: vi.fn(),
  getMovements: vi.fn(),
}));
import InventorySection from "@/components/dashboard/inventory/InventorySection";

const row: InventoryBalanceRow = {
  product_id: "101",
  sku: "SKU-QA",
  product_name: "Synthetic product",
  location_id: "104",
  location_path: ["Warehouse", "Zone", "Floor", "Bin"],
  location_path_ids: ["1", "2", "3", "104"],
  location_is_system_unallocated: false,
  inventory_initialized: true,
  provenance: "location_balance",
  on_hand: 10,
  reserved: 6,
  non_sellable: 2,
  picked: 1,
  available: 2,
  balance_version: 3,
  price_unit: "10pc",
  pieces_per_unit: 10,
  custom_unit_label: null,
  inventory_unit_version: 1,
};
const record: Adjustment = {
  id: "41",
  status: "submitted",
  version: 1,
  reason_code: "audit_correction",
  reason: "Documented synthetic correction",
  created_by: "9",
  created_at: "2026-10-30T00:00:00Z",
  operation_id: "11111111-1111-4111-8111-111111111111",
  replayed: false,
  decided_by: null,
  decided_at: null,
  decision_reason: null,
  command_id: null,
  decision_operation_id: null,
  lines: [
    {
      product_id: "101",
      location_id: "104",
      delta_on_hand: -1,
      delta_non_sellable: 0,
      expected_balance_version: 3,
      expected_unit_version: 1,
      baseline_on_hand: 10,
      baseline_reserved: 6,
      baseline_non_sellable: 2,
      baseline_picked: 1,
      preview_on_hand: 9,
      preview_non_sellable: 2,
      preview_available: 1,
      price_unit: "10pc",
      pieces_per_unit: 10,
      custom_unit_label: null,
    },
  ],
};
let current = { ...record };
const clients: QueryClient[] = [];
function Harness() {
  const route = useLocation();
  const navigate = useNavigate();
  return (
    <>
      <output data-testid="url">{route.search}</output>
      <button onClick={() => navigate(-1)}>Back test</button>
      <InventorySection />
    </>
  );
}
function mount(url = "/?section=inventory&inventoryTab=adjustments&inventoryAdjustment=41") {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  clients.push(client);
  const tree = (
    <QueryClientProvider client={client}>
      <LanguageProvider>
        <MemoryRouter initialEntries={[url]}>
          <Harness />
        </MemoryRouter>
      </LanguageProvider>
    </QueryClientProvider>
  );
  return { client, ...render(tree), tree };
}
beforeEach(() => {
  Object.assign(mocks, {
    read: true,
    adjust: true,
    approve: true,
    user: 12,
    principal: "A",
    support: false,
  });
  current = structuredClone(record);
  mocks.list.mockReset().mockImplementation(async () => ({
    rows: [{ ...current, line_count: 1 }],
    total_count: 1,
    page: 1,
    limit: 25,
  }));
  mocks.detail.mockReset().mockImplementation(async () => current);
  mocks.balances.mockReset().mockResolvedValue({ rows: [row], total_count: 1, page: 1, limit: 25 });
  mocks.propose.mockReset().mockResolvedValue(record);
  mocks.decide.mockReset().mockImplementation(async () => {
    current = {
      ...current,
      status: "applied",
      decided_by: "12",
      decided_at: "2026-10-30T01:00:00Z",
      command_id: "71",
      decision_reason: "Reviewed synthetic correction",
    };
    return current;
  });
  mocks.cancel.mockReset().mockResolvedValue({ ...record, status: "cancelled" });
});
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((client) => client.clear());
});
async function openApply() {
  fireEvent.click(await screen.findByRole("button", { name: "Apply reviewed correction" }));
  const dialog = screen.getByRole("dialog", { name: "Apply reviewed correction" });
  fireEvent.change(within(dialog).getByRole("textbox", { name: "Reason (10–500 characters)" }), {
    target: { value: "Reviewed synthetic correction" },
  });
  fireEvent.click(within(dialog).getByRole("button", { name: "Versioned preview" }));
  return dialog;
}
async function openProposal() {
  mount(
    "/?section=inventory&inventoryTab=adjustments&inventoryProposal=true&inventoryProduct=101&inventoryLocation=104",
  );
  fireEvent.click(await screen.findByRole("button", { name: "Propose correction" }));
  return within(screen.getByRole("dialog", { name: "Propose correction" }));
}
async function reviewProposal() {
  const dialog = await openProposal();
  fireEvent.change(dialog.getByRole("textbox", { name: "Reason (10–500 characters)" }), {
    target: { value: "Documented synthetic correction" },
  });
  fireEvent.change(dialog.getByRole("textbox", { name: "On-hand signed change" }), {
    target: { value: "-1" },
  });
  fireEvent.click(dialog.getByRole("button", { name: "Versioned preview" }));
  return dialog;
}
function describedError(input: HTMLElement) {
  expect(input.getAttribute("aria-invalid")).toBe("true");
  return document.getElementById(input.getAttribute("aria-describedby") ?? "")?.textContent;
}
describe("T021 adjustment review and recovery", () => {
  it("hides cached adjustments when a detail denial follows a temporary list failure", async () => {
    mount();
    await screen.findByRole("button", { name: "Apply reviewed correction" });
    mocks.list.mockRejectedValueOnce(new RequestError("List unavailable", 503));
    let rejectDetail!: (reason: unknown) => void;
    mocks.detail.mockImplementationOnce(
      () =>
        new Promise((_, reject) => {
          rejectDetail = reject;
        }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    await screen.findByText(/Showing the last authorized result/);
    rejectDetail(new RequestError("Detail denied", 403));
    await screen.findByText(/You do not have access to this section/);
    expect(screen.queryByText(record.reason)).toBeNull();
    expect(screen.queryByRole("button", { name: "Apply reviewed correction" })).toBeNull();
  });

  it("proposal_screen_never_claims_stock_already_changed", async () => {
    mount(
      "/?section=inventory&inventoryTab=adjustments&inventoryProposal=true&inventoryProduct=101&inventoryLocation=104",
    );
    fireEvent.click(await screen.findByRole("button", { name: "Propose correction" }));
    const dialog = screen.getByRole("dialog", { name: "Propose correction" });
    expect(within(dialog).getByText(/Submitting a proposal does not change stock/)).toBeTruthy();
    fireEvent.change(within(dialog).getByRole("textbox", { name: "On-hand signed change" }), {
      target: { value: "-1" },
    });
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Reason (10–500 characters)" }), {
      target: { value: "Documented synthetic correction" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Versioned preview" }));
    expect(within(dialog).getByText("Before 10 · signed change -1 · after 9")).toBeTruthy();
    expect(mocks.propose).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("button", { name: "Confirm" }));
    await waitFor(() => expect(mocks.propose).toHaveBeenCalledTimes(1));
    expect(mocks.propose.mock.calls[0][0].lines[0]).toEqual({
      product_id: "101",
      location_id: "104",
      delta_on_hand: -1,
      delta_non_sellable: 0,
      expected_balance_version: 3,
    });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(
      await screen.findByText(/Proposal submitted for independent review. Stock is unchanged/),
    ).toBeTruthy();
    expect(
      await screen.findByRole("heading", { name: "Proposal #41 · Submitted — awaiting review" }),
    ).toBeTruthy();
  });
  it("self_apply_control_absent", async () => {
    mocks.user = 9;
    mount();
    await screen.findByText("Proposed by: #9");
    expect(screen.queryByRole("button", { name: "Apply reviewed correction" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Reject proposal" })).toBeNull();
    expect(screen.getByRole("button", { name: "Cancel own proposal" })).toBeTruthy();
  });
  it("stale_balance_displays_refresh_not_auto_apply", async () => {
    mocks.decide.mockRejectedValue(new RequestError("stale", 409, "ADJUSTMENT_BASELINE_CHANGED"));
    mount();
    const dialog = await openApply();
    fireEvent.click(within(dialog).getByRole("button", { name: "Confirm" }));
    await within(dialog).findByText(/Review the current balance and prepare a new proposal/);
    expect(within(dialog).queryByRole("button", { name: "Confirm" })).toBeNull();
    fireEvent.click(within(dialog).getByRole("button", { name: "Close and refresh record" }));
    await waitFor(() => expect(mocks.detail.mock.calls.length).toBeGreaterThan(1));
    expect(mocks.decide).toHaveBeenCalledTimes(1);
    expect(
      screen
        .getByRole("link", { name: "Review current balance for a new proposal" })
        .getAttribute("href"),
    ).toContain("inventoryTab=balances");
  });
  it.each([0, 408])("an unconfirmed apply (%s) retains the exact request", async (status) => {
    mocks.decide
      .mockRejectedValueOnce(new RequestError("network", status, null, null, "trace-adjustment"))
      .mockImplementationOnce(async () => ({
        ...record,
        status: "applied",
        command_id: "71",
        decided_by: "12",
        decided_at: "2026-10-30T01:00:00Z",
      }));
    const { client } = mount();
    const dialog = await openApply();
    fireEvent.click(within(dialog).getByRole("button", { name: "Confirm" }));
    await within(dialog).findByRole("button", { name: "Retry exact request" });
    expect(within(dialog).getByRole("alert").textContent).toContain("trace-adjustment");
    expect(
      within(dialog).getByRole("textbox", { name: "Reason (10–500 characters)" }),
    ).toHaveProperty("disabled", true);
    fireEvent.click(within(dialog).getByRole("button", { name: "Retry exact request" }));
    await waitFor(() => expect(mocks.decide).toHaveBeenCalledTimes(2));
    expect(mocks.decide.mock.calls[1].slice(0, 2)).toEqual(mocks.decide.mock.calls[0].slice(0, 2));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.getByText("Applied to stock", { selector: '[role="status"]' })).toBeTruthy();
    expect(
      client
        .getQueriesData({ queryKey: ["admin", "inventory"] })
        .some(([, value]) => value && typeof value === "object" && "action" in value),
    ).toBe(false);
  });
  it("adjustment_access_revocation_clears_pending_sensitive_data", async () => {
    mocks.decide.mockRejectedValue(new RequestError("network", 0));
    const mounted = mount();
    const dialog = await openApply();
    fireEvent.click(within(dialog).getByRole("button", { name: "Confirm" }));
    await within(dialog).findByRole("button", { name: "Retry exact request" });
    mocks.approve = false;
    mounted.rerender(
      <QueryClientProvider client={mounted.client}>
        <LanguageProvider>
          <MemoryRouter
            initialEntries={["/?section=inventory&inventoryTab=adjustments&inventoryAdjustment=41"]}
          >
            <Harness />
          </MemoryRouter>
        </LanguageProvider>
      </QueryClientProvider>,
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(
      mounted.client
        .getQueriesData({ queryKey: ["admin", "inventory"] })
        .some(([, value]) => value && typeof value === "object" && "action" in value),
    ).toBe(false);
  });
  it("records independent decider and native exact ledger link", async () => {
    current = {
      ...record,
      status: "applied",
      version: 2,
      decided_by: "12",
      decided_at: "2026-10-30T01:00:00Z",
      decision_reason: "Verified synthetic reason",
      command_id: "71",
    };
    mount();
    await screen.findByText(/Decided by: #12/);
    const link = screen.getByRole("link", { name: "Command ID: 71" });
    expect(link.getAttribute("href")).toContain("inventoryCommand=71");
    expect(link.getAttribute("href")).toContain("inventoryTab=movements");
    expect(screen.queryByRole("button", { name: "Apply reviewed correction" })).toBeNull();
  });
  it("support and missing capability expose no actions", async () => {
    mocks.support = true;
    mount();
    await screen.findByText("Proposed by: #9");
    expect(screen.queryByRole("button", { name: "Apply reviewed correction" })).toBeNull();
    expect(
      screen.queryByRole("link", { name: "Choose a balance to propose a correction" }),
    ).toBeNull();
  });
  it("retains unknown exact intent across closing and inventory navigation", async () => {
    const other = { ...record, id: "42" };
    mocks.list.mockImplementation(async () => ({
      rows: [current, other].map((item) => ({ ...item, line_count: 1 })),
      total_count: 2,
      page: 1,
      limit: 25,
    }));
    mocks.detail.mockImplementation(async (id: string) => (id === other.id ? other : current));
    mocks.decide.mockRejectedValueOnce(new RequestError("network", 0));
    mount();
    const dialog = await openApply();
    fireEvent.click(within(dialog).getByRole("button", { name: "Confirm" }));
    await within(dialog).findByRole("button", { name: "Retry exact request" });
    fireEvent.click(within(dialog).getAllByRole("button", { name: "Close" })[1]);
    fireEvent.click(screen.getByRole("link", { name: "Balances" }));
    await screen.findByText("Synthetic product");
    fireEvent.click(screen.getByRole("link", { name: "Stock corrections" }));
    fireEvent.click(await screen.findByRole("button", { name: "Resume exact request" }));
    expect(mocks.decide).toHaveBeenCalledTimes(1);
    const resumed = screen.getByRole("dialog", { name: "Apply reviewed correction" });
    fireEvent.click(within(resumed).getByRole("button", { name: "Retry exact request" }));
    await waitFor(() => expect(mocks.decide).toHaveBeenCalledTimes(2));
    expect(mocks.decide.mock.calls[1].slice(0, 2)).toEqual(mocks.decide.mock.calls[0].slice(0, 2));
    const result = await screen.findByRole("heading", { name: "Proposal #41 · Applied to stock" });
    await waitFor(() => expect(document.activeElement).toBe(result));
    expect(screen.getByText("Applied to stock", { selector: '[role="status"]' })).toBeTruthy();
    fireEvent.click(
      screen.getByRole("link", { name: "Proposal #42 · Submitted — awaiting review" }),
    );
    await screen.findByRole("heading", { name: "Proposal #42 · Submitted — awaiting review" });
    expect(screen.queryByText("Applied to stock", { selector: '[role="status"]' })).toBeNull();
  });
  it("server denial removes private review and pending intent", async () => {
    mocks.decide.mockRejectedValue(new RequestError("denied", 403, "INSUFFICIENT_PERMISSION"));
    const { client } = mount();
    const dialog = await openApply();
    fireEvent.click(within(dialog).getByRole("button", { name: "Confirm" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.queryByText("Documented synthetic correction")).toBeNull();
    expect(client.getQueriesData({ queryKey: ["admin", "inventory"] })).toEqual([]);
  });
  it("status and pagination remain native URL state with history", async () => {
    mount(
      "/?section=inventory&inventoryTab=adjustments&inventoryAdjustmentStatus=rejected&unrelated=kept",
    );
    await waitFor(() =>
      expect(mocks.list).toHaveBeenCalledWith("rejected", 1, expect.any(AbortSignal)),
    );
    fireEvent.change(screen.getByRole("combobox", { name: "Proposal status" }), {
      target: { value: "all" },
    });
    await waitFor(() => expect(mocks.list).toHaveBeenCalledWith("all", 1, expect.any(AbortSignal)));
    expect(screen.getByTestId("url").textContent).toContain("unrelated=kept");
    fireEvent.click(screen.getByRole("button", { name: "Back test" }));
    await waitFor(() =>
      expect(
        (screen.getByRole("combobox", { name: "Proposal status" }) as HTMLSelectElement).value,
      ).toBe("rejected"),
    );
  });
  it("refuses a signed proposal that consumes reserved or non-sellable stock", async () => {
    const dialog = await openProposal();
    const hand = dialog.getByRole("textbox", { name: "On-hand signed change" });
    fireEvent.change(hand, {
      target: { value: "-3" },
    });
    fireEvent.change(dialog.getByRole("textbox", { name: "Reason (10–500 characters)" }), {
      target: { value: "Synthetic unsafe correction" },
    });
    fireEvent.click(dialog.getByRole("button", { name: "Versioned preview" }));
    expect(document.activeElement).toBe(hand);
    expect(describedError(hand)).toMatch(/cover reserved stock/);
    expect(dialog.queryByRole("button", { name: "Confirm" })).toBeNull();
    expect(mocks.propose).not.toHaveBeenCalled();
  });
  it("focuses the invalid reason and then the signed change without losing either field", async () => {
    const dialog = await openProposal();
    const reason = dialog.getByRole("textbox", { name: "Reason (10–500 characters)" });
    const hand = dialog.getByRole("textbox", { name: "On-hand signed change" });
    const preview = dialog.getByRole("button", { name: "Versioned preview" });
    fireEvent.change(hand, { target: { value: "-0.5" } });
    fireEvent.change(reason, { target: { value: "short" } });
    fireEvent.click(preview);
    expect(document.activeElement).toBe(reason);
    expect(describedError(reason)).toMatch(/Enter a reason of 10–500 characters/);
    fireEvent.change(reason, { target: { value: "Documented synthetic correction" } });
    fireEvent.click(preview);
    expect(document.activeElement).toBe(hand);
    expect(describedError(hand)).toMatch(/Enter a whole signed change/);
    expect(hand).toHaveProperty("value", "-0.5");
    expect(reason).toHaveProperty("value", "Documented synthetic correction");
    expect(mocks.propose).not.toHaveBeenCalled();
  });
  it.each([
    ["audit_correction", "0", "0", "On-hand signed change", /other than zero/],
    ["restock", "1", "-1", "On-hand signed change", /Restock/],
    ["write_off", "-1", "0", "Non-sellable signed change", /Write-off/],
    ["audit_correction", "-11", "0", "On-hand signed change", /new quantities stay in range/],
    ["audit_correction", "0", "-3", "Non-sellable signed change", /new quantities stay in range/],
  ])("identifies invalid signed quantities for %s", async (code, hand, ns, field, message) => {
    const dialog = await openProposal();
    fireEvent.change(dialog.getByRole("combobox", { name: "Correction type" }), {
      target: { value: code },
    });
    fireEvent.change(dialog.getByRole("textbox", { name: "Reason (10–500 characters)" }), {
      target: { value: "Documented synthetic correction" },
    });
    fireEvent.change(dialog.getByRole("textbox", { name: "On-hand signed change" }), {
      target: { value: hand },
    });
    fireEvent.change(dialog.getByRole("textbox", { name: "Non-sellable signed change" }), {
      target: { value: ns },
    });
    fireEvent.click(dialog.getByRole("button", { name: "Versioned preview" }));
    const input = dialog.getByRole("textbox", { name: field });
    expect(document.activeElement).toBe(input);
    expect(describedError(input)).toMatch(message);
    expect(mocks.propose).not.toHaveBeenCalled();
  });
  it.each([
    ["reason", "INVALID_CHARACTERS", "Reason (10–500 characters)", /unsupported character/],
    ["reason_code", undefined, "Correction type", /Choose a correction reason/],
    ["delta_non_sellable", undefined, "Non-sellable signed change", /Enter a whole signed change/],
  ])("maps server field %s to its editable control", async (field, code, label, message) => {
    mocks.propose.mockRejectedValueOnce(
      new RequestError("private API input", 422, "INPUT_INVALID", { errors: [{ field, code }] }),
    );
    const dialog = await reviewProposal();
    const reason = dialog.getByRole("textbox", { name: "Reason (10–500 characters)" });
    fireEvent.click(dialog.getByRole("button", { name: "Confirm" }));
    const input = dialog.getByLabelText(label, { exact: false });
    await waitFor(() => expect(describedError(input)).toMatch(message));
    expect(document.activeElement).toBe(input);
    expect(input).toHaveProperty("disabled", false);
    expect(reason).toHaveProperty("value", "Documented synthetic correction");
    expect(dialog.queryByText("private API input")).toBeNull();
  });
  it.each([
    ["location_id", /Line 1.*bin is no longer available/],
    ["product_id", /Line 1.*Choose an available product balance/],
    ["expected_balance_version", /Line 1.*version changed/],
  ])("identifies the proposal line for %s", async (field, message) => {
    mocks.propose.mockRejectedValueOnce(
      new RequestError("private", 422, "INPUT_INVALID", { errors: [{ field, row: 1 }] }),
    );
    const dialog = await reviewProposal();
    fireEvent.click(dialog.getByRole("button", { name: "Confirm" }));
    expect((await dialog.findByRole("alert")).textContent).toMatch(message);
    expect(dialog.getByRole("button", { name: "Close and refresh record" })).toBeTruthy();
  });
  it.each([
    ["INVENTORY_DISABLED", /Stock operations are disabled/, true],
    ["INVENTORY_NOT_INITIALIZED", /Initialize the product’s inventory/, true],
    ["LOCATION_INVALID", /bin is no longer available/, true],
    ["PRODUCT_INACTIVE", /Choose an available product balance/, true],
    ["OPERATION_CONFLICT", /conflicts with current stock/, true],
    ["INVENTORY_CONSERVATION_VIOLATION", /Line 1.*cover reserved stock/, false],
    ["INPUT_INVALID", /Line 1.*Enter signed changes/, false],
  ])("gives a safe next step for %s", async (code, message, refresh) => {
    const status = code === "INPUT_INVALID" || code === "LOCATION_INVALID" ? 422 : 409;
    mocks.propose.mockRejectedValueOnce(new RequestError("private", status, code, { row: 1 }));
    const dialog = await reviewProposal();
    fireEvent.click(dialog.getByRole("button", { name: "Confirm" }));
    expect((await dialog.findByRole("alert")).textContent).toMatch(message);
    expect(
      dialog.getByRole("button", {
        name: refresh ? "Close and refresh record" : "Versioned preview",
      }),
    ).toBeTruthy();
    expect(mocks.propose).toHaveBeenCalledTimes(1);
  });
  it.each([
    ["SELF_APPROVAL_FORBIDDEN", /Another authorized reviewer/],
    ["ADJUSTMENT_TERMINAL", /already been decided/],
    ["VERSION_CONFLICT", /version changed/],
    ["ADJUSTMENT_BASELINE_CHANGED", /Line 1.*prepare a new proposal/],
  ])("explains %s and requires a fresh read", async (code, message) => {
    mocks.decide.mockRejectedValueOnce(new RequestError("private", 409, code, { row: 1 }));
    mount();
    const dialog = within(await openApply());
    fireEvent.click(dialog.getByRole("button", { name: "Confirm" }));
    expect((await dialog.findByRole("alert")).textContent).toMatch(message);
    expect(dialog.getByRole("button", { name: "Close and refresh record" })).toHaveProperty(
      "disabled",
      false,
    );
    expect(dialog.queryByRole("button", { name: "Retry exact request" })).toBeNull();
  });
  it.each([
    ["Reject proposal", "rejected", "Rejected"],
    ["Cancel own proposal", "cancelled", "Cancelled"],
  ] as const)("reports the actual decision from %s", async (action, status, notice) => {
    if (status === "cancelled") mocks.user = 9;
    const command = status === "cancelled" ? mocks.cancel : mocks.decide;
    command.mockImplementationOnce(async () => {
      current = { ...current, status, version: 2 };
      return current;
    });
    mount();
    fireEvent.click(await screen.findByRole("button", { name: action }));
    const dialog = within(screen.getByRole("dialog", { name: action }));
    fireEvent.change(dialog.getByRole("textbox", { name: "Reason (10–500 characters)" }), {
      target: { value: "Documented synthetic decision" },
    });
    fireEvent.click(dialog.getByRole("button", { name: "Versioned preview" }));
    fireEvent.click(dialog.getByRole("button", { name: "Confirm" }));
    await screen.findByText(notice, { selector: '[role="status"]' });
    expect(command).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("Applied to stock", { selector: '[role="status"]' })).toBeNull();
  });
  it("keeps a rejected replay tied to the current record refresh", async () => {
    mocks.decide
      .mockRejectedValueOnce(new RequestError("timeout", 408))
      .mockRejectedValueOnce(
        new RequestError("bad reason", 422, "INPUT_INVALID", { errors: [{ field: "reason" }] }),
      );
    mount();
    const dialog = within(await openApply());
    fireEvent.click(dialog.getByRole("button", { name: "Confirm" }));
    await dialog.findByRole("button", { name: "Retry exact request" });
    fireEvent.click(dialog.getAllByRole("button", { name: "Close" })[1]);
    fireEvent.click(await screen.findByRole("button", { name: "Resume exact request" }));
    const resumed = within(screen.getByRole("dialog", { name: "Apply reviewed correction" }));
    fireEvent.click(resumed.getByRole("button", { name: "Retry exact request" }));
    expect((await resumed.findByRole("alert")).textContent).toMatch(/Enter a reason of 10–500/);
    expect(resumed.queryByRole("button", { name: "Confirm" })).toBeNull();
    fireEvent.click(resumed.getByRole("button", { name: "Close and refresh record" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(mocks.decide.mock.calls[1].slice(0, 2)).toEqual(mocks.decide.mock.calls[0].slice(0, 2));
  });
});
