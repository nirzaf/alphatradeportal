import { act, type RefObject } from "react";
import { createRoot, type Root } from "react-dom/client";
import { describe, expect, it, beforeEach, afterEach, vi } from "vitest";
import { Activity } from "lucide-react";
import { LanguageProvider } from "@alphatrade/shared";
import SuperAdminNavigation, { SuperAdminNavTrigger } from "@/components/SuperAdminNavigation";

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

describe("Super Admin mobile navigation", () => {
  let container: HTMLDivElement;
  let root: Root;
  const originalLocation = window.location;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    Object.defineProperty(window, "location", {
      configurable: true,
      value: originalLocation,
    });
  });

  it("exposes a menu button, drawer, scrim, and active section", async () => {
    Object.defineProperty(window, "location", {
      configurable: true,
      value: { hostname: "superadmin.example.test", protocol: "https:" },
    });
    const triggerRef = { current: null } as RefObject<HTMLButtonElement | null>;
    await act(async () =>
      root.render(
        <LanguageProvider>
          <>
            <SuperAdminNavTrigger mobileNavOpen triggerRef={triggerRef} onToggle={vi.fn()} />
            <SuperAdminNavigation
              section="users"
              navigation={[["users", Activity, "All users"]]}
              baseDomain="example.test"
              mobileNavOpen
              onClose={vi.fn()}
              onNavigate={vi.fn()}
            />
          </>
        </LanguageProvider>,
      ),
    );

    const trigger = container.querySelector<HTMLButtonElement>(
      'button[aria-controls="super-admin-navigation"]',
    );
    expect(trigger?.getAttribute("aria-expanded")).toBe("true");
    expect(container.querySelector("#super-admin-navigation")).toBeTruthy();
    const scrim = container.querySelector<HTMLButtonElement>('button[aria-label="Close menu"]');
    expect(scrim).toBeTruthy();
    const activeSection = container.querySelector<HTMLButtonElement>('button[aria-current="page"]');
    expect(activeSection?.textContent).toContain("All users");
    expect(container.querySelector('a[href="https://admin.example.test"]')?.textContent).toContain(
      "ADMIN CONSOLE",
    );
    expect(container.querySelector('a[href="https://example.test"]')?.textContent).toContain(
      "BUYER PORTAL",
    );
    for (const link of container.querySelectorAll('a[target="_blank"]')) {
      expect(link.getAttribute("rel")).toBe("noopener noreferrer");
    }
    expect(container.querySelectorAll('a[target="_blank"]')).toHaveLength(2);
  });

  it("sends navigation and close actions through semantic controls", async () => {
    const onClose = vi.fn();
    const onNavigate = vi.fn();
    const triggerRef = { current: null } as RefObject<HTMLButtonElement | null>;
    await act(async () =>
      root.render(
        <LanguageProvider>
          <>
            <SuperAdminNavTrigger mobileNavOpen triggerRef={triggerRef} onToggle={vi.fn()} />
            <SuperAdminNavigation
              section="overview"
              navigation={[
                ["overview", Activity, "Overview"],
                ["users", Activity, "All users"],
              ]}
              baseDomain="example.test"
              mobileNavOpen
              onClose={onClose}
              onNavigate={onNavigate}
            />
          </>
        </LanguageProvider>,
      ),
    );

    container.querySelector<HTMLButtonElement>('button[aria-label="Close menu"]')?.click();
    expect(onClose).toHaveBeenCalledOnce();
    const navButtons = container.querySelectorAll<HTMLButtonElement>(
      "#super-admin-navigation nav button",
    );
    navButtons[1]?.click();
    expect(onNavigate).toHaveBeenCalledWith("users");
  });

  it("opens the support picker from the portal links when configured", async () => {
    const onOpenAs = vi.fn();
    const triggerRef = { current: null } as RefObject<HTMLButtonElement | null>;
    await act(async () =>
      root.render(
        <LanguageProvider>
          <SuperAdminNavigation
            section="overview"
            navigation={[["overview", Activity, "Overview"]]}
            baseDomain="example.test"
            mobileNavOpen
            onClose={vi.fn()}
            onNavigate={vi.fn()}
            onOpenAs={onOpenAs}
          />
        </LanguageProvider>,
      ),
    );
    container.querySelector<HTMLAnchorElement>('a[aria-label="BUYER PORTAL"]')?.click();
    container.querySelector<HTMLAnchorElement>('a[aria-label="ADMIN CONSOLE"]')?.click();
    expect(onOpenAs).toHaveBeenNthCalledWith(1, "buyer");
    expect(onOpenAs).toHaveBeenNthCalledWith(2, "admin");
    void triggerRef;
  });
});
