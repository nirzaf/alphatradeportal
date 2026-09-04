import { act, type RefObject } from "react";
import { createRoot, type Root } from "react-dom/client";
import { fireEvent } from "@testing-library/react";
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
  const originalMatchMedia = window.matchMedia;

  function mockMatchMedia(matches: boolean) {
    let listener: ((event: MediaQueryListEvent) => void) | undefined;
    const mediaQuery = {
      matches,
      media: "(max-width: 767px)",
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn((_event: string, callback: EventListener) => {
        listener = callback as unknown as (event: MediaQueryListEvent) => void;
      }),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(() => true),
    } as unknown as MediaQueryList;
    Object.defineProperty(window, "matchMedia", {
      configurable: true,
      value: vi.fn(() => mediaQuery),
    });
    return {
      mediaQuery,
      setMatches(next: boolean) {
        Object.defineProperty(mediaQuery, "matches", {
          configurable: true,
          value: next,
        });
        listener?.(new Event("change") as unknown as MediaQueryListEvent);
      },
    };
  }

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
    Object.defineProperty(window, "matchMedia", {
      configurable: true,
      value: originalMatchMedia,
    });
    document.body.classList.remove("is-scroll-locked");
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

  it("traps mobile drawer focus, ignores hidden controls, and restores the trigger on Escape", async () => {
    mockMatchMedia(true);
    const onClose = vi.fn();
    const triggerRef = { current: null } as RefObject<HTMLButtonElement | null>;
    const outside = document.createElement("button");
    outside.type = "button";
    outside.textContent = "Outside";
    container.appendChild(outside);

    await act(async () =>
      root.render(
        <LanguageProvider>
          <>
            <SuperAdminNavTrigger mobileNavOpen triggerRef={triggerRef} onToggle={vi.fn()} />
            <SuperAdminNavigation
              section="overview"
              navigation={[["overview", Activity, "Overview"]]}
              baseDomain="example.test"
              mobileNavOpen
              onClose={onClose}
              onNavigate={vi.fn()}
              triggerRef={triggerRef}
            />
          </>
        </LanguageProvider>,
      ),
    );
    await act(async () => {
      await new Promise<void>((resolve) => window.requestAnimationFrame(() => resolve()));
    });

    const aside = container.querySelector<HTMLElement>("#super-admin-navigation");
    expect(aside).toBeTruthy();
    expect(document.body.classList.contains("is-scroll-locked")).toBe(true);
    const candidates = Array.from(
      aside!.querySelectorAll<HTMLElement>(
        'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
      ),
    );
    const first = candidates[0]!;
    const last = candidates[candidates.length - 1]!;
    expect(document.activeElement).toBe(first);

    outside.focus();
    fireEvent.keyDown(document, { key: "Tab" });
    expect(document.activeElement).toBe(first);

    first.focus();
    fireEvent.keyDown(document, { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(last);

    last.focus();
    fireEvent.keyDown(document, { key: "Tab" });
    expect(document.activeElement).toBe(first);

    for (const element of candidates) element.style.display = "none";
    outside.focus();
    fireEvent.keyDown(document, { key: "Tab" });
    expect(document.activeElement).toBe(aside);

    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).toHaveBeenCalledOnce();
    expect(document.activeElement).toBe(triggerRef.current);
  });

  it("updates mobile drawer semantics when the viewport changes", async () => {
    const { mediaQuery, setMatches } = mockMatchMedia(true);
    await act(async () =>
      root.render(
        <LanguageProvider>
          <SuperAdminNavigation
            section="overview"
            navigation={[]}
            baseDomain="example.test"
            mobileNavOpen={false}
            onClose={vi.fn()}
            onNavigate={vi.fn()}
          />
        </LanguageProvider>,
      ),
    );

    const aside = container.querySelector<HTMLElement>("#super-admin-navigation");
    expect(aside?.getAttribute("aria-hidden")).toBe("true");
    expect(aside?.getAttribute("inert")).toBe("");
    expect(mediaQuery.addEventListener).toHaveBeenCalledWith("change", expect.any(Function));

    await act(async () => setMatches(false));
    expect(aside?.getAttribute("aria-hidden")).toBeNull();
    expect(aside?.getAttribute("inert")).toBeNull();
  });
});
