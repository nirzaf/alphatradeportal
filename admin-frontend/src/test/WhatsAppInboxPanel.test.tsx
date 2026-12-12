import { LanguageProvider } from "@alphatrade/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import * as api from "@/api/whatsapp";
import WhatsAppInboxPanel from "@/components/dashboard/WhatsAppInboxPanel";

vi.mock("@/api/whatsapp", () => ({
  assignWhatsAppConversation: vi.fn(),
  getWhatsAppConversations: vi.fn(),
  getWhatsAppMessages: vi.fn(),
}));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

it.each(["", "Fixture reason for transfer"])(
  "reviews the receiving staff ID and keeps the exact transfer when the reply is lost (reason %j)",
  async (note) => {
    const row = {
      id: "fixture-thread",
      sender: "••••0001",
      locale: "en",
      human_mode: true,
      last_activity_at: "2026-12-11T12:00:00Z",
      assignee_id: 1,
      version: 2,
    };
    vi.mocked(api.getWhatsAppConversations).mockResolvedValue({ items: [row], next_cursor: null });
    vi.mocked(api.getWhatsAppMessages).mockResolvedValue({ items: [], next_cursor: null });
    const transfer = vi.mocked(api.assignWhatsAppConversation);
    transfer
      .mockRejectedValueOnce(new TypeError("fixture timeout"))
      .mockResolvedValueOnce({ ...row, assignee_id: 2, version: 3 });
    render(
      <MemoryRouter>
        <LanguageProvider fixedLanguage="en">
          <QueryClientProvider client={new QueryClient()}>
            <WhatsAppInboxPanel
              scope="fixture"
              actorId={1}
              canManage
              selection={row.id}
              destination={() => "/"}
            />
          </QueryClientProvider>
        </LanguageProvider>
      </MemoryRouter>,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Transfer conversation" }));
    fireEvent.change(screen.getByLabelText("Receiving staff ID"), { target: { value: "2" } });
    const reason = screen.getByLabelText("Reason for this action");
    const confirm = screen.getByRole("button", { name: "Confirm" });
    expect(confirm).toHaveProperty("disabled", false);
    fireEvent.change(reason, { target: { value: "short" } });
    expect(confirm).toHaveProperty("disabled", true);
    expect(reason.getAttribute("aria-invalid")).toBe("true");
    fireEvent.change(reason, { target: { value: note } });
    expect(transfer).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
    fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
    expect(transfer).toHaveBeenCalledTimes(2);
    expect(transfer.mock.calls[0]?.[1]?.reason).toBe(note);
    expect(transfer.mock.calls[0]).toEqual(transfer.mock.calls[1]);
  },
);
