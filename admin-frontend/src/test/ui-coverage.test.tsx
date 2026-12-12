import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import { LanguageProvider as BaseLanguageProvider, QueryProvider } from "@alphatrade/shared";
import { RequestError } from "@alphatrade/shared/api";
import { baselineAdminPermissions } from "../../../packages/shared/test/accessFixture";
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
  accessPermissions: vi.fn(() => baselineAdminPermissions),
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
  mediaMocks.accessPermissions.mockReturnValue(baselineAdminPermissions);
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

  it("offers the selected media URL for manual copy when clipboard permission is denied", async () => {
    mediaMocks.listMediaAssets.mockResolvedValue({
      items: [asset],
      page: 1,
      limit: 28,
      totalCount: 1,
      nextPage: null,
    });
    mediaMocks.getMediaAsset.mockResolvedValue(asset);
    const clipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
    const writeText = vi.fn().mockRejectedValue(new Error("permission denied"));
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    try {
      render(
        <LanguageProvider>
          <MediaSection />
        </LanguageProvider>,
      );
      fireEvent.click(await screen.findByRole("button", { name: "Promotion banner" }));
      const inspector = await screen.findByLabelText("Media Details");
      fireEvent.click(within(inspector).getByRole("button", { name: "Copy image link" }));
      const manual = (await screen.findByRole("textbox", {
        name: "Clipboard unavailable. Copy this value manually.",
      })) as HTMLInputElement;
      expect(writeText).toHaveBeenCalledWith(asset.enhancedUrl);
      expect(manual.value).toBe(asset.enhancedUrl);
      expect(screen.queryByText("Copied to clipboard")).toBeNull();
    } finally {
      if (clipboard) Object.defineProperty(navigator, "clipboard", clipboard);
      else Reflect.deleteProperty(navigator, "clipboard");
    }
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
      "We couldn't confirm whether saving these details completed. Refresh the Media Library and verify the result before trying again.",
    );
    expect(screen.queryByText("Unable to save")).toBeNull();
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

  it.each([
    ["UPLOAD_SIZE_EXCEEDED", "Each image must be 10 MB or smaller."],
    ["UPLOAD_COUNT_EXCEEDED", "Choose no more than 20 files at once."],
    [
      "UPLOAD_IMAGE_INVALID",
      "This file isn't a valid supported image. Choose a readable JPEG, PNG, WebP, or AVIF.",
    ],
    ["UPLOAD_TYPE_REJECTED", "Use a JPEG, PNG, WebP, or AVIF image."],
    [
      "UPLOAD_DIMENSIONS_REJECTED",
      "Image width and height must each be between 200 and 6,000 pixels.",
    ],
    ["UPLOAD_STORAGE_FAILED", "Media storage couldn't save the upload. Try again later."],
  ])("maps upload code %s to safe guidance", async (code, expectedMessage) => {
    mediaMocks.listMediaAssets.mockReset();
    mediaMocks.uploadMediaFiles.mockReset();
    mediaMocks.listMediaAssets.mockResolvedValue({
      items: [],
      page: 1,
      limit: 28,
      totalCount: 0,
      nextPage: null,
    });
    mediaMocks.uploadMediaFiles.mockRejectedValue(
      new RequestError("/private/provider/path: unsupported", 400, code),
    );
    const { container } = render(
      <LanguageProvider>
        <MediaSection />
      </LanguageProvider>,
    );

    const input = container.querySelector<HTMLInputElement>('input[type="file"]');
    expect(input).not.toBeNull();
    fireEvent.change(input!, {
      target: { files: [new File(["file"], "image.svg", { type: "image/svg+xml" })] },
    });

    expect(await screen.findByRole("alert")).toHaveProperty("textContent", expectedMessage);
    expect(screen.queryByText(/private\/provider\/path|UPLOAD_TYPE_REJECTED/)).toBeNull();
    expect(mediaMocks.uploadMediaFiles).toHaveBeenCalledOnce();
  });

  it("maps media list service failures to safe guidance", async () => {
    mediaMocks.listMediaAssets.mockReset();
    mediaMocks.listMediaAssets.mockRejectedValue(
      new RequestError("/private/provider/trace", 502, "UPSTREAM_FAILURE"),
    );
    render(
      <LanguageProvider>
        <MediaSection />
      </LanguageProvider>,
    );

    expect(await screen.findByRole("alert")).toHaveProperty(
      "textContent",
      "The Media Library service is temporarily unavailable. Try again.",
    );
    expect(screen.queryByText(/private\/provider\/trace|UPSTREAM_FAILURE/)).toBeNull();
  });

  it.each([
    [0, "The Media Library couldn't connect. Check your connection and retry."],
    [404, "We couldn't load the media library. Try again."],
  ])("maps media list status %s to safe guidance", async (status, expectedMessage) => {
    mediaMocks.listMediaAssets.mockReset();
    mediaMocks.listMediaAssets.mockRejectedValue(
      new RequestError("sensitive gateway response", status, "PRIVATE_CODE"),
    );
    render(
      <LanguageProvider>
        <MediaSection />
      </LanguageProvider>,
    );

    expect(await screen.findByRole("alert")).toHaveProperty("textContent", expectedMessage);
    expect(screen.queryByText(/sensitive gateway response|PRIVATE_CODE/)).toBeNull();
  });

  it("explains changed media access without exposing a forbidden response", async () => {
    mediaMocks.listMediaAssets.mockReset();
    mediaMocks.getMediaAsset.mockReset();
    mediaMocks.updateMediaAsset.mockReset();
    mediaMocks.listMediaAssets.mockResolvedValue({
      items: [],
      page: 1,
      limit: 28,
      totalCount: 0,
      nextPage: null,
    });
    mediaMocks.getMediaAsset.mockResolvedValue(asset);
    mediaMocks.updateMediaAsset.mockRejectedValue(
      new RequestError("private policy text", 403, "MEDIA_FORBIDDEN"),
    );
    render(
      <LanguageProvider>
        <MediaSection initialAssetId={asset.id} />
      </LanguageProvider>,
    );
    await screen.findByLabelText("Media Details");
    fireEvent.click(screen.getByRole("button", { name: "Save details" }));

    expect(await screen.findByRole("alert")).toHaveProperty(
      "textContent",
      "Your permission to manage media changed. Ask an Admin to review your access.",
    );
    expect(screen.queryByText("private policy text")).toBeNull();
    expect(mediaMocks.updateMediaAsset).toHaveBeenCalledOnce();
  });

  it("keeps confirmed upload success distinct from a failed library refresh", async () => {
    mediaMocks.listMediaAssets.mockReset();
    mediaMocks.uploadMediaFiles.mockReset();
    mediaMocks.listMediaAssets
      .mockResolvedValueOnce({
        items: [],
        page: 1,
        limit: 28,
        totalCount: 0,
        nextPage: null,
      })
      .mockRejectedValue(new Error("/private/storage/provider failure"));
    mediaMocks.uploadMediaFiles.mockResolvedValue({ ok: true, items: [asset] });
    const { container } = render(
      <LanguageProvider>
        <MediaSection />
      </LanguageProvider>,
    );

    const input = container.querySelector<HTMLInputElement>('input[type="file"]');
    expect(input).not.toBeNull();
    fireEvent.change(input!, {
      target: { files: [new File(["image"], "banner.webp", { type: "image/webp" })] },
    });

    expect(await screen.findByText("Media uploaded successfully", { exact: true })).toBeTruthy();
    await waitFor(() => expect(mediaMocks.uploadMediaFiles).toHaveBeenCalledOnce());
    expect(await screen.findByRole("alert")).toHaveProperty(
      "textContent",
      "this upload completed, but the Media Library couldn't refresh. Refresh the library to see the result.",
    );
    expect(screen.queryByText(/private\/storage\/provider failure/)).toBeNull();
    expect(mediaMocks.uploadMediaFiles).toHaveBeenCalledOnce();
  });

  it("reports an unconfirmed catalog sync outcome safely", async () => {
    mediaMocks.listMediaAssets.mockReset();
    mediaMocks.syncCatalogMedia.mockReset();
    mediaMocks.listMediaAssets.mockResolvedValue({
      items: [],
      page: 1,
      limit: 28,
      totalCount: 0,
      nextPage: null,
    });
    mediaMocks.syncCatalogMedia.mockRejectedValue(
      new RequestError("sensitive upstream detail", 0, null),
    );
    render(
      <LanguageProvider>
        <MediaSection />
      </LanguageProvider>,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Sync catalog images" }));

    expect(await screen.findByRole("alert")).toHaveProperty(
      "textContent",
      "We couldn't confirm whether the catalog sync completed. Refresh the Media Library and verify the result before trying again.",
    );
    expect(screen.queryByText("sensitive upstream detail")).toBeNull();
    expect(mediaMocks.syncCatalogMedia).toHaveBeenCalledOnce();
  });

  it("keeps confirmed catalog sync success distinct from a failed library refresh", async () => {
    mediaMocks.listMediaAssets.mockReset();
    mediaMocks.syncCatalogMedia.mockReset();
    mediaMocks.listMediaAssets
      .mockResolvedValueOnce({
        items: [],
        page: 1,
        limit: 28,
        totalCount: 0,
        nextPage: null,
      })
      .mockRejectedValue(new Error("private read failure"));
    mediaMocks.syncCatalogMedia.mockResolvedValue({ ok: true, syncedCount: 3 });
    render(
      <LanguageProvider>
        <MediaSection />
      </LanguageProvider>,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Sync catalog images" }));

    expect(await screen.findByRole("status")).toHaveProperty(
      "textContent",
      "Synced 3 images from catalog",
    );
    expect(await screen.findByRole("alert")).toHaveProperty(
      "textContent",
      "the catalog sync completed, but the Media Library couldn't refresh. Refresh the library to see the result.",
    );
    expect(mediaMocks.syncCatalogMedia).toHaveBeenCalledOnce();
  });

  it("refreshes the media library after a successful catalog sync", async () => {
    mediaMocks.listMediaAssets.mockReset();
    mediaMocks.syncCatalogMedia.mockReset();
    mediaMocks.listMediaAssets.mockResolvedValue({
      items: [],
      page: 1,
      limit: 28,
      totalCount: 0,
      nextPage: null,
    });
    mediaMocks.syncCatalogMedia.mockResolvedValue({ ok: true, syncedCount: 2 });
    render(
      <LanguageProvider>
        <MediaSection />
      </LanguageProvider>,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Sync catalog images" }));

    expect(await screen.findByRole("status")).toHaveProperty(
      "textContent",
      "Synced 2 images from catalog",
    );
    expect(mediaMocks.listMediaAssets).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it.each([
    [
      "rejected",
      new RequestError("private detail", 400, "BAD_REQUEST"),
      "Catalog media couldn't be synchronized. Try again.",
    ],
    ["empty", { ok: false, syncedCount: 0 }, "Catalog media couldn't be synchronized. Try again."],
  ])("reports a known catalog sync failure when %s", async (_case, outcome, expectedMessage) => {
    mediaMocks.listMediaAssets.mockReset();
    mediaMocks.syncCatalogMedia.mockReset();
    mediaMocks.listMediaAssets.mockResolvedValue({
      items: [],
      page: 1,
      limit: 28,
      totalCount: 0,
      nextPage: null,
    });
    if (_case === "rejected") mediaMocks.syncCatalogMedia.mockRejectedValue(outcome);
    else mediaMocks.syncCatalogMedia.mockResolvedValue(outcome);
    render(
      <LanguageProvider>
        <MediaSection />
      </LanguageProvider>,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Sync catalog images" }));

    expect(await screen.findByRole("alert")).toHaveProperty("textContent", expectedMessage);
    expect(screen.queryByText("private detail")).toBeNull();
  });

  it("reports when an upload response contains no usable media", async () => {
    mediaMocks.listMediaAssets.mockReset();
    mediaMocks.uploadMediaFiles.mockReset();
    mediaMocks.listMediaAssets.mockResolvedValue({
      items: [],
      page: 1,
      limit: 28,
      totalCount: 0,
      nextPage: null,
    });
    mediaMocks.uploadMediaFiles.mockResolvedValue({ ok: false, items: [] });
    const { container } = render(
      <LanguageProvider>
        <MediaSection />
      </LanguageProvider>,
    );
    fireEvent.change(container.querySelector('input[type="file"]')!, {
      target: { files: [new File(["image"], "banner.webp", { type: "image/webp" })] },
    });

    expect(await screen.findByRole("alert")).toHaveProperty(
      "textContent",
      "The upload finished, but no usable media was returned.",
    );
  });

  it("shows invalid alt-text fields inline without discarding the draft", async () => {
    mediaMocks.listMediaAssets.mockReset();
    mediaMocks.getMediaAsset.mockReset();
    mediaMocks.updateMediaAsset.mockReset();
    mediaMocks.listMediaAssets.mockResolvedValue({
      items: [],
      page: 1,
      limit: 28,
      totalCount: 0,
      nextPage: null,
    });
    mediaMocks.getMediaAsset.mockResolvedValue(asset);
    mediaMocks.updateMediaAsset.mockRejectedValue(
      new RequestError("validation details", 422, "VALIDATION_ERROR", {
        errors: [
          { field: "alt_text", code: "string_too_long" },
          { field: "other", code: "unknown" },
        ],
      }),
    );
    render(
      <LanguageProvider>
        <MediaSection initialAssetId={asset.id} />
      </LanguageProvider>,
    );
    await screen.findByLabelText("Media Details");
    const altText = screen.getByLabelText("Alt Text", { exact: true }) as HTMLInputElement;
    fireEvent.change(altText, { target: { value: "Draft alt text" } });
    fireEvent.click(screen.getByRole("button", { name: "Save details" }));

    expect(await screen.findByText("Use no more than 255 characters.")).toBeTruthy();
    expect(altText.value).toBe("Draft alt text");
    expect(altText.getAttribute("aria-invalid")).toBe("true");
    expect(screen.queryByText("validation details")).toBeNull();
  });

  it("keeps an unrecognized detail validation failure visible without server text", async () => {
    mediaMocks.listMediaAssets.mockReset();
    mediaMocks.getMediaAsset.mockReset();
    mediaMocks.updateMediaAsset.mockReset();
    mediaMocks.listMediaAssets.mockResolvedValue({
      items: [],
      page: 1,
      limit: 28,
      totalCount: 0,
      nextPage: null,
    });
    mediaMocks.getMediaAsset.mockResolvedValue(asset);
    mediaMocks.updateMediaAsset.mockRejectedValue(
      new RequestError("private validation detail", 422, "VALIDATION_ERROR", {
        errors: [{ field: "asset_id", code: "invalid" }],
      }),
    );
    render(
      <LanguageProvider>
        <MediaSection initialAssetId={asset.id} />
      </LanguageProvider>,
    );
    await screen.findByLabelText("Media Details");
    fireEvent.click(screen.getByRole("button", { name: "Save details" }));

    expect(await screen.findByRole("alert")).toHaveProperty(
      "textContent",
      "Check the title and alt text, then correct the highlighted fields.",
    );
    expect(screen.queryByText("private validation detail")).toBeNull();
  });

  it.each([
    [400, "Unable to save media details. Please try again."],
    [404, "This media item is no longer available. Close it and reload the library."],
  ])("maps media detail status %s to safe guidance", async (status, expectedMessage) => {
    mediaMocks.listMediaAssets.mockReset();
    mediaMocks.getMediaAsset.mockReset();
    mediaMocks.updateMediaAsset.mockReset();
    mediaMocks.listMediaAssets.mockResolvedValue({
      items: [],
      page: 1,
      limit: 28,
      totalCount: 0,
      nextPage: null,
    });
    mediaMocks.getMediaAsset.mockResolvedValue(asset);
    mediaMocks.updateMediaAsset.mockRejectedValue(
      new RequestError("private detail response", status, "PRIVATE_DETAIL"),
    );
    render(
      <LanguageProvider>
        <MediaSection initialAssetId={asset.id} />
      </LanguageProvider>,
    );
    await screen.findByLabelText("Media Details");
    fireEvent.click(screen.getByRole("button", { name: "Save details" }));

    expect(await screen.findByRole("alert")).toHaveProperty("textContent", expectedMessage);
    expect(screen.queryByText("private detail response")).toBeNull();
  });

  it("shows title length validation inline and retains the unsaved draft", async () => {
    mediaMocks.listMediaAssets.mockReset();
    mediaMocks.getMediaAsset.mockReset();
    mediaMocks.updateMediaAsset.mockReset();
    mediaMocks.listMediaAssets.mockResolvedValue({
      items: [],
      page: 1,
      limit: 28,
      totalCount: 0,
      nextPage: null,
    });
    mediaMocks.getMediaAsset.mockResolvedValue(asset);
    mediaMocks.updateMediaAsset.mockRejectedValue(
      new RequestError("422 provider detail", 422, "VALIDATION_ERROR", {
        errors: [{ field: "title", code: "string_too_long" }],
      }),
    );
    render(
      <LanguageProvider>
        <MediaSection initialAssetId={asset.id} />
      </LanguageProvider>,
    );

    await screen.findByLabelText("Media Details");
    const title = screen.getByLabelText("Title", { exact: true }) as HTMLInputElement;
    fireEvent.change(title, { target: { value: "A draft title" } });
    fireEvent.click(screen.getByRole("button", { name: "Save details" }));

    expect(await screen.findByText("Use no more than 255 characters.")).toBeTruthy();
    expect(title.value).toBe("A draft title");
    expect(title.getAttribute("aria-invalid")).toBe("true");
    expect(screen.queryByText("422 provider detail")).toBeNull();
    expect(mediaMocks.updateMediaAsset).toHaveBeenCalledOnce();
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

  it.each([
    "IMAGE_EXECUTION_SPEC_INVALID",
    "GEMINI_BATCH_FAILED",
    "GEMINI_BATCH_SUBMISSION_FAILED",
    "GEMINI_RATE_LIMITED",
    "MAI_RATE_LIMITED",
  ])("shows a localized %s failure and safely queues a fresh retry", async (errorCode) => {
    const failedAsset = {
      ...asset,
      id: 4,
      title: "Failed image",
      enhancedUrl: null,
      enhancementStatus: "failed" as const,
      enhancementError: errorCode,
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
    expect(screen.getByRole("alert").textContent).toBeTruthy();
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

  it("requires refresh when provider-unavailable may conceal an uncertain dispatch", async () => {
    const failedAsset = {
      ...asset,
      enhancedUrl: null,
      enhancementStatus: "failed" as const,
      enhancementError: "GEMINI_PROVIDER_UNAVAILABLE",
    };
    mediaMocks.listMediaAssets.mockResolvedValue({
      items: [failedAsset],
      page: 1,
      limit: 28,
      totalCount: 1,
      nextPage: null,
    });
    mediaMocks.getMediaAsset.mockResolvedValue(failedAsset);
    render(
      <LanguageProvider>
        <MediaSection />
      </LanguageProvider>,
    );

    fireEvent.click(await screen.findByRole("button", { name: "Promotion banner" }));
    expect(await screen.findByRole("button", { name: "Refresh enhancement status" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Retry image enhancement" })).toBeNull();
    expect(screen.getByRole("alert").textContent).toContain("Refresh its status");
  });

  it("does not offer retry for an unknown future enhancement error", async () => {
    const failedAsset = {
      ...asset,
      enhancedUrl: null,
      enhancementStatus: "failed" as const,
      enhancementError: "FUTURE_PROVIDER_DISPATCH_STATE",
    };
    mediaMocks.listMediaAssets.mockResolvedValue({
      items: [failedAsset],
      page: 1,
      limit: 28,
      totalCount: 1,
      nextPage: null,
    });
    mediaMocks.getMediaAsset.mockResolvedValue(failedAsset);
    render(
      <LanguageProvider>
        <MediaSection />
      </LanguageProvider>,
    );

    fireEvent.click(await screen.findByRole("button", { name: "Promotion banner" }));
    expect((await screen.findByRole("alert")).textContent).toContain(
      "Review the image status before starting another request.",
    );
    expect(screen.queryByRole("button", { name: "Retry image enhancement" })).toBeNull();
  });

  it("requires status reconciliation after an unconfirmed dispatch before another request", async () => {
    const failedAsset = {
      ...asset,
      enhancedUrl: null,
      enhancementStatus: "failed" as const,
      enhancementError: "GEMINI_BATCH_FAILED",
    };
    const queued = { ...failedAsset, enhancementStatus: "queued" as const, enhancementError: null };
    mediaMocks.listMediaAssets.mockResolvedValue({
      items: [failedAsset],
      page: 1,
      limit: 28,
      totalCount: 1,
      nextPage: null,
    });
    mediaMocks.getMediaAsset.mockResolvedValue(queued);
    mediaMocks.enhanceMediaAsset.mockRejectedValue(new Error("connection lost"));
    render(
      <LanguageProvider>
        <MediaSection />
      </LanguageProvider>,
    );

    fireEvent.click(await screen.findByRole("button", { name: "Promotion banner" }));
    fireEvent.click(screen.getByRole("button", { name: "Retry image enhancement" }));
    expect(await screen.findByText(/Refresh enhancement status/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Retry image enhancement" })).toBeNull();
    expect(mediaMocks.enhanceMediaAsset).toHaveBeenCalledOnce();

    const detailReadsBeforeRefresh = mediaMocks.getMediaAsset.mock.calls.length;
    fireEvent.click(screen.getByRole("button", { name: "Refresh enhancement status" }));
    await waitFor(() =>
      expect(mediaMocks.getMediaAsset).toHaveBeenCalledTimes(detailReadsBeforeRefresh + 1),
    );
    expect(screen.queryByRole("button", { name: "Refresh enhancement status" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Retry image enhancement" })).toBeNull();
    expect(screen.getAllByText("Queued").length).toBeGreaterThan(0);
    expect(mediaMocks.enhanceMediaAsset).toHaveBeenCalledOnce();
  });

  it("explains provider configuration errors without suggesting a retry", async () => {
    mediaMocks.listMediaAssets.mockResolvedValue({
      items: [asset],
      page: 1,
      limit: 28,
      totalCount: 1,
      nextPage: null,
    });
    mediaMocks.enhanceMediaAsset.mockRejectedValue(new RequestError("not configured", 400));
    render(
      <LanguageProvider>
        <MediaSection />
      </LanguageProvider>,
    );

    fireEvent.click(await screen.findByRole("button", { name: "Promotion banner" }));
    fireEvent.click(screen.getByRole("button", { name: "Enhance with AI" }));
    expect((await screen.findByRole("alert")).textContent).toContain(
      "Ask a Super Admin to review the provider settings.",
    );
    expect(screen.queryByText(/try again/i)).toBeNull();
  });

  it("requires refresh after a stale review and keeps rejection distinct from failure", async () => {
    const reviewable = { ...asset, generation: 3, jobId: 22 };
    mediaMocks.listMediaAssets.mockResolvedValue({
      items: [reviewable],
      page: 1,
      limit: 28,
      totalCount: 1,
      nextPage: null,
    });
    mediaMocks.reviewMediaEnhancement.mockRejectedValue(
      new RequestError("stale review", 409, "IMAGE_ENHANCEMENT_REVIEW_CONFLICT"),
    );
    mediaMocks.getMediaAsset.mockResolvedValue(reviewable);
    render(
      <LanguageProvider>
        <MediaSection />
      </LanguageProvider>,
    );

    fireEvent.click(await screen.findByRole("button", { name: "Promotion banner" }));
    fireEvent.click(screen.getByRole("button", { name: "Apply enhancement" }));
    expect((await screen.findByRole("alert")).textContent).toContain(
      "This image changed before your review was saved.",
    );
    expect(screen.getByRole("button", { name: "Apply enhancement" }).hasAttribute("disabled")).toBe(
      true,
    );
    fireEvent.click(screen.getByRole("button", { name: "Refresh enhancement status" }));
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Apply enhancement" }).hasAttribute("disabled"),
      ).toBe(false),
    );

    mediaMocks.reviewMediaEnhancement.mockResolvedValue({
      ...reviewable,
      enhancedUrl: null,
      enhancementStatus: "not_started",
    });
    fireEvent.click(screen.getByRole("button", { name: "Revert enhancement" }));
    expect(await screen.findByText("Rejected")).toBeTruthy();
  });

  it("hides enhancement and review actions from staff without media.write", async () => {
    mediaMocks.accessPermissions.mockReturnValue(["media.read"]);
    mediaMocks.listMediaAssets.mockResolvedValue({
      items: [asset],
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

    fireEvent.click(await screen.findByRole("button", { name: "Promotion banner" }));
    expect(screen.queryByRole("button", { name: "Enhance with AI" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Apply enhancement" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Revert enhancement" })).toBeNull();
    expect(mediaMocks.enhanceMediaAsset).not.toHaveBeenCalled();
    expect(mediaMocks.reviewMediaEnhancement).not.toHaveBeenCalled();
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

  it("opens Marketing Hub directly in Quick Publish without a second post editor", async () => {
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
      <MemoryRouter initialEntries={["/?section=business-content"]}>
        <LanguageProvider>
          <BusinessContentSection />
        </LanguageProvider>
      </MemoryRouter>,
    );
    expect(await screen.findByRole("heading", { name: "Marketing Hub" })).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Promotions and review" })).toBeNull();
    expect(screen.getByRole("link", { name: "Quick Publish" }).getAttribute("aria-current")).toBe(
      "page",
    );
    expect(await screen.findByRole("heading", { name: "Create Facebook post" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Submit for review" })).toBeNull();
    expect(await screen.findByLabelText("Product")).toBeTruthy();
    expect(screen.queryByRole("textbox", { name: /Promotional Banner Image URL/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /Choose from Media Library/i })).toBeNull();
  });

  it("requires an in-app confirmation before deleting one or more media assets", async () => {
    mediaMocks.listMediaAssets
      .mockResolvedValueOnce({ items: [asset], page: 1, limit: 28, totalCount: 1, nextPage: null })
      .mockResolvedValueOnce({ items: [], page: 1, limit: 28, totalCount: 0, nextPage: null });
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
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Delete permanently" })).toBeNull(),
    );
    expect(await screen.findByText("Deleted 1 media asset(s).")).toBeTruthy();
  });

  it("reports each mixed media-delete outcome and keeps the failed item selected", async () => {
    const inUseAsset = { ...asset, id: 2, filename: "in-use.webp", title: "Used banner" };
    mediaMocks.listMediaAssets.mockReset();
    mediaMocks.deleteMediaAsset.mockReset();
    mediaMocks.listMediaAssets
      .mockResolvedValueOnce({
        items: [asset, inUseAsset],
        page: 1,
        limit: 28,
        totalCount: 2,
        nextPage: null,
      })
      .mockResolvedValueOnce({
        items: [inUseAsset],
        page: 1,
        limit: 28,
        totalCount: 1,
        nextPage: null,
      });
    mediaMocks.deleteMediaAsset.mockImplementation((id: number) =>
      id === asset.id
        ? Promise.resolve({ ok: true, id })
        : Promise.reject(
            new RequestError(
              "private server detail",
              409,
              "MEDIA_ASSET_IN_USE",
              null,
              "media-ref-2",
            ),
          ),
    );
    render(
      <LanguageProvider>
        <MediaSection />
      </LanguageProvider>,
    );

    const checks = await screen.findAllByRole("button", { name: "Select media asset" });
    fireEvent.click(checks[0]);
    fireEvent.click(checks[1]);
    fireEvent.click(screen.getByRole("button", { name: "Delete selected (2)" }));
    const dialog = screen.getByRole("dialog", { name: "Delete permanently" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete permanently" }));

    expect(
      await within(dialog).findByText(/Deleted 1 item\(s\)\. 1 item\(s\) remain selected/),
    ).toBeTruthy();
    expect(
      within(dialog).getByText(/Media item 2: This media is used by catalog items/),
    ).toBeTruthy();
    expect(within(dialog).getByText(/Reference: media-ref-2/)).toBeTruthy();
    expect(within(dialog).queryByText("private server detail")).toBeNull();
    expect(mediaMocks.deleteMediaAsset).toHaveBeenCalledTimes(2);
    expect(screen.getByRole("button", { name: "Delete selected (1)" })).toBeTruthy();
  });

  it("reports a permission change as a known deletion rejection with its reference", async () => {
    mediaMocks.listMediaAssets.mockReset();
    mediaMocks.deleteMediaAsset.mockReset();
    mediaMocks.listMediaAssets.mockResolvedValue({
      items: [asset],
      page: 1,
      limit: 28,
      totalCount: 1,
      nextPage: null,
    });
    mediaMocks.deleteMediaAsset.mockRejectedValue(
      new RequestError("private access detail", 403, "FORBIDDEN", null, "permission-ref"),
    );
    render(
      <LanguageProvider>
        <MediaSection />
      </LanguageProvider>,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Promotion banner" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete permanently" }));
    const dialog = screen.getByRole("dialog", { name: "Delete permanently" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete permanently" }));

    expect(await within(dialog).findByText(/Your permission to manage media changed/)).toBeTruthy();
    expect(within(dialog).getByText(/Reference: permission-ref/)).toBeTruthy();
    expect(within(dialog).queryByText("private access detail")).toBeNull();
  });

  it("keeps confirmed deletion separate from a failed media-library refresh", async () => {
    mediaMocks.listMediaAssets.mockReset();
    mediaMocks.deleteMediaAsset.mockReset();
    mediaMocks.listMediaAssets
      .mockResolvedValueOnce({ items: [asset], page: 1, limit: 28, totalCount: 1, nextPage: null })
      .mockRejectedValueOnce(new RequestError("private refresh detail", 503));
    mediaMocks.deleteMediaAsset.mockResolvedValue({ ok: true, id: asset.id });
    render(
      <LanguageProvider>
        <MediaSection />
      </LanguageProvider>,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Promotion banner" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete permanently" }));
    const dialog = screen.getByRole("dialog", { name: "Delete permanently" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete permanently" }));

    expect(await screen.findByText("Deleted 1 media asset(s).")).toBeTruthy();
    expect(await screen.findByRole("alert")).toHaveProperty(
      "textContent",
      "Media deletion completed, but the Media Library couldn't refresh. Refresh the library to see the result.",
    );
    expect(screen.queryByRole("dialog", { name: "Delete permanently" })).toBeNull();
    expect(mediaMocks.deleteMediaAsset).toHaveBeenCalledOnce();
    expect(screen.queryByText("private refresh detail")).toBeNull();
  });

  it("requires explicit reconciliation before retrying an uncertain media deletion", async () => {
    mediaMocks.listMediaAssets.mockReset();
    mediaMocks.getMediaAsset.mockReset();
    mediaMocks.deleteMediaAsset.mockReset();
    mediaMocks.listMediaAssets
      .mockResolvedValueOnce({ items: [asset], page: 1, limit: 28, totalCount: 1, nextPage: null })
      .mockResolvedValueOnce({ items: [asset], page: 1, limit: 28, totalCount: 1, nextPage: null })
      .mockResolvedValueOnce({ items: [], page: 1, limit: 28, totalCount: 0, nextPage: null });
    mediaMocks.getMediaAsset.mockResolvedValue(asset);
    mediaMocks.deleteMediaAsset
      .mockRejectedValueOnce(new RequestError("network failure", 0, null, null, "delete-ref-1"))
      .mockResolvedValueOnce({ ok: true, id: asset.id });
    render(
      <LanguageProvider>
        <MediaSection />
      </LanguageProvider>,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Promotion banner" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete permanently" }));
    const dialog = screen.getByRole("dialog", { name: "Delete permanently" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete permanently" }));

    expect(await within(dialog).findByText(/The deletion result is unconfirmed/)).toBeTruthy();
    const confirm = within(dialog).getByRole("button", { name: "Delete permanently" });
    expect((confirm as HTMLButtonElement).disabled).toBe(true);
    expect(mediaMocks.deleteMediaAsset).toHaveBeenCalledTimes(1);

    fireEvent.click(
      within(dialog).getByRole("button", { name: "Refresh and check deletion results" }),
    );
    expect(
      await within(dialog).findByText(/This item is still in the library after refresh/),
    ).toBeTruthy();
    await waitFor(() => expect((confirm as HTMLButtonElement).disabled).toBe(false));
    expect(mediaMocks.getMediaAsset).toHaveBeenCalledWith(asset.id);
    fireEvent.click(confirm);
    await waitFor(() => expect(mediaMocks.deleteMediaAsset).toHaveBeenCalledTimes(2));
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Delete permanently" })).toBeNull(),
    );
  });

  it("clears a missing item only after the user reconciles an uncertain result", async () => {
    mediaMocks.listMediaAssets.mockReset();
    mediaMocks.getMediaAsset.mockReset();
    mediaMocks.deleteMediaAsset.mockReset();
    mediaMocks.listMediaAssets
      .mockResolvedValueOnce({ items: [asset], page: 1, limit: 28, totalCount: 1, nextPage: null })
      .mockResolvedValueOnce({ items: [], page: 1, limit: 28, totalCount: 0, nextPage: null });
    mediaMocks.deleteMediaAsset.mockRejectedValueOnce(
      new RequestError("network failure", 0, null, null, "delete-ref-1"),
    );
    mediaMocks.getMediaAsset.mockRejectedValueOnce(new RequestError("not found", 404, "NOT_FOUND"));
    render(
      <LanguageProvider>
        <MediaSection />
      </LanguageProvider>,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Promotion banner" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete permanently" }));
    const dialog = screen.getByRole("dialog", { name: "Delete permanently" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete permanently" }));
    fireEvent.click(
      await within(dialog).findByRole("button", { name: "Refresh and check deletion results" }),
    );

    expect(await within(dialog).findByText(/This media item is no longer available/)).toBeTruthy();
    expect(within(dialog).getByRole("status").textContent).toContain(
      "No selected media items remain",
    );
    expect(
      (within(dialog).getByRole("button", { name: "Delete permanently" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    expect(mediaMocks.deleteMediaAsset).toHaveBeenCalledTimes(1);
  });
});

vi.mock("../../../packages/shared/src/hooks/useEffectiveAccess", async () => {
  const { accessFixture } = await import("../../../packages/shared/test/accessFixture");
  return { useEffectiveAccess: () => accessFixture(mediaMocks.accessPermissions()) };
});
