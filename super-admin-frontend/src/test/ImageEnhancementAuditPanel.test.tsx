import { BrowserRouter } from "react-router-dom";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QueryProvider } from "@alphatrade/shared";
import type { ImageEnhancementAuditItem, ImageEnhancementAuditPage } from "@/api/superAdmin";
import ImageEnhancementAuditPanel from "@/components/ImageEnhancementAuditPanel";
import * as api from "@/api/superAdmin";

vi.mock("@/api/superAdmin", () => ({
  imageEnhancementAudit: vi.fn(),
}));

const imageEnhancementAudit = vi.mocked(api.imageEnhancementAudit);

const auditItem: ImageEnhancementAuditItem = {
  sourceType: "media",
  imageId: 4,
  jobId: 9,
  label: "Tea",
  originalUrl: "https://cdn.test/original.jpg",
  outputUrl: "https://cdn.test/output.webp",
  candidateUrl: "https://cdn.test/output.webp",
  approvedUrl: "https://cdn.test/approved.webp",
  requestedModel: "mai-image-2-5-flash",
  executedModel: "mai-image-2-5-flash",
  providerModel: "mai-image-2-5-flash",
  provider: "azure-mai",
  modelVerificationStatus: "verified",
  modelVerificationMethods: ["queue_model", "provider_request", "provider_response"],
  status: "ready",
  attempts: 1,
  lastError: null,
  attemptDiagnostics: [
    {
      attempt: 1,
      occurredAt: "2026-08-28T00:00:30Z",
      stage: "provider_request",
      errorCode: "MAI_REQUEST_REJECTED",
      attemptDurationMs: 640,
      provider: "azure-mai",
      providerHttpStatus: 400,
      providerRequestId: "request-1234",
      providerErrorCode: "InvalidImage",
      providerDurationMs: 520,
    },
  ],
  createdAt: "2026-08-28T00:00:00Z",
  processedAt: "2026-08-28T00:01:00Z",
  reviewedAt: null,
  reviewedBy: null,
};

const auditPage = (items: ImageEnhancementAuditItem[]): ImageEnhancementAuditPage => ({
  items,
  page: 1,
  limit: 25,
  totalCount: items.length,
  nextPage: null,
});

describe("ImageEnhancementAuditPanel", () => {
  beforeEach(() => {
    imageEnhancementAudit.mockReset();
    imageEnhancementAudit.mockResolvedValue(auditPage([auditItem]));
  });

  afterEach(() => cleanup());

  it("renders exact model provenance and registered filter choices", async () => {
    render(
      <BrowserRouter>
        <QueryProvider>
          <ImageEnhancementAuditPanel />
        </QueryProvider>
      </BrowserRouter>,
    );

    expect(
      await screen.findByText("Verified from the queued model and the provider call"),
    ).toBeTruthy();
    expect(screen.getByText("azure-mai")).toBeTruthy();
    expect(screen.getByText("Approved output")).toBeTruthy();
    const diagnosticsSummary = screen.getByText("Recent attempt diagnostics (1)");
    fireEvent.click(diagnosticsSummary);
    expect(await screen.findByText("request-1234")).toBeTruthy();
    expect(screen.getByText("InvalidImage")).toBeTruthy();
    expect(
      screen.getByText(/Provider messages, prompts, credentials, and image data are not retained/),
    ).toBeTruthy();
    expect(screen.getAllByText("mai-image-2-5-flash").length).toBeGreaterThan(0);
    expect(screen.getByRole("option", { name: "Gemini 3.1 Flash Image" })).toBeTruthy();
    expect(screen.getByRole("option", { name: "MAI Image 2.5 Flash" })).toBeTruthy();
    expect(imageEnhancementAudit).toHaveBeenCalledWith(
      {
        page: 1,
        limit: 25,
        search: "",
        model: "",
        status: "",
      },
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
  });

  it("explains when an older failure has no retained attempt diagnostics", async () => {
    imageEnhancementAudit.mockResolvedValueOnce(
      auditPage([{ ...auditItem, lastError: "MAI_REQUEST_REJECTED", attemptDiagnostics: [] }]),
    );
    render(
      <BrowserRouter>
        <QueryProvider>
          <ImageEnhancementAuditPanel />
        </QueryProvider>
      </BrowserRouter>,
    );

    expect(
      await screen.findByText(
        /No per-attempt diagnostics were retained\. This failure may predate diagnostic capture/,
      ),
    ).toBeTruthy();
  });
});
