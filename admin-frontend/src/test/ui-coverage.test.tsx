import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "@alphatrade/shared";
import MediaSection from "@/components/dashboard/MediaSection";
import BusinessContentSection from "@/components/dashboard/BusinessContentSection";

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

vi.mock("@/api/media", () => mediaMocks);
vi.mock("@/api/businessContent", () => contentMocks);
vi.mock("@/components/dashboard/CameraCaptureModal", () => ({ default: () => null }));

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
});

describe("admin UI release coverage", () => {
  it("renders the media gallery grid, list, and inspector metadata", async () => {
    mediaMocks.listMediaAssets.mockResolvedValue({ items: [asset], page: 1, limit: 28, totalCount: 1, nextPage: null });
    mediaMocks.updateMediaAsset.mockResolvedValue(asset);
    render(<LanguageProvider><MediaSection /></LanguageProvider>);

    expect(await screen.findByRole("button", { name: "Promotion banner" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Promotion banner" }));
    expect(screen.getByLabelText(/^Title$/i)).toBeTruthy();
    expect(screen.getByLabelText(/^Alt Text$/i)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /List view/i }));
    expect(screen.getByRole("row", { name: /Promotion banner/i })).toBeTruthy();
  });

  it("renders banner editing and broadcast controls", async () => {
    contentMocks.getBusinessContent.mockResolvedValue({ values, defaults: values });
    render(<LanguageProvider><BusinessContentSection /></LanguageProvider>);
    expect(await screen.findByLabelText(/Promotional Banner Image URL/i)).toBeTruthy();
    expect(screen.getByAltText(/Promotional Banner/i)).toBeTruthy();
    expect(screen.getByRole("button", { name: /Choose from Media Library/i })).toBeTruthy();
  });
});
