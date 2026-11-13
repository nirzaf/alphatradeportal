import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, useLocation, useNavigate } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { LanguageProvider } from "@alphatrade/shared";
import { RequestError } from "@alphatrade/shared/api";
import { readAdminQuery, updateAdminQuery } from "@/components/dashboard/adminDashboardQuery";

const mocks = vi.hoisted(() => ({
  principal: "operator-A",
  read: true,
  write: true,
  support: false,
  get: vi.fn(),
  create: vi.fn(),
  patch: vi.fn(),
}));
vi.mock("@alphatrade/shared", async (original) => ({
  ...(await original<typeof import("@alphatrade/shared")>()),
  useEffectiveAccess: () => ({
    principalKey: mocks.principal,
    state: "ready",
    data: { access_version: 1 },
    can: (key: string) =>
      key === "inventory.read" ? mocks.read : key === "inventory.locations.manage" && mocks.write,
  }),
}));
vi.mock("@alphatrade/shared/auth", () => ({
  getAccessTokenClaims: () => (mocks.support ? { support_session_id: "synthetic-support" } : {}),
}));
vi.mock("@/api/inventory", () => ({
  getLocations: mocks.get,
  createLocation: mocks.create,
  patchLocation: mocks.patch,
}));
import InventorySection from "@/components/dashboard/inventory/InventorySection";
import LocationPicker from "@/components/dashboard/inventory/LocationPicker";
import type { InventoryLocation } from "@/api/inventory";

const root: InventoryLocation = {
  id: "17",
  parent_id: null,
  kind: "warehouse",
  code: "WAREHOUSE_A",
  name: "Synthetic warehouse",
  localized: {},
  active: true,
  version: 1,
  is_system_unallocated: false,
  path: ["Synthetic warehouse"],
  path_ids: ["17"],
  created_at: "2026-10-29T12:00:00Z",
  updated_at: "2026-10-29T12:00:00Z",
};
function page(rows = [root], parent: InventoryLocation | null = null, total = rows.length) {
  return { rows, parent, total_count: total, page: 1, limit: 25 };
}
const clients: QueryClient[] = [];
function Harness() {
  const route = useLocation();
  const navigate = useNavigate();
  return (
    <>
      <button onClick={() => navigate(-1)}>Back test history</button>
      <output data-testid="url">{route.search}</output>
      <InventorySection />
    </>
  );
}
function mount(url = "/?section=inventory") {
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
            <Harness />
          </MemoryRouter>
        </LanguageProvider>
      </QueryClientProvider>,
    ),
  };
}
async function openCreate() {
  fireEvent.click(await screen.findByRole("button", { name: "Create location" }));
  return within(screen.getByRole("dialog", { name: "Create location" }));
}
beforeEach(() => {
  mocks.principal = "operator-A";
  mocks.read = true;
  mocks.write = true;
  mocks.support = false;
  mocks.get
    .mockReset()
    .mockImplementation(async ({ parent, page: requested }) =>
      parent ? page([], root) : { ...page(), page: requested },
    );
  mocks.create
    .mockReset()
    .mockResolvedValue({ id: "18", version: 1, status: "created", replayed: false });
  mocks.patch.mockReset().mockResolvedValue({ id: "17", version: 2, status: "recorded" });
});
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((cache) => cache.clear());
  vi.restoreAllMocks();
});

