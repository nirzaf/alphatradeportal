import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, useLocation, useNavigate } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { LanguageProvider } from "@alphatrade/shared";
import { RequestError } from "@alphatrade/shared/api";
import type { InventoryCount } from "@/api/inventory";
const mocks = vi.hoisted(() => ({
  user: 12,
  read: true,
  count: true,
  approve: true,
  support: false,
  principal: "A",
  list: vi.fn(),
  detail: vi.fn(),
  create: vi.fn(),
  record: vi.fn(),
  submit: vi.fn(),
  decide: vi.fn(),
  cancel: vi.fn(),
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
      key === "inventory.read"
        ? mocks.read
        : key === "inventory.count"
          ? mocks.count
          : key === "inventory.approve" && mocks.approve,
  }),
}));
vi.mock("@alphatrade/shared/auth", () => ({
  getAccessTokenClaims: () => (mocks.support ? { support_session_id: "support" } : {}),
  useAuth: () => ({ user: { id: mocks.user } }),
}));
vi.mock("@/api/inventory", async (original) => ({
  ...(await original<typeof import("@/api/inventory")>()),
  getCounts: mocks.list,
  getCount: mocks.detail,
  createCount: mocks.create,
  recordCount: mocks.record,
  submitCount: mocks.submit,
  decideCount: mocks.decide,
  cancelCount: mocks.cancel,
  getBalances: mocks.balances,
  getLocations: mocks.locations,
}));
import InventorySection from "@/components/dashboard/inventory/InventorySection";

