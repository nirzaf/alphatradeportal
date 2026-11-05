import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import { LanguageProvider as BaseLanguageProvider, QueryProvider } from "@alphatrade/shared";
import MediaSection from "@/components/dashboard/MediaSection";
import BusinessContentSection from "@/components/dashboard/BusinessContentSection";

function LanguageProvider({ children }: { children: ReactNode }) {
  return (
    <BaseLanguageProvider>
      <QueryProvider>{children}</QueryProvider>
    </BaseLanguageProvider>
  );
}

const mediaMocks = vi.hoisted(() => ({
  listMediaAssets: vi.fn(),
  getMediaAsset: vi.fn(),
  updateMediaAsset: vi.fn(),
  uploadMediaFiles: vi.fn(),
  deleteMediaAsset: vi.fn(),
  enhanceMediaAsset: vi.fn(),
  reviewMediaEnhancement: vi.fn(),
  syncCatalogMedia: vi.fn(),
}));
const contentMocks = vi.hoisted(() => ({
  getBusinessContent: vi.fn(),
  saveBusinessContent: vi.fn(),
  broadcastPromo: vi.fn(),
}));
const promotionMocks = vi.hoisted(() => ({
  listPromotionProducts: vi.fn(),
  listPromotions: vi.fn(),
}));

vi.mock("@/api/media", () => mediaMocks);
vi.mock("@/api/businessContent", () => contentMocks);
vi.mock("@/api/promotions", () => promotionMocks);
vi.mock("@/components/dashboard/CameraCaptureModal", () => ({ default: () => null }));
vi.mock("@alphatrade/shared/auth", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@alphatrade/shared/auth")>()),
  useAuth: () => ({
    user: { id: 1, name: "Admin", email: "admin@example.test", role: "admin" },
  }),
}));

const asset = {
  id: 1,
  filename: "banner.webp",
  objectKey: "media/banner.webp",
  publicUrl: "/banner.webp",
  mimeType: "image/webp",
  sizeBytes: 2048,
  width: 1200,
  height: 514,
  title: "Promotion banner",
  altText: "New promotion",
  status: "ready",
  enhancedUrl: "/banner-enhanced.webp",
  enhancementStatus: "ready" as const,
  enhancementError: null,
  createdAt: "2026-08-20T00:00:00Z",
  updatedAt: "2026-08-20T00:00:00Z",
  usageCount: 2,
};

const processingAsset = {
  ...asset,
  id: 2,
  title: "Processing image",
  enhancedUrl: null,
  enhancementStatus: "processing" as const,
};

const queuedAsset = {
  ...asset,
  id: 3,
  title: "Queued image",
  enhancedUrl: null,
  enhancementStatus: "queued" as const,
};

const values = {
  delivery_enabled: true,
  free_delivery_enabled: false,
  pickup_enabled: true,
  delivery_headline: "Islandwide delivery",
  delivery_free_threshold: 100000,
  delivery_coverage: "Islandwide",
  delivery_metro_dispatch: "Within 24 hours",
  delivery_outstation_dispatch: "Within 48 hours",
  delivery_self_pickup: "Available",
  warehouse_quality_message: "Quality checked",
  supplier_assurance_description: "Verified suppliers",
  damaged_replacement_description: "Contact support",
  batch_traceability_description: "Tracked batches",
  payment_disclaimer: "Payment terms apply",
  finance_contact_message: "Contact finance",
  support_mobile_enabled: true,
  support_mobile_number: "+94770000000",
  promo_banner_url: "https://cdn.example.com/banner.webp",
  promo_banner_link_url: "https://alphatradecentre.com",
  campaign_type: "promotional_offers" as const,
  promo_banner_active: true,
};

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

