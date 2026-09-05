import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BrowserRouter, useLocation, useSearchParams } from "react-router-dom";
import { LanguageProvider } from "@alphatrade/shared";
import SuperAdminNavigation from "@/components/SuperAdminNavigation";
import { Activity, Users } from "lucide-react";

function HistoryProbe() {
  const [searchParams, setSearchParams] = useSearchParams();
  const location = useLocation();
  return (
    <div>
      <button
        type="button"
        onClick={() =>
          setSearchParams(
            (current) => {
              const next = new URLSearchParams(current);
              next.set("section", "users");
              next.set("userPage", "2");
              return next;
            },
            { replace: false },
          )
        }
      >
        Open users
      </button>
      <output>{`${location.pathname}${location.search}:${searchParams.toString()}`}</output>
    </div>
  );
}

afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "/");
});

describe("Super Admin navigation regressions", () => {
  it("provides bookmarkable sidebar links and leaves modified clicks to the browser", () => {
    window.history.replaceState(null, "", "/?section=logs&logSearch=timeout&keep=1");
    const onNavigate = vi.fn();
    render(
      <BrowserRouter>
        <LanguageProvider fixedLanguage="en">
          <SuperAdminNavigation
            section="logs"
            navigation={[
              ["overview", Activity, "Overview"],
              ["users", Users, "All users"],
            ]}
            baseDomain="example.test"
            mobileNavOpen={false}
            onClose={vi.fn()}
            onNavigate={onNavigate}
          />
        </LanguageProvider>
      </BrowserRouter>,
    );
    const link = screen.getByRole("link", { name: "All users" });
    const destination = new URL(link.getAttribute("href")!, window.location.origin);
    expect(destination.searchParams.get("section")).toBe("users");
    expect(destination.searchParams.get("logSearch")).toBe("timeout");
    expect(destination.searchParams.get("keep")).toBe("1");
    const prevented: boolean[] = [];
    // Observe React's decision, then prevent jsdom from attempting real navigation.
    const observeClick = (event: MouseEvent) => {
      prevented.push(event.defaultPrevented);
      event.preventDefault();
    };
    document.addEventListener("click", observeClick);
    try {
      for (const modifier of [
        { ctrlKey: true },
        { metaKey: true },
        { shiftKey: true },
        { altKey: true },
        { button: 1 },
      ]) {
        fireEvent.click(link, modifier);
      }
      expect(prevented).toEqual([false, false, false, false, false]);
      expect(onNavigate).not.toHaveBeenCalled();
      fireEvent.click(link);
      expect(prevented.at(-1)).toBe(true);
    } finally {
      document.removeEventListener("click", observeClick);
    }
    expect(onNavigate).toHaveBeenCalledWith("users");
    expect(
      new URL(
        screen.getByRole("link", { name: "Overview" }).getAttribute("href")!,
        window.location.origin,
      ).searchParams.has("section"),
    ).toBe(false);
  });
  it("[NAV-SUPER-001 NAV-SUPER-005] follows browser Back and Forward without stale local route state", async () => {
    window.history.replaceState(null, "", "/?section=overview&keep=1");
    render(
      <BrowserRouter>
        <HistoryProbe />
      </BrowserRouter>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Open users" }));
    await waitFor(() => expect(window.location.search).toContain("section=users"));
    window.history.back();
    await waitFor(() => expect(window.location.search).toBe("?section=overview&keep=1"));
    window.history.forward();
    await waitFor(() => expect(window.location.search).toContain("userPage=2"));
  });

  it("[NAV-SUPER-002] exposes only typed workspace keys and preloads the selected destination", () => {
    const onNavigate = vi.fn();
    const onPrefetch = vi.fn();
    render(
      <LanguageProvider fixedLanguage="en">
        <BrowserRouter>
          <SuperAdminNavigation
            section="overview"
            navigation={[
              ["overview", Activity, "Overview"],
              ["users", Users, "All users"],
            ]}
            baseDomain="example.test"
            mobileNavOpen={false}
            onClose={vi.fn()}
            onNavigate={onNavigate}
            onPrefetch={onPrefetch}
          />
        </BrowserRouter>
      </LanguageProvider>,
    );

    const usersButton = screen.getByRole("link", { name: "All users" });
    fireEvent.mouseEnter(usersButton);
    fireEvent.focus(usersButton);
    fireEvent.click(usersButton);

    expect(onPrefetch).toHaveBeenNthCalledWith(1, "users");
    expect(onPrefetch).toHaveBeenNthCalledWith(2, "users");
    expect(onNavigate).toHaveBeenCalledWith("users");
  });
});
