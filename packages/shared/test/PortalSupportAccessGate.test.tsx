import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "../src/i18n";
import PortalSupportAccessGate from "../src/components/common/PortalSupportAccessGate";

afterEach(cleanup);

describe("PortalSupportAccessGate", () => {
  it("explains the shared elevation requirement and links to Super Admin", () => {
    render(
      <LanguageProvider>
        <PortalSupportAccessGate portalLabel="ADMIN CONSOLE" onLogout={vi.fn()} />
      </LanguageProvider>,
    );

    expect(screen.getByRole("heading", { name: "Super Admin verification required" })).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toContain("Open the Super Admin Portal");
    expect(screen.getByRole("link", { name: /Open Super Admin Portal/ }).getAttribute("href")).toBe(
      "http://localhost:5175",
    );
  });

  it("keeps logout available while the support session is not elevated", async () => {
    const onLogout = vi.fn().mockResolvedValue(undefined);
    render(
      <LanguageProvider>
        <PortalSupportAccessGate portalLabel="BUYER PORTAL" onLogout={onLogout} />
      </LanguageProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Logout" }));
    await waitFor(() => expect(onLogout).toHaveBeenCalledOnce());
  });
});
