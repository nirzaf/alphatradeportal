import { act, type RefObject } from "react";
import { createRoot, type Root } from "react-dom/client";
import { describe, expect, it, beforeEach, afterEach, vi } from "vitest";
import { Activity } from "lucide-react";
import { LanguageProvider } from "@alphatrade/shared";
import SuperAdminNavigation, { SuperAdminNavTrigger } from "@/components/SuperAdminNavigation";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("Super Admin mobile navigation", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it("exposes a menu button, drawer, scrim, and active section", async () => {
    const triggerRef = { current: null } as RefObject<HTMLButtonElement | null>;
    await act(async () => root.render(<LanguageProvider><><SuperAdminNavTrigger mobileNavOpen triggerRef={triggerRef} onToggle={vi.fn()} /><SuperAdminNavigation section="users" navigation={[["users", Activity, "All users"]]} baseDomain="example.test" mobileNavOpen onClose={vi.fn()} onNavigate={vi.fn()} /></></LanguageProvider>));

    const trigger = container.querySelector<HTMLButtonElement>(".superAdminNavTrigger");
    expect(trigger?.getAttribute("aria-expanded")).toBe("true");
    expect(container.querySelector("#super-admin-navigation")).toBeTruthy();
    expect(container.querySelector(".superAdminNavScrim")).toBeTruthy();
    expect(container.querySelector(".superAdminNav button.active")?.textContent).toContain("All users");
    expect(container.querySelector(".adminConsoleLink")?.textContent).toContain("ADMIN CONSOLE");
  });

  it("sends navigation and close actions through semantic controls", async () => {
    const onClose = vi.fn();
    const onNavigate = vi.fn();
    const triggerRef = { current: null } as RefObject<HTMLButtonElement | null>;
    await act(async () => root.render(<LanguageProvider><><SuperAdminNavTrigger mobileNavOpen triggerRef={triggerRef} onToggle={vi.fn()} /><SuperAdminNavigation section="overview" navigation={[["overview", Activity, "Overview"], ["users", Activity, "All users"]]} baseDomain="example.test" mobileNavOpen onClose={onClose} onNavigate={onNavigate} /></></LanguageProvider>));

    container.querySelector<HTMLButtonElement>(".superAdminNavScrim")?.click();
    container.querySelector<HTMLButtonElement>(".superAdminNav button:nth-child(2)")?.click();
    expect(onClose).toHaveBeenCalledOnce();
    expect(onNavigate).toHaveBeenCalledWith("users");
  });
});
