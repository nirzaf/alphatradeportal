import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, useLocation, useNavigate } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { LanguageProvider } from "@alphatrade/shared";
import { RequestError } from "@alphatrade/shared/api";
import { readAdminQuery } from "@/components/dashboard/adminDashboardQuery";

const mocks = vi.hoisted(() => ({
  principal: "stock-A",
  read: true,
  adjust: true,
  orders: false,
  support: false,
  lowStockManage: false,
  lowStockSettings: vi.fn(),
  updateLowStockSettings: vi.fn(),
  version: 1,
  balances: vi.fn(),
  movements: vi.fn(),
  locations: vi.fn(),
  receive: vi.fn(),
  transfer: vi.fn(),
}));
vi.mock("@alphatrade/shared", async (original) => ({
  ...(await original<typeof import("@alphatrade/shared")>()),
  useEffectiveAccess: () => ({
    principalKey: mocks.principal,
    state: "ready",
    data: { access_version: 1 },
    can: (key: string) =>
      key === "inventory.read"
        ? mocks.read
        : key === "inventory.adjust"
          ? mocks.adjust
          : key === "inventory.alerts.manage"
            ? mocks.lowStockManage
            : key === "orders.read" && mocks.orders,
  }),
}));
vi.mock("@alphatrade/shared/auth", () => ({
  getAccessTokenClaims: () => (mocks.support ? { support_session_id: "synthetic-support" } : {}),
}));
vi.mock("@/api/inventory", () => ({
  getBalances: mocks.balances,
  getMovements: mocks.movements,
  getLocations: mocks.locations,
  receiveStock: mocks.receive,
  transferStock: mocks.transfer,
  createLocation: vi.fn(),
  patchLocation: vi.fn(),
}));
vi.mock("@/api/lowStockAlerts", () => ({
  getLowStockAlertSettings: mocks.lowStockSettings,
  updateLowStockAlertSettings: mocks.updateLowStockSettings,
}));
import InventorySection from "@/components/dashboard/inventory/InventorySection";
import type { InventoryBalanceRow, InventoryLocation, MovementRow } from "@/api/inventory";