describe("admin UI release coverage", () => {
  it("traps mobile inspector focus, keeps it open under preview Escape, and restores its trigger", async () => {
    vi.stubGlobal(
      "matchMedia",
      vi.fn((query: string) => ({
        matches: query === "(max-width: 1023px)",
        media: query,
        onchange: null,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        addListener: vi.fn(),
        removeListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })),
    );
    mediaMocks.listMediaAssets.mockResolvedValue({
      items: [asset],
      page: 1,
      limit: 28,
      totalCount: 1,
      nextPage: null,
    });
    mediaMocks.getMediaAsset.mockResolvedValue(asset);
    render(
      <LanguageProvider>
        <MediaSection />
      </LanguageProvider>,
    );
    const trigger = await screen.findByRole("button", { name: "Promotion banner" });
    trigger.focus();
    fireEvent.click(trigger);
    const inspector = await screen.findByRole("dialog", { name: "Media Details" });
    expect(inspector.getAttribute("aria-modal")).toBe("true");
    await waitFor(() => expect(document.activeElement).toBe(inspector));
    expect(document.body.style.overflow).toBe("hidden");
    const close = within(inspector).getByRole("button", { name: "Close" });
    const last = within(inspector).getByRole("button", { name: "Delete permanently" });
    last.focus();
    fireEvent.keyDown(last, { key: "Tab" });
    expect(document.activeElement).toBe(close);
    fireEvent.keyDown(close, { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(last);

    const previewTrigger = within(inspector).getAllByRole("button", { name: "View full image" })[0];
    previewTrigger.focus();
    fireEvent.click(previewTrigger);
    const preview = await screen.findByRole("dialog", { name: "Promotion banner" });
    await waitFor(() => expect(document.activeElement).toBe(preview));
    fireEvent.keyDown(preview, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "Promotion banner" })).toBeNull();
    expect(screen.getByRole("dialog", { name: "Media Details" })).toBe(inspector);
    expect(document.activeElement).toBe(previewTrigger);
    expect(document.body.style.overflow).toBe("hidden");

    close.focus();
    fireEvent.click(close);
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Media Details" })).toBeNull());
    expect(document.activeElement).toBe(trigger);
    expect(document.body.style.overflow).not.toBe("hidden");
  });

  it("renders the media gallery grid, list, and inspector metadata", async () => {
    mediaMocks.listMediaAssets.mockResolvedValue({
      items: [asset],
      page: 1,
      limit: 28,
      totalCount: 1,
      nextPage: null,
    });
    mediaMocks.updateMediaAsset.mockResolvedValue(asset);
    render(
      <LanguageProvider>
        <MediaSection />
      </LanguageProvider>,
    );

    expect(await screen.findByRole("button", { name: "Promotion banner" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Promotion banner" }));
    const inspector = screen.getByLabelText("Media Details");
    expect(inspector.parentElement?.className).toContain("fixed inset-0");
    expect(screen.getByLabelText(/^Title$/i)).toBeTruthy();
    expect(screen.getByLabelText(/^Alt Text$/i)).toBeTruthy();
    fireEvent.change(screen.getByRole("combobox", { name: /sort/i }), {
      target: { value: "size" },
    });
    fireEvent.click(screen.getAllByRole("button", { name: /View full image/i })[0]);
    const previewDialog = screen.getByRole("dialog", { name: "Promotion banner" });
    expect(previewDialog).toBeTruthy();
    fireEvent.click(within(previewDialog).getByRole("button", { name: /Close/i }));
    fireEvent.click(screen.getByRole("button", { name: "Save details" }));
    await waitFor(() =>
      expect(mediaMocks.updateMediaAsset).toHaveBeenCalledWith(asset.id, {
        title: "Promotion banner",
        alt_text: "New promotion",
      }),
    );
    await waitFor(() => expect(screen.queryByLabelText("Media Details")).toBeNull());
    expect(screen.getByRole("status").textContent).toContain("Media details saved successfully.");
    fireEvent.click(screen.getByRole("button", { name: /List view/i }));
    expect(screen.getByRole("row", { name: /Promotion banner/i })).toBeTruthy();
  });

  it("[NAV-ADMIN-005] opens the comparison inspector for a media asset from a deep link", async () => {
    mediaMocks.listMediaAssets.mockResolvedValue({
      items: [],
      page: 1,
      limit: 28,
      totalCount: 0,
      nextPage: null,
    });
    mediaMocks.getMediaAsset.mockResolvedValue(asset);
    const onInitialAssetClear = vi.fn();

    const view = render(
      <LanguageProvider>
        <MediaSection initialAssetId={asset.id} onInitialAssetClear={onInitialAssetClear} />
      </LanguageProvider>,
    );

    const inspector = await screen.findByLabelText("Media Details");
    expect(within(inspector).getByText("Original")).toBeTruthy();
    expect(within(inspector).getByText("Enhanced candidate")).toBeTruthy();
    expect(mediaMocks.getMediaAsset).toHaveBeenCalledWith(asset.id, expect.any(AbortSignal));
    fireEvent.click(within(inspector).getByRole("button", { name: "Close" }));
    expect(onInitialAssetClear).toHaveBeenCalledOnce();
    // The router clears this prop after the close callback in the real parent.
    view.rerender(
      <LanguageProvider>
        <MediaSection initialAssetId={null} onInitialAssetClear={onInitialAssetClear} />
      </LanguageProvider>,
    );
    await waitFor(() => expect(screen.queryByLabelText("Media Details")).toBeNull());
  });

  it("[NAV-ADMIN-005] clears a comparison inspector when its deep-link target is removed", async () => {
    mediaMocks.listMediaAssets.mockResolvedValue({
      items: [],
      page: 1,
      limit: 28,
      totalCount: 0,
      nextPage: null,
    });
    mediaMocks.getMediaAsset.mockResolvedValue(asset);
    const view = render(
      <LanguageProvider>
        <MediaSection initialAssetId={asset.id} />
      </LanguageProvider>,
    );

    await screen.findByLabelText("Media Details");
    view.rerender(
      <LanguageProvider>
        <MediaSection initialAssetId={null} />
      </LanguageProvider>,
    );

    await waitFor(() => expect(screen.queryByLabelText("Media Details")).toBeNull());
  });

  it("keeps details editable with an inline error after a failed save and supports retry", async () => {
    mediaMocks.listMediaAssets.mockResolvedValue({
      items: [asset],
      page: 1,
      limit: 28,
      totalCount: 1,
      nextPage: null,
    });
    mediaMocks.updateMediaAsset.mockRejectedValue(new Error("Unable to save"));
    render(
      <LanguageProvider>
        <MediaSection />
      </LanguageProvider>,
    );

    fireEvent.click(await screen.findByRole("button", { name: "Promotion banner" }));
    fireEvent.change(screen.getByLabelText("Title", { exact: true }), {
      target: { value: "Updated banner" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save details" }));
    await waitFor(() => expect(mediaMocks.updateMediaAsset).toHaveBeenCalledOnce());
    const inspector = screen.getByLabelText("Media Details");
    expect(await within(inspector).findByRole("alert")).toHaveProperty(
      "textContent",
      "Unable to save media details. Please try again.",
    );
    expect((screen.getByLabelText("Title", { exact: true }) as HTMLInputElement).value).toBe(
      "Updated banner",
    );
    mediaMocks.updateMediaAsset.mockResolvedValueOnce({ ...asset, title: "Updated banner" });
    fireEvent.click(screen.getByRole("button", { name: "Save details" }));
    await waitFor(() => expect(screen.queryByLabelText("Media Details")).toBeNull());
    expect(mediaMocks.updateMediaAsset).toHaveBeenLastCalledWith(asset.id, {
      title: "Updated banner",
      alt_text: asset.altText,
    });
  });

  it("shows subtle queued and processing indicators on media cards", async () => {
    mediaMocks.listMediaAssets.mockResolvedValue({
      items: [processingAsset, queuedAsset],
      page: 1,
      limit: 28,
      totalCount: 2,
      nextPage: null,
    });
    render(
      <LanguageProvider>
        <MediaSection />
      </LanguageProvider>,
    );

    const processingCard = await screen.findByRole("button", {
      name: "Processing image, Processing",
    });
    const queuedCard = screen.getByRole("button", { name: "Queued image, Queued" });
    expect(processingCard.getAttribute("aria-busy")).toBe("true");
    expect(queuedCard.getAttribute("aria-busy")).toBe("true");

    const indicators = screen.getAllByTestId("media-enhancement-progress");
    expect(indicators).toHaveLength(2);
    expect(indicators.map((indicator) => indicator.getAttribute("data-status"))).toEqual([
      "processing",
      "queued",
    ]);
  });

  it("shows a localized persisted failure and safely queues a fresh retry", async () => {
    const failedAsset = {
      ...asset,
      id: 4,
      title: "Failed image",
      enhancedUrl: null,
      enhancementStatus: "failed" as const,
      enhancementError: "IMAGE_EXECUTION_SPEC_INVALID",
    };
    mediaMocks.listMediaAssets.mockResolvedValue({
      items: [failedAsset],
      page: 1,
      limit: 28,
      totalCount: 1,
      nextPage: null,
    });
    mediaMocks.enhanceMediaAsset.mockResolvedValue({
      ...failedAsset,
      enhancementStatus: "queued",
      enhancementError: null,
    });
    render(
      <LanguageProvider>
        <MediaSection />
      </LanguageProvider>,
    );

    fireEvent.click(await screen.findByRole("button", { name: "Failed image" }));
    expect(screen.getByRole("alert").textContent).toContain("could not be validated");
    fireEvent.click(screen.getByRole("button", { name: "Retry image enhancement" }));

    await waitFor(() => expect(mediaMocks.enhanceMediaAsset).toHaveBeenCalledWith(failedAsset.id));
    expect(screen.getAllByText("Queued").length).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: "Retry image enhancement" })).toBeNull();
  });

  it("blocks Admin retry when provider dispatch is uncertain", async () => {
    const uncertainAsset = {
      ...asset,
      id: 5,
      title: "Uncertain image",
      enhancedUrl: null,
      enhancementStatus: "failed" as const,
      enhancementError: "IMAGE_DISPATCH_UNCERTAIN",
    };
    mediaMocks.listMediaAssets.mockResolvedValue({
      items: [uncertainAsset],
      page: 1,
      limit: 28,
      totalCount: 1,
      nextPage: null,
    });
    render(
      <LanguageProvider>
        <MediaSection />
      </LanguageProvider>,
    );

    fireEvent.click(await screen.findByRole("button", { name: "Uncertain image" }));
    expect(screen.getByRole("alert").textContent).toContain("duplicate paid generation");
    expect(screen.queryByRole("button", { name: "Retry image enhancement" })).toBeNull();
  });

  it("[NAV-ADMIN-004] reviews a media enhancement with the current generation and job fence", async () => {
    const reviewable = {
      ...asset,
      generation: 2,
      jobId: 17,
    };
    mediaMocks.listMediaAssets.mockResolvedValue({
      items: [reviewable],
      page: 1,
      limit: 28,
      totalCount: 1,
      nextPage: null,
    });
    mediaMocks.reviewMediaEnhancement.mockResolvedValue({
      ...reviewable,
      enhancementStatus: "approved",
    });
    render(
      <LanguageProvider>
        <MediaSection />
      </LanguageProvider>,
    );

    fireEvent.click(await screen.findByRole("button", { name: "Promotion banner" }));
    fireEvent.click(screen.getByRole("button", { name: "Apply enhancement" }));

    await waitFor(() =>
      expect(mediaMocks.reviewMediaEnhancement).toHaveBeenCalledWith(reviewable.id, "approve", {
        generation: 2,
        job_id: 17,
      }),
    );
  });

  it("renders business settings and the reviewed promotions workflow", async () => {
    contentMocks.getBusinessContent.mockResolvedValue({ values, defaults: values });
    promotionMocks.listPromotionProducts.mockResolvedValue([
      { id: 7, name: "Integration tea", assetUrl: "https://cdn.example.test/tea.webp" },
    ]);
    promotionMocks.listPromotions.mockResolvedValue({
      revisions: [],
      schedules: [],
      scheduleVersion: 0,
    });
    render(
      <MemoryRouter>
        <LanguageProvider>
          <BusinessContentSection />
        </LanguageProvider>
      </MemoryRouter>,
    );
    expect(await screen.findByRole("heading", { name: "Marketing Hub" })).toBeTruthy();
    expect(await screen.findByRole("heading", { name: "Promotions and review" })).toBeTruthy();
    expect(await screen.findByLabelText("Product")).toBeTruthy();
    expect(screen.queryByRole("textbox", { name: /Promotional Banner Image URL/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /Choose from Media Library/i })).toBeNull();
  });

  it("requires an in-app confirmation before deleting one or more media assets", async () => {
    mediaMocks.listMediaAssets.mockResolvedValue({
      items: [asset],
      page: 1,
      limit: 28,
      totalCount: 1,
      nextPage: null,
    });
    mediaMocks.deleteMediaAsset.mockResolvedValue({ ok: true, id: asset.id });
    render(
      <LanguageProvider>
        <MediaSection />
      </LanguageProvider>,
    );

    fireEvent.click(await screen.findByRole("button", { name: "Promotion banner" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete permanently" }));
    const dialog = screen.getByRole("dialog", { name: "Delete permanently" });
    expect(within(dialog).getByText(/Permanently delete 1 selected media asset/)).toBeTruthy();
    expect(mediaMocks.deleteMediaAsset).not.toHaveBeenCalled();

    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(mediaMocks.deleteMediaAsset).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Select media asset" }));
    fireEvent.click(screen.getByRole("button", { name: /Delete selected \(1\)/ }));
    const bulkDialog = screen.getByRole("dialog", { name: "Delete permanently" });
    fireEvent.click(within(bulkDialog).getByRole("button", { name: "Delete permanently" }));
    await waitFor(() => expect(mediaMocks.deleteMediaAsset).toHaveBeenCalledWith(asset.id));
  });
});

vi.mock("../../../packages/shared/src/hooks/useEffectiveAccess", async () => {
  const { accessFixture } = await import("../../../packages/shared/test/accessFixture");
  return { useEffectiveAccess: () => accessFixture() };
});
