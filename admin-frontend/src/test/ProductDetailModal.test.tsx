import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import { LanguageProvider as BaseLanguageProvider, QueryProvider } from "@alphatrade/shared";
import ProductDetailModal from "@/components/dashboard/ProductDetailModal";
import { getProductDetail } from "@/api/catalog";

function LanguageProvider({ children }: { children: ReactNode }) {
  return (
    <BaseLanguageProvider>
      <QueryProvider>{children}</QueryProvider>
    </BaseLanguageProvider>
  );
}

vi.mock("@/api/catalog", () => ({
  getProductDetail: vi.fn(),
}));

describe("ProductDetailModal", () => {
  const onClose = vi.fn();
  const onEdit = vi.fn();

  const mockProduct = {
    id: 42,
    sku: "ATC-TEA-100",
    name: "Ceylon Premium Tea Bags",
    description: "Premium single-origin Ceylon black tea bags in wholesale cartons.",
    category: "Beverages",
    pack: "100 bags x 12 boxes",
    price: 12850,
    priceUnit: "12pc" as const,
    oldPrice: 14200,
    discountPercent: 10,
    stock: 124,
    reservedStock: 14,
    lowStockThreshold: 20,
    badge: "Bestseller",
    min: 2,
    increment: 1,
    maxQuantity: 50,
    featuredRank: 1,
    image: "https://cdn.example/tea-main.webp",
    images: ["https://cdn.example/tea-main.webp", "https://cdn.example/tea-angle.webp"],
    active: true,
    createdAt: "2026-08-01T10:00:00Z",
    updatedAt: "2026-08-15T14:30:00Z",
  };

  beforeEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it("renders loading state then displays complete product details and bento cards", async () => {
    vi.mocked(getProductDetail).mockResolvedValue(mockProduct);

    render(
      <LanguageProvider>
        <ProductDetailModal productId={42} onClose={onClose} onEdit={onEdit} review={null} />
      </LanguageProvider>,
    );

    expect(screen.getByRole("status")).toBeTruthy();

    await waitFor(() => {
      expect(screen.queryByRole("status")).toBeNull();
    });

    // Check title, SKU, category, badge
    expect(screen.getAllByText("Ceylon Premium Tea Bags").length).toBeGreaterThan(0);
    expect(screen.getAllByText("ATC-TEA-100").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Beverages").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Bestseller").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Active").length).toBeGreaterThan(0);

    // Check description
    expect(
      screen.getByText("Premium single-origin Ceylon black tea bags in wholesale cartons."),
    ).toBeTruthy();

    // Check inventory breakdown (Available = 124 - 14 = 110)
    expect(screen.getAllByText("110").length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText("14").length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText("124").length).toBeGreaterThanOrEqual(1);

    // Check pricing and discount badge (oldPrice 14200, price 12850 => ~10% off)
    expect(screen.getByText("10% off")).toBeTruthy();
    expect(screen.getByText("/ 12 pcs")).toBeTruthy();

    // Check specifications
    expect(screen.getByText("#42")).toBeTruthy();
    expect(screen.getAllByText("100 bags x 12 boxes").length).toBeGreaterThanOrEqual(1);

    // Check copy SKU button
    const copySkuBtn = screen.getByTitle("Copy SKU");
    expect(copySkuBtn).toBeTruthy();
    fireEvent.click(copySkuBtn);

    // Check edit button triggering onEdit
    const editBtn = screen.getByRole("button", { name: "Edit product" });
    fireEvent.click(editBtn);
    expect(onEdit).toHaveBeenCalledWith(mockProduct, null);
  });

  it("announces SKU copy only after the clipboard write succeeds and offers manual copy on rejection", async () => {
    vi.mocked(getProductDetail).mockResolvedValue(mockProduct);
    const originalClipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
    let resolveWrite!: () => void;
    const writeText = vi
      .fn()
      .mockImplementation(() => new Promise<void>((resolve) => (resolveWrite = resolve)));
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    try {
      render(
        <LanguageProvider>
          <ProductDetailModal productId={42} onClose={onClose} onEdit={onEdit} review={null} />
        </LanguageProvider>,
      );
      const copyButton = await screen.findByTitle("Copy SKU");
      fireEvent.click(copyButton);
      expect(screen.queryByText("SKU copied to clipboard")).toBeNull();
      await waitFor(() => expect(writeText).toHaveBeenCalledWith(mockProduct.sku));
      resolveWrite();
      await screen.findByText("SKU copied to clipboard");

      writeText.mockRejectedValueOnce(new Error("permission denied"));
      fireEvent.click(copyButton);
      expect((await screen.findByRole("alert")).textContent).toContain("Unable to copy the SKU");
      expect((screen.getByRole("textbox", { name: "SKU" }) as HTMLInputElement).value).toBe(
        mockProduct.sku,
      );
      await waitFor(() =>
        expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "SKU" })),
      );
      expect(screen.queryByText("SKU copied to clipboard")).toBeNull();
    } finally {
      if (originalClipboard) Object.defineProperty(navigator, "clipboard", originalClipboard);
      else Reflect.deleteProperty(navigator, "clipboard");
    }
  });

  it("offers selectable SKU text when the browser has no Clipboard API", async () => {
    vi.mocked(getProductDetail).mockResolvedValue(mockProduct);
    const originalClipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: undefined });
    try {
      render(
        <LanguageProvider>
          <ProductDetailModal productId={42} onClose={onClose} onEdit={onEdit} review={null} />
        </LanguageProvider>,
      );
      fireEvent.click(await screen.findByTitle("Copy SKU"));
      const manual = (await screen.findByRole("textbox", { name: "SKU" })) as HTMLInputElement;
      expect(manual.value).toBe(mockProduct.sku);
      expect(document.activeElement).toBe(manual);
      manual.focus();
      expect(manual.selectionEnd).toBe(mockProduct.sku.length);
    } finally {
      if (originalClipboard) Object.defineProperty(navigator, "clipboard", originalClipboard);
      else Reflect.deleteProperty(navigator, "clipboard");
    }
  });

  it("opens fullscreen lightbox viewer from the semantic product-image button", async () => {
    vi.mocked(getProductDetail).mockResolvedValue(mockProduct);

    render(
      <LanguageProvider>
        <ProductDetailModal productId={42} onClose={onClose} onEdit={onEdit} review={null} />
      </LanguageProvider>,
    );

    await waitFor(() => {
      expect(screen.queryByRole("status")).toBeNull();
    });

    const imageButton = screen.getByRole("button", { name: "View full screen" });
    expect(imageButton.tagName).toBe("BUTTON");
    fireEvent.click(imageButton);

    const lightbox = screen.getByRole("dialog", { name: "View full screen" });
    expect(lightbox).toBeTruthy();

    // Close lightbox
    const closeLightboxBtn = screen.getAllByRole("button", { name: "Close" })[0];
    fireEvent.click(closeLightboxBtn);
  });

  it("handles error state gracefully", async () => {
    vi.mocked(getProductDetail).mockRejectedValue(new Error("Network error"));

    render(
      <LanguageProvider>
        <ProductDetailModal productId={999} onClose={onClose} onEdit={onEdit} review={null} />
      </LanguageProvider>,
    );

    await waitFor(() => {
      expect(screen.getByRole("alert")).toBeTruthy();
    });

    expect(screen.getByText("Network error")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Back to catalog" }));
    expect(onClose).toHaveBeenCalled();
  });

  it("[NAV-ADMIN-004] passes a deep-linked review target to edit without submitting it", async () => {
    const review = { imageId: 12, intent: "reject" as const };
    const reviewProduct = {
      ...mockProduct,
      imageAssets: [
        {
          imageId: 12,
          position: 0,
          originalUrl: "https://cdn.example/tea-main.webp",
          optimizedUrl: null,
          candidateUrl: "https://cdn.example/tea-candidate.webp",
          status: "pending_approval" as const,
          attempts: 1,
        },
      ],
    };
    vi.mocked(getProductDetail).mockResolvedValue(reviewProduct);

    render(
      <LanguageProvider>
        <ProductDetailModal productId={42} onClose={onClose} onEdit={onEdit} review={review} />
      </LanguageProvider>,
    );

    await waitFor(() => expect(onEdit).toHaveBeenCalledWith(reviewProduct, review));
    expect(onEdit).toHaveBeenCalledOnce();
  });
});

vi.mock("../../../packages/shared/src/hooks/useEffectiveAccess", async () => {
  const { accessFixture } = await import("../../../packages/shared/test/accessFixture");
  return { useEffectiveAccess: () => accessFixture() };
});
