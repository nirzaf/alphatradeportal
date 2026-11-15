import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { BrowserRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import { LanguageProvider } from "@alphatrade/shared";
import CockpitAttentionPanel from "@/components/cockpit/CockpitAttentionPanel";
import CockpitHealthPanel from "@/components/cockpit/CockpitHealthPanel";
import CockpitOperationsPanel, {
  CockpitQueueDetail,
} from "@/components/cockpit/CockpitOperationsPanel";
import CockpitOrdersPanel from "@/components/cockpit/CockpitOrdersPanel";
import { CockpitBuyerDetailPanel } from "@/components/cockpit/CockpitBusinessPanel";
import CockpitRecentActivity from "@/components/cockpit/CockpitRecentActivity";
import CockpitInventoryPanel from "@/components/cockpit/CockpitInventoryPanel";
import type { CockpitSummary } from "@/api/superAdmin";
import { buildCockpitHref, cockpitDestination } from "@/components/cockpit/navigation";

const queue = {
  pending: 1,
  processing: 2,
  failed: 3,
  completed: 4,
  oldestPendingAt: null,
  status: "unknown",
  workerHeartbeatAt: "not-a-date",
  completionLatencyMs: 12.4,
  providerLatencyMs: 28.6,
  providerPending: 1,
  retrying: 1,
  expiredClaims: 1,
  claimLost: 1,
  cleanupBacklog: 1,
};

const summary = {
  period: { dateFrom: "2026-08-01", dateTo: "2026-08-19", mode: "custom" },
  operations: {
    communications: {
      emailSent: 10,
      smsSent: 4,
      totalSent: 14,
      email: queue,
      sms: queue,
      dataAvailableFrom: "2026-08-01",
    },
    imageEnhancement: queue,
    mediaProcessing: queue,
    productUpload: queue,
    queueHealth: "unexpected",
  },
} as unknown as CockpitSummary;

afterEach(() => cleanup());

function renderCockpit(child: ReactNode) {
  return render(
    <LanguageProvider fixedLanguage="en">
      <BrowserRouter>{child}</BrowserRouter>
    </LanguageProvider>,
  );
}

describe("CockpitOperationsPanel", () => {
  it("renders all five queue states and opens the selected read-only queue detail", () => {
    const onNavigate = vi.fn();
    render(
      <LanguageProvider fixedLanguage="en">
        <BrowserRouter>
          <CockpitOperationsPanel summary={summary} onNavigate={onNavigate} />
        </BrowserRouter>
      </LanguageProvider>,
    );

    for (const label of ["Email", "SMS", "Image enhancement", "Media processing", "Product upload"])
      expect(screen.getByText(label)).toBeTruthy();
    expect(screen.getAllByText("unknown")).toHaveLength(5);
    expect(screen.getAllByText("3 failed job records/attempts")).toHaveLength(5);

    const email = screen.getByRole("link", { name: /Email unknown/i });
    expect(
      new URL(email.getAttribute("href")!, window.location.origin).searchParams.get("cockpitQueue"),
    ).toBe("email");
    fireEvent.click(email);
    expect(onNavigate).toHaveBeenCalledWith(
      cockpitDestination.queue("email"),
      expect.stringContaining("cockpitQueue=email"),
    );
  });

  it("builds precise destination filters while preserving unrelated URL state", () => {
    const buyersHref = buildCockpitHref(
      "?section=overview&userSearch=old&userPage=4&keep=1",
      cockpitDestination.buyers("active"),
      "/",
      "#top",
    );
    const buyers = new URL(buyersHref, window.location.origin);
    expect(buyers.searchParams.get("section")).toBe("users");
    expect(buyers.searchParams.get("userRole")).toBe("buyer");
    expect(buyers.searchParams.get("userStatus")).toBe("active");
    expect(buyers.searchParams.has("userSearch")).toBe(false);
    expect(buyers.searchParams.has("userPage")).toBe(false);
    expect(buyers.searchParams.get("keep")).toBe("1");
    expect(buyers.hash).toBe("#top");

    const productHref = buildCockpitHref(
      "?section=overview&databaseSearch=x&databaseField=name&databaseValue=y&databasePage=3&keep=1",
      cockpitDestination.products(),
      "/",
      "",
    );
    const products = new URL(productHref, window.location.origin);
    expect(products.searchParams.get("databaseEntity")).toBe("products");
    expect(products.searchParams.get("databaseDirection")).toBe("desc");
    for (const key of ["databaseSearch", "databaseField", "databaseValue", "databasePage"])
      expect(products.searchParams.has(key)).toBe(false);
    expect(products.searchParams.get("keep")).toBe("1");
  });

  it("uses one prioritized signal for each queue and distinguishes missing heartbeat data", () => {
    const quietQueue = {
      ...queue,
      pending: 0,
      failed: 0,
      expiredClaims: 0,
      claimLost: 0,
      status: "healthy",
      oldestPendingAgeSeconds: null,
      oldestProviderPendingAgeSeconds: null,
      workerHeartbeatAt: "2026-08-19T00:00:00Z",
    };
    const signalSummary = {
      ...summary,
      operations: {
        ...summary.operations,
        communications: {
          ...summary.operations.communications,
          email: { ...quietQueue, status: "healthy", expiredClaims: 2 },
          sms: { ...quietQueue, status: "degraded", claimLost: 1 },
        },
        imageEnhancement: {
          ...quietQueue,
          status: "healthy",
          oldestPendingAgeSeconds: 70,
          oldestProviderPendingAgeSeconds: 3661,
        },
        mediaProcessing: { ...quietQueue, status: "unknown", workerHeartbeatAt: null },
        productUpload: { ...quietQueue, status: "unknown" },
      },
    } as unknown as CockpitSummary;

    const rendered = renderCockpit(
      <CockpitOperationsPanel summary={signalSummary} onNavigate={vi.fn()} />,
    );

    expect(screen.getByText("2 expired claims")).toBeTruthy();
    expect(screen.getByText("1 claim-loss records")).toBeTruthy();
    expect(screen.getByText("Oldest provider-pending work: 1 hr 1 min")).toBeTruthy();
    expect(screen.getByText("Heartbeat not reported")).toBeTruthy();
    expect(screen.getByText("Queue telemetry unknown; counts are reported")).toBeTruthy();
    rendered.unmount();

    const noBacklogSummary = {
      ...summary,
      operations: {
        ...summary.operations,
        communications: {
          ...summary.operations.communications,
          email: quietQueue,
          sms: quietQueue,
        },
        imageEnhancement: quietQueue,
        mediaProcessing: quietQueue,
        productUpload: quietQueue,
      },
    } as unknown as CockpitSummary;
    renderCockpit(<CockpitOperationsPanel summary={noBacklogSummary} onNavigate={vi.fn()} />);
    expect(screen.getAllByText("0 reported pending")).toHaveLength(5);
  });

  it("shows read-only queue diagnostics with unavailable values, scopes, and claim signals", () => {
    const detailQueue = {
      ...queue,
      status: "unknown",
      pending: null,
      failed: null,
      expiredClaims: 1,
      claimLost: 2,
      completed: 4,
      oldestPendingAgeSeconds: 45,
      oldestProviderPendingAgeSeconds: 7200,
      oldestCleanupAgeSeconds: 90,
      completionLatencyMs: null,
      providerLatencyMs: 12.6,
      workerHeartbeatAt: "invalid",
      workerHeartbeatAgeSeconds: 3600,
    };
    const detailSummary = {
      ...summary,
      operations: {
        ...summary.operations,
        mediaProcessing: detailQueue,
      },
    } as unknown as CockpitSummary;
    const onClose = vi.fn();

    const rendered = renderCockpit(
      <CockpitQueueDetail
        summary={detailSummary}
        queue="mediaProcessing"
        focus={false}
        onFocusComplete={vi.fn()}
        onClose={onClose}
      />,
    );

    expect(screen.getByRole("heading", { name: "Media processing diagnostics" })).toBeTruthy();
    expect(
      screen.getByText(
        /Worker heartbeat is not reported\. Numeric queue values below are reported counts/,
      ),
    ).toBeTruthy();
    expect(screen.getAllByText("Unavailable").length).toBeGreaterThan(1);
    expect(screen.getByText("4 · selected-period aggregate")).toBeTruthy();
    expect(screen.getByText("45 sec")).toBeTruthy();
    expect(screen.getByText("2 hr 0 min")).toBeTruthy();
    expect(screen.getByText("1 min")).toBeTruthy();
    expect(screen.getByText("Not reported")).toBeTruthy();
    expect(
      screen.getByText("Expired claims and claim-loss records are separate claim signals."),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: /retry|reprocess/i })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Close queue diagnostics" }));
    expect(onClose).toHaveBeenCalledOnce();
    rendered.unmount();

    const criticalSummary = {
      ...summary,
      operations: {
        ...summary.operations,
        communications: {
          ...summary.operations.communications,
          email: { ...queue, status: "critical", workerHeartbeatAt: "2026-08-19T00:00:00Z" },
        },
      },
    } as unknown as CockpitSummary;
    renderCockpit(
      <CockpitQueueDetail
        summary={criticalSummary}
        queue="email"
        focus={false}
        onFocusComplete={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    expect(screen.getByText(/retained queue records across time/)).toBeTruthy();
  });

  it("expands all attention categories and keeps category units and destinations explicit", () => {
    const attentionSummary = {
      ...summary,
      attention: {
        total: 6,
        critical: 2,
        warning: 2,
        info: 2,
        items: [
          {
            code: "email_backlog",
            severity: "warning",
            count: 120,
            section: "health",
            label: "Email backlog",
          },
          {
            code: "submitted_orders",
            severity: "critical",
            count: 2,
            section: "orders",
            label: "Orders",
          },
          {
            code: "media_failures",
            severity: "info",
            count: 5,
            section: "health",
            label: "Media failures",
          },
          {
            code: "recent_errors",
            severity: "critical",
            count: 6,
            section: "logs",
            label: "Errors",
          },
          {
            code: "degraded_dependency",
            severity: "warning",
            count: 3,
            section: "health",
            label: "Dependencies",
          },
          {
            code: "external_marker",
            severity: "info",
            count: 1,
            section: "health",
            label: "External marker",
          },
        ],
      },
    } as unknown as CockpitSummary;
    const onNavigate = vi.fn();

    renderCockpit(<CockpitAttentionPanel summary={attentionSummary} onNavigate={onNavigate} />);

    const expand = screen.getByRole("button", { name: "Show all 6 categories" });
    expect(expand.getAttribute("aria-expanded")).toBe("false");
    expect(screen.getByText("3 more categories · 1 critical")).toBeTruthy();
    fireEvent.click(expand);
    expect(screen.getByRole("button", { name: "Show fewer" }).getAttribute("aria-expanded")).toBe(
      "true",
    );
    expect(screen.getByText("Recent sampled error events")).toBeTruthy();
    expect(screen.getByText("Degraded dependencies")).toBeTruthy();
    expect(screen.getByText("External marker")).toBeTruthy();
    fireEvent.click(
      screen.getByRole("link", {
        name: /Warning: Large email queue backlog, 120 pending records/,
      }),
    );
    expect(onNavigate).toHaveBeenCalledWith(
      cockpitDestination.queue("email"),
      expect.stringContaining("cockpitQueue=email"),
    );
    fireEvent.click(screen.getByRole("button", { name: "Show fewer" }));
    expect(screen.queryByText("External marker")).toBeNull();
  });

  it("shows unknown coverage in the empty attention state", () => {
    const emptySummary = {
      ...summary,
      attention: { ...summary.attention, items: [] },
    } as unknown as CockpitSummary;
    renderCockpit(<CockpitAttentionPanel summary={emptySummary} onNavigate={vi.fn()} />);
    expect(screen.getByText("No attention categories in the available summary.")).toBeTruthy();
    expect(screen.getByText("Queue coverage is unknown for 5 queues.")).toBeTruthy();
  });

  it("distinguishes checked dependencies from configuration and unavailable log samples", () => {
    const checkedSummary = {
      ...summary,
      health: {
        status: "degraded",
        checks: {
          database: "ok",
          auth_service: "configured",
          object_storage: "delegated",
          logs: "development",
          gemini: "disabled",
          email_provider: "unavailable",
          sms_provider: "unknown",
          worker: "timeout",
          optional_service: "not_configured",
          future_probe: "warming_up",
        },
        observability: {
          status: "ok",
          recentErrors: 2,
          recentWarnings: 1,
          latestCriticalAt: "2026-08-19T00:00:00Z",
        },
      },
    } as unknown as CockpitSummary;
    const onNavigate = vi.fn();
    const rendered = renderCockpit(
      <CockpitHealthPanel summary={checkedSummary} onNavigate={onNavigate} />,
    );

    for (const state of [
      "Checked · OK",
      "Configured",
      "Managed externally",
      "Development mode",
      "Disabled",
      "Unavailable",
      "Unknown",
      "Timed out",
      "Not configured",
      "warming up",
      "Up to 100 entries from the last 24 hours: 2 errors and 1 warnings in this sample.",
    ]) {
      expect(screen.getByText(state)).toBeTruthy();
    }
    fireEvent.click(screen.getByRole("link", { name: /View health details/ }));
    expect(onNavigate).toHaveBeenCalledWith(
      cockpitDestination.section("health"),
      expect.stringContaining("section=health"),
    );
    rendered.unmount();

    const unavailableSummary = {
      ...summary,
      health: {
        status: "critical",
        checks: { database: "timeout" },
        observability: {
          status: "timeout",
          recentErrors: 99,
          recentWarnings: 88,
          latestCriticalAt: null,
        },
      },
    } as unknown as CockpitSummary;
    renderCockpit(<CockpitHealthPanel summary={unavailableSummary} onNavigate={vi.fn()} />);
    expect(
      screen.getByText(/Log sample timed out; no error or warning count is reported/),
    ).toBeTruthy();
    expect(screen.queryByText(/99 errors/)).toBeNull();

    cleanup();
    const partialSummary = {
      ...summary,
      health: { status: "healthy", checks: { database: "ok" } },
    } as unknown as CockpitSummary;
    renderCockpit(<CockpitHealthPanel summary={partialSummary} onNavigate={vi.fn()} />);
    const healthRegion = screen.getByRole("region", { name: "Services & queues status" });
    expect(within(healthRegion).getByText("unknown")).toBeTruthy();
    expect(screen.getByText(/Dependency checks are incomplete\. Not reported:/)).toBeTruthy();
  });

  it("renders a bounded activity preview with safe labels and related-event search links", () => {
    const activitySummary = {
      ...summary,
      recentActivity: [
        {
          eventType: "order_created",
          source: "business",
          outcome: "submitted",
          createdAt: "2026-08-19T00:00:00Z",
        },
        {
          eventType: "buyer_status_changed",
          source: "auth",
          outcome: "denied",
          createdAt: "2026-08-18T00:00:00Z",
        },
        {
          eventType: "super_admin_settings_changed",
          source: "business",
          outcome: "success",
          createdAt: "2026-08-17T00:00:00Z",
        },
        {
          eventType: "unrecognized_event",
          source: "business",
          outcome: null,
          createdAt: "invalid",
        },
        {
          eventType: "order_status_changed",
          source: "business",
          outcome: "approved",
          createdAt: "2026-08-15T00:00:00Z",
        },
        {
          eventType: "order_delivered",
          source: "business",
          outcome: "success",
          createdAt: "2026-08-14T00:00:00Z",
        },
      ],
    } as unknown as CockpitSummary;
    const onNavigate = vi.fn();

    renderCockpit(<CockpitRecentActivity summary={activitySummary} onNavigate={onNavigate} />);

    expect(screen.getByText("Order submitted")).toBeTruthy();
    expect(screen.getByText("Buyer status changed")).toBeTruthy();
    expect(screen.getByText("Recorded event: unrecognized event")).toBeTruthy();
    expect(screen.getByText("Source: Authentication · Outcome: denied")).toBeTruthy();
    expect(screen.getByText("Time unavailable")).toBeTruthy();
    expect(screen.queryByText("Order delivered")).toBeNull();
    const relatedLinks = screen.getAllByRole("link", { name: /View audit events related to/ });
    expect(relatedLinks).toHaveLength(5);
    fireEvent.click(relatedLinks[1]!);
    expect(onNavigate).toHaveBeenCalledWith(
      cockpitDestination.activity({ source: "auth", event_type: "buyer_status_changed" }),
      expect.stringContaining("auditSource=auth"),
    );
    fireEvent.click(screen.getByRole("link", { name: /View all audit events/ }));
    expect(onNavigate).toHaveBeenLastCalledWith(
      cockpitDestination.allAudit(),
      expect.stringContaining("section=audit"),
    );
  });

  it("shows historical buyer and order details with honest fallbacks and native search links", () => {
    const detailSummary = {
      ...summary,
      buyers: {
        total: 8,
        active: 6,
        pending: 2,
        suspended: 0,
        disabled: 0,
        newDuringPeriod: 2,
        withOrdersDuringPeriod: 4,
        withoutRecentOrder: 2,
        recent: [{ business: "", status: "new_state", createdAt: "2026-08-19T00:00:00Z" }],
      },
      orders: {
        total: 12,
        duringPeriod: 5,
        createdToday: 1,
        averageOrderValue: "9000",
        statusBreakdown: { submitted: 1 },
        recent: [
          {
            orderNumber: "AT-100",
            business: "",
            status: "new_state",
            total: "1200",
            createdAt: "2026-08-19T00:00:00Z",
          },
        ],
      },
    } as unknown as CockpitSummary;
    const onNavigate = vi.fn();

    renderCockpit(
      <>
        <CockpitBuyerDetailPanel summary={detailSummary} onNavigate={onNavigate} />
        <CockpitOrdersPanel summary={detailSummary} onNavigate={onNavigate} />
      </>,
    );

    expect(
      screen.getByText(
        (_, element) =>
          element?.tagName === "P" &&
          element.textContent?.replace(/\s+/g, " ").trim() ===
            "Pending accounts: 2 across pending, pending approval, and email unverified.",
      ),
    ).toBeTruthy();
    expect(
      screen.getByText(
        (_, element) =>
          element?.tagName === "P" &&
          element.textContent
            ?.replace(/\s+/g, " ")
            .trim()
            .startsWith(
              "Buyers with an order in the selected period (any buyer status and order status): 4",
            ),
      ),
    ).toBeTruthy();
    expect(screen.getAllByText("Unknown buyer")).toHaveLength(2);
    expect(screen.getAllByText("new_state")).toHaveLength(2);
    const orderLink = screen.getByRole("link", {
      name: /Search orders for AT-100; this search may return related records/,
    });
    expect(orderLink.getAttribute("href")).toContain("orderSearch=AT-100");
    fireEvent.click(orderLink);
    expect(onNavigate).toHaveBeenCalledWith(
      cockpitDestination.orderSearch("AT-100"),
      expect.stringContaining("orderSearch=AT-100"),
    );
  });

  it("keeps product totals visible when inventory tracking is disabled", () => {
    const inventoryOffSummary = {
      ...summary,
      catalog: {
        activeProducts: 9,
        inactiveProducts: 2,
        inStock: 0,
        outOfStock: 0,
        lowStock: 0,
        inventoryEnabled: false,
      },
    } as unknown as CockpitSummary;
    renderCockpit(<CockpitInventoryPanel summary={inventoryOffSummary} onNavigate={vi.fn()} />);
    expect(
      screen.getByText("Inventory tracking is disabled. Stock counts are not available."),
    ).toBeTruthy();
    expect(screen.getByText("Active products")).toBeTruthy();
    expect(screen.getByText("Inactive products")).toBeTruthy();
    expect(screen.queryByText("In stock")).toBeNull();
  });
});
