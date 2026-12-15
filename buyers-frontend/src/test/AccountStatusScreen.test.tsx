import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider as BaseLanguageProvider, QueryProvider } from "@alphatrade/shared";
import AccountStatusScreen from "../components/auth/AccountStatusScreen";

const { logout, refreshUser, preview } = vi.hoisted(() => ({
  refreshUser: vi.fn(),
  preview: vi.fn(),
  logout: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("@alphatrade/shared/auth", () => ({
  useAuth: () => ({
    logout,
    refreshUser,
    user: { status: "pending_approval" },
  }),
}));

vi.mock("@/api/buyerFeatures", () => ({ getPromotedPreview: preview }));
const pendingMessages = {
  en: "Your registration is complete. An ALPHA TRADE CENTRE administrator will review your application before you can see prices and place orders.",
  ta: "உங்கள் பதிவு முடிந்தது. ALPHA TRADE CENTRE நிர்வாகி உங்கள் விண்ணப்பத்தை மதிப்பாய்வு செய்து ஒப்புதல் அளித்த பிறகு விலைகளைப் பார்க்கவும் ஆர்டர் செய்யவும் முடியும்.",
  si: "ඔබේ ලියාපදිංචිය සම්පූර්ණයි. ALPHA TRADE CENTRE පරිපාලකවරයෙකු ඔබේ අයදුම්පත සමාලෝචනය කර අනුමත කළ පසු ඔබට මිල ගණන් බලා ඇණවුම් කළ හැකිය.",
} as const;

describe("pending approval messaging", () => {
  afterEach(() => {
    cleanup();
    localStorage.clear();
  });

  for (const [language, message] of Object.entries(pendingMessages)) {
    it(`describes completed registration without assuming email in ${language}`, () => {
      localStorage.setItem("alpha-language", language);
      render(
        <LanguageProvider>
          <AccountStatusScreen status="pending_approval" />
        </LanguageProvider>,
      );
      expect(screen.getByText(message)).toBeTruthy();
    });
  }

  it("recovers a pending promoted preview with no purchase controls and rechecks approval", async () => {
    const onMilestone = vi.fn();
    preview
      .mockRejectedValueOnce(new Error("internal"))
      .mockResolvedValueOnce({ name: "Green tea", image_url: "/tea.png", description: "Leaf tea" });
    render(
      <LanguageProvider>
        <AccountStatusScreen
          status="pending_approval"
          productId={23}
          promotionUser={{ id: 4, role: "buyer" } as import("@alphatrade/shared").User}
          onMilestone={onMilestone}
        />
      </LanguageProvider>,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("heading", { name: "Green tea" })).toBeTruthy();
    const image = screen.getByAltText("");
    expect(image.getAttribute("referrerpolicy")).toBe("no-referrer");
    fireEvent.error(image);
    expect(screen.getByText("Image unavailable")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Green tea" })).toBeTruthy();
    expect(screen.queryByText("internal")).toBeNull();
    expect(screen.queryByRole("button", { name: "Add to cart" })).toBeNull();
    expect(preview).toHaveBeenCalledWith(23, expect.any(AbortSignal));
    await waitFor(() => expect(onMilestone).toHaveBeenCalledWith("product_reopened", [23]));
    fireEvent.click(screen.getByRole("button", { name: "Check approval status" }));
    await waitFor(() => expect(refreshUser).toHaveBeenCalledTimes(1));
  });

  it.each([
    ["rejected", "Application not approved"],
    ["suspended", "Account suspended"],
    ["disabled", "Account disabled"],
    ["unknown", "Portal access is unavailable"],
  ])("renders the %s account state", (status, title) => {
    render(
      <LanguageProvider>
        <AccountStatusScreen status={status} />
      </LanguageProvider>,
    );
    expect(screen.getByRole("heading", { name: title })).toBeTruthy();
    expect(screen.getByText(/Contact ALPHA TRADE CENTRE support/i)).toBeTruthy();
  });

  it("shows the persisted reason and change time and logs out once", async () => {
    render(
      <LanguageProvider>
        <AccountStatusScreen
          status="rejected"
          reason="Business registration could not be verified."
          changedAt="2026-08-20T10:00:00Z"
        />
      </LanguageProvider>,
    );
    expect(screen.getByText("Business registration could not be verified.")).toBeTruthy();
    expect(screen.getByText(/Status changed:/)).toBeTruthy();
    const button = screen.getByRole("button", { name: "Logout" });
    fireEvent.click(button);
    fireEvent.click(button);
    await waitFor(() => expect(logout).toHaveBeenCalledTimes(1));
  });

  it("omits an invalid legacy change time without breaking the status screen", () => {
    render(
      <LanguageProvider>
        <AccountStatusScreen status="suspended" changedAt="not-a-date" />
      </LanguageProvider>,
    );
    expect(screen.getByRole("heading", { name: "Account suspended" })).toBeTruthy();
    expect(screen.queryByText(/Status changed:/)).toBeNull();
  });
});

function LanguageProvider(props: React.ComponentProps<typeof BaseLanguageProvider>) {
  return (
    <BaseLanguageProvider {...props}>
      <QueryProvider>{props.children}</QueryProvider>
    </BaseLanguageProvider>
  );
}
