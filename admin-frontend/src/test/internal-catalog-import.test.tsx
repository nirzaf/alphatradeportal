import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { LanguageProvider } from "@alphatrade/shared";
import { RequestError } from "@alphatrade/shared/api";
import { useState } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ChangePlan, CommitReceipt } from "@/api/catalogImports";

const mocks = vi.hoisted(() => ({
  principal: "staff-A",
  version: 1,
  support: false,
  permissions: ["catalog.read", "catalog.write", "catalog.prices.write", "inventory.adjust"],
  preview: vi.fn(),
  read: vi.fn(),
  commit: vi.fn(),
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
vi.mock("@alphatrade/shared/auth", () => ({
  getAccessTokenClaims: () => (mocks.support ? { support_session_id: "support" } : {}),
}));
vi.mock("@/api/catalogImports", () => ({
  previewCatalogImport: mocks.preview,
  getCatalogChangePlan: mocks.read,
  commitCatalogChangePlan: mocks.commit,
}));
import CatalogImportDialog from "@/components/dashboard/catalog/CatalogImportDialog";

const plan: ChangePlan = {
  id: "7",
  kind: "import",
  plan_hash: "a".repeat(64),
  source_hash: "b".repeat(64),
  schema_version: 1,
  options: { mode: "upsert", delimiter: "comma", mapping: { SKU: "sku" }, blank_policy: {} },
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
      row_number: 2,
      action: "update",
      product_id: "31",
      resolved_sku: "ATC-1",
      expected_updated_at: "2026-10-30T00:00:00Z",
      expected_inventory_unit_version: 1,
      intended_json: { name: "New" },
      diff_json: { name: { before: "Old", after: "New" } },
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
  replayed: false,
  page: 1,
  limit: 25,
  total: 1,
  items: [{ row_number: 2, product_id: "31", sku: "ATC-1", action: "update" }],
};
let clients: QueryClient[] = [];
function Harness({ done }: { done: () => void }) {
  const [open, setOpen] = useState(true);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Open test dialog
      </button>
      <CatalogImportDialog open={open} onClose={() => setOpen(false)} onComplete={done} />
    </>
  );
}
function setup() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(client);
  const done = vi.fn();
  const view = render(
    <QueryClientProvider client={client}>
      <LanguageProvider fixedLanguage="en">
        <Harness done={done} />
      </LanguageProvider>
    </QueryClientProvider>,
  );
  return { ...view, client, done };
}
function chooseMapping() {
  fireEvent.change(screen.getByLabelText("CSV or Excel file"), {
    target: { files: [new File(["SKU\nATC-1"], "test.csv", { type: "text/csv" })] },
  });
  fireEvent.change(screen.getByLabelText("File column header 1"), { target: { value: "SKU" } });
  fireEvent.change(screen.getByLabelText("Product field 1"), { target: { value: "sku" } });
}
async function preview() {
  chooseMapping();
  fireEvent.click(screen.getByRole("button", { name: "Review preview" }));
  await screen.findByRole("heading", { name: "Review import" });
}
function confirmCommit() {
  fireEvent.click(screen.getByLabelText("I reviewed this plan and want to apply it."));
  fireEvent.click(screen.getByRole("button", { name: "Confirm and apply reviewed changes" }));
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.principal = "staff-A";
  mocks.version = 1;
  mocks.support = false;
  mocks.permissions = ["catalog.read", "catalog.write", "catalog.prices.write", "inventory.adjust"];
  mocks.preview.mockResolvedValue(plan);
  mocks.read.mockResolvedValue(plan);
  mocks.commit.mockResolvedValue(receipt);
  vi.spyOn(globalThis.crypto, "randomUUID").mockReturnValue(operation);
});
afterEach(() => {
  cleanup();
  clients.forEach((client) => client.clear());
  clients = [];
  vi.restoreAllMocks();
});

it("maps only explicitly chosen fields before asking for the server preview", async () => {
  setup();
  await preview();
  expect(mocks.preview).toHaveBeenCalledTimes(1);
  const [, options] = mocks.preview.mock.calls[0];
  expect(options.mapping).toEqual({ SKU: "sku" });
  expect(options.blank_policy).toEqual({ sku: "keep" });
  expect(screen.getByText("Create 0 · Update 1 · Unchanged 0 · Errors 0")).toBeTruthy();
  expect(screen.getByText(/Old.*New/)).toBeTruthy();
  expect(screen.getByRole("button", { name: "Confirm and apply reviewed changes" })).toHaveProperty(
    "disabled",
    true,
  );
});

