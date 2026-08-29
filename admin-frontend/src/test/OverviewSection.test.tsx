import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { LanguageProvider, type PortalData } from "@alphatrade/shared";
import OverviewSection from "@/components/dashboard/OverviewSection";

const portalData: PortalData = {
  stats: {
    activeBuyers: 7,
    pendingBuyers: 0,
    totalOrders: 3,
    grossOrderValue: 483600,
    totalProducts: 12,
    inStockProducts: 10,
  },
  products: [],
  categories: [],
  retention: [],
  userRetention: [],
  orders: [],
};

const renderOverview = (isFetching = false) =>
  render(
    <LanguageProvider>
      <OverviewSection
        portalData={portalData}
        isFetching={isFetching}
        buyerActionPending={false}
        onRefresh={() => undefined}
        onBuyerStatus={() => undefined}
        onOpenBuyers={() => undefined}
      />
    </LanguageProvider>,
  );

afterEach(() => cleanup());

describe("Admin dashboard overview metrics", () => {
  it("uses one compact, non-duplicated metric label per mobile row", () => {
    const { container } = renderOverview();
    const mobileSummary = screen.getByRole("group", { name: "Platform overview" });
    const desktopGrid = container.querySelector(".admin-desktop-kpi-grid");

    expect(mobileSummary.className).toContain("sm:hidden");
    expect(within(mobileSummary).getAllByText("Active buyers")).toHaveLength(1);
    expect(within(mobileSummary).getByText("7").className).toContain("text-xl");
    expect(desktopGrid?.className).toContain("sm:grid");
    expect(within(desktopGrid as HTMLElement).getAllByText("Active buyers")).toHaveLength(2);
  });

  it("matches the compact mobile layout during loading", () => {
    const { container } = renderOverview(true);
    const loadingState = screen.getByRole("status", { name: "Loading secure portal…" });
    const mobileSkeleton = container.querySelector(".admin-mobile-kpi-skeleton");

    expect(loadingState.getAttribute("aria-busy")).toBe("true");
    expect(mobileSkeleton?.className).toContain("sm:hidden");
    expect(mobileSkeleton?.querySelectorAll(".admin-mobile-kpi-row")).toHaveLength(4);
    expect(container.querySelector(".admin-desktop-kpi-skeleton")?.className).toContain("sm:grid");
  });
});
