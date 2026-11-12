import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BrowserRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { CartProvider } from "@/contexts/CartContext";
import { LanguageProvider, QueryProvider, Toast, type PortalData } from "@alphatrade/shared";
import BuyerDashboard from "@/components/dashboard/buyer/BuyerDashboard";
import * as buyerFeatures from "@/api/buyerFeatures";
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
function mount(data = portal, extra = {}, queryClient?: QueryClient) {
  const dashboard = (props: typeof extra) => (
    <CartProvider products={data.products}>
      <BuyerDashboard
        user={{ name: "Buyer", role: "buyer" }}
        portalData={data}
        isFetching={false}
        setTrackingOrder={vi.fn()}
        businessContent={{} as never}
        {...props}
      />
    </CartProvider>
  );
  const view = (props: typeof extra) => (
    <BrowserRouter>
      <LanguageProvider>
        {queryClient ? (
          <QueryClientProvider client={queryClient}>{dashboard(props)}</QueryClientProvider>
        ) : (
          <QueryProvider>{dashboard(props)}</QueryProvider>
        )}
      </LanguageProvider>
    </BrowserRouter>
  );
  const result = render(view(extra));
  return { ...result, updateDashboard: (props: typeof extra) => result.rerender(view(props)) };
}
const preferenceValues: buyerFeatures.BuyerNotificationPreferences = {
  promotionalInApp: true,
  promotionalEmail: false,
  promotionalSms: false,
  stockAlertInApp: true,
  stockAlertEmail: false,
  stockAlertSms: false,
  orderUpdateInApp: true,
  orderUpdateEmail: true,
  orderUpdateSms: false,
};
beforeEach(() => {
  getMyOrders.mockReset();
  window.history.replaceState(null, "", "/");
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
describe("buyer UI remediation", () => {
  it("reserves disabled preference controls while loading and supports load recovery", async () => {
    vi.spyOn(buyerFeatures, "getBuyerNotificationPreferences")
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValue({
        promotionalInApp: true,
        promotionalEmail: false,
        promotionalSms: false,
        stockAlertInApp: true,
        stockAlertEmail: false,
        stockAlertSms: false,
        orderUpdateInApp: true,
        orderUpdateEmail: true,
        orderUpdateSms: true,
      });
    mount(portal, { user: { id: 1, name: "Buyer", role: "buyer" } });
    const preferencesSummary = screen.getByText("Notification preferences", {
      selector: "summary",
    });
    const preferences = preferencesSummary.closest("details")!;
    expect(preferences.open).toBe(false);
    fireEvent.click(preferencesSummary);
    expect(preferences.open).toBe(true);
    expect(within(preferences).getAllByRole("checkbox")).toHaveLength(9);
    expect(
      within(preferences)
        .getByRole("button", { name: "Save preferences" })
        .hasAttribute("disabled"),
    ).toBe(true);
    fireEvent.click(await within(preferences).findByRole("button", { name: "Try again" }));
    await waitFor(() =>
      expect(
        within(preferences)
          .getByRole("button", { name: "Save preferences" })
          .hasAttribute("disabled"),
      ).toBe(false),
    );
    expect(buyerFeatures.getBuyerNotificationPreferences).toHaveBeenCalledTimes(2);
  });
  it("saves the selected order update channels", async () => {
    const preferences = {
      promotionalInApp: true,
      promotionalEmail: false,
      promotionalSms: false,
      stockAlertInApp: true,
      stockAlertEmail: false,
      stockAlertSms: false,
      orderUpdateInApp: true,
      orderUpdateEmail: true,
      orderUpdateSms: false,
    };
    vi.spyOn(buyerFeatures, "getBuyerNotificationPreferences").mockResolvedValue(preferences);
    const save = vi
      .spyOn(buyerFeatures, "patchBuyerNotificationPreferences")
      .mockImplementation(async (values) => ({ ...preferences, ...values }));
    mount(portal, { user: { id: 1, name: "Buyer", role: "buyer" } });

    await screen.findAllByRole("checkbox");
    const orderUpdates = screen.getAllByRole("group").at(-1)!;
    const email = within(orderUpdates).getByRole("checkbox", { name: "Email" });
    expect((email as HTMLInputElement).checked).toBe(true);
    fireEvent.click(email);
    fireEvent.click(screen.getByRole("button", { name: "Save preferences" }));

    await waitFor(() =>
      expect(save).toHaveBeenCalledWith({ ...preferences, orderUpdateEmail: false }),
    );
  });
  it("restores confirmed preferences after a rejected write without replaying it", async () => {
    vi.spyOn(buyerFeatures, "getBuyerNotificationPreferences").mockResolvedValue(preferenceValues);
    const save = vi
      .spyOn(buyerFeatures, "patchBuyerNotificationPreferences")
      .mockRejectedValueOnce(new Error("offline"));
    mount(portal, { user: { id: 1, name: "Buyer", role: "buyer" } });
    const email = within(screen.getAllByRole("group").at(-1)!).getByRole("checkbox", {
      name: "Email",
    });
    await waitFor(() => expect(email).toHaveProperty("checked", true));
    fireEvent.click(email);
    expect(email).toHaveProperty("checked", false);
    fireEvent.click(screen.getByRole("button", { name: "Save preferences" }));
    await screen.findByText(/last confirmed notification preferences are shown/);
    expect(email).toHaveProperty("checked", true);
    expect(save).toHaveBeenCalledOnce();
  });
  it.each([true, false])(
    "ignores a previous Buyer's late save (rejected: %s)",
    async (rejected) => {
      vi.spyOn(buyerFeatures, "getBuyerNotificationPreferences")
        .mockResolvedValueOnce(preferenceValues)
        .mockResolvedValueOnce({ ...preferenceValues, orderUpdateEmail: false });
      let completeSave!: () => void;
      const save = vi
        .spyOn(buyerFeatures, "patchBuyerNotificationPreferences")
        .mockImplementationOnce(
          () =>
            new Promise((resolve, reject) => {
              completeSave = () =>
                rejected ? reject(new Error("offline")) : resolve(preferenceValues);
            }),
        );
      const view = mount(portal, { user: { id: 1, name: "Buyer", role: "buyer" } });
      const button = () => screen.getByRole("button", { name: "Save preferences" });
      await waitFor(() => expect(button()).toHaveProperty("disabled", false));
      fireEvent.click(button());
      expect(save).toHaveBeenCalledOnce();
      view.updateDashboard({ user: { id: 2, name: "Other buyer", role: "buyer" } });
      await waitFor(() => expect(button()).toHaveProperty("disabled", false));
      await act(async () => completeSave());
      const email = within(screen.getAllByRole("group").at(-1)!).getByRole("checkbox", {
        name: "Email",
      });
      expect(email).toHaveProperty("checked", false);
      expect(screen.queryByText(/last confirmed notification preferences are shown/)).toBeNull();
      expect(screen.queryByText("Notification preferences saved.")).toBeNull();
    },
  );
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
  it("uses native links for secondary destinations and preserves URL state", () => {
    window.history.replaceState(
      null,
      "",
      "/?view=buyer&buyerSection=overview&keep=1&q=tea&category=Tea&buyerOrder=AT-1",
    );
    mount();

    const orderActions = screen.getByRole("navigation", { name: "Order actions" });
    const ordersLink = within(orderActions).getByRole("link", { name: "View all orders" });
    const ordersSearch = new URL(ordersLink.getAttribute("href")!, window.location.href)
      .searchParams;
    expect(ordersLink.tagName).toBe("A");
    expect(ordersSearch.get("view")).toBe("buyer");
    expect(ordersSearch.get("buyerSection")).toBe("orders");
    expect(ordersSearch.get("keep")).toBe("1");
    expect(ordersSearch.get("q")).toBe("tea");

    const createOrderLink = screen.getByRole("link", { name: /^Create new order$/ });
    const catalogSearch = new URL(createOrderLink.getAttribute("href")!, window.location.href)
      .searchParams;
    expect(createOrderLink.tagName).toBe("A");
    expect(catalogSearch.get("view")).toBeNull();
    expect(catalogSearch.get("buyerSection")).toBeNull();
    expect(catalogSearch.get("buyerOrder")).toBeNull();
    expect(catalogSearch.get("keep")).toBe("1");
    expect(catalogSearch.get("q")).toBe("tea");
    expect(catalogSearch.get("category")).toBe("Tea");
  });
  it.each(["saved"] as const)("uses a native catalog link from the empty %s state", (section) => {
    window.history.replaceState(
      null,
      "",
      `/?view=buyer&buyerSection=${section}&keep=1&buyerOrder=AT-1`,
    );
    mount();

    const browseCatalog = screen.getByRole("link", { name: /^Browse catalog$/ });
    const catalogSearch = new URL(browseCatalog.getAttribute("href")!, window.location.href)
      .searchParams;
    expect(browseCatalog.tagName).toBe("A");
    expect(browseCatalog.className).toContain("inline-flex");
    expect(browseCatalog.className).toContain("items-center");
    expect(browseCatalog.className).toContain("justify-center");
    expect(catalogSearch.get("view")).toBeNull();
    expect(catalogSearch.get("buyerSection")).toBeNull();
    expect(catalogSearch.get("buyerOrder")).toBeNull();
    expect(catalogSearch.get("keep")).toBe("1");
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
  it("allows next-page navigation while the current page refreshes in the background", async () => {
    window.history.replaceState(
      null,
      "",
      "/?view=buyer&buyerSection=orders&buyerOrderPage=2&keep=1",
    );
    let finishBackgroundRefresh!: (result: {
      orders: ReturnType<typeof order>[];
      page: number;
      limit: number;
      totalCount: number;
    }) => void;
    getMyOrders
      .mockResolvedValueOnce({
        orders: [{ ...order(), id: "AT-PAGE-2" }],
        page: 2,
        limit: 10,
        totalCount: 25,
      })
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finishBackgroundRefresh = resolve;
          }),
      )
      .mockImplementation(async ({ page }) => ({
        orders: [{ ...order(), id: `AT-PAGE-${page}` }],
        page,
        limit: 10,
        totalCount: 25,
      }));
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: 0, refetchOnWindowFocus: false } },
    });
    mount(portal, {}, queryClient);

    expect(await screen.findByText("#AT-PAGE-2")).toBeTruthy();
    fireEvent.click(screen.getByRole("link", { name: "Saved products" }));
    fireEvent.click(screen.getByRole("link", { name: "My orders" }));
    await waitFor(() => expect(getMyOrders).toHaveBeenCalledTimes(2));

    const nextPage = screen.getByRole("button", { name: "Next" });
    expect((nextPage as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(nextPage);
    expect(await screen.findByText("#AT-PAGE-3")).toBeTruthy();
    finishBackgroundRefresh({
      orders: [{ ...order(), id: "AT-PAGE-2" }],
      page: 2,
      limit: 10,
      totalCount: 25,
    });
    expect(new URLSearchParams(window.location.search).get("buyerOrderPage")).toBe("3");
    expect(new URLSearchParams(window.location.search).get("keep")).toBe("1");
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
