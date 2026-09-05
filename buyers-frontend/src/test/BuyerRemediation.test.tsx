import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BrowserRouter } from "react-router-dom";
import { LanguageProvider, QueryProvider, Toast, type PortalData } from "@alphatrade/shared";
import BuyerDashboard from "@/components/dashboard/buyer/BuyerDashboard";
const { getMyOrders } = vi.hoisted(() => ({ getMyOrders: vi.fn() }));
vi.mock("@/api/orders", () => ({ getMyOrders, getInvoicePdf: vi.fn() }));
const order = (status = "submitted") => ({
  id: "AT-1",
  date: "2026-09-01",
  amount: 999999,
  status,
  items: 1,
  invoice_available: false,
  invoice_generated_at: null,
});
const portal: PortalData = {
  products: [],
  categories: [],
  retention: [],
  userRetention: [],
  stats: null,
  orders: [order()],
};
function mount(data = portal, extra = {}) {
  return render(
    <BrowserRouter>
      <LanguageProvider>
        <QueryProvider>
          <BuyerDashboard
            user={{ name: "Buyer", role: "buyer" }}
            portalData={data}
            isFetching={false}
            setView={vi.fn()}
            setTrackingOrder={vi.fn()}
            businessContent={{} as never}
            {...extra}
          />
        </QueryProvider>
      </LanguageProvider>
    </BrowserRouter>,
  );
}
beforeEach(() => {
  getMyOrders.mockReset();
  window.history.replaceState(null, "", "/");
});
afterEach(cleanup);
describe("buyer UI remediation", () => {
  it.each([
    "submitted",
    "approved",
    "processing",
    "dispatched",
    "delivered",
    "cancelled",
    "rejected",
  ])("shows actual latest %s status without predicted progress", (status) => {
    mount({ ...portal, orders: [order(status)] });
    const latest = screen.getByText("Delivery progress").closest("section")!;
    expect(within(latest).getByRole("status").textContent?.toLowerCase()).toContain(status);
    expect(within(latest).queryByText(/tomorrow|packing|confirmed/i)).toBeNull();
  });
  it("uses summary spend instead of recent order amounts, and marks missing summary unavailable", () => {
    const view = mount({
      ...portal,
      spendingSummary: {
        periodStart: "2026-04-01",
        periodEnd: "2026-10-01",
        months: [{ month: "2026-04-01", total: 123.45 }],
        total: 123.45,
      },
    });
    expect(screen.getByRole("img").getAttribute("aria-label")).toContain("123.45");
    expect(screen.getByRole("table", { name: /monthly/i }).textContent).toContain("Apr");
    view.unmount();
    mount();
    expect(screen.getByRole("img").getAttribute("aria-label")).toBe("Unavailable");
  });
  it("fetches pages and server search, preserves unrelated URL state, and resets page on search", async () => {
    window.history.replaceState(
      null,
      "",
      "/?view=buyer&buyerSection=orders&category=Tea&buyerOrderPage=2",
    );
    getMyOrders.mockImplementation(async ({ page, search }) => ({
      orders: [{ ...order(), id: search ? "AT-FOUND" : `AT-PAGE-${page}` }],
      page,
      limit: 10,
      totalCount: 25,
      nextPage: page < 3 ? page + 1 : null,
    }));
    mount();
    expect(await screen.findByText("#AT-PAGE-2")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Go to page 3" }));
    expect(await screen.findByText("#AT-PAGE-3")).toBeTruthy();
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "FOUND" } });
    expect(await screen.findByText("#AT-FOUND")).toBeTruthy();
    expect(getMyOrders).toHaveBeenLastCalledWith({
      page: 1,
      search: "FOUND",
      signal: expect.any(AbortSignal),
    });
    expect(new URLSearchParams(window.location.search).get("category")).toBe("Tea");
    expect(new URLSearchParams(window.location.search).has("buyerOrderPage")).toBe(false);
    expect(screen.getByRole("link", { name: "My orders" }).getAttribute("aria-current")).toBe(
      "page",
    );
  });
  it("shows loading, then retry and search-specific empty recovery", async () => {
    window.history.replaceState(null, "", "/?buyerSection=orders&buyerOrderSearch=missing");
    let reject!: (error: Error) => void;
    getMyOrders.mockImplementationOnce(
      () =>
        new Promise((_, fail) => {
          reject = fail;
        }),
    );
    mount();
    expect(screen.getByRole("status").textContent).toContain("Loading");
    reject(new Error("offline"));
    expect(await screen.findByRole("alert")).toBeTruthy();
    getMyOrders.mockResolvedValue({ orders: [], page: 1, limit: 10, totalCount: 0 });
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("No orders match your search.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Clear search" }));
    expect(await screen.findByText("No orders submitted yet.")).toBeTruthy();
  });
  it("offers saved-product retry and avoids buyer order requests in support view", async () => {
    window.history.replaceState(null, "", "/?buyerSection=saved");
    const refetch = vi.fn();
    const view = mount(portal, {
      favoriteIds: [1],
      favoriteProductsError: true,
      favoriteProductsRefetch: refetch,
    });
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(refetch).toHaveBeenCalledOnce();
    view.unmount();
    window.history.replaceState(null, "", "/?buyerSection=orders");
    mount(portal, { user: { name: "Support", role: "super_admin" } });
    await waitFor(() => expect(screen.getByRole("link", { name: "My orders" })).toBeTruthy());
    expect(getMyOrders).not.toHaveBeenCalled();
  });
  it("offsets only opted-in toasts above the mobile navigation", () => {
    const view = render(<Toast message="Saved" aboveMobileNavigation />);
    expect(screen.getByRole("status").className).toContain("safe-area-inset-bottom");
    view.rerender(<Toast message="Saved" />);
    expect(screen.getByRole("status").className).not.toContain("safe-area-inset-bottom");
  });
});
