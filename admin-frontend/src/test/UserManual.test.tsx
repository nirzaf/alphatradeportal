import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "@alphatrade/shared";
import AdminUserManual from "@/components/manual/AdminUserManual";

function renderManual(onNavigate = vi.fn()) {
  return {
    onNavigate,
    ...render(
      <LanguageProvider>
        <AdminUserManual onNavigate={onNavigate} />
      </LanguageProvider>,
    ),
  };
}

describe("Admin user manual", () => {
  afterEach(() => cleanup());

  it("renders the localized guide and an accessible screen reference", () => {
    renderManual();

    expect(screen.getByTestId("admin-user-manual")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "User manual" })).toBeTruthy();
    expect(
      screen.getByLabelText("Overview and daily triage — Screen reference"),
    ).toBeTruthy();
    expect(
      screen
        .getByRole("button", { name: /Overview and daily triage/ })
        .getAttribute("aria-expanded"),
    ).toBe("true");
  });

  it("opens a topic and links the operator to its live section", () => {
    const { onNavigate } = renderManual();

    fireEvent.click(
      screen.getByRole("button", { name: /Review and manage buyers/ }),
    );
    expect(
      screen
        .getByRole("button", { name: /Review and manage buyers/ })
        .getAttribute("aria-expanded"),
    ).toBe("true");
    expect(
      screen.getByLabelText("Review and manage buyers — Screen reference"),
    ).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /Open section/ }));
    expect(onNavigate).toHaveBeenCalledWith("buyers");
  });

  it("keeps the security topic in the manual without navigating away", () => {
    const { onNavigate } = renderManual();

    fireEvent.click(
      screen.getByRole("button", { name: /Security and safe operations/ }),
    );
    expect(screen.getByText("Protected workspace")).toBeTruthy();
    expect(onNavigate).not.toHaveBeenCalled();
  });
});
