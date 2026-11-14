import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "@alphatrade/shared";
import { RequestError } from "@alphatrade/shared/api";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, useLocation, useNavigate } from "react-router-dom";
const mocks = vi.hoisted(() => ({
  permissions: new Set(["reports.read"]),
  principal: "a",
  support: false,
  getSales: vi.fn(),
  getSalesOrders: vi.fn(),
  getSalesOptions: vi.fn(),
  getTargets: vi.fn(),
  exportSales: vi.fn(),
  createTarget: vi.fn(),
  patchTarget: vi.fn(),
  getTarget: vi.fn(),
}));
vi.mock("@alphatrade/shared", async (original) => ({
  ...(await original<typeof import("@alphatrade/shared")>()),
  useEffectiveAccess: () => ({
    principalKey: mocks.principal,
    data: { permissions: [...mocks.permissions] },
    state: "ready",
    can: (p: string) => mocks.permissions.has(p),
    canAll: (...p: string[]) => p.every((v) => mocks.permissions.has(v)),
  }),
}));
vi.mock("@alphatrade/shared/auth", () => ({
  getAccessTokenClaims: () => ({ support_session_id: mocks.support ? "support" : undefined }),
}));
vi.mock("@/api/sales", () => mocks);
import SalesSection from "@/components/dashboard/sales/SalesSection";
import { MetricProgress } from "@/components/dashboard/sales/TargetsTab";
import type { SalesReport, TargetMetric } from "@/api/sales";
const coverage = {
  value_complete: true,
  quantity_complete: true,
  unknown_fulfillment_line_count: 0,
  unknown_piece_composition_line_count: 0,
  undated_delivered_order_count: 0,
  duplicate_delivery_history_order_count: 0,
  historical_unassigned_order_count: 0,
};
const metrics = {
  order_count: 2,
  delivered_order_count: 2,
  ordered_value: null,
  commercial_order_value: null,
  ordered_selling_units: null,
  delivered_value: "300.00",
  value_reductions: "100.00",
  net_sales_value: "200.00",
  known_net_sales_value: "200.00",
  net_base_pieces: "14",
  known_net_base_pieces: "14",
};
const fixture: SalesReport = {
  restatement_policy: "current_restatement_of_delivery_cohort",
  basis: "delivered_sales",
  as_of_utc: "2026-10-29T12:00:00Z",
  currency: "LKR",
  period: {
    date_from: "2026-10-01",
    date_to: "2026-10-31",
    timezone: "Asia/Colombo",
    start_utc: "2026-09-30T18:30:00Z",
    end_exclusive_utc: "2026-10-31T18:30:00Z",
  },
  summary: metrics,
  coverage,
  rows: [
    {
      ...metrics,
      sales_owner_id: 17,
      staff_name: "Example Staff A",
      account_status: "active",
      coverage,
    },
  ],
  page: 1,
  limit: 25,
  total_count: 1,
};
const clients: QueryClient[] = [];
function FixtureNav() {
  const location = useLocation();
  const navigate = useNavigate();
  return (
    <>
      <output data-testid="query">{location.search}</output>
      <button
        onClick={() =>
          navigate(
            "?section=sales&salesBasis=order_activity&salesOwner=19&salesCurrency=USD&salesFrom=2025-01-01&salesTo=2025-01-31&salesStatus=approved",
          )
        }
      >
        Switch owner
      </button>
    </>
  );
}
function renderSection(initialEntry = "/?section=sales") {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(client);
  return render(
    <QueryClientProvider client={client}>
      <LanguageProvider>
        <MemoryRouter initialEntries={[initialEntry]}>
          <FixtureNav />
          <SalesSection onOpenOrder={vi.fn()} />
        </MemoryRouter>
      </LanguageProvider>
    </QueryClientProvider>,
  );
}
afterEach(() => {
  cleanup();
  clients.forEach((c) => c.clear());
  clients.length = 0;
  vi.clearAllMocks();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
beforeEach(() => {
  mocks.permissions = new Set(["reports.read"]);
  mocks.principal = "a";
  mocks.support = false;
  mocks.getSales.mockResolvedValue(fixture);
  mocks.getSalesOptions.mockResolvedValue({
    staff: [
      { id: 17, display_name: "Example Staff A", account_status: "active", assignable: true },
    ],
    segments: [],
    page: 1,
    limit: 25,
    staff_total_count: 1,
    segment_total_count: 0,
  });
  mocks.getTargets.mockResolvedValue({
    rows: [],
    page: 1,
    limit: 25,
    total_count: 0,
    as_of_utc: fixture.as_of_utc,
  });
});
describe("sales permission and response states", () => {
  it("shows only period validation without requesting a report or scoped options for invalid dates", async () => {
    mocks.permissions.add("reports.export");
    mocks.getSalesOptions.mockImplementation((_search, _page, _signal, context) =>
      context
        ? Promise.reject(new Error("invalid scoped period"))
        : Promise.resolve({
            staff: [],
            segments: [],
            page: 1,
            limit: 25,
            staff_total_count: 0,
            segment_total_count: 0,
          }),
    );
    renderSection("/?section=sales&salesFrom=2026-11-01&salesTo=2026-10-31");
    await waitFor(() =>
      expect(screen.getByRole("combobox", { name: "Credited salesperson" })).toHaveProperty(
        "disabled",
        false,
      ),
    );
    expect(screen.getByRole("alert").textContent).toBe(
      "Use valid paired dates in order, up to 366 days.",
    );
    expect(mocks.getSales).not.toHaveBeenCalled();
    // The independent staff-label lookup stays available; scoped segment facts do not run.
    expect(mocks.getSalesOptions.mock.calls.filter((call) => call[3] !== undefined)).toHaveLength(
      0,
    );
    expect(screen.queryByText("Sales data unavailable. Try refreshing.")).toBeNull();
    expect(screen.getByRole("button", { name: "Refresh" })).toHaveProperty("disabled", true);
    expect(screen.getByRole("button", { name: "Export CSV" })).toHaveProperty("disabled", true);
  });

  it("renders report-only aggregates without order fetches, export or write controls", async () => {
    renderSection();
    await screen.findAllByText("Example Staff A");
    expect(screen.getAllByText("LKR 200.00").length).toBeGreaterThan(0);
    expect(mocks.getSalesOrders).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Export CSV" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Orders" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Targets" }));
    await screen.findByText("Not configured for this period.");
    expect(screen.queryByRole("button", { name: "Create target" })).toBeNull();
  });
  it("keeps unknown independent of money and exposes a visible coverage warning", async () => {
    mocks.getSales.mockResolvedValue({
      ...fixture,
      coverage: { ...coverage, quantity_complete: false },
      summary: { ...metrics, net_base_pieces: null },
      rows: [],
    });
    renderSection();
    await screen.findByText("Incomplete data. Unknown values are not zero.");
    expect(screen.getByText("LKR 200.00")).toBeTruthy();
    expect(screen.getByText("—")).toBeTruthy();
  });
  it("preserves last success on refresh failure with its timestamp", async () => {
    renderSection();
    await screen.findAllByText("LKR 200.00");
    mocks.getSales.mockRejectedValue(new Error("offline"));
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    await screen.findByText(/Refresh failed.*2026-10-29T12:00:00Z/);
    expect(screen.getAllByText("LKR 200.00").length).toBeGreaterThan(0);
  });
  it("associates an API date rejection with the filters and distinguishes a later empty report", async () => {
    mocks.getSales.mockRejectedValueOnce(
      new RequestError("Private date diagnostic", 422, "VALIDATION_ERROR", {
        errors: [{ field: "query.date_from" }],
      }),
    );
    renderSection();
    const validation = await screen.findByRole("alert");
    expect(validation.textContent).toBe("Use valid paired dates in order, up to 366 days.");
    expect(document.querySelector('input[type="date"]')?.getAttribute("aria-describedby")).toBe(
      validation.id,
    );
    expect(screen.queryByText("No matching sales records.")).toBeNull();
    expect(screen.queryByText(/Private date diagnostic/)).toBeNull();
    mocks.getSales.mockResolvedValue({ ...fixture, rows: [], total_count: 0 });
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    await screen.findByText("No matching sales records.");
    expect(screen.queryByRole("alert")).toBeNull();
  });
  it("lets an operator retry a failed order report without showing an empty result first", async () => {
    mocks.permissions.add("orders.read");
    mocks.getSalesOrders
      .mockRejectedValueOnce(new Error("Network error"))
      .mockResolvedValueOnce({ ...fixture, rows: [], total_count: 0 });
    renderSection("/?section=sales&salesDrillOwner=17");
    const dialog = within(await screen.findByRole("dialog", { name: "Orders" }));
    await dialog.findByText("Sales data unavailable. Try refreshing.");
    expect(dialog.queryByText("No matching sales records.")).toBeNull();
    fireEvent.click(dialog.getByRole("button", { name: "Refresh" }));
    await dialog.findByText("No matching sales records.");
    expect(dialog.queryByRole("alert")).toBeNull();
  });
  it("removes report data immediately when permission is lost", async () => {
    const view = renderSection();
    await screen.findAllByText("LKR 200.00");
    mocks.permissions.clear();
    view.rerender(
      <QueryClientProvider client={clients[0]}>
        <LanguageProvider>
          <MemoryRouter>
            <SalesSection onOpenOrder={vi.fn()} />
          </MemoryRouter>
        </LanguageProvider>
      </QueryClientProvider>,
    );
    expect(screen.queryByText("LKR 200.00")).toBeNull();
  });
  it("refetches scoped segment options when period, currency and owner change", async () => {
    renderSection();
    await screen.findAllByText("LKR 200.00");
    const before = mocks.getSalesOptions.mock.calls.filter((call) => call.length === 4).length;
    fireEvent.click(screen.getByRole("button", { name: "Switch owner" }));
    await waitFor(() =>
      expect(
        mocks.getSalesOptions.mock.calls.filter((call) => call.length === 4).length,
      ).toBeGreaterThan(before),
    );
    expect(
      mocks.getSalesOptions.mock.calls.filter((call) => call.length === 4).at(-1)![3],
    ).toMatchObject({
      basis: "order_activity",
      date_from: "2025-01-01",
      date_to: "2025-01-31",
      currency: "USD",
      sales_owner_id: 19,
      status: ["approved"],
    });
  });
  it("does not let a delayed old filter replace the current result", async () => {
    let resolveOld!: (v: SalesReport) => void;
    mocks.getSales
      .mockImplementationOnce(
        () =>
          new Promise<SalesReport>((resolve) => {
            resolveOld = resolve;
          }),
      )
      .mockResolvedValue({ ...fixture, rows: [{ ...fixture.rows[0], staff_name: "New owner" }] });
    renderSection();
    await waitFor(() => expect(mocks.getSales).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole("button", { name: "Switch owner" }));
    await screen.findAllByText("New owner");
    await act(async () =>
      resolveOld({ ...fixture, rows: [{ ...fixture.rows[0], staff_name: "Stale secret" }] }),
    );
    expect(screen.queryByText("Stale secret")).toBeNull();
    expect(mocks.getSales.mock.calls[0][1].aborted).toBe(true);
  });
  it("blocks support-session exports and mutations even with capabilities", async () => {
    mocks.permissions.add("reports.export");
    mocks.permissions.add("sales.targets.manage");
    mocks.support = true;
    renderSection();
    await screen.findAllByText("LKR 200.00");
    expect(screen.queryByRole("button", { name: "Export CSV" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Targets" }));
    await screen.findByText("Not configured for this period.");
    expect(screen.queryByRole("button", { name: "Create target" })).toBeNull();
  });
  it("discards an in-flight file after filter changes", async () => {
    let resolveFile!: (v: { blob: Blob; filename: string }) => void;
    mocks.permissions.add("reports.export");
    mocks.exportSales.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveFile = resolve;
        }),
    );
    const create = vi.fn();
    vi.stubGlobal(
      "URL",
      class extends URL {
        static createObjectURL = create;
        static revokeObjectURL = vi.fn();
      },
    );
    renderSection();
    await screen.findAllByText("LKR 200.00");
    fireEvent.click(screen.getByRole("button", { name: "Export CSV" }));
    await waitFor(() => expect(mocks.exportSales).toHaveBeenCalled());
    fireEvent.click(screen.getByRole("button", { name: "Switch owner" }));
    await act(async () => resolveFile({ blob: new Blob(["secret"]), filename: "sales.csv" }));
    expect(create).not.toHaveBeenCalled();
    expect(mocks.exportSales.mock.calls[0][2].aborted).toBe(true);
  });
  it.each([
    [413, "REPORT_EXPORT_TOO_LARGE", /exceeds 10,000 rows or 8 MiB/],
    [403, "INSUFFICIENT_PERMISSION", /check your sales export permissions/i],
    [422, "REPORT_PERIOD_TOO_LARGE", /valid paired dates/],
    [422, "REPORT_FILTER_INVALID", /report filters were rejected/i],
    [0, null, /sales CSV could not be retrieved/i],
  ])("shows export-specific recovery for HTTP %s (%s)", async (status, code, message) => {
    mocks.permissions.add("reports.export");
    mocks.exportSales.mockRejectedValueOnce(new RequestError("Private failure", status, code));
    renderSection();
    fireEvent.click(screen.getByRole("button", { name: "Export CSV" }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toMatch(message);
    expect(screen.queryByText(/private failure|outcome is unconfirmed/i)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Switch owner" }));
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  });
  it("cancels the old projection and lets a new download run while it settles", async () => {
    let rejectOld!: (error: Error) => void;
    let rejectCurrent!: (error: Error) => void;
    mocks.permissions = new Set(["reports.read", "reports.export", "orders.read"]);
    mocks.exportSales
      .mockImplementationOnce(() => new Promise((_resolve, reject) => (rejectOld = reject)))
      .mockImplementationOnce(() => new Promise((_resolve, reject) => (rejectCurrent = reject)));
    renderSection();
    fireEvent.click(screen.getByRole("button", { name: "Export CSV" }));
    const first = mocks.exportSales.mock.calls[0][2];
    fireEvent.change(screen.getByLabelText("Export projection"), { target: { value: "orders" } });
    await waitFor(() => expect(first.aborted).toBe(true));
    fireEvent.click(screen.getByRole("button", { name: "Export CSV" }));
    expect(mocks.exportSales.mock.calls[1][1]).toBe("orders");
    await act(async () => rejectOld(new Error("obsolete")));
    expect(screen.getByRole("button", { name: "Cancel" })).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(mocks.exportSales.mock.calls[1][2].aborted).toBe(true);
    await act(async () => rejectCurrent(new Error("cancelled")));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByRole("button", { name: "Export CSV" })).toBeTruthy();
  });
  it("releases a downloaded blob even when the browser cannot start saving it", async () => {
    mocks.permissions.add("reports.export");
    const blob = new Blob(["synthetic report"]);
    mocks.exportSales.mockResolvedValueOnce({ blob, filename: "sales.csv" });
    const create = vi.fn(() => "blob:synthetic-sales");
    const revoke = vi.fn();
    vi.stubGlobal(
      "URL",
      class extends URL {
        static createObjectURL = create;
        static revokeObjectURL = revoke;
      },
    );
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementationOnce(() => {
      throw new Error("Browser rejected download");
    });
    renderSection();
    fireEvent.click(screen.getByRole("button", { name: "Export CSV" }));
    await screen.findByText(
      "The sales CSV was retrieved, but the browser could not start the download.",
    );
    expect(create).toHaveBeenCalledWith(blob);
    expect(document.querySelector('a[download="sales.csv"]')).toBeNull();
    await waitFor(() => expect(revoke).toHaveBeenCalledWith("blob:synthetic-sales"));
  });
});
describe("textual exact target progress", () => {
  it("keeps excess visible and caps only the accessible visual bar", () => {
    const m: TargetMetric = {
      unit: "base_pieces",
      target: "20",
      achieved: "26",
      known_achieved: "26",
      remaining: "0",
      exceeded: "6",
      percent: "130.00",
      visual_percent: "100.00",
      complete: true,
    };
    render(
      <LanguageProvider>
        <MetricProgress metric={m} label="Piece goal" />
      </LanguageProvider>,
    );
    expect(screen.getByText("130.00%")).toBeTruthy();
    expect(screen.getByRole("progressbar").getAttribute("value")).toBe("100");
    expect(screen.getByText(/Exceeded: 6/)).toBeTruthy();
  });
});
