import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "../src/i18n";
import AuthReadBoundaryScreen from "../src/components/common/AuthReadBoundaryScreen";

afterEach(() => {
  cleanup();
});

describe("auth read boundary screen", () => {
  it("explains unavailable identity reads and offers retry and sign-out actions", async () => {
    const onRetry = vi.fn().mockResolvedValue(undefined);
    const onLogout = vi.fn().mockResolvedValue(undefined);
    render(
      <LanguageProvider fixedLanguage="en">
        <AuthReadBoundaryScreen state="unavailable" onRetry={onRetry} onLogout={onLogout} />
      </LanguageProvider>,
    );

    expect(screen.getByRole("heading", { name: "We couldn't verify your account" })).toBeTruthy();
    expect(screen.getByText(/Your private data is hidden/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Retry account check" }));
    await waitFor(() => expect(onRetry).toHaveBeenCalledOnce());
    const signOut = screen.getByRole("button", { name: "Sign out" });
    await waitFor(() => expect(signOut.hasAttribute("disabled")).toBe(false));
    fireEvent.click(signOut);
    await waitFor(() => expect(onLogout).toHaveBeenCalledOnce());
  });
});
