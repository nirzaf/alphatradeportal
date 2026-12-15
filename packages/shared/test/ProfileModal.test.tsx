import QueryProvider from "../src/query/QueryProvider";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import ProfileModal from "../src/components/common/ProfileModal";
import { LanguageProvider as BaseLanguageProvider, LanguageSwitcher, translate } from "../src/i18n";
import type { User } from "../src/types";
import { RequestError } from "../src/api/request-error";

const mocks = vi.hoisted(() => ({
  requestEmail: vi
    .fn()
    .mockResolvedValue({ ok: true, email: "added@example.test", expiresIn: 900 }),
  sendPhoneOtp: vi.fn().mockResolvedValue(undefined),
  verifyPhoneOtp: vi.fn().mockResolvedValue(undefined),
  refreshUser: vi.fn().mockResolvedValue(undefined),
  logout: vi.fn().mockResolvedValue(undefined),
  updateProfile: vi.fn(),
  user: null as User | null,
}));
vi.mock("../src/auth/auth-client", () => ({
  authClient: { revokeSessions: vi.fn() },
  requestBuyerEmailVerification: mocks.requestEmail,
  sendPhoneOtp: mocks.sendPhoneOtp,
  verifyPhoneOtp: mocks.verifyPhoneOtp,
}));
vi.mock("../src/api/auth", () => ({ updateProfile: mocks.updateProfile }));
vi.mock("../src/contexts/AuthContext", () => ({
  useAuth: () => ({ refreshUser: mocks.refreshUser, logout: mocks.logout }),
  useOptionalAuth: () => ({ user: mocks.user }),
}));
const buyer: User = {
  id: 7,
  name: "Buyer",
  business_name: "Test Shop",
  contact_name: "Test Buyer",
  district: "Colombo",
  business_type: "Retailer",
  role: "buyer",
  status: "active",
  phone: "+94771234567",
  phone_verified: true,
  email: null,
  email_verified: false,
  language_preference: "en",
};

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((promiseResolve, promiseReject) => {
    resolve = promiseResolve;
    reject = promiseReject;
  });
  return { promise, resolve, reject };
}