describe("internal locations", () => {
  it("location_url_back_restores_parent_and_page", async () => {
    mocks.get.mockImplementation(async ({ parent, page: requested }) =>
      parent ? page([], root) : { ...page([root], null, 52), page: requested },
    );
    mount("/?section=inventory&locationPage=2&buyerSearch=keep");
    await screen.findByRole("link", { name: "Synthetic warehouse" });
    fireEvent.click(screen.getByRole("link", { name: "Synthetic warehouse" }));
    await waitFor(() =>
      expect(screen.getByTestId("url").textContent).toContain("locationParent=17"),
    );
    expect(screen.getByTestId("url").textContent).not.toContain("locationPage");
    expect(screen.getByTestId("url").textContent).toContain("buyerSearch=keep");
    fireEvent.click(screen.getByRole("button", { name: "Back test history" }));
    await waitFor(() => expect(screen.getByTestId("url").textContent).toContain("locationPage=2"));
    expect(screen.getByTestId("url").textContent).not.toContain("locationParent");
  });
  it("normalizes_only_invalid_location_query_namespaces", async () => {
    mount(
      "/?section=inventory&inventoryTab=unknown&locationParent=01&locationPage=0&buyerSearch=keep",
    );
    await screen.findByRole("link", { name: "Synthetic warehouse" });
    await waitFor(() =>
      expect(screen.getByTestId("url").textContent).toBe("?section=inventory&buyerSearch=keep"),
    );
    expect(
      readAdminQuery(new URLSearchParams("section=inventory&locationParent=9223372036854775807"))
        .locationParent,
    ).toBe("9223372036854775807");
    expect(
      readAdminQuery(new URLSearchParams("locationParent=9223372036854775808")).locationParent,
    ).toBeUndefined();
    expect(
      updateAdminQuery("section=inventory", { inventoryTab: "locations", locationPage: 1 }),
    ).toBe("section=inventory");
  });
  it("location_read_only_user_has_no_mutation_controls", async () => {
    mocks.write = false;
    mount();
    await screen.findByRole("link", { name: "Synthetic warehouse" });
    expect(screen.queryByRole("button", { name: "Create location" })).toBeNull();
    expect(screen.queryByRole("button", { name: /Edit Synthetic/ })).toBeNull();
    expect(mocks.create).not.toHaveBeenCalled();
    expect(mocks.patch).not.toHaveBeenCalled();
  });
  it("support_and_denied_read_do_not_mount_mutation_surfaces", async () => {
    mocks.support = true;
    const view = mount();
    await screen.findByRole("link", { name: "Synthetic warehouse" });
    expect(screen.queryByRole("button", { name: "Create location" })).toBeNull();
    view.unmount();
    mocks.read = false;
    mocks.get.mockClear();
    mount();
    expect(screen.queryByRole("link", { name: "Synthetic warehouse" })).toBeNull();
    expect(mocks.get).not.toHaveBeenCalled();
  });
  it("location_conflict_preserves_name_draft", async () => {
    mocks.patch.mockRejectedValueOnce(
      new RequestError("Synthetic conflict", 409, "VERSION_CONFLICT"),
    );
    mount();
    await screen.findByRole("button", { name: "Edit Synthetic warehouse" });
    fireEvent.click(screen.getByRole("button", { name: "Edit Synthetic warehouse" }));
    const input = screen.getByLabelText("Name");
    fireEvent.change(input, { target: { value: "Draft retained" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await screen.findByRole("button", { name: "Refresh latest version" });
    expect((input as HTMLInputElement).value).toBe("Draft retained");
    expect(screen.getByRole("button", { name: "Save changes" }).hasAttribute("disabled")).toBe(
      true,
    );
    mocks.get.mockResolvedValue(page([{ ...root, version: 2, name: "Server changed" }]));
    fireEvent.click(screen.getByRole("button", { name: "Refresh latest version" }));
    await screen.findByText(/Current server version 2: Server changed/);
    await waitFor(() => expect(document.activeElement).toBe(input));
    expect((input as HTMLInputElement).value).toBe("Draft retained");
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(mocks.patch).toHaveBeenCalledTimes(2));
    expect(mocks.patch.mock.calls[1][1]).toMatchObject({
      name: "Draft retained",
      expected_version: 2,
    });
  });
  it("virtual_location_cannot_be_edited", async () => {
    mocks.get.mockResolvedValue(
      page([
        { ...root, is_system_unallocated: true, code: "UNALLOCATED", name: "Virtual warehouse" },
      ]),
    );
    mount();
    await screen.findByRole("link", { name: "Virtual warehouse" });
    expect(screen.queryByRole("button", { name: /Edit Virtual/ })).toBeNull();
    expect(screen.getByText(/Virtual legacy location/)).toBeTruthy();
    mocks.get.mockResolvedValue(page([], { ...root, is_system_unallocated: true }));
    fireEvent.click(screen.getByRole("link", { name: "Virtual warehouse" }));
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Create location" })).toBeNull(),
    );
  });
  it("retains_exact_creation_after_ambiguous_response_without_reconnect_replay", async () => {
    mocks.create.mockRejectedValueOnce(new RequestError("Synthetic lost response"));
    mount();
    fireEvent.click(await screen.findByRole("button", { name: "Create location" }));
    fireEvent.change(screen.getByLabelText("Code"), { target: { value: "New_wh" } });
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "New warehouse" } });
    fireEvent.click(
      within(screen.getByRole("dialog")).getByRole("button", { name: "Create location" }),
    );
    await screen.findByRole("button", { name: "Retry same creation" });
    const command = mocks.create.mock.calls[0][0];
    expect(command.code).toBe("NEW_WH");
    expect((screen.getByLabelText("Name") as HTMLInputElement).disabled).toBe(true);
    fireEvent(window, new Event("online"));
    expect(mocks.create).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Retry same creation" }));
    await waitFor(() => expect(mocks.create).toHaveBeenCalledTimes(2));
    expect(mocks.create.mock.calls[1][0]).toEqual(command);
  });
  it("only_exposes_the_child_kind_allowed_by_selected_parent", async () => {
    mocks.get.mockResolvedValue(page([], root));
    mount("/?section=inventory&locationParent=17");
    fireEvent.click(await screen.findByRole("button", { name: "Create location" }));
    expect(within(screen.getByRole("dialog")).getByText(/Zone/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Code"), { target: { value: "ZONE_A" } });
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Zone A" } });
    fireEvent.click(
      within(screen.getByRole("dialog")).getByRole("button", { name: "Create location" }),
    );
    await waitFor(() => expect(mocks.create).toHaveBeenCalledTimes(1));
    expect(mocks.create.mock.calls[0][0]).toMatchObject({ kind: "zone", parent_id: "17" });
  });
  it("explains why an archived parent cannot accept a child", async () => {
    mocks.get.mockResolvedValue(page([], { ...root, active: false }));
    mount("/?section=inventory&locationParent=17");
    await screen.findByText(/parent location is archived/);
    expect(screen.queryByRole("button", { name: "Create location" })).toBeNull();
  });
  it("explains local field limits and associates the server's allowlisted field errors", async () => {
    mocks.create.mockRejectedValueOnce(
      new RequestError("Private diagnostic", 422, "INPUT_INVALID", {
        errors: [{ field: "name" }, { field: "ta" }, { field: "private_key" }],
      }),
    );
    mount();
    const dialog = await openCreate();
    const code = dialog.getByLabelText("Code");
    const name = dialog.getByLabelText("Name");
    const tamil = dialog.getByLabelText("Tamil name (optional)");
    const sinhala = dialog.getByLabelText("Sinhala name (optional)");
    const submit = dialog.getByRole("button", { name: "Create location" });
    fireEvent.change(sinhala, { target: { value: "x".repeat(121) } });
    fireEvent.click(submit);
    expect(code.getAttribute("aria-invalid")).toBe("true");
    expect(name.getAttribute("aria-invalid")).toBe("true");
    expect(sinhala.getAttribute("aria-invalid")).toBe("true");
    await waitFor(() => expect(document.activeElement).toBe(code));
    expect(mocks.create).not.toHaveBeenCalled();
    fireEvent.change(code, { target: { value: "WAREHOUSE_B" } });
    fireEvent.change(name, { target: { value: "Warehouse B" } });
    fireEvent.change(sinhala, { target: { value: "" } });
    fireEvent.click(submit);
    await waitFor(() => expect(document.activeElement).toBe(name));
    expect(document.getElementById(tamil.getAttribute("aria-describedby")!)?.textContent).toContain(
      "120 characters",
    );
    expect(dialog.queryByText(/private/i)).toBeNull();
    expect(code.getAttribute("aria-invalid")).toBeNull();
    expect((name as HTMLInputElement).value).toBe("Warehouse B");
  });
  it.each([
    ["LOCATION_PARENT_INVALID", /cannot contain the requested location type/],
    ["LOCATION_PARENT_INACTIVE", /parent location is archived/],
    ["LOCATION_SYSTEM_PROTECTED", /system location cannot be edited/],
    ["OPERATION_CONFLICT", /creation request could not be reused/],
  ])("shows a specific recovery instruction for %s", async (code, message) => {
    mocks.get.mockResolvedValue(page([], root));
    mocks.create.mockRejectedValueOnce(new RequestError("Private diagnostic", 409, code));
    mount("/?section=inventory&locationParent=17");
    const dialog = await openCreate();
    fireEvent.change(dialog.getByLabelText("Code"), { target: { value: "ZONE_A" } });
    fireEvent.change(dialog.getByLabelText("Name"), { target: { value: "Zone A" } });
    fireEvent.click(dialog.getByRole("button", { name: "Create location" }));
    const alert = await dialog.findByRole("alert");
    expect(alert.textContent).toMatch(message);
    expect(dialog.getByDisplayValue("Zone A")).toBeTruthy();
    expect(dialog.queryByRole("button", { name: "Retry same creation" })).toBeNull();
  });
  it("lets an operator correct a duplicate sibling code with a new operation", async () => {
    mocks.create.mockRejectedValueOnce(new RequestError("Conflict", 409, "LOCATION_CODE_EXISTS"));
    mount();
    const dialog = await openCreate();
    const code = dialog.getByLabelText("Code");
    const submit = dialog.getByRole("button", { name: "Create location" });
    fireEvent.change(code, { target: { value: "WAREHOUSE_A" } });
    fireEvent.change(dialog.getByLabelText("Name"), { target: { value: "Warehouse A" } });
    fireEvent.click(submit);
    await dialog.findByText(/code already exists under the selected parent/);
    expect(code.getAttribute("aria-invalid")).toBe("true");
    fireEvent.change(code, { target: { value: "WAREHOUSE_B" } });
    expect(code.getAttribute("aria-invalid")).toBeNull();
    fireEvent.click(submit);
    await waitFor(() => expect(mocks.create).toHaveBeenCalledTimes(2));
    expect(mocks.create.mock.calls[1][0]).toMatchObject({ code: "WAREHOUSE_B" });
    expect(mocks.create.mock.calls[1][0].operation_id).not.toBe(
      mocks.create.mock.calls[0][0].operation_id,
    );
  });
  it("drops stale picker choices on denial and distinguishes load failure from an empty result", async () => {
    const cache = new QueryClient();
    clients.push(cache);
    const onForbidden = vi.fn();
    const onSelect = vi.fn();
    mocks.get.mockRejectedValueOnce(new RequestError("Network error"));
    render(
      <QueryClientProvider client={cache}>
        <LanguageProvider>
          <LocationPicker context="picker" disabled={false} {...{ onForbidden, onSelect }} />
        </LanguageProvider>
      </QueryClientProvider>,
    );
    await screen.findByRole("alert");
    expect(screen.queryByText(/No active locations/)).toBeNull();
    mocks.get.mockResolvedValueOnce(page([]));
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await screen.findByText(/No active locations/);
    mocks.get.mockResolvedValueOnce(page());
    await cache.invalidateQueries({ queryKey: ["admin", "inventory", "picker"] });
    expect(await screen.findByRole("option", { name: /Synthetic warehouse/ })).toBeTruthy();
    mocks.get.mockRejectedValueOnce(new RequestError("Network error"));
    await cache.invalidateQueries({ queryKey: ["admin", "inventory", "picker"] });
    await screen.findByText(/Showing the last authorized result/);
    expect((screen.getByRole("combobox") as HTMLSelectElement).disabled).toBe(true);
    mocks.get.mockRejectedValueOnce(new RequestError("Denied", 403, "ACCESS_FORBIDDEN"));
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(onForbidden).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(onSelect).not.toHaveBeenCalled();
  });
  it("preserves_edit_draft_when_archive_is_refused", async () => {
    mocks.patch.mockRejectedValue(new RequestError("Synthetic in-use", 409, "LOCATION_IN_USE"));
    mount();
    fireEvent.click(await screen.findByRole("button", { name: "Edit Synthetic warehouse" }));
    fireEvent.click(screen.getByLabelText("Active"));
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await screen.findByText(/Descendants or linked inventory work prevent archiving/);
    expect((screen.getByLabelText("Active") as HTMLInputElement).checked).toBe(false);
  });
  it("clears the editor and cached rows if access is revoked during a save", async () => {
    mocks.patch.mockRejectedValueOnce(new RequestError("Denied", 403, "INSUFFICIENT_PERMISSION"));
    const { cache } = mount();
    fireEvent.click(await screen.findByRole("button", { name: "Edit Synthetic warehouse" }));
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Private draft" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await screen.findByRole("alert");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByText("Synthetic warehouse")).toBeNull();
    await waitFor(() =>
      expect(cache.getQueriesData({ queryKey: ["admin", "inventory"] })).toEqual([]),
    );
    expect(screen.queryByRole("navigation", { name: "Inventory" })).toBeNull();
    expect(mocks.get).toHaveBeenCalledTimes(1);
  });
  it("unmounts inventory readers and removes their cache when a location read is denied", async () => {
    mocks.get.mockRejectedValueOnce(new RequestError("Denied", 403, "INSUFFICIENT_PERMISSION"));
    const { cache } = mount();
    await screen.findByRole("alert");
    expect(screen.queryByRole("navigation", { name: "Inventory" })).toBeNull();
    await waitFor(() =>
      expect(cache.getQueriesData({ queryKey: ["admin", "inventory"] })).toEqual([]),
    );
  });
  it("escape_preserves_dirty_draft_then_confirmed_discard_restores_focus", async () => {
    mount();
    const trigger = await screen.findByRole("button", { name: "Create location" });
    fireEvent.click(trigger);
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Draft" } });
    fireEvent.keyDown(document, { key: "Escape" });
    await screen.findByRole("dialog", { name: "Discard changes" });
    fireEvent.click(
      within(screen.getByRole("dialog", { name: "Discard changes" })).getByRole("button", {
        name: "Cancel",
      }),
    );
    expect((screen.getByLabelText("Name") as HTMLInputElement).value).toBe("Draft");
    fireEvent.keyDown(document, { key: "Escape" });
    fireEvent.click(
      within(screen.getByRole("dialog", { name: "Discard changes" })).getByRole("button", {
        name: "Discard changes",
      }),
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(document.activeElement).toBe(trigger);
  });
  it("principal_change_clears_private_rows_and_aborts_pending_commands", async () => {
    let finish!: (result: unknown) => void;
    mocks.create.mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const view = mount();
    fireEvent.click(await screen.findByRole("button", { name: "Create location" }));
    fireEvent.change(screen.getByLabelText("Code"), { target: { value: "PRIVATE_A" } });
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Private A draft" } });
    fireEvent.click(
      within(screen.getByRole("dialog")).getByRole("button", { name: "Create location" }),
    );
    await waitFor(() => expect(mocks.create).toHaveBeenCalledTimes(1));
    const signal = mocks.create.mock.calls[0][1] as AbortSignal;
    mocks.principal = "operator-B";
    mocks.get.mockResolvedValue(page([]));
    view.rerender(
      <QueryClientProvider client={view.cache}>
        <LanguageProvider>
          <MemoryRouter>
            <Harness />
          </MemoryRouter>
        </LanguageProvider>
      </QueryClientProvider>,
    );
    expect(screen.queryByDisplayValue("Private A draft")).toBeNull();
    expect(screen.queryByText("Synthetic warehouse")).toBeNull();
    expect(signal.aborted).toBe(true);
    finish({ id: "18", version: 1, status: "created", replayed: false });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });
});
