import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import { LanguageProvider, QueryProvider } from "@alphatrade/shared";
import CameraCaptureModal from "@/components/dashboard/CameraCaptureModal";

function Providers({ children }: { children: ReactNode }) {
  return (
    <LanguageProvider>
      <QueryProvider>{children}</QueryProvider>
    </LanguageProvider>
  );
}

const originalMediaDevices = navigator.mediaDevices;

afterEach(() => {
  cleanup();
  Object.defineProperty(navigator, "mediaDevices", {
    configurable: true,
    value: originalMediaDevices,
  });
  vi.restoreAllMocks();
});

describe("CameraCaptureModal", () => {
  it("shows a recoverable upload action when camera access fails", async () => {
    const onCapture = vi.fn();
    const onClose = vi.fn();
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: {
        enumerateDevices: vi.fn().mockResolvedValue([]),
        getUserMedia: vi.fn().mockRejectedValue(new Error("permission denied")),
      },
    });

    const file = new File(["image"], "fallback.jpg", { type: "image/jpeg" });
    const { container } = render(
      <Providers>
        <CameraCaptureModal onCapture={onCapture} onClose={onClose} />
      </Providers>,
    );

    expect(await screen.findByRole("alert")).toBeTruthy();
    const input = container.querySelector<HTMLInputElement>('input[type="file"]');
    expect(input).toBeTruthy();
    fireEvent.change(input!, { target: { files: [file] } });

    expect(onCapture).toHaveBeenCalledWith(file);
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("keeps the loading state accessible and exposes keyboard camera fallback controls", async () => {
    const onCapture = vi.fn();
    const onClose = vi.fn();
    const track = { stop: vi.fn() };
    const stream = { getTracks: () => [track] } as unknown as MediaStream;
    let resolveStream!: (value: MediaStream) => void;
    const getUserMedia = vi.fn(
      () =>
        new Promise<MediaStream>((resolve) => {
          resolveStream = resolve;
        }),
    );
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: {
        enumerateDevices: vi
          .fn()
          .mockResolvedValue([{ kind: "videoinput" }, { kind: "videoinput" }]),
        getUserMedia,
      },
    });
    vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);

    const { container } = render(
      <Providers>
        <CameraCaptureModal onCapture={onCapture} onClose={onClose} />
      </Providers>,
    );

    expect(screen.getByRole("status").textContent).toContain("Loading");
    const input = container.querySelector<HTMLInputElement>('input[type="file"]');
    expect(input).toBeTruthy();
    const inputClick = vi.spyOn(input!, "click");
    fireEvent.click(screen.getByRole("button", { name: "Upload Files" }));
    expect(inputClick).toHaveBeenCalledOnce();

    resolveStream(stream);
    await waitFor(() => expect(screen.queryByRole("status")).toBeNull());
    expect(screen.getByRole("button", { name: "Switch Camera" })).toBeTruthy();
  });
});
