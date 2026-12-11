import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "@alphatrade/shared";
import WhatsAppLinkDialog from "@/components/auth/WhatsAppLinkDialog";
import { confirmWhatsAppLink, inspectWhatsAppLink } from "@/api/whatsapp";

vi.mock("@/api/whatsapp", () => ({
  confirmWhatsAppLink: vi.fn(),
  inspectWhatsAppLink: vi.fn(),
}));

const challenge = "A".repeat(43);

function show() {
  return render(
    <LanguageProvider fixedLanguage="en">
      <WhatsAppLinkDialog challenge={challenge} onClose={() => undefined} />
    </LanguageProvider>,
  );
}

describe("WhatsApp Buyer link", () => {
  beforeEach(() => vi.resetAllMocks());

  it("shows the masked number and confirms once after an explicit click", async () => {
    vi.mocked(inspectWhatsAppLink).mockResolvedValue({ linked: false, masked_number: "••••7281" });
    vi.mocked(confirmWhatsAppLink).mockResolvedValue({ linked: true });
    show();
    expect(await screen.findByText(/••••7281/)).toBeTruthy();
    expect(confirmWhatsAppLink).not.toHaveBeenCalled();
    const confirm = screen.getByRole("button", { name: "Confirm link" });
    fireEvent.click(confirm);
    fireEvent.click(confirm);
    await waitFor(() => expect(confirmWhatsAppLink).toHaveBeenCalledExactlyOnceWith(challenge));
    expect(await screen.findByText("Your WhatsApp account is linked.")).toBeTruthy();
  });

  it("does not allow confirmation after an unsuccessful inspection", async () => {
    vi.mocked(inspectWhatsAppLink).mockRejectedValue(new Error("fixture"));
    show();
    expect((await screen.findByRole("alert")).textContent).toContain("This link is unavailable");
    expect(screen.queryByRole("button", { name: "Confirm link" })).toBeNull();
  });
});
