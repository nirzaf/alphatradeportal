import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import { LanguageProvider, QueryProvider } from "@alphatrade/shared";
import MediaPickerModal from "@/components/dashboard/MediaPickerModal";
import { uploadMediaFiles } from "@/api/media";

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
  it.each([true, false])(
    "opens the file input from a real button and locks uploads (multiple=%s)",
    async (multiple) => {
      useAdminMedia.mockReturnValue({ data: { items: [], totalCount: 0 }, isFetching: false });
      let finish!: (value: Awaited<ReturnType<typeof uploadMediaFiles>>) => void;
      vi.mocked(uploadMediaFiles).mockReturnValueOnce(
        new Promise((resolve) => {
          finish = resolve;
        }),
      );
      render(
        <Providers>
          <MediaPickerModal multiple={multiple} onClose={vi.fn()} onSelect={vi.fn()} />
        </Providers>,
      );
      fireEvent.click(screen.getByRole("button", { name: "Upload / Camera" }));
      const button = screen.getByRole("button", { name: "Upload Files" }) as HTMLButtonElement;
      const input = screen.getByLabelText("Upload Files") as HTMLInputElement;
      const click = vi.spyOn(input, "click");
      button.focus();
      expect(document.activeElement).toBe(button);
      fireEvent.click(button);
      expect(click).toHaveBeenCalledOnce();
      expect(input.accept).toBe("image/jpeg,image/png,image/webp,image/avif");
      expect(input.multiple).toBe(multiple);
      fireEvent.change(input, {
        target: { files: [new File(["image"], "banner.webp", { type: "image/webp" })] },
      });
      expect(button.disabled).toBe(true);
      expect(input.disabled).toBe(true);
      fireEvent.click(button);
      expect(click).toHaveBeenCalledOnce();
      finish({ ok: false, items: [] });
      await screen.findByRole("alert");
      expect(button.disabled).toBe(false);
      click.mockRestore();
    },
  );

  it("keeps selections across pages and resets pagination when searching or filtering", async () => {
    const second = { ...asset, id: 8, title: "Second banner", publicUrl: "/second.webp" };
    useAdminMedia.mockImplementation(({ page }) => ({
      data: {
        items: page === 1 ? [asset] : [second],
        page,
        limit: 30,
        totalCount: 31,
        nextPage: page === 1 ? 2 : null,
      },
      isFetching: false,
    }));
    const onSelect = vi.fn();
    render(
      <Providers>
        <MediaPickerModal onClose={vi.fn()} onSelect={onSelect} />
      </Providers>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Select media asset: Promotion banner" }));
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    fireEvent.click(screen.getByRole("button", { name: "Select media asset: Second banner" }));
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "banner" } });
    expect(useAdminMedia).toHaveBeenLastCalledWith(
      expect.objectContaining({ page: 1, search: "banner", limit: 30 }),
      true,
    );
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    fireEvent.change(screen.getByRole("combobox", { name: "All formats" }), {
      target: { value: "image/webp" },
    });
    expect(useAdminMedia).toHaveBeenLastCalledWith(
      expect.objectContaining({ page: 1, mimeType: "image/webp" }),
      true,
    );
    fireEvent.click(screen.getByRole("button", { name: "Insert into product (2)" }));
    expect(onSelect).toHaveBeenCalledWith(["/banner.webp", "/second.webp"]);
  });

  it("announces a library failure and retries instead of claiming there are no assets", () => {
    const refetch = vi.fn();
    useAdminMedia.mockReturnValue({ error: new Error("Offline"), isFetching: false, refetch });
    render(
      <Providers>
        <MediaPickerModal onClose={vi.fn()} onSelect={vi.fn()} />
      </Providers>,
    );
    expect(screen.getByRole("alert").textContent).toContain(
      "We couldn't load the media library. Try again.",
    );
    expect(screen.queryByText("No media assets found")).toBeNull();
    fireEvent.click(within(screen.getByRole("alert")).getByRole("button"));
    expect(refetch).toHaveBeenCalledOnce();
  });

  it.each([
    ["network rejection", null, "We couldn't upload the media. Try again."],
    ["unsuccessful response", { ok: false, items: [] }, "We couldn't upload the media. Try again."],
    [
      "empty successful response",
      { ok: true, items: [] },
      "The upload finished, but no usable media was returned.",
    ],
  ])("retains the upload UI and announces %s", async (_name, response, message) => {
    useAdminMedia.mockReturnValue({ data: { items: [], totalCount: 0 }, isFetching: false });
    if (response) vi.mocked(uploadMediaFiles).mockResolvedValueOnce(response);
    else vi.mocked(uploadMediaFiles).mockRejectedValueOnce(new Error("Offline"));
    const onSelect = vi.fn();
    render(
      <Providers>
        <MediaPickerModal onClose={vi.fn()} onSelect={onSelect} />
      </Providers>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Upload / Camera" }));
    const input = screen.getByLabelText("Upload Files");
    fireEvent.change(input, {
      target: { files: [new File(["image"], "banner.webp", { type: "image/webp" })] },
    });
    expect((await screen.findByRole("alert")).textContent).toBe(message);
    expect(screen.getByLabelText("Upload Files")).toBeTruthy();
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("uses only approved enhancements and replaces the current banner in single-select mode", () => {
    const candidate = { ...asset, enhancedUrl: "/unapproved.webp", enhancementStatus: "ready" };
    const approved = {
      ...asset,
      id: 8,
      title: "Approved banner",
      publicUrl: "/other.webp",
      enhancedUrl: "/approved.webp",
      enhancementStatus: "approved",
    };
    useAdminMedia.mockReturnValue({
      data: { items: [candidate, approved], totalCount: 2, limit: 30 },
      isFetching: false,
    });
    const onSelect = vi.fn();
    render(
      <Providers>
        <MediaPickerModal
          multiple={false}
          selectedUrls={["/original-selection.webp"]}
          onClose={vi.fn()}
          onSelect={onSelect}
        />
      </Providers>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Select media asset: Promotion banner" }));
    expect(
      within(screen.getByRole("button", { name: "Select media asset: Promotion banner" }))
        .getByRole("img")
        .getAttribute("src"),
    ).toBe("/banner.webp");
    fireEvent.click(screen.getByRole("button", { name: "Select media asset: Approved banner" }));
    fireEvent.click(screen.getByRole("button", { name: "Insert into product (1)" }));
    expect(onSelect).toHaveBeenCalledWith(["/approved.webp"]);
  });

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
