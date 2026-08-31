import { beforeEach, describe, expect, it, vi } from "vitest";
import { request, requestFormData } from "@alphatrade/shared/api";
import { getMediaAsset, listMediaAssets, syncCatalogMedia, uploadMediaFiles } from "@/api/media";

vi.mock("@alphatrade/shared/api", () => ({ request: vi.fn(), requestFormData: vi.fn() }));

const wireAsset = {
  id: 7,
  filename: "tea.jpg",
  objectKey: "media/tea.jpg",
  publicUrl: "/media/tea.jpg",
  mimeType: "image/jpeg",
  sizeBytes: 1200,
  status: "active",
  enhancementStatus: "ready",
  createdAt: "2026-08-31T00:00:00Z",
  updatedAt: "2026-08-31T00:00:00Z",
};

describe("admin media API client", () => {
  beforeEach(() => vi.clearAllMocks());

  it("maps generated media defaults into the Admin view model", async () => {
    vi.mocked(request).mockResolvedValue({
      items: [wireAsset],
      page: 1,
      limit: 25,
      totalCount: 1,
    });

    await expect(listMediaAssets()).resolves.toMatchObject({
      items: [
        {
          id: 7,
          generation: 1,
          jobId: null,
          enhancementStatus: "ready",
          enhancementError: null,
          usageCount: 0,
        },
      ],
      nextPage: null,
    });
  });

  it("uses generated detail, upload, and sync response contracts", async () => {
    vi.mocked(request).mockResolvedValueOnce(wireAsset).mockResolvedValueOnce({
      syncedCount: 1,
      skippedCount: 0,
      totalMediaCount: 1,
    });
    vi.mocked(requestFormData).mockResolvedValue({ items: [wireAsset] });

    await expect(getMediaAsset(7)).resolves.toMatchObject({ id: 7, usageCount: 0 });
    await expect(uploadMediaFiles([new File(["tea"], "tea.jpg")])).resolves.toMatchObject({
      ok: true,
      items: [{ id: 7, generation: 1 }],
    });
    await expect(syncCatalogMedia()).resolves.toMatchObject({ syncedCount: 1 });
  });
});