const balance: InventoryBalanceRow = {
  product_id: "101",
  sku: "QA-10",
  product_name: "Ten-piece product",
  price_unit: "10pc",
  pieces_per_unit: 10,
  custom_unit_label: null,
  inventory_unit_version: 1,
  inventory_initialized: true,
  provenance: "location_balance",
  location_id: "104",
  location_path: ["Warehouse A", "Zone A", "Floor A", "Bin A"],
  location_path_ids: ["101", "102", "103", "104"],
  location_is_system_unallocated: false,
  on_hand: 30,
  reserved: 6,
  non_sellable: 4,
  picked: 2,
  available: 20,
  balance_version: 1,
};
const nodes: InventoryLocation[] = ["warehouse", "zone", "floor", "bin"].map((kind, i) => ({
  id: String(201 + i),
  parent_id: i ? String(200 + i) : null,
  kind: kind as InventoryLocation["kind"],
  code: `DEST_${i}`,
  name: ["Warehouse B", "Zone B", "Floor B", "Bin B"][i],
  localized: {},
  active: true,
  version: 1,
  is_system_unallocated: false,
  path: ["Warehouse B", "Zone B", "Floor B", "Bin B"].slice(0, i + 1),
  path_ids: ["201", "202", "203", "204"].slice(0, i + 1),
  created_at: "2026-10-30T00:00:00Z",
  updated_at: "2026-10-30T00:00:00Z",
}));
const movement: MovementRow = {
  ...balance,
  location_id: "104",
  id: "88",
  command_id: "9",
  kind: "reserve",
  source_type: "order_effect",
  source_id: "900",
  source_version: 1,
  reason_code: null,
  reason: null,
  reference: null,
  actor: { id: "12", name: "Synthetic operator", provenance: "current_profile" },
  operator: null,
  order_id: "900",
  order_number: "QA-ORDER-900",
  order_item_id_snapshot: "5",
  delta_on_hand: 0,
  delta_reserved: 6,
  delta_non_sellable: 0,
  delta_picked: 0,
  after_on_hand: 30,
  after_reserved: 6,
  after_non_sellable: 4,
  after_picked: 2,
  created_at: "2026-10-30T00:30:00Z",
};
const page = <T,>(rows: T[], total = rows.length) => ({
  rows,
  total_count: total,
  page: 1,
  limit: 25,
});
const clients: QueryClient[] = [];
function Harness({ onDirtyChange }: { onDirtyChange?: (dirty: boolean) => void }) {
  const location = useLocation();
  const navigate = useNavigate();
  const section = readAdminQuery(new URLSearchParams(location.search)).section;
  return (
    <>
      <button onClick={() => navigate("/?section=orders")}>Leave inventory test</button>
      <button onClick={() => navigate(-1)}>Back test</button>
      <output data-testid="url">{location.search}</output>
      {section === "inventory" && <InventorySection onDirtyChange={onDirtyChange} />}
    </>
  );
}
function mount(
  url = "/?section=inventory&inventoryTab=balances",
  dirty?: (value: boolean) => void,
) {
  const cache = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  clients.push(cache);
  return {
    cache,
    ...render(
      <QueryClientProvider client={cache}>
        <LanguageProvider>
          <MemoryRouter initialEntries={[url]}>
            <Harness onDirtyChange={dirty} />
          </MemoryRouter>
        </LanguageProvider>
      </QueryClientProvider>,
    ),
  };
}
beforeEach(() => {
  Object.assign(mocks, {
    principal: "stock-A",
    read: true,
    adjust: true,
    orders: false,
    support: false,
    lowStockManage: false,
    version: 1,
  });
  mocks.lowStockSettings.mockReset().mockResolvedValue({
    version: 1,
    selectedRecipients: [],
    eligibleRecipients: [],
    eligibleTruncated: false,
  });
  mocks.updateLowStockSettings.mockReset().mockResolvedValue({
    version: 2,
    selectedRecipients: [],
    eligibleRecipients: [],
    eligibleTruncated: false,
  });
  mocks.balances
    .mockReset()
    .mockImplementation(async (filters) =>
      filters.location_id === "204"
        ? page([])
        : page([{ ...balance, balance_version: mocks.version }]),
    );
  mocks.movements
    .mockReset()
    .mockResolvedValue({ ...page([movement]), order_references_visible: false });
  mocks.locations.mockReset().mockImplementation(async ({ parent }) => {
    const index = nodes.findIndex((node) => node.id === parent);
    return {
      ...page(parent ? nodes.slice(index + 1, index + 2) : [nodes[0]]),
      parent: index < 0 ? null : nodes[index],
    };
  });
  mocks.receive.mockReset().mockResolvedValue({ command_id: "21", status: "recorded" });
  mocks.transfer.mockReset().mockResolvedValue({ command_id: "22", status: "recorded" });
});
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((client) => client.clear());
});
async function openTransfer(name = "Transfer free stock") {
  fireEvent.click(await screen.findByRole("button", { name }));
  const dialog = await screen.findByRole("dialog", { name });
  for (const node of nodes) {
    await waitFor(() =>
      expect(
        within(dialog).getByRole("option", { name: `${node.name} · ${node.code}` }),
      ).toBeTruthy(),
    );
    fireEvent.change(
      within(dialog).getByRole("combobox", { name: "Choose the next location level" }),
      { target: { value: node.id } },
    );
  }
  fireEvent.change(within(dialog).getByLabelText("Quantity (selling units)"), {
    target: { value: "3" },
  });
  fireEvent.change(within(dialog).getByLabelText("Reference"), {
    target: { value: "QA-TRANSFER-1" },
  });
  fireEvent.change(within(dialog).getByLabelText("Reason (10–500 characters)"), {
    target: { value: "Documented transfer for shelf replenishment" },
  });
  fireEvent.click(within(dialog).getByRole("button", { name: "Refresh and review preview" }));
  await within(dialog).findByRole("heading", { name: "Versioned preview" });
  return dialog;
}

