import { BrowserRouter } from "react-router-dom";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider, QueryProvider } from "@alphatrade/shared";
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
});