it("does not offer commit for an invalid or stale plan", async () => {
  mocks.preview.mockResolvedValueOnce({
    ...plan,
    error_count: 1,
    action_counts: { ...plan.action_counts, invalid: 1 },
    rows: [
      {
        ...plan.rows[0],
        action: "invalid",
        errors_json: [{ field: "stock", code: "USE_INVENTORY_ADJUSTMENT" }],
      },
    ],
  });
  setup();
  await preview();
  expect(screen.queryByRole("button", { name: "Confirm and apply reviewed changes" })).toBeNull();
  expect(screen.getByText(/Use an inventory correction/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Prepare a new preview" }));
  fireEvent.click(screen.getByRole("button", { name: "Review preview" }));
  await screen.findByRole("heading", { name: "Review import" });
  mocks.commit.mockRejectedValueOnce(new RequestError("stale", 409, "PLAN_STALE"));
  confirmCommit();
  await screen.findByText(/The plan is stale or expired/);
  expect(screen.queryByRole("button", { name: "Confirm and apply reviewed changes" })).toBeNull();
});

it("recovers a lost response with the identical operation after closing and checking status", async () => {
  const { done } = setup();
  await preview();
  mocks.commit.mockRejectedValueOnce(new RequestError("offline"));
  confirmCommit();
  await screen.findByText(/The result is not confirmed/);
  const first = mocks.commit.mock.calls[0][1];
  fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Close" }));
  fireEvent.click(screen.getByRole("button", { name: "Open test dialog" }));
  expect(screen.getByText(/The result is not confirmed/)).toBeTruthy();
  expect(screen.getByRole("button", { name: "Retry the same operation" })).toHaveProperty(
    "disabled",
    true,
  );
  fireEvent.click(screen.getByRole("button", { name: "Check plan status" }));
  await screen.findByText(/still awaiting commit/);
  fireEvent.click(screen.getByRole("button", { name: "Retry the same operation" }));
  await screen.findByText("The reviewed changes were recorded.");
  expect(mocks.commit).toHaveBeenCalledTimes(2);
  expect(mocks.commit.mock.calls[1][1]).toEqual(first);
  expect(first).toEqual({ operation_id: operation, plan_hash: plan.plan_hash });
  expect(done).toHaveBeenCalledTimes(1);
});

it("clears the reviewed plan when the principal changes", async () => {
  const { rerender, client, done } = setup();
  await preview();
  mocks.principal = "staff-B";
  rerender(
    <QueryClientProvider client={client}>
      <LanguageProvider fixedLanguage="en">
        <Harness done={done} />
      </LanguageProvider>
    </QueryClientProvider>,
  );
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  fireEvent.click(screen.getByRole("button", { name: "Open test dialog" }));
  expect(screen.getByLabelText("CSV or Excel file")).toBeTruthy();
  expect(screen.queryByText(/ATC-1/)).toBeNull();
  expect(client.getQueryCache().findAll({ queryKey: ["admin", "catalog-import"] })).toHaveLength(0);
});

it("removes sensitive previews when a field permission is revoked", async () => {
  const { rerender, client, done } = setup();
  await preview();
  mocks.permissions = ["catalog.read", "catalog.write"];
  rerender(
    <QueryClientProvider client={client}>
      <LanguageProvider fixedLanguage="en">
        <Harness done={done} />
      </LanguageProvider>
    </QueryClientProvider>,
  );
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  fireEvent.click(screen.getByRole("button", { name: "Open test dialog" }));
  expect(screen.queryByText(/ATC-1/)).toBeNull();
});

it("retains an uncertain operation across component unmount and remount", async () => {
  const { unmount, client, done } = setup();
  await preview();
  mocks.commit.mockRejectedValueOnce(new RequestError("offline"));
  confirmCommit();
  await screen.findByText(/The result is not confirmed/);
  const original = mocks.commit.mock.calls[0][1];
  unmount();
  render(
    <QueryClientProvider client={client}>
      <LanguageProvider fixedLanguage="en">
        <Harness done={done} />
      </LanguageProvider>
    </QueryClientProvider>,
  );
  expect(screen.getByText(/The result is not confirmed/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Check plan status" }));
  await screen.findByText(/still awaiting commit/);
  fireEvent.click(screen.getByRole("button", { name: "Retry the same operation" }));
  await screen.findByText("The reviewed changes were recorded.");
  expect(mocks.commit.mock.calls[1][1]).toEqual(original);
});

it("uses the stored receipt when status confirms the uncertain commit", async () => {
  const { done } = setup();
  await preview();
  mocks.commit.mockRejectedValueOnce(new RequestError("offline"));
  confirmCommit();
  await screen.findByText(/The result is not confirmed/);
  mocks.read.mockResolvedValueOnce({ ...plan, status: "committed", commit_result: receipt });
  fireEvent.click(screen.getByRole("button", { name: "Check plan status" }));
  await screen.findByText("The reviewed changes were recorded.");
  expect(mocks.commit).toHaveBeenCalledTimes(1);
  expect(done).toHaveBeenCalledTimes(1);
});

it("does not send a second operation while a commit is pending", async () => {
  let finish: ((value: CommitReceipt) => void) | undefined;
  mocks.commit.mockImplementationOnce(
    () => new Promise<CommitReceipt>((resolve) => (finish = resolve)),
  );
  setup();
  await preview();
  confirmCommit();
  expect(screen.queryByRole("button", { name: "Confirm and apply reviewed changes" })).toBeNull();
  const button = screen.getByRole("button", { name: "Retry the same operation" });
  expect(button).toHaveProperty("disabled", true);
  fireEvent.click(button);
  expect(mocks.commit).toHaveBeenCalledTimes(1);
  finish?.(receipt);
  await screen.findByText("The reviewed changes were recorded.");
});

it("does not claim success when the stored receipt has a different operation ID", async () => {
  const { done } = setup();
  await preview();
  mocks.commit.mockRejectedValueOnce(new RequestError("offline"));
  confirmCommit();
  await screen.findByText(/The result is not confirmed/);
  mocks.read.mockResolvedValueOnce({
    ...plan,
    status: "committed",
    commit_result: { ...receipt, operation_id: "00000000-0000-0000-0000-000000000002" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Check plan status" }));
  await screen.findByText(/committed by a different operation/);
  expect(screen.queryByText("The reviewed changes were recorded.")).toBeNull();
  expect(done).not.toHaveBeenCalled();
  expect(mocks.commit).toHaveBeenCalledTimes(1);
});
