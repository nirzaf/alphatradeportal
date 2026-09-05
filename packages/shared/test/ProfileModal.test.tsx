import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import ProfileModal from "../src/components/common/ProfileModal";
import { LanguageProvider } from "../src/i18n";
import type { User } from "../src/types";

const mocks = vi.hoisted(() => ({
  sendPhoneOtp: vi.fn().mockResolvedValue(undefined),
  verifyPhoneOtp: vi.fn().mockResolvedValue(undefined),
  refreshUser: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("../src/auth/auth-client", () => ({
  authClient: { revokeSessions: vi.fn() },
  requestBuyerEmailVerification: vi.fn(),
  sendPhoneOtp: mocks.sendPhoneOtp,
  verifyPhoneOtp: mocks.verifyPhoneOtp,
}));
vi.mock("../src/contexts/AuthContext", () => ({
  useAuth: () => ({ refreshUser: mocks.refreshUser }),
  useOptionalAuth: () => null,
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
afterEach(() => {
  cleanup();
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
});
