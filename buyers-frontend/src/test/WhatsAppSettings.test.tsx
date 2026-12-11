import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "@alphatrade/shared";
import WhatsAppSettings from "@/components/auth/WhatsAppSettings";
import {
  readWhatsAppLink,
  readWhatsAppPreferences,
  saveWhatsAppPreferences,
  unlinkWhatsApp,
} from "@/api/whatsapp";

vi.mock("@/api/whatsapp", () => ({
  readWhatsAppLink: vi.fn(),
  readWhatsAppPreferences: vi.fn(),
  saveWhatsAppPreferences: vi.fn(),
  unlinkWhatsApp: vi.fn(),
}));

function show() {
  return render(
    <LanguageProvider fixedLanguage="en">
      <WhatsAppSettings />
    </LanguageProvider>,
  );
}

describe("Buyer WhatsApp preferences", () => {
  afterEach(cleanup);
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(readWhatsAppLink).mockResolvedValue({ linked: true, masked_number: "••••0001" });
    vi.mocked(readWhatsAppPreferences).mockResolvedValue({
      order_updates: false,
      marketing: false,
      version: 3,
    });
  });

  it("saves only the explicitly selected preferences against the reviewed version", async () => {
    vi.mocked(saveWhatsAppPreferences).mockResolvedValue({
      order_updates: true,
      marketing: false,
      version: 4,
    });
    show();
    const updates = await screen.findByRole<HTMLInputElement>("checkbox", {
      name: "Order updates",
    });
    expect(updates.checked).toBe(false);
    fireEvent.click(updates);
    expect(saveWhatsAppPreferences).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Save preferences" }));
    expect(await screen.findByRole("status")).toHaveProperty(
      "textContent",
      "WhatsApp preferences saved.",
    );
    expect(saveWhatsAppPreferences).toHaveBeenCalledExactlyOnceWith({
      order_updates: true,
      marketing: false,
      version: 3,
    });
  });

  it("requires explicit confirmation before unlinking", async () => {
    vi.mocked(unlinkWhatsApp).mockResolvedValue({ linked: false });
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Unlink WhatsApp" }));
    expect(unlinkWhatsApp).not.toHaveBeenCalled();
    expect(screen.getByText(/Your orders and cart are kept/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Unlink WhatsApp" }));
    await waitFor(() =>
      expect(screen.queryByRole("region", { name: "WhatsApp settings" })).toBeNull(),
    );
    expect(unlinkWhatsApp).toHaveBeenCalledTimes(1);
  });
});