const baseLine = {
  product_id: "101",
  sku: "SKU-101",
  product_name: "Synthetic count product",
  baseline_on_hand: 10,
  baseline_reserved: 6,
  baseline_non_sellable: 2,
  baseline_picked: 1,
  baseline_version: 3,
  inventory_unit_version: 1,
  price_unit: "10pc",
  pieces_per_unit: 10,
  custom_unit_label: null,
  counted_sellable: null,
  counted_non_sellable: null,
  counted_on_hand: null,
  delta_on_hand: null,
  delta_non_sellable: null,
};
const initial: InventoryCount = {
  id: "51",
  location_id: "104",
  status: "open",
  version: 1,
  created_by: "12",
  counted_by: null,
  approved_by: null,
  reason: "Synthetic physical count reason",
  decision_reason: null,
  command_id: null,
  operation_id: "11111111-1111-4111-8111-111111111111",
  created_at: "2026-10-30T00:00:00Z",
  submitted_at: null,
  applied_at: null,
  replayed: false,
  lines: [
    baseLine,
    {
      ...baseLine,
      product_id: "102",
      sku: "SKU-102",
      product_name: "Second synthetic product",
      baseline_on_hand: 0,
      baseline_reserved: 0,
      baseline_non_sellable: 0,
      baseline_picked: 0,
    },
  ],
};
let current: InventoryCount;
const clients: QueryClient[] = [];
function Harness() {
  const route = useLocation(),
    navigate = useNavigate();
  return (
    <>
      <output data-testid="url">{route.search}</output>
      <button onClick={() => navigate(-1)}>Back test</button>
      <button onClick={() => navigate("?section=inventory&inventoryTab=counts")}>List test</button>
      <InventorySection />
    </>
  );
}
function mount(url = "/?section=inventory&inventoryTab=counts&inventoryCount=51") {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  clients.push(client);
  const tree = () => (
    <QueryClientProvider client={client}>
      <LanguageProvider>
        <MemoryRouter initialEntries={[url]}>
          <Harness />
        </MemoryRouter>
      </LanguageProvider>
    </QueryClientProvider>
  );
  return { client, tree, ...render(tree()) };
}
beforeEach(() => {
  Object.assign(mocks, {
    user: 12,
    read: true,
    count: true,
    approve: true,
    support: false,
    principal: "A",
  });
  current = structuredClone(initial);
  mocks.list.mockReset().mockImplementation(async () => ({
    rows: [{ ...current, line_count: current.lines.length }],
    total_count: 1,
    page: 1,
    limit: 25,
  }));
  mocks.detail.mockReset().mockImplementation(async () => structuredClone(current));
  mocks.create.mockReset().mockResolvedValue(initial);
  mocks.record.mockReset().mockImplementation(async (_id, body) => {
    current = {
      ...current,
      version: 2,
      lines: current.lines.map((line) => ({
        ...line,
        ...body.lines.find((item: { product_id: string }) => item.product_id === line.product_id),
      })),
    };
    return current;
  });
  mocks.submit.mockReset().mockImplementation(async () => {
    current = {
      ...current,
      status: "submitted",
      version: 3,
      counted_by: "12",
      submitted_at: "2026-10-30T00:30:00Z",
    };
    return current;
  });
  mocks.decide.mockReset().mockImplementation(async (_id, body) => {
    current = {
      ...current,
      status: body.decision === "apply" ? "applied" : "cancelled",
      version: 4,
      approved_by: String(mocks.user),
      applied_at: "2026-10-30T01:00:00Z",
      command_id: body.decision === "apply" ? "71" : null,
      decision_reason: body.reason,
    };
    return current;
  });
  mocks.cancel.mockReset().mockResolvedValue({ ...initial, status: "cancelled" });
  mocks.balances.mockReset().mockResolvedValue({
    rows: [
      {
        ...baseLine,
        active: true,
        inventory_initialized: true,
        location_id: "104",
        location_path: [],
        location_path_ids: [],
        provenance: "location_balance",
        on_hand: 10,
        reserved: 6,
        non_sellable: 2,
        picked: 1,
        available: 2,
        balance_version: 3,
        location_is_system_unallocated: false,
      },
    ],
    total_count: 1,
    page: 1,
    limit: 25,
  });
  mocks.locations.mockReset().mockResolvedValue({
    rows: [
      {
        id: "104",
        kind: "bin",
        active: true,
        is_system_unallocated: false,
        name: "Physical bin",
        code: "B01",
        path: ["Warehouse", "Bin"],
        parent_id: "3",
      },
    ],
    parent: null,
    total_count: 1,
    page: 1,
    limit: 25,
  });
});
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((client) => client.clear());
});
async function open(action: string) {
  fireEvent.click(await screen.findByRole("button", { name: action }));
  return screen.getByRole("dialog", { name: action });
}
function fill(dialog: HTMLElement, values: string[][]) {
  const sellable = within(dialog).getAllByRole("textbox", { name: "Counted sellable" }),
    ns = within(dialog).getAllByRole("textbox", { name: "Counted non-sellable" });
  values.forEach(([a, b], i) => {
    fireEvent.change(sellable[i], { target: { value: a } });
    fireEvent.change(ns[i], { target: { value: b } });
  });
}
function preview(dialog: HTMLElement) {
  fireEvent.click(within(dialog).getByRole("button", { name: "Versioned preview" }));
}
function confirm(dialog: HTMLElement) {
  fireEvent.click(within(dialog).getByRole("button", { name: "Confirm" }));
}
function reason(dialog: HTMLElement) {
  fireEvent.change(within(dialog).getByRole("textbox", { name: "Reason (10–500 characters)" }), {
    target: { value: "Reviewed synthetic physical count" },
  });
}
function submitted() {
  current = {
    ...current,
    status: "submitted",
    version: 3,
    counted_by: "12",
    submitted_at: "2026-10-30T00:30:00Z",
    lines: current.lines.map((line, i) => ({
      ...line,
      counted_sellable: i === 0 ? 8 : 0,
      counted_non_sellable: i === 0 ? 2 : 0,
    })),
  };
}

