import { BrowserRouter } from "react-router-dom";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QueryProvider } from "@alphatrade/shared";
import { RequestError } from "@alphatrade/shared/api";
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
    expect(screen.getByRole("option", { name: "MAI Image 2.6 Flash (Preview)" })).toBeTruthy();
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

  it("opens retained provider diagnostics by default for a failed image", async () => {
    imageEnhancementAudit.mockResolvedValueOnce(
      auditPage([{ ...auditItem, status: "failed", lastError: "MAI_REQUEST_REJECTED" }]),
    );
    render(
      <BrowserRouter>
        <QueryProvider>
          <ImageEnhancementAuditPanel />
        </QueryProvider>
      </BrowserRouter>,
    );

    const summary = await screen.findByText("Recent attempt diagnostics (1)");
    expect(summary.closest("details")).toHaveProperty("open", true);
    expect(screen.getByText("400", { exact: true })).toBeTruthy();
    expect(screen.getByText("InvalidImage", { exact: true })).toBeTruthy();
  });

  it("shows an authorized empty result only after a successful read", async () => {
    imageEnhancementAudit.mockResolvedValueOnce(auditPage([]));
    render(
      <BrowserRouter>
        <QueryProvider>
          <ImageEnhancementAuditPanel />
        </QueryProvider>
      </BrowserRouter>,
    );

    expect(
      await screen.findByText("No image enhancement audit records match these filters."),
    ).toBeTruthy();
  });

  it("keeps a failed first read distinct from an empty audit and hides raw errors", async () => {
    imageEnhancementAudit.mockRejectedValueOnce(
      new RequestError(
        "private provider response",
        503,
        "IMAGE_AUDIT_UNAVAILABLE",
        null,
        "req-safe",
      ),
    );
    render(
      <BrowserRouter>
        <QueryProvider>
          <ImageEnhancementAuditPanel />
        </QueryProvider>
      </BrowserRouter>,
    );

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Could not load image enhancement audit records.");
    expect(alert.textContent).toContain("Reference: req-safe");
    expect(
      screen.queryByText("No image enhancement audit records match these filters."),
    ).toBeNull();
    expect(screen.queryByText("private provider response")).toBeNull();
  });

  it("retains the last authorized audit page after refresh fails", async () => {
    imageEnhancementAudit
      .mockResolvedValueOnce(auditPage([auditItem]))
      .mockRejectedValueOnce(
        new RequestError("private provider response", 503, null, null, "req-stale"),
      );
    render(
      <BrowserRouter>
        <QueryProvider>
          <ImageEnhancementAuditPanel />
        </QueryProvider>
      </BrowserRouter>,
    );
    expect(await screen.findByText("Tea")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Showing the last loaded information.");
    expect(alert.textContent).toContain("Reference: req-stale");
    expect(screen.getByText("Tea")).toBeTruthy();
    expect(screen.queryByText("private provider response")).toBeNull();
  });

  it("hides cached audit details after access is denied", async () => {
    imageEnhancementAudit
      .mockResolvedValueOnce(auditPage([auditItem]))
      .mockRejectedValueOnce(new RequestError("forbidden", 403, "FORBIDDEN", null, "req-denied"));
    render(
      <BrowserRouter>
        <QueryProvider>
          <ImageEnhancementAuditPanel />
        </QueryProvider>
      </BrowserRouter>,
    );
    expect(await screen.findByText("Tea")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Access is unavailable.");
    expect(screen.queryByText("Showing the last loaded information.")).toBeNull();
    expect(screen.queryByText("Tea")).toBeNull();
    expect(screen.queryByText("request-1234")).toBeNull();
  });

  it("distinguishes queued, processing, completed, and legacy image records", async () => {
    imageEnhancementAudit.mockResolvedValueOnce(
      auditPage([
        { ...auditItem, imageId: 1, jobId: 10, status: "queued" },
        { ...auditItem, imageId: 2, jobId: 11, status: "processing" },
        { ...auditItem, imageId: 3, jobId: 12, status: "pending_approval" },
        { ...auditItem, imageId: 4, jobId: null, status: "ready" },
      ]),
    );
    render(
      <BrowserRouter>
        <QueryProvider>
          <ImageEnhancementAuditPanel />
        </QueryProvider>
      </BrowserRouter>,
    );

    expect(await screen.findByText("queued", { exact: true })).toBeTruthy();
    expect(screen.getByText("processing", { exact: true })).toBeTruthy();
    expect(screen.getAllByText("Completed · ready for review")).toHaveLength(2);
    expect(screen.getByText(/Legacy record/)).toBeTruthy();
  });

  it("explains the safe next step for an uncertain provider dispatch", async () => {
    imageEnhancementAudit.mockResolvedValueOnce(
      auditPage([{ ...auditItem, lastError: "IMAGE_DISPATCH_UNCERTAIN", attemptDiagnostics: [] }]),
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
        "The provider may already have received this request. Do not reprocess until you have reviewed its current audit status.",
      ),
    ).toBeTruthy();
  });
});
