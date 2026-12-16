import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RequestError } from "@alphatrade/shared/api";
import { LanguageProvider } from "@alphatrade/shared";
import ProfileSetupScreen from "../components/auth/ProfileSetupScreen";

const mocks = vi.hoisted(() => ({
  createOnboardingProfile: vi.fn(),
  refreshUser: vi.fn(),
}));

vi.mock("@alphatrade/shared/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@alphatrade/shared/api")>()),
  createOnboardingProfile: mocks.createOnboardingProfile,
}));

vi.mock("@alphatrade/shared/auth", () => ({
  useAuth: () => ({ refreshUser: mocks.refreshUser }),
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

function fillRequiredProfile() {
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
}

describe("buyer profile setup", () => {
  it.each([true, false])(
    "binds optional signup names to the verified phone (match %s)",
    async (matches) => {
      const names = { contact_name: "Jane", business_name: "Tea Shop" };
      const user = {
        phone: matches ? "+94771234567" : "+94770000001",
      } as import("@alphatrade/shared").User;
      render(
        <LanguageProvider>
          <ProfileSetupScreen
            automatic
            promotionUser={user}
            signupNames={{ phone: "+94771234567", ...names }}
            onSwitchToSignIn={vi.fn()}
          />
        </LanguageProvider>,
      );
      await waitFor(() =>
        expect(mocks.createOnboardingProfile).toHaveBeenCalledExactlyOnceWith({
          language_preference: "en",
          ...(matches ? names : {}),
        }),
      );
    },
  );
  it("submits only the language once during automatic verified onboarding", async () => {
    mocks.createOnboardingProfile.mockResolvedValueOnce({});
    mocks.refreshUser.mockResolvedValueOnce(undefined);
    const screenTree = (
      <LanguageProvider>
        <ProfileSetupScreen automatic onSwitchToSignIn={vi.fn()} />
      </LanguageProvider>
    );
    const { rerender } = render(screenTree);
    await waitFor(() => expect(mocks.refreshUser).toHaveBeenCalledTimes(1));
    rerender(screenTree);
    expect(mocks.createOnboardingProfile).toHaveBeenCalledExactlyOnceWith({
      language_preference: "en",
    });
    expect(document.querySelector("input[name=business-name]")).toBeNull();
  });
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

  it("focuses the field identified by a server schema validation error", async () => {
    mocks.createOnboardingProfile.mockRejectedValue(
      new RequestError("Invalid request", 422, null, {
        errors: [{ field: "body.business_name", code: "string_too_long" }],
      }),
    );
    render(
      <LanguageProvider>
        <ProfileSetupScreen onSwitchToSignIn={vi.fn()} />
      </LanguageProvider>,
    );
    fillRequiredProfile();
    fireEvent.submit(document.querySelector("form")!);

    await waitFor(() =>
      expect(document.activeElement).toBe(document.querySelector("input[name='business-name']")),
    );
    expect(screen.getByRole("alert").textContent).toContain("Check the profile field with focus");
  });

  it("offers refresh recovery after create succeeds without resubmitting the profile", async () => {
    mocks.createOnboardingProfile.mockResolvedValue(undefined);
    mocks.refreshUser.mockRejectedValueOnce(new Error("refresh unavailable"));
    render(
      <LanguageProvider>
        <ProfileSetupScreen onSwitchToSignIn={vi.fn()} />
      </LanguageProvider>,
    );
    fillRequiredProfile();
    fireEvent.submit(document.querySelector("form")!);

    expect(await screen.findByRole("button", { name: "Reload profile status" })).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toContain("Your profile was created");
    mocks.refreshUser.mockResolvedValue(undefined);
    fireEvent.click(screen.getByRole("button", { name: "Reload profile status" }));
    await waitFor(() => expect(mocks.refreshUser).toHaveBeenCalledTimes(2));
    expect(mocks.createOnboardingProfile).toHaveBeenCalledOnce();
  });

  it("keeps profile identity conflicts private and actionable", async () => {
    mocks.createOnboardingProfile.mockRejectedValue(
      new RequestError("PROFILE_IDENTITY_CONFLICT", 409, "PROFILE_IDENTITY_CONFLICT"),
    );
    render(
      <LanguageProvider>
        <ProfileSetupScreen onSwitchToSignIn={vi.fn()} />
      </LanguageProvider>,
    );
    fillRequiredProfile();
    fireEvent.submit(document.querySelector("form")!);

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("We could not connect this sign-in to a profile");
    expect(alert.textContent).not.toContain("PROFILE_IDENTITY_CONFLICT");
  });
});
