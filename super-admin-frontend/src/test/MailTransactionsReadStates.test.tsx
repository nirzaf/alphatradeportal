import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { BrowserRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "@alphatrade/shared";
import { RequestError } from "@alphatrade/shared/api";
import MailTransactionsPanel from "@/components/MailTransactionsPanel";

const { useMailTransactions } = vi.hoisted(() => ({ useMailTransactions: vi.fn() }));
vi.mock("@/hooks/useSuperAdminData", () => ({
  useSuperAdminMailTransactions: useMailTransactions,
}));

afterEach(() => cleanup());

function renderPanel() {
  return render(
    <BrowserRouter>
      <LanguageProvider fixedLanguage="en">
        <MailTransactionsPanel />
      </LanguageProvider>
    </BrowserRouter>,
  );
}

const page = {
  items: [
    {
      id: 1,
      providerEmailId: "email_1",
      eventType: "email.delivered",
      status: "DELIVERED",
      sender: "mail@alphatradecentre.com",
      recipient: "buyer@example.test",
      recipientCount: 1,
      subject: "Order update",
      template: "order-status",
      deliveryKey: "email-outbox:1",
      correlationId: "mail-correlation-1",
      details: null,
      occurredAt: "2026-08-22T08:00:00Z",
      attempt: 1,
    },
  ],
  page: 1,
  limit: 25,
  totalCount: 1,
  nextPage: null,
  eventCounts: { "email.delivered": 1 },
};

describe("MailTransactionsPanel read states", () => {
  beforeEach(() => useMailTransactions.mockReset());

  it("keeps stale rows visible after a failed read and refresh only retries that read", () => {
    const refetch = vi.fn();
    useMailTransactions.mockReturnValue({
      data: page,
      error: new RequestError("Private provider response", 503, null, null, "stale-mail-ref"),
      isFetching: false,
      isSuccess: true,
      refetch,
    });
    renderPanel();

    expect(screen.getByRole("alert").textContent).toContain("Showing the last loaded information.");
    expect(screen.getByRole("alert").textContent).toContain("stale-mail-ref");
    expect(screen.getByText("buyer@example.test")).toBeTruthy();
    expect(screen.queryByText("Private provider response")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    expect(refetch).toHaveBeenCalledOnce();
  });

  it("hides cached recipient data after access is denied", () => {
    useMailTransactions.mockReturnValue({
      data: page,
      error: new RequestError("Private access response", 403),
      isFetching: false,
      isSuccess: true,
      refetch: vi.fn(),
    });
    renderPanel();

    expect(screen.getByRole("alert").textContent).toContain("Access is unavailable.");
    expect(screen.queryByText("buyer@example.test")).toBeNull();
    expect(screen.queryByText("No mail transactions match these filters.")).toBeNull();
    expect(screen.getAllByText("—")).toHaveLength(5);
  });

  it("maps invalid search filters to a safe next step", () => {
    useMailTransactions.mockReturnValue({
      data: undefined,
      error: new RequestError("Private filter response", 422),
      isFetching: false,
      isSuccess: false,
      refetch: vi.fn(),
    });
    renderPanel();

    expect(screen.getByRole("alert").textContent).toContain("Review the search and event filter.");
    expect(screen.queryByText("Private filter response")).toBeNull();
  });
});
