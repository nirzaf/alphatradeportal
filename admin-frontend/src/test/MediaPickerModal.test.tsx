import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import { LanguageProvider, QueryProvider } from "@alphatrade/shared";
import MediaPickerModal from "@/components/dashboard/MediaPickerModal";

const { useAdminMedia } = vi.hoisted(() => ({
  useAdminMedia: vi.fn(),
}));

vi.mock("@/hooks/useAdminData", () => ({ useAdminMedia }));
vi.mock("@/api/media", () => ({
  uploadMediaFiles: vi.fn(),
}));

function Providers({ children }: { children: ReactNode }) {
  return (
    <LanguageProvider>
      <QueryProvider>{children}</QueryProvider>
    </LanguageProvider>
  );
}

const asset = {
  id: 7,
  filename: "banner.webp",
  objectKey: "media/banner.webp",
  publicUrl: "/banner.webp",
  mimeType: "image/webp",
  sizeBytes: 2048,
  width: 1200,
  height: 600,
  title: "Promotion banner",
  altText: "Promotion",
  status: "ready",
  enhancedUrl: null,
  enhancementStatus: "ready",
  enhancementError: null,
  createdAt: "2026-08-20T00:00:00Z",
  updatedAt: "2026-08-20T00:00:00Z",
  usageCount: 0,
};

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("MediaPickerModal", () => {
  it("labels the media group, names the format filter, and exposes pressed asset buttons", async () => {
    useAdminMedia.mockReturnValue({
      data: { items: [asset], page: 1, limit: 30, totalCount: 1, nextPage: null },
      isFetching: false,
    });
    const onSelect = vi.fn();
    const onClose = vi.fn();

    render(
      <Providers>
        <MediaPickerModal onClose={onClose} onSelect={onSelect} />
      </Providers>,
    );

    const format = await screen.findByRole("combobox", { name: "All formats" });
    expect(format.getAttribute("name")).toBe("media-mime-type");
    expect(format.getAttribute("autocomplete")).toBe("off");
    fireEvent.change(format, { target: { value: "image/webp" } });

    const group = screen.getByRole("group", { name: "Select media" });
    const assetButton = within(group).getByRole("button", {
      name: "Select media asset: Promotion banner",
    });
    expect(assetButton.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(assetButton);
    await waitFor(() => expect(assetButton.getAttribute("aria-pressed")).toBe("true"));

    fireEvent.click(screen.getByRole("button", { name: "Insert into product (1)" }));
    expect(onSelect).toHaveBeenCalledWith(["/banner.webp"]);
    expect(onClose).toHaveBeenCalledOnce();
  });
});
