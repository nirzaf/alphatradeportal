import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "@alphatrade/shared";
import AccountStatusScreen from "../components/auth/AccountStatusScreen";

vi.mock("@alphatrade/shared/auth", () => ({
  useAuth: () => ({
    logout: vi.fn(),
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
      render(<LanguageProvider><AccountStatusScreen status="pending_approval" /></LanguageProvider>);
      expect(screen.getByText(message)).toBeTruthy();
    });
  }
});
