import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { LanguageProvider } from "@alphatrade/shared";
import { RequestError } from "@alphatrade/shared/api";
import type { BuyerCategory, PriceCategory } from "@/api/customerPricing";
import { readAdminQuery, updateAdminQuery } from "@/components/dashboard/adminDashboardQuery";
const mocks = vi.hoisted(() => ({
  read: true,
  catalogRead: true,
  manage: true,
  support: false,
  principal: "A",
  version: 1,
  list: vi.fn(),
  buyers: vi.fn(),
  detail: vi.fn(),
  category: vi.fn(),
  execute: vi.fn(),
  request: vi.fn(),
}));
vi.mock("@alphatrade/shared", async (original) => ({
  ...(await original<typeof import("@alphatrade/shared")>()),
  useEffectiveAccess: () => ({
    state: "ready",
    principalKey: mocks.principal,
    data: { access_version: mocks.version },
    canAll: (...keys: string[]) =>
      keys.every((key) =>
        key === "buyers.read"
          ? mocks.read
          : key === "catalog.read"
            ? mocks.catalogRead
            : key === "customer.categories.manage"
              ? mocks.manage
              : false,
      ),
    can: (key: string) =>
      key === "catalog.read"
        ? mocks.catalogRead
        : key === "buyers.read"
          ? mocks.read
          : key === "customer.categories.manage"
            ? mocks.manage
            : false,
  }),
}));
vi.mock("@alphatrade/shared/auth", () => ({
  getAccessTokenClaims: () => (mocks.support ? { support_session_id: "support" } : {}),
}));
vi.mock("@/api/customerPricing", () => ({
  getPriceCategories: mocks.list,
  getPriceCategory: mocks.category,
  getPricingBuyers: mocks.buyers,
  getBuyerCategory: mocks.detail,
  executeCategory: mocks.execute,
}));
vi.mock("@alphatrade/shared/api", async (original) => ({
  ...(await original<typeof import("@alphatrade/shared/api")>()),
  request: mocks.request,
}));
import AdminDashboard from "@/components/dashboard/AdminDashboard";
import CustomerCategoriesPanel from "@/components/dashboard/pricing/CustomerCategoriesPanel";
const category: PriceCategory = {
  id: "3",
  code: "TRADE",
  name: "Trade QA",
  localized: { ta: "வர்த்தக QA", si: "වෙළඳ QA" },
  active: true,
  version: 2,
  created_at: "2026-10-30T00:00:00Z",
  updated_at: "2026-10-30T00:00:00Z",
};
const buyer: BuyerCategory = {
  buyer_id: "7",
  buyer_status: "active",
  eligible: true,
  category_id: null,
  category: null,
  version: 0,
  changed_by: null,
  changed_at: null,
  pricing_revision: 3,
};
let clients: QueryClient[] = [];
beforeEach(() => {
  vi.clearAllMocks();
  mocks.read = true;
  mocks.catalogRead = true;
  mocks.manage = true;
  mocks.support = false;
  mocks.principal = "A";
  mocks.version = 1;
  mocks.list.mockResolvedValue({ rows: [category], page: 1, limit: 25, total_count: 1 });
  mocks.category.mockResolvedValue(category);
  mocks.buyers.mockResolvedValue({
    rows: [{ id: "7", business_name: "Synthetic Buyer QA" }],
    page: 1,
    limit: 25,
    total_count: 1,
  });
  mocks.detail.mockResolvedValue(buyer);
  mocks.execute.mockResolvedValue({ status: "assigned", version: 1 });
});
afterEach(() => {
  cleanup();
  clients.forEach((c) => c.clear());
  clients = [];
});
function setup(
  language: "en" | "ta" | "si" = "en",
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } }),
) {
  clients.push(client);
  const dirty = vi.fn();
  const tree = () => (
    <QueryClientProvider client={client}>
      <LanguageProvider fixedLanguage={language}>
        <CustomerCategoriesPanel onDirtyChange={dirty} />
      </LanguageProvider>
    </QueryClientProvider>
  );
  return { ...render(tree()), dirty, client, tree };
}
async function chooseBuyer() {
  fireEvent.click(await screen.findByRole("button", { name: "Synthetic Buyer QA · #7" }));
  await screen.findByRole("button", { name: "Change pricing category" });
}
async function assignment() {
  await chooseBuyer();
  fireEvent.click(screen.getByRole("button", { name: "Change pricing category" }));
  fireEvent.change(screen.getByLabelText("Pricing category"), { target: { value: "3" } });
  fireEvent.change(screen.getByLabelText("Reason (10–500 characters)"), {
    target: { value: "Documented commercial assignment" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Review pricing-category change" }));
}
async function confirm() {
  fireEvent.click(await screen.findByRole("button", { name: "Confirm and record change" }));
}

it("business_type_and_price_category_are_distinct", async () => {
  setup();
  expect(await screen.findByText(/separate from business type and salesperson/)).toBeTruthy();
  await chooseBuyer();
  expect(mocks.buyers).toHaveBeenCalledWith("", 1, expect.any(AbortSignal));
  expect(mocks.detail).toHaveBeenCalledWith("7", expect.any(AbortSignal));
  expect(screen.queryByLabelText(/business type/i)).toBeNull();
});
it("unassigned_label_does_not_imply_retail", async () => {
  setup();
  await chooseBuyer();
  expect(screen.getByText(/Unassigned — standard base\/offer pricing/)).toBeTruthy();
  expect(screen.queryByText(/retail/i)).toBeNull();
  expect(screen.getByText("Version 0")).toBeTruthy();
});
it("links pricing category and assignment validation to the actual fields", async () => {
  setup();
  fireEvent.click(await screen.findByRole("button", { name: "Create pricing category" }));
  const code = screen.getByLabelText("Permanent category code");
  const name = screen.getByLabelText("English category name");
  const tamil = screen.getByLabelText("Tamil category name (optional)");
  const sinhala = screen.getByLabelText("Sinhala category name (optional)");
  fireEvent.change(code, { target: { value: "INVALID CODE" } });
  fireEvent.change(name, { target: { value: "    " } });
  fireEvent.change(tamil, { target: { value: "a".repeat(81) } });
  fireEvent.change(sinhala, { target: { value: "a".repeat(81) } });
  fireEvent.click(screen.getByRole("button", { name: "Review pricing-category change" }));
  for (const field of [code, name, tamil, sinhala]) {
    expect(field.getAttribute("aria-invalid")).toBe("true");
    const message = document.getElementById(field.getAttribute("aria-describedby")!);
    expect(message?.getAttribute("role")).toBe("alert");
  }
  expect(screen.queryByRole("dialog")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  fireEvent.click(screen.getByRole("button", { name: "Discard pricing draft" }));
  await chooseBuyer();
  fireEvent.click(screen.getByRole("button", { name: "Change pricing category" }));
  const reason = screen.getByLabelText("Reason (10–500 characters)");
  fireEvent.change(reason, { target: { value: "Too short" } });
  fireEvent.click(screen.getByRole("button", { name: "Review pricing-category change" }));
  const reasonError = screen.getByText("Enter an assignment reason of 10 to 500 characters.");
  expect(reason.getAttribute("aria-describedby")).toBe(reasonError.id);
  expect(mocks.execute).not.toHaveBeenCalled();
});
it("names a duplicate code, then lets the manager review a corrected draft", async () => {
  setup();
  mocks.execute.mockRejectedValueOnce(
    new RequestError("Private diagnostic", 409, "CATEGORY_CODE_EXISTS"),
  );
  fireEvent.click(await screen.findByRole("button", { name: "Create pricing category" }));
  const code = screen.getByLabelText("Permanent category code");
  fireEvent.change(code, { target: { value: "TRADE" } });
  fireEvent.change(screen.getByLabelText("English category name"), {
    target: { value: "Trade QA" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Review pricing-category change" }));
  await confirm();
  await screen.findByText("A pricing category already uses this code. Choose a different code.");
  expect(screen.queryByText("Private diagnostic")).toBeNull();
  expect(screen.queryByRole("button", { name: "Retry exact operation" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Refresh evidence and keep draft" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(code).toHaveProperty("value", "TRADE");
  fireEvent.change(code, { target: { value: "TRADE_2" } });
  fireEvent.click(screen.getByRole("button", { name: "Review pricing-category change" }));
  mocks.execute.mockResolvedValueOnce({ status: "created", version: 1 });
  await confirm();
  await screen.findByText("Pricing category created.");
  expect(mocks.execute.mock.calls[1][0].body.code).toBe("TRADE_2");
});
it("assignment_conflict_preserves_choice", async () => {
  setup();
  await assignment();
  mocks.execute.mockRejectedValueOnce(new RequestError("Stale", 409, "VERSION_CONFLICT"));
  await confirm();
  await screen.findByRole("button", { name: "Refresh evidence and keep draft" });
  mocks.detail.mockResolvedValue({ ...buyer, version: 4 });
  fireEvent.click(screen.getByRole("button", { name: "Refresh evidence and keep draft" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect((screen.getByLabelText("Pricing category") as HTMLSelectElement).value).toBe("3");
  expect((screen.getByLabelText("Reason (10–500 characters)") as HTMLTextAreaElement).value).toBe(
    "Documented commercial assignment",
  );
  expect(screen.getAllByText(/Version 4/).length).toBeGreaterThan(0);
  fireEvent.click(screen.getByRole("button", { name: "Review pricing-category change" }));
  await confirm();
  await screen.findByText("Buyer pricing-category assignment saved.");
  expect(mocks.execute.mock.calls[1][0].body.expected_version).toBe(4);
  expect(mocks.execute.mock.calls[1][0].body.operation_id).not.toBe(
    mocks.execute.mock.calls[0][0].body.operation_id,
  );
});
it("catalog_staff_cannot_load_buyer_assignment_reader", () => {
  mocks.read = false;
  setup();
  expect(mocks.list).not.toHaveBeenCalled();
  expect(mocks.buyers).not.toHaveBeenCalled();
  expect(mocks.detail).not.toHaveBeenCalled();
});
it.each(["ta", "si"] as const)("category_keyboard_mobile_i18n_%s", async (language) => {
  setup(language);
  const label = language === "ta" ? "விலை நிர்ணயம்" : "මිල නියම කිරීම";
  expect(await screen.findByRole("heading", { name: label })).toBeTruthy();
  expect(await screen.findByText(language === "ta" ? "வர்த்தக QA" : "වෙළඳ QA")).toBeTruthy();
  // Keyboard/geometry are exercised in the real browser; here verify label/target semantics.
  for (const input of screen.getAllByRole("textbox"))
    expect((input as HTMLInputElement).labels?.length).toBeGreaterThan(0);
});
it("retains exact assignment UUID after a lost response across ordinary unmount", async () => {
  const view = setup();
  await assignment();
  mocks.execute.mockRejectedValueOnce(new RequestError("Network", 0));
  await confirm();
  await screen.findByRole("button", { name: "Retry exact operation" });
  const sent = structuredClone(mocks.execute.mock.calls[0][0]);
  view.unmount();
  setup("en", view.client);
  fireEvent.click(await screen.findByRole("button", { name: "Retry exact operation" }));
  await screen.findByText("Buyer pricing-category assignment saved.");
  expect(mocks.execute.mock.calls[1][0]).toEqual(sent);
});
it("retains exact category-create operation without automatically retrying", async () => {
  setup();
  fireEvent.click(await screen.findByRole("button", { name: "Create pricing category" }));
  fireEvent.change(screen.getByLabelText("Permanent category code"), { target: { value: "NEW" } });
  fireEvent.change(screen.getByLabelText("English category name"), {
    target: { value: "New category" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Review pricing-category change" }));
  mocks.execute
    .mockRejectedValueOnce(new RequestError("lost", 0))
    .mockResolvedValueOnce({ status: "created", version: 1 });
  await confirm();
  await screen.findByRole("button", { name: "Retry exact operation" });
  expect(mocks.execute).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole("button", { name: "Retry exact operation" }));
  await screen.findByText("Pricing category created.");
  expect(mocks.execute.mock.calls[1][0]).toEqual(mocks.execute.mock.calls[0][0]);
});
it("version-only edit reads fresh evidence before another review after uncertain response", async () => {
  setup();
  fireEvent.click(await screen.findByRole("button", { name: "Edit pricing category: Trade QA" }));
  fireEvent.change(screen.getByLabelText("English category name"), {
    target: { value: "Changed name QA" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Review pricing-category change" }));
  mocks.execute
    .mockRejectedValueOnce(new RequestError("lost", 0))
    .mockResolvedValueOnce({ status: "updated", version: 10 });
  await confirm();
  expect(
    await screen.findByRole("button", { name: "Refresh evidence and keep draft" }),
  ).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Retry exact operation" })).toBeNull();
  mocks.category.mockResolvedValue({ ...category, name: "Changed elsewhere", version: 9 });
  fireEvent.click(screen.getByRole("button", { name: "Refresh evidence and keep draft" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect((screen.getByLabelText("English category name") as HTMLInputElement).value).toBe(
    "Changed name QA",
  );
  fireEvent.click(screen.getByRole("button", { name: "Review pricing-category change" }));
  await confirm();
  await screen.findByText("Pricing category updated.");
  expect(mocks.execute.mock.calls[1][0]).toMatchObject({
    action: "edit",
    body: { expected_version: 9, name: "Changed name QA" },
  });
});
it("archive requires shared confirmation and inactive status remains visible", async () => {
  setup();
  fireEvent.click(await screen.findByRole("button", { name: "Edit pricing category: Trade QA" }));
  fireEvent.click(screen.getByLabelText("Active"));
  fireEvent.click(screen.getByRole("button", { name: "Review pricing-category change" }));
  expect(
    within(screen.getByRole("dialog")).getByText(/Archive this pricing category/),
  ).toBeTruthy();
  expect(mocks.execute).not.toHaveBeenCalled();
  mocks.execute.mockResolvedValueOnce({ status: "updated", version: 3 });
  await confirm();
  await screen.findByText("Pricing category archived.");
  expect(mocks.execute.mock.calls[0][0].body.active).toBe(false);
});
it.each([401, 403])("hides private data on %s without keeping stale success", async (status) => {
  const view = setup();
  await chooseBuyer();
  mocks.detail.mockRejectedValue(new RequestError("denied", status));
  await view.client.invalidateQueries({ queryKey: ["admin", "commercialPricing"] });
  await waitFor(() => expect(screen.queryByText("Synthetic Buyer QA · #7")).toBeNull());
  expect(screen.queryByRole("button", { name: "Create pricing category" })).toBeNull();
});
it("read-only and support principals cannot prepare mutations", async () => {
  mocks.support = true;
  setup();
  fireEvent.click(await screen.findByRole("button", { name: "Synthetic Buyer QA · #7" }));
  await screen.findByText(/Current pricing category:/);
  expect(screen.queryByRole("button", { name: "Create pricing category" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Change pricing category" })).toBeNull();
});
it("inactive buyer assignment is readable but cannot be changed", async () => {
  mocks.detail.mockResolvedValue({
    ...buyer,
    eligible: false,
    buyer_status: "suspended",
    category_id: "3",
    category: { ...category, active: false },
    version: 2,
  });
  setup();
  fireEvent.click(await screen.findByRole("button", { name: "Synthetic Buyer QA · #7" }));
  expect(await screen.findByText(/This buyer is not active/)).toBeTruthy();
  expect(
    (screen.getByRole("button", { name: "Change pricing category" }) as HTMLButtonElement).disabled,
  ).toBe(true);
  expect(screen.getByText(/Current pricing category: Trade QA · Inactive/)).toBeTruthy();
});
it("identity and permission changes clear private volatile commands", async () => {
  const view = setup();
  await assignment();
  mocks.execute.mockRejectedValueOnce(new RequestError("lost", 0));
  await confirm();
  await screen.findByRole("button", { name: "Retry exact operation" });
  mocks.principal = "B";
  mocks.manage = false;
  view.rerender(view.tree());
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(
    view.client
      .getQueryCache()
      .getAll()
      .some((q) => JSON.stringify(q.queryKey).includes('"A"')),
  ).toBe(false);
  expect(mocks.execute).toHaveBeenCalledTimes(1);
});
it("discards only an unsubmitted draft through the shared dialog", async () => {
  const { dirty } = setup();
  fireEvent.click(await screen.findByRole("button", { name: "Create pricing category" }));
  await waitFor(() => expect(dirty).toHaveBeenLastCalledWith(true));
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(screen.getByRole("dialog")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Discard pricing draft" }));
  await waitFor(() => expect(dirty).toHaveBeenLastCalledWith(false));
  expect(mocks.execute).not.toHaveBeenCalled();
});
it("retains unrelated URL state and allowlists the pricing subview", () => {
  expect(readAdminQuery(new URLSearchParams("catalogView=commercialPricing")).catalogView).toBe(
    "commercialPricing",
  );
  expect(readAdminQuery(new URLSearchParams("catalogView=unknown")).catalogView).toBe("products");
  expect(
    updateAdminQuery("?section=catalog&catalogView=commercialPricing&orderNumber=QA", {
      catalogView: "products",
    }),
  ).toBe("section=catalog&orderNumber=QA");
});

it("closing uncertain review retains exact pending operation for explicit resumption", async () => {
  setup();
  await assignment();
  mocks.execute.mockRejectedValueOnce(new RequestError("lost", 0));
  await confirm();
  await screen.findByRole("button", { name: "Retry exact operation" });
  fireEvent.click(screen.getByRole("button", { name: "Close" }));
  expect(await screen.findByRole("button", { name: "Resume pricing review" })).toBeTruthy();
  expect(screen.queryByRole("dialog")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Resume pricing review" }));
  fireEvent.click(await screen.findByRole("button", { name: "Retry exact operation" }));
  await screen.findByText("Buyer pricing-category assignment saved.");
  expect(mocks.execute.mock.calls[1][0]).toEqual(mocks.execute.mock.calls[0][0]);
});

it("dashboard pricing subview never fetches the catalog or general buyer directory", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(client);
  render(
    <QueryClientProvider client={client}>
      <LanguageProvider fixedLanguage="en">
        <MemoryRouter
          initialEntries={["/?section=catalog&catalogView=commercialPricing&orderNumber=QA"]}
        >
          <AdminDashboard
            portalData={{
              stats: {
                activeBuyers: 0,
                pendingBuyers: 0,
                totalOrders: 0,
                grossOrderValue: 0,
                totalProducts: 0,
                inStockProducts: 0,
                submittedOrders: 0,
                inventoryEnabled: false,
              },
              products: [],
              categories: [],
              retention: [],
              userRetention: [],
              orders: [],
            }}
            isFetching={false}
            portalInitialLoading={false}
            portalError={false}
            portalLastSuccessfulFetchAt={null}
            onPortalRefresh={vi.fn()}
            navOpen={false}
            onCloseNav={vi.fn()}
            navCollapsed={false}
            onToggleNavCollapsed={vi.fn()}
            user={{ role: "admin" }}
          />
        </MemoryRouter>
      </LanguageProvider>
    </QueryClientProvider>,
  );
  expect(await screen.findByRole("heading", { name: "Pricing" })).toBeTruthy();
  expect(mocks.request).not.toHaveBeenCalled();
  expect(mocks.buyers).toHaveBeenCalled();
  expect(screen.getByRole("link", { name: "Pricing" }).getAttribute("href")).toContain(
    "orderNumber=QA",
  );
});

it("all commercial mutations explicitly disable transport automatic retries", async () => {
  const api =
    await vi.importActual<typeof import("@/api/customerPricing")>("@/api/customerPricing");
  mocks.request.mockResolvedValue({});
  const operation_id = "11111111-1111-4111-8111-111111111111";
  await api.executeCategory({ action: "create", body: { operation_id, code: "QA", name: "QA" } });
  await api.executeCategory({
    action: "edit",
    id: "3",
    body: { expected_version: 1, active: false },
  });
  await api.executeCategory({
    action: "assign",
    id: "7",
    body: { operation_id, category_id: null, expected_version: 0, reason: "Documented reason" },
  });
  expect(
    mocks.request.mock.calls.map(([path, options]) => [
      path,
      options.method,
      options.noAutomaticRetry,
    ]),
  ).toEqual([
    ["/admin/customer-categories", "POST", true],
    ["/admin/customer-categories/3", "PATCH", true],
    ["/admin/buyers/7/price-category", "PUT", true],
  ]);
});
