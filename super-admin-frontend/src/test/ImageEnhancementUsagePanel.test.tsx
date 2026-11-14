import { BrowserRouter } from "react-router-dom";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider, QueryProvider } from "@alphatrade/shared";
import { RequestError } from "@alphatrade/shared/api";
import type { ImageEnhancementUsage } from "@/api/superAdmin";
import ImageEnhancementUsagePanel from "@/components/ImageEnhancementUsagePanel";
import * as api from "@/api/superAdmin";

vi.mock("@/api/superAdmin", () => ({
  imageEnhancementUsage: vi.fn(),
}));

const imageEnhancementUsage = vi.mocked(api.imageEnhancementUsage);

function usageReport(requested = 0): ImageEnhancementUsage {
  return {
    dateFrom: "2026-08-01",
    dateTo: "2026-08-17",
    requested,
    providerAttempts: requested,
    completed: requested,
    failed: 0,
    queued: 0,
    processing: 0,
    statusBreakdown: requested ? { completed: requested } : {},
    daily: [
      {
        date: "2026-08-17",
        requested,
        providerAttempts: requested,
        completed: requested,
        failed: 0,
      },
    ],
  };
}

function renderPanel() {
  return render(
    <BrowserRouter>
      <LanguageProvider fixedLanguage="en">
        <QueryProvider>
          <ImageEnhancementUsagePanel />
        </QueryProvider>
      </LanguageProvider>
    </BrowserRouter>,
  );
}

function metricValue(label: string) {
  return screen.getAllByText(label, { exact: true })[0].closest("article")?.querySelector("strong")
    ?.textContent;
}

describe("ImageEnhancementUsagePanel", () => {
  beforeEach(() => {
    imageEnhancementUsage.mockReset();
    window.history.replaceState(null, "", "/");
  });

  afterEach(() => {
    cleanup();
    window.history.replaceState(null, "", "/");
  });

  it("shows real zero usage as zero", async () => {
    imageEnhancementUsage.mockResolvedValueOnce(usageReport());
    renderPanel();

    await screen.findByRole("heading", { name: "Enhancement usage" });
    await waitFor(() => expect(metricValue("Jobs requested")).toBe("0"));
    expect(metricValue("Provider attempts")).toBe("0");
  });

  it("shows unknown metrics and a safe reference when the first read fails", async () => {
    imageEnhancementUsage.mockRejectedValueOnce(
      new RequestError("private provider body", 503, "IMAGE_USAGE_UNAVAILABLE", null, "req-usage"),
    );
    renderPanel();

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Could not load image enhancement usage.");
    expect(alert.textContent).toContain("Reference: req-usage");
    expect(metricValue("Jobs requested")).toBe("—");
    expect(metricValue("Provider attempts")).toBe("—");
    expect(screen.queryByText("private provider body")).toBeNull();
  });

  it("retains dated metrics after a refresh failure", async () => {
    imageEnhancementUsage
      .mockResolvedValueOnce(usageReport(9))
      .mockRejectedValueOnce(
        new RequestError("private provider body", 503, null, null, "req-stale"),
      );
    renderPanel();
    await screen.findByRole("heading", { name: "Enhancement usage" });
    await waitFor(() => expect(metricValue("Jobs requested")).toBe("9"));
    fireEvent.click(screen.getByRole("button", { name: "Run report" }));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Showing the last loaded information.");
    expect(alert.textContent).toContain("Reference: req-stale");
    expect(metricValue("Jobs requested")).toBe("9");
    expect(screen.queryByText("private provider body")).toBeNull();
  });

  it("hides cached metrics after access is denied", async () => {
    imageEnhancementUsage
      .mockResolvedValueOnce(usageReport(9))
      .mockRejectedValueOnce(new RequestError("forbidden", 403, "FORBIDDEN", null, "req-denied"));
    renderPanel();
    await screen.findByRole("heading", { name: "Enhancement usage" });
    await waitFor(() => expect(metricValue("Jobs requested")).toBe("9"));
    fireEvent.click(screen.getByRole("button", { name: "Run report" }));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Access is unavailable.");
    expect(metricValue("Jobs requested")).toBe("—");
    expect(screen.queryByText("9", { exact: true })).toBeNull();
  });
});
