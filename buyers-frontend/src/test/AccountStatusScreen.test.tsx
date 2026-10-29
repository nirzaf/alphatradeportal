import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider as BaseLanguageProvider, QueryProvider } from "@alphatrade/shared";
import AccountStatusScreen from "../components/auth/AccountStatusScreen";

const { logout } = vi.hoisted(() => ({ logout: vi.fn().mockResolvedValue(undefined) }));

vi.mock("@alphatrade/shared/auth", () => ({
  useAuth: () => ({
    logout,
    user: { status: "pending_approval" },
  }),
}));

const pendingMessages = {
  en: "Your buyer registration and business profile are complete. An ALPHA TRADE CENTRE administrator is reviewing your application; you will be notified when access is approved.",
  ta: "உங்கள் வாங்குபவர் பதிவும் வணிகச் சுயவிவரமும் முடிந்துவிட்டன. ALPHA TRADE CENTRE நிர்வாகி உங்கள் விண்ணப்பத்தை மதிப்பாய்வு செய்கிறார்; அணுகல் அங்கீகரிக்கப்பட்டதும் உங்களுக்கு அறிவிக்கப்படும்.",
  si: "ඔබගේ ගැනුම්කරු ලියාපදිංචිය සහ ව්‍යාපාරික පැතිකඩ සම්පූර්ණයි. ALPHA TRADE CENTRE පරිපාලකයෙකු ඔබගේ අයදුම්පත සමාලෝචනය කරමින් සිටී; ප්‍රවේශය අනුමත වූ විට ඔබට දැනුම් දෙනු ලැබේ.",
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
