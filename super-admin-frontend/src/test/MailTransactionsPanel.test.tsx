import { BrowserRouter } from "react-router-dom";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider, QueryProvider } from "@alphatrade/shared";
import { RequestError } from "@alphatrade/shared/api";
import MailTransactionsPanel from "@/components/MailTransactionsPanel";
import * as api from "@/api/superAdmin";

vi.mock("@/api/superAdmin", () => ({ mailTransactions: vi.fn() }));

const mailTransactions = vi.mocked(api.mailTransactions);

describe("MailTransactionsPanel", () => {
  beforeEach(() => {
    mailTransactions.mockReset().mockResolvedValue({
      items: [
        {
          id: 1,
          providerEmailId: "email_1",
          eventType: "email.bounced",
          status: "BOUNCED",
          sender: "mail@alphatradecentre.com",
          recipient: "buyer@example.test",
          recipientCount: 1,
          subject: "Order update",
          template: "order-status",
          deliveryKey: "email-outbox:1",
          correlationId: "corr-mail-1",
          details: { type: "Permanent", subType: "NoEmail" },
          occurredAt: "2026-08-22T08:00:00Z",
          attempt: 1,
        },
      ],
      page: 1,
      limit: 25,
      totalCount: 1,
      nextPage: null,
      eventCounts: { "email.bounced": 1 },
    });
  });

  it("shows provider events and applies accessible search filters", async () => {
    render(
      <LanguageProvider fixedLanguage="en">
        <BrowserRouter>
          <QueryProvider>
            <MailTransactionsPanel />
          </QueryProvider>
        </BrowserRouter>
      </LanguageProvider>,
    );
    expect(await screen.findByText("buyer@example.test")).toBeTruthy();
    expect(screen.getAllByText("Bounced")).toHaveLength(3);
    expect(screen.getByText("NoEmail")).toBeTruthy();
    fireEvent.change(
      screen.getByLabelText(
        "Search recipient, subject, template, email/provider ID, delivery key, or correlation ID",
      ),
      { target: { value: "buyer@example.test" } },
    );
    fireEvent.submit(screen.getByRole("button", { name: "Search" }).closest("form")!);
    await waitFor(() =>
      expect(mailTransactions).toHaveBeenLastCalledWith(
        expect.objectContaining({ search: "buyer@example.test", page: 1 }),
        expect.objectContaining({ signal: expect.any(AbortSignal) }),
      ),
    );
  });

  it("shows unavailable counts instead of zeros when the first read fails", async () => {
    mailTransactions.mockRejectedValueOnce(
      new RequestError("Private provider response", 503, null, null, "mail-ref"),
    );
    render(
      <LanguageProvider fixedLanguage="en">
        <BrowserRouter>
          <QueryProvider>
            <MailTransactionsPanel />
          </QueryProvider>
        </BrowserRouter>
      </LanguageProvider>,
    );

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Could not load mail transactions.");
    expect(alert.textContent).toContain("mail-ref");
    expect(screen.queryByText("Private provider response")).toBeNull();
    expect(screen.getAllByText("—")).toHaveLength(5);
    expect(screen.queryByText("No mail transactions match these filters.")).toBeNull();
  });

  it("distinguishes a successful empty result from an unavailable read", async () => {
    mailTransactions.mockResolvedValueOnce({
      items: [],
      page: 1,
      limit: 25,
      totalCount: 0,
      nextPage: null,
      eventCounts: {},
    });
    render(
      <LanguageProvider fixedLanguage="en">
        <BrowserRouter>
          <QueryProvider>
            <MailTransactionsPanel />
          </QueryProvider>
        </BrowserRouter>
      </LanguageProvider>,
    );

    expect(await screen.findByText("No mail transactions match these filters.")).toBeTruthy();
  });
});
