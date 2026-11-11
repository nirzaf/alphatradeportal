import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider, type AdminRetentionData, type PortalData } from "@alphatrade/shared";

const activityHook = vi.hoisted(() => ({ useAdminBuyerOrderingActivity: vi.fn() }));

vi.mock("@/hooks/useAdminData", () => ({
  useAdminBuyerOrderingActivity: activityHook.useAdminBuyerOrderingActivity,
}));

import OverviewSection from "@/components/dashboard/OverviewSection";

const portalData: PortalData = {
  stats: {
    activeBuyers: 7,
    pendingBuyers: 1,
    totalOrders: 3,
    grossOrderValue: 483600,
    totalProducts: 12,
    inStockProducts: 10,
    submittedOrders: 2,
    inventoryEnabled: true,
  },
  products: [],
  categories: [],
  retention: [],
  userRetention: [],
  orders: [],
};

const buyerActivity: AdminRetentionData = {
  retention: [],
  users: [
    {
      id: 7,
      business: "Sample Shop",
      contact: "Sam Buyer",
      status: "active",
      lastActive: null,
      lastActiveAt: null,
      lastOrderAt: "2026-10-19T12:00:00Z",
      orders: 2,
      retention7: 0,
      retention30: 0,
      retention90: 0,
      orders7: 1,
      orders30: 2,
      orders90: 2,
    },
  ],
  activitySummary: {
    asOfUtc: "2026-10-20T12:00:00Z",
    buyersOrdered7: 1,
    buyersOrdered30: 1,
    buyersOrdered90: 1,
  },
  page: 1,
  limit: 20,
  totalCount: 1,
};

const lastSuccessfulFetchAt = Date.parse("2026-10-20T12:15:00Z");

type OverviewOverrides = Partial<{
  portalData: PortalData;
  initialLoading: boolean;
  refreshing: boolean;
  summaryError: boolean;
  summaryAccessDenied: boolean;
  summaryRequestId: string;
  lastSuccessfulFetchAt: number | null;
  buyerActivity: AdminRetentionData | undefined;
  buyerActivityLoading: boolean;
  buyerActivityRefreshing: boolean;
  buyerActivityError: boolean;
  buyerActivityLastSuccessfulFetchAt: number | null;
  onRefresh: () => void | Promise<void>;
  onBuyerActivityRetry: () => void;
}>;

const renderOverview = (overrides: OverviewOverrides = {}) => {
  const onRefresh = vi.fn();
  const onBuyerActivityRetry = vi.fn();
  const props = {
    portalData,
    initialLoading: false,
    refreshing: false,
    summaryError: false,
    lastSuccessfulFetchAt,
    buyerActivity,
    buyerActivityLoading: false,
    buyerActivityRefreshing: false,
    buyerActivityError: false,
    buyerActivityLastSuccessfulFetchAt: lastSuccessfulFetchAt,
    onBuyerActivityRetry,
    onRefresh,
    onOpenBuyers: vi.fn(),
    onOpenSubmittedOrders: vi.fn(),
    ...overrides,
  };

  const {
    buyerActivity: data,
    buyerActivityLoading: isPending,
    buyerActivityRefreshing,
    buyerActivityError,
    buyerActivityLastSuccessfulFetchAt: dataUpdatedAt,
    onBuyerActivityRetry: retryBuyerActivity,
    ...overviewProps
  } = props;
  activityHook.useAdminBuyerOrderingActivity.mockReturnValue({
    data,
    isPending,
    isFetching: isPending || buyerActivityRefreshing,
    error: buyerActivityError ? new Error("Buyer activity request failed") : null,
    dataUpdatedAt: dataUpdatedAt ?? 0,
    refetch: retryBuyerActivity,
  });

  const view = render(
    <LanguageProvider fixedLanguage="en">
      <OverviewSection {...overviewProps} buyerActivityEnabled />
    </LanguageProvider>,
  );
  return { ...view, props };
};

afterEach(() => cleanup());

