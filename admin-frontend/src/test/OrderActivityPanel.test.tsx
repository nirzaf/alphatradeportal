import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { LanguageProvider } from "@alphatrade/shared";
import { RequestError } from "@alphatrade/shared/api";

const mocks = vi.hoisted(() => ({
  principal: "staff-A",
  read: true,
  write: true,
  support: false,
  get: vi.fn(),
  post: vi.fn(),
  detail: vi.fn(),
}));
vi.mock("@alphatrade/shared", async (original) => ({
  ...(await original<typeof import("@alphatrade/shared")>()),
  useEffectiveAccess: () => ({
    principalKey: mocks.principal,
    state: "ready",
    data: { access_version: 1 },
    can: (key: string) =>
      key === "orders.read" ? mocks.read : key === "orders.manage" && mocks.write,
  }),
}));
vi.mock("@alphatrade/shared/auth", () => ({
  getAccessTokenClaims: () => (mocks.support ? { support_session_id: "synthetic-support" } : {}),
}));
// The physical-return domain has separate identity/query/dirty integration cases.
vi.mock("@/components/dashboard/orders/PhysicalReturnsPanel", () => ({ default: () => null }));
vi.mock("@/api/orderActivity", () => ({ getOrderActivity: mocks.get, postOrderNote: mocks.post }));
vi.mock("@/api/adminOrderDetail", () => ({
  getAdminOrder: mocks.detail,
  alterOrder: vi.fn(),
  approveOrder: vi.fn(),
  recordShipment: vi.fn(),
  rejectOrder: vi.fn(),
  updateFulfillment: vi.fn(),
  updateOrderStatus: vi.fn(),
}));
vi.mock("@/components/dashboard/sales/SalesAttributionPanel", () => ({ default: () => null }));
vi.mock("@/components/dashboard/sales/SalesAdjustmentsPanel", () => ({ default: () => null }));
import AdminOrderDetailModal from "@/components/dashboard/AdminOrderDetailModal";
import OrderActivityPanel from "@/components/dashboard/orders/OrderActivityPanel";
const clients: QueryClient[] = [];
function client() {
  const value = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  clients.push(value);
  return value;
}
function mount(cache = client(), fallback?: React.ReactNode) {
  return {
    cache,
    ...render(<OrderActivityPanel orderId={17} fallback={fallback} />, {
      wrapper: ({ children }) => (
        <QueryClientProvider client={cache}>
          <LanguageProvider>{children}</LanguageProvider>
        </QueryClientProvider>
      ),
    }),
  };
}
const row = {
  source_kind: "note",
  source_id: "1",
  created_at: "2026-10-29T12:00:00Z",
  action: "note_added",
  actor: {
    id: "2",
    display_name: "Synthetic operator",
    status: "active",
    name_provenance: "current_profile",
  },
  operator: null,
  reason: null,
  note: "Private original note",
  from_status: null,
  to_status: null,
};
const page = (rows = [row]) => ({ rows, total_count: rows.length, page: 1, limit: 25 });
beforeEach(() => {
  mocks.principal = "staff-A";
  mocks.read = true;
  mocks.write = true;
  mocks.support = false;
  mocks.get.mockReset().mockResolvedValue(page());
  mocks.post.mockReset().mockResolvedValue({ id: "2", replayed: false });
});
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((cache) => cache.clear());
  vi.restoreAllMocks();
});