function submitBusinessProfile() {
  fireEvent.submit(screen.getByLabelText(/Business name/i).closest("form")!);
}
afterEach(() => {
  cleanup();
  mocks.user = null;
  localStorage.removeItem("alpha-language");
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe("profile draft and OTP recovery", () => {
  it.each(["close", "escape", "backdrop", "footer"])(
    "protects an email draft on %s and keeps it on cancel",
    (method) => {
      const onClose = vi.fn();
      render(
        <LanguageProvider fixedLanguage="en">
          <ProfileModal user={buyer} onClose={onClose} />
        </LanguageProvider>,
      );
      const input = screen.getByLabelText(/Email address/i);
      fireEvent.change(input, { target: { value: "draft@example.test" } });
      const dialog = screen.getByRole("dialog");
      if (method === "close")
        fireEvent.click(screen.getByRole("button", { name: "Close profile" }));
      else if (method === "escape") fireEvent.keyDown(dialog, { key: "Escape" });
      else if (method === "backdrop") fireEvent.mouseDown(dialog.previousElementSibling!);
      else fireEvent.click(screen.getByRole("button", { name: "Close", exact: true }));
      const confirmation = screen.getAllByRole("dialog").at(-1)!;
      expect(onClose).not.toHaveBeenCalled();
      fireEvent.click(within(confirmation).getByRole("button", { name: "Cancel", exact: true }));
      expect((input as HTMLInputElement).value).toBe("draft@example.test");
      expect(screen.getAllByRole("dialog")).toHaveLength(1);
      expect(onClose).not.toHaveBeenCalled();
    },
  );

  it("enforces resend cooldown, clears the old OTP, and preserves edits after a send failure", async () => {
    render(
      <LanguageProvider fixedLanguage="en">
        <ProfileModal user={buyer} onClose={vi.fn()} />
      </LanguageProvider>,
    );
    fireEvent.change(screen.getByLabelText(/Business name/i), {
      target: { value: "Unsaved Shop" },
    });
    fireEvent.change(screen.getByLabelText(/New mobile number/i), {
      target: { value: "0777654321" },
    });
    vi.useFakeTimers();
    await act(async () =>
      fireEvent.click(screen.getAllByRole("button", { name: "Send verification code" }).at(-1)!),
    );
    fireEvent.change(screen.getByLabelText("Verification code"), { target: { value: "123456" } });
    const cooldown = screen.getByRole("button", { name: /Resend in/ });
    expect((cooldown as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(cooldown);
    expect(mocks.sendPhoneOtp).toHaveBeenCalledTimes(1);
    for (let second = 0; second < 60; second++) {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1000);
      });
    }
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Resend code" })));
    expect(mocks.sendPhoneOtp).toHaveBeenCalledTimes(2);
    expect((screen.getByLabelText("Verification code") as HTMLInputElement).value).toBe("");
    fireEvent.click(screen.getByRole("button", { name: "Use another mobile number" }));
    expect(screen.queryByLabelText("Verification code")).toBeNull();
    expect((screen.getByLabelText(/New mobile number/i) as HTMLInputElement).disabled).toBe(false);
    expect(screen.getByRole("status").textContent).toMatch(/Resend in/);
    for (let second = 0; second < 60; second++) {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1000);
      });
    }
    mocks.sendPhoneOtp.mockRejectedValueOnce(new Error("offline"));
    await act(async () =>
      fireEvent.click(screen.getAllByRole("button", { name: "Send verification code" }).at(-1)!),
    );
    expect((screen.getByLabelText(/Business name/i) as HTMLInputElement).value).toBe(
      "Unsaved Shop",
    );
    expect(screen.queryByLabelText("Verification code")).toBeNull();
    expect(mocks.verifyPhoneOtp).not.toHaveBeenCalled();
  });

  it("lets a newly registered buyer keep both deferred names empty", () => {
    render(
      <LanguageProvider fixedLanguage="en">
        <ProfileModal user={{ ...buyer, business_name: "", contact_name: "" }} onClose={vi.fn()} />
      </LanguageProvider>,
    );
    const business = screen.getByLabelText(/Business name/i);
    fireEvent.submit(business.closest("form")!);
    expect(business.hasAttribute("required")).toBe(false);
    expect(screen.getByLabelText(/Contact name/i).hasAttribute("required")).toBe(false);
    expect(screen.queryByText("Business name is required.")).toBeNull();
    expect(mocks.updateProfile).not.toHaveBeenCalled();
  });

  it("associates field errors with the first invalid profile field and focuses it", () => {
    const invalidBuyer = {
      ...buyer,
      business_name: "Existing company",
      contact_name: "Existing recipient",
    };
    render(
      <LanguageProvider fixedLanguage="en">
        <ProfileModal user={invalidBuyer} onClose={vi.fn()} />
      </LanguageProvider>,
    );

    const profileForm = screen.getByLabelText(/Business name/i).closest("form")!;
    fireEvent.change(screen.getByLabelText(/Business name/i), { target: { value: " " } });
    fireEvent.change(screen.getByLabelText(/Contact name/i), { target: { value: "" } });
    fireEvent.submit(profileForm);

    const businessName = screen.getByLabelText(/Business name/i);
    const contactName = screen.getByLabelText(/Contact name/i);
    expect(document.activeElement).toBe(businessName);
    expect(businessName.getAttribute("aria-invalid")).toBe("true");
    expect(businessName.getAttribute("aria-describedby")).toBe("profile-business-name-error");
    expect(screen.getByText("Business name is required.")).toBeTruthy();
    expect(contactName.getAttribute("aria-invalid")).toBe("true");
    expect(contactName.getAttribute("aria-describedby")).toBe("profile-contact-name-error");
    expect(screen.getByText("Contact name is required.")).toBeTruthy();
    expect(mocks.updateProfile).not.toHaveBeenCalled();
  });

  it("uses native email validation, supports form submission, and prevents duplicates", async () => {
    const emailBuyer = { ...buyer, email: null };
    let resolveEmail!: (value: { ok: true; email: string; expiresIn: number }) => void;
    mocks.requestEmail.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveEmail = resolve;
      }),
    );
    render(
      <LanguageProvider fixedLanguage="en">
        <ProfileModal user={emailBuyer} onClose={vi.fn()} />
      </LanguageProvider>,
    );
    const email = screen.getByLabelText(/Add email address/i) as HTMLInputElement;
    const emailForm = email.closest("form")!;
    fireEvent.change(email, { target: { value: "not-an-email" } });
    fireEvent.submit(emailForm);
    expect(email.checkValidity()).toBe(false);
    expect(mocks.requestEmail).not.toHaveBeenCalled();

    fireEvent.change(email, { target: { value: "added@example.test" } });
    fireEvent.submit(emailForm);
    fireEvent.submit(emailForm);
    await waitFor(() => expect(mocks.requestEmail).toHaveBeenCalledOnce());
    resolveEmail({ ok: true, email: "added@example.test", expiresIn: 900 });
    await waitFor(() =>
      expect(screen.getAllByText(/Verification link sent/i).length).toBeGreaterThan(0),
    );
  });

  it("reports an email request failure and retains the unverified address for retry", async () => {
    mocks.requestEmail.mockRejectedValueOnce(new Error("offline"));
    render(
      <LanguageProvider fixedLanguage="en">
        <ProfileModal user={buyer} onClose={vi.fn()} />
      </LanguageProvider>,
    );
    const input = screen.getByLabelText<HTMLInputElement>(/Email address/i);
    fireEvent.change(input, { target: { value: "added@example.test" } });
    const form = input.closest("form")!;
    fireEvent.submit(form);
    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toContain(
        translate("en", "emailVerificationFailed"),
      ),
    );
    expect(input.value).toBe("added@example.test");
    expect(mocks.updateProfile).not.toHaveBeenCalled();
    fireEvent.submit(form);
    await screen.findByText(translate("en", "emailVerificationSent"));
  });

  it("uses native six-digit OTP validation while retaining the phone cooldown flow", async () => {
    render(
      <LanguageProvider fixedLanguage="en">
        <ProfileModal user={buyer} onClose={vi.fn()} />
      </LanguageProvider>,
    );
    const phone = screen.getByLabelText(/New mobile number/i) as HTMLInputElement;
    const phoneForm = phone.closest("form")!;
    fireEvent.change(phone, { target: { value: "0777654321" } });
    fireEvent.submit(phoneForm);
    await screen.findByLabelText("Verification code");
    const otp = screen.getByLabelText("Verification code") as HTMLInputElement;
    fireEvent.change(otp, { target: { value: "12345" } });
    fireEvent.submit(phoneForm);
    expect(otp.checkValidity()).toBe(false);
    expect(mocks.verifyPhoneOtp).not.toHaveBeenCalled();

    fireEvent.change(otp, { target: { value: "123456" } });
    fireEvent.submit(phoneForm);
    await waitFor(() =>
      expect(mocks.verifyPhoneOtp).toHaveBeenCalledWith("0777654321", "123456", true),
    );
  });

  it("signs out when phone OTP verification reports an expired session", async () => {
    mocks.verifyPhoneOtp.mockRejectedValueOnce(new RequestError("expired", 401));
    render(
      <LanguageProvider fixedLanguage="en">
        <ProfileModal user={buyer} onClose={vi.fn()} />
      </LanguageProvider>,
    );
    fireEvent.change(screen.getByLabelText(/New mobile number/i), {
      target: { value: "0777654321" },
    });
    fireEvent.click(screen.getAllByRole("button", { name: "Send verification code" }).at(-1)!);
    await screen.findByLabelText("Verification code");
    fireEvent.change(screen.getByLabelText("Verification code"), {
      target: { value: "123456" },
    });
    fireEvent.click(screen.getAllByRole("button", { name: "Verify and continue" }).at(-1)!);
    await waitFor(() => expect(mocks.logout).toHaveBeenCalledOnce());
  });

  it("protects dirty drafts during unload and removes the guard after discard", () => {
    const onClose = vi.fn();
    render(
      <LanguageProvider fixedLanguage="en">
        <ProfileModal user={buyer} onClose={onClose} />
      </LanguageProvider>,
    );
    fireEvent.change(screen.getByLabelText(/Business name/i), {
      target: { value: "Unsaved Shop" },
    });
    const blockedEvent = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(blockedEvent);
    expect(blockedEvent.defaultPrevented).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: "Close profile" }));
    fireEvent.click(screen.getByRole("button", { name: "Discard changes" }));
    const cleanEvent = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(cleanEvent);
    expect(cleanEvent.defaultPrevented).toBe(false);
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("locks the business profile for the whole save transaction and ignores pending edits", async () => {
    const write = deferred<User>();
    const updatedBuyer = { ...buyer, business_name: "Pending Shop" };
    mocks.updateProfile.mockReturnValueOnce(write.promise);
    render(
      <LanguageProvider fixedLanguage="en">
        <ProfileModal user={buyer} onClose={vi.fn()} />
      </LanguageProvider>,
    );

    const businessName = screen.getByLabelText(/Business name/i) as HTMLInputElement;
    const emailDraft = screen.getByLabelText(/Add email address/i) as HTMLInputElement;
    fireEvent.change(emailDraft, { target: { value: "draft@example.test" } });
    fireEvent.change(businessName, { target: { value: updatedBuyer.business_name } });
    submitBusinessProfile();
    await waitFor(() => expect(mocks.updateProfile).toHaveBeenCalledOnce());

    const profileFieldset = businessName.closest("fieldset") as HTMLFieldSetElement | null;
    expect(profileFieldset).not.toBeNull();
    expect(profileFieldset?.disabled).toBe(true);
    expect(emailDraft.disabled).toBe(false);
    fireEvent.change(emailDraft, { target: { value: "updated-draft@example.test" } });
    fireEvent.change(businessName, { target: { value: "Changed while saving" } });
    expect(businessName.value).toBe(updatedBuyer.business_name);
    submitBusinessProfile();
    expect(mocks.updateProfile).toHaveBeenCalledOnce();

    write.resolve(updatedBuyer);
    await waitFor(() =>
      expect((screen.getByLabelText(/Business name/i) as HTMLInputElement).value).toBe(
        updatedBuyer.business_name,
      ),
    );
    expect(
      (screen.getByLabelText(/Business name/i).closest("fieldset") as HTMLFieldSetElement).disabled,
    ).toBe(false);
    expect((screen.getByLabelText(/Add email address/i) as HTMLInputElement).value).toBe(
      "updated-draft@example.test",
    );
  });

  it("keeps the business profile locked while refreshUser is pending", async () => {
    const refresh = deferred<void>();
    const updatedBuyer = { ...buyer, business_name: "Refreshed Shop" };
    mocks.updateProfile.mockResolvedValueOnce(updatedBuyer);
    mocks.refreshUser.mockReturnValueOnce(refresh.promise);
    render(
      <LanguageProvider fixedLanguage="en">
        <ProfileModal user={buyer} onClose={vi.fn()} />
      </LanguageProvider>,
    );

    fireEvent.change(screen.getByLabelText(/Business name/i), {
      target: { value: updatedBuyer.business_name },
    });
    submitBusinessProfile();
    await waitFor(() => expect(mocks.refreshUser).toHaveBeenCalledOnce());
    expect(
      (screen.getByLabelText(/Business name/i).closest("fieldset") as HTMLFieldSetElement).disabled,
    ).toBe(true);

    refresh.resolve();
    await waitFor(() => expect(screen.getByText("Profile saved.")).toBeTruthy());
    expect(
      (screen.getByLabelText(/Business name/i).closest("fieldset") as HTMLFieldSetElement).disabled,
    ).toBe(false);
  });

  it("preserves the draft after a rejected profile update so retry can succeed", async () => {
    const updatedBuyer = { ...buyer, business_name: "Retry Shop" };
    mocks.updateProfile
      .mockRejectedValueOnce(new RequestError("Unprocessable entity", 422))
      .mockResolvedValueOnce(updatedBuyer);
    render(
      <LanguageProvider fixedLanguage="en">
        <ProfileModal user={buyer} onClose={vi.fn()} />
      </LanguageProvider>,
    );

    const businessName = screen.getByLabelText(/Business name/i) as HTMLInputElement;
    fireEvent.change(businessName, { target: { value: updatedBuyer.business_name } });
    submitBusinessProfile();
    await waitFor(() => expect(screen.getByRole("alert")).toBeTruthy());
    expect(businessName.value).toBe(updatedBuyer.business_name);
    expect((businessName.closest("fieldset") as HTMLFieldSetElement).disabled).toBe(false);

    submitBusinessProfile();
    await waitFor(() => expect(mocks.updateProfile).toHaveBeenCalledTimes(2));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("keeps a confirmed profile save successful when refreshUser fails", async () => {
    const updatedBuyer = { ...buyer, business_name: "Refresh Retry Shop" };
    mocks.updateProfile.mockResolvedValue(updatedBuyer);
    mocks.refreshUser.mockRejectedValueOnce(new Error("refresh failed"));
    render(
      <LanguageProvider fixedLanguage="en">
        <ProfileModal user={buyer} onClose={vi.fn()} />
      </LanguageProvider>,
    );

    const businessName = screen.getByLabelText(/Business name/i) as HTMLInputElement;
    fireEvent.change(businessName, { target: { value: updatedBuyer.business_name } });
    submitBusinessProfile();
    await waitFor(() =>
      expect(
        screen.getByText(
          "Profile saved. Account status could not refresh; reload before making another change.",
        ),
      ).toBeTruthy(),
    );
    expect(businessName.value).toBe(updatedBuyer.business_name);
    expect((businessName.closest("fieldset") as HTMLFieldSetElement).disabled).toBe(false);
    expect(mocks.updateProfile).toHaveBeenCalledOnce();
  });

  it("keeps a separate email draft dirty after a successful profile save", async () => {
    const updatedBuyer = { ...buyer, business_name: "Saved Shop" };
    mocks.updateProfile.mockResolvedValueOnce(updatedBuyer);
    render(
      <LanguageProvider fixedLanguage="en">
        <ProfileModal user={buyer} onClose={vi.fn()} />
      </LanguageProvider>,
    );

    fireEvent.change(screen.getByLabelText(/Add email address/i), {
      target: { value: "draft@example.test" },
    });
    fireEvent.change(screen.getByLabelText(/Business name/i), {
      target: { value: updatedBuyer.business_name },
    });
    submitBusinessProfile();
    await waitFor(() => expect(screen.getByText("Profile saved.")).toBeTruthy());

    const unloadEvent = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(unloadEvent);
    expect(unloadEvent.defaultPrevented).toBe(true);
    expect((screen.getByLabelText(/Add email address/i) as HTMLInputElement).value).toBe(
      "draft@example.test",
    );
  });
});