describe("Admin dashboard overview", () => {
  it("keeps a single compact KPI label per mobile row and has a separate desktop layout", () => {
    const { container } = renderOverview();
    const mobileSummary = screen.getByRole("group", { name: "Platform overview" });
    const desktopGrid = container.querySelector(".admin-desktop-kpi-grid");

    expect(mobileSummary.className).toContain("sm:hidden");
    expect(within(mobileSummary).getAllByText("Active buyers")).toHaveLength(1);
    expect(within(mobileSummary).getByText("7").className).toContain("text-xl");
    expect(desktopGrid?.className).toContain("sm:grid");
    expect(within(desktopGrid as HTMLElement).getAllByText("Active buyers")).toHaveLength(1);
    expect(screen.getByText(/As of Oct 20, 2026.*UTC/)).toBeTruthy();
  });

  it("shows no metric zeros after the initial portal request fails and retries in place", () => {
    const onRefresh = vi.fn();
    renderOverview({
      portalData: { ...portalData, stats: null },
      summaryError: true,
      lastSuccessfulFetchAt: null,
      buyerActivity: undefined,
      buyerActivityLoading: true,
      onRefresh,
    });

    expect(screen.getByRole("alert").textContent).toContain("The overview could not be loaded.");
    expect(screen.queryByText(/^0$/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(onRefresh).toHaveBeenCalledOnce();
  });

  it("shows safe support context when access to overview data is denied", () => {
    renderOverview({
      portalData: { ...portalData, stats: null },
      summaryError: true,
      summaryAccessDenied: true,
      summaryRequestId: "overview-reference",
      lastSuccessfulFetchAt: null,
    });

    expect(screen.getByRole("alert").textContent).toContain("You no longer have access");
    expect(screen.getByRole("alert").textContent).toContain("Reference: overview-reference");
  });

  it("retains the last successful values and timestamp after a background refresh error", () => {
    const { container } = renderOverview({ summaryError: true });

    expect(screen.getByRole("alert").textContent).toContain(
      "Refresh failed. Showing the last successful data from",
    );
    expect(screen.getByText("Last updated:")).toBeTruthy();
    expect(screen.getAllByText("7").length).toBeGreaterThan(0);
    expect(container.querySelector('[aria-busy="true"]')).toBeNull();
  });

  it("shows a compact neutral state when both review queues are truly empty", () => {
    renderOverview({
      portalData: {
        ...portalData,
        stats: { ...portalData.stats!, pendingBuyers: 0, submittedOrders: 0 },
      },
    });

    expect(screen.getAllByText("No review work is waiting.")).toHaveLength(1);
    expect(screen.queryByRole("button", { name: "View submitted orders" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Review buyer accounts" })).toBeNull();
  });

  it("routes buyer review from Overview without exposing status mutations", () => {
    renderOverview({
      buyerActivity: {
        ...buyerActivity,
        users: [{ ...buyerActivity.users[0], status: "pending_approval" }],
      },
    });

    expect(screen.getByRole("button", { name: "Review buyer accounts" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Approve|Reject/ })).toBeNull();
  });

  it("does not describe stored stock as availability when inventory checks are disabled", () => {
    renderOverview({
      portalData: {
        ...portalData,
        stats: { ...portalData.stats!, inventoryEnabled: false, inStockProducts: 10 },
      },
    });

    expect(screen.getAllByText(/Inventory checks are disabled/).length).toBeGreaterThan(0);
    expect(screen.queryByText(/10 active products currently have net stock available/)).toBeNull();
  });

  it("keeps portal metrics visible when the separate buyer activity report fails", () => {
    const onBuyerActivityRetry = vi.fn();
    renderOverview({ buyerActivityError: true, onBuyerActivityRetry });

    expect(screen.getByRole("alert").textContent).toContain(
      "Could not refresh buyer activity. Showing the last successful data from",
    );
    expect(screen.getAllByText("7").length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(onBuyerActivityRetry).toHaveBeenCalledOnce();
  });

  it("uses explicitly labeled buyer cards below desktop width", () => {
    const { container } = renderOverview();
    const buyerCards = container.querySelector("ul.xl\\:hidden");
    const buyerTable = container.querySelector("div.xl\\:block table");

    expect(buyerCards).not.toBeNull();
    expect(buyerCards?.className).toContain("xl:hidden");
    expect(buyerTable).not.toBeNull();
    expect(screen.getAllByText("Last recorded activity").length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Oct 19, 2026/).length).toBeGreaterThan(0);
  });
});

vi.mock("../../../packages/shared/src/hooks/useEffectiveAccess", async () => {
  const { accessFixture } = await import("../../../packages/shared/test/accessFixture");
  return { useEffectiveAccess: () => accessFixture() };
});
