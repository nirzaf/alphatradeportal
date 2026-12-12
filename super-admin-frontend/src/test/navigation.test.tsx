import { BrowserRouter } from "react-router-dom";
import { act, useRef, useState, type RefObject } from "react";
import { createRoot, type Root } from "react-dom/client";
import { fireEvent, screen } from "@testing-library/react";
import { describe, expect, it, beforeEach, afterEach, vi } from "vitest";
import { Activity } from "lucide-react";
import { Dialog, LanguageProvider } from "@alphatrade/shared";
import SuperAdminNavigation, { SuperAdminNavTrigger } from "@/components/SuperAdminNavigation";

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

function NestedNavigationHarness() {
  const [open, setOpen] = useState(false);
  const [dialogOpen, setDialogOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  return (
    <BrowserRouter>
      <LanguageProvider fixedLanguage="en">
        <SuperAdminNavTrigger
          mobileNavOpen={open}
          triggerRef={triggerRef}
          onToggle={() => setOpen(!open)}
        />
        <SuperAdminNavigation
          section="overview"
          navigation={[["overview", Activity, "Overview"]]}
          baseDomain="example.test"
          mobileNavOpen={open}
          onClose={() => setOpen(false)}
          onNavigate={() => setDialogOpen(true)}
          triggerRef={triggerRef}
        />
        {dialogOpen && (
          <Dialog
            title="Nested action"
            closeLabel="Close action"
            onClose={() => setDialogOpen(false)}
          >
            <button type="button">Confirm action</button>
          </Dialog>
        )}
      </LanguageProvider>
    </BrowserRouter>
  );
}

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
    expect(document.body.style.overflow).toBe("");
  });

  it("exposes a menu button, drawer, scrim, and active section", async () => {
    Object.defineProperty(window, "location", {
      configurable: true,
      value: { hostname: "superadmin.example.test", protocol: "https:" },
    });
    const triggerRef = { current: null } as RefObject<HTMLButtonElement | null>;
    await act(async () =>
      root.render(
        <BrowserRouter>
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
          </LanguageProvider>
        </BrowserRouter>,
      ),
    );

    const trigger = container.querySelector<HTMLButtonElement>(
      'button[aria-controls="super-admin-navigation"]',
    );
    expect(trigger?.getAttribute("aria-expanded")).toBe("true");
    expect(container.querySelector("#super-admin-navigation")).toBeTruthy();
    const scrim = container.querySelector<HTMLButtonElement>('button[aria-label="Close menu"]');
    expect(scrim).toBeTruthy();
    const activeSection = container.querySelector<HTMLAnchorElement>('a[aria-current="page"]');
    expect(activeSection?.textContent).toContain("All users");
    fireEvent.click(
      container.querySelector<HTMLButtonElement>('button[aria-label="Support access"]')!,
    );
    expect(screen.getByRole("heading", { name: "Support access" })).toBeTruthy();
    const portalLinks = screen.getAllByRole("link", {
      name: /portal|console/i,
    }) as HTMLAnchorElement[];
    expect(portalLinks.map((link) => link.textContent?.trim())).toEqual([
      "BUYER PORTAL",
      "ADMIN CONSOLE",
    ]);
    for (const link of portalLinks) {
      expect(link.target).toBe("_blank");
      expect(link.getAttribute("rel")).toBe("noopener noreferrer");
    }
    expect(portalLinks).toHaveLength(2);
  });

  it("sends navigation and close actions through semantic controls", async () => {
    const onClose = vi.fn();
    const onNavigate = vi.fn();
    const triggerRef = { current: null } as RefObject<HTMLButtonElement | null>;
    await act(async () =>
      root.render(
        <BrowserRouter>
          <LanguageProvider>
            <>
              <SuperAdminNavTrigger mobileNavOpen triggerRef={triggerRef} onToggle={vi.fn()} />
              <SuperAdminNavigation
                section="overview"
                navigation={[
                  ["overview", Activity, "Overview"],
                  ["users", Activity, "All users"],
                  ["settings", Activity, "System settings"],
                  ["feedback", Activity, "Feedback"],
                  ["logs", Activity, "Live logs"],
                  ["health", Activity, "System health"],
                ]}
                baseDomain="example.test"
                mobileNavOpen
                onClose={onClose}
                onNavigate={onNavigate}
              />
            </>
          </LanguageProvider>
        </BrowserRouter>,
      ),
    );

    const search = screen.getByRole("searchbox", { name: "Find a section" });
    fireEvent.change(search, { target: { value: "System" } });
    fireEvent.keyDown(search, { key: "Enter" });
    expect(onNavigate).not.toHaveBeenCalled();
    expect(screen.queryByRole("link", { name: "All users" })).toBeNull();
    fireEvent.change(search, { target: { value: "logs live" } });
    fireEvent.keyDown(search, { key: "Enter" });
    expect(onNavigate).toHaveBeenCalledWith("logs");
    fireEvent.keyDown(search, { key: "Escape" });
    expect(onClose).not.toHaveBeenCalled();
    expect(search).toHaveProperty("value", "");
    container.querySelector<HTMLButtonElement>('button[aria-label="Close menu"]')?.click();
    expect(onClose).toHaveBeenCalledOnce();
    const navButtons = container.querySelectorAll<HTMLAnchorElement>(
      "#super-admin-navigation nav a",
    );
    navButtons[1]?.click();
    expect(onNavigate).toHaveBeenCalledWith("users");
  });

  it("keeps direct portal links native and exposes separate support actions", async () => {
    const onOpenAs = vi.fn();
    const onClose = vi.fn();
    const triggerRef = { current: null } as RefObject<HTMLButtonElement | null>;
    await act(async () =>
      root.render(
        <BrowserRouter>
          <LanguageProvider>
            <SuperAdminNavigation
              section="overview"
              navigation={[["overview", Activity, "Overview"]]}
              baseDomain="example.test"
              mobileNavOpen
              onClose={onClose}
              onNavigate={vi.fn()}
              onOpenAs={onOpenAs}
            />
          </LanguageProvider>
        </BrowserRouter>,
      ),
    );
    fireEvent.click(screen.getByRole("button", { name: "Support access" }));
    const buyerLink = screen.getByRole("link", { name: /buyer portal/i }) as HTMLAnchorElement;
    const adminLink = screen.getByRole("link", { name: /admin console/i }) as HTMLAnchorElement;
    expect(buyerLink.target).toBe("_blank");
    expect(adminLink.target).toBe("_blank");
    expect(buyerLink.rel).toBe("noopener noreferrer");
    expect(adminLink.rel).toBe("noopener noreferrer");

    const preventNavigation = (event: MouseEvent) => event.preventDefault();
    document.addEventListener("click", preventNavigation);
    try {
      fireEvent.click(buyerLink, { ctrlKey: true });
      fireEvent.click(adminLink, { button: 1 });
    } finally {
      document.removeEventListener("click", preventNavigation);
    }
    expect(onOpenAs).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Open as Buyer" }));
    fireEvent.click(screen.getByRole("button", { name: "Support access" }));
    fireEvent.click(screen.getByRole("button", { name: "Open as Admin" }));
    fireEvent.click(screen.getByRole("button", { name: "Support access" }));
    fireEvent.click(screen.getByRole("button", { name: "Open as Catalog Staff" }));
    expect(onOpenAs).toHaveBeenNthCalledWith(1, "buyer");
    expect(onOpenAs).toHaveBeenNthCalledWith(2, "admin");
    expect(onOpenAs).toHaveBeenNthCalledWith(3, "catalog_staff");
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
        <BrowserRouter>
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
          </LanguageProvider>
        </BrowserRouter>,
      ),
    );
    await act(async () => {
      await new Promise<void>((resolve) => window.requestAnimationFrame(() => resolve()));
    });

    const aside = container.querySelector<HTMLElement>("#super-admin-navigation");
    expect(aside).toBeTruthy();
    expect(document.body.style.overflow).toBe("hidden");
    const candidates = Array.from(
      aside!.querySelectorAll<HTMLElement>(
        'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
      ),
    );
    const first = candidates[0]!;
    const last = candidates[candidates.length - 1]!;
    expect(document.activeElement).toBe(aside);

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

  it("keeps the drawer open and locked when Escape dismisses a nested dialog, then restores its trigger", async () => {
    mockMatchMedia(true);
    await act(async () => root.render(<NestedNavigationHarness />));
    const trigger = container.querySelector<HTMLButtonElement>(
      'button[aria-controls="super-admin-navigation"]',
    )!;
    act(() => trigger.focus());
    await act(async () => fireEvent.click(trigger));
    const link = container.querySelector<HTMLAnchorElement>('a[aria-current="page"]')!;
    act(() => link.focus());
    await act(async () => fireEvent.click(link));
    await act(async () => {
      await new Promise<void>((resolve) => window.requestAnimationFrame(() => resolve()));
    });
    expect(container.querySelectorAll('[role="dialog"]')).toHaveLength(2);
    const action = container.querySelector<HTMLElement>(
      '[role="dialog"]:not(#super-admin-navigation)',
    )!;
    expect(document.activeElement).toBe(action);
    await act(async () => fireEvent.keyDown(document, { key: "Escape" }));
    expect(container.querySelectorAll('[role="dialog"]')).toHaveLength(1);
    expect(document.body.style.overflow).toBe("hidden");
    expect(document.activeElement).toBe(link);
    await act(async () => fireEvent.keyDown(document, { key: "Escape" }));
    expect(container.querySelector('[role="dialog"]')).toBeNull();
    expect(document.body.style.overflow).toBe("");
    expect(document.activeElement).toBe(trigger);
  });

  it("restores trigger focus and releases the shared scroll lock after backdrop dismissal", async () => {
    mockMatchMedia(true);
    await act(async () => root.render(<NestedNavigationHarness />));
    const trigger = container.querySelector<HTMLButtonElement>(
      'button[aria-controls="super-admin-navigation"]',
    )!;
    act(() => trigger.focus());
    await act(async () => fireEvent.click(trigger));
    const backdrop = container.querySelector<HTMLButtonElement>('button[aria-label="Close menu"]')!;
    act(() => backdrop.focus());
    await act(async () => fireEvent.click(backdrop));
    expect(container.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(trigger);
    expect(document.body.style.overflow).toBe("");
  });

  it("updates mobile drawer semantics when the viewport changes", async () => {
    const { mediaQuery, setMatches } = mockMatchMedia(true);
    await act(async () =>
      root.render(
        <BrowserRouter>
          <LanguageProvider>
            <SuperAdminNavigation
              section="overview"
              navigation={[]}
              baseDomain="example.test"
              mobileNavOpen={false}
              onClose={vi.fn()}
              onNavigate={vi.fn()}
            />
          </LanguageProvider>
        </BrowserRouter>,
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