describe("T018 inventory interface", () => {
  it("shows staff-alert settings only with the dedicated grant and outside support mode", async () => {
    mocks.lowStockManage = true;
    const first = mount();
    expect(await screen.findByRole("heading", { name: "Low-stock staff alerts" })).toBeTruthy();
    expect(mocks.lowStockSettings).toHaveBeenCalledTimes(1);

    first.unmount();
    first.cache.clear();
    mocks.support = true;
    mount();
    await screen.findByRole("heading", { name: "Inventory" });
    expect(screen.queryByRole("heading", { name: "Low-stock staff alerts" })).toBeNull();
    expect(mocks.lowStockSettings).toHaveBeenCalledTimes(1);
  });

  it("keeps the Admin dirty guard active when another inventory tab mounts", async () => {
    mocks.lowStockManage = true;
    mocks.lowStockSettings.mockResolvedValue({
      version: 1,
      selectedRecipients: [],
      eligibleRecipients: [
        {
          id: "12",
          displayName: "Sam Catalog",
          role: "catalog_staff",
          status: "active",
          eligible: true,
        },
      ],
      eligibleTruncated: false,
    });
    const dirty = vi.fn();
    mount("/?section=inventory&inventoryTab=balances", dirty);
    await screen.findByRole("heading", { name: "Low-stock staff alerts" });
    fireEvent.click(await screen.findByRole("checkbox", { name: /Sam Catalog/ }));
    await waitFor(() => expect(dirty).toHaveBeenLastCalledWith(true));

    fireEvent.click(screen.getByRole("link", { name: "Locations" }));
    await waitFor(() =>
      expect(
        within(screen.getByRole("navigation", { name: "Inventory" }))
          .getByRole("link", {
            name: "Locations",
          })
          .getAttribute("aria-current"),
      ).toBe("page"),
    );
    expect(dirty).toHaveBeenLastCalledWith(true);
  });

  it("shows_four_quantities_and_unit_basis", async () => {
    mount();
    const row = await screen.findByRole("heading", { name: "Ten-piece product" });
    const card = row.closest("li")!;
    for (const [label, value] of [
      ["On-hand", "30"],
      ["Reserved", "6"],
      ["Non-sellable", "4"],
      ["Available", "20"],
    ])
      expect(within(card).getByText(label).nextElementSibling?.textContent).toBe(value);
    expect(within(card).getByText(/10 pieces per unit/)).toBeTruthy();
    expect(screen.getByText(/Unlike units are not added/)).toBeTruthy();
    expect(
      within(card).getByRole("link", { name: "Movement history" }).getAttribute("href"),
    ).toContain("inventoryProduct=101");
  });
  it("does_not_sum_incompatible_product_units", async () => {
    mocks.balances.mockResolvedValue(
      page([
        balance,
        {
          ...balance,
          product_id: "102",
          sku: "QA-6",
          product_name: "Six-piece card",
          pieces_per_unit: 6,
          price_unit: "card",
          on_hand: 7,
          available: 7,
          reserved: 0,
          non_sellable: 0,
        },
      ]),
    );
    mount();
    await screen.findByRole("heading", { name: "Six-piece card" });
    expect(screen.getAllByText(/pieces per unit/)).toHaveLength(2);
    expect(screen.queryByText("37")).toBeNull();
  });
  it("balance_conflict_preserves_transfer_form", async () => {
    mocks.transfer.mockRejectedValueOnce(new RequestError("changed", 409, "VERSION_CONFLICT"));
    const { cache } = mount();
    const invalidation = vi.spyOn(cache, "invalidateQueries");
    const dialog = await openTransfer();
    fireEvent.click(within(dialog).getByRole("button", { name: "Confirm stock operation" }));
    await within(dialog).findByText(/Your entries are retained/);
    expect(within(dialog).getByLabelText("Quantity (selling units)")).toHaveProperty("value", "3");
    expect(within(dialog).getByLabelText("Reference")).toHaveProperty("value", "QA-TRANSFER-1");
    expect(within(dialog).getByRole("button", { name: "Confirm stock operation" })).toHaveProperty(
      "disabled",
      true,
    );
    mocks.version = 2;
    fireEvent.click(within(dialog).getByRole("button", { name: "Refresh and review preview" }));
    await within(dialog).findByText(/Source balance version: 2/);
    fireEvent.click(within(dialog).getByRole("button", { name: "Confirm stock operation" }));
    await screen.findByText(/Stock operation recorded/);
    expect(mocks.transfer.mock.calls[1][0]).toMatchObject({
      expected_from_balance_version: 2,
      expected_to_balance_version: 0,
      reference: "QA-TRANSFER-1",
      quantity: 3,
    });
    expect(mocks.transfer.mock.calls[1][0].operation_id).not.toBe(
      mocks.transfer.mock.calls[0][0].operation_id,
    );
    expect(invalidation).toHaveBeenCalled();
  });
  it("history_redacts_unreadable_order_navigation", async () => {
    const { rerender } = mount("/?section=inventory&inventoryTab=movements");
    await screen.findByText(/Synthetic operator/);
    expect(screen.queryByRole("link", { name: /Open order/ })).toBeNull();
    mocks.orders = true;
    mocks.movements.mockResolvedValue({ ...page([movement]), order_references_visible: true });
    // The fresh permission context remounts and fetches independently.
    rerender(
      <QueryClientProvider client={clients[0]}>
        <LanguageProvider>
          <MemoryRouter initialEntries={["/?section=inventory&inventoryTab=movements"]}>
            <Harness />
          </MemoryRouter>
        </LanguageProvider>
      </QueryClientProvider>,
    );
    const link = await screen.findByRole("link", { name: "Open order QA-ORDER-900" });
    expect(link.getAttribute("href")).toContain("orderNumber=QA-ORDER-900");
  });
  it("inventory_mobile_keyboard_and_empty_error_states", async () => {
    mocks.balances.mockRejectedValueOnce(new RequestError("offline"));
    mount();
    await screen.findByRole("alert");
    mocks.balances.mockResolvedValue(page([]));
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    await screen.findByText("No matching inventory records.");
    const product = screen.getByLabelText("Product ID");
    product.focus();
    expect(document.activeElement).toBe(product);
    fireEvent.change(product, { target: { value: "101" } });
    fireEvent.submit(product.closest("form")!);
    await waitFor(() =>
      expect(screen.getByTestId("url").textContent).toContain("inventoryProduct=101"),
    );
  });
  it("retains the exact unresolved intent through close and navigation without automatic replay", async () => {
    mocks.transfer.mockRejectedValueOnce(new RequestError("lost response"));
    mount();
    let dialog = await openTransfer();
    fireEvent.click(within(dialog).getByRole("button", { name: "Confirm stock operation" }));
    await within(dialog).findByText(/The result is unknown/);
    const original = mocks.transfer.mock.calls[0][0];
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    const confirm = await screen.findByRole("dialog", { name: "Close stock operation?" });
    fireEvent.click(within(confirm).getAllByRole("button", { name: "Close" }).at(-1)!);
    await screen.findByRole("button", { name: "Resume exact request" });
    fireEvent.click(screen.getByRole("button", { name: "Leave inventory test" }));
    fireEvent.click(screen.getByRole("button", { name: "Back test" }));
    fireEvent.click(await screen.findByRole("button", { name: "Resume exact request" }));
    dialog = await screen.findByRole("dialog", { name: "Transfer free stock" });
    expect(mocks.transfer).toHaveBeenCalledTimes(1);
    fireEvent.click(within(dialog).getByRole("button", { name: "Retry exact request" }));
    await screen.findByText(/Stock operation recorded/);
    expect(mocks.transfer.mock.calls[1][0]).toEqual(original);
  });
  it("gates commands independently from location management and support mode", async () => {
    mocks.support = true;
    mount();
    await screen.findByRole("heading", { name: "Ten-piece product" });
    expect(screen.queryByRole("button", { name: "Receive stock" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Transfer free stock" })).toBeNull();
  });
  it("hides cached stock immediately on denial", async () => {
    mount();
    await screen.findByRole("heading", { name: "Ten-piece product" });
    mocks.balances.mockRejectedValue(new RequestError("revoked", 403, "INSUFFICIENT_PERMISSION"));
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    await screen.findByText(
      "You do not have access to this section. Choose an available section from the menu.",
    );
    expect(screen.queryByRole("heading", { name: "Ten-piece product" })).toBeNull();
  });
  it("denies stock commands without inventory.adjust while retaining authorized reads", async () => {
    mocks.adjust = false;
    mount();
    await screen.findByRole("heading", { name: "Ten-piece product" });
    expect(screen.queryByRole("button", { name: "Receive stock" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Transfer free stock" })).toBeNull();
    expect(mocks.receive).not.toHaveBeenCalled();
    expect(mocks.transfer).not.toHaveBeenCalled();
  });
  it("clears unresolved private intents on a principal change without replay", async () => {
    mocks.transfer.mockRejectedValueOnce(new RequestError("lost response"));
    const { rerender, cache } = mount();
    const dialog = await openTransfer();
    fireEvent.click(within(dialog).getByRole("button", { name: "Confirm stock operation" }));
    await within(dialog).findByText(/The result is unknown/);
    mocks.principal = "stock-B";
    rerender(
      <QueryClientProvider client={cache}>
        <LanguageProvider>
          <MemoryRouter initialEntries={["/?section=inventory&inventoryTab=balances"]}>
            <Harness />
          </MemoryRouter>
        </LanguageProvider>
      </QueryClientProvider>,
    );
    await screen.findByRole("heading", { name: "Ten-piece product" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByRole("button", { name: "Resume exact request" })).toBeNull();
    expect(mocks.transfer).toHaveBeenCalledTimes(1);
    expect(
      cache
        .getQueriesData({ queryKey: ["admin", "inventory"] })
        .some(([key]) => String(key[2]).includes("stock-A")),
    ).toBe(false);
  });
  it("receives quarantine stock only after a reviewed explicit unit and balance preview", async () => {
    mount();
    const dialog = await openTransfer("Receive stock");
    fireEvent.change(within(dialog).getByLabelText("Stock state"), {
      target: { value: "non_sellable" },
    });
    expect(within(dialog).getByRole("button", { name: "Confirm stock operation" })).toHaveProperty(
      "disabled",
      true,
    );
    fireEvent.click(within(dialog).getByRole("button", { name: "Refresh and review preview" }));
    await within(dialog).findByRole("heading", { name: "Versioned preview" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Confirm stock operation" }));
    await screen.findByText(/Stock operation recorded/);
    expect(mocks.receive.mock.calls[0][0]).toMatchObject({
      quantity: 3,
      non_sellable: true,
      expected_balance_version: 0,
      expected_unit_version: 1,
      location_id: "204",
      reference: "QA-TRANSFER-1",
    });
    expect(mocks.transfer).not.toHaveBeenCalled();
  });
});
