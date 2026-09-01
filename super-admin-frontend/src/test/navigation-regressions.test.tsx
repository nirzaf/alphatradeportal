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

    const usersButton = screen.getByRole("button", { name: "All users" });
    fireEvent.mouseEnter(usersButton);
    fireEvent.focus(usersButton);
    fireEvent.click(usersButton);

    expect(onPrefetch).toHaveBeenNthCalledWith(1, "users");
    expect(onPrefetch).toHaveBeenNthCalledWith(2, "users");
    expect(onNavigate).toHaveBeenCalledWith("users");
  });
});
