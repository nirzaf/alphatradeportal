import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { BrowserRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "@alphatrade/shared";
import { RequestError } from "@alphatrade/shared/api";
import CommunicationUsagePanel from "@/components/CommunicationUsagePanel";

const { useUsage } = vi.hoisted(() => ({ useUsage: vi.fn() }));
vi.mock("@/hooks/useSuperAdminData", () => ({ useSuperAdminCommunicationUsage: useUsage }));

afterEach(() => cleanup());

function renderPanel() {
  return render(
    <BrowserRouter>
      <LanguageProvider fixedLanguage="en">
        <CommunicationUsagePanel />
      </LanguageProvider>
    </BrowserRouter>,
  );
}

describe("CommunicationUsagePanel", () => {
  beforeEach(() => useUsage.mockReset());

  it("identifies provider acceptance and preserves real zero counts", () => {
    useUsage.mockReturnValue({
      data: {
        dateFrom: "2026-08-01",
        dateTo: "2026-08-31",
        emailSent: 0,
        smsSent: 0,
        totalSent: 0,
      },
      error: null,
      isFetching: false,
      refetch: vi.fn(),
    });
    renderPanel();

    expect(screen.getByText("Emails accepted by provider")).toBeTruthy();
    expect(screen.getByText("SMS accepted by provider")).toBeTruthy();
    expect(screen.getByText("Total accepted by providers")).toBeTruthy();
    expect(screen.getAllByText(/does not confirm delivery to recipients/i)).toHaveLength(2);
    expect(screen.getAllByText("0")).toHaveLength(3);
  });

  it("shows unknown metrics after a failed read and retries only that read", () => {
    const refetch = vi.fn();
    useUsage.mockReturnValue({
      data: undefined,
      error: new RequestError("Private provider response", 503, null, null, "usage-ref"),
      isFetching: false,
      refetch,
    });
    renderPanel();

    expect(screen.getByRole("alert").textContent).toContain("Could not load communication usage.");
    expect(screen.getByRole("alert").textContent).toContain("usage-ref");
    expect(screen.queryByText("Private provider response")).toBeNull();
    expect(screen.getAllByText("—")).toHaveLength(3);
    fireEvent.click(screen.getByRole("button", { name: "Run Report" }));
    expect(refetch).toHaveBeenCalledOnce();
  });

  it("labels retained metrics as stale when refresh fails", () => {
    useUsage.mockReturnValue({
      data: {
        dateFrom: "2026-08-01",
        dateTo: "2026-08-31",
        emailSent: 7,
        smsSent: 2,
        totalSent: 9,
      },
      error: new RequestError("Private provider response", 503, null, null, "stale-ref"),
      isFetching: false,
      refetch: vi.fn(),
    });
    renderPanel();

    expect(screen.getByRole("alert").textContent).toContain("Showing the last loaded information.");
    expect(screen.getByRole("alert").textContent).toContain("stale-ref");
    expect(screen.getByText("7")).toBeTruthy();
    expect(screen.queryByText("Private provider response")).toBeNull();
  });

  it("explains invalid filters and hides retained metrics after access is denied", () => {
    useUsage.mockReturnValue({
      data: {
        dateFrom: "2026-08-01",
        dateTo: "2026-08-31",
        emailSent: 7,
        smsSent: 2,
        totalSent: 9,
      },
      error: new RequestError("Private filter response", 422),
      isFetching: false,
      refetch: vi.fn(),
    });
    const { rerender } = renderPanel();
    expect(screen.getByRole("alert").textContent).toContain("Choose a valid month or date range.");
    expect(screen.queryByText("Private filter response")).toBeNull();

    useUsage.mockReturnValue({
      data: {
        dateFrom: "2026-08-01",
        dateTo: "2026-08-31",
        emailSent: 7,
        smsSent: 2,
        totalSent: 9,
      },
      error: new RequestError("Private access response", 403),
      isFetching: false,
      refetch: vi.fn(),
    });
    rerender(
      <BrowserRouter>
        <LanguageProvider fixedLanguage="en">
          <CommunicationUsagePanel />
        </LanguageProvider>
      </BrowserRouter>,
    );
    expect(screen.getByRole("alert").textContent).toContain("Access is unavailable.");
    expect(screen.queryByText("7")).toBeNull();
    expect(screen.getAllByText("—")).toHaveLength(3);
  });
});
