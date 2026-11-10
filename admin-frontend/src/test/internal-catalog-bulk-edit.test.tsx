import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { LanguageProvider } from "@alphatrade/shared";
import { RequestError } from "@alphatrade/shared/api";
import { useState } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ChangePlan, CommitReceipt, SelectedCatalogProduct } from "@/api/catalogImports";

const mocks = vi.hoisted(() => ({
  principal: "staff-A",
  version: 1,
  permissions: [
    "inventory.read",
    "catalog.read",
    "catalog.write",
    "catalog.prices.write",
    "inventory.adjust",
  ],
  preview: vi.fn(),
  read: vi.fn(),
  commit: vi.fn(),
  balances: vi.fn(),
}));
vi.mock("@alphatrade/shared", async (original) => ({
  ...(await original<typeof import("@alphatrade/shared")>()),
  useEffectiveAccess: () => ({
    state: "ready",
    principalKey: mocks.principal,
    data: { access_version: mocks.version, effective_permissions: mocks.permissions },
    can: (key: string) => mocks.permissions.includes(key),
  }),
}));
vi.mock("@alphatrade/shared/auth", () => ({ getAccessTokenClaims: () => ({}) }));
vi.mock("@/api/catalogImports", () => ({
  previewCatalogBulkEdit: mocks.preview,
  getCatalogChangePlan: mocks.read,
  commitCatalogChangePlan: mocks.commit,
}));
vi.mock("@/api/inventory", () => ({ getBalances: mocks.balances }));
vi.mock("@/components/dashboard/inventory/LocationPicker", () => ({
  default: ({ onSelect }: { onSelect: (value: unknown) => void }) => (
    <button
      type="button"
      onClick={() =>
        onSelect({ id: "9", path: ["Warehouse", "Bin"], is_system_unallocated: false })
      }
    >
      Choose test bin
    </button>
  ),
}));
import CatalogBulkEditDialog from "@/components/dashboard/catalog/CatalogBulkEditDialog";