describe("private order activity", () => {
  it("retains_exact_note_operation_after_lost_response", async () => {
    mocks.post.mockRejectedValueOnce(new RequestError("Synthetic network failure"));
    const view = mount();
    const input = await screen.findByLabelText("Private operational note");
    fireEvent.change(input, { target: { value: "  Fragile parcel  " } });
    fireEvent.click(screen.getByRole("button", { name: "Record note" }));
    await screen.findByRole("button", { name: "Retry same submission" });
    await waitFor(() => expect(mocks.post).toHaveBeenCalledTimes(1));
    const submitted = mocks.post.mock.calls[0][1];
    expect(submitted.body).toBe("Fragile parcel");
    expect((input as HTMLTextAreaElement).disabled).toBe(true);
    view.unmount();
    mount(view.cache);
    const reopened = await screen.findByLabelText("Private operational note");
    expect((reopened as HTMLTextAreaElement).value).toBe("  Fragile parcel  ");
    expect((reopened as HTMLTextAreaElement).disabled).toBe(true);
    fireEvent(window, new Event("online"));
    expect(mocks.post).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Retry same submission" }));
    await screen.findByText("Note recorded.");
    expect(mocks.post).toHaveBeenCalledTimes(2);
    expect(mocks.post.mock.calls[1][1]).toEqual(submitted);
  });

  it("clears_activity_on_principal_change", async () => {
    mocks.post.mockRejectedValue(new RequestError("Synthetic network failure"));
    const view = mount();
    await screen.findByText("Private original note");
    fireEvent.change(screen.getByLabelText("Private operational note"), {
      target: { value: "Private staff A draft" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Record note" }));
    await screen.findByRole("button", { name: "Retry same submission" });
    mocks.principal = "staff-B";
    mocks.get.mockReturnValue(new Promise(() => {}));
    view.rerender(<OrderActivityPanel orderId={17} />);
    expect(screen.queryByText("Private original note")).toBeNull();
    expect((screen.getByLabelText("Private operational note") as HTMLTextAreaElement).value).toBe(
      "",
    );
    expect(screen.queryByRole("button", { name: "Retry same submission" })).toBeNull();
    await waitFor(() =>
      expect(
        view.cache
          .getQueryCache()
          .getAll()
          .some((query) => JSON.stringify(query.queryKey).includes("staff-A")),
      ).toBe(false),
    );
  });

  it("renders_current_profile_provenance_and_escaped_note", async () => {
    mocks.get.mockResolvedValue(page([{ ...row, note: "<img src=x onerror=alert(1)>" }]));
    const view = mount();
    await screen.findByText("<img src=x onerror=alert(1)>");
    expect(screen.getByText(/current profile name/)).toBeTruthy();
    expect(view.container.querySelector("img")).toBeNull();
  });

  it("denied_note_editor_is_not_mounted", async () => {
    mocks.write = false;
    mount();
    await screen.findByText("Private original note");
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.queryByRole("button", { name: "Record note" })).toBeNull();
  });

  it("support sessions read activity without a note editor", async () => {
    mocks.support = true;
    mount();
    await screen.findByText("Private original note");
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("does not request activity without orders.read", () => {
    mocks.read = false;
    const view = mount();
    expect(mocks.get).not.toHaveBeenCalled();
    expect(view.container.textContent).toBe("");
  });

  it("keeps legacy history until the private projection loads", async () => {
    let resolve!: (value: ReturnType<typeof page>) => void;
    mocks.get.mockReturnValue(
      new Promise((value) => {
        resolve = value;
      }),
    );
    mount(undefined, <p>Legacy timeline</p>);
    expect(screen.getByText("Legacy timeline")).toBeTruthy();
    await act(async () => {
      resolve(page());
    });
    await screen.findByText("Private original note");
    expect(screen.queryByText("Legacy timeline")).toBeNull();
  });

  it("hides cached activity and draft after an authorization error", async () => {
    mocks.post.mockRejectedValue(new RequestError("Forbidden", 403));
    mount();
    await screen.findByText("Private original note");
    fireEvent.change(screen.getByLabelText("Private operational note"), {
      target: { value: "Denied private draft" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Record note" }));
    await waitFor(() => expect(screen.queryByRole("textbox")).toBeNull());
    expect(screen.queryByText("Private original note")).toBeNull();
  });

  it("discards only after confirmation and refreshes this order", async () => {
    mocks.post.mockRejectedValue(new RequestError("Network"));
    const view = mount();
    const invalidate = vi.spyOn(view.cache, "invalidateQueries");
    fireEvent.change(await screen.findByLabelText("Private operational note"), {
      target: { value: "Confirm discard" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Record note" }));
    await screen.findByRole("button", { name: "Retry same submission" });
    fireEvent.click(screen.getByRole("button", { name: "Discard changes" }));
    await screen.findByRole("dialog");
    fireEvent.click(screen.getAllByRole("button", { name: "Discard changes" }).at(-1)!);
    await waitFor(() =>
      expect((screen.getByLabelText("Private operational note") as HTMLTextAreaElement).value).toBe(
        "",
      ),
    );
    expect(invalidate).toHaveBeenCalledWith({
      queryKey: expect.arrayContaining(["admin", "orderActivity", 17]),
    });
    expect(mocks.post).toHaveBeenCalledTimes(1);
  });
  it("ignores a late command response after identity changes", async () => {
    let finish!: (value: unknown) => void;
    mocks.post.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    const view = mount();
    fireEvent.change(await screen.findByLabelText("Private operational note"), {
      target: { value: "Old identity pending" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Record note" }));
    await waitFor(() => expect(mocks.post).toHaveBeenCalledTimes(1));
    const oldSignal = mocks.post.mock.calls[0][2] as AbortSignal;
    mocks.principal = "staff-B";
    mocks.get.mockResolvedValue(page([]));
    view.rerender(<OrderActivityPanel orderId={17} />);
    await screen.findByText("No recorded activity.");
    expect(oldSignal.aborted).toBe(true);
    fireEvent.change(screen.getByLabelText("Private operational note"), {
      target: { value: "New identity draft" },
    });
    await act(async () => finish({ id: "99", replayed: false }));
    expect((screen.getByLabelText("Private operational note") as HTMLTextAreaElement).value).toBe(
      "New identity draft",
    );
    expect(screen.queryByText("Note recorded.")).toBeNull();
  });

  it("paginates reads without submitting a draft", async () => {
    mocks.get.mockImplementation((_id: number, requested: number) =>
      Promise.resolve({
        ...page([{ ...row, note: `Activity page ${requested}` }]),
        total_count: 31,
        page: requested,
      }),
    );
    mount();
    await screen.findByText("Activity page 1");
    fireEvent.change(screen.getByLabelText("Private operational note"), {
      target: { value: "Keep this draft" },
    });
    fireEvent.click(screen.getByRole("button", { name: /^Next$/ }));
    await screen.findByText("Activity page 2");
    expect((screen.getByLabelText("Private operational note") as HTMLTextAreaElement).value).toBe(
      "Keep this draft",
    );
    expect(mocks.post).not.toHaveBeenCalled();
  });
  it("propagates_note_dirty_state_through_the_actual_order_dialog", async () => {
    mocks.detail.mockResolvedValue({
      id: 17,
      order_number: "AT-SYNTHETIC-17",
      status: "delivered",
      total: 0,
      created_at: "2026-10-29T12:00:00Z",
      items: [],
      history: [],
    });
    const dirty = vi.fn();
    const cache = client();
    render(
      <QueryClientProvider client={cache}>
        <LanguageProvider>
          <AdminOrderDetailModal
            orderId={17}
            onClose={vi.fn()}
            onMutated={vi.fn()}
            onDirtyChange={dirty}
          />
        </LanguageProvider>
      </QueryClientProvider>,
    );
    const input = await screen.findByLabelText("Private operational note");
    fireEvent.change(input, { target: { value: "Handle with care" } });
    await waitFor(() => expect(dirty).toHaveBeenLastCalledWith(true));
    fireEvent.click(screen.getByRole("button", { name: "Record note" }));
    await screen.findByText("Note recorded.");
    await waitFor(() => expect(dirty).toHaveBeenLastCalledWith(false));
    expect(document.activeElement).toBe(input);
    expect(mocks.detail).toHaveBeenCalledTimes(1);
    expect(mocks.post).toHaveBeenCalledTimes(1);
  });

  it("counts_unicode_codepoints_at_the_server_note_boundary", async () => {
    mount();
    const input = await screen.findByLabelText("Private operational note");
    fireEvent.change(input, { target: { value: "😀".repeat(2001) } });
    expect(screen.getByRole("button", { name: "Record note" }).hasAttribute("disabled")).toBe(true);
    expect(input.getAttribute("aria-invalid")).toBe("true");
    fireEvent.change(input, { target: { value: "😀".repeat(2000) } });
    fireEvent.click(screen.getByRole("button", { name: "Record note" }));
    await waitFor(() => expect(mocks.post).toHaveBeenCalledTimes(1));
    expect(mocks.post.mock.calls[0][1].body).toBe("😀".repeat(2000));
  });
});
