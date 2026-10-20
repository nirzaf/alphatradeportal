import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { within } from "@testing-library/react";
import { LanguageProvider, QueryProvider, type PortalData } from "@alphatrade/shared";
import { CartProvider } from "@/contexts/CartContext";
import BuyerDashboard from "@/components/dashboard/buyer/BuyerDashboard";

vi.mock("@/api/orders", () => ({
  getInvoicePdf: vi.fn(),
  getMyOrders: vi.fn(async () => ({
    orders: portalData.orders,
    page: 1,
    limit: 10,
    totalCount: 3,
  })),
}));

const portalData: PortalData = {
  products: [],
  categories: [],
  retention: [],
  userRetention: [],
  stats: null,
  orders: [
    {
      id: "AT-CANCELLED",
      date: "19 Aug 2026",
      amount: 1000,
      status: "cancelled",
      items: 1,
      invoice_available: false,
      invoice_generated_at: "2026-08-19T10:00:00Z",
    },
    {
      id: "AT-APPROVED",
      date: "18 Aug 2026",
      amount: 500,
      status: "approved",
      items: 1,
      invoice_available: true,
      invoice_generated_at: "2026-08-18T10:00:00Z",
    },
    {
      id: "AT-HISTORICAL",
      date: "17 Aug 2026",
      amount: 250,
      status: "submitted",
      items: 1,
      invoice_available: false,
      invoice_generated_at: null,
    },
  ],
};

afterEach(cleanup);

describe("buyer dashboard invoice availability", () => {
  it("links recent order numbers to owned order detail and labels the bounded preview", () => {
    render(
      <MemoryRouter initialEntries={["/?retain=1"]}>
        <LanguageProvider>
          <QueryProvider>
            <CartProvider products={portalData.products}>
              <BuyerDashboard
                user={{ name: "Buyer" }}
                portalData={portalData}
                isFetching={false}
                setTrackingOrder={vi.fn()}
                businessContent={{ finance_contact_message: "Finance support" } as never}
              />
            </CartProvider>
          </QueryProvider>
        </LanguageProvider>
      </MemoryRouter>,
    );

    const orderLink = screen.getByRole("link", { name: "View order #AT-CANCELLED" });
    expect(orderLink.getAttribute("href")).toContain("retain=1");
    expect(orderLink.getAttribute("href")).toContain("view=buyer");
    expect(orderLink.getAttribute("href")).toContain("buyerSection=orders");
    expect(orderLink.getAttribute("href")).toContain("buyerOrder=AT-CANCELLED");
    expect(screen.getByText("Up to 5 of the latest 100 orders.")).toBeTruthy();
    const orderCountMetric = screen
      .getByText("Orders on record", { selector: "p" })
      .closest(".bg-white") as HTMLElement;
    expect(within(orderCountMetric!).getByText("Unavailable")).toBeTruthy();
  });

  it("shows valid approved invoices and hides revoked or never-issued invoices", async () => {
    render(
      <MemoryRouter>
        <LanguageProvider>
          <QueryProvider>
            <CartProvider products={portalData.products}>
              <BuyerDashboard
                user={{ name: "Buyer" }}
                portalData={portalData}
                isFetching={false}
                setTrackingOrder={vi.fn()}
                businessContent={{ finance_contact_message: "Finance support" } as never}
              />
            </CartProvider>
          </QueryProvider>
        </LanguageProvider>
      </MemoryRouter>,
    );

    expect(screen.queryByRole("button", { name: "View invoice AT-CANCELLED" })).toBeNull();
    expect(screen.getByRole("button", { name: "View invoice AT-APPROVED" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "View invoice AT-HISTORICAL" })).toBeNull();

    fireEvent.click(screen.getByRole("link", { name: /My orders/i }));
    expect(await screen.findAllByText("Not available")).toHaveLength(2);
    expect(
      screen.queryByRole("button", { name: "Download Invoice (PDF) AT-CANCELLED" }),
    ).toBeNull();
    expect(
      screen.getAllByRole("button", { name: "Download Invoice (PDF) AT-APPROVED" }).length,
    ).toBeGreaterThan(0);
  });
});