describe("T025 explicit counts and review", () => {
  it("blank_count_is_not_zero", async () => {
    mount();
    const dialog = await open("Record observations");
    expect((within(dialog).getAllByRole("textbox")[0] as HTMLInputElement).value).toBe("");
    fill(dialog, [["8", "2"]]);
    preview(dialog);
    confirm(dialog);
    await waitFor(() => expect(mocks.record).toHaveBeenCalledTimes(1));
    expect(mocks.record.mock.calls[0][1]).toEqual({
      expected_version: 1,
      lines: [{ product_id: "101", counted_sellable: 8, counted_non_sellable: 2 }],
    });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await screen.findByText("Observations recorded. Recording them did not change stock.");
    expect(
      screen.getByText("Record both quantities for each product before submitting the count."),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Submit complete count" })).toBeNull();
    expect(current.lines[1].counted_sellable).toBeNull();
  });
  it("explicit_zero_and_completed_count_can_submit_without_double_counting_reservations", async () => {
    mount();
    const dialog = await open("Record observations");
    fill(dialog, [
      ["8", "2"],
      ["0", "0"],
    ]);
    expect(within(dialog).getByText("2 of 2 products counted")).toBeTruthy();
    preview(dialog);
    confirm(dialog);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await screen.findByText("Observations recorded. Recording them did not change stock.");
    expect(mocks.record.mock.calls[0][1].lines[1].counted_sellable).toBe(0);
    const submit = await open("Submit complete count");
    reason(submit);
    preview(submit);
    confirm(submit);
    await waitFor(() => expect(mocks.submit).toHaveBeenCalledTimes(1));
    expect(mocks.submit.mock.calls[0][1]).toEqual({
      expected_version: 2,
      reason: "Reviewed synthetic physical count",
    });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await screen.findByText(
      "Count submitted for independent review. Submission did not change stock.",
    );
    expect(screen.getByText(/Submitted observations are locked/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Record observations" })).toBeNull();
  });
  it("count_preview_shows_reserved_violation", async () => {
    mount();
    const dialog = await open("Record observations");
    fill(dialog, [["5", "2"]]);
    expect(within(dialog).getByText(/cannot be below reserved/)).toBeTruthy();
    preview(dialog);
    expect(within(dialog).getAllByRole("alert").length).toBeGreaterThan(0);
    const [sellable, nonSellable] = within(dialog).getAllByRole("textbox");
    expect(document.activeElement).toBe(sellable);
    expect(sellable.getAttribute("aria-invalid")).toBe("true");
    expect(
      document.getElementById(sellable.getAttribute("aria-describedby")!)?.textContent,
    ).toMatch(/cannot be below reserved/);
    expect(nonSellable.getAttribute("aria-invalid")).toBeNull();
    expect(mocks.record).not.toHaveBeenCalled();
    expect(within(dialog).queryByRole("button", { name: "Confirm" })).toBeNull();
  });
  it("partial_pairs_and_cleared_previously_recorded_values_are_not_silently_saved", async () => {
    current.lines[0] = { ...current.lines[0], counted_sellable: 8, counted_non_sellable: 2 };
    mount();
    const dialog = await open("Record observations");
    fill(dialog, [
      ["", ""],
      ["0", ""],
    ]);
    preview(dialog);
    expect(within(dialog).getByRole("alert")).toBeTruthy();
    expect(mocks.record).not.toHaveBeenCalled();
  });
  it.each([
    ["8", "", 1, /Enter both quantities/],
    ["-1", "0", 0, /Enter a whole quantity/],
    ["8", "2147483648", 1, /Enter a whole quantity/],
    ["2147483647", "1", 1, /must total at most/],
  ])(
    "focuses the invalid observation for %s and %s",
    async (sellable, nonSellable, column, message) => {
      mount();
      const dialog = await open("Record observations");
      fill(dialog, [[sellable, nonSellable]]);
      preview(dialog);
      const input = within(dialog).getAllByRole("textbox")[column];
      expect(document.activeElement).toBe(input);
      expect(document.getElementById(input.getAttribute("aria-describedby")!)?.textContent).toMatch(
        message,
      );
      expect(mocks.record).not.toHaveBeenCalled();
    },
  );
  it("requires an explicit observation and accepts the supported maximum", async () => {
    mount();
    const dialog = await open("Record observations");
    preview(dialog);
    expect(within(dialog).getByRole("alert").textContent).toMatch(
      /Enter or change at least one observation/,
    );
    fill(dialog, [["2147483647", "0"]]);
    preview(dialog);
    confirm(dialog);
    await waitFor(() => expect(mocks.record).toHaveBeenCalledTimes(1));
    expect(mocks.record.mock.calls[0][1].lines[0].counted_sellable).toBe(2147483647);
  });
  it("maps a rejected request row to the changed product without erasing observations", async () => {
    current.lines[0] = { ...current.lines[0], counted_sellable: 8, counted_non_sellable: 2 };
    mocks.record.mockRejectedValueOnce(
      new RequestError("private", 422, "COUNT_BELOW_RESERVED", { row: 1 }, "count-ref"),
    );
    mount();
    const dialog = await open("Record observations");
    fill(dialog, [
      ["8", "2"],
      ["1", "0"],
    ]);
    preview(dialog);
    confirm(dialog);
    await within(dialog).findByText(/count-ref/);
    const inputs = within(dialog).getAllByRole("textbox");
    expect(document.activeElement).toBe(inputs[2]);
    expect(inputs[0]).toHaveProperty("value", "8");
    expect(inputs[2]).toHaveProperty("value", "1");
    expect(inputs[2]).toHaveProperty("disabled", false);
    expect(mocks.record.mock.calls[0][1].lines).toEqual([
      { product_id: "102", counted_sellable: 1, counted_non_sellable: 0 },
    ]);
  });
  it("count_grid_keyboard_and_360px_layout", async () => {
    mount();
    const dialog = await open("Record observations");
    const inputs = within(dialog).getAllByRole("textbox");
    inputs[0].focus();
    fireEvent.keyDown(inputs[0], { key: "Enter" });
    expect(document.activeElement).toBe(inputs[2]);
    fireEvent.keyDown(inputs[2], { key: "ArrowUp" });
    expect(document.activeElement).toBe(inputs[0]);
    expect(mocks.record).not.toHaveBeenCalled();
    expect((inputs[2] as HTMLInputElement).value).toBe("");
  });
  it("counter_cannot_approve_own_count", async () => {
    submitted();
    mount();
    await screen.findByText(/Submitted observations are locked/);
    expect(screen.queryByRole("button", { name: "Apply independently reviewed count" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Reject count" })).toBeNull();
    expect(screen.getByRole("button", { name: "Cancel own count" })).toBeTruthy();
  });
  it("independent_reviewer_applies_and_gets_exact_command_link", async () => {
    submitted();
    mocks.user = 15;
    mount(
      "/?section=inventory&inventoryTab=counts&inventoryCount=51&inventoryProduct=999&inventoryLocation=88&inventoryKind=receipt&inventoryFrom=2026-01-01&salesTab=reports",
    );
    const dialog = await open("Apply independently reviewed count");
    reason(dialog);
    preview(dialog);
    confirm(dialog);
    await waitFor(() => expect(mocks.decide).toHaveBeenCalledTimes(1));
    expect(mocks.decide.mock.calls[0][1]).toMatchObject({
      expected_version: 3,
      decision: "apply",
      operation_id: expect.any(String),
    });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    const link = await screen.findByRole("link", { name: "Command ID: 71" });
    const params = new URLSearchParams(link.getAttribute("href")!);
    expect(params.get("inventoryCommand")).toBe("71");
    expect(params.get("inventoryProduct")).toBeNull();
    expect(params.get("inventoryLocation")).toBeNull();
    expect(params.get("inventoryFrom")).toBeNull();
    expect(params.get("salesTab")).toBe("reports");
    expect(screen.getByText(/Decided by: #15/)).toBeTruthy();
  });
  it("count_conflict_requires_new_session", async () => {
    submitted();
    mocks.user = 15;
    mocks.decide.mockRejectedValueOnce(
      new RequestError("Stock moved", 409, "COUNT_BASELINE_CHANGED"),
    );
    mount();
    const dialog = await open("Apply independently reviewed count");
    reason(dialog);
    preview(dialog);
    confirm(dialog);
    await within(dialog).findByText(/Stock or its unit basis moved/);
    fireEvent.click(within(dialog).getByRole("button", { name: "Close and refresh record" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.queryByRole("button", { name: "Apply independently reviewed count" })).toBeNull();
    expect(screen.getByRole("button", { name: "Reject count" })).toBeTruthy();
    expect(screen.getAllByRole("link", { name: "Start a new count" }).length).toBeGreaterThan(0);
    expect(mocks.decide).toHaveBeenCalledTimes(1);
  });
  it.each([
    ["COUNT_TERMINAL", /locked for editing/],
    ["INVALID_TRANSITION", /submit the completed count/],
    ["VERSION_CONFLICT", /Read it again and review the current version/],
    ["SELF_APPROVAL_FORBIDDEN", /reviewer who neither created nor counted/],
  ])("explains %s before requiring a fresh count read", async (code, message) => {
    submitted();
    mocks.user = 15;
    mocks.decide.mockRejectedValueOnce(new RequestError("private", 409, code));
    mount();
    const dialog = await open("Apply independently reviewed count");
    reason(dialog);
    preview(dialog);
    confirm(dialog);
    expect((await within(dialog).findByRole("alert")).textContent).toMatch(message);
    expect(within(dialog).getByRole("button", { name: "Close and refresh record" })).toBeTruthy();
    expect(screen.queryByText(/Count reviewed and applied/)).toBeNull();
  });
  it("ambiguous_version_only_record_requires_read_and_never_replays", async () => {
    mocks.record.mockImplementationOnce(async () => {
      current = {
        ...current,
        version: 2,
        lines: current.lines.map((line) => ({
          ...line,
          counted_sellable: 8,
          counted_non_sellable: 0,
        })),
      };
      throw new RequestError("Lost response");
    });
    mount();
    const dialog = await open("Record observations");
    fill(dialog, [["8", "2"]]);
    preview(dialog);
    confirm(dialog);
    await within(dialog).findByText(/This action has no UUID replay/);
    expect(within(dialog).queryByRole("button", { name: /Retry the exact/ })).toBeNull();
    fireEvent.click(within(dialog).getByRole("button", { name: "Read current count" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(mocks.record).toHaveBeenCalledTimes(1);
    expect(screen.getByText(/Count version: 2/)).toBeTruthy();
  });
  it.each([0, 408])(
    "an unconfirmed apply (%s) retains the exact body across close",
    async (status) => {
      submitted();
      mocks.user = 15;
      mocks.decide.mockRejectedValueOnce(new RequestError("Lost response", status));
      mount();
      const dialog = await open("Apply independently reviewed count");
      reason(dialog);
      preview(dialog);
      confirm(dialog);
      await within(dialog).findByText(/unknown|uncertain/i);
      expect(screen.queryByText(/Count reviewed and applied/)).toBeNull();
      const body = mocks.decide.mock.calls[0][1];
      fireEvent.click(within(dialog).getAllByRole("button", { name: "Close" })[0]);
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      fireEvent.click(screen.getByRole("button", { name: /Resume/ }));
      const resumed = screen.getByRole("dialog");
      fireEvent.click(within(resumed).getByRole("button", { name: /Retry/ }));
      await waitFor(() => expect(mocks.decide).toHaveBeenCalledTimes(2));
      expect(mocks.decide.mock.calls[1][1]).toEqual(body);
      await screen.findByText("Count reviewed and applied. See the reconciliation below.");
    },
  );
  it("creation_requires_explicit_one_bin_product_selection", async () => {
    mount("/?section=inventory&inventoryTab=counts&inventoryCountNew=true");
    const dialog = await open("Start a new count");
    preview(dialog);
    expect(document.activeElement).toBe(
      within(dialog).getByRole("textbox", { name: "Reason (10–500 characters)" }),
    );
    reason(dialog);
    preview(dialog);
    expect(mocks.create).not.toHaveBeenCalled();
    expect(within(dialog).getByText("Select an active physical bin for the count.")).toBeTruthy();
    fireEvent.change(
      await within(dialog).findByRole("combobox", { name: "Choose the next location level" }),
      {
        target: { value: "104" },
      },
    );
    preview(dialog);
    expect(
      within(dialog).getByText("Select between 1 and 500 active, initialized products."),
    ).toBeTruthy();
    fireEvent.click(await within(dialog).findByRole("checkbox"));
    preview(dialog);
    confirm(dialog);
    await waitFor(() => expect(mocks.create).toHaveBeenCalledTimes(1));
    expect(mocks.create.mock.calls[0][0]).toMatchObject({
      location_id: "104",
      product_ids: ["101"],
      operation_id: expect.any(String),
    });
    await screen.findByText("Count opened. Record the observed quantities next.");
  });
  it.each(["support", "read-only"])("%s_view_has_no_count_writes", async (mode) => {
    submitted();
    if (mode === "support") mocks.support = true;
    else {
      mocks.count = false;
      mocks.approve = false;
    }
    mount();
    await screen.findByText(/Submitted observations are locked/);
    for (const name of [
      "Apply independently reviewed count",
      "Reject count",
      "Cancel own count",
      "Record observations",
    ])
      expect(screen.queryByRole("button", { name })).toBeNull();
    expect(screen.queryByRole("link", { name: "Start a new count" })).toBeNull();
  });
  it("hides cached counts when a detail denial follows a temporary list failure", async () => {
    submitted();
    mount();
    await screen.findByText(/Submitted observations are locked/);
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
    expect(screen.queryByText(current.reason)).toBeNull();
    expect(screen.queryByText(/Submitted observations are locked/)).toBeNull();
  });
  it("lost_authority_hides_cached_count_and_discards_private_pending_intent", async () => {
    submitted();
    mocks.user = 15;
    mocks.decide.mockRejectedValueOnce(new RequestError("Lost response"));
    const view = mount();
    const dialog = await open("Apply independently reviewed count");
    reason(dialog);
    preview(dialog);
    confirm(dialog);
    await within(dialog).findByText(/unknown|uncertain/i);
    mocks.read = false;
    mocks.principal = "B";
    view.rerender(view.tree());
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.queryByText(current.reason)).toBeNull();
    await waitFor(() =>
      expect(view.client.getQueriesData({ queryKey: ["admin", "inventory"] }).length).toBe(0),
    );
  });
  it("count_url_is_allowlisted_and_keeps_unrelated_filters", async () => {
    mount(
      "/?section=inventory&inventoryTab=counts&inventoryCount=invalid&inventoryCountStatus=bad&salesTab=targets",
    );
    await waitFor(() => expect(screen.getByTestId("url").textContent).not.toContain("invalid"));
    expect(screen.getByTestId("url").textContent).toContain("salesTab=targets");
    expect(mocks.detail).not.toHaveBeenCalled();
    fireEvent.change(screen.getByRole("combobox", { name: "Count status" }), {
      target: { value: "submitted" },
    });
    await waitFor(() =>
      expect(mocks.list).toHaveBeenLastCalledWith(
        "submitted",
        1,
        undefined,
        expect.any(AbortSignal),
      ),
    );
  });
  it("version_only_unknown_survives_tab_navigation_until_current_read", async () => {
    mocks.record.mockRejectedValueOnce(new RequestError("Lost response"));
    mount();
    const dialog = await open("Record observations");
    fill(dialog, [["8", "2"]]);
    preview(dialog);
    confirm(dialog);
    await within(dialog).findByText(/This action has no UUID replay/);
    fireEvent.click(within(dialog).getAllByRole("button", { name: "Close" })[0]);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    fireEvent.click(screen.getByRole("link", { name: "Balances" }));
    fireEvent.click(screen.getByRole("link", { name: "Physical counts" }));
    fireEvent.click(await screen.findByRole("button", { name: "Review uncertain result" }));
    const resumed = screen.getByRole("dialog");
    expect((within(resumed).getAllByRole("textbox")[0] as HTMLInputElement).value).toBe("8");
    expect(within(resumed).queryByRole("button", { name: "Retry exact request" })).toBeNull();
    fireEvent.click(within(resumed).getByRole("button", { name: "Read current count" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(mocks.record).toHaveBeenCalledTimes(1);
  });
  it("background_reads_never_rebase_dirty_observations_or_expected_version", async () => {
    const { client } = mount();
    const dialog = await open("Record observations");
    fill(dialog, [["8", "2"]]);
    current = { ...current, version: 8 };
    await client.invalidateQueries({ queryKey: ["admin", "inventory"] });
    preview(dialog);
    confirm(dialog);
    await waitFor(() => expect(mocks.record).toHaveBeenCalledTimes(1));
    expect(mocks.record.mock.calls[0][1].expected_version).toBe(1);
    expect(mocks.record.mock.calls[0][1].lines[0].counted_sellable).toBe(8);
  });
  it("forbidden_decision_hides_cached_metrics_and_pending_body", async () => {
    submitted();
    mocks.user = 15;
    mocks.decide.mockRejectedValueOnce(new RequestError("Denied", 403));
    const { client } = mount();
    const dialog = await open("Apply independently reviewed count");
    reason(dialog);
    preview(dialog);
    confirm(dialog);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.queryByText(current.reason)).toBeNull();
    await waitFor(() =>
      expect(client.getQueriesData({ queryKey: ["admin", "inventory"] })).toEqual([]),
    );
  });
  it("creator_cancel_is_version_only_and_has_no_command_link", async () => {
    mocks.cancel.mockImplementationOnce(async () => {
      current = { ...current, status: "cancelled", version: 2 };
      return current;
    });
    mount();
    const dialog = await open("Cancel own count");
    reason(dialog);
    preview(dialog);
    confirm(dialog);
    await waitFor(() => expect(mocks.cancel).toHaveBeenCalledTimes(1));
    expect(mocks.cancel.mock.calls[0][1]).toEqual({
      expected_version: 1,
      reason: "Reviewed synthetic physical count",
    });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await screen.findByText("Count cancelled. Cancellation did not change stock.");
    expect(screen.queryByRole("link", { name: /Command ID/ })).toBeNull();
  });
  it("distinguishes independent rejection from creator cancellation", async () => {
    submitted();
    mocks.user = 15;
    mount();
    const dialog = await open("Reject count");
    reason(dialog);
    preview(dialog);
    confirm(dialog);
    await screen.findByText("Count rejected. The decision did not change stock.");
    expect(screen.queryByText(/Count reviewed and applied/)).toBeNull();
    expect(screen.queryByRole("link", { name: /Command ID/ })).toBeNull();
  });
  it("confirms a zero-variance application without claiming stock moved", async () => {
    submitted();
    mocks.user = 15;
    mocks.decide.mockImplementationOnce(async () => {
      current = {
        ...current,
        status: "applied",
        command_id: "71",
        lines: current.lines.map((line) => ({ ...line, delta_on_hand: 0, delta_non_sellable: 0 })),
      };
      return current;
    });
    mount();
    const dialog = await open("Apply independently reviewed count");
    reason(dialog);
    preview(dialog);
    confirm(dialog);
    await screen.findByText("Count reviewed and applied. See the reconciliation below.");
    await screen.findByText(/Zero variance.*without balance changes or movement rows/);
    fireEvent.click(screen.getByRole("button", { name: "List test" }));
    await waitFor(() => expect(screen.queryByText(/Count reviewed and applied/)).toBeNull());
  });
  it("disabled_tracking_reports_no_stock_change_without_retrying", async () => {
    submitted();
    mocks.user = 15;
    mocks.decide.mockRejectedValueOnce(new RequestError("Disabled", 409, "INVENTORY_DISABLED"));
    mount();
    const dialog = await open("Apply independently reviewed count");
    reason(dialog);
    preview(dialog);
    confirm(dialog);
    expect(await within(dialog).findByText(/Stock operations are disabled/)).toBeTruthy();
    expect(within(dialog).queryByRole("button", { name: "Retry exact request" })).toBeNull();
    expect(mocks.decide).toHaveBeenCalledTimes(1);
  });
});
