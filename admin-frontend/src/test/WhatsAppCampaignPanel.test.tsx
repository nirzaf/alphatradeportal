import { LanguageProvider } from "@alphatrade/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import * as campaigns from "@/api/whatsapp";
import WhatsAppCampaignPanel from "@/components/dashboard/WhatsAppCampaignPanel";

vi.mock("@/api/promotions", () => ({
  listPromotions: vi.fn(async () => ({
    revisions: [
      { revisionId: "approved", productName: "Fixture tea", status: "approved", version: 1 },
      { revisionId: "draft", productName: "Unapproved", status: "draft", version: 1 },
    ],
  })),
}));
vi.mock("@/api/whatsapp", () => ({
  previewWhatsAppCampaign: vi.fn(async () => ({
    revision_id: "approved",
    recipient_count: 1,
    excluded_eligibility: 3,
    excluded_template: 2,
    asset_url: "https://example.test/tea.jpg",
    preview: "fixture-preview",
    expires_at: new Date(Date.now() + 300000).toISOString(),
    captions: { en: "Fixture caption" },
    templates: { en: "fixture_offer" },
    destination_url: "https://example.test/tea",
  })),
  commitWhatsAppCampaign: vi.fn(),
  getWhatsAppCampaign: vi.fn(),
  getWhatsAppCampaigns: vi.fn(async () => []),
  cancelWhatsAppCampaign: vi.fn(),
}));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

it.each(["", "Reviewed fixture copy"])(
  "requires review and explicit confirmation, then retries only the original command (reason %j)",
  async (note) => {
    const commit = vi.mocked(campaigns.commitWhatsAppCampaign);
    const receipt = {
      id: "campaign",
      revision_id: "approved",
      status: "queued",
      recipient_counts: { queued: 1 },
    };
    commit
      .mockRejectedValueOnce(new TypeError("fixture network failure"))
      .mockResolvedValueOnce(receipt);
    vi.mocked(campaigns.getWhatsAppCampaign).mockResolvedValue(receipt);
    render(
      <LanguageProvider fixedLanguage="en">
        <QueryClientProvider
          client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
        >
          <WhatsAppCampaignPanel scope="fixture-admin" />
        </QueryClientProvider>
      </LanguageProvider>,
    );
    await screen.findByRole("option", { name: /Fixture tea/ });
    expect(screen.queryByRole("option", { name: /Unapproved/ })).toBeNull();
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "approved" } });
    fireEvent.click(screen.getByRole("button", { name: "Review and queue campaign" }));
    await screen.findByText("Fixture caption");
    expect(screen.getByRole("img", { name: "Saved promotion image" }).getAttribute("src")).toBe(
      "https://example.test/tea.jpg",
    );
    expect(screen.getByText(/rules · 3.*template · 2/)).toBeTruthy();
    expect(screen.getByText(/Image for review only/)).toBeTruthy();
    expect(commit).not.toHaveBeenCalled();
    const reason = screen.getByLabelText("Reason for this action");
    const confirm = screen.getByRole("button", { name: "Confirm" });
    expect(confirm).toHaveProperty("disabled", false);
    fireEvent.change(reason, { target: { value: "short" } });
    expect(confirm).toHaveProperty("disabled", true);
    expect(reason.getAttribute("aria-invalid")).toBe("true");
    fireEvent.change(reason, { target: { value: note } });
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
    fireEvent.click(await screen.findByRole("button", { name: "Retry same broadcast" }));
    expect(commit).toHaveBeenCalledTimes(2);
    expect(commit.mock.calls[0]?.[0]?.reason).toBe(note);
    expect(commit.mock.calls[0]).toEqual(commit.mock.calls[1]);
  },
);
