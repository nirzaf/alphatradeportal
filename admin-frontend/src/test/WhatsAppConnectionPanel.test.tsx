import { LanguageProvider } from "@alphatrade/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import * as api from "@/api/whatsapp";
import WhatsAppConnectionPanel from "@/components/dashboard/WhatsAppConnectionPanel";

vi.mock("@/api/whatsapp", () => ({
  getWhatsAppConnection: vi.fn(),
  checkWhatsAppConnection: vi.fn(),
  getWhatsAppTemplates: vi.fn(),
  getWhatsAppAnalytics: vi.fn(),
  queueWhatsAppPilot: vi.fn(),
}));
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

function open(view: "connection" | "templates") {
  render(
    <LanguageProvider fixedLanguage="en">
      <QueryClientProvider client={new QueryClient()}>
        <WhatsAppConnectionPanel scope="fixture" canViewAnalytics={false} view={view} />
      </QueryClientProvider>
    </LanguageProvider>,
  );
}

it("loads only the requested template inventory", async () => {
  vi.mocked(api.getWhatsAppTemplates).mockResolvedValue({
    status: "not_verified",
    mappings: [
      { name: "fixture_approved", language: "en", purpose: "approved", status: "matched" },
      { name: "fixture_unavailable", language: "si", purpose: "pilot_test", status: "unavailable" },
      { name: "fixture_offer", language: "ta", purpose: "marketing_promotion", status: "mismatch" },
    ],
    items: [{ name: "fixture_template", language: "en", category: "UTILITY", status: "APPROVED" }],
  });
  open("templates");
  await screen.findByText(/fixture_template/);
  expect(screen.getByText(/Matches the approved template/)).toBeTruthy();
  expect(screen.getByText(/Check the category and variable count/)).toBeTruthy();
  expect(screen.getByText(/Check approval and language/)).toBeTruthy();
  expect(api.getWhatsAppConnection).not.toHaveBeenCalled();
  expect(api.getWhatsAppAnalytics).not.toHaveBeenCalled();
});

it("requires a manual connection check and retries the exact reviewed pilot command", async () => {
  vi.mocked(api.getWhatsAppConnection).mockResolvedValue({ status: "not_verified", pilot: true });
  vi.mocked(api.checkWhatsAppConnection).mockResolvedValue({
    status: "not_verified",
    pilot: true,
    pilot_options: [
      {
        review_id: "fixture-review",
        recipient_id: "fixture-recipient",
        label: "••••0001",
        mapping_version: 1,
        template_name: "fixture_pilot",
        language: "en",
        body: "Fixture pilot",
      },
    ],
  });
  const queue = vi.mocked(api.queueWhatsAppPilot);
  queue
    .mockRejectedValueOnce(new TypeError("fixture timeout"))
    .mockResolvedValueOnce({ reference: "fixture-reference", status: "queued" });
  open("connection");
  await screen.findByText(/Only pilot recipients/);
  expect(api.checkWhatsAppConnection).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Check connection" }));
  fireEvent.click(await screen.findByRole("button", { name: /Review test message/ }));
  expect(queue).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Queue test message" }));
  fireEvent.click(await screen.findByRole("button", { name: /Retry the same/ }));
  await screen.findByText(/fixture-reference/);
  expect(queue.mock.calls[0]).toEqual(queue.mock.calls[1]);
});