const selected: SelectedCatalogProduct[] = [
  {
    product_id: "31",
    expected_updated_at: "2026-10-30T00:00:00Z",
    name: "Tea",
    sku: "ATC-1",
    active: true,
    inventoryInitialized: true,
  },
];
const plan: ChangePlan = {
  id: "7",
  kind: "bulk_edit",
  plan_hash: "a".repeat(64),
  source_hash: "b".repeat(64),
  schema_version: 1,
  options: { mode: "catalog", reason: "Reviewed price correction" },
  row_count: 1,
  error_count: 0,
  action_counts: { create: 0, update: 1, unchanged: 0, invalid: 0, inventory_proposal: 0 },
  status: "previewed",
  created_at: "2026-10-30T00:00:00Z",
  expires_at: "2026-10-31T00:00:00Z",
  page: 1,
  limit: 25,
  commit_result: null,
  rows: [
    {
      row_number: 1,
      action: "update",
      product_id: "31",
      resolved_sku: "ATC-1",
      expected_updated_at: "2026-10-30T00:00:00Z",
      expected_inventory_unit_version: 1,
      intended_json: { price: "80.00" },
      diff_json: { price: { before: "100.00", after: "80.00" } },
      errors_json: [],
    },
  ],
};
const operation = "00000000-0000-0000-0000-000000000001";
const receipt: CommitReceipt = {
  plan_id: "7",
  operation_id: operation,
  created: 0,
  updated: 1,
  unchanged: 0,
  page: 1,
  limit: 25,
  total: 1,
  items: [{ row_number: 1, product_id: "31", sku: "ATC-1", action: "update" }],
  outcome: "catalog_applied",
  replayed: false,
};
let clients: QueryClient[] = [];
function Harness({
  done,
  pending,
  denied,
}: {
  done: () => void;
  pending: (value: boolean) => void;
  denied?: () => void;
}) {
  const [open, setOpen] = useState(true);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Open bulk dialog
      </button>
      <CatalogBulkEditDialog
        open={open}
        selected={selected}
        onClose={() => setOpen(false)}
        onComplete={done}
        onPendingChange={pending}
        onDenied={denied}
      />
    </>
  );
}
function setup() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(client);
  const done = vi.fn(),
    pending = vi.fn(),
    denied = vi.fn();
  const view = render(
    <QueryClientProvider client={client}>
      <LanguageProvider fixedLanguage="en">
        <Harness done={done} pending={pending} denied={denied} />
      </LanguageProvider>
    </QueryClientProvider>,
  );
  return { ...view, client, done, pending, denied };
}
async function reviewPrice() {
  fireEvent.change(screen.getByLabelText("Reason (10–500 characters)"), {
    target: { value: "Reviewed price correction" },
  });
  fireEvent.click(screen.getByRole("checkbox", { name: "Price (Rs.)" }));
  fireEvent.change(screen.getByRole("textbox", { name: "Price (Rs.)" }), {
    target: { value: "80.00" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Review changes" }));
  await screen.findByText(/Plan hash:/);
}
function confirm() {
  fireEvent.click(screen.getByLabelText("I reviewed this plan and want to apply it."));
  fireEvent.click(screen.getByRole("button", { name: "Confirm and apply reviewed changes" }));
}
beforeEach(() => {
  vi.clearAllMocks();
  mocks.principal = "staff-A";
  mocks.version = 1;
  mocks.permissions = [
    "inventory.read",
    "catalog.read",
    "catalog.write",
    "catalog.prices.write",
    "inventory.adjust",
  ];
  mocks.preview.mockResolvedValue(plan);
  mocks.read.mockResolvedValue(plan);
  mocks.commit.mockResolvedValue(receipt);
  mocks.balances.mockResolvedValue({
    rows: [{ product_id: "31", location_id: "9", on_hand: 10, available: 8, balance_version: 2 }],
    page: 1,
    limit: 25,
    total_count: 1,
  });
  vi.spyOn(globalThis.crypto, "randomUUID").mockReturnValue(operation);
});
afterEach(() => {
  cleanup();
  clients.forEach((client) => client.clear());
  clients = [];
  vi.restoreAllMocks();
});

it("sends only checked fields and explicit selected versions", async () => {
  setup();
  await reviewPrice();
  expect(mocks.preview.mock.calls[0][0]).toEqual({
    mode: "catalog",
    reason: "Reviewed price correction",
    changes: { price: "80.00" },
    products: [{ product_id: "31", expected_updated_at: "2026-10-30T00:00:00Z" }],
  });
  expect(screen.getByText(/100.00.*80.00/)).toBeTruthy();
  expect(screen.getByRole("button", { name: "Confirm and apply reviewed changes" })).toHaveProperty(
    "disabled",
    true,
  );
});

it("limits threshold editing to alert managers and previews the selected value", async () => {
  mocks.permissions = ["catalog.read", "inventory.read", "inventory.alerts.manage"];
  setup();
  fireEvent.change(screen.getByLabelText("Reason (10–500 characters)"), {
    target: { value: "Reviewed low stock threshold" },
  });
  fireEvent.click(screen.getByRole("checkbox", { name: "Low stock threshold" }));
  fireEvent.change(screen.getByRole("textbox", { name: "Low stock threshold" }), {
    target: { value: "5" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Review changes" }));
  await screen.findByText(/Plan hash:/);
  expect(mocks.preview.mock.calls[0][0].changes).toEqual({ low_stock_threshold: 5 });
});

it("hides threshold editing without alert-management permission", () => {
  setup();
  expect(screen.queryByRole("checkbox", { name: "Low stock threshold" })).toBeNull();
});

it("offers null clearing only for nullable fields", async () => {
  setup();
  fireEvent.change(screen.getByLabelText("Reason (10–500 characters)"), {
    target: { value: "Reviewed price correction" },
  });
  fireEvent.click(screen.getByRole("checkbox", { name: "Product name" }));
  expect(screen.queryByRole("checkbox", { name: "Clear this value" })).toBeNull();
  fireEvent.change(screen.getByRole("textbox", { name: "Product name" }), {
    target: { value: "New name" },
  });
  fireEvent.click(screen.getByRole("checkbox", { name: "Previous price (Rs.)" }));
  fireEvent.click(screen.getByRole("checkbox", { name: "Clear this value" }));
  fireEvent.click(screen.getByRole("button", { name: "Review changes" }));
  await screen.findByText(/Plan hash:/);
  expect(mocks.preview.mock.calls[0][0].changes).toEqual({ name: "New name", old_price: null });
});

it("labels an inventory submission as awaiting approval rather than changed stock", async () => {
  const { done } = setup();
  mocks.preview.mockResolvedValueOnce({
    ...plan,
    kind: "inventory_proposals",
    options: { mode: "inventory_proposals", reason: "Reviewed stock correction" },
    action_counts: { create: 0, update: 0, unchanged: 0, invalid: 0, inventory_proposal: 1 },
    rows: [
      {
        ...plan.rows[0],
        action: "inventory_proposal",
        intended_json: { location_id: "9" },
        diff_json: {
          balance: {
            before: { on_hand: 10, reserved: 2, non_sellable: 0, available: 8 },
            after: { on_hand: 9, reserved: 2, non_sellable: 0, available: 7 },
          },
        },
      },
    ],
  });
  mocks.commit.mockResolvedValueOnce({
    ...receipt,
    updated: 0,
    outcome: "pending_approval",
    proposal_id: "22",
    items: [{ ...receipt.items[0], action: "inventory_proposal" }],
  });
  fireEvent.change(screen.getByLabelText("Change type"), {
    target: { value: "inventory_proposals" },
  });
  fireEvent.change(screen.getByLabelText("Reason (10–500 characters)"), {
    target: { value: "Reviewed stock correction" },
  });
  fireEvent.change(screen.getByLabelText("Selected product"), { target: { value: "31" } });
  fireEvent.click(screen.getByRole("button", { name: "Choose test bin" }));
  await screen.findByText(/On hand 10/);
  fireEvent.click(screen.getByRole("button", { name: "Add this product and location" }));
  fireEvent.change(screen.getByLabelText("On-hand signed change"), { target: { value: "-1" } });
  fireEvent.click(screen.getByRole("button", { name: "Review changes" }));
  await screen.findByText(/Plan hash:/);
  expect(mocks.preview.mock.calls[0][0]).toMatchObject({
    mode: "inventory_proposals",
    lines: [
      {
        product_id: "31",
        location_id: "9",
        expected_balance_version: 2,
        delta_on_hand: -1,
        delta_non_sellable: 0,
      },
    ],
  });
  expect(screen.getByText(/On-hand: 10.*On-hand: 9/)).toBeTruthy();
  fireEvent.click(
    screen.getByLabelText("I reviewed this correction and want to submit it for approval."),
  );
  fireEvent.click(screen.getByRole("button", { name: "Submit proposal for approval" }));
  const message = await screen.findByText(/submitted for separate approval/);
  expect(document.activeElement).toBe(message);
  expect(screen.getByText(/Stock has not been changed/)).toBeTruthy();
  expect(screen.queryByText("The reviewed catalog changes were applied.")).toBeNull();
  expect(done).toHaveBeenCalledTimes(1);
});

it("clears reviewed data when permission is lost", async () => {
  const { client, done, pending, rerender } = setup();
  await reviewPrice();
  mocks.permissions = ["inventory.read", "catalog.read"];
  rerender(
    <QueryClientProvider client={client}>
      <LanguageProvider fixedLanguage="en">
        <Harness done={done} pending={pending} />
      </LanguageProvider>
    </QueryClientProvider>,
  );
  await waitFor(() => expect(screen.queryByText(/Plan hash:/)).toBeNull());
  expect(client.getQueryCache().findAll({ queryKey: ["admin", "catalog-bulk-edit"] })).toHaveLength(
    0,
  );
});

it("requires a new preview after a conflict", async () => {
  setup();
  await reviewPrice();
  mocks.commit.mockRejectedValueOnce(new RequestError("stale", 409, "PLAN_STALE"));
  confirm();
  await screen.findByText(/The plan is stale or expired/);
  expect(screen.queryByRole("button", { name: "Confirm and apply reviewed changes" })).toBeNull();
  expect(screen.getByRole("button", { name: "Prepare a new preview" })).toBeTruthy();
});

it.each([
  ["PLAN_INVALID", "The reviewed plan contains invalid or disallowed changes"],
  ["INPUT_INVALID", "The reviewed plan contains invalid or disallowed changes"],
  ["OPERATION_CONFLICT", "This attempt was not applied because the operation ID"],
  ["PLAN_ALREADY_COMMITTED", "This plan was committed by a different operation"],
] as const)("explains %s without labeling it stale or expired", async (code, message) => {
  setup();
  await reviewPrice();
  mocks.commit.mockRejectedValueOnce(
    new RequestError("rejected", code === "INPUT_INVALID" ? 422 : 409, code),
  );
  confirm();
  await screen.findByText(new RegExp(message));
  expect(screen.queryByText(/The plan is stale or expired/)).toBeNull();
  expect(screen.getByRole("button", { name: "Prepare a new preview" })).toBeTruthy();
});

it("clears selection through the owner when the server denies the commit", async () => {
  const { denied } = setup();
  await reviewPrice();
  mocks.commit.mockRejectedValueOnce(new RequestError("denied", 403, "INSUFFICIENT_PERMISSION"));
  confirm();
  await waitFor(() => expect(denied).toHaveBeenCalledTimes(1));
  expect(screen.queryByText(/Plan hash:/)).toBeNull();
});

it("recovers the identical operation after close and status check", async () => {
  const { pending } = setup();
  await reviewPrice();
  mocks.commit.mockRejectedValueOnce(new RequestError("offline"));
  confirm();
  await screen.findByText(/The result is not confirmed/);
  const original = mocks.commit.mock.calls[0][1];
  fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Close" }));
  fireEvent.click(screen.getByRole("button", { name: "Open bulk dialog" }));
  expect(screen.getByRole("button", { name: "Retry the same operation" })).toHaveProperty(
    "disabled",
    true,
  );
  fireEvent.click(screen.getByRole("button", { name: "Check plan status" }));
  await screen.findByText(/still awaiting commit/);
  fireEvent.click(screen.getByRole("button", { name: "Retry the same operation" }));
  await screen.findByText("The reviewed catalog changes were applied.");
  expect(mocks.commit.mock.calls[1][1]).toEqual(original);
  expect(original).toEqual({ operation_id: operation, plan_hash: plan.plan_hash });
  expect(pending).toHaveBeenCalledWith(true);
});
