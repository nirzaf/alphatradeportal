import { BrowserRouter } from "react-router-dom";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QueryProvider } from "@alphatrade/shared";
import ImageEnhancementAuditPanel from "@/components/ImageEnhancementAuditPanel";
import * as api from "@/api/superAdmin";

vi.mock("@/api/superAdmin", () => ({
  imageEnhancementAudit: vi.fn(),
}));

const imageEnhancementAudit = vi.mocked(api.imageEnhancementAudit);

describe("ImageEnhancementAuditPanel", () => {
  beforeEach(() => {
    imageEnhancementAudit.mockReset();
    imageEnhancementAudit.mockResolvedValue({
      items: [
        {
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
          createdAt: "2026-08-28T00:00:00Z",
          processedAt: "2026-08-28T00:01:00Z",
          reviewedAt: null,
          reviewedBy: null,
        },
      ],
      page: 1,
      limit: 25,
      totalCount: 1,
      nextPage: null,
    });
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
});