function LanguageProvider(props: React.ComponentProps<typeof BaseLanguageProvider>) {
  return (
    <BaseLanguageProvider {...props}>
      <QueryProvider>{props.children}</QueryProvider>
    </BaseLanguageProvider>
  );
}

describe("language preference feedback", () => {
  it("keeps the selected language and retries only the failed preference write", async () => {
    mocks.user = buyer;
    mocks.updateProfile.mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce(buyer);
    render(
      <LanguageProvider>
        <LanguageSwitcher />
      </LanguageProvider>,
    );

    const selector = screen.getByRole<HTMLSelectElement>("combobox");
    fireEvent.change(selector, { target: { value: "ta" } });
    const notice = await screen.findByRole("status");
    expect(notice.textContent).toBe(translate("ta", "languageAccountSaveFailed"));
    expect(selector.value).toBe("ta");
    fireEvent.click(screen.getByRole("button", { name: translate("ta", "retry") }));
    await waitFor(() => expect(screen.queryByRole("status")).toBeNull());
    expect(mocks.updateProfile.mock.calls).toEqual([
      [{ language_preference: "ta" }],
      [{ language_preference: "ta" }],
    ]);
  });

  it("does not carry a pending preference failure to another account", async () => {
    const write = deferred<User>();
    mocks.user = buyer;
    mocks.updateProfile.mockReturnValueOnce(write.promise);
    const view = (
      <LanguageProvider>
        <LanguageSwitcher />
      </LanguageProvider>
    );
    const { rerender } = render(view);
    const selector = screen.getByRole<HTMLSelectElement>("combobox");
    fireEvent.change(selector, { target: { value: "ta" } });
    expect(selector.disabled).toBe(true);
    mocks.user = { ...buyer, id: buyer.id + 1 };
    rerender(
      <LanguageProvider>
        <LanguageSwitcher />
      </LanguageProvider>,
    );
    await act(async () => write.reject(new Error("offline")));
    expect(selector.value).toBe("en");
    expect(selector.disabled).toBe(false);
    expect(screen.queryByRole("status")).toBeNull();
  });
});
