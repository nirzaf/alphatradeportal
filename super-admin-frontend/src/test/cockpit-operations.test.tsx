import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "@alphatrade/shared";
import CockpitOperationsPanel from "@/components/cockpit/CockpitOperationsPanel";
import type { CockpitSummary } from "@/api/superAdmin";

const queue = {
  pending: 1,
  processing: 2,
  failed: 3,
  completed: 4,
  oldestPendingAt: null,
  status: "unexpected",
  workerHeartbeatAt: "not-a-date",
  completionLatencyMs: 12.4,
  providerLatencyMs: 28.6,
  providerPending: 1,
  retrying: 1,
  expiredClaims: 1,
  claimLost: 1,
  cleanupBacklog: 1,
};

const summary = {
  operations: {
    communications: {
      emailSent: 10,
      smsSent: 4,
      totalSent: 14,
      email: queue,
      sms: queue,
      dataAvailableFrom: "2026-08-01",
    },
    imageEnhancement: queue,
    mediaProcessing: queue,
    productUpload: queue,
    queueHealth: "unexpected",
  },
} as unknown as CockpitSummary;

afterEach(() => cleanup());

describe("CockpitOperationsPanel", () => {
  it("renders unknown statuses and bounded latency metadata safely", () => {
    const onNavigate = vi.fn();
    render(
      <LanguageProvider fixedLanguage="en">
        <CockpitOperationsPanel summary={summary} onNavigate={onNavigate} />
      </LanguageProvider>,
    );

    expect(screen.getAllByText("Unknown").length).toBeGreaterThan(0);
    expect(screen.getAllByText(/12 ms/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/29 ms/).length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole("button", { name: "View image jobs" }));
    expect(onNavigate).toHaveBeenCalledWith("enhancement");
  });
});
