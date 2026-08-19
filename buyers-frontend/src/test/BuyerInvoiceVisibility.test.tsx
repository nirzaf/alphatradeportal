import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { LanguageProvider, type PortalData } from "@alphatrade/shared";
import BuyerDashboard from "@/components/dashboard/buyer/BuyerDashboard";

vi.mock("@/api/orders", () => ({ getInvoicePdf: vi.fn() }));

const portalData: PortalData = {
  products: [],
  categories: [],
  retention: [],
  userRetention: [],
  stats: null,
  orders: [
    { id: "AT-CANCELLED", date: "19 Aug 2026", amount: 1000, status: "cancelled", items: 1, invoice_available: true, invoice_generated_at: "2026-08-19T10:00:00Z" },
    { id: "AT-HISTORICAL", date: "18 Aug 2026", amount: 500, status: "approved", items: 1, invoice_available: false, invoice_generated_at: null },
  ],
};

afterEach(cleanup);

describe("buyer dashboard invoice availability", () => {
  it("keeps generated cancelled-order actions visible and hides historical invoice actions", () => {
    render(
      <MemoryRouter>
        <LanguageProvider>
          <BuyerDashboard
            user={{ name: "Buyer" }}
            portalData={portalData}
            isFetching={false}
            products={[]}
            setView={vi.fn()}
            setTrackingOrder={vi.fn()}
            showToast={vi.fn()}
            businessContent={{ finance_contact_message: "Finance support" } as never}
          />
        </LanguageProvider>
      </MemoryRouter>,
    );

    expect(screen.getByRole("button", { name: "View invoice AT-CANCELLED" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "View invoice AT-HISTORICAL" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: /My orders/i }));
    expect(screen.getByText("Not available")).toBeTruthy();
    expect(screen.getAllByRole("button", { name: "Download Invoice (PDF) AT-CANCELLED" }).length).toBeGreaterThan(0);
  });
});
