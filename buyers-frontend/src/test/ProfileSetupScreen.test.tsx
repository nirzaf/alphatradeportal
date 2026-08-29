import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "@alphatrade/shared";
import ProfileSetupScreen from "../components/auth/ProfileSetupScreen";

const mocks = vi.hoisted(() => ({
  createOnboardingProfile: vi.fn(),
  refreshUser: vi.fn(),
}));

vi.mock("@alphatrade/shared/api", () => ({
  createOnboardingProfile: mocks.createOnboardingProfile,
}));

vi.mock("@alphatrade/shared/auth", () => ({
  useAuth: () => ({ refreshUser: mocks.refreshUser }),
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("buyer profile setup", () => {
  it("validates the mandatory profile fields and moves focus to the first missing value", () => {
    render(
      <LanguageProvider>
        <ProfileSetupScreen onSwitchToSignIn={vi.fn()} />
      </LanguageProvider>,
    );

    fireEvent.submit(document.querySelector("form")!);

    expect(screen.getByRole("alert").textContent).toContain("Business name is required");
    expect(document.activeElement).toBe(document.querySelector("input[name='business-name']"));
  });

  it("submits a complete business profile with location values", async () => {
    mocks.createOnboardingProfile.mockResolvedValue(undefined);
    render(
      <LanguageProvider>
        <ProfileSetupScreen onSwitchToSignIn={vi.fn()} />
      </LanguageProvider>,
    );

    fireEvent.change(document.querySelector("input[name='business-name']")!, {
      target: { value: "Royal Trade" },
    });
    fireEvent.change(document.querySelector("input[name='contact-name']")!, {
      target: { value: "Buyer One" },
    });
    fireEvent.change(document.querySelector("select[name='province']")!, {
      target: { value: "Western" },
    });
    fireEvent.change(document.querySelector("select[name='district']")!, {
      target: { value: "Colombo" },
    });
    fireEvent.change(document.querySelector("select[name='city']")!, { target: { value: "Fort" } });
    fireEvent.change(document.querySelector("input[name='street-address']")!, {
      target: { value: "45 Main Street" },
    });
    fireEvent.change(document.querySelector("input[name='business-type']")!, {
      target: { value: "Retailer" },
    });
    fireEvent.submit(document.querySelector("form")!);

    await waitFor(() =>
      expect(mocks.createOnboardingProfile).toHaveBeenCalledWith(
        expect.objectContaining({
          business_name: "Royal Trade",
          contact_name: "Buyer One",
          province: "Western",
          district: "Colombo",
          city: "Fort",
          street_address: "45 Main Street",
          business_type: "Retailer",
        }),
      ),
    );
    expect(mocks.refreshUser).toHaveBeenCalledOnce();
  });
});
